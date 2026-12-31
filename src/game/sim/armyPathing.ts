// Army and scout routing that enforces gate permissions on every part of the terrain path.
import { maskBlockedAt, maskZoneAt, MASK_MAP_W, MASK_MAP_H } from '../config/zoneMask';
import { segmentHitsBlocked, type PathGate } from './pathing';
import type { Point } from './types';

const C = 32;
const W = Math.ceil(MASK_MAP_W / C);
const H = Math.ceil(MASK_MAP_H / C);
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] as const;
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const center = (i: number): Point => ({ x: (i % W) * C + C / 2, y: Math.floor(i / W) * C + C / 2 });

interface Grid {
  labels: Int32Array;
  zones: Uint8Array;
  sizes: number[];
  portals: Map<number, { from: number; to: number }[]>;
}
let grid: Grid | null = null;

function neighbors(i: number, fn: (n: number) => void) {
  const x = i % W, y = (i - x) / W;
  for (let d = 0; d < DIRS.length; d++) {
    const [dx, dy] = DIRS[d];
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const n = ny * W + nx;
    if (d >= 4 && (maskBlockedAt(nx * C + C / 2, y * C + C / 2) || maskBlockedAt(x * C + C / 2, ny * C + C / 2))) continue;
    fn(n);
  }
}

function getGrid(): Grid {
  if (grid) return grid;
  const labels = new Int32Array(W * H).fill(-1);
  const zones = new Uint8Array(W * H);
  const blocked = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const p = center(i);
    zones[i] = maskZoneAt(p.x, p.y);
    blocked[i] = maskBlockedAt(p.x, p.y) ? 1 : 0;
  }
  const queue = new Int32Array(W * H);
  const sizes: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (blocked[i] || labels[i] >= 0) continue;
    const id = sizes.length;
    let head = 0, tail = 1;
    queue[0] = i; labels[i] = id;
    while (head < tail) {
      const c = queue[head++];
      neighbors(c, (n) => {
        if (blocked[n] || labels[n] >= 0 || zones[n] !== zones[c]) return;
        labels[n] = id; queue[tail++] = n;
      });
    }
    sizes.push(tail);
  }
  const portals = new Map<number, { from: number; to: number }[]>();
  for (let i = 0; i < W * H; i++) {
    if (labels[i] < 0) continue;
    neighbors(i, (n) => {
      if (labels[n] < 0 || zones[n] === zones[i]) return;
      let list = portals.get(labels[i]);
      if (!list) { list = []; portals.set(labels[i], list); }
      list.push({ from: i, to: n });
    });
  }
  grid = { labels, zones, sizes, portals };
  return grid;
}

export interface ZoneCrossing { from: number; to: number; x: number; y: number; distance: number }

/** Every change of zone along a polyline, with distance travelled to that crossing. */
export function pathZoneCrossings(path: readonly Point[]): ZoneCrossing[] {
  const out: ZoneCrossing[] = [];
  let travelled = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const len = dist(a, b);
    const steps = Math.max(1, Math.ceil(len / 8));
    let prev = maskZoneAt(a.x, a.y);
    for (let j = 1; j <= steps; j++) {
      const t = j / steps;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      const z = maskZoneAt(x, y);
      if (z !== prev) {
        out.push({ from: prev, to: z, x, y, distance: travelled + len * t });
        prev = z;
      }
    }
    travelled += len;
  }
  return out;
}

export function crossingGate<T extends { a: number; b: number; x: number; y: number }>(gates: readonly T[], c: { from: number; to: number; x: number; y: number }): T | undefined {
  let best: T | undefined, bd = Infinity;
  for (const g of gates) {
    if (!((g.a === c.from && g.b === c.to) || (g.b === c.from && g.a === c.to))) continue;
    const d = Math.hypot(g.x - c.x, g.y - c.y);
    if (d < bd) { bd = d; best = g; }
  }
  return best;
}

function gatesAllow(gates: readonly PathGate[], c: ZoneCrossing): boolean {
  return !!crossingGate(gates, c)?.passable;
}

class Heap {
  keys: number[] = [];
  vals: number[] = [];
  get size() { return this.vals.length; }
  push(k: number, v: number) {
    let i = this.vals.length;
    this.keys.push(k); this.vals.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= k) break;
      this.keys[i] = this.keys[p]; this.vals[i] = this.vals[p]; i = p;
    }
    this.keys[i] = k; this.vals[i] = v;
  }
  pop(): number {
    const out = this.vals[0];
    const k = this.keys.pop()!, v = this.vals.pop()!;
    if (this.vals.length) {
      let i = 0;
      while (true) {
        let l = i * 2 + 1, r = l + 1, m = i;
        const mk = m === i ? k : this.keys[m];
        let smallest = mk;
        if (l < this.vals.length && this.keys[l] < smallest) { m = l; smallest = this.keys[l]; }
        if (r < this.vals.length && this.keys[r] < smallest) m = r;
        if (m === i) break;
        this.keys[i] = this.keys[m]; this.vals[i] = this.vals[m]; i = m;
      }
      this.keys[i] = k; this.vals[i] = v;
    }
    return out;
  }
}

function allowedSegment(a: Point, b: Point, gates: readonly PathGate[]): boolean {
  if (a.x === b.x && a.y === b.y) return true;
  return pathZoneCrossings([a, b]).every((c) => gatesAllow(gates, c));
}

function clearWithin(a: Point, b: Point, zone: number): boolean {
  if (segmentHitsBlocked(a.x, a.y, b.x, b.y)) return false;
  const steps = Math.max(1, Math.ceil(dist(a, b) / 8));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (maskZoneAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) !== zone) return false;
  }
  return true;
}

/** Attach an exact map point to the coarse grid without moving it into another zone. */
function attach(p: Point): number {
  const g = getGrid();
  const sx = Math.max(0, Math.min(W - 1, Math.floor(p.x / C)));
  const sy = Math.max(0, Math.min(H - 1, Math.floor(p.y / C)));
  const zone = maskZoneAt(p.x, p.y);
  const own = sy * W + sx;
  if (g.labels[own] >= 0 && g.zones[own] === zone && clearWithin(p, center(own), zone)) return own;

  let best = -1, bestScore = Infinity;
  let fallback = -1, fallbackScore = Infinity;
  for (let r = 1; r <= 24; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
      const x = sx + dx, y = sy + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const n = y * W + x;
      if (g.labels[n] < 0 || g.zones[n] !== zone) continue;
      const q = center(n), d = dist(p, q);
      const penalty = g.sizes[g.labels[n]] < 10 ? 1000 : 0;
      if (d + penalty < fallbackScore) { fallback = n; fallbackScore = d + penalty; }
      if (d + penalty < bestScore && clearWithin(p, q, zone)) { best = n; bestScore = d + penalty; }
    }
    // Search one additional ring to account for diagonal distances.
    if (best >= 0 && r * C > bestScore + C) break;
    if (best < 0 && fallback >= 0 && r >= 6 && maskBlockedAt(p.x, p.y)) break;
  }
  return best >= 0 ? best : fallback;
}

let scores: Float32Array | null = null;
let parents: Int32Array | null = null;
let stamps: Uint32Array | null = null;
let closedStamps: Uint32Array | null = null;
let stamp = 0;

function leg(a: Point, start: number, end: number, b: Point): Point[] | null {
  const g = getGrid();
  const zoneA = g.zones[start], zoneB = g.zones[end];
  if (zoneA !== zoneB || g.labels[start] !== g.labels[end]) return null;
  const zone = zoneA;
  if (clearWithin(a, b, zone)) return [b];

  if (!scores) {
    scores = new Float32Array(W * H);
    parents = new Int32Array(W * H);
    stamps = new Uint32Array(W * H);
    closedStamps = new Uint32Array(W * H);
  }
  stamp++;
  const open = new Heap();
  scores[start] = 0; stamps![start] = stamp; parents![start] = -1;
  open.push(dist(center(start), center(end)) / C, start);
  let found = false;
  while (open.size) {
    const cur = open.pop();
    if (closedStamps![cur] === stamp) continue;
    closedStamps![cur] = stamp;
    if (cur === end) { found = true; break; }
    neighbors(cur, (n) => {
      if (g.labels[n] !== g.labels[start] || closedStamps![n] === stamp) return;
      const dx = Math.abs((n % W) - (cur % W)), dy = Math.abs(Math.floor(n / W) - Math.floor(cur / W));
      const ng = scores![cur] + (dx && dy ? Math.SQRT2 : 1);
      if (stamps![n] !== stamp || ng < scores![n]) {
        stamps![n] = stamp; scores![n] = ng; parents![n] = cur;
        open.push(ng + Math.hypot((n % W) - (end % W), Math.floor(n / W) - Math.floor(end / W)), n);
      }
    });
  }
  if (!found) return null;
  const raw: Point[] = [b];
  for (let c = end; c !== -1; c = parents![c]) {
    if (c !== end) raw.push(center(c));
  }
  raw.reverse();
  if (start === end) return clearWithin(a, b, zone) ? [b] : [center(start), b];
  // Ensure the route enters the grid from the attached starting cell.
  const full: Point[] = [a, center(start), ...raw];
  const out: Point[] = [];
  let i = 0;
  while (i < full.length - 1) {
    let best = i + 1;
    for (let j = full.length - 1; j > i + 1; j--) {
      if (clearWithin(full[i], full[j], zone)) { best = j; break; }
    }
    out.push(full[best]);
    i = best;
  }
  return out;
}

interface Approach { comp: number; cell: number; point: Point }
const approachCache = new Map<string, Approach[]>();

/** Closest open point to a gate in each connected part of either bordering zone. */
function approaches(gate: PathGate): Approach[] {
  const key = [gate.id, gate.a, gate.b, gate.x, gate.y].join(',');
  const hit = approachCache.get(key);
  if (hit) return hit;
  const g = getGrid();
  const best = new Map<number, Approach>();
  const centerCell = attach(gate);
  const cc = centerCell >= 0 ? g.labels[centerCell] : -1;
  for (let i = 0; i < W * H; i++) {
    const comp = g.labels[i];
    if (comp < 0 || (g.zones[i] !== gate.a && g.zones[i] !== gate.b)) continue;
    const p = center(i);
    const old = best.get(comp);
    if (!old || dist(p, gate) < dist(old.point, gate)) best.set(comp, { comp, cell: i, point: p });
  }
  if (cc >= 0 && (maskZoneAt(gate.x, gate.y) === gate.a || maskZoneAt(gate.x, gate.y) === gate.b)) {
    best.set(cc, { comp: cc, cell: centerCell, point: { x: gate.x, y: gate.y } });
  }
  const result = [...best.values()].sort((a, b) => dist(a.point, gate) - dist(b.point, gate));
  if (approachCache.size > 100) approachCache.clear();
  approachCache.set(key, result);
  return result;
}

interface Step { from: Point; to: Point; fromCell: number; toCell: number; prev: number }

/** Find a route through open terrain and permitted gates only. Null means no legal route exists. */
export function findArmyPath(
  sx: number, sy: number, tx: number, ty: number,
  gates: PathGate[], targetGateId?: string,
): Point[] | null {
  const g = getGrid();
  const start = { x: sx, y: sy };
  const target = { x: tx, y: ty };
  const gate = targetGateId ? gates.find((q) => q.id === targetGateId) : undefined;
  const sc = attach(start);
  if (sc < 0) return null;
  const startComp = g.labels[sc];

  const costs = new Map<number, number>([[startComp, 0]]);
  const positions = new Map<number, Point>([[startComp, start]]);
  const prev = new Map<number, Step>();
  const done = new Set<number>();

  // Quick path for nearby points in the same zone.
  let directEnd = -1;
  if (!gate) {
    directEnd = attach(target);
    if (directEnd < 0) return null;
    if (maskZoneAt(sx, sy) === maskZoneAt(tx, ty) && clearWithin(start, target, maskZoneAt(sx, sy))) {
      return [start, target];
    }
  }

  while (true) {
    let cur = -1, cost = Infinity;
    for (const [c, d] of costs) if (!done.has(c) && d < cost) { cur = c; cost = d; }
    if (cur < 0) break;
    done.add(cur);
    if (!gate && cur === g.labels[directEnd]) break;
    const pos = positions.get(cur)!;
    const list = g.portals.get(cur) ?? [];
    // Keep the best crossing into each neighboring component.
    const choices = new Map<number, { step: Step; cost: number }>();
    for (const p of list) {
      const from = center(p.from), to = center(p.to);
      const crossing = { from: g.zones[p.from], to: g.zones[p.to], x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, distance: 0 };
      if (!gatesAllow(gates, crossing)) continue;
      const nc = cost + dist(pos, from) + dist(from, to);
      const next = g.labels[p.to];
      if (done.has(next) || nc >= (costs.get(next) ?? Infinity)) continue;
      const old = choices.get(next);
      if (!old || nc < old.cost) choices.set(next, { cost: nc, step: { from, to, fromCell: p.from, toCell: p.to, prev: cur } });
    }
    for (const [next, choice] of choices) {
      costs.set(next, choice.cost);
      positions.set(next, choice.step.to);
      prev.set(next, choice.step);
    }
  }

  let end: Point;
  let ec: number;
  if (gate) {
    const candidates = approaches(gate).filter((a) => costs.has(a.comp));
    if (!candidates.length) return null;
    const ownZone = maskZoneAt(sx, sy);
    const own = ownZone === gate.a || ownZone === gate.b
      ? candidates.filter((a) => g.zones[a.cell] === ownZone)
      : [];
    // Stay on the directly connected near side rather than looping through other gates to a disconnected pocket.
    const local = own.filter((a) => a.comp === startComp);
    if (local.length) own.splice(0, own.length, ...local);
    let chosen: Approach;
    if (own.length) {
      // The attacker's own side wins, even when an allied route reaches the far side.
      chosen = own[0];
    } else {
      chosen = candidates[0];
      let best = Infinity;
      const centers = candidates.filter((a) => a.point.x === gate.x && a.point.y === gate.y);
      for (const a of centers.length ? centers : candidates) {
        const cost = costs.get(a.comp)! + dist(positions.get(a.comp)!, a.point);
        if (cost < best) { best = cost; chosen = a; }
      }
    }
    end = { ...chosen.point };
    ec = chosen.cell;
  } else {
    ec = directEnd;
    if (!costs.has(g.labels[ec])) return null;
    end = target;
  }

  const chain: Step[] = [];
  for (let c = g.labels[ec]; c !== startComp;) {
    const step = prev.get(c);
    if (!step) return null;
    chain.push(step);
    c = step.prev;
  }
  chain.reverse();

  // Preserve the visual crossing through each gate's center where the gate's center belongs to these components.
  for (const step of chain) {
    const gate = crossingGate(gates, {
      from: g.zones[step.fromCell], to: g.zones[step.toCell],
      x: (step.from.x + step.to.x) / 2, y: (step.from.y + step.to.y) / 2,
    });
    if (!gate) continue;
    const gc = attach(gate);
    if (gc < 0) continue;
    const point = { x: gate.x, y: gate.y };
    if (g.labels[gc] === g.labels[step.fromCell] &&
        !segmentHitsBlocked(point.x, point.y, step.to.x, step.to.y) &&
        allowedSegment(point, step.to, gates) &&
        clearWithin(point, center(gc), g.zones[gc])) {
      step.from = point; step.fromCell = gc;
    } else if (g.labels[gc] === g.labels[step.toCell] &&
        !segmentHitsBlocked(step.from.x, step.from.y, point.x, point.y) &&
        allowedSegment(step.from, point, gates) &&
        clearWithin(point, center(gc), g.zones[gc])) {
      step.to = point; step.toCell = gc;
    }
  }

  const out: Point[] = [{ ...start }];
  let a = start, ac = sc;
  const append = (ps: Point[]) => {
    for (const p of ps) {
      const r = { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
      if (dist(out[out.length - 1], r) > 0.01) out.push(r);
    }
  };
  for (const step of chain) {
    const ps = leg(a, ac, step.fromCell, step.from);
    if (!ps) return null;
    append(ps);
    append([step.to]);
    a = step.to; ac = step.toCell;
  }
  const last = leg(a, ac, ec, end);
  if (!last) return null;
  append(last);
  if (out.length < 2) out.push({ ...end });

  return allowedPath(out, gates) ? out : null;
}

function allowedPath(path: readonly Point[], gates: readonly PathGate[]): boolean {
  return pathZoneCrossings(path).every((c) => gatesAllow(gates, c));
}

/** Garrison withdrawing from a gate whose center is separated from home: leave from the nearest reachable approach. */
export function findGateWithdrawal(gate: PathGate, home: Point, gates: PathGate[]): Point[] | null {
  const g = getGrid();
  const hc = attach(home);
  if (hc < 0) return null;
  const candidates = approaches(gate)
    .filter((a) => g.sizes[a.comp] >= 100)
    .sort((a, b) => {
      const az = g.zones[a.cell] === g.zones[hc] ? 0 : 1;
      const bz = g.zones[b.cell] === g.zones[hc] ? 0 : 1;
      return az - bz || dist(a.point, gate) - dist(b.point, gate);
    });
  for (const a of candidates) {
    if (a.point.x === gate.x && a.point.y === gate.y) continue;
    if (g.labels[hc] !== a.comp) continue;
    const p = findArmyPath(a.point.x, a.point.y, home.x, home.y, gates);
    if (p) return p;
  }
  for (const a of candidates) {
    if (a.point.x === gate.x && a.point.y === gate.y) continue;
    const p = findArmyPath(a.point.x, a.point.y, home.x, home.y, gates);
    if (p) return p;
  }
  return null;
}
