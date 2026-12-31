// Shared Solo/Multiplayer trade routing. Distances are internal; players only see time and route names.
import { UNITS } from '../config/units';
import { STANDARD_SPEED } from '../config/world';
import { ZONES, gatesOf, reachableZones, zoneAt, zoneCenter } from './kingdom';
import type { Dock } from './trade';
import type { GameState, Point } from './types';

const MIN = 60_000;
/** Fastest standard army/gathering march (Light Rider), in map units per real minute. */
export const TRADE_REFERENCE_MARCH_SPEED = UNITS.scoutRider.speed * 1.75 * 1.15;
export const TRADE_CARAVAN_SPEED = TRADE_REFERENCE_MARCH_SPEED * 3;
export const TRADE_WATER_TIME_FACTOR = 2 / 3;

export type TradeRouteKind = 'land' | 'sea' | 'fallback';
export interface TradeRoute {
  kind: TradeRouteKind;
  dock: Dock | null;
  travelMs: number;
  landDistance: number;
  waterDistance: number;
}

type Endpoint = { owner: string; point: Point };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function tradeEndpoint(s: GameState, owner: string, fallbackZone: number): Endpoint {
  const t = s.towns.find((x) => x.owner === owner);
  return { owner, point: t ? { x: t.x, y: t.y } : zoneCenter(fallbackZone) };
}

/** Shortest gate route available to one lord under the same passage rules as armies. */
function landDistance(s: GameState, from: Endpoint, to: Point): number {
  const start = zoneAt(from.point.x, from.point.y);
  const end = zoneAt(to.x, to.y);
  if (start === end || !s.kingdom) return dist(from.point, to);

  const gates = gatesOf(s).filter((g) => {
    if (g.owner === null) return false;
    // Reuse the kingdom's passage check, including changes to alliance gate rules.
    const only = { ...s, kingdom: { ...s.kingdom!, gates: [g] } };
    return reachableZones(only, from.owner, g.a).has(g.b);
  });
  type Node = { gate: number; zone: number; cost: number; done: boolean };
  const nodes: Node[] = [];
  gates.forEach((g, i) => {
    nodes.push({ gate: i, zone: g.b, cost: g.a === start ? dist(from.point, g) : Infinity, done: false });
    nodes.push({ gate: i, zone: g.a, cost: g.b === start ? dist(from.point, g) : Infinity, done: false });
  });
  while (true) {
    let cur: Node | undefined;
    for (const n of nodes) if (!n.done && Number.isFinite(n.cost) && (!cur || n.cost < cur.cost)) cur = n;
    if (!cur) return Infinity;
    cur.done = true;
    const g = gates[cur.gate];
    if (cur.zone === end) return cur.cost + dist(g, to);
    for (let i = 0; i < gates.length; i++) {
      const h = gates[i];
      const k = h.a === cur.zone ? 2 * i : h.b === cur.zone ? 2 * i + 1 : -1;
      if (k < 0) continue;
      const cost = cur.cost + dist(g, h);
      if (cost < nodes[k].cost) nodes[k].cost = cost;
    }
  }
}

function speedOf(s: GameState): number {
  const ratio = s.speed > 0 ? s.speed / STANDARD_SPEED : 1;
  return TRADE_CARAVAN_SPEED * ratio;
}

function deliveryMs(s: GameState, land: number, water: number, crossZone: boolean): number {
  const raw = (land + water * TRADE_WATER_TIME_FACTOR) / speedOf(s) * MIN;
  const [min, max] = crossZone ? [3 * MIN, 6 * MIN] : [MIN, 2 * MIN];
  if (raw <= min) return min;
  // Short journeys move at the base caravan speed. Longer journeys use relay caravans,
  // which keep delivery times within the expected window while preserving route order.
  const knee = crossZone ? 4 * MIN : 90_000;
  if (raw <= knee) return Math.round(raw / 1000) * 1000;
  const room = max - knee;
  const smooth = knee + room * (1 - Math.exp(-(raw - knee) / (room * (crossZone ? 2.5 : 1.5))));
  return Math.round(smooth / 1000) * 1000;
}

const tariff = (d: Dock) => d.owner === null ? 3 : Math.max(0, Math.min(10, Math.round(d.tariffPct)));

/**
 * Compare an open land route with shipping through each outer Dock.
 * Either trading partner can provide passage through gates its alliance controls;
 * a route never crosses a gate closed to its carrier.
 */
export function computeTradeRoute(
  s: GameState, sender: string, receiver: string, senderZone: number, receiverZone = senderZone,
): TradeRoute {
  const a = tradeEndpoint(s, sender, senderZone);
  const b = tradeEndpoint(s, receiver, receiverZone);
  const cross = zoneAt(a.point.x, a.point.y) !== zoneAt(b.point.x, b.point.y);
  let land = landDistance(s, a, b.point);
  if (cross && receiver !== sender) land = Math.min(land, landDistance(s, { owner: receiver, point: a.point }, b.point));

  let sea: { dock: Dock; land: number; water: number; cost: number } | null = null;
  if (cross) {
    const docks = (s.trade?.docks ?? []).filter((d) => ZONES.find((z) => z.id === d.zoneId)?.ring === 'outer');
    for (const d of docks) {
      const first = dist(a.point, d), second = dist(d, b.point);
      // Carry goods overland on the shorter connecting leg and ship the longer leg.
      const landLeg = Math.min(first, second), waterLeg = Math.max(first, second);
      const cost = landLeg + waterLeg * TRADE_WATER_TIME_FACTOR;
      if (!sea || cost < sea.cost || (cost === sea.cost && tariff(d) < tariff(sea.dock))) {
        sea = { dock: d, land: landLeg, water: waterLeg, cost };
      }
    }
  }

  if (Number.isFinite(land) && (!sea || land <= sea.cost)) {
    return { kind: 'land', dock: null, travelMs: deliveryMs(s, land, 0, cross), landDistance: land, waterDistance: 0 };
  }
  if (sea) {
    return { kind: 'sea', dock: sea.dock, travelMs: deliveryMs(s, sea.land, sea.water, cross), landDistance: sea.land, waterDistance: sea.water };
  }
  const direct = dist(a.point, b.point);
  return { kind: 'fallback', dock: null, travelMs: deliveryMs(s, direct, 0, cross), landDistance: direct, waterDistance: 0 };
}

export function tradeRouteLabel(r: { kind?: TradeRouteKind; dock?: Dock | null; dockName?: string }): string {
  if (r.kind === 'sea') return 'Sea via ' + (r.dock?.name ?? r.dockName ?? 'Dock');
  if (r.kind === 'fallback') return 'Emergency route (no Dock)';
  return 'Land';
}
