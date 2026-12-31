// Gate territory: a narrow corridor through each pass and a wide lobe of open land on either side.
// Shapes depend only on the gate and the terrain, so Solo, Multiplayer and the renderer agree.
import { MAP_W, MAP_H, MAP_EDGE_MARGIN, footprintOnBlocked, isWaterAt, inStreamWater } from '../config/world';
import { maskBlockedAt } from '../config/zoneMask';
import { zoneAt, zoneCenter, type Gate } from './kingdom';

export interface GateGeom { id: string; x: number; y: number; a: number; b: number }
interface Taper { ax: number; ay: number; bx: number; by: number; ra: number; rb: number; h: number; c: number }
export interface GateSide {
  zone: number;
  angle: number;
  x: number;
  y: number;
  radius: number;
  parts: Taper[];
}
export interface GateShape {
  x: number;
  y: number;
  a: number;
  b: number;
  sides: [GateSide, GateSide];
  extent: number;
}

export function gateLandBuildable(x: number, y: number): boolean {
  const e = MAP_EDGE_MARGIN.other;
  if (x < e || y < e || x > MAP_W - e || y > MAP_H - e) return false;
  return !(maskBlockedAt(x, y) || isWaterAt(x, y) || inStreamWater(x, y) || footprintOnBlocked(x, y, 'other'));
}

function taper(ax: number, ay: number, bx: number, by: number, ra: number, rb: number): Taper {
  const h = (bx - ax) ** 2 + (by - ay) ** 2;
  return { ax, ay, bx, by, ra, rb, h, c: Math.sqrt(Math.max(0, h - (ra - rb) ** 2)) };
}

/** Signed distance to the convex hull of two circles; exact Euclidean distance outside the shape. */
function taperDistance(t: Taper, x: number, y: number): number {
  const px = x - t.ax, py = y - t.ay;
  if (t.h === 0 || t.c === 0) {
    return Math.min(Math.hypot(px, py) - t.ra, Math.hypot(x - t.bx, y - t.by) - t.rb);
  }
  const dx = t.bx - t.ax, dy = t.by - t.ay;
  const qx = Math.abs(px * dy - py * dx) / t.h;
  const qy = (px * dx + py * dy) / t.h;
  const b = t.ra - t.rb;
  const d = t.c * qy - b * qx;
  if (d < 0) return Math.hypot(px, py) - t.ra;
  if (d > t.c) return Math.hypot(x - t.bx, y - t.by) - t.rb;
  return t.c * qx + b * qy - t.ra;
}

export function gateSideDistance(side: GateSide, x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i < side.parts.length; i++) {
    const d = taperDistance(side.parts[i], x, y);
    if (d < best) best = d;
  }
  return best;
}

function makeSide(g: GateGeom, zone: number, angle: number, distance: number, radius: number): GateSide {
  const ux = Math.cos(angle), uy = Math.sin(angle);
  const x = g.x + ux * distance, y = g.y + uy * distance;
  const neck = distance * 0.38;
  const nx = g.x + ux * neck, ny = g.y + uy * neck;
  const lateral = radius * 0.3;
  const lr = radius * 0.86;
  return {
    zone, angle, x, y, radius,
    parts: [
      taper(g.x, g.y, nx, ny, 72, 100),
      taper(nx, ny, x, y, 100, radius),
      // Widen the lobe across the approach so several Watchposts fit side by side.
      taper(x - uy * lateral, y + ux * lateral, x + uy * lateral, y - ux * lateral, lr, lr),
    ],
  };
}

const angleDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function approachAngle(g: GateGeom, zone: number, fallbackOffset = 0): number {
  const c = zoneCenter(zone);
  const base = Math.atan2(c.y - g.y, c.x - g.x) + fallbackOffset;
  let best = base, bestScore = -Infinity;
  for (let i = -10; i <= 10; i++) {
    const off = i * Math.PI / 18;
    const angle = base + off;
    let score = 0;
    for (let d = 80; d <= 400; d += 40) {
      const x = g.x + Math.cos(angle) * d, y = g.y + Math.sin(angle) * d;
      if (zoneAt(x, y) !== zone) continue;
      score += maskBlockedAt(x, y) ? 0.25 : 1;
    }
    score = score / 9 - Math.abs(off) * 0.12;
    if (score > bestScore + 1e-9) { bestScore = score; best = angle; }
  }
  return best;
}

export interface GateObstacle { x: number; y: number; radius: number }
interface Evaluation { side: GateSide; score: number; good: boolean }

type LandGrid = (dx: number, dy: number) => boolean;

function evaluate(g: GateGeom, side: GateSide, off: number, distance: number, land: LandGrid, obstacles: GateObstacle[]): Evaluation {
  const step = 80;
  const reach = side.radius * 1.2;
  let open = 0, total = 0;
  const spots: [number, number][] = [];
  const ox = Math.round((side.x - g.x) / step) * step, oy = Math.round((side.y - g.y) / step) * step;
  const n = Math.ceil(reach / step);
  for (let gy = -n; gy <= n; gy++) for (let gx = -n; gx <= n; gx++) {
    const ix = ox + gx * step, iy = oy + gy * step;
    const x = g.x + ix, y = g.y + iy;
    if (gateSideDistance(side, x, y) > 0) continue;
    if (Math.hypot(x - side.x, y - side.y) > side.radius * 1.2) continue;
    total++;
    if (zoneAt(x, y) !== side.zone || Math.hypot(x - g.x, y - g.y) < 200) continue;
    if (obstacles.some((o) => Math.hypot(x - o.x, y - o.y) < o.radius)) continue;
    if (!land(ix, iy)) continue;
    open++;
    spots.push([x, y]);
  }
  let corridor = 0, corridorTotal = 0;
  for (let d = 120; d <= distance; d += 60) {
    const x = g.x + Math.cos(side.angle) * d, y = g.y + Math.sin(side.angle) * d;
    corridorTotal++;
    if (zoneAt(x, y) === side.zone && !maskBlockedAt(x, y)) corridor++;
  }
  const area = open * step * step;
  const fraction = total ? open / total : 0;
  const path = corridorTotal ? corridor / corridorTotal : 0;
  const picked: [number, number][] = [];
  // Prefer comfortable spacing when measuring whether a lobe holds three Watchposts.
  spots.sort((p, q) => Math.hypot(p[0] - side.x, p[1] - side.y) - Math.hypot(q[0] - side.x, q[1] - side.y));
  for (const p of spots) {
    if (picked.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= 210)) picked.push(p);
    if (picked.length === 3) break;
  }
  let blocked = 0;
  for (const o of obstacles) if (gateSideDistance(side, o.x, o.y) < o.radius) blocked++;
  const score = Math.min(1, area / 180000) * 0.65 + fraction * 0.45 + path * 0.35 + picked.length * 0.15 - Math.abs(off) * 0.3 - blocked * 2;
  const good = area >= 160000 && fraction >= 0.62 && picked.length >= 3 && path >= 0.7 && blocked === 0;
  return { side, score, good };
}

const cache = new Map<string, GateShape>();

function compute(g: GateGeom, obstacles: GateObstacle[] = []): GateShape {
  // Shared sampling lattice: neighbouring candidates reuse the same terrain checks.
  const known = new Map<number, boolean>();
  const land: LandGrid = (dx, dy) => {
    const key = (Math.round(dx / 80) + 100) * 256 + Math.round(dy / 80) + 100;
    let v = known.get(key);
    if (v === undefined) { v = gateLandBuildable(g.x + dx, g.y + dy); known.set(key, v); }
    return v;
  };
  const sides: GateSide[] = [];
  for (let index = 0; index < 2; index++) {
    const zone = index === 0 ? g.a : g.b;
    let base = approachAngle(g, zone);
    if (index === 1 && g.a === g.b) base = sides[0].angle + Math.PI;
    let best: Evaluation | null = null;
    let chosen: GateSide | null = null;
    for (let distance = 320; distance <= 920 && !chosen; distance += 60) {
      const radius = distance < 680 ? 290 : 320;
      let atDistance: Evaluation | null = null;
      for (let i = -8; i <= 8; i++) {
        const off = i * Math.PI / 18;
        const angle = base + off;
        // Keep the two lobes on opposite sides of the pass.
        if (index === 1 && Math.abs(angleDiff(angle, sides[0].angle)) < Math.PI / 2) continue;
        const side = makeSide(g, zone, angle, distance, radius);
        const ev = evaluate(g, side, off, distance, land, obstacles);
        if (!best || ev.score > best.score) best = ev;
        if (ev.good && (!atDistance || ev.score > atDistance.score)) atDistance = ev;
      }
      if (atDistance) chosen = (atDistance as Evaluation).side;
    }
    if (!chosen) {
      // Wider search only when the usual approaches did not provide enough open land.
      for (let distance = 320; distance <= 1100; distance += 130) {
        for (let i = 0; i < 24; i++) {
          const angle = base + i * Math.PI / 12;
          if (index === 1 && Math.abs(angleDiff(angle, sides[0].angle)) < Math.PI / 2) continue;
          const ev = evaluate(g, makeSide(g, zone, angle, distance, 320), angleDiff(angle, base), distance, land, obstacles);
          if (!best || ev.score > best.score) best = ev;
        }
      }
      chosen = best ? (best as Evaluation).side : makeSide(g, zone, base, 400, 290);
    }
    sides.push(chosen);
  }
  let extent = 80;
  for (const s of sides) for (const p of s.parts) {
    extent = Math.max(extent, Math.hypot(p.ax - g.x, p.ay - g.y) + p.ra, Math.hypot(p.bx - g.x, p.by - g.y) + p.rb);
  }
  return { x: g.x, y: g.y, a: g.a, b: g.b, sides: [sides[0], sides[1]], extent };
}

interface ShapeSource {
  x: number;
  y: number;
  id?: string;
  a?: number;
  b?: number;
  gateRing?: { id: string; a: number; b: number };
}
const objectCache = new WeakMap<object, GateShape>();

export function gateShape(src: Gate | ShapeSource): GateShape {
  const source = src as ShapeSource;
  const a = source.gateRing ? source.gateRing.a : source.a!;
  const b = source.gateRing ? source.gateRing.b : source.b!;
  const hit = objectCache.get(src);
  if (hit && hit.x === src.x && hit.y === src.y && hit.a === a && hit.b === b) return hit;
  const key = src.x + ',' + src.y + ',' + a + ',' + b;
  let shape = cache.get(key);
  if (!shape) {
    shape = compute({ id: src.id ?? '', x: src.x, y: src.y, a, b });
    if (cache.size > 200) cache.clear();
    cache.set(key, shape);
  }
  objectCache.set(src, shape);
  return shape;
}

export type ShapedGate = Gate | ShapeSource;

function remember(key: string, shape: GateShape): GateShape {
  if (cache.size > 300) cache.clear();
  cache.set(key, shape);
  return shape;
}

/** Choose a world's gate shape, steering lobes away from nearby landmarks and Docks. */
export function adaptGateShape(g: Gate, objectives: readonly { x: number; y: number }[], objectiveRadius: number): GateShape {
  const key = g.x + ',' + g.y + ',' + g.a + ',' + g.b;
  let base = cache.get(key);
  if (!base) base = remember(key, compute({ id: g.id, x: g.x, y: g.y, a: g.a, b: g.b }));
  const near = objectives.filter((o) => Math.hypot(o.x - g.x, o.y - g.y) < 1600 + objectiveRadius);
  let shape = base;
  if (near.some((o) => Math.min(gateSideDistance(base!.sides[0], o.x, o.y), gateSideDistance(base!.sides[1], o.x, o.y)) < objectiveRadius)) {
    const obstacles = near.map((o) => ({ x: o.x, y: o.y, radius: objectiveRadius }));
    const adaptedKey = key + '|' + obstacles.map((o) => o.x + ',' + o.y + ',' + o.radius).join(';');
    shape = cache.get(adaptedKey) ?? remember(adaptedKey, compute({ id: g.id, x: g.x, y: g.y, a: g.a, b: g.b }, obstacles));
  }
  objectCache.set(g, shape);
  return shape;
}

export function copyGateShape(from: ShapedGate, to: ShapedGate): void {
  const shape = objectCache.get(from);
  if (shape && shape.x === to.x && shape.y === to.y) objectCache.set(to, shape);
}

/** Signed distance to the union of both sides; negative inside. Not clipped to zones. */
export function gateShapeDistance(src: Gate | ShapeSource, x: number, y: number): number {
  const s = gateShape(src);
  return Math.min(gateSideDistance(s.sides[0], x, y), gateSideDistance(s.sides[1], x, y));
}

export function insideGateShape(src: Gate | ShapeSource, x: number, y: number, zone = zoneAt(x, y)): boolean {
  const s = gateShape(src);
  const dx = x - s.x, dy = y - s.y;
  if (dx * dx + dy * dy > s.extent * s.extent) return false;
  // Both parts form one continuous corridor across the two zones joined by the gate.
  if (zone !== s.a && zone !== s.b) return false;
  for (let i = 0; i < 2; i++) if (gateSideDistance(s.sides[i], x, y) <= 0) return true;
  return false;
}

/** Signed distance from a circular structure to the portion of a gate shape in the structure's zone. */
export function circleToGateShape(src: Gate | ShapeSource, x: number, y: number, radius: number, zone?: number): number {
  const s = gateShape(src);
  let best = Infinity;
  if (zone !== undefined && zone !== s.a && zone !== s.b) return Infinity;
  for (let i = 0; i < 2; i++) best = Math.min(best, gateSideDistance(s.sides[i], x, y) - radius);
  return best;
}

/** Signed gap between two gate shapes. */
export function gateShapesDistance(p: Gate | ShapeSource, q: Gate | ShapeSource): number {
  const a = gateShape(p), b = gateShape(q);
  if (Math.hypot(a.x - b.x, a.y - b.y) > a.extent + b.extent + 600) return Infinity;
  let best = Infinity;
  // Sample the boundary of each component; used only for the uncommon case of nearby gates.
  const scan = (u: GateShape, v: GateShape): void => {
    for (const side of u.sides) {
      const points: [number, number][] = [];
      for (const t of side.parts) {
        const steps = Math.max(1, Math.ceil(Math.sqrt(t.h) / 100));
        for (let j = 0; j <= steps; j++) {
          const f = j / steps;
          const cx = t.ax + (t.bx - t.ax) * f, cy = t.ay + (t.by - t.ay) * f;
          const r = t.ra + (t.rb - t.ra) * f;
          points.push([cx, cy]);
          for (let k = 0; k < 16; k++) points.push([cx + Math.cos(k * Math.PI / 8) * r, cy + Math.sin(k * Math.PI / 8) * r]);
        }
      }
      for (const [x, y] of points) best = Math.min(best, Math.min(gateSideDistance(v.sides[0], x, y), gateSideDistance(v.sides[1], x, y)));
    }
  };
  scan(a, b); scan(b, a);
  return best;
}
