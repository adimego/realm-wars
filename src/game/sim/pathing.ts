// Strict terrain-aware, gate-routed march pathfinding.
// Armies must cross between zones through the 20 open gate passes and never cut across
// painted mountains, rivers, cliffs, moats, or ocean.
import { maskBlockedAt, maskZoneAt, MASK_MAP_W, MASK_MAP_H } from '../config/zoneMask';
import type { Point } from './types';

export interface PathGate {
  id: string;
  a: number;
  b: number;
  x: number;
  y: number;
  passable: boolean;
}

const COARSE_PX = 32; // 4 mask cells per coarse step (450 x 338 grid)
const CW = Math.ceil(MASK_MAP_W / COARSE_PX);
const CH = Math.ceil(MASK_MAP_H / COARSE_PX);

let coarseBlocked: Uint8Array | null = null;
function getCoarseBlocked(): Uint8Array {
  if (coarseBlocked) return coarseBlocked;
  const arr = new Uint8Array(CW * CH);
  for (let cy = 0; cy < CH; cy++) {
    const wy = cy * COARSE_PX + COARSE_PX * 0.5;
    for (let cx = 0; cx < CW; cx++) {
      const wx = cx * COARSE_PX + COARSE_PX * 0.5;
      // Mark coarse cell passable if its center is open (gates are ~180px wide, so multiple coarse cells span every gate)
      arr[cy * CW + cx] = maskBlockedAt(wx, wy) ? 1 : 0;
    }
  }
  coarseBlocked = arr;
  return arr;
}

/** True if the straight line segment from (ax, ay) to (bx, by) hits any blocked terrain cell. */
export function segmentHitsBlocked(ax: number, ay: number, bx: number, by: number, stepPx = 8): boolean {
  const dx = bx - ax, dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1) return false;
  const steps = Math.max(2, Math.ceil(len / stepPx));
  // Skip tiny endpoints (within 16px) so entities standing near a landmark edge still depart cleanly
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (maskBlockedAt(ax + dx * t, ay + dy * t)) return true;
  }
  return false;
}

function nearestOpenCoarse(wx: number, wy: number): [number, number] {
  const blk = getCoarseBlocked();
  const sx = Math.max(0, Math.min(CW - 1, Math.floor(wx / COARSE_PX)));
  const sy = Math.max(0, Math.min(CH - 1, Math.floor(wy / COARSE_PX)));
  if (!blk[sy * CW + sx]) return [sx, sy];
  for (let r = 1; r <= 12; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const nx = sx + dx, ny = sy + dy;
        if (nx >= 0 && nx < CW && ny >= 0 && ny < CH && !blk[ny * CW + nx]) return [nx, ny];
      }
    }
  }
  return [sx, sy];
}

// Lightweight binary min-heap for A*
class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    let i = this.k.length;
    this.k.push(key); this.v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= this.k[i]) break;
      const tk = this.k[p]; this.k[p] = this.k[i]; this.k[i] = tk;
      const tv = this.v[p]; this.v[p] = this.v[i]; this.v[i] = tv;
      i = p;
    }
  }
  pop(): number {
    const out = this.v[0];
    const lk = this.k.pop()!, lv = this.v.pop()!;
    if (this.k.length > 0) {
      this.k[0] = lk; this.v[0] = lv;
      let i = 0;
      const n = this.k.length;
      while (true) {
        let l = (i << 1) + 1, r = l + 1, m = i;
        if (l < n && this.k[l] < this.k[m]) m = l;
        if (r < n && this.k[r] < this.k[m]) m = r;
        if (m === i) break;
        const tk = this.k[m]; this.k[m] = this.k[i]; this.k[i] = tk;
        const tv = this.v[m]; this.v[m] = this.v[i]; this.v[i] = tv;
        i = m;
      }
    }
    return out;
  }
}

const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142],
] as const;

/** A* on the 32px coarse grid between two world points, followed by line-of-sight string-pulling. */
function routeLeg(ax: number, ay: number, bx: number, by: number): Point[] {
  if (!segmentHitsBlocked(ax, ay, bx, by)) return [{ x: bx, y: by }];
  const blk = getCoarseBlocked();
  const [sx, sy] = nearestOpenCoarse(ax, ay);
  const [gx, gy] = nearestOpenCoarse(bx, by);
  const startIdx = sy * CW + sx;
  const goalIdx = gy * CW + gx;
  if (startIdx === goalIdx) return [{ x: bx, y: by }];

  const total = CW * CH;
  const gScore = new Float32Array(total);
  gScore.fill(1e9);
  const parent = new Int32Array(total);
  parent.fill(-1);
  const closed = new Uint8Array(total);
  const open = new MinHeap();
  gScore[startIdx] = 0;
  open.push(Math.hypot(gx - sx, gy - sy), startIdx);

  let found = false;
  let expansions = 0;
  const MAX_EXP = 35_000;
  while (open.size > 0 && expansions++ < MAX_EXP) {
    const cur = open.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === goalIdx) { found = true; break; }
    const cx = cur % CW, cy = (cur - cx) / CW;
    const cg = gScore[cur];
    for (let d = 0; d < 8; d++) {
      const nx = cx + DIRS[d][0], ny = cy + DIRS[d][1];
      if (nx < 0 || nx >= CW || ny < 0 || ny >= CH) continue;
      const ni = ny * CW + nx;
      if (closed[ni] || blk[ni]) continue;
      // Prevent diagonal corner-cutting through blocked terrain
      if (d >= 4 && (blk[cy * CW + nx] || blk[ny * CW + cx])) continue;
      const ng = cg + DIRS[d][2];
      if (ng < gScore[ni]) {
        gScore[ni] = ng;
        parent[ni] = cur;
        open.push(ng + Math.hypot(gx - nx, gy - ny), ni);
      }
    }
  }

  if (!found) return [{ x: bx, y: by }];

  const raw: Point[] = [];
  let cur = goalIdx;
  while (cur !== -1 && cur !== startIdx) {
    const cx = cur % CW, cy = (cur - cx) / CW;
    raw.push({ x: cx * COARSE_PX + COARSE_PX * 0.5, y: cy * COARSE_PX + COARSE_PX * 0.5 });
    cur = parent[cur];
  }
  raw.reverse();
  if (raw.length > 0) raw[raw.length - 1] = { x: bx, y: by };
  else raw.push({ x: bx, y: by });

  // String-pull / line-of-sight smooth from (ax, ay) through raw
  const full: Point[] = [{ x: ax, y: ay }, ...raw];
  const smooth: Point[] = [];
  let i = 0;
  while (i < full.length - 1) {
    let best = i + 1;
    // Try farthest visible vertex
    for (let j = full.length - 1; j > i + 1; j--) {
      if (!segmentHitsBlocked(full[i].x, full[i].y, full[j].x, full[j].y)) {
        best = j;
        break;
      }
    }
    smooth.push({ x: Math.round(full[best].x), y: Math.round(full[best].y) });
    i = best;
  }
  return smooth;
}

/** Find shortest sequence of gate waypoints between two zones using Dijkstra weighted by world distance. */
export function gateWaypointsBetween(
  sx: number, sy: number, tx: number, ty: number,
  gates: PathGate[], targetGateId?: string, allowClosed = false,
): Point[] {
  const fromZone = maskZoneAt(sx, sy);
  const targetGate = targetGateId ? gates.find((g) => g.id === targetGateId) : undefined;
  const targetZones = targetGate ? [targetGate.a, targetGate.b] : [maskZoneAt(tx, ty)];
  if (targetZones.includes(fromZone)) return [];

  // Dijkstra over zones using passable gates (or all gates if allowClosed, e.g. scouts/returns)
  const distZ = new Map<number, number>([[fromZone, 0]]);
  const posZ = new Map<number, Point>([[fromZone, { x: sx, y: sy }]]);
  const prev = new Map<number, { z: number; g: PathGate }>();
  const visited = new Set<number>();

  while (true) {
    let bestZ = -1, bestD = Infinity;
    for (const [z, d] of distZ) {
      if (!visited.has(z) && d < bestD) { bestD = d; bestZ = z; }
    }
    if (bestZ === -1) break;
    visited.add(bestZ);
    if (targetZones.includes(bestZ)) {
      const chain: Point[] = [];
      let cur = bestZ;
      while (cur !== fromZone) {
        const p = prev.get(cur)!;
        chain.push({ x: p.g.x, y: p.g.y });
        cur = p.z;
      }
      chain.reverse();
      return chain;
    }
    const pFrom = posZ.get(bestZ)!;
    for (const g of gates) {
      if (!allowClosed && !g.passable) continue;
      if (g.a !== bestZ && g.b !== bestZ) continue;
      const nxt = g.a === bestZ ? g.b : g.a;
      if (visited.has(nxt)) continue;
      const nd = bestD + Math.hypot(g.x - pFrom.x, g.y - pFrom.y);
      if (nd < (distZ.get(nxt) ?? Infinity)) {
        distZ.set(nxt, nd);
        posZ.set(nxt, { x: g.x, y: g.y });
        prev.set(nxt, { z: bestZ, g });
      }
    }
  }
  return [];
}

/**
 * Compute a complete, terrain-valid march polyline from (sx, sy) to (tx, ty),
 * routing through the exact gate pass coordinates for cross-zone marches and around any
 * mountains, rivers, cliffs, or moats.
 */
export function computeMarchPath(
  sx: number, sy: number, tx: number, ty: number,
  gates: PathGate[], targetGateId?: string, allowClosed = false,
): Point[] {
  const gatePts = gateWaypointsBetween(sx, sy, tx, ty, gates, targetGateId, allowClosed);
  const anchors: Point[] = [{ x: sx, y: sy }, ...gatePts, { x: tx, y: ty }];
  const out: Point[] = [{ x: Math.round(sx), y: Math.round(sy) }];
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i], b = anchors[i + 1];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 2) continue;
    const leg = routeLeg(a.x, a.y, b.x, b.y);
    for (const pt of leg) {
      const last = out[out.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 2) out.push(pt);
    }
  }
  if (out.length < 2) out.push({ x: Math.round(tx), y: Math.round(ty) });
  return out;
}

export function pathLength(pts: readonly Point[]): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) sum += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return sum;
}

export function pointAlongPath(pts: readonly Point[], frac: number): { x: number; y: number; dx: number; dy: number } {
  if (!pts.length) return { x: 0, y: 0, dx: 1, dy: 0 };
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, dx: 1, dy: 0 };
  const f = Math.max(0, Math.min(1, frac));
  const total = pathLength(pts);
  if (total < 1e-4) return { x: pts[0].x, y: pts[0].y, dx: 1, dy: 0 };
  let target = f * total;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1].x, ay = pts[i - 1].y;
    const bx = pts[i].x, by = pts[i].y;
    const seg = Math.hypot(bx - ax, by - ay);
    if (target <= seg || i === pts.length - 1) {
      const t = seg > 1e-4 ? Math.max(0, Math.min(1, target / seg)) : 0;
      return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, dx: bx - ax, dy: by - ay };
    }
    target -= seg;
  }
  const last = pts[pts.length - 1], prev = pts[pts.length - 2];
  return { x: last.x, y: last.y, dx: last.x - prev.x, dy: last.y - prev.y };
}

export function reversePath(pts: readonly Point[]): Point[] {
  return [...pts].reverse().map((p) => ({ x: p.x, y: p.y }));
}
