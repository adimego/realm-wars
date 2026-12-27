// Territory border geometry: merged outer outlines of each alliance's connected territory,
// clipped to passable open land so borders hug mountains, rivers and barriers.
import type { GameState } from '../../game/sim/types';
import { maskBlockedAt, maskZoneAt } from '../../game/config/zoneMask';
import { MAP_W, MAP_H } from '../../game/config/world';
import { radiusOf, projects, connectivityOf, type TerritoryStructure } from '../../game/sim/territory';

export const TERRITORY_CELL = 32;
const GW = Math.ceil(MAP_W / TERRITORY_CELL);
const GH = Math.ceil(MAP_H / TERRITORY_CELL);

export interface Outline { loops: number[][]; fill: number[][] }

let openCache: Uint8Array | null = null;
let zoneCache: Uint8Array | null = null;
function openCells(): { open: Uint8Array; zone: Uint8Array } {
  if (!openCache || !zoneCache) {
    openCache = new Uint8Array(GW * GH);
    zoneCache = new Uint8Array(GW * GH);
    for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
      const x = cx * TERRITORY_CELL + TERRITORY_CELL / 2, y = cy * TERRITORY_CELL + TERRITORY_CELL / 2;
      openCache[cy * GW + cx] = maskBlockedAt(x, y) ? 0 : 1;
      zoneCache[cy * GW + cx] = maskZoneAt(x, y);
    }
  }
  return { open: openCache, zone: zoneCache };
}

/** Rasterise the union of structure circles, clipped to open land in each structure's own zone. */
function raster(structs: TerritoryStructure[]): Uint8Array {
  const { open, zone } = openCells();
  const grid = new Uint8Array(GW * GH);
  for (const st of structs) {
    const r = radiusOf(st);
    const x0 = Math.max(0, Math.floor((st.x - r) / TERRITORY_CELL)), x1 = Math.min(GW - 1, Math.floor((st.x + r) / TERRITORY_CELL));
    const y0 = Math.max(0, Math.floor((st.y - r) / TERRITORY_CELL)), y1 = Math.min(GH - 1, Math.floor((st.y + r) / TERRITORY_CELL));
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const i = cy * GW + cx;
      if (grid[i] || !open[i] || zone[i] !== st.zone) continue;
      const px = cx * TERRITORY_CELL + TERRITORY_CELL / 2, py = cy * TERRITORY_CELL + TERRITORY_CELL / 2;
      if (Math.hypot(px - st.x, py - st.y) <= r) grid[i] = 1;
    }
  }
  return grid;
}

/** Trace boundary loops of a binary grid (cell edges), returning flat [x0,y0,x1,y1,...] polygons in world px. */
function traceLoops(grid: Uint8Array): number[][] {
  const W1 = GW + 1;
  const next = new Map<number, number[]>();
  const key = (x: number, y: number) => y * W1 + x;
  const add = (ax: number, ay: number, bx: number, by: number) => {
    const k = key(ax, ay);
    const arr = next.get(k);
    if (arr) arr.push(key(bx, by)); else next.set(k, [key(bx, by)]);
  };
  const at = (cx: number, cy: number) => (cx < 0 || cy < 0 || cx >= GW || cy >= GH ? 0 : grid[cy * GW + cx]);
  // Orient edges so the filled area is on the right (screen coords, y down).
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
    if (!grid[cy * GW + cx]) continue;
    if (!at(cx, cy - 1)) add(cx, cy, cx + 1, cy);
    if (!at(cx + 1, cy)) add(cx + 1, cy, cx + 1, cy + 1);
    if (!at(cx, cy + 1)) add(cx + 1, cy + 1, cx, cy + 1);
    if (!at(cx - 1, cy)) add(cx, cy + 1, cx, cy);
  }
  const loops: number[][] = [];
  for (const [start] of next) {
    while ((next.get(start)?.length ?? 0) > 0) {
      const loop: number[] = [];
      let cur = start;
      let guard = 0;
      while (guard++ < 200000) {
        const outs = next.get(cur);
        if (!outs || !outs.length) break;
        const nx = outs.pop()!;
        loop.push((cur % W1) * TERRITORY_CELL, Math.floor(cur / W1) * TERRITORY_CELL);
        cur = nx;
        if (cur === start) break;
      }
      if (loop.length >= 6) loops.push(simplify(loop));
    }
  }
  return loops;
}

/** Drop collinear points. */
function simplify(loop: number[]): number[] {
  const n = loop.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = [(i - 1 + n) % n, i, (i + 1) % n].map((k) => [loop[k * 2], loop[k * 2 + 1]]);
    const cross = (p[1][0] - p[0][0]) * (p[2][1] - p[1][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[1][0]);
    if (cross !== 0) out.push(p[1][0], p[1][1]);
  }
  return out;
}

export interface AllianceOutline { key: string; connected: Outline; disconnected: Outline }

const cache = new WeakMap<object, { sig: string; value: AllianceOutline[] }>();

export function territoryOutlines(s: GameState): AllianceOutline[] {
  const ts = s.territory;
  if (!ts) return [];
  let sig = '';
  for (const a of ts.alliances) for (const st of a.structures) sig += st.id + st.status + ',' + st.x + ',' + st.y + ';';
  for (const g of s.kingdom?.gates ?? []) sig += g.id + (g.owner ?? '-') + ';';
  const hit = cache.get(ts);
  if (hit && hit.sig === sig) return hit.value;
  const value: AllianceOutline[] = [];
  for (const a of ts.alliances) {
    const conn = connectivityOf(s, a.allianceKey).connected;
    const live = a.structures.filter(projects);
    const c = live.filter((st) => conn.has(st.id));
    const d = live.filter((st) => !conn.has(st.id));
    const cg = raster(c), dg = raster(d);
    value.push({
      key: a.allianceKey,
      connected: { loops: c.length ? traceLoops(cg) : [], fill: [] },
      disconnected: { loops: d.length ? traceLoops(dg) : [], fill: [] },
    });
    // Fill cells are re-derived when drawing via loops; keep raster for tint by storing run rectangles.
    value[value.length - 1].connected.fill = runs(cg);
    value[value.length - 1].disconnected.fill = runs(dg);
  }
  cache.set(ts, { sig, value });
  return value;
}

/** Horizontal runs of filled cells as [x, y, w, h] rectangles (world px) for the light tint. */
function runs(grid: Uint8Array): number[][] {
  const out: number[][] = [];
  for (let cy = 0; cy < GH; cy++) {
    let start = -1;
    for (let cx = 0; cx <= GW; cx++) {
      const on = cx < GW && grid[cy * GW + cx] === 1;
      if (on && start < 0) start = cx;
      if (!on && start >= 0) { out.push([start * TERRITORY_CELL, cy * TERRITORY_CELL, (cx - start) * TERRITORY_CELL, TERRITORY_CELL]); start = -1; }
    }
  }
  return out;
}

export type TerritoryColor = 'blue' | 'red' | 'green' | 'purple' | 'amber';
const RIVAL_COLORS: TerritoryColor[] = ['red', 'green', 'purple', 'amber'];
export const TERRITORY_HEX: Record<TerritoryColor, number> = { blue: 0x3b82f6, red: 0xe0413a, green: 0x3fae4a, purple: 0x9b59d0, amber: 0xe0a526 };

/** Stable colour for an alliance: the player's alliance is blue; rivals cycle through the recoloured variants. */
export function territoryColorOf(s: GameState, key: string): TerritoryColor {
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


