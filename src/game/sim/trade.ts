import { holdingAllianceKey, holdsForLord } from './kingdom';
import { holdingBenefitsActive } from './territory';
import { humanAllianceByKey } from './humanAlliances';
// Player Marketplace (open listings with escrow, tax, price band, daily limits, delivery)
// and alliance-owned Docks for cross-zone trade tariffs.
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import { cityStorageAt } from '../config/progression';
import { marketTaxRate, dailyTradeLimit, maxOpenListings, marketMaxPerTrade } from '../config/marketplace';
export { marketTaxRate, dailyTradeLimit, maxOpenListings, marketMaxPerTrade } from '../config/marketplace';
import { UNIT_IDS } from '../config/units';
import { minSpacing } from '../config/world';
import { maskBlockedAt } from '../config/zoneMask';
import { DOCK_SHORE_SITES, dockShoreSite, migratedDockShore } from '../config/dockShores';
import type { GameState, Res, Town, Troops } from './types';
import { computeTradeRoute, type TradeRoute, type TradeRouteKind } from './tradeRoutes';
import { collectGateTariffs, routeGateTariff, updateBotGateTariffs, TRADE_TARIFF_CAP_PCT, type GateTariffState, type RouteTariff } from './gateTariffs';
export * from './gateTariffs';
export { computeTradeRoute, tradeRouteLabel, TRADE_CARAVAN_SPEED, TRADE_WATER_TIME_FACTOR, type TradeRoute, type TradeRouteKind } from './tradeRoutes';
import { ZONES, zoneAt, zoneById, zoneCenter, allianceKeyOf } from './kingdom';
import { allianceTerritory, bootstrapTerritory, STRUCTURE_CLEARANCE, OBJECTIVE_NEUTRAL_RADIUS } from './territory';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export type ResKey = keyof Res;
export const TRADE_RES_KEYS: ResKey[] = ['food', 'wood', 'stone', 'gold'];

/** Reference unit values used for the ±30% anti-abuse price band and daily trade volume. */
export const MARKET_REF_VALUE: Record<ResKey, number> = {
  food: 1.0,
  wood: 1.0,
  stone: 1.2,
  gold: 2.0,
};

export const MARKET_MIN_CASTLE = 5;
export const MARKET_MIN_AMOUNT = 50;
const SYSTEM_TRADE_RATE = 0.5;
export const MARKET_PRICE_BAND = 0.30; // ±30% around reference exchange rate
export const MARKET_LISTING_TTL_MS = 12 * HOUR;
export const MARKET_TRAVEL_SAME_ZONE_MS = 2 * MIN;
export const MARKET_TRAVEL_CROSS_ZONE_MS = 6 * MIN;
export const MARKET_HISTORY_CAP = 60;

export const DOCK_DEFAULT_TARIFF_PCT = 5;
export const DOCK_MIN_TARIFF_PCT = 0;
export const DOCK_MAX_TARIFF_PCT = 10;
export const DOCK_UNHELD_FEE_PCT = 3;
export const DOCK_TARIFF_LOG_CAP = 30;

/** Neutral garrison guarding an unheld Dock (between a Shrine and a Sanctum). */
export const DOCK_NEUTRAL_GARRISON: Troops = { militia: 90, spearman: 35, archer: 35 };
/** Small local watch when an owning lord recalls their Dock garrison. */
export const DOCK_LOCAL_WATCH: Troops = { militia: 30, archer: 15 };

export interface MarketListing {
  id: string;
  seller: string;
  sellerName: string;
  sellerTag?: string;
  sellerZone: number;
  offerRes: ResKey;
  offerAmount: number;
  askRes: ResKey;
  askAmount: number;
  createdAt: number;
  expiresAt: number;
}

export interface MarketDelivery {
  id: string;
  recipient: string;
  fromName: string;
  res: ResKey;
  amount: number;
  departedAt: number;
  arriveAt: number;
  viaDockId?: string;
  routeKind?: TradeRouteKind;
  dockName?: string;
  dockTariffPaid?: number;
  gateTariffsPaid?: number;
  gateNames?: string[];
  marketTaxPaid?: number;
  kind: 'buy' | 'sale' | 'refund' | 'ally_aid';
}

export interface MarketHistoryEntry {
  id: string;
  at: number;
  seller: string;
  sellerName: string;
  buyer: string;
  buyerName: string;
  offerRes: ResKey;
  offerAmount: number;
  askRes: ResKey;
  askAmount: number;
  marketTax: number;
  dockTariff: number;
  gateTariff?: number;
  dockId?: string;
  dockName?: string;
  crossZone: boolean;
  routeKind?: TradeRouteKind;
}

export interface DailyTradeVolume {
  day: number;
  used: number;
}

export interface DockTariffLogEntry {
  at: number;
  dockId: string;
  dockName: string;
  res: ResKey;
  amount: number;
  treasuryRes: 'wood' | 'stone' | 'gold';
  tradeVolume: number;
  fromZone: number;
  toZone: number;
}

export interface Dock {
  id: string;
  name: string;
  zoneId: number;
  x: number;
  y: number;
  owner: string | null;
  /** Alliance (or solo lord) the capture attached to; see allianceHoldings.ts. */
  allianceHolder?: string | null;
  garrison: Troops;
  neutralMax: Troops;
  regenAt: number | null;
  capturedAt: number | null;
  scouted?: boolean;
  tariffPct: number;
  tariffTotal: { wood: number; stone: number; gold: number };
  recentVolume: number;
  tariffLog: DockTariffLogEntry[];
}

export interface TradeState {
  version: 1;
  listings: MarketListing[];
  deliveries: MarketDelivery[];
  history: MarketHistoryEntry[];
  dailyVolume: Record<string, DailyTradeVolume>;
  docks: Dock[];
  /** Secret per-bot cooldown map (owner -> nextAt ms). Stripped in projectStateForPlayer. */
  botNextAt?: Record<string, number>;
  gateTariffs?: Record<string, GateTariffState>;
}

const cloneTroops = (t: Troops): Troops => {
  const o: Troops = {};
  for (const u of UNIT_IDS) if ((t[u] ?? 0) > 0) o[u] = t[u];
  return o;
};

const townOf = (s: GameState, owner: string): Town | undefined => s.towns.find((t) => t.owner === owner);
const capOf = (t: Town): number => cityStorageAt(t.buildings.castle, t.buildings.warehouse);
const utcDay = (now: number): number => Math.floor(now / DAY);

function tradeRand(s: GameState): number {
  s.rngState = (Math.imul(s.rngState | 0, 1664525) + 1013904223) >>> 0;
  return s.rngState / 0x100000000;
}

function nextTradeId(s: GameState, prefix: string): string {
  s.nextId = (s.nextId ?? 1) + 1;
  return prefix + '_' + s.nextId;
}

/** Resource-equivalent volume units for daily limit tracking. */
export function tradeVolumeUnits(res: ResKey, amount: number): number {
  return Math.max(1, Math.round(amount * MARKET_REF_VALUE[res]));
}

/** Allowed [min, max] askAmount for a given offerRes, offerAmount, askRes (±30% price band). */
export function marketPriceBand(offerRes: ResKey, offerAmount: number, askRes: ResKey): { fair: number; min: number; max: number } {
  const fair = Math.max(1, Math.round(offerAmount * (MARKET_REF_VALUE[offerRes] / MARKET_REF_VALUE[askRes])));
  const min = Math.max(1, Math.floor(fair * (1 - MARKET_PRICE_BAND)));
  const max = Math.max(min, Math.ceil(fair * (1 + MARKET_PRICE_BAND)));
  return { fair, min, max };
}

/** Volume already used today by an owner. */
export function dailyVolumeUsed(s: GameState, owner: string, now: number): number {
  const rec = s.trade?.dailyVolume?.[owner];
  if (!rec || rec.day !== utcDay(now)) return 0;
  return rec.used;
}

function addDailyVolume(s: GameState, owner: string, units: number, now: number) {
  const ts = ensureTrade(s, now);
  const d = utcDay(now);
  const rec = ts.dailyVolume[owner];
  if (!rec || rec.day !== d) ts.dailyVolume[owner] = { day: d, used: Math.max(0, units) };
  else rec.used = Math.max(0, rec.used + units);
}

/** Incoming in-transit delivery amount of a given resource for an owner. */
export function pendingDeliveryAmount(s: GameState, owner: string, res: ResKey): number {
  let sum = 0;
  for (const d of s.trade?.deliveries ?? []) {
    if (d.recipient === owner && d.res === res) sum += d.amount;
  }
  return sum;
}

export function docksOf(s: GameState): Dock[] {
  return Array.isArray(s.trade?.docks) ? s.trade!.docks : [];
}

export function dockById(s: GameState, id: string): Dock | undefined {
  return docksOf(s).find((d) => d.id === id);
}

export function dockInZone(s: GameState, zoneId: number): Dock | undefined {
  return docksOf(s).find((d) => d.zoneId === zoneId);
}

/** Alliance tag for a town owner (if any), for public listing display. */
function ownerTag(s: GameState, owner: string): string | undefined {
  const key = allianceKeyOf(s, owner);
  if (!key) return undefined;
  if (key === 'player') return s.alliance?.tag || undefined;
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
  return ai?.tag || undefined;
}

/** Prefer the buyer's outer Dock, then the seller's; routes between inner zones use the outer Dock nearest the buyer. */
export function routeCrossZoneDock(s: GameState, sellerZone: number, buyerZone: number): Dock | null {
  if (sellerZone === buyerZone) return null;
  const outer = docksOf(s).filter((d) => ZONES.find((z) => z.id === d.zoneId)?.ring === 'outer');
  const endpoint = outer.find((d) => d.zoneId === buyerZone) ?? outer.find((d) => d.zoneId === sellerZone);
  if (endpoint) return endpoint;
  const center = zoneCenter(buyerZone);
  let best: Dock | null = null, bestDistance = Infinity;
  for (const d of outer) {
    const distance = Math.hypot(d.x - center.x, d.y - center.y);
    if (distance < bestDistance) { best = d; bestDistance = distance; }
  }
  return best;
}

/** Effective tariff percentage (0..10) for a Dock (unheld docks charge DOCK_UNHELD_FEE_PCT). */
export function effectiveDockTariffPct(dock: Dock | null): number {
  if (!dock) return 0;
  if (dock.owner === null) return DOCK_UNHELD_FEE_PCT;
  return Math.max(DOCK_MIN_TARIFF_PCT, Math.min(DOCK_MAX_TARIFF_PCT, Math.round(dock.tariffPct)));
}

/** Convert a resource tariff into an Alliance Treasury resource (wood/stone/gold; food converts to gold at 2:1). */
export function toTreasuryTariff(res: ResKey, amount: number): { treasuryRes: 'wood' | 'stone' | 'gold'; amount: number } {
  if (amount <= 0) return { treasuryRes: res === 'food' ? 'gold' : res, amount: 0 };
  if (res === 'food') return { treasuryRes: 'gold', amount: Math.max(1, Math.round(amount * (MARKET_REF_VALUE.food / MARKET_REF_VALUE.gold))) };
  return { treasuryRes: res, amount };
}

/** Credit a Dock tariff to the holding alliance's treasury and log it on the Dock. */
export function collectDockTariff(
  s: GameState,
  dock: Dock,
  res: ResKey,
  tariffAmount: number,
  tradeVolume: number,
  fromZone: number,
  toZone: number,
  now: number,
) {
  dock.recentVolume += tradeVolume;
  if (tariffAmount <= 0) return;
  const { treasuryRes, amount } = toTreasuryTariff(res, tariffAmount);
  if (dock.owner !== null) {
    const key = holdingAllianceKey(s, dock);
    if (key && holdingBenefitsActive(s, dock.owner, dock.x, dock.y, dock)) {
      let a = allianceTerritory(s, key);
      if (!a) { bootstrapTerritory(s, now); a = allianceTerritory(s, key); }
      if (a) {
        a.treasury[treasuryRes] += amount;
        dock.tariffTotal[treasuryRes] += amount;
      }
    }
  }
  dock.tariffLog.unshift({
    at: now,
    dockId: dock.id,
    dockName: dock.name,
    res,
    amount,
    treasuryRes,
    tradeVolume,
    fromZone,
    toZone,
  });
  if (dock.tariffLog.length > DOCK_TARIFF_LOG_CAP) dock.tariffLog.length = DOCK_TARIFF_LOG_CAP;
}

/** Compute the exact breakdown for buying a listing. */
export function previewMarketPurchase(s: GameState, buyer: string, listing: MarketListing): {
  crossZone: boolean;
  dock: Dock | null;
  marketTaxPct: number;
  marketTax: number;
  dockTariffPct: number;
  dockTariff: number;
  tariff: RouteTariff;
  gates: TradeRoute['gates'];
  netReceive: number;
  travelMs: number;
  routeKind: TradeRouteKind;
  paymentRoute: TradeRoute;
} {
  const bt = townOf(s, buyer);
  const st = townOf(s, listing.seller);
  const buyerZone = bt ? zoneAt(bt.x, bt.y) : listing.sellerZone;
  const sellerZone = st ? zoneAt(st.x, st.y) : listing.sellerZone;
  const mLvl = bt?.buildings.marketplace ?? 1;
  const crossZone = buyerZone !== sellerZone;
  const route = computeTradeRoute(s, listing.seller, buyer, sellerZone, buyerZone);
  const paymentRoute = computeTradeRoute(s, buyer, listing.seller, buyerZone, sellerZone);
  const dock = crossZone && route.kind === 'sea' ? route.dock : null;
  const marketTaxPct = marketTaxRate(mLvl);
  const marketTax = Math.max(1, Math.floor(listing.offerAmount * marketTaxPct));
  const dockTariffPct = crossZone && dock ? Math.min(TRADE_TARIFF_CAP_PCT, effectiveDockTariffPct(dock)) : 0;
  const dockTariff = crossZone && dockTariffPct > 0 ? Math.max(1, Math.floor(listing.offerAmount * (dockTariffPct / 100))) : 0;
  const tariff: RouteTariff = dock
    ? { charges: [{ type: 'dock', id: dock.id, name: dock.name, owner: dock.owner, pct: dockTariffPct, amount: dockTariff }], totalPct: dockTariffPct, total: dockTariff, capped: false }
    : routeGateTariff(s, route, listing.offerAmount);
  const netReceive = Math.max(1, listing.offerAmount - marketTax - tariff.total);
  return { crossZone, dock, marketTaxPct, marketTax, dockTariffPct, dockTariff, tariff, gates: route.gates, netReceive, travelMs: route.travelMs, routeKind: route.kind, paymentRoute };
}

/** Quote confirmed by the buyer. The server rejects the purchase if any quoted term changed. */
export type MarketQuote = Pick<ReturnType<typeof previewMarketPurchase>, 'netReceive' | 'travelMs' | 'routeKind' | 'dockTariff'> & { dockId: string | null };

export function marketQuoteKey(p: ReturnType<typeof previewMarketPurchase>): string {
  // Encode the charged gates in the route identifier so a changed gate or toll invalidates confirmation.
  let id = p.dock?.id ?? '';
  const gates = p.tariff.charges.filter((c) => c.type === 'gate');
  if (gates.length) {
    const text = gates.map((c) => [c.id, c.owner ?? '', c.pct, c.amount].join(',')).join(';');
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    id = 'gates_' + (h >>> 0).toString(36);
  }
  return [p.routeKind, id, p.travelMs, p.tariff.total, p.netReceive].join('|');
}

// ---------- Dock placement (1 fixed coast/river site per outer-ring zone) ----------
const DOCK_ZONES = ZONES.filter((z) => z.ring === 'outer');
const WATERFRONT_DOCK_SITES: Record<number, readonly (readonly [number, number, number])[]> = Object.fromEntries(
  DOCK_ZONES.map((z) => [z.id, DOCK_SHORE_SITES.filter((d) => d.zone === z.id).map((d) => [d.x, d.y, d.water] as const)]),
);

export function defaultDockSpots(): Record<number, { x: number; y: number }> {
  const spots: Record<number, { x: number; y: number }> = {};
  for (const z of DOCK_ZONES) {
    const [x, y] = WATERFRONT_DOCK_SITES[z.id][0];
    spots[z.id] = { x, y };
  }
  return spots;
}

/** Distance from a Dock to its coast or river water, or Infinity for an old inland position. */
export function dockWaterDistance(d: Pick<Dock, 'zoneId' | 'x' | 'y'>): number {
  const site = WATERFRONT_DOCK_SITES[d.zoneId]?.find(([x, y]) => x === d.x && y === d.y);
  return site ? site[2] : Infinity;
}

function dockSpotClear(s: GameState, x: number, y: number, skipDockId?: string): boolean {
  // The anchoring base remains on open land near the shore; the pier extends over painted water.
  if (maskBlockedAt(x, y)) return false;
  for (const o of [...(s.kingdom?.gates ?? []), ...(s.landmarks ?? [])]) {
    if (Math.hypot(o.x - x, o.y - y) < OBJECTIVE_NEUTRAL_RADIUS + 60) return false;
  }
  for (const o of s.territory?.alliances ?? []) for (const st of o.structures) {
    if (Math.hypot(st.x - x, st.y - y) < OBJECTIVE_NEUTRAL_RADIUS) return false;
  }
  for (const t of s.towns) if (Math.hypot(t.x - x, t.y - y) < minSpacing('other', 'castle')) return false;
  for (const g of s.kingdom?.gates ?? []) if (Math.hypot(g.x - x, g.y - y) < minSpacing('other', 'other')) return false;
  for (const t of s.kingdom?.towers ?? []) if (Math.hypot(t.x - x, t.y - y) < minSpacing('other', 'other')) return false;
  for (const lm of s.landmarks ?? []) if (Math.hypot(lm.x - x, lm.y - y) < minSpacing('other', 'other')) return false;
  for (const dk of s.trade?.docks ?? []) if (dk.id !== skipDockId && Math.hypot(dk.x - x, dk.y - y) < minSpacing('other', 'other')) return false;
  for (const a of s.territory?.alliances ?? []) for (const st of a.structures) if (Math.hypot(st.x - x, st.y - y) < STRUCTURE_CLEARANCE) return false;
  return true;
}

function findDockSpotInZone(s: GameState, zoneId: number, pref: { x: number; y: number }, skipDockId?: string): { x: number; y: number } {
  if (dockSpotClear(s, pref.x, pref.y, skipDockId) && zoneAt(pref.x, pref.y) === zoneId) return pref;
  for (const [x, y] of WATERFRONT_DOCK_SITES[zoneId] ?? []) {
    if (zoneAt(x, y) === zoneId && dockSpotClear(s, x, y, skipDockId)) return { x, y };
  }
  // Never fall back to an inland location.
  return pref;
}

function makeDock(zoneId: number, spot: { x: number; y: number }): Dock {
  const z = zoneById(zoneId);
  const name = z.name + ' Dock';
  return {
    id: 'dock_z' + zoneId,
    name,
    zoneId,
    x: spot.x,
    y: spot.y,
    owner: null,
    garrison: cloneTroops(DOCK_NEUTRAL_GARRISON),
    neutralMax: cloneTroops(DOCK_NEUTRAL_GARRISON),
    regenAt: null,
    capturedAt: null,
    tariffPct: DOCK_DEFAULT_TARIFF_PCT,
    tariffTotal: { wood: 0, stone: 0, gold: 0 },
    recentVolume: 0,
    tariffLog: [],
  };
}

/** Ensure TradeState and all outer-ring Dock sites exist on a GameState (idempotent save migration). */
export function ensureTrade(s: GameState, _now = s.lastTick): TradeState {
  if (!s.trade) {
    s.trade = {
      version: 1,
      listings: [],
      deliveries: [],
      history: [],
      dailyVolume: {},
      docks: [],
    };
  }
  const ts = s.trade;
  if (!Array.isArray(ts.listings)) ts.listings = [];
  if (!Array.isArray(ts.deliveries)) ts.deliveries = [];
  if (!Array.isArray(ts.history)) ts.history = [];
  if (!ts.dailyVolume || typeof ts.dailyVolume !== 'object') ts.dailyVolume = {};
  if (!Array.isArray(ts.docks)) ts.docks = [];

  // Drop inner-ring Docks from earlier saves, returning owned garrisons and heroes' troops home.
  const removed = ts.docks.filter((d) => ZONES.find((z) => z.id === d.zoneId)?.ring !== 'outer');
  if (removed.length) {
    const ids = new Set(removed.map((d) => d.id));
    const returnTroops = (owner: string | null, troops: Troops | undefined, townId?: string) => {
      const home = (townId ? s.towns.find((t) => t.id === townId) : undefined) ?? s.towns.find((t) => t.owner === owner);
      if (!home) return false;
      for (const u of UNIT_IDS) if (troops?.[u]) home.troops[u] = (home.troops[u] ?? 0) + troops[u]!;
      return true;
    };
    for (const d of removed) if (d.owner !== null) returnTroops(d.owner, d.garrison);
    ts.docks = ts.docks.filter((d) => !ids.has(d.id));
    if (s.marches) {
      s.marches = s.marches.filter((m) => {
        if (m.targetType !== 'dock' || !ids.has(m.targetId)) return true;
        const home = s.towns.find((t) => t.id === m.fromTownId) ?? s.towns.find((t) => t.owner === m.owner);
        if (!home) return true;
        returnTroops(m.owner, m.troops, home.id);
        for (const ally of m.rallyAllies ?? []) returnTroops(ally.owner, ally.troops);
        if (m.scouts) home.scouts = (home.scouts ?? 0) + m.scouts;
        for (const k of ['food', 'wood', 'stone', 'gold'] as const) home.resources[k] += m.cargo?.[k] ?? 0;
        return false;
      });
      if (s.alliance?.rallies) {
        s.alliance.rallies = s.alliance.rallies.filter((r) =>
          !(r.phase === 'marching' && r.targetType === 'dock' && ids.has(r.targetId)
            && !s.marches.some((m) => m.id === r.marchId)));
      }
    }
  }

  if (s.kingdom && ts.docks.length < DOCK_ZONES.length) {
    const spots = defaultDockSpots();
    const existing = new Set(ts.docks.map((d) => d.zoneId));
    for (const z of DOCK_ZONES) {
      if (existing.has(z.id)) continue;
      const spot = findDockSpotInZone(s, z.id, spots[z.id]);
      ts.docks.push(makeDock(z.id, spot));
    }
  }
  // Move saved outer Docks to the shoreline, preserving ids, ownership, tariffs, garrisons and trade history.
  for (const dk of ts.docks) {
    if (dockShoreSite(dk)) continue;
    const mapped = migratedDockShore(dk);
    let spot: { x: number; y: number } | null = null;
    if (mapped && dockSpotClear(s, mapped.x, mapped.y, dk.id)) spot = mapped;
    else {
      const preferred = mapped ?? defaultDockSpots()[dk.zoneId];
      const alternatives = [
        ...(preferred ? [preferred] : []),
        ...(WATERFRONT_DOCK_SITES[dk.zoneId] ?? []).map(([x, y]) => ({ x, y }))
          .sort((p, q) => Math.hypot(p.x - dk.x, p.y - dk.y) - Math.hypot(q.x - dk.x, q.y - dk.y)),
      ];
      spot = alternatives.find((p) => zoneAt(p.x, p.y) === dk.zoneId && dockSpotClear(s, p.x, p.y, dk.id)) ?? null;
      // Keep an existing waterfront Dock if every alternative would collide with the current world.
      if (!spot && mapped) continue;
      if (!spot) spot = preferred;
    }
    if (!spot) continue;
    dk.x = spot.x; dk.y = spot.y;
    for (const m of s.marches ?? []) {
      if (m.targetType === 'dock' && m.targetId === dk.id && m.phase === 'outbound') {
        m.tx = dk.x; m.ty = dk.y;
        m.path = [...(m.path ?? []), { x: dk.x, y: dk.y }];
      }
    }
  }
  for (const dk of ts.docks) {
    if (typeof dk.tariffPct !== 'number') dk.tariffPct = DOCK_DEFAULT_TARIFF_PCT;
    if (!dk.tariffTotal) dk.tariffTotal = { wood: 0, stone: 0, gold: 0 };
    if (typeof dk.recentVolume !== 'number') dk.recentVolume = 0;
    if (!Array.isArray(dk.tariffLog)) dk.tariffLog = [];
  }
  updateBotGateTariffs(s);
  return ts;
}

export function migrateTrade(s: GameState, now = s.lastTick): boolean {
  const had = !!s.trade && Array.isArray(s.trade.docks) && s.trade.docks.length === DOCK_ZONES.length;
  ensureTrade(s, now);
  // Remove the retired daily conversion timer. Existing listings and deliveries keep their terms.
  if (s.city && 'freeTradeAt' in s.city) delete s.city.freeTradeAt;
  return !had;
}

// ---------- Marketplace actions ----------

/** Post an open listing. Escrows offerAmount of offerRes immediately. */
export function postMarketListing(
  s: GameState,
  seller: string,
  offerRes: ResKey,
  offerAmount: number,
  askRes: ResKey,
  askAmount: number,
  now: number,
): string | null {
  const t = townOf(s, seller);
  if (!t) return 'Castle not found.';
  if (t.buildings.castle < MARKET_MIN_CASTLE) return 'Upgrade your Castle to Lv ' + MARKET_MIN_CASTLE + ' to use the Player Marketplace.';
  const mLvl = t.buildings.marketplace ?? 0;
  if (mLvl < 1) return 'Build the Marketplace first.';
  if (!TRADE_RES_KEYS.includes(offerRes) || !TRADE_RES_KEYS.includes(askRes)) return 'Choose valid resources.';
  if (offerRes === askRes) return 'Offer and requested resources must be different.';
  const offer = Math.floor(offerAmount);
  const ask = Math.floor(askAmount);
  if (!Number.isFinite(offer) || offer < MARKET_MIN_AMOUNT) return 'Minimum offer is ' + MARKET_MIN_AMOUNT + ' ' + offerRes + '.';
  if (offer > marketMaxPerTrade(mLvl)) return 'Marketplace Lv ' + mLvl + ' allows at most ' + marketMaxPerTrade(mLvl).toLocaleString('en-US') + ' per trade (upgrade Marketplace for more).';
  if (!Number.isFinite(ask) || ask < 1) return 'Enter a valid asking amount.';

  const band = marketPriceBand(offerRes, offer, askRes);
  if (ask < band.min || ask > band.max) {
    return `Price outside allowed ±30% band (${band.min}–${band.max} ${askRes} for ${offer} ${offerRes}).`;
  }
  if (t.resources[offerRes] < offer) return 'Not enough ' + offerRes + ' to escrow.';

  const ts = ensureTrade(s, now);
  const openCount = ts.listings.filter((l) => l.seller === seller).length;
  const maxOpen = maxOpenListings(mLvl);
  if (openCount >= maxOpen) return 'You already have ' + maxOpen + ' open listings (upgrade Marketplace for more).';

  const vol = tradeVolumeUnits(offerRes, offer);
  const used = dailyVolumeUsed(s, seller, now);
  const limit = dailyTradeLimit(mLvl);
  if (used + vol > limit) {
    return `Daily trade limit reached (${used}/${limit} volume used today; this listing needs ${vol}).`;
  }

  // Escrow seller's goods & charge daily volume
  t.resources[offerRes] -= offer;
  addDailyVolume(s, seller, vol, now);

  ts.listings.push({
    id: nextTradeId(s, 'mkt'),
    seller,
    sellerName: t.name,
    sellerTag: ownerTag(s, seller),
    sellerZone: zoneAt(t.x, t.y),
    offerRes,
    offerAmount: offer,
    askRes,
    askAmount: ask,
    createdAt: now,
    expiresAt: now + MARKET_LISTING_TTL_MS,
  });
  return null;
}

/** Cancel an active listing and refund the escrowed goods to the seller. */
export function cancelMarketListing(s: GameState, actor: string, listingId: string, now: number): string | null {
  const ts = ensureTrade(s, now);
  const idx = ts.listings.findIndex((l) => l.id === listingId);
  if (idx < 0) return 'Listing not found.';
  const l = ts.listings[idx];
  if (l.seller !== actor) return 'You can only cancel your own listings.';
  ts.listings.splice(idx, 1);

  const t = townOf(s, actor);
  if (t) {
    const cap = capOf(t);
    t.resources[l.offerRes] = Math.min(cap, t.resources[l.offerRes] + l.offerAmount);
  }
  // Refund daily volume if posted today
  if (utcDay(l.createdAt) === utcDay(now)) {
    const rec = ts.dailyVolume[actor];
    if (rec && rec.day === utcDay(now)) {
      rec.used = Math.max(0, rec.used - tradeVolumeUnits(l.offerRes, l.offerAmount));
    }
  }
  return null;
}

/** Buy an open listing. Blocks if buyer lacks resources, daily limit, or storage headroom. */
export function buyMarketListing(s: GameState, buyer: string, listingId: string, now: number, expectedQuote?: string): string | null {
  const bt = townOf(s, buyer);
  if (!bt) return 'Castle not found.';
  if (bt.buildings.castle < MARKET_MIN_CASTLE) return 'Upgrade your Castle to Lv ' + MARKET_MIN_CASTLE + ' to use the Player Marketplace.';
  const mLvl = bt.buildings.marketplace ?? 0;
  if (mLvl < 1) return 'Build the Marketplace first.';

  const ts = ensureTrade(s, now);
  const idx = ts.listings.findIndex((l) => l.id === listingId);
  if (idx < 0) return 'Listing is no longer available.';
  const l = ts.listings[idx];
  if (l.seller === buyer) return 'You cannot buy your own listing.';
  if (l.expiresAt <= now) {
    expireListing(s, idx, now);
    return 'That listing has expired.';
  }
  const allowed = marketPriceBand(l.offerRes, l.offerAmount, l.askRes);
  if (!Number.isFinite(l.offerAmount) || !Number.isFinite(l.askAmount) || l.offerAmount < MARKET_MIN_AMOUNT || l.askAmount < allowed.min || l.askAmount > allowed.max) {
    return 'This listing is outside the allowed price band.';
  }
  if (bt.resources[l.askRes] < l.askAmount) return 'Not enough ' + l.askRes + ' (' + l.askAmount + ' needed).';

  const vol = tradeVolumeUnits(l.askRes, l.askAmount);
  const used = dailyVolumeUsed(s, buyer, now);
  const limit = dailyTradeLimit(mLvl);
  if (used + vol > limit) {
    return `Daily trade limit reached (${used}/${limit} volume used today; this trade needs ${vol}).`;
  }

  const prev = previewMarketPurchase(s, buyer, l);
  if (expectedQuote !== undefined && expectedQuote !== marketQuoteKey(prev)) {
    return 'The delivery route, time or cost changed. Review the trade again before confirming.';
  }
  const cap = capOf(bt);
  const incoming = pendingDeliveryAmount(s, buyer, l.offerRes);
  const room = Math.max(0, Math.floor(cap - bt.resources[l.offerRes] - incoming));
  if (prev.netReceive > room) {
    return `Not enough storage space for ${prev.netReceive} ${l.offerRes} (room for ${room}). Upgrade your Castle or Warehouse.`;
  }

  // Commit trade: remove listing, deduct buyer payment, record daily volume, pay dock tariff, queue deliveries
  ts.listings.splice(idx, 1);
  bt.resources[l.askRes] -= l.askAmount;
  addDailyVolume(s, buyer, vol, now);

  const buyerZone = zoneAt(bt.x, bt.y);
  if (prev.crossZone && prev.dock) {
    collectDockTariff(s, prev.dock, l.offerRes, prev.dockTariff, l.offerAmount, l.sellerZone, buyerZone, now);
  }
  if (prev.routeKind === 'land') collectGateTariffs(s, prev.tariff.charges, l.offerRes, now);

  ts.deliveries.push({
    id: nextTradeId(s, 'dlv'),
    recipient: buyer,
    fromName: l.sellerName,
    res: l.offerRes,
    amount: prev.netReceive,
    departedAt: now,
    arriveAt: now + prev.travelMs,
    viaDockId: prev.dock?.id,
    routeKind: prev.routeKind,
    dockName: prev.dock?.name,
    dockTariffPaid: prev.dockTariff,
    ...(prev.gates.length ? { gateTariffsPaid: prev.tariff.total, gateNames: prev.gates.map((g) => g.name) } : {}),
    marketTaxPaid: prev.marketTax,
    kind: 'buy',
  });

  ts.deliveries.push({
    id: nextTradeId(s, 'dlv'),
    recipient: l.seller,
    fromName: bt.name,
    res: l.askRes,
    amount: l.askAmount,
    departedAt: now,
    arriveAt: now + prev.paymentRoute.travelMs,
    viaDockId: prev.paymentRoute.dock?.id,
    routeKind: prev.paymentRoute.kind,
    dockName: prev.paymentRoute.dock?.name,
    kind: 'sale',
  });

  ts.history.unshift({
    id: nextTradeId(s, 'mhist'),
    at: now,
    seller: l.seller,
    sellerName: l.sellerName,
    buyer,
    buyerName: bt.name,
    offerRes: l.offerRes,
    offerAmount: l.offerAmount,
    askRes: l.askRes,
    askAmount: l.askAmount,
    marketTax: prev.marketTax,
    dockTariff: prev.dockTariff,
    ...(prev.gates.length ? { gateTariff: prev.tariff.total } : {}),
    dockId: prev.dock?.id,
    dockName: prev.dock?.name,
    crossZone: prev.crossZone,
    routeKind: prev.routeKind,
  });
  if (ts.history.length > MARKET_HISTORY_CAP) ts.history.length = MARKET_HISTORY_CAP;

  return null;
}

/** Leader of the holding alliance sets a Dock's tariff (0–10%). */
export function setDockTariff(s: GameState, actor: string, dockId: string, pct: number, now: number): string | null {
  ensureTrade(s, now);
  const dk = dockById(s, dockId);
  if (!dk) return 'Dock not found.';
  if (dk.owner === null) return 'This Dock is not held by any alliance.';
  if (!holdsForLord(s, dk, actor)) return 'Your alliance does not hold this Dock.';
  // In Solo, 'player' is always the alliance leader; in MP, gameAction/multiplayer checks leader permission too,
  // and if the actor holds it or is in the player's alliance as leader, allow.
  const rounded = Math.round(pct);
  if (!Number.isFinite(rounded) || rounded < DOCK_MIN_TARIFF_PCT || rounded > DOCK_MAX_TARIFF_PCT) {
    return `Tariff must be between ${DOCK_MIN_TARIFF_PCT}% and ${DOCK_MAX_TARIFF_PCT}%.`;
  }
  dk.tariffPct = rounded;
  return null;
}

function expireListing(s: GameState, idx: number, now: number) {
  const ts = s.trade!;
  const l = ts.listings[idx];
  ts.listings.splice(idx, 1);
  const t = townOf(s, l.seller);
  if (t) {
    const cap = capOf(t);
    t.resources[l.offerRes] = Math.min(cap, t.resources[l.offerRes] + l.offerAmount);
  }
  if (utcDay(l.createdAt) === utcDay(now)) {
    const rec = ts.dailyVolume[l.seller];
    if (rec && rec.day === utcDay(now)) {
      rec.used = Math.max(0, rec.used - tradeVolumeUnits(l.offerRes, l.offerAmount));
    }
  }
}

/** Advance marketplace timers: expire stale listings, deliver arrived shipments, prune rolling 24h dock volume. */
export function processTrade(s: GameState, now: number) {
  const ts = s.trade;
  if (!ts) return;
  updateBotGateTariffs(s);

  // 1. Expire listings
  for (let i = ts.listings.length - 1; i >= 0; i--) {
    if (ts.listings[i].expiresAt <= now) expireListing(s, i, now);
  }

  // 2. Deliver arrived shipments (respecting storageCap)
  for (let i = ts.deliveries.length - 1; i >= 0; i--) {
    const d = ts.deliveries[i];
    if (d.arriveAt > now) continue;
    ts.deliveries.splice(i, 1);
    const t = townOf(s, d.recipient);
    if (!t) continue;
    const cap = capOf(t);
    t.resources[d.res] = Math.min(cap, t.resources[d.res] + d.amount);
  }

  // 3. Prune old daily volume entries
  const today = utcDay(now);
  for (const k of Object.keys(ts.dailyVolume)) {
    if (ts.dailyVolume[k].day !== today) delete ts.dailyVolume[k];
  }

  // 4. Refresh rolling 24h volume on docks from tariffLog
  const cutoff = now - DAY;
  for (const dk of ts.docks) {
    let recent = 0;
    for (const e of dk.tariffLog) if (e.at >= cutoff) recent += e.tradeVolume;
    dk.recentVolume = recent;
  }
}

export function tradeNextEvent(s: GameState, t: number, limit: number): number {
  const ts = s.trade;
  if (!ts) return limit;
  let best = limit;
  for (const l of ts.listings) if (l.expiresAt > t && l.expiresAt < best) best = l.expiresAt;
  for (const d of ts.deliveries) if (d.arriveAt > t && d.arriveAt < best) best = d.arriveAt;
  return best;
}

// ---------- Bot participation (called only on an awake bot's own turn) ----------

/** Awake bot occasionally posts a fair listing from surplus or buys a needed resource. Never dumps to humans. */
export function botConsiderTrade(s: GameState, botId: string, now: number) {
  const t = townOf(s, botId);
  if (!t) return;
  if (t.buildings.castle < MARKET_MIN_CASTLE || (t.buildings.marketplace ?? 0) < 1) return;
  const ts = ensureTrade(s, now);
  ts.botNextAt ??= {};
  const nextAt = ts.botNextAt[botId] ?? 0;
  if (now < nextAt) return;
  // Irregular human-like cadence: 40 to 110 real minutes between market visits (occasional use)
  const drive = s.botGrowth?.[botId]?.drive;
  const marketScale = drive === 'ambitious' ? 0.7 : drive === 'steady' ? 0.85 : 1;
  ts.botNextAt[botId] = now + (40 + Math.floor(tradeRand(s) * 70)) * MIN * marketScale;

  const cap = capOf(t);
  // Find surplus (>55% of cap) and scarce (<35% of cap) resources
  const sorted = [...TRADE_RES_KEYS].sort((a, b) => t.resources[b] - t.resources[a]);
  const richest = sorted[0];
  const poorest = sorted[sorted.length - 1];

  // 1. Prefer marketplace trades, with other players' listings first.
  if (t.resources[poorest] < cap * 0.45 && t.resources[richest] > cap * 0.30) {
    const isHuman = (owner: string) => owner === 'player' || owner.startsWith('mp:');
    const ranked = ts.listings.flatMap((l) => {
      if (l.seller === botId || l.offerRes !== poorest || l.expiresAt <= now) return [];
      if (t.resources[l.askRes] < l.askAmount + 120) return [];
      const band = marketPriceBand(l.offerRes, l.offerAmount, l.askRes);
      if (l.askAmount < band.min || l.askAmount > band.max) return [];
      // Bots only buy at reasonable prices (<= +15% of fair) — never overpay to feed humans.
      // Human listings get a tighter bar so a bot never pays a premium into a player's hands.
      if (l.askAmount > Math.ceil(band.fair * (isHuman(l.seller) ? 1.05 : 1.15))) return [];
      const q = previewMarketPurchase(s, botId, l);
      const paidValue = l.askAmount * MARKET_REF_VALUE[l.askRes];
      const ratio = q.netReceive * MARKET_REF_VALUE[l.offerRes] / paidValue;
      // Only take marketplace deals that beat converting the same payment with the system.
      if (ratio <= SYSTEM_TRADE_RATE) return [];
      return [{ l, ratio, human: isHuman(l.seller) }];
    });
    ranked.sort((a, b) => Number(b.human) - Number(a.human) || b.ratio - a.ratio);
    for (const candidate of ranked) {
      if (buyMarketListing(s, botId, candidate.l.id, now) === null) return;
    }
  }

  // 2. Otherwise consider posting a modest surplus listing at a fair price (±10%)
  if (ts.listings.length < 18 && t.resources[richest] > cap * 0.50 && richest !== poorest) {
    const openMine = ts.listings.filter((l) => l.seller === botId).length;
    if (openMine < 2 && tradeRand(s) < 0.35) {
      const levelLimit = marketMaxPerTrade(t.buildings.marketplace ?? 0);
      const dailyLeft = dailyTradeLimit(t.buildings.marketplace ?? 0) - dailyVolumeUsed(s, botId, now);
      const valueLeft = Math.floor(Math.max(0, dailyLeft) / MARKET_REF_VALUE[richest]);
      const rawOffer = Math.min(Math.floor(t.resources[richest] * 0.18), levelLimit, valueLeft);
      const offer = Math.max(MARKET_MIN_AMOUNT, Math.floor(rawOffer / 25) * 25);
      if (offer >= MARKET_MIN_AMOUNT && t.resources[richest] >= offer + 100) {
        const band = marketPriceBand(richest, offer, poorest);
        // Sensible market price: between 95% and 112% of fair value (never dumps cheaply, never gifts)
        const mult = 0.95 + tradeRand(s) * 0.17;
        const ask = Math.max(band.min, Math.min(band.max, Math.round(band.fair * mult)));
        postMarketListing(s, botId, richest, offer, poorest, ask, now);
      }
    }
  }

  // 3. Last resort when no marketplace trade was available: a small private system conversion.
  if (t.resources[poorest] < cap * 0.10 && pendingDeliveryAmount(s, botId, poorest) === 0
      && t.resources[richest] > cap * 0.50 && richest !== poorest) {
    const give = Math.min(200, Math.floor(t.resources[richest] - cap * 0.50));
    const receive = Math.floor(give * SYSTEM_TRADE_RATE);
    if (receive > 0) {
      t.resources[richest] -= give;
      t.resources[poorest] += receive;
    }
  }
}

/** Held Docks belonging to a given alliance key. */
export function heldDocksByAlliance(s: GameState, allianceKey: string): Dock[] {
  return docksOf(s).filter((d) => d.owner !== null && holdingAllianceKey(s, d) === allianceKey);
}

/** Combined recent tariff revenue entries across all Docks held by an alliance. */
export function allianceDockTariffLog(s: GameState, allianceKey: string): DockTariffLogEntry[] {
  const out: DockTariffLogEntry[] = [];
  for (const dk of heldDocksByAlliance(s, allianceKey)) out.push(...dk.tariffLog);
  out.sort((a, b) => b.at - a.at);
  return out.slice(0, 30);
}

/** Sum of lifetime tariff revenue collected across all Docks currently held by an alliance. */
export function allianceDockTariffTotal(s: GameState, allianceKey: string): { wood: number; stone: number; gold: number } {
  const out = { wood: 0, stone: 0, gold: 0 };
  for (const dk of heldDocksByAlliance(s, allianceKey)) {
    out.wood += dk.tariffTotal.wood;
    out.stone += dk.tariffTotal.stone;
    out.gold += dk.tariffTotal.gold;
  }
  return out;
}
