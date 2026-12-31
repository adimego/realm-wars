// Shared Solo/Multiplayer trade routing. Distances are internal; players only see time and route names.
import { UNITS } from '../config/units';
import { STANDARD_SPEED } from '../config/world';
import { ZONES, gatesOf, zoneAt, zoneCenter } from './kingdom';
import type { Dock } from './trade';
import type { GameState, Point } from './types';

const MIN = 60_000;
/** Fastest standard army/gathering march (Light Rider), in map units per real minute. */
export const TRADE_REFERENCE_MARCH_SPEED = UNITS.scoutRider.speed * 1.75 * 1.15;
export const TRADE_CARAVAN_SPEED = TRADE_REFERENCE_MARCH_SPEED * 3;
export const TRADE_WATER_TIME_FACTOR = 2 / 3;

export type TradeRouteKind = 'land' | 'sea';
export interface TradeRouteGate {
  id: string;
  name: string;
  owner: string | null;
}
export interface TradeRoute {
  kind: TradeRouteKind;
  dock: Dock | null;
  gates: TradeRouteGate[];
  travelMs: number;
  landDistance: number;
  waterDistance: number;
}

type Endpoint = { owner: string; point: Point };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function tradeEndpoint(s: GameState, owner: string, recordedZone: number): Endpoint {
  const t = s.towns.find((x) => x.owner === owner);
  return { owner, point: t ? { x: t.x, y: t.y } : zoneCenter(recordedZone) };
}

/** Shortest land path: trade caravans may pass through every gate, regardless of who holds it. */
function landPath(s: GameState, from: Point, to: Point): { distance: number; gates: TradeRouteGate[] } {
  const start = zoneAt(from.x, from.y);
  const end = zoneAt(to.x, to.y);
  if (start === end || !s.kingdom) return { distance: dist(from, to), gates: [] };

  const gates = gatesOf(s);
  type Node = { gate: number; zone: number; cost: number; done: boolean; prev: number };
  const nodes: Node[] = [];
  gates.forEach((g, i) => {
    nodes.push({ gate: i, zone: g.b, cost: g.a === start ? dist(from, g) : Infinity, done: false, prev: -1 });
    nodes.push({ gate: i, zone: g.a, cost: g.b === start ? dist(from, g) : Infinity, done: false, prev: -1 });
  });
  while (true) {
    let ci = -1;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.done && Number.isFinite(n.cost) && (ci < 0 || n.cost < nodes[ci].cost)) ci = i;
    }
    if (ci < 0) break;
    const cur = nodes[ci];
    cur.done = true;
    const g = gates[cur.gate];
    if (cur.zone === end) {
      const chain: TradeRouteGate[] = [];
      for (let i = ci; i >= 0; i = nodes[i].prev) {
        const step = gates[nodes[i].gate];
        chain.push({ id: step.id, name: step.name, owner: step.owner });
      }
      chain.reverse();
      return { distance: cur.cost + dist(g, to), gates: chain };
    }
    for (let i = 0; i < gates.length; i++) {
      const h = gates[i];
      const k = h.a === cur.zone ? 2 * i : h.b === cur.zone ? 2 * i + 1 : -1;
      if (k < 0) continue;
      const cost = cur.cost + dist(g, h);
      if (cost < nodes[k].cost) { nodes[k].cost = cost; nodes[k].prev = ci; }
    }
  }
  // Legacy maps without a connecting gate graph still deliver the goods.
  return { distance: dist(from, to), gates: [] };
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

/** Compare the land route, open through every gate, with shipping through each outer Dock. */
export function computeTradeRoute(
  s: GameState, sender: string, receiver: string, senderZone: number, receiverZone = senderZone,
): TradeRoute {
  const a = tradeEndpoint(s, sender, senderZone);
  const b = tradeEndpoint(s, receiver, receiverZone);
  const cross = zoneAt(a.point.x, a.point.y) !== zoneAt(b.point.x, b.point.y);
  const path = landPath(s, a.point, b.point);
  const land = path.distance;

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

  if (!sea || land <= sea.cost) {
    return { kind: 'land', dock: null, gates: path.gates, travelMs: deliveryMs(s, land, 0, cross), landDistance: land, waterDistance: 0 };
  }
  return { kind: 'sea', dock: sea.dock, gates: [], travelMs: deliveryMs(s, sea.land, sea.water, cross), landDistance: sea.land, waterDistance: sea.water };
}

export function tradeRouteLabel(r: { kind?: TradeRouteKind; dock?: Dock | null; dockName?: string; gates?: { name: string }[] }): string {
  if (r.kind === 'sea') return 'Sea via ' + (r.dock?.name ?? r.dockName ?? 'Dock');
  if (r.gates?.length) return 'Land via ' + r.gates.map((g) => g.name).join(' → ');
  return 'Land';
}
