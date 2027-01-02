import { relationAllianceOf, stableRelationKey, atWar } from '../../game/sim/allianceWars';
import { holdingAllianceKey } from '../../game/sim/kingdom';
import { gateTerritoryNodes, landmarkTerritoryNodes, territoryExtent, gateTerritoryVisibleAt, OBJECTIVE_NEUTRAL_RADIUS, territoryVisualSampler, territoryOwnerAt, TERRITORY_JOIN_RADIUS } from '../../game/sim/territory';
import { gateShape, copyGateShape, insideGateCorridor } from '../../game/sim/gateShape';
import { zoneAt, type Gate } from '../../game/sim/kingdom';
import { isAllianceKey } from '../../game/sim/humanAlliances';
import { allianceKeyOf } from '../../game/sim/kingdom';
// Territory border geometry: one smooth partition of the map shared by all alliances,
// clipped to passable open land so borders hug mountains, rivers and barriers.
import type { GameState } from '../../game/sim/types';
import { maskBlockedAt } from '../../game/config/zoneMask';
import { MAP_W, MAP_H } from '../../game/config/world';
import { projects, connectivityOf, territorySampler, territoryVersion, previewStructure, type StructureKind, type TerritoryStructure } from '../../game/sim/territory';

export const TERRITORY_CELL = 32;
const C = TERRITORY_CELL;
const GW = Math.ceil(MAP_W / C);
const GH = Math.ceil(MAP_H / C);
const VW = GW + 1;
const VH = GH + 1;
const N = VW * VH;

export interface Outline { loops: number[][]; fill: number[][] }
export interface AllianceOutline { key: string; connected: Outline; disconnected: Outline }

const vx = (v: number) => Math.min(MAP_W, (v % VW) * C);
const vy = (v: number) => Math.min(MAP_H, Math.floor(v / VW) * C);

/** Signed area; positive for outer loops (clockwise on screen), negative for holes. */
export function loopArea(lp: number[]): number {
  let a = 0;
  for (let i = 0, n = lp.length; i < n; i += 2) {
    const j = (i + 2) % n;
    a += lp[i] * lp[j + 1] - lp[j] * lp[i + 1];
  }
  return a / 2;
}

/** Build a shared partition with marching triangles. Neighbouring regions use exactly the same boundary points. */
function partition(structs: TerritoryStructure[], labelCount: number, sample: (x: number, y: number) => number, clipTerrain = true, smooth = false, preserveBlocked?: (x: number, y: number) => number): number[][][] {
  const active = new Uint8Array(GW * GH);
  const cells: number[] = [];
  for (const st of structs) {
    const r = territoryExtent(st) + (smooth && (st.gateRing || st.landmarkRing) ? TERRITORY_JOIN_RADIUS : 0);
    const x0 = Math.max(0, Math.floor((st.x - r) / C) - 1), x1 = Math.min(GW - 1, Math.floor((st.x + r) / C) + 1);
    const y0 = Math.max(0, Math.floor((st.y - r) / C) - 1), y1 = Math.min(GH - 1, Math.floor((st.y + r) / C) + 1);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const i = cy * GW + cx;
      if (!active[i]) { active[i] = 1; cells.push(i); }
    }
  }

  const labels = new Int16Array(N).fill(-2);
  const at = (x: number, y: number) => {
    if (clipTerrain && maskBlockedAt(x, y)) return preserveBlocked ? preserveBlocked(x, y) : -1;
    return sample(x, y);
  };
  const lab = (v: number): number => {
    if (labels[v] === -2) labels[v] = at(vx(v), vy(v));
    return labels[v];
  };

  // Point ids: vertices, then horizontal / vertical / diagonal edge crossings, then triangle centres.
  const points = new Map<number, [number, number]>();
  const px = (id: number) => (id < N && !points.has(id) ? vx(id) : points.get(id)![0]);
  const py = (id: number) => (id < N && !points.has(id) ? vy(id) : points.get(id)![1]);

  const crossing = (u: number, v: number): number => {
    const lo0 = Math.min(u, v), hi0 = Math.max(u, v);
    const diff = hi0 - lo0;
    const id = (diff === 1 ? N : diff === VW ? 2 * N : 3 * N) + lo0;
    if (!points.has(id)) {
      const x0 = vx(lo0), y0 = vy(lo0), x1 = vx(hi0), y1 = vy(hi0);
      const first = lab(lo0);
      let lo = 0, hi = 1;
      for (let k = 0; k < 4; k++) {
        const mid = (lo + hi) / 2;
        if (at(x0 + (x1 - x0) * mid, y0 + (y1 - y0) * mid) === first) lo = mid; else hi = mid;
      }
      const t = (lo + hi) / 2;
      points.set(id, [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
    }
    return id;
  };

  type Segs = Map<number, number[]>;
  const segs: Segs[] = Array.from({ length: labelCount }, () => new Map());
  const add = (label: number, from: number, to: number) => {
    if (label < 0) return;
    const m = segs[label];
    const arr = m.get(from);
    if (arr) arr.push(to); else m.set(from, [to]);
  };
  const boundary = (l1: number, l2: number, from: number, to: number) => {
    add(l1, from, to);
    add(l2, to, from);
  };

  const triangle = (tri: [number, number, number], centerId: number) => {
    const l = [lab(tri[0]), lab(tri[1]), lab(tri[2])];
    if (l[0] === l[1] && l[1] === l[2]) return;
    if (l[0] !== l[1] && l[1] !== l[2] && l[0] !== l[2]) {
      const e = [crossing(tri[0], tri[1]), crossing(tri[1], tri[2]), crossing(tri[2], tri[0])];
      points.set(centerId, [
        (px(e[0]) + px(e[1]) + px(e[2])) / 3,
        (py(e[0]) + py(e[1]) + py(e[2])) / 3,
      ]);
      for (let i = 0; i < 3; i++) {
        const next = (i + 1) % 3;
        // Region i leaves edge (i -> next) toward the centre; region next owns the other side.
        boundary(l[i], l[next], e[i], centerId);
      }
      return;
    }
    const single = l[0] === l[1] ? 2 : l[0] === l[2] ? 1 : 0;
    const a = tri[single], b = tri[(single + 1) % 3], c = tri[(single + 2) % 3];
    boundary(l[single], l[(single + 1) % 3], crossing(a, b), crossing(c, a));
  };

  const perimeter = (u: number, v: number) => {
    const a = lab(u), b = lab(v);
    if (a === b) { add(a, u, v); return; }
    const m = crossing(u, v);
    add(a, u, m);
    add(b, m, v);
  };

  for (const i of cells) {
    const cx = i % GW, cy = Math.floor(i / GW);
    const a = cy * VW + cx, b = a + 1, d = a + VW, c = d + 1;
    const la = lab(a), lb = lab(b), lc = lab(c), ld = lab(d);
    if (la < 0 && lb < 0 && lc < 0 && ld < 0) continue;
    if (la === lb && la === lc && la === ld && cx !== 0 && cy !== 0 && cx !== GW - 1 && cy !== GH - 1) continue;
    triangle([a, b, c], 4 * N + i * 2);
    triangle([a, c, d], 4 * N + i * 2 + 1);
    if (cy === 0) perimeter(a, b);
    if (cx === GW - 1) perimeter(b, c);
    if (cy === GH - 1) perimeter(c, d);
    if (cx === 0) perimeter(d, a);
  }

  if (smooth) {
    // Move shared boundary points together so neighbouring owners keep exactly the same border.
    const neighbors = new Map<number, number[]>();
    const link = (u: number, v: number) => {
      let a = neighbors.get(u);
      if (!a) { a = []; neighbors.set(u, a); }
      if (!a.includes(v)) a.push(v);
    };
    for (const m of segs) for (const [u, outs] of m) for (const v of outs) {
      link(u, v);
      link(v, u);
    }
    const movable: { id: number; a: number; b: number; x: number; y: number }[] = [];
    const fixedPerimeter = (x: number, y: number) => x <= 0 || y <= 0 || x >= MAP_W || y >= MAP_H;
    for (const [id, ns] of neighbors) {
      if (ns.length !== 2) continue;
      const x = px(id), y = py(id);
      if (fixedPerimeter(x, y)) continue;
      if (!points.has(id)) points.set(id, [x, y]);
      movable.push({ id, a: ns[0], b: ns[1], x, y });
    }
    // Alternating Taubin steps remove grid jitter and round corners without shrinking the region.
    for (const weight of [0.5, -0.53, 0.5, -0.53, 0.5, -0.53]) {
      const next = movable.map((m) => {
        const x = px(m.id), y = py(m.id);
        let nx = x + weight * ((px(m.a) + px(m.b)) / 2 - x);
        let ny = y + weight * ((py(m.a) + py(m.b)) / 2 - y);
        const dx = nx - m.x, dy = ny - m.y, d = Math.hypot(dx, dy);
        if (d > 12) { nx = m.x + dx * 12 / d; ny = m.y + dy * 12 / d; }
        return [nx, ny] as [number, number];
      });
      movable.forEach((m, i) => {
        const q = next[i];
        q[0] = Math.max(0, Math.min(MAP_W, q[0]));
        q[1] = Math.max(0, Math.min(MAP_H, q[1]));
        points.set(m.id, q);
      });
    }
  }

  return segs.map((m) => {
    const loops: number[][] = [];
    for (const [start, initial] of m) {
      while (initial.length) {
        const ids: number[] = [start];
        let cur = initial.pop()!;
        let guard = 0;
        while (cur !== start && guard++ < 200000) {
          ids.push(cur);
          const outs = m.get(cur);
          if (!outs || !outs.length) break;
          let pick = outs.length - 1;
          if (outs.length > 1) {
            // At a point where regions touch, keep contiguous regions together with a consistent turn.
            const prev = ids[ids.length - 2];
            const ix = px(cur) - px(prev), iy = py(cur) - py(prev);
            let bestAngle = -Infinity;
            for (let k = 0; k < outs.length; k++) {
              const ox = px(outs[k]) - px(cur), oy = py(outs[k]) - py(cur);
              const angle = Math.atan2(ix * oy - iy * ox, ix * ox + iy * oy);
              if (angle > bestAngle) { bestAngle = angle; pick = k; }
            }
          }
          cur = outs.splice(pick, 1)[0];
        }
        if (ids.length >= 3) {
          const loop: number[] = [];
          for (const id of ids) loop.push(px(id), py(id));
          loops.push(loop);
        }
      }
    }
    return loops;
  });
}

const cache = new WeakMap<GameState, { ts: object | undefined; version: object; gates: string; value: AllianceOutline[]; sample: (x: number, y: number) => number }>();

function gateSig(s: GameState): string {
  let sig = '';
  for (const g of s.kingdom?.gates ?? []) sig += g.id + ':' + (g.owner ? holdingAllianceKey(s, g) : '') + ',';
  for (const a of s.territory?.alliances ?? []) {
    sig += a.allianceKey + ':';
    const c = connectivityOf(s, a.allianceKey).connected;
    for (const st of a.structures) if (c.has(st.id)) sig += st.id + ',';
    sig += ';';
  }
  return sig;
}

function updateTerritory(s: GameState) {
  const ts = s.territory;
  const version = territoryVersion(s);
  const gates = gateSig(s);
  const hit = cache.get(s);
  if (hit && hit.ts === ts && hit.version === version && hit.gates === gates) return hit;
  const gateNodes = gateTerritoryNodes(s);
  const keys = [...(ts?.alliances ?? []).map((a) => a.allianceKey)];
  for (const g of gateNodes) if (!keys.includes(g.allianceKey)) keys.push(g.allianceKey);
  const landmarkNodes = landmarkTerritoryNodes(s);
  for (const l of landmarkNodes) if (!keys.includes(l.allianceKey)) keys.push(l.allianceKey);
  const live = [...(ts?.alliances ?? []).flatMap((a) => a.structures.filter(projects)), ...gateNodes, ...landmarkNodes];
  const sample = territoryVisualSampler(s, keys);
  const corridors = gateNodes.map((g) => ({ g, reach: gateShape(g).extent ** 2, label: keys.indexOf(g.allianceKey) * 2 }));
  const preserveCorridor = (x: number, y: number): number => {
    for (const c of corridors) {
      const dx = x - c.g.x, dy = y - c.g.y;
      if (dx * dx + dy * dy <= c.reach && insideGateCorridor(c.g, x, y) && sample(x, y) === c.label) return c.label;
    }
    return -1;
  };
  const loops = partition(live, keys.length * 2, sample, true, true, preserveCorridor);
  const value: AllianceOutline[] = keys.map((key, i) => ({
    key,
    connected: { loops: loops[i * 2], fill: [] },
    disconnected: { loops: loops[i * 2 + 1], fill: [] },
  }));
  const result = { ts, version, gates, value, sample };
  cache.set(s, result);
  return result;
}

export function territoryOutlines(s: GameState): AllianceOutline[] {
  if (!s.territory && !gateTerritoryNodes(s).length && !landmarkTerritoryNodes(s).length) return [];
  return updateTerritory(s).value;
}

const gateContourCache = new Map<string, { shape: object; loops: number[][] }>();

/** One gate's contour, traced with the same marching triangles as alliance territory borders. */
export function gateTerritoryOutline(s: GameState, gate: Gate): number[][] {
  territoryVersion(s);
  const shape = gateShape(gate);
  const objectives = [...(s.landmarks ?? []), ...(s.trade?.docks ?? [])]
    .filter((o) => Math.hypot(o.x - gate.x, o.y - gate.y) <= shape.extent + OBJECTIVE_NEUTRAL_RADIUS)
    .map((o) => o.x + ',' + o.y).join(';');
  const key = gate.x + ',' + gate.y + ',' + gate.a + ',' + gate.b + '|' + objectives;
  const hit = gateContourCache.get(key);
  if (hit && hit.shape === shape) return hit.loops;
  const st: TerritoryStructure = {
    ...previewStructure(allianceKeyOf(s, 'player') ?? 'player', 'watchpost', gate.x, gate.y),
    x: gate.x, y: gate.y, zone: zoneAt(gate.x, gate.y),
    gateRing: { id: gate.id, a: gate.a, b: gate.b },
  };
  copyGateShape(gate, st);
  const loops = partition([st], 1, (x, y) => gateTerritoryVisibleAt(s, gate, x, y) ? 0 : -1, false)[0];
  if (gateContourCache.size > 80) gateContourCache.clear();
  gateContourCache.set(key, { shape, loops });
  return loops;
}

const neutralContourCache = new WeakMap<GameState, Map<string, { visual: (x: number, y: number) => number; shape: object; loops: number[][] }>>();
const sharedNeutralContours = new Map<string, { shape: object; loops: number[][] }>();

/** Neutral gate region left uncovered by alliance territory; never draws a second border over an alliance. */
export function neutralGateTerritoryOutline(s: GameState, gate: Gate): number[][] {
  return neutralOutline(s, gate, updateTerritory(s));
}

function neutralOutline(s: GameState, gate: Gate, territory: ReturnType<typeof updateTerritory>): number[][] {
  const shape = gateShape(gate);
  let entries = neutralContourCache.get(s);
  if (!entries) { entries = new Map(); neutralContourCache.set(s, entries); }
  const hit = entries.get(gate.id);
  if (hit && hit.visual === territory.sample && hit.shape === shape) return hit.loops;

  const nearby: TerritoryStructure[] = [];
  const reach = shape.extent + 64;
  for (const a of s.territory?.alliances ?? []) for (const st of a.structures) {
    if (projects(st) && Math.hypot(st.x - gate.x, st.y - gate.y) <= territoryExtent(st) + reach) nearby.push(st);
  }
  for (const st of [...gateTerritoryNodes(s), ...landmarkTerritoryNodes(s)]) {
    if (Math.hypot(st.x - gate.x, st.y - gate.y) <= territoryExtent(st) + reach) nearby.push(st);
  }
  const objectives = [...(s.landmarks ?? []), ...(s.trade?.docks ?? [])]
    .filter((o) => Math.hypot(o.x - gate.x, o.y - gate.y) <= reach + OBJECTIVE_NEUTRAL_RADIUS)
    .map((o) => [o.x, o.y]);
  const key = JSON.stringify([gate.x, gate.y, gate.a, gate.b, objectives,
    nearby.map((st) => [st.x, st.y, st.zone, st.kind, st.allianceKey, st.gateRing ?? null])]);
  const shared = sharedNeutralContours.get(key);
  if (shared && shared.shape === shape) {
    entries.set(gate.id, { visual: territory.sample, shape, loops: shared.loops });
    return shared.loops;
  }
  const st: TerritoryStructure = {
    ...previewStructure(allianceKeyOf(s, 'player') ?? 'player', 'watchpost', gate.x, gate.y),
    x: gate.x, y: gate.y, zone: zoneAt(gate.x, gate.y),
    gateRing: { id: gate.id, a: gate.a, b: gate.b },
  };
  copyGateShape(gate, st);
  // Visual blending never enters a neutral gate, so only actual alliance ownership needs to be removed here.
  const visible = (x: number, y: number) =>
    gateTerritoryVisibleAt(s, gate, x, y) && (nearby.length === 0 || territoryOwnerAt(s, x, y) === null) ? 0 : -1;
  const loops = partition([st], 1, visible, true, true, (x, y) => insideGateCorridor(gate, x, y) ? visible(x, y) : -1)[0];
  if (sharedNeutralContours.size >= 80) sharedNeutralContours.clear();
  sharedNeutralContours.set(key, { shape, loops });
  entries.set(gate.id, { visual: territory.sample, shape, loops });
  return loops;
}

/** All neutral gate outlines for one map update, validating the territory cache only once. */
export function neutralGateTerritoryOutlines(s: GameState): number[][][] {
  const neutral = (s.kingdom?.gates ?? []).filter((g) => !isAllianceKey(s, g.owner === null ? null : holdingAllianceKey(s, g)));
  if (!neutral.length) return [];
  const territory = updateTerritory(s);
  return neutral.map((g) => neutralOutline(s, g, territory));
}

const previewCache = new WeakMap<GameState, { key: string; version: object; value: number[][] }>();

/** Territory a proposed structure would actually own after construction, following the shared borders. */
export function territoryPreview(s: GameState, kind: StructureKind, x: number, y: number, key = 'player'): number[][] {
  x = Math.round(x); y = Math.round(y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
  const version = territoryVersion(s);
  const k = key + ':' + kind + ':' + x + ':' + y;
  const hit = previewCache.get(s);
  if (hit && hit.key === k && hit.version === version) return hit.value;
  const p = previewStructure(key, kind, x, y);
  const value = partition([p], 1, territorySampler(s, p, true))[0];
  previewCache.set(s, { key: k, version, value });
  return value;
}

function contains(lp: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = lp.length - 2; i < lp.length; j = i, i += 2) {
    const xi = lp[i], yi = lp[i + 1], xj = lp[j], yj = lp[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Group outer loops with the holes directly inside them, for filling the same smooth shapes as the outlines. */
export function territoryFillShapes(loops: number[][]): { outer: number[]; holes: number[][] }[] {
  const shapes: { outer: number[]; holes: number[][]; area: number }[] = [];
  const holes: number[][] = [];
  for (const lp of loops) {
    const area = loopArea(lp);
    if (area > 0) shapes.push({ outer: lp, holes: [], area });
    else if (area < 0) holes.push(lp);
  }
  for (const h of holes) {
    let best: (typeof shapes)[number] | null = null;
    // Test a point just inside the hole's first edge is unnecessary: use the edge midpoint offset outward from the hole.
    const dx = h[2] - h[0], dy = h[3] - h[1];
    const len = Math.hypot(dx, dy) || 1;
    // Hole traversal keeps its own region (outside the hole) on the right: right normal is (-dy, dx).
    const x = (h[0] + h[2]) / 2 - dy / len * 0.05;
    const y = (h[1] + h[3]) / 2 + dx / len * 0.05;
    for (const sh of shapes) {
      if ((!best || sh.area < best.area) && contains(sh.outer, x, y)) best = sh;
    }
    if (best) best.holes.push(h);
  }
  return shapes.map(({ outer, holes: hs }) => ({ outer, holes: hs }));
}

export type TerritoryColor = 'blue' | 'red' | 'green' | 'purple' | 'amber';
const RIVAL_COLORS: TerritoryColor[] = ['red', 'green', 'purple', 'amber'];
export const TERRITORY_HEX: Record<TerritoryColor, number> = { blue: 0x3b82f6, red: 0xe0413a, green: 0x3fae4a, purple: 0x9b59d0, amber: 0xe0a526 };

/** Stable colour for an alliance: the player's alliance is blue; rivals cycle through the recoloured variants. */
export function isWarTerritory(s: GameState, key: string): boolean {
  if (!s.allianceWars) return false;
  const mine = relationAllianceOf(s, 'player');
  const other = stableRelationKey(s, key);
  return !!mine && !!other && mine !== other && atWar(s, mine, other);
}

export function territoryColorOf(s: GameState, key: string): TerritoryColor {
  if (isWarTerritory(s, key)) return 'red';
  if (key === 'player') return 'blue';
  const ids = (s.kingdom?.aiAlliances ?? []).map((a) => a.id);
  let idx = ids.indexOf(key);
  if (idx < 0) { idx = 0; for (let i = 0; i < key.length; i++) idx = (idx * 31 + key.charCodeAt(i)) % 997; }
  return RIVAL_COLORS[idx % RIVAL_COLORS.length];
}

export function territorySprite(kind: 'fortress' | 'watchpost', color: TerritoryColor): string {
  const base = kind === 'fortress' ? 'alliance_fortress' : 'frontier_watchpost';
  return 'map/territory/' + base + (color === 'blue' ? '' : '_' + color) + '.webp';
}
