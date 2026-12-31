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
  /** Half the depth of the lobe, measured outward from the mountain range. */
  radius: number;
  /** Half the width of the lobe, measured along the mountain range. */
  halfWidth: number;
  /** Direction normal to the mountain range, pointing into this side's zone. */
  normal: number;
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

const smoothJoin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Signed distance to the wide, shallow lobe alone, excluding its corridor. */
export function gateLobeDistance(side: GateSide, x: number, y: number): number {
  const dx = x - side.x, dy = y - side.y;
  const c = Math.cos(side.normal), s = Math.sin(side.normal);
  const depth = dx * c + dy * s;
  const along = -dx * s + dy * c;
  const corner = Math.min(95, side.radius * 0.7);
  const qx = Math.abs(along) - side.halfWidth + corner;
  const qy = Math.abs(depth) - side.radius + corner;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - corner;
}

export function gateSideDistance(side: GateSide, x: number, y: number): number {
  return smoothJoin(taperDistance(side.parts[0], x, y), gateLobeDistance(side, x, y), 120);
}

function makeSide(g: GateGeom, zone: number, angle: number, distance: number, depth: number, halfWidth: number, normal: number): GateSide {
  const x = g.x + Math.cos(angle) * distance, y = g.y + Math.sin(angle) * distance;
  return {
    zone, angle, x, y, radius: depth, halfWidth, normal,
    // Keep the corridor narrow through the pass; the smooth join flares into the flat lobe.
    parts: [taper(g.x, g.y, x, y, 72, 90)],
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

/** Estimate the normal to the local boundary between the two zones joined by the gate. */
function wallNormal(g: GateGeom, zone: number, fallback: number): number {
  if (g.a === g.b) return fallback;
  const other = zone === g.a ? g.b : g.a;
  const step = 64;
  let count = 0, mx = 0, my = 0, xx = 0, xy = 0, yy = 0;
  for (let y = -640; y <= 640; y += step) for (let x = -640; x <= 640; x += step) {
    if (x * x + y * y > 640 * 640) continue;
    const z = zoneAt(g.x + x, g.y + y);
    for (const [ox, oy] of [[step, 0], [0, step]]) {
      const n = zoneAt(g.x + x + ox, g.y + y + oy);
      if (!((z === zone && n === other) || (z === other && n === zone))) continue;
      const px = x + ox / 2, py = y + oy / 2;
      const w = Math.exp(-(px * px + py * py) / (2 * 380 * 380));
      count += w; mx += w * px; my += w * py;
      xx += w * px * px; xy += w * px * py; yy += w * py * py;
    }
  }
  if (count < 0.01) return fallback;
  mx /= count; my /= count;
  const cxx = xx / count - mx * mx, cyy = yy / count - my * my, cxy = xy / count - mx * my;
  const normal = 0.5 * Math.atan2(2 * cxy, cxx - cyy) + Math.PI / 2;
  const c = zoneCenter(zone);
  const toward = Math.cos(normal) * (c.x - g.x) + Math.sin(normal) * (c.y - g.y);
  const oriented = toward >= 0 ? normal : normal + Math.PI;
  // Use the approach as a fallback if the fitted boundary disagrees strongly with it.
  if (Math.abs(angleDiff(oriented, fallback)) > Math.PI / 2.5) return fallback;
  return oriented;
}

export interface GateObstacle { x: number; y: number; radius: number }
interface Evaluation { side: GateSide; score: number; good: boolean }

type LandGrid = (dx: number, dy: number) => boolean;

function evaluate(g: GateGeom, side: GateSide, off: number, distance: number, land: LandGrid, obstacles: GateObstacle[]): Evaluation {
  const step = 60;
  const c = Math.cos(side.normal), s = Math.sin(side.normal);
  let open = 0, total = 0;
  const spots: [number, number][] = [];
  // Use a shared lattice aligned to the gate so candidates reuse terrain checks.
  const reach = Math.ceil((side.halfWidth + 20) / step);
  const ox = Math.round((side.x - g.x) / step), oy = Math.round((side.y - g.y) / step);
  const depthReach = Math.ceil((side.radius + 20) / step);
  for (let gy = -reach; gy <= reach; gy++) for (let gx = -reach; gx <= reach; gx++) {
    const ix = (ox + gx) * step, iy = (oy + gy) * step;
    const x = g.x + ix, y = g.y + iy;
    const d = Math.abs((x - side.x) * c + (y - side.y) * s);
    if (d > depthReach * step) continue;
    if (gateLobeDistance(side, x, y) > 0) continue;
    total++;
    if (zoneAt(x, y) !== side.zone || Math.hypot(ix, iy) < 200) continue;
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
  spots.sort((p, q) => Math.hypot(p[0] - side.x, p[1] - side.y) - Math.hypot(q[0] - side.x, q[1] - side.y));
  for (const q of spots) {
    if (picked.every((p) => Math.hypot(q[0] - p[0], q[1] - p[1]) >= 210)) picked.push(q);
    if (picked.length === 3) break;
  }
  let blocked = 0;
  for (const o of obstacles) if (gateSideDistance(side, o.x, o.y) < o.radius) blocked++;
  const score = Math.min(1, area / 150000) * 0.65 + fraction * 0.65 + path * 0.3 + picked.length * 0.15 - Math.abs(off) * 0.3 - blocked * 2;
  // Accept mostly open land so the lobe can stay near the foot of the mountain range.
  const good = area >= 125000 && fraction >= 0.62 && picked.length >= 3 && path >= 0.7 && blocked === 0;
  return { side, score, good };
}

const cache = new Map<string, GateShape>();

function compute(g: GateGeom, obstacles: GateObstacle[] = []): GateShape {
  const known = new Map<string, boolean>();
  const land: LandGrid = (dx, dy) => {
    const key = dx + ',' + dy;
    let v = known.get(key);
    if (v === undefined) { v = gateLandBuildable(g.x + dx, g.y + dy); known.set(key, v); }
    return v;
  };
  const sides: GateSide[] = [];
  for (let index = 0; index < 2; index++) {
    const zone = index === 0 ? g.a : g.b;
    let base = approachAngle(g, zone);
    if (index === 1 && g.a === g.b) base = sides[0].angle + Math.PI;
    const wall = wallNormal(g, zone, base);
    let best: Evaluation | null = null;
    let chosen: GateSide | null = null;

    const consider = (angle: number, distance: number, depth: number, halfWidth: number): Evaluation | null => {
      if (index === 1 && Math.abs(angleDiff(angle, sides[0].angle)) < Math.PI / 2) return null;
      const ev = evaluate(g, makeSide(g, zone, angle, distance, depth, halfWidth, wall), angleDiff(angle, base), distance, land, obstacles);
      if (!best || ev.score > best.score) best = ev;
      return ev;
    };

    // Start close to the mountain range and move outward only until the flat lobe covers enough open land.
    // If needed, widen the lobe along the range before extending it farther into the zone.
    for (let distance = 280; distance <= 940 && !chosen; distance += 60) {
      for (const [depth, halfWidth] of [[140, 390], [145, 435]]) {
        let atDistance: Evaluation | null = null;
        for (let i = -6; i <= 6; i++) {
          const ev = consider(base + i * Math.PI / 18, distance, depth, halfWidth);
          if (ev?.good && (!atDistance || ev.score > atDistance.score)) atDistance = ev;
        }
        if (atDistance) { chosen = (atDistance as Evaluation).side; break; }
      }
    }
    if (!chosen) {
      // Wider search only when the usual approaches did not provide enough open land.
      for (let distance = 280; distance <= 1060; distance += 130) {
        for (let i = 0; i < 24; i++) consider(base + i * Math.PI / 12, distance, 145, 435);
      }
      chosen = best ? (best as Evaluation).side : makeSide(g, zone, base, 400, 140, 390, wall);
    }
    sides.push(chosen);
  }
  let extent = 100;
  for (const side of sides) {
    extent = Math.max(extent, Math.hypot(side.x - g.x, side.y - g.y) + Math.hypot(side.halfWidth, side.radius) + 30);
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

/** The passage between the two lobes; drawn continuously even where the terrain mask interrupts it. */
export function insideGateCorridor(src: ShapedGate, x: number, y: number): boolean {
  const s = gateShape(src);
  for (const side of s.sides) if (taperDistance(side.parts[0], x, y) <= 0) return true;
  return false;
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
      const points: [number, number][] = [[side.x, side.y]];
      const t = side.parts[0];
      const steps = Math.max(1, Math.ceil(Math.sqrt(t.h) / 100));
      const len = Math.sqrt(t.h) || 1;
      const nx = -(t.by - t.ay) / len, ny = (t.bx - t.ax) / len;
      for (let j = 0; j <= steps; j++) {
        const f = j / steps, r = t.ra + (t.rb - t.ra) * f;
        const cx = t.ax + (t.bx - t.ax) * f, cy = t.ay + (t.by - t.ay) * f;
        points.push([cx, cy], [cx + nx * r, cy + ny * r], [cx - nx * r, cy - ny * r]);
      }
      const c = Math.cos(side.normal), sn = Math.sin(side.normal);
      for (let k = 0; k < 32; k++) {
        const a = k * Math.PI / 16;
        const depth = Math.cos(a) * side.radius, along = Math.sin(a) * side.halfWidth;
        points.push([side.x + c * depth - sn * along, side.y + sn * depth + c * along]);
      }
      for (const [x, y] of points) best = Math.min(best, Math.min(gateSideDistance(v.sides[0], x, y), gateSideDistance(v.sides[1], x, y)));
    }
  };
  scan(a, b); scan(b, a);
  return best;
}
