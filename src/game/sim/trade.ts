// Player Marketplace (open listings with escrow, tax, price band, daily limits, delivery)
// and alliance-owned Docks for cross-zone trade tariffs.
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import { cityStorageAt } from '../config/progression';
import { UNIT_IDS } from '../config/units';
import { MAP_W, MAP_H, MAP_EDGE_MARGIN, footprintOnBlocked, minSpacing } from '../config/world';
import { maskBytes, MASK_W, MASK_H, MASK_CELL } from '../config/zoneMask';
import type { GameState, Res, Town, Troops } from './types';
import { ZONES, zoneAt, zoneById, allianceKeyOf, heldBySameAlliance } from './kingdom';
import { allianceTerritory, bootstrapTerritory } from './territory';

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
export const MARKET_PRICE_BAND = 0.30; // ±30% around reference exchange rate
export const MARKET_LISTING_TTL_MS = 12 * HOUR;
export const MARKET_TRAVEL_SAME_ZONE_MS = 2 * MIN;
export const MARKET_TRAVEL_CROSS_ZONE_MS = 5 * MIN;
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
  dockTariffPaid?: number;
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
  dockId?: string;
  dockName?: string;
  crossZone: boolean;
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

/** Market tax burned on each trade: 8% at Marketplace Lv 1 down to 5% at Lv 25. */
export function marketTaxRate(marketLevel: number): number {
  const lvl = Math.max(1, Math.min(25, Math.floor(marketLevel || 1)));
  return Math.max(0.05, Number((0.08 - (lvl - 1) * 0.00125).toFixed(5)));
}

/** Daily trade volume cap (in reference-value units), scaling with Marketplace level. */
export function dailyTradeLimit(marketLevel: number): number {
  const lvl = Math.max(0, Math.min(25, Math.floor(marketLevel || 0)));
  if (lvl <= 0) return 0;
  return 2000 + lvl * 1200;
}

/** Maximum simultaneous open listings per player. */
export function maxOpenListings(marketLevel: number): number {
  const lvl = Math.max(0, Math.min(25, Math.floor(marketLevel || 0)));
  if (lvl <= 0) return 0;
  return 3 + Math.floor(lvl / 5);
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
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  return ai?.tag || undefined;
}

/** Choose the Dock used for a cross-zone trade between two zones (prefers buyer's zone Dock, else seller's). */
export function routeCrossZoneDock(s: GameState, sellerZone: number, buyerZone: number): Dock | null {
  if (sellerZone === buyerZone) return null;
  return dockInZone(s, buyerZone) ?? dockInZone(s, sellerZone) ?? null;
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
    const key = allianceKeyOf(s, dock.owner);
    if (key) {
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
  netReceive: number;
  travelMs: number;
} {
  const bt = townOf(s, buyer);
  const buyerZone = bt ? zoneAt(bt.x, bt.y) : listing.sellerZone;
  const mLvl = bt?.buildings.marketplace ?? 1;
  const crossZone = buyerZone !== listing.sellerZone;
  const dock = crossZone ? routeCrossZoneDock(s, listing.sellerZone, buyerZone) : null;
  const marketTaxPct = marketTaxRate(mLvl);
  const marketTax = Math.max(1, Math.floor(listing.offerAmount * marketTaxPct));
  const dockTariffPct = crossZone ? effectiveDockTariffPct(dock) : 0;
  const dockTariff = crossZone && dockTariffPct > 0 ? Math.max(1, Math.floor(listing.offerAmount * (dockTariffPct / 100))) : 0;
  const netReceive = Math.max(1, listing.offerAmount - marketTax - dockTariff);
  const travelMs = crossZone ? MARKET_TRAVEL_CROSS_ZONE_MS : MARKET_TRAVEL_SAME_ZONE_MS;
  return { crossZone, dock, marketTaxPct, marketTax, dockTariffPct, dockTariff, netReceive, travelMs };
}

// ---------- Dock placement (1 fixed coast/river site per zone) ----------
let cachedDockSpots: Record<number, { x: number; y: number }> | null = null;

/** Compute deterministic coast/river-edge spots for all 13 zones from the organic zone mask. */
export function defaultDockSpots(): Record<number, { x: number; y: number }> {
  if (cachedDockSpots) return cachedDockSpots;
  const d = maskBytes();
  const at = (cx: number, cy: number) => d[cy * MASK_W + cx];
  const sumX = new Float64Array(ZONES.length);
  const sumY = new Float64Array(ZONES.length);
  const cnt = new Int32Array(ZONES.length);
  const edgePts: { x: number; y: number; bn: number }[][] = ZONES.map(() => []);

  // Single pass over the zone mask (step 4 cells = ~40px)
  const pad = MAP_EDGE_MARGIN.other + 30;
  for (let cy = 3; cy < MASK_H - 3; cy += 4) {
    for (let cx = 3; cx < MASK_W - 3; cx += 4) {
      const v = at(cx, cy);
      if ((v & 0x80) !== 0) continue;
      const z = v & 0x0f;
      if (z >= ZONES.length) continue;
      const x = cx * MASK_CELL + MASK_CELL / 2;
      const y = cy * MASK_CELL + MASK_CELL / 2;
      sumX[z] += x; sumY[z] += y; cnt[z]++;
      if (x < pad || y < pad || x > MAP_W - pad || y > MAP_H - pad) continue;
      // Count blocked cells in an 8-point ring ~75px away (coast/river bank)
      let bn = 0;
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        const bx = Math.floor((x + Math.cos(ang) * 75) / MASK_CELL);
        const by = Math.floor((y + Math.sin(ang) * 75) / MASK_CELL);
        if (bx < 0 || by < 0 || bx >= MASK_W || by >= MASK_H || (at(bx, by) & 0x80) !== 0) bn++;
      }
      if (bn >= 2 && bn <= 5) edgePts[z].push({ x: Math.round(x), y: Math.round(y), bn });
    }
  }

  const spots: Record<number, { x: number; y: number }> = {};
  for (const z of ZONES) {
    const zcx = sumX[z.id] / Math.max(1, cnt[z.id]);
    const zcy = sumY[z.id] / Math.max(1, cnt[z.id]);
    const list = edgePts[z.id];
    list.sort((a, b) => Math.hypot(b.x - zcx, b.y - zcy) - Math.hypot(a.x - zcx, a.y - zcy));
    let pick: { x: number; y: number } | null = null;
    const startIdx = Math.floor(list.length * 0.12);
    for (let i = startIdx; i < list.length; i++) {
      if (!footprintOnBlocked(list[i].x, list[i].y, 'other')) { pick = list[i]; break; }
    }
    if (!pick) {
      for (let i = 0; i < startIdx; i++) {
        if (!footprintOnBlocked(list[i].x, list[i].y, 'other')) { pick = list[i]; break; }
      }
    }
    spots[z.id] = pick ? { x: pick.x, y: pick.y } : { x: Math.round(zcx), y: Math.round(zcy) };
  }
  cachedDockSpots = spots;
  return spots;
}

function dockSpotClear(s: GameState, x: number, y: number, skipDockId?: string): boolean {
  if (footprintOnBlocked(x, y, 'other')) return false;
  for (const t of s.towns) if (Math.hypot(t.x - x, t.y - y) < minSpacing('other', 'castle')) return false;
  for (const g of s.kingdom?.gates ?? []) if (Math.hypot(g.x - x, g.y - y) < minSpacing('other', 'other')) return false;
  for (const lm of s.landmarks ?? []) if (Math.hypot(lm.x - x, lm.y - y) < minSpacing('other', 'other')) return false;
  for (const dk of s.trade?.docks ?? []) if (dk.id !== skipDockId && Math.hypot(dk.x - x, dk.y - y) < minSpacing('other', 'other')) return false;
  return true;
}

function findDockSpotInZone(s: GameState, zoneId: number, pref: { x: number; y: number }, skipDockId?: string): { x: number; y: number } {
  if (dockSpotClear(s, pref.x, pref.y, skipDockId) && zoneAt(pref.x, pref.y) === zoneId) return pref;
  for (let r = 40; r <= 700; r += 40) {
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const x = Math.round(pref.x + Math.cos(ang) * r);
      const y = Math.round(pref.y + Math.sin(ang) * r);
      if (x < MAP_EDGE_MARGIN.other + 20 || y < MAP_EDGE_MARGIN.other + 20 || x > MAP_W - MAP_EDGE_MARGIN.other - 20 || y > MAP_H - MAP_EDGE_MARGIN.other - 20) continue;
      if (zoneAt(x, y) !== zoneId) continue;
      if (dockSpotClear(s, x, y, skipDockId)) return { x, y };
    }
  }
  return pref;
}

function makeDock(zoneId: number, spot: { x: number; y: number }): Dock {
  const z = zoneById(zoneId);
  const name = z.center ? 'Promised Harbor' : z.name + ' Dock';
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

/** Ensure TradeState and all 13 fixed Dock sites exist on a GameState (idempotent save migration). */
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

  if (s.kingdom && ts.docks.length < ZONES.length) {
    const spots = defaultDockSpots();
    const existing = new Set(ts.docks.map((d) => d.zoneId));
    for (const z of ZONES) {
      if (existing.has(z.id)) continue;
      const spot = findDockSpotInZone(s, z.id, spots[z.id]);
      ts.docks.push(makeDock(z.id, spot));
    }
  }
  for (const dk of ts.docks) {
    if (typeof dk.tariffPct !== 'number') dk.tariffPct = DOCK_DEFAULT_TARIFF_PCT;
    if (!dk.tariffTotal) dk.tariffTotal = { wood: 0, stone: 0, gold: 0 };
    if (typeof dk.recentVolume !== 'number') dk.recentVolume = 0;
    if (!Array.isArray(dk.tariffLog)) dk.tariffLog = [];
  }
  return ts;
}

export function migrateTrade(s: GameState, now = s.lastTick): boolean {
  const had = !!s.trade && Array.isArray(s.trade.docks) && s.trade.docks.length >= ZONES.length;
  ensureTrade(s, now);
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
export function buyMarketListing(s: GameState, buyer: string, listingId: string, now: number): string | null {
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
  if (bt.resources[l.askRes] < l.askAmount) return 'Not enough ' + l.askRes + ' (' + l.askAmount + ' needed).';

  const vol = tradeVolumeUnits(l.askRes, l.askAmount);
  const used = dailyVolumeUsed(s, buyer, now);
  const limit = dailyTradeLimit(mLvl);
  if (used + vol > limit) {
    return `Daily trade limit reached (${used}/${limit} volume used today; this trade needs ${vol}).`;
  }

  const prev = previewMarketPurchase(s, buyer, l);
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

  ts.deliveries.push({
    id: nextTradeId(s, 'dlv'),
    recipient: buyer,
    fromName: l.sellerName,
    res: l.offerRes,
    amount: prev.netReceive,
    departedAt: now,
    arriveAt: now + prev.travelMs,
    viaDockId: prev.dock?.id,
    dockTariffPaid: prev.dockTariff,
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
    arriveAt: now + prev.travelMs,
    viaDockId: prev.dock?.id,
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
    dockId: prev.dock?.id,
    dockName: prev.dock?.name,
    crossZone: prev.crossZone,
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
  if (!heldBySameAlliance(s, dk.owner, actor)) return 'Your alliance does not hold this Dock.';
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
  // Irregular human-like cadence: 25 to 65 real minutes between market visits
  ts.botNextAt[botId] = now + (25 + Math.floor(tradeRand(s) * 40)) * MIN;

  const cap = capOf(t);
  // Find surplus (>55% of cap) and scarce (<35% of cap) resources
  const sorted = [...TRADE_RES_KEYS].sort((a, b) => t.resources[b] - t.resources[a]);
  const richest = sorted[0];
  const poorest = sorted[sorted.length - 1];

  // 1. Consider buying a fair listing that supplies our poorest resource
  if (t.resources[poorest] < cap * 0.45 && t.resources[richest] > cap * 0.30) {
    const candidates = ts.listings.filter((l) => {
      if (l.seller === botId || l.offerRes !== poorest) return false;
      if (t.resources[l.askRes] < l.askAmount + 120) return false;
      const band = marketPriceBand(l.offerRes, l.offerAmount, l.askRes);
      // Bots only buy at reasonable prices (<= +15% of fair) — never overpay to feed humans
      return l.askAmount <= Math.ceil(band.fair * 1.15);
    });
    if (candidates.length > 0 && tradeRand(s) < 0.45) {
      const pick = candidates[Math.floor(tradeRand(s) * candidates.length)];
      if (buyMarketListing(s, botId, pick.id, now) === null) return;
    }
  }

  // 2. Otherwise consider posting a modest surplus listing at a fair price (±10%)
  if (ts.listings.length < 18 && t.resources[richest] > cap * 0.50 && richest !== poorest) {
    const openMine = ts.listings.filter((l) => l.seller === botId).length;
    if (openMine < 2 && tradeRand(s) < 0.35) {
      const rawOffer = Math.min(Math.floor(t.resources[richest] * 0.18), 600);
      const offer = Math.max(MARKET_MIN_AMOUNT, Math.floor(rawOffer / 25) * 25);
      if (offer >= MARKET_MIN_AMOUNT && t.resources[richest] >= offer + 100) {
        const band = marketPriceBand(richest, offer, poorest);
        // Sensible market price: between 92% and 112% of fair value (never dumps cheaply)
        const mult = 0.92 + tradeRand(s) * 0.20;
        const ask = Math.max(band.min, Math.min(band.max, Math.round(band.fair * mult)));
        postMarketListing(s, botId, richest, offer, poorest, ask, now);
      }
    }
  }
}

/** Held Docks belonging to a given alliance key. */
export function heldDocksByAlliance(s: GameState, allianceKey: string): Dock[] {
  return docksOf(s).filter((d) => d.owner !== null && allianceKeyOf(s, d.owner) === allianceKey);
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
