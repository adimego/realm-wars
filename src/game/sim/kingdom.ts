import { sortReports } from './reports';
// 9-zone kingdom: zones, alliance-controlled mountain-pass gates, the Grand Palace,
// Palace Watch-Towers and the weekly Sunday 3-phase Grand Palace Siege Day.
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import { invalidateHoldingIntel } from './intelInvalidation';
import { MAP_W, MAP_H, footprintOnBlocked, type BarrierType, minSpacing, MAP_SPACING, MAP_EDGE_MARGIN, GRAND_PALACE_CENTER, MAP_FOOTPRINT, MAP_GROUND_FOOTPRINT, NODE_KINDS, NODE_BASE_AMOUNT, MONSTERS, MONSTER_POWER, type MapPlaceKind } from '../config/world';
import { OUTER_CASTLE_LAYOUTS } from '../config/castleLayouts';
import { maskZoneAt, maskBytes, maskBlockedAt, MASK_W, MASK_H, MASK_CELL } from '../config/zoneMask';
import { computeMarchPath, pathLength, pointAlongPath, type PathGate } from './pathing';
import { findArmyPath, findGateWithdrawal } from './armyPathing';
import { UNIT_IDS, UNITS } from '../config/units';
import type { GameState, Troops, Landmark, LandmarkKey, Report, BotMind, Town } from './types';
import { humanAllianceKeyOf, humanAllianceByKey, isAllianceKey } from './humanAlliances';
import { landmarksOf, LANDMARK_BY_ID, NEUTRAL_GARRISON } from './landmarks';

const MIN = 60_000;
const HOUR = 60 * MIN;

// ---------- zones ----------
export type ZoneRing = 'outer' | 'middle' | 'center';
export interface ZoneDef { id: number; key: string; name: string; compass: string; gx: number; gy: number; center: boolean; ring: ZoneRing }

/**
 * 13-zone, 3-ring kingdom:
 * - Ring 1 (0..7): 8 Outer Starting Zones clockwise from NNE (Tier 1)
 * - Ring 2 (8..11): 4 Contested Middle Quadrants NE, SE, SW, NW (Tier 2)
 * - Ring 3 (12): The Promised Land at center (Tier 3)
 */
export const ZONES: ZoneDef[] = [
  { id: 0,  key: 'frostmarch',    name: 'Frostmarch',        compass: 'NNE',    gx: 2, gy: 0, center: false, ring: 'outer' },
  { id: 1,  key: 'suncrest',      name: 'Suncrest',          compass: 'ENE',    gx: 3, gy: 1, center: false, ring: 'outer' },
  { id: 2,  key: 'ambervale',     name: 'Ambervale',         compass: 'ESE',    gx: 3, gy: 2, center: false, ring: 'outer' },
  { id: 3,  key: 'emberfall',     name: 'Emberfall',         compass: 'SSE',    gx: 2, gy: 3, center: false, ring: 'outer' },
  { id: 4,  key: 'goldreach',     name: 'Goldreach',         compass: 'SSW',    gx: 1, gy: 3, center: false, ring: 'outer' },
  { id: 5,  key: 'dawnwood',      name: 'Dawnwood',          compass: 'WSW',    gx: 0, gy: 2, center: false, ring: 'outer' },
  { id: 6,  key: 'westmere',      name: 'Westmere',          compass: 'WNW',    gx: 0, gy: 1, center: false, ring: 'outer' },
  { id: 7,  key: 'northvale',     name: 'Northvale',         compass: 'NNW',    gx: 1, gy: 0, center: false, ring: 'outer' },
  { id: 8,  key: 'highcrest',     name: 'Highcrest',         compass: 'NE',     gx: 2, gy: 1, center: false, ring: 'middle' },
  { id: 9,  key: 'cinderplain',   name: 'Cinderplain',       compass: 'SE',     gx: 2, gy: 2, center: false, ring: 'middle' },
  { id: 10, key: 'emerald_basin', name: 'Emerald Basin',     compass: 'SW',     gx: 1, gy: 2, center: false, ring: 'middle' },
  { id: 11, key: 'silverglen',    name: 'Silverglen',        compass: 'NW',     gx: 1, gy: 1, center: false, ring: 'middle' },
  { id: 12, key: 'promised',      name: 'The Promised Land', compass: 'Center', gx: 1, gy: 1, center: true,  ring: 'center' },
];
export const PROMISED_LAND = 12;
/** Default legacy home zone for pre-kingdom saves. */
export const PLAYER_HOME_ZONE = 4;
/** Ring 1: the 8 Outer Starting Zones. New games start in one of these, picked from the seeded RNG. */
export const OUTER_ZONE_IDS = [0, 1, 2, 3, 4, 5, 6, 7];
/** Alias kept for compatibility with existing callers/tests. */
export const CORNER_START_ZONES = OUTER_ZONE_IDS;
/** Ring 2: the 4 Contested Middle Quadrants, each guarding one Promised Land pass. */
export const MIDDLE_ZONES = [8, 9, 10, 11];
export const ALL_ZONE_IDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
export const ZONE_RING_LABEL: Record<ZoneRing, string> = { outer: 'Outer Start', middle: 'Middle Zone', center: 'Promised Land' };

export function zoneById(id: number): ZoneDef { return ZONES[id] ?? ZONES[PROMISED_LAND]; }

/** Legacy 3x3 7200x5400 zone id (0..8) for pre-v4 save migration. */
const LEGACY_GRID_IDS = [
  [0, 1, 2],
  [7, 8, 3],
  [6, 5, 4],
];
export function legacyZoneAt(x: number, y: number): number {
  const gx = Math.max(0, Math.min(2, Math.floor(x / 2400)));
  const gy = Math.max(0, Math.min(2, Math.floor(y / 1800)));
  return LEGACY_GRID_IDS[gy][gx];
}

/** Map legacy 9-zone id (0..8) into its matching ring on the 13-zone 3-ring map. */
export const LEGACY_TO_3RING_ZONE: Record<number, number> = {
  0: 7,  // NW corner -> NNW outer (Northvale)
  2: 0,  // NE corner -> NNE outer (Frostmarch)
  4: 3,  // SE corner -> SSE outer (Emberfall)
  6: 5,  // SW corner -> WSW outer (Dawnwood)
  1: 8,  // N middle  -> NE middle (Highcrest)
  3: 9,  // E middle  -> SE middle (Cinderplain)
  5: 10, // S middle  -> SW middle (Emerald Basin)
  7: 11, // W middle  -> NW middle (Silverglen)
  8: 12, // Promised Land -> Promised Land
};

/** Organic province under (x, y), read from the painted continent's zone mask. */
export function zoneAt(x: number, y: number): number {
  return maskZoneAt(x, y);
}

let cachedBounds: { x0: number; y0: number; x1: number; y1: number; cx: number; cy: number }[] | null = null;
function computeZoneGeometry() {
  if (cachedBounds) return cachedBounds;
  const d = maskBytes();
  const minX = new Float64Array(13).fill(MAP_W);
  const minY = new Float64Array(13).fill(MAP_H);
  const maxX = new Float64Array(13).fill(0);
  const maxY = new Float64Array(13).fill(0);
  const sumX = new Float64Array(13);
  const sumY = new Float64Array(13);
  const cnt = new Float64Array(13);
  for (let cy = 0; cy < MASK_H; cy++) {
    const wy = (cy + 0.5) * MASK_CELL;
    const row = cy * MASK_W;
    for (let cx = 0; cx < MASK_W; cx++) {
      const b = d[row + cx];
      if ((b & 0x80) !== 0) continue; // only open land
      const z = b & 0x0f;
      if (z >= 13) continue;
      const wx = (cx + 0.5) * MASK_CELL;
      if (wx < minX[z]) minX[z] = wx;
      if (wx > maxX[z]) maxX[z] = wx;
      if (wy < minY[z]) minY[z] = wy;
      if (wy > maxY[z]) maxY[z] = wy;
      sumX[z] += wx; sumY[z] += wy; cnt[z]++;
    }
  }
  cachedBounds = Array.from({ length: 13 }, (_, z) => {
    if (cnt[z] === 0) return { x0: 0, y0: 0, x1: MAP_W, y1: MAP_H, cx: MAP_W / 2, cy: MAP_H / 2 };
    return { x0: minX[z], y0: minY[z], x1: maxX[z], y1: maxY[z], cx: Math.round(sumX[z] / cnt[z]), cy: Math.round(sumY[z] / cnt[z]) };
  });
  return cachedBounds;
}

export function zoneBounds(id: number): { x0: number; y0: number; x1: number; y1: number } {
  const g = computeZoneGeometry()[id] ?? computeZoneGeometry()[PROMISED_LAND];
  return { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 };
}

export function zoneCenter(id: number): { x: number; y: number } {
  if (id === PROMISED_LAND) return { x: GRAND_PALACE_CENTER.x, y: GRAND_PALACE_CENTER.y };
  const g = computeZoneGeometry()[id] ?? computeZoneGeometry()[PROMISED_LAND];
  return { x: g.cx, y: g.cy };
}

export function zoneLabel(id: number): string {
  const z = zoneById(id);
  return z.center ? z.name : z.name + ' (' + z.compass + ')';
}

// ---------- gates ----------
export type GateKind = 'outer' | 'border' | 'promised';

export interface Gate {
  id: string;
  name: string;
  kind: GateKind;
  /** Natural barrier (or regal wall) this gate is built into. */
  barrierType?: BarrierType;
  /** The two zones this gate connects. */
  a: number;
  b: number;
  x: number;
  y: number;
  /** Lord id holding the gate (null = Neutral). Control belongs to that lord's alliance. */
  owner: string | null;
  /** Alliance (or solo lord) the capture attached to; see allianceHoldings.ts. */
  allianceHolder?: string | null;
  garrison: Troops;
  neutralMax: Troops;
  regenAt: number | null;
  capturedAt: number | null;
  scouted?: boolean;
}

export interface WatchTower {
  id: string;
  name: string;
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
}

export interface AiAlliance {
  id: string; name: string; tag: string; members: string[];
  generals?: string[];
  /** Internal promotion schedule and membership observations. */
  nextGeneralAt?: number;
  generalSince?: Record<string, number>;
  /** Founded organically during play (builds its own Fortress). Absent on legacy pre-built alliances. */
  organic?: boolean;
  foundedAt?: number;
  /** Zone the alliance was founded in. */
  homeZone?: number;
  founder?: string;
  /** Earliest time this alliance considers recruiting again. */
  nextRecruitAt?: number;
}

/** Kingdom-wide pacing for organic AI alliance founding. */
export interface AiPolitics { nextFoundAt: number }

export type PalacePhase = 'locked' | 'vanguard' | 'siege' | 'final';

export interface PalacePreview { phase: 'vanguard' | 'siege' | 'final'; startedAt: number; phaseStartedAt: number }

export interface MonarchChest {
  resources: { food: number; wood: number; stone: number; gold: number };
  medals: number;
  materials: number;
  speedupMin: number;
  wonAt: number;
}

export interface PalaceEventState {
  points: Record<string, number>;
  lastAccruedAt: number;
  activeKey: string | null;
  resolvedKey: string | null;
  winner: string | null;
  winnerName: string | null;
  lockedUntil: number | null;
  preview: PalacePreview | null;
  previewSeq: number;
  chest: MonarchChest | null;
}

import type { RoyalState } from './royal';

export interface KingdomState {
  /** Monarch Powers: Royal Titles, Royal Decrees and the Hall of Monarchs (absent in older saves). */
  royal?: RoyalState;
  version: 1;
  /** Painted organic continent layout. 3 = organic zone mask; absent on older grid-map saves. */
  mapVersion?: number;
  homeZone: number;
  gates: Gate[];
  towers: WatchTower[];
  aiAlliances: AiAlliance[];
  /** Organic AI alliance pacing (absent in older saves). */
  aiPolitics?: AiPolitics;
  event: PalaceEventState;
}

export const GRAND_PALACE_ID = 'lm_citadel';
export const PALACE_BUFF_TEXT = '+20% All Combat Stats, +20% Resource Production, +15% Construction / Research / Training Speed, +15% March Speed, plus the weekly Monarch Chest';
export const TOWER_BUFF_EACH = 0.06;
export const CROWN_POINTS_PER_MIN = 10;

export const GATE_GARRISON: Record<GateKind, Troops> = {
  outer: { militia: 45, archer: 20 },
  border: { militia: 85, spearman: 30, archer: 40 },
  promised: { militia: 160, spearman: 80, archer: 70, cavalry: 30 },
};
export const TOWER_GARRISON: Troops = { militia: 90, spearman: 40, archer: 40 };
const GATE_WATCH: Record<GateKind, Troops> = {
  outer: { militia: 15, archer: 8 },
  border: { militia: 25, archer: 12 },
  promised: { militia: 50, spearman: 22, archer: 22 },
};
const TOWER_WATCH: Troops = { militia: 30, spearman: 12, archer: 12 };

const cloneT = (t: Troops): Troops => { const o: Troops = {}; for (const u of UNIT_IDS) if ((t[u] ?? 0) > 0) o[u] = t[u]; return o; };
export const countT = (t: Troops | undefined): number => (t ? UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0) : 0);
const defPower = (t: Troops) => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0) * UNITS[u].defense, 0);

export function gatesOf(s: GameState): Gate[] { return s.kingdom?.gates ?? []; }
export function towersOf(s: GameState): WatchTower[] { return s.kingdom?.towers ?? []; }
export function gateById(s: GameState, id: string): Gate | undefined { return gatesOf(s).find((g) => g.id === id); }
export function towerById(s: GameState, id: string): WatchTower | undefined { return towersOf(s).find((t) => t.id === id); }
export function grandPalace(s: GameState): Landmark | undefined { return landmarksOf(s).find((l) => l.id === GRAND_PALACE_ID); }

// ---------- alliances ----------
/** Alliance key of a lord: 'player' for the player and their allies, an AI alliance id, or the lone lord id. */
export function allianceKeyOf(s: GameState, owner: string | null | undefined): string | null {
  if (!owner) return null;
  if (owner === 'player') return 'player';
  if (s.alliance?.members.includes(owner)) return 'player';
  const ai = s.kingdom?.aiAlliances.find((a) => a.members.includes(owner));
  if (ai) return ai.id;
  if (s.multiplayer) return humanAllianceKeyOf(s, owner) ?? owner;
  return owner;
}

export function allianceNameOf(s: GameState, key: string | null): string {
  if (!key) return 'Neutral';
  if (key === 'player') {
    const a = s.alliance;
    return a?.founded ? '[' + a.tag + '] ' + a.name : 'Your Realm';
  }
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
  if (ai) return '[' + ai.tag + '] ' + ai.name;
  return s.towns.find((t) => t.owner === key)?.name ?? 'A rival lord';
}

/** Holder label for a gate / tower / landmark from the player's point of view. */
/** Label of the alliance that owns a territory structure, even when a legacy structure retains its builder's key. */
export function structureAllianceName(s: GameState, id: string, fallbackKey: string): string {
  const parent = s.territory?.alliances.find((a) => a.structures.some((st) => st.id === id));
  const key = parent?.allianceKey ?? fallbackKey;
  if (s.multiplayer && key.startsWith('mpa_') && !humanAllianceByKey(s, key)) return 'Disbanded alliance';
  if (key === 'player' || isAllianceKey(s, key)) return allianceNameOf(s, key);
  if (s.multiplayer && key.startsWith('mp:')) {
    const ownerKey = allianceKeyOf(s, key);
    if (isAllianceKey(s, ownerKey)) return allianceNameOf(s, ownerKey);
  }
  return s.towns.some((t) => t.owner === key) ? 'Independent alliance' : allianceNameOf(s, key);
}

export function holderLabelOf(s: GameState, owner: string | null): string {
  if (owner === null) return 'Neutral';
  const key = allianceKeyOf(s, owner);
  if (owner === 'player') return 'You';
  if (key === 'player') return 'Ally · ' + (s.towns.find((t) => t.owner === owner)?.name ?? 'Ally');
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
  const lord = s.towns.find((t) => t.owner === owner)?.name ?? 'Rival';
  return ai ? '[' + ai.tag + '] ' + lord : lord;
}

/** Registered by allianceHoldings.ts: alliance key that a captured structure is attached to. */
let holdingResolver: ((s: GameState, h: { owner: string | null; allianceHolder?: string | null }) => string | null) | null = null;
export function setHoldingResolver(fn: typeof holdingResolver): void { holdingResolver = fn; }
/** Alliance key (current point of view) that holds a Shrine, Dock, gate or Watch-Tower; null when neutral. */
export function holdingAllianceKey(s: GameState, h: { owner: string | null; allianceHolder?: string | null }): string | null {
  if (h.owner === null) return null;
  return holdingResolver ? holdingResolver(s, h) : allianceKeyOf(s, h.owner);
}
/** True when `lord`'s alliance holds this structure. */
export function holdsForLord(s: GameState, h: { owner: string | null; allianceHolder?: string | null }, lord: string): boolean {
  const k = holdingAllianceKey(s, h);
  return k !== null && k === allianceKeyOf(s, lord);
}

export function heldBySameAlliance(s: GameState, holder: string | null, owner: string): boolean {
  return holder !== null && allianceKeyOf(s, holder) === allianceKeyOf(s, owner);
}

// ---------- cross-zone movement ----------
export interface GateBlock { message: string; gateId: string; gateName: string }

/** Only an alliance that controls a gate may pass through it. Individual lords have no personal passage rights. */
export function canPassGate(s: GameState, g: Gate, owner: string): boolean {
  return isAllianceKey(s, allianceKeyOf(s, owner)) && holdsForLord(s, g, owner);
}

const touches = (g: Gate, z: number) => g.a === z || g.b === z;
const otherSide = (g: Gate, z: number) => (g.a === z ? g.b : g.a);

/** Zones reachable from `from` through gates controlled by the owner's alliance. */
export function reachableZones(s: GameState, owner: string, from: number): Set<number> {
  const seen = new Set<number>([from]);
  const queue = [from];
  while (queue.length) {
    const z = queue.shift()!;
    for (const g of gatesOf(s)) {
      if (!touches(g, z) || !canPassGate(s, g, owner)) continue;
      const o = otherSide(g, z);
      if (!seen.has(o)) { seen.add(o); queue.push(o); }
    }
  }
  return seen;
}

/** First gate not controlled by the owner's alliance on a shortest gate route from the reachable area to any target zone. */
function neededGate(s: GameState, owner: string, fromZones: Set<number>, targets: number[]): Gate | null {
  const prev = new Map<number, { z: number; g: Gate }>();
  const seen = new Set<number>(fromZones);
  const queue = [...fromZones];
  while (queue.length) {
    const z = queue.shift()!;
    for (const g of gatesOf(s)) {
      if (!touches(g, z)) continue;
      const o = otherSide(g, z);
      if (seen.has(o)) continue;
      seen.add(o); prev.set(o, { z, g }); queue.push(o);
    }
  }
  for (const t of targets) {
    if (!seen.has(t) || fromZones.has(t)) continue;
    const chain: Gate[] = [];
    let cur = t;
    while (!fromZones.has(cur)) { const p = prev.get(cur)!; chain.push(p.g); cur = p.z; }
    chain.reverse();
    return chain.find((g) => !canPassGate(s, g, owner)) ?? chain[0] ?? null;
  }
  return null;
}

/**
 * Why `owner` cannot march from their castle to (tx, ty), or null if the route is open.
 * A gate can be attacked from either zone it borders, or from any zone connected to one of them
 * through alliance-controlled gates.
 */
export function crossZoneBlock(s: GameState, owner: string, tx: number, ty: number, targetId?: string): GateBlock | null {
  if (!s.kingdom) return null;
  const home = s.towns.find((t) => t.owner === owner);
  if (!home) return null;
  const from = zoneAt(home.x, home.y);
  const reach = reachableZones(s, owner, from);
  const gate = targetId ? gateById(s, targetId) : undefined;
  if (gate) {
    if (reach.has(gate.a) || reach.has(gate.b)) return null;
    const need = neededGate(s, owner, reach, [gate.a, gate.b]);
    if (!need) return null;
    if (!isAllianceKey(s, allianceKeyOf(s, owner))) return { gateId: need.id, gateName: need.name, message: 'Join or found an alliance to pass through ' + need.name + ' and reach ' + gate.name + '.' };
    return { gateId: need.id, gateName: need.name, message: 'Your alliance must capture ' + need.name + ' before your troops can reach ' + gate.name + '.' };
  }
  const to = zoneAt(tx, ty);
  if (reach.has(to)) return null;
  const need = neededGate(s, owner, reach, [to]);
  if (!need) return null;
  if (!isAllianceKey(s, allianceKeyOf(s, owner))) return { gateId: need.id, gateName: need.name, message: zoneLabel(to) + ' is closed to your troops: join or found an alliance that controls ' + need.name + ' first.' };
  return { gateId: need.id, gateName: need.name, message: zoneLabel(to) + ' is closed to your troops: your alliance must capture ' + need.name + ' first.' };
}

/** Compute a terrain-valid, gate-routed polyline for a march in the current kingdom state. */
const recentPaths = new Map<string, { x: number; y: number }[] | null>();

export function findMarchPathForState(
  s: GameState, owner: string, sx: number, sy: number, tx: number, ty: number,
  targetId?: string, returning = false,
): { x: number; y: number }[] | null {
  const gs: PathGate[] = gatesOf(s).map((g) => ({
    id: g.id, a: g.a, b: g.b, x: g.x, y: g.y,
    passable: canPassGate(s, g, owner),
  }));
  if (!s.kingdom || !gs.length) return computeMarchPath(sx, sy, tx, ty, gs, undefined, false);
  const targetGateId = targetId && gateById(s, targetId) ? targetId : undefined;
  // Validation, dispatch and travel-time calculations often request the same route.
  const key = [sx, sy, tx, ty, returning ? '' : targetGateId ?? '', returning ? 1 : 0,
    ...gs.map((g) => g.id + ':' + g.a + ':' + g.b + ':' + g.x + ':' + g.y + ':' + (g.passable ? 1 : 0))].join('|');
  if (recentPaths.has(key)) {
    const hit = recentPaths.get(key);
    return hit ? hit.map((p) => ({ x: p.x, y: p.y })) : null;
  }
  let path = findArmyPath(sx, sy, tx, ty, gs, returning ? undefined : targetGateId);
  if (!path && returning) {
    // A stationed garrison can leave from the home-facing approach of its own gate.
    const origin = gs.find((g) => Math.abs(g.x - sx) < 1 && Math.abs(g.y - sy) < 1);
    if (origin) path = findGateWithdrawal(origin, { x: tx, y: ty }, gs);
  }
  if (recentPaths.size >= 256) recentPaths.delete(recentPaths.keys().next().value!);
  recentPaths.set(key, path ? path.map((p) => ({ x: p.x, y: p.y })) : null);
  return path;
}

/** Compute a march path. Returning armies obey the same gates; an impossible route is an empty path. */
export function computeMarchPathForState(
  s: GameState, owner: string, sx: number, sy: number, tx: number, ty: number,
  targetId?: string, allowClosed = false,
): { x: number; y: number }[] {
  return findMarchPathForState(s, owner, sx, sy, tx, ty, targetId, allowClosed) ?? [];
}

// ---------- Grand Palace event ----------
function startOfLocalDay(ms: number): number { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }

/** Local midnight of the Sunday on or before `now`. */
export function sundayStartOf(now: number): number {
  const d = new Date(startOfLocalDay(now));
  d.setDate(d.getDate() - d.getDay());
  return d.getTime();
}
/** Local midnight of the next Sunday after `now`. */
export function nextSundayStart(now: number): number {
  const d = new Date(sundayStartOf(now));
  d.setDate(d.getDate() + 7);
  return d.getTime();
}

export interface PalaceStatus {
  phase: PalacePhase;
  preview: boolean;
  phaseEndsAt: number;
  nextEventAt: number;
  eventKey: string | null;
}

const PREVIEW_LEN = { vanguard: 6 * HOUR, siege: 14 * HOUR, final: 4 * HOUR } as const;

export function palaceStatus(s: GameState, now: number): PalaceStatus {
  const ev = s.kingdom?.event;
  const nextEventAt = nextSundayStart(now);
  if (ev?.preview) {
    const p = ev.preview;
    return { phase: p.phase, preview: true, phaseEndsAt: p.phaseStartedAt + PREVIEW_LEN[p.phase], nextEventAt, eventKey: 'preview' + ev.previewSeq };
  }
  const d = new Date(now);
  if (d.getDay() === 0) {
    const start = startOfLocalDay(now);
    const h = (now - start) / HOUR;
    const key = 'sun' + start;
    if (h < 6) return { phase: 'vanguard', preview: false, phaseEndsAt: start + 6 * HOUR, nextEventAt, eventKey: key };
    if (h < 20) return { phase: 'siege', preview: false, phaseEndsAt: start + 20 * HOUR, nextEventAt, eventKey: key };
    return { phase: 'final', preview: false, phaseEndsAt: start + 24 * HOUR, nextEventAt, eventKey: key };
  }
  return { phase: 'locked', preview: false, phaseEndsAt: nextEventAt, nextEventAt, eventKey: null };
}

export const PHASE_NAMES: Record<PalacePhase, string> = {
  locked: 'Royal Shield',
  vanguard: 'Phase 1: Vanguard',
  siege: 'Phase 2: Open Siege',
  final: 'Phase 3: Final Stand',
};

/** Rally prep multiplier: 50% faster during the Final Stand. */
export function rallyPrepMult(s: GameState, now: number): number {
  return s.kingdom && palaceStatus(s, now).phase === 'final' ? 0.5 : 1;
}

function palaceHolderKey(s: GameState): string | null {
  const p = grandPalace(s);
  return p ? holdingAllianceKey(s, p) : null;
}

function kreport(s: GameState, title: string, lines: string[], at: number) {
  const r: Report = { id: 'r' + (s.nextId++).toString(36), at, kind: 'info', title, lines: lines.filter(Boolean) };
  s.reports.unshift(r);
  if (s.reports.length > 200) { sortReports(s.reports); s.reports.length = 200; }
}

/** Accrue Crown Points for the alliance holding the Grand Palace between lastAccruedAt and `now`. */
export function accruePoints(s: GameState, now: number) {
  const k = s.kingdom; if (!k) return;
  const ev = k.event;
  let t = ev.lastAccruedAt;
  if (now <= t) return;
  let guard = 0;
  while (t < now && guard++ < 200) {
    const st = palaceStatus(s, t);
    const end = Math.min(now, Math.max(t + 1000, st.phaseEndsAt));
    if ((st.phase === 'siege' || st.phase === 'final') && st.eventKey !== null && st.eventKey === ev.activeKey) {
      const holder = palaceHolderKey(s);
      if (holder) {
        const rate = st.phase === 'final' ? CROWN_POINTS_PER_MIN * 2 : CROWN_POINTS_PER_MIN;
        ev.points[holder] = (ev.points[holder] ?? 0) + ((end - t) / MIN) * rate;
      }
    }
    t = end;
  }
  ev.lastAccruedAt = now;
}

function representativeOf(s: GameState, key: string): string {
  if (key === 'player') return 'player';
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai && ai.members.length) return ai.members[0];
  return key;
}

export function resolvePalaceEvent(s: GameState, now: number) {
  const k = s.kingdom; if (!k) return;
  const ev = k.event;
  accruePoints(s, now);
  let best: string | null = null, bestPts = 0;
  for (const [kk, v] of Object.entries(ev.points)) if (v > bestPts + 1e-6) { best = kk; bestPts = v; }
  const palace = grandPalace(s);
  ev.winner = best;
  ev.winnerName = best ? allianceNameOf(s, best) : null;
  ev.resolvedKey = ev.activeKey;
  ev.activeKey = null;
  ev.lockedUntil = nextSundayStart(now - 1000);
  if (palace && best) {
    const rep = representativeOf(s, best);
    if (palace.owner !== rep && !(palace.owner && holdingAllianceKey(s, palace) === best)) {
      palace.owner = rep; palace.capturedAt = now; palace.scouted = false; if (s.multiplayer) invalidateHoldingIntel(s, palace.id);
      palace.garrison = cloneT(NEUTRAL_GARRISON.citadel);
    }
  }
  const lines = [
    best
      ? allianceNameOf(s, best) + ' earned the most Crown Points (' + Math.round(bestPts).toLocaleString('en-US') + ') and is awarded The Grand Palace.'
      : 'No alliance held the Grand Palace during the siege. It stands unclaimed until next Sunday.',
    'The Grand Palace is sealed under the Royal Shield until next Sunday.',
  ];
  if (best === 'player') {
    ev.chest = { resources: { food: 6000, wood: 6000, stone: 4500, gold: 2500 }, medals: 40, materials: 60, speedupMin: 600, wonAt: now };
    lines.push('Your alliance earned the Weekly Monarch Chest! Claim it from the Grand Palace panel.');
  }
  kreport(s, 'Grand Palace Siege decided', lines, now);
  for (const t of k.towers) { t.owner = null; t.garrison = cloneT(TOWER_GARRISON); t.regenAt = null; t.scouted = false; }
  if (s.multiplayer) invalidateHoldingIntel(s, k.towers.map((t) => t.id));
}

/** Advance the event state machine to `now`. Called from the simulation tick. */
export function processPalaceEvent(s: GameState, now: number) {
  const k = s.kingdom; if (!k) return;
  const ev = k.event;
  if (ev.preview) {
    const st = palaceStatus(s, now);
    if (now >= st.phaseEndsAt) {
      accruePoints(s, st.phaseEndsAt);
      if (ev.preview.phase === 'vanguard') { ev.preview.phase = 'siege'; ev.preview.phaseStartedAt = st.phaseEndsAt; }
      else if (ev.preview.phase === 'siege') { ev.preview.phase = 'final'; ev.preview.phaseStartedAt = st.phaseEndsAt; }
      else { ev.preview = null; resolvePalaceEvent(s, st.phaseEndsAt); ev.lastAccruedAt = now; return; }
      ev.lastAccruedAt = Math.max(ev.lastAccruedAt, st.phaseEndsAt);
      processPalaceEvent(s, now);
      return;
    }
    accruePoints(s, now);
    return;
  }
  const st = palaceStatus(s, now);
  if (st.phase !== 'locked') {
    if (ev.activeKey !== st.eventKey) {
      if (ev.activeKey && ev.activeKey.startsWith('sun')) resolvePalaceEvent(s, now);
      ev.activeKey = st.eventKey;
      ev.points = {};
      ev.lastAccruedAt = now;
      kreport(s, 'Grand Palace Siege Day begins', ['Phase 1: Vanguard — the 4 Palace Watch-Towers are open. Each tower your alliance holds grants +6% Palace Attack & Defense.', 'The Grand Palace opens at 06:00 for the Open Siege.'], now);
    }
    accruePoints(s, now);
    return;
  }
  if (ev.activeKey) resolvePalaceEvent(s, now);
  else ev.lastAccruedAt = now;
}

export function startPalacePreview(s: GameState, now: number): string | null {
  if (s.multiplayer) return 'Starting the Sunday Siege early is only available in Solo mode.';
  const k = s.kingdom; if (!k) return 'Kingdom not ready.';
  const ev = k.event;
  if (ev.preview) return 'A solo preview is already running.';
  if (new Date(now).getDay() === 0) return 'The Sunday Siege Day is already underway.';
  ev.previewSeq = (ev.previewSeq ?? 0) + 1;
  ev.preview = { phase: 'vanguard', startedAt: now, phaseStartedAt: now };
  ev.activeKey = 'preview' + ev.previewSeq;
  ev.points = {};
  ev.lastAccruedAt = now;
  kreport(s, 'Grand Palace Siege (Solo Preview) begins', ['Phase 1: Vanguard — the 4 Palace Watch-Towers are open. Use Advance Phase in Settings to move on.'], now);
  return null;
}

export function advancePalacePreview(s: GameState, now: number): string | null {
  if (s.multiplayer) return 'Advancing the Sunday Siege manually is only available in Solo mode.';
  const k = s.kingdom; if (!k) return 'Kingdom not ready.';
  const ev = k.event;
  if (!ev.preview) return 'Start the Sunday Siege preview first.';
  accruePoints(s, now);
  if (ev.preview.phase === 'vanguard') { ev.preview.phase = 'siege'; ev.preview.phaseStartedAt = now; return null; }
  if (ev.preview.phase === 'siege') { ev.preview.phase = 'final'; ev.preview.phaseStartedAt = now; return null; }
  ev.preview = null;
  resolvePalaceEvent(s, now);
  return null;
}

export function claimMonarchChest(s: GameState, now: number): string | null {
  const ev = s.kingdom?.event;
  if (!ev?.chest) return 'No Monarch Chest to claim.';
  const p = s.towns.find((t) => t.owner === 'player');
  if (!p) return 'No castle.';
  const c = ev.chest;
  p.resources.food += c.resources.food; p.resources.wood += c.resources.wood; p.resources.stone += c.resources.stone; p.resources.gold += c.resources.gold;
  s.medals += c.medals; s.materials += c.materials; s.speedups += c.speedupMin;
  ev.chest = null;
  kreport(s, 'Monarch Chest claimed', ['Received ' + c.resources.food.toLocaleString('en-US') + ' food, ' + c.resources.wood.toLocaleString('en-US') + ' wood, ' + c.resources.stone.toLocaleString('en-US') + ' stone, ' + c.resources.gold.toLocaleString('en-US') + ' gold, ' + c.medals + ' Hero Medals, ' + c.materials + ' Gear Materials and ' + c.speedupMin + 'm of speedups.'], now);
  return null;
}

export interface CrownRow { key: string; name: string; points: number; mine: boolean }

export function crownLeaderboard(s: GameState): CrownRow[] {
  const ev = s.kingdom?.event;
  if (!ev) return [];
  return Object.entries(ev.points).map(([key, points]) => ({ key, name: allianceNameOf(s, key), points, mine: key === 'player' }))
    .sort((a, b) => b.points - a.points).slice(0, 5);
}

export function towersHeldByAlliance(s: GameState, owner: string): number {
  const key = allianceKeyOf(s, owner);
  return towersOf(s).filter((t) => t.owner !== null && holdingAllianceKey(s, t) === key).length;
}

/** Palace combat bonus from Watch-Towers during an active event. */
export function palaceTowerBonus(s: GameState, owner: string, now: number): number {
  if (!s.kingdom || palaceStatus(s, now).phase === 'locked') return 0;
  return TOWER_BUFF_EACH * towersHeldByAlliance(s, owner);
}

/** Why the Grand Palace or a Watch-Tower cannot be attacked right now. */
export function palaceLockReason(s: GameState, targetId: string, now: number): string | null {
  if (!s.kingdom) return null;
  const st = palaceStatus(s, now);
  if (targetId === GRAND_PALACE_ID) {
    if (st.phase === 'locked') return "The Grand Palace is sealed under the Royal Shield until Sunday's Siege Day.";
    if (st.phase === 'vanguard') return 'The Grand Palace stays shielded during Phase 1: Vanguard. Capture Palace Watch-Towers now; the Palace opens in Phase 2.';
    return null;
  }
  if (towerById(s, targetId) && st.phase === 'locked') return "Palace Watch-Towers are sealed until Sunday's Siege Day.";
  return null;
}

/** True if the alliance of `owner` holds the Grand Palace. */
export function allianceHoldsPalace(s: GameState, owner: string): boolean {
  const p = grandPalace(s);
  return !!p && p.owner !== null && holdingAllianceKey(s, p) === allianceKeyOf(s, owner);
}

// ---------- placement helpers ----------
interface Occ { x: number; y: number; kind: MapPlaceKind; res?: boolean }
function occupants(s: GameState): Occ[] {
  const out: Occ[] = [];
  for (const t of s.towns) out.push({ x: t.x, y: t.y, kind: 'castle' });
  for (const n of s.nodes) if (n.respawnAt === null) out.push({ x: n.x, y: n.y, kind: 'other', res: true });
  for (const m of s.monsters) if (m.alive) out.push({ x: m.x, y: m.y, kind: 'other', res: true });
  for (const l of landmarksOf(s)) out.push({ x: l.x, y: l.y, kind: 'other' });
  for (const g of gatesOf(s)) out.push({ x: g.x, y: g.y, kind: 'other' });
  for (const t of towersOf(s)) out.push({ x: t.x, y: t.y, kind: 'other' });
  return out;
}

const latticeCache: Partial<Record<MapPlaceKind, { x: number; y: number }[][]>> = {};
/** Terrain-open lattice points (step 20) per zone, computed once. */
function zoneLattice(kind: MapPlaceKind, zone: number): { x: number; y: number }[] {
  let per = latticeCache[kind];
  if (!per) { per = []; latticeCache[kind] = per; }
  if (!per[zone]) {
    const edge = MAP_EDGE_MARGIN[kind];
    const pts: { x: number; y: number }[] = [];
    for (let y = edge; y <= MAP_H - edge; y += 40) for (let x = edge; x <= MAP_W - edge; x += 40) {
      if (zoneAt(x, y) !== zone) continue;
      if (footprintOnBlocked(x, y, kind) || tooCloseToGate(x, y, kind)) continue;
      if (kind === 'castle' && footprintNearBlocked(x, y, kind, CASTLE_TERRAIN_MARGIN)) continue;
      pts.push({ x, y });
    }
    per[zone] = pts;
  }
  return per[zone];
}

function spacedFrom(x: number, y: number, kind: MapPlaceKind, others: Occ[], scale: number, res = false): boolean {
  // Castles, landmarks and towers keep the original relaxation behaviour.
  if (!res) {
    if (scale <= 0) return true;
    for (let i = 0; i < others.length; i++) {
      const o = others[i];
      const dx = o.x - x, dy = o.y - y;
      if (dx >= 420 || dx <= -420 || dy >= 420 || dy <= -420) continue;
      const need = minSpacing(kind, o.kind) * scale;
      if (dx * dx + dy * dy < need * need) return false;
    }
    return true;
  }
  // For nodes/monsters, relaxation only ever loosens node/monster <-> node/monster spacing; castle, landmark, gate and tower clearances stay fixed.
  const pairNeed = MAP_SPACING.resourceResource * Math.max(scale, 0);
  const pairSq = pairNeed * pairNeed;
  for (let i = 0; i < others.length; i++) {
    const o = others[i];
    const dx = o.x - x, dy = o.y - y;
    if (dx >= 420 || dx <= -420 || dy >= 420 || dy <= -420) continue;
    if (o.res && kind !== 'castle' && o.kind !== 'castle') {
      if (scale > 0 && dx * dx + dy * dy < pairSq) return false;
      continue;
    }
    const need = minSpacing(kind, o.kind);
    if (dx * dx + dy * dy < need * need) return false;
  }
  return true;
}

/** Nearest open spot to (px, py) inside a zone (relaxes spacing as a last resort). */
export function openSpotNear(s: GameState, px: number, py: number, kind: MapPlaceKind, zone: number | null, res = false): { x: number; y: number } {
  const others = occupants(s);
  const zones = zone === null ? ALL_ZONE_IDS : [zone];
  for (const scale of [1, 0.8, 0.6, 0]) {
    let best: { x: number; y: number } | null = null, bd = Infinity;
    for (const z of zones) for (const p of zoneLattice(kind, z)) {
      const d = Math.hypot(p.x - px, p.y - py);
      if (d >= bd) continue;
      if (!spacedFrom(p.x, p.y, kind, others, scale, res)) continue;
      best = p; bd = d;
    }
    if (best) return { x: best.x, y: best.y };
  }
  return { x: px, y: py };
}

/** Nearest lattice spot in `zone` that is terrain-open, clear of gates and spaced from `others`, or null. */
export function nearestSpacedSpotInZone(px: number, py: number, kind: MapPlaceKind, zone: number, others: { x: number; y: number; kind: MapPlaceKind; res?: boolean }[], res = false): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null, bd = Infinity;
  for (const p of zoneLattice(kind, zone)) {
    const d = Math.hypot(p.x - px, p.y - py);
    if (d >= bd) continue;
    if (!spacedFrom(p.x, p.y, kind, others, 1, res)) continue;
    best = p; bd = d;
  }
  return best;
}

const resourceFullZones = new Set<number>();
/** Home-zone targets after the +50% density increase (starter realm had 14 nodes and 7 monsters including the boss). */
const HOME_NODE_TARGET = 21;
const HOME_MONSTER_TARGET = 10;
function randomOpenInZone(s: GameState, zone: number, kind: MapPlaceKind, rng: () => number, res = false): { x: number; y: number } | null {
  const pts = zoneLattice(kind, zone);
  const others = occupants(s);
  // Once a zone had no fully spaced spot for a node/monster, later resource spawns there cannot fit either.
  if (res && resourceFullZones.has(zone)) return null;
  for (let i = 0; i < 120 && pts.length; i++) {
    const p = pts[Math.floor(rng() * pts.length)];
    if (spacedFrom(p.x, p.y, kind, others, 1, res)) return { x: p.x, y: p.y };
  }
  // Random sampling missed: scan the zone for any fully spaced open spot (keeps spacing guarantees).
  const start = pts.length ? Math.floor(rng() * pts.length) : 0;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[(start + k) % pts.length];
    if (spacedFrom(p.x, p.y, kind, others, 1, res)) return { x: p.x, y: p.y };
  }
  // Nodes and monsters never relax below their minimum spacing: a crowded zone simply gets fewer of them.
  if (res) { resourceFullZones.add(zone); return null; }
  for (const scale of [0.8, 0.6]) for (const p of pts) if (spacedFrom(p.x, p.y, kind, others, scale, res)) return { x: p.x, y: p.y };
  const b = zoneBounds(zone);
  return openSpotNear(s, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, kind, zone, res);
}

// ---------- kingdom creation & migration ----------
export interface CanonicalGateSpec {
  id: string;
  kind: GateKind;
  a: number;
  b: number;
  x: number;
  y: number;
  barrierType: BarrierType;
}

/**
 * All 20 canonical gates of the 13-zone 3-ring kingdom, measured directly onto the 20 painted openings:
 * - 8 outer-to-outer mountain pass gates (comeback paths between neighboring starting zones)
 * - 8 outer-to-middle funnel pass gates (2 outer zones feeding each middle quadrant)
 * - 4 middle-to-Promised-Land diagonal cliff-and-moat passes
 * The 4 N/E/S/W ridges between middle zones remain solid (0 middle-to-middle gates).
 */
export const CANONICAL_GATE_SPECS: readonly CanonicalGateSpec[] = [
  { id: 'gate_o7_0', kind: 'outer' as GateKind, a: 7, b: 0, x: 7259, y: 1022, barrierType: 'mountain' as BarrierType },
  { id: 'gate_o0_1', kind: 'outer' as GateKind, a: 0, b: 1, x: 11211, y: 2291, barrierType: 'mountain' as BarrierType },
  { id: 'gate_o1_2', kind: 'outer' as GateKind, a: 1, b: 2, x: 12897, y: 5371, barrierType: 'mountain' as BarrierType },
  { id: 'gate_o2_3', kind: 'outer' as GateKind, a: 2, b: 3, x: 11281, y: 8550, barrierType: 'mountain' as BarrierType },
  { id: 'gate_o3_4', kind: 'outer' as GateKind, a: 3, b: 4, x: 7259, y: 9874, barrierType: 'mountain' as BarrierType },
  { id: 'gate_o4_5', kind: 'outer' as GateKind, a: 4, b: 5, x: 3272, y: 8578, barrierType: 'mountain' as BarrierType },
  { id: 'gate_o5_6', kind: 'outer' as GateKind, a: 5, b: 6, x: 1623, y: 5313, barrierType: 'mountain' as BarrierType },
  { id: 'gate_o6_7', kind: 'outer' as GateKind, a: 6, b: 7, x: 3360, y: 2251, barrierType: 'mountain' as BarrierType },
  { id: 'gate_m0_8', kind: 'border' as GateKind, a: 0, b: 8, x: 8767, y: 2011, barrierType: 'mountain' as BarrierType },
  { id: 'gate_m1_8', kind: 'border' as GateKind, a: 1, b: 8, x: 11362, y: 3762, barrierType: 'mountain' as BarrierType },
  { id: 'gate_m2_9', kind: 'border' as GateKind, a: 2, b: 9, x: 11509, y: 6894, barrierType: 'mountain' as BarrierType },
  { id: 'gate_m3_9', kind: 'border' as GateKind, a: 3, b: 9, x: 8979, y: 8823, barrierType: 'mountain' as BarrierType },
  { id: 'gate_m4_10', kind: 'border' as GateKind, a: 4, b: 10, x: 5487, y: 8807, barrierType: 'mountain' as BarrierType },
  { id: 'gate_m5_10', kind: 'border' as GateKind, a: 5, b: 10, x: 3002, y: 6880, barrierType: 'mountain' as BarrierType },
  { id: 'gate_m6_11', kind: 'border' as GateKind, a: 6, b: 11, x: 3182, y: 3723, barrierType: 'mountain' as BarrierType },
  { id: 'gate_m7_11', kind: 'border' as GateKind, a: 7, b: 11, x: 5680, y: 2030, barrierType: 'mountain' as BarrierType },
  { id: 'gate_p8', kind: 'promised' as GateKind, a: 8, b: 12, x: 8534, y: 4157, barrierType: 'wall' as BarrierType },
  { id: 'gate_p9', kind: 'promised' as GateKind, a: 9, b: 12, x: 8731, y: 6603, barrierType: 'wall' as BarrierType },
  { id: 'gate_p10', kind: 'promised' as GateKind, a: 10, b: 12, x: 5788, y: 6603, barrierType: 'wall' as BarrierType },
  { id: 'gate_p11', kind: 'promised' as GateKind, a: 11, b: 12, x: 5938, y: 4186, barrierType: 'wall' as BarrierType },
];

// Painted archway centers of the 20 gatehouses blended into the background map.
// Simulation keeps the canonical pass coordinates (march routing and the zero-leak border mask depend on them);
// the overworld draws each gate's hotspot ring, floating banner and click hitbox on the painted archway.
export const PAINTED_GATE_CENTERS: Readonly<Record<string, { x: number; y: number }>> = {
  gate_o7_0: { x: 7237, y: 1011 },
  gate_o0_1: { x: 11250, y: 2262 },
  gate_o1_2: { x: 12897, y: 5371 },
  gate_o2_3: { x: 11277, y: 8497 },
  gate_o3_4: { x: 7201, y: 9816 },
  gate_o4_5: { x: 3285, y: 8564 },
  gate_o5_6: { x: 1637, y: 5233 },
  gate_o6_7: { x: 3353, y: 2163 },
  gate_m0_8: { x: 8640, y: 1908 },
  gate_m1_8: { x: 11230, y: 3550 },
  gate_m2_9: { x: 11321, y: 6990 },
  gate_m3_9: { x: 8704, y: 8641 },
  gate_m4_10: { x: 5798, y: 8816 },
  gate_m5_10: { x: 3274, y: 6884 },
  gate_m6_11: { x: 3344, y: 3632 },
  gate_m7_11: { x: 5848, y: 1953 },
  gate_p8: { x: 8453, y: 4044 },
  gate_p9: { x: 8575, y: 6505 },
  gate_p10: { x: 5956, y: 6504 },
  gate_p11: { x: 5969, y: 4057 },
};

/** Where a gate's painted gatehouse archway sits on the background map (falls back to its simulation position). */
export function paintedGateCenter(g: { id: string; x: number; y: number }): { x: number; y: number } {
  return PAINTED_GATE_CENTERS[g.id] ?? { x: g.x, y: g.y };
}

/**
 * Gate clearance (map px): towns/castles and structures keep at least 340 px, resource nodes and monsters at least 240 px,
 * from every gate's canonical pass position AND its painted gatehouse archway (the two differ by up to ~310 px).
 */
export const GATE_CLEARANCE: Record<MapPlaceKind, number> = { castle: 340, other: 240 };

const GATE_ANCHORS: readonly { x: number; y: number }[] = CANONICAL_GATE_SPECS.flatMap((g) => {
  const p = PAINTED_GATE_CENTERS[g.id];
  return p && (p.x !== g.x || p.y !== g.y) ? [{ x: g.x, y: g.y }, { x: p.x, y: p.y }] : [{ x: g.x, y: g.y }];
});

/** True if an entity of `kind` at (x, y) would stand too close to a Mountain Pass / Promised Land gate or its painted gatehouse. */
export function tooCloseToGate(x: number, y: number, kind: MapPlaceKind, need = GATE_CLEARANCE[kind]): boolean {
  for (const a of GATE_ANCHORS) {
    const dx = a.x - x, dy = a.y - y;
    if (dx * dx + dy * dy < need * need) return true;
  }
  return false;
}

/** Extra breathing room (map px) kept between a castle's footprint and blocked mountain / river / wall cells. */
export const CASTLE_TERRAIN_MARGIN = 32;

/** True if blocked terrain lies within `margin` px outside the entity's footprint. */
export function footprintNearBlocked(x: number, y: number, kind: MapPlaceKind, margin: number): boolean {
  if (footprintOnBlocked(x, y, kind)) return true;
  for (const f of [MAP_FOOTPRINT[kind], MAP_GROUND_FOOTPRINT[kind]]) {
    const x0 = x - f.halfW - margin, x1 = x + f.halfW + margin, y0 = y - f.up - margin, y1 = y + f.down + margin;
    for (let xx = x0; xx <= x1 + 0.1; xx += 8) if (maskBlockedAt(xx, y0) || maskBlockedAt(xx, y1)) return true;
    for (let yy = y0; yy <= y1 + 0.1; yy += 8) if (maskBlockedAt(x0, yy) || maskBlockedAt(x1, yy)) return true;
  }
  return false;
}

export const BORDER_BARRIERS: Record<string, BarrierType> = Object.fromEntries(
  CANONICAL_GATE_SPECS.map((g) => [g.id, g.barrierType])
);

export function barrierTypeOf(g: Gate): BarrierType {
  if (g.barrierType) return g.barrierType;
  if (g.kind === 'promised') return 'wall';
  return BORDER_BARRIERS[g.id] ?? 'mountain';
}

export const BARRIER_GATE_LABEL: Record<BarrierType, string> = {
  mountain: 'Mountain Pass Gate',
  river: 'Great River Bridge Gate',
  forest: 'Ancient Forest Gate',
  wall: 'Promised Land Pass Gate',
};

const CANONICAL_GATES: Record<string, { x: number; y: number }> = Object.fromEntries(
  CANONICAL_GATE_SPECS.map((g) => [g.id, { x: g.x, y: g.y }])
);

export const REMOVED_GATE_IDS = ['gate_p0', 'gate_p2', 'gate_p4', 'gate_p6'];

function gateNameFor(spec: CanonicalGateSpec): string {
  const za = zoneById(spec.a).name, zb = zoneById(spec.b).name;
  if (spec.kind === 'promised') return za + ' Pass of the Promised Land';
  if (spec.kind === 'outer') return za + '–' + zb + ' Rim Pass';
  return za + '–' + zb + ' Pass';
}

function addTroops(dst: Troops, src: Troops | undefined) {
  if (!src) return;
  for (const u of UNIT_IDS) if ((src[u] ?? 0) > 0) dst[u] = (dst[u] ?? 0) + (src[u] ?? 0);
}

/** Turn an in-flight march around from its current position and send it back to its home town. */
function sendMarchHome(s: GameState, m: NonNullable<GameState['marches']>[number], now: number) {
  const home = s.towns.find((t) => t.id === m.fromTownId) ?? s.towns.find((t) => t.owner === m.owner);
  if (!home) return;
  let x = m.tx, y = m.ty;
  if (m.phase !== 'gathering' && m.phase !== 'besieging') {
    const f = Math.max(0, Math.min(1, (now - m.departAt) / Math.max(1, m.arriveAt - m.departAt)));
    if (m.path && m.path.length >= 2) {
      const p = pointAlongPath(m.path, f);
      x = p.x; y = p.y;
    } else {
      x = m.sx + (m.tx - m.sx) * f; y = m.sy + (m.ty - m.sy) * f;
    }
  }
  const legDist = m.path && m.path.length >= 2 ? pathLength(m.path) : Math.hypot(m.tx - m.sx, m.ty - m.sy);
  const speed = legDist > 1 && m.arriveAt > m.departAt ? legDist / (m.arriveAt - m.departAt) : 0.08;
  const retPath = computeMarchPathForState(s, m.owner, x, y, home.x, home.y, undefined, true);
  m.phase = 'returning';
  m.sx = x; m.sy = y; m.tx = home.x; m.ty = home.y;
  m.path = retPath;
  m.departAt = now;
  m.arriveAt = now + Math.max(1000, Math.round(pathLength(retPath) / Math.max(1e-6, speed)));
}

/** Legacy gate cleanup (idempotent). */
export function migrateGateLayout(s: GameState, now: number): void {
  const k = s.kingdom;
  if (!k || !Array.isArray(k.gates)) return;
  const canonicalIds = new Set(CANONICAL_GATE_SPECS.map((g) => g.id));
  const gone = k.gates.filter((g) => !canonicalIds.has(g.id));
  if (!gone.length) return;
  const removed = new Set(gone.map((g) => g.id));
  k.gates = k.gates.filter((g) => canonicalIds.has(g.id));
  const at = Math.max(now, s.lastTick ?? now);
  for (const g of gone) {
    if (g.owner && countT(g.garrison) > 0) {
      const town = s.towns.find((t) => t.owner === g.owner);
      if (town) addTroops(town.troops, g.garrison);
    }
  }
  for (const m of s.marches ?? []) {
    if (removed.has(m.targetId) && m.phase !== 'returning') sendMarchHome(s, m, at);
  }
  const a = s.alliance;
  if (a && Array.isArray(a.rallies)) {
    for (const r of [...a.rallies]) {
      if (!removed.has(r.targetId) || r.phase !== 'prep') continue;
      const p = s.towns.find((t) => t.owner === 'player');
      if (p) addTroops(p.troops, r.troops);
      for (const j of r.joined ?? []) {
        const t = s.towns.find((x) => x.owner === j.owner);
        if (t) addTroops(t.troops, j.troops);
      }
      for (const m of s.marches ?? []) if (m.rallyId === r.id && m.phase !== 'returning') sendMarchHome(s, m, at);
      a.rallies = a.rallies.filter((x) => x.id !== r.id);
    }
  }
  for (const spec of CANONICAL_GATE_SPECS) {
    if (!k.gates.some((g) => g.id === spec.id)) {
      const ng = freshGate(spec.id, gateNameFor(spec), spec.kind, spec.a, spec.b, spec.x, spec.y);
      ng.barrierType = spec.barrierType;
      k.gates.push(ng);
    }
  }
}

/** Snap every gate onto its canonical painted pass and ensure all 20 gates exist. */
export function alignGates(s: GameState): void {
  const k = s.kingdom;
  if (!k) return;
  for (const spec of CANONICAL_GATE_SPECS) {
    if (!k.gates.some((g) => g.id === spec.id)) {
      const ng = freshGate(spec.id, gateNameFor(spec), spec.kind, spec.a, spec.b, spec.x, spec.y);
      ng.barrierType = spec.barrierType;
      k.gates.push(ng);
    }
  }
  for (const g of k.gates) {
    const c = CANONICAL_GATES[g.id];
    if (c && (g.x !== c.x || g.y !== c.y)) {
      g.x = c.x; g.y = c.y;
      for (const m of s.marches ?? []) {
        if (m.targetId === g.id && m.phase !== 'returning') { m.tx = c.x; m.ty = c.y; }
      }
    }
    if (!g.barrierType) g.barrierType = g.kind === 'promised' ? 'wall' : (BORDER_BARRIERS[g.id] ?? 'mountain');
  }
}

function freshGate(id: string, name: string, kind: GateKind, a: number, b: number, x: number, y: number): Gate {
  const g = cloneT(GATE_GARRISON[kind]);
  return { id, name, kind, a, b, x, y, owner: null, garrison: g, neutralMax: cloneT(g), regenAt: null, capturedAt: null };
}

const BOT_NAME_POOL = ['Wolfcrest', 'Ashenmoor', 'Greywatch', 'Ravenholt', 'Stormgard', 'Duskvale', 'Brightwater', 'Coldharbor', 'Mistral', 'Ironwood', 'Falconridge', 'Shadowmere', 'Goldleaf', 'Whitecliff', 'Dragonmoor', 'Thistledown', 'Rimehollow', 'Sableford', 'Copperhill', 'Moonbrook', 'Elderwyn', 'Starfall'];
const PERSONALITIES = ['steward', 'raider', 'castellan', 'claimant'] as const;
/** Bots per outer zone at a fresh start (the player's zone gets one extra to keep the total at 33). */
const OUTER_BOTS_MIN = 15;
/** Fresh-start bots keep this far from the foothold probe points just inside each gate. */
const OUTER_BOTS_MAX = 20;

/**
 * Dense castle packing for a fresh start: tries rotated hexagonal lattices (spacing just over the castle-castle
 * minimum) across the zone and keeps the layout that fits the most castles at full spacing from existing towns,
 * landmarks, gates and terrain. Returns the free packed spots in random order.
 */
/**
 * Fresh-start castle spots for an outer zone: picks the precomputed dense layout (see config/castleLayouts.ts)
 * that leaves the most spots at full spacing from the zone's landmark and any castle already standing there.
 * Returns the free spots in random order.
 */
/** Likely foothold Watchpost spots (about 250 px inside the zone, straight or slightly rotated from each gate). */
function footholdProbes(z: number): { x: number; y: number }[] {
  const probes: { x: number; y: number }[] = [];
  for (const g of CANONICAL_GATE_SPECS) {
    if (g.a !== z && g.b !== z) continue;
    const c = zoneCenter(z);
    let dx = c.x - g.x, dy = c.y - g.y;
    const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    for (const rot of [0, 0.35, -0.35]) {
      const rx = dx * Math.cos(rot) - dy * Math.sin(rot), ry = dx * Math.sin(rot) + dy * Math.cos(rot);
      const px = Math.round(g.x + rx * 250), py = Math.round(g.y + ry * 250);
      if (zoneAt(px, py) === z) probes.push({ x: px, y: py });
    }
  }
  return probes;
}
const FOOTHOLD_BOT_CLEARANCE = 460;
/** Nodes and monsters stay this far from the foothold probe points just inside each gate. */
const FOOTHOLD_GROUND_CLEARANCE = 420;

function packCastlesInZone(s: GameState, zone: number, rng: () => number): { x: number; y: number }[] {
  const probes = footholdProbes(zone);
  const lms = landmarksOf(s).filter((l) => zoneAt(l.x, l.y) === zone);
  const fixed = s.towns.filter((t) => zoneAt(t.x, t.y) === zone).map((t) => ({ x: t.x, y: t.y }));
  let best: { x: number; y: number }[] = [];
  for (const flat of OUTER_CASTLE_LAYOUTS[zone] ?? []) {
    const free: { x: number; y: number }[] = [];
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i], y = flat[i + 1];
      if (lms.some((o) => Math.hypot(o.x - x, o.y - y) < MAP_SPACING.castleOther)) continue;
      if (!fixed.every((q) => Math.hypot(q.x - x, q.y - y) >= MAP_SPACING.castleCastle)) continue;
      free.push({ x, y });
    }
    const clear = (l: { x: number; y: number }[]) => l.filter((p) => probes.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= FOOTHOLD_BOT_CLEARANCE)).length;
    const fc = clear(free), bc = clear(best);
    // Prefer the layout with the most spots clear of the foothold ground, as long as it can still hold 15 bots.
    if (fc >= OUTER_BOTS_MIN || bc >= OUTER_BOTS_MIN ? (fc > bc || (fc === bc && free.length > best.length)) : free.length > best.length) best = free;
  }
  for (let i = best.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [best[i], best[j]] = [best[j], best[i]]; }
  return best;
}

const NAME_PREFIX = ['Ash', 'Black', 'Bright', 'Cold', 'Dun', 'Elder', 'Fair', 'Gold', 'Grey', 'High', 'Iron', 'Moon', 'Oak', 'Raven', 'Red', 'Silver', 'Storm', 'Thorn', 'White', 'Wolf', 'Amber', 'Bram', 'Copper', 'Dawn', 'Elm', 'Frost', 'Glen', 'Hart', 'Lark', 'Mist', 'North', 'Oaken', 'Pine', 'Rose', 'Stone', 'West', 'Willow', 'Wynd', 'Hollow', 'Green'];
const NAME_SUFFIX = ['vale', 'moor', 'watch', 'holt', 'gard', 'vale', 'water', 'harbor', 'crest', 'wood', 'ridge', 'mere', 'leaf', 'cliff', 'down', 'hollow', 'ford', 'hill', 'brook', 'wyn', 'fall', 'stead', 'wick', 'march', 'haven', 'keep', 'bury', 'ton', 'field', 'gate', 'cross', 'dale', 'mont', 'shire', 'thorpe', 'by', 'caster', 'mouth', 'well', 'heath'];
/** Pick an unused medieval town name: curated names first, then prefix+suffix combinations. */
function nextBotName(pool: string[], seq: number, rng: () => number): string {
  if (pool.length) return pool.splice(Math.floor(rng() * pool.length), 1)[0];
  for (let tries = 0; tries < 400; tries++) {
    const n = NAME_PREFIX[Math.floor(rng() * NAME_PREFIX.length)] + NAME_SUFFIX[Math.floor(rng() * NAME_SUFFIX.length)];
    if (!USED_NAMES.has(n)) { USED_NAMES.add(n); return n; }
  }
  for (const p of NAME_PREFIX) for (const q of NAME_SUFFIX) { const n = p + q; if (!USED_NAMES.has(n)) { USED_NAMES.add(n); return n; } }
  return 'Hold of ' + seq;
}
const USED_NAMES = new Set<string>();

function rngOf(s: GameState): () => number {
  return () => {
    let t = (s.rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function freshEvent(now: number): PalaceEventState {
  return { points: {}, lastAccruedAt: now, activeKey: null, resolvedKey: null, winner: null, winnerName: null, lockedUntil: null, preview: null, previewSeq: 0, chest: null };
}

/** Outer regional landmarks: the 6 existing painted landmarks plus 2 additional themed shrines. */
export const OUTER_LANDMARK_KEYS: LandmarkKey[] = ['harvest', 'forge', 'valor', 'wisdom', 'iron', 'fury', 'march', 'plenty'];

/**
 * Build the 9-zone kingdom for a new game or migrate a pre-kingdom save.
 * Existing map content (player castle, bots, nodes, monsters, marches) moves intact into Southreach for legacy saves;
 * new games ({ newGame: true }) move it into a random Corner Starting Zone instead.
 */
export function ensureKingdom(s: GameState, now: number, opts: { newGame?: boolean } = {}): boolean {
  resourceFullZones.clear();
  if (s.kingdom && s.kingdom.version === 1) {
    repairKingdom(s);
    migrateOrganicMap(s, now);
    migrateGateLayout(s, now);
    alignGates(s);
    clearBarrierOccupants(s);
    return false;
  }
  if (!Array.isArray(s.towns) || !Array.isArray(s.nodes) || !Array.isArray(s.monsters)) return false;
  const rng = rngOf(s);
  // New games start at random in one of the 8 Outer Starting Zones; pre-kingdom saves start in Goldreach.
  const homeZone = opts.newGame ? OUTER_ZONE_IDS[Math.min(7, Math.floor(rng() * 8))] : PLAYER_HOME_ZONE;
  const homeC = zoneCenter(homeZone);
  const mv = (o: { x: number; y: number }) => {
    if (o.x <= 2401 && o.y <= 1801) {
      o.x = homeC.x + (o.x - 1200) * 0.9;
      o.y = homeC.y + (o.y - 900) * 0.9;
    }
  };
  for (const t of s.towns) mv(t);
  for (const n of s.nodes) mv(n);
  for (const m of s.monsters) mv(m);

  const pullHome = (o: { x: number; y: number }, kind: MapPlaceKind, res = false) => {
    if (zoneAt(o.x, o.y) === homeZone && !footprintOnBlocked(o.x, o.y, kind)) return;
    const spot = openSpotNear(s, o.x, o.y, kind, homeZone, res);
    o.x = spot.x; o.y = spot.y;
  };
  for (const t of s.towns) pullHome(t, 'castle');
  for (const n of s.nodes) pullHome(n, 'other', true);
  for (const m of s.monsters) pullHome(m, 'other', true);

  s.kingdom = { version: 1, mapVersion: ORGANIC_MAP_VERSION, homeZone, gates: [], towers: [], aiAlliances: [], event: freshEvent(now) };
  const k = s.kingdom;

  for (const spec of CANONICAL_GATE_SPECS) {
    const ng = freshGate(spec.id, gateNameFor(spec), spec.kind, spec.a, spec.b, spec.x, spec.y);
    ng.barrierType = spec.barrierType;
    k.gates.push(ng);
  }
  alignGates(s);

  // Landmarks: one in each of the 8 Outer Starting Zones (worth fighting over when expanding laterally),
  // plus the grandiose Grand Palace in the Promised Land.
  const existing = Array.isArray(s.landmarks) ? s.landmarks : [];
  const outerShuffled = [...OUTER_ZONE_IDS];
  for (let i = outerShuffled.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [outerShuffled[i], outerShuffled[j]] = [outerShuffled[j], outerShuffled[i]]; }
  const lms: Landmark[] = [];
  s.landmarks = lms;
  OUTER_LANDMARK_KEYS.forEach((key, i) => {
    const id = 'lm_' + key;
    const old = existing.find((l) => l.id === id);
    const spot = randomOpenInZone(s, outerShuffled[i], 'other', rng)!;
    const tier = LANDMARK_BY_ID[id]?.tier ?? 'shrine';
    const g = cloneT(NEUTRAL_GARRISON[tier]);
    const lm: Landmark = old
      ? { ...old, key, x: spot.x, y: spot.y }
      : { id, key, x: spot.x, y: spot.y, owner: null, garrison: g, neutralMax: cloneT(g), regenAt: null, capturedAt: null };
    lms.push(lm);
  });
  const oldPalace = existing.find((l) => l.id === GRAND_PALACE_ID);
  const pspot = { x: GRAND_PALACE_CENTER.x, y: GRAND_PALACE_CENTER.y };
  const pg = cloneT(NEUTRAL_GARRISON.citadel);
  const palace: Landmark = oldPalace
    ? { ...oldPalace, key: 'citadel', x: pspot.x, y: pspot.y }
    : { id: GRAND_PALACE_ID, key: 'citadel', x: pspot.x, y: pspot.y, owner: null, garrison: pg, neutralMax: cloneT(pg), regenAt: null, capturedAt: null };
  lms.push(palace);

  // 4 Palace Watch-Towers in the Promised Land around the Grand Palace plaza
  const offs = [[-1320, -900], [1320, -900], [-1320, 900], [1320, 900]];
  const tnames = ['Northwatch Tower', 'Eastwatch Tower', 'Westwatch Tower', 'Southwatch Tower'];
  offs.forEach(([ox, oy], i) => {
    const spot = openSpotNear(s, palace.x + ox, palace.y + oy, 'other', PROMISED_LAND);
    k.towers.push({ id: 'tower_' + (i + 1), name: tnames[i], x: spot.x, y: spot.y, owner: null, garrison: cloneT(TOWER_GARRISON), neutralMax: cloneT(TOWER_GARRISON), regenAt: null, capturedAt: null });
  });

  const names = [...BOT_NAME_POOL];
  USED_NAMES.clear();
  for (const t of s.towns) USED_NAMES.add(t.name);
  for (const n of BOT_NAME_POOL) USED_NAMES.add(n);
  let botSeq = s.bots.reduce((a, b) => Math.max(a, parseInt(b.id.replace(/\D/g, ''), 10) || 0), 0);
  // Home-zone nodes and monsters were laid out before the kingdom existed. Park them while the outer-zone
  // castles are placed so 15-20 castles per zone get first claim on the open ground; they are re-seated afterwards.
  const parkedNodes = s.nodes.filter((n) => OUTER_ZONE_IDS.includes(zoneAt(n.x, n.y)));
  const parkedMonsters = s.monsters.filter((m) => OUTER_ZONE_IDS.includes(zoneAt(m.x, m.y)));
  s.nodes = s.nodes.filter((n) => !parkedNodes.includes(n));
  s.monsters = s.monsters.filter((m) => !parkedMonsters.includes(m));

  // Fresh start for everyone: all 33 bots begin at Castle Lv 1 in the 8 Outer Starting Zones, spread evenly
  // (4 per outer zone, plus one extra in the player's zone). Nobody starts in the Middle Ring or the Promised Land.
  for (const z of ALL_ZONE_IDS) { zoneLattice('castle', z); zoneLattice('other', z); }
  // Settle the starter castles (gate clearance, terrain margin) before packing so the packed layout stays valid.
  clearBarrierOccupants(s);
  clearGateProximity(s);
  const botIds = new Set(s.bots.map((b) => b.id));
  const botsInZone = (z: number) => s.towns.filter((t) => botIds.has(t.owner) && zoneAt(t.x, t.y) === z).length;
  // The starter neighbours ring the player; lift them while packing their zone so the layout can fit 15-20 castles,
  // then re-seat them on packed spots.
  const lifted = s.towns.filter((t) => botIds.has(t.owner));
  s.towns = s.towns.filter((t) => !botIds.has(t.owner));
  for (const z of OUTER_ZONE_IDS) {
    const rolled = OUTER_BOTS_MIN + Math.floor(rng() * (OUTER_BOTS_MAX - OUTER_BOTS_MIN + 1));
    let packed = packCastlesInZone(s, z, rng);
    // Never exceed what fits at full spacing; aim for the rolled 15-20, but at least 15 when the ground allows.
    const capacity = botsInZone(z) + packed.length;
    const target = Math.min(Math.max(rolled, Math.min(OUTER_BOTS_MIN, capacity)), capacity, OUTER_BOTS_MAX);
    // Use only spots clear of the foothold ground when they can hold the target, so the free foothold jump keeps somewhere to land.
    const probes = footholdProbes(z);
    const isClear = (p: { x: number; y: number }) => probes.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= FOOTHOLD_BOT_CLEARANCE);
    const clearSpots = packed.filter(isClear);
    if (clearSpots.length >= target) packed = clearSpots;
    else packed = [...clearSpots, ...packed.filter((p) => !isClear(p))];
    let pi = 0;
    const mine = lifted.filter((t) => zoneAt(t.x, t.y) === z);
    for (const t of mine) {
      const spot = packed[pi++];
      if (spot) { t.x = spot.x; t.y = spot.y; }
      s.towns.push(t);
    }
    while (botsInZone(z) < target && pi < packed.length) {
      const spot = packed[pi++];
      botSeq++;
      const id = 'bot' + botSeq;
      botIds.add(id);
      const b = { castle: 1, farm: 1, lumber: 1, quarry: 1, goldmine: 0, barracks: 0, hospital: 0, academy: 0, herohall: 0, walls: 0, warehouse: 0, watchtower: 0, marketplace: 0, smithy: 0, tavern: 0, embassy: 0, siegeWorkshop: 0, heroMonument: 0 } as Town['buildings'];
      const name = nextBotName(names, botSeq, rng);
      s.towns.push({
        id: 'town_' + id, owner: id, name, x: spot.x, y: spot.y, buildings: b,
        resources: { food: 400, wood: 400, stone: 320, gold: 160 },
        troops: { militia: 40, archer: 10 },
        wounded: {}, buildQueue: [], trainQueue: [], healQueue: [], researchQueue: [], research: {}, siegeId: null,
      });
      // Distinct secret personality, sleep window and first login, so bots diverge naturally from Lv 1.
      const personality = PERSONALITIES[botSeq % 4];
      const sleepStart = (22 + rng() * 3) % 24;
      const sleepLen = 6.5 + rng() * 2.5;
      const mind: BotMind = { id, personality, sleepStart, sleepEnd: (sleepStart + sleepLen) % 24, wakeOnAlert: 0.2 + rng() * 0.5, nextLoginAt: now + Math.round((2 + rng() * 18) * MIN), groggyWakeAt: null, pendingAlerts: [], lastActionAt: now };
      s.bots.push(mind);
    }
  }

  // Re-seat the parked home-zone nodes and monsters around the new castles, then lay out the other zones.
  // The home-zone Named Apex Boss picks its spot before the (now denser) nodes so it always keeps a fully spaced
  // spot, but everything is pushed back in its original order so entity order in saves is unchanged.
  const homeSpots = new Map<object, { x: number; y: number } | null>();
  for (const m of parkedMonsters) if (m.boss) {
    const spot = randomOpenInZone(s, homeZone, 'other', rng, true) ?? randomOpenInZone(s, homeZone, 'other', rng);
    homeSpots.set(m, spot);
    if (spot) { m.x = spot.x; m.y = spot.y; s.monsters.push(m); }
  }
  {
    // Nodes and regular monsters are seated alternately (in proportion to their targets) so that, if the crowded
    // home zone cannot fit all of them at full spacing, both kinds share the shortfall instead of monsters losing out.
    const regular = parkedMonsters.filter((m) => !m.boss);
    let ni = 0, mi = 0;
    while (ni < parkedNodes.length || mi < regular.length) {
      const nodeTurn = mi >= regular.length || (ni < parkedNodes.length && (ni + 1) / parkedNodes.length <= (mi + 1) / regular.length);
      if (nodeTurn) {
        const n = parkedNodes[ni++];
        const spot = randomOpenInZone(s, homeZone, 'other', rng, true);
        homeSpots.set(n, spot);
        if (spot) { n.x = spot.x; n.y = spot.y; s.nodes.push(n); }
      }
      else {
        const m = regular[mi++];
        const spot = randomOpenInZone(s, homeZone, 'other', rng, true);
        homeSpots.set(m, spot);
        if (spot) { m.x = spot.x; m.y = spot.y; s.monsters.push(m); }
      }
    }
  }
  // Restore the original ordering (boss stays where it was in the parked list).
  const placedNodes = new Set<unknown>(parkedNodes.filter((n) => homeSpots.get(n)));
  const placedMons = new Set<unknown>(parkedMonsters.filter((m) => homeSpots.get(m)));
  s.nodes = [...s.nodes.filter((n) => !placedNodes.has(n)), ...parkedNodes.filter((n) => placedNodes.has(n))];
  s.monsters = [...s.monsters.filter((m) => !placedMons.has(m)), ...parkedMonsters.filter((m) => placedMons.has(m))];

  // +50% in the home zone: top the re-seated starter nodes/monsters (14 nodes, 7 monsters incl. the boss) up to 21 / 10.
  // Extra nodes and monsters are added alternately so a crowded home zone shares any shortfall between both kinds.
  if (opts.newGame) {
    const homeNodes = () => s.nodes.filter((n) => zoneAt(n.x, n.y) === homeZone).length;
    const homeMons = () => s.monsters.filter((m) => zoneAt(m.x, m.y) === homeZone).length;
    let ni = 0, mi = 0;
    let nodesDone = homeNodes() >= HOME_NODE_TARGET, monsDone = homeMons() >= HOME_MONSTER_TARGET;
    while (!nodesDone || !monsDone) {
      const nodeTurn = !nodesDone && (monsDone || ni <= mi);
      if (nodeTurn) {
        const spot = randomOpenInZone(s, homeZone, 'other', rng, true);
        if (!spot) { nodesDone = true; continue; }
        const tier = 1 + Math.floor(rng() * 2);
        const amt = NODE_BASE_AMOUNT[tier - 1];
        s.nodes.push({ id: 'n' + (s.nextId++).toString(36), kind: NODE_KINDS[(parkedNodes.length + ni) % 4], tier, x: spot.x, y: spot.y, amount: amt, maxAmount: amt, gathererMarchId: null, respawnAt: null });
        ni++;
        if (homeNodes() >= HOME_NODE_TARGET) nodesDone = true;
      } else {
        const spot = randomOpenInZone(s, homeZone, 'other', rng, true);
        if (!spot) { monsDone = true; continue; }
        // Home zone stays Tier 1: mostly Lv 1, some Lv 2 (same mix as the starter lineup).
        const level = mi % 3 === 2 ? 2 : 1;
        const pool = MONSTERS.filter((m) => !m.boss && level >= m.minLevel && level <= m.maxLevel);
        const def = pool[Math.floor(rng() * pool.length)] ?? MONSTERS[0];
        s.monsters.push({ id: 'm' + (s.nextId++).toString(36), kind: def.kind, name: def.name, art: def.art, level, boss: false, tier: def.tier, kills: 0, x: spot.x, y: spot.y, power: MONSTER_POWER[level] ?? 1000, alive: true, respawnAt: null, roamAt: now + Math.round((15 + rng() * 15) * MIN) });
        mi++;
        if (homeMons() >= HOME_MONSTER_TARGET) monsDone = true;
      }
    }
  }

  // 3-Ring Tiered Progression: Outer (Tier 1) -> Middle (Tier 2) -> Promised Land (Tier 3)
  for (const z of ALL_ZONE_IDS) {
    const ring = zoneById(z).ring;
    const isCenter = ring === 'center';
    const isMiddle = ring === 'middle';
    const nodeCount = z === homeZone ? 0 : isCenter ? 18 : isMiddle ? 15 : 12;
    for (let i = 0; i < nodeCount; i++) {
      const spot = randomOpenInZone(s, z, 'other', rng, true);
      if (!spot) continue;
      const tier = isCenter ? 3 + Math.floor(rng() * 3) : isMiddle ? 2 + Math.floor(rng() * 3) : 1 + Math.floor(rng() * 2);
      const amt = NODE_BASE_AMOUNT[tier - 1];
      s.nodes.push({ id: 'n' + (s.nextId++).toString(36), kind: NODE_KINDS[i % 4], tier, x: spot.x, y: spot.y, amount: amt, maxAmount: amt, gathererMarchId: null, respawnAt: null });
    }
    const monCount = z === homeZone ? 0 : isCenter ? 9 : isMiddle ? 8 : 6;
    for (let i = 0; i < monCount; i++) {
      const spot = randomOpenInZone(s, z, 'other', rng, true);
      if (!spot) continue;
      // Tier 1 (Lv 1-4) in Outer, Tier 2 (Lv 6-9) in Middle, Tier 3 (Lv 11-14) in Promised Land
      const level = isCenter ? 11 + Math.floor(rng() * 4) : isMiddle ? 6 + Math.floor(rng() * 4) : 1 + Math.floor(rng() * 4);
      const pool = MONSTERS.filter((m) => !m.boss && level >= m.minLevel && level <= m.maxLevel);
      const def = pool[Math.floor(rng() * pool.length)] ?? MONSTERS[0];
      s.monsters.push({ id: 'm' + (s.nextId++).toString(36), kind: def.kind, name: def.name, art: def.art, level, boss: false, tier: def.tier, kills: 0, x: spot.x, y: spot.y, power: MONSTER_POWER[level] ?? 1000, alive: true, respawnAt: null, roamAt: now + Math.round((15 + rng() * 15) * MIN) });
    }
  }

  // Fresh games start with no rival alliances: every bot begins solo, and AI lords found and grow alliances
  // organically once they reach Castle Lv 5 and build an Embassy (see aiAlliances.ts). Older saves keep theirs.
  k.aiAlliances = [];

  for (const m of s.marches ?? []) {
    if (m.targetType !== 'landmark' || m.phase === 'returning') continue;
    const l = s.landmarks.find((x) => x.id === m.targetId);
    if (l) { m.tx = l.x; m.ty = l.y; }
  }
  clearBarrierOccupants(s);
  clearGateProximity(s);
  clearFootholdGround(s);
  return true;
}

/**
 * Dense outer zones leave only small gaps between castles, and a resource node or monster sitting in such a gap can
 * block every castle spot inside a gate-capture foothold. Move nodes and monsters off the ground just inside each gate
 * so the free foothold relocation always has somewhere to land.
 */
function clearFootholdGround(s: GameState): void {
  const probesByZone = new Map<number, { x: number; y: number }[]>();
  for (const z of ALL_ZONE_IDS) probesByZone.set(z, footholdProbes(z));
  const near = (z: number, o: { x: number; y: number }) => (probesByZone.get(z) ?? []).some((q) => Math.hypot(q.x - o.x, q.y - o.y) < FOOTHOLD_GROUND_CLEARANCE);
  const occ = occupants(s);
  // Spatial hash of occupants so each candidate only checks nearby entities.
  const CELL = 320;
  const grid = new Map<number, Occ[]>();
  const key = (cx: number, cy: number) => cx * 100000 + cy;
  const add = (q: Occ) => { const k = key(Math.floor(q.x / CELL), Math.floor(q.y / CELL)); const l = grid.get(k); if (l) l.push(q); else grid.set(k, [q]); };
  for (const q of occ) add(q);
  const clear = (x: number, y: number, skip: Occ | undefined) => {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    // Every clearance here is at most 300 px, so the 3x3 neighbouring 320 px cells contain all relevant entities.
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
      const l = grid.get(key(i, j));
      if (!l) continue;
      for (let n = 0; n < l.length; n++) {
        const q = l[n];
        if (q === skip) continue;
        const dx = q.x - x, dy = q.y - y;
        const need = q.kind === 'castle' ? MAP_SPACING.castleOther : q.res ? MAP_SPACING.resourceResource : MAP_SPACING.otherOther;
        if (dx * dx + dy * dy < need * need) return false;
      }
    }
    return true;
  };
  const allowed = new Map<number, { x: number; y: number }[]>();
  const move = (o: { x: number; y: number }) => {
    const z = zoneAt(o.x, o.y);
    if (!near(z, o)) return;
    let pts = allowed.get(z);
    if (!pts) { pts = zoneLattice('other', z).filter((p) => !near(z, p)); allowed.set(z, pts); }
    const entry = occ.find((q) => q.x === o.x && q.y === o.y);
    let best: { x: number; y: number } | null = null, bd = Infinity;
    for (const p of pts) {
      const d = Math.hypot(p.x - o.x, p.y - o.y);
      if (d >= bd || !clear(p.x, p.y, entry)) continue;
      best = p; bd = d;
    }
    if (best) {
      o.x = best.x; o.y = best.y;
      if (entry) {
        const k = key(Math.floor(entry.x / CELL), Math.floor(entry.y / CELL));
        const l = grid.get(k); if (l) l.splice(l.indexOf(entry), 1);
        entry.x = best.x; entry.y = best.y; add(entry);
      }
    }
  };
  for (const n of s.nodes) move(n);
  for (const m of s.monsters) if (m.alive) move(m);
}

/** Move towns, nodes, monsters, landmarks and watch-towers out of blocked terrain. */
function clearBarrierOccupants(s: GameState) {
  const move = (o: { x: number; y: number }, kind: MapPlaceKind, res = false) => {
    if (!footprintOnBlocked(o.x, o.y, kind)) return;
    const spot = openSpotNear(s, o.x, o.y, kind, zoneAt(o.x, o.y), res);
    o.x = spot.x; o.y = spot.y;
  };
  for (const t of s.towns ?? []) move(t, 'castle');
  for (const n of s.nodes ?? []) if (n.respawnAt === null) move(n, 'other', true);
  for (const m of s.monsters ?? []) if (m.alive) move(m, 'other', true);
  for (const l of s.landmarks ?? []) {
    if (l.id === GRAND_PALACE_ID) { l.x = GRAND_PALACE_CENTER.x; l.y = GRAND_PALACE_CENTER.y; continue; }
    move(l, 'other');
  }
  for (const t of s.kingdom?.towers ?? []) move(t, 'other');
}

/**
 * Move any castle, live node, living monster, landmark or Palace Watch-Tower that stands too close to a gate
 * (canonical pass or painted gatehouse), or any castle crowded against blocked terrain, to the nearest open spot in its zone.
 * Returns how many entities moved. Valid entities never move.
 */
export function clearGateProximity(s: GameState): number {
  let moved = 0;
  const fix = (o: { x: number; y: number }, kind: MapPlaceKind, gateNeed?: number, res = false) => {
    const bad = tooCloseToGate(o.x, o.y, kind, gateNeed) || (kind === 'castle' && footprintNearBlocked(o.x, o.y, kind, CASTLE_TERRAIN_MARGIN));
    if (!bad) return;
    const z = zoneAt(o.x, o.y);
    const spot = openSpotNear(s, o.x, o.y, kind, z, res);
    if (spot.x === o.x && spot.y === o.y) return;
    o.x = spot.x; o.y = spot.y; moved++;
  };
  for (const t of s.towns ?? []) fix(t, 'castle');
  for (const n of s.nodes ?? []) if (n.respawnAt === null) fix(n, 'other', undefined, true);
  for (const m of s.monsters ?? []) if (m.alive) fix(m, 'other', undefined, true);
  const fixStructure = (o: { x: number; y: number }) => {
    if (!tooCloseToGate(o.x, o.y, 'other', GATE_CLEARANCE.castle)) return;
    const zone = zoneAt(o.x, o.y);
    const others = occupants(s);
    let best: { x: number; y: number } | null = null, bd = Infinity;
    for (const scale of [1, 0.8, 0.6]) {
      for (const p of zoneLattice('other', zone)) {
        if (tooCloseToGate(p.x, p.y, 'other', GATE_CLEARANCE.castle)) continue;
        const d = Math.hypot(p.x - o.x, p.y - o.y);
        if (d >= bd || !spacedFrom(p.x, p.y, 'other', others.filter((q) => q.x !== o.x || q.y !== o.y), scale)) continue;
        best = p; bd = d;
      }
      if (best) break;
    }
    if (best) { o.x = best.x; o.y = best.y; moved++; }
  };
  for (const l of s.landmarks ?? []) if (l.id !== GRAND_PALACE_ID) fixStructure(l);
  for (const t of s.kingdom?.towers ?? []) fixStructure(t);
  return moved;
}

function repairKingdom(s: GameState) {
  const k = s.kingdom!;
  if (!Array.isArray(k.gates)) k.gates = [];
  if (!Array.isArray(k.towers)) k.towers = [];
  if (!Array.isArray(k.aiAlliances)) k.aiAlliances = [];
  if (!k.event) k.event = freshEvent(s.lastTick);
  if (!k.event.points) k.event.points = {};
  if (!Array.isArray(s.landmarks)) s.landmarks = [];
  const rng = rngOf(s);
  OUTER_LANDMARK_KEYS.forEach((key, i) => {
    const id = 'lm_' + key;
    if (s.landmarks!.some((l) => l.id === id)) return;
    const spot = randomOpenInZone(s, OUTER_ZONE_IDS[i], 'other', rng)!;
    const tier = LANDMARK_BY_ID[id]?.tier ?? 'shrine';
    const g = cloneT(NEUTRAL_GARRISON[tier]);
    s.landmarks!.push({ id, key, x: spot.x, y: spot.y, owner: null, garrison: g, neutralMax: cloneT(g), regenAt: null, capturedAt: null });
  });
  if (!s.landmarks.some((l) => l.id === GRAND_PALACE_ID)) {
    const spot = { x: GRAND_PALACE_CENTER.x, y: GRAND_PALACE_CENTER.y };
    const g = cloneT(NEUTRAL_GARRISON.citadel);
    s.landmarks.push({ id: GRAND_PALACE_ID, key: 'citadel', x: spot.x, y: spot.y, owner: null, garrison: g, neutralMax: cloneT(g), regenAt: null, capturedAt: null });
  }
}

export const ORGANIC_MAP_VERSION = 4;

/**
 * One-time migration of pre-v4 saves (7,200x5,400 9-zone map) onto the 14,400x10,800 13-zone 3-ring map.
 * Rescales positions by 2x, maps each entity into its matching ring (corner starts -> outer zones,
 * cardinal middle zones -> middle quadrants, Promised Land -> Promised Land), snaps anything on blocked
 * terrain to the nearest open clearing in its zone, returns stationed troops from legacy gates safely,
 * and rebuilds the 20 canonical gates. Idempotent.
 */
export function migrateOrganicMap(s: GameState, now = s.lastTick ?? Date.now()): void {
  const k = s.kingdom;
  if (!k || k.mapVersion === ORGANIC_MAP_VERSION) return;
  const fromLegacyScale = (k.mapVersion ?? 0) < 4;

  const mapEntity = (o: { x: number; y: number }, kind: MapPlaceKind) => {
    const oldZ = legacyZoneAt(o.x, o.y);
    const targetZone = LEGACY_TO_3RING_ZONE[oldZ] ?? oldZ;
    const sx = fromLegacyScale ? o.x * 2 : o.x;
    const sy = fromLegacyScale ? o.y * 2 : o.y;
    if (!footprintOnBlocked(sx, sy, kind) && zoneAt(sx, sy) === targetZone) {
      o.x = Math.round(sx); o.y = Math.round(sy);
      return;
    }
    const spot = openSpotNear(s, sx, sy, kind, targetZone);
    o.x = spot.x; o.y = spot.y;
  };

  if (typeof k.homeZone === 'number' && k.homeZone in LEGACY_TO_3RING_ZONE) {
    k.homeZone = LEGACY_TO_3RING_ZONE[k.homeZone];
  }

  for (const t of s.towns ?? []) mapEntity(t, 'castle');
  for (const n of s.nodes ?? []) mapEntity(n, 'other');
  for (const m of s.monsters ?? []) mapEntity(m, 'other');
  for (const l of s.landmarks ?? []) {
    if (l.id === GRAND_PALACE_ID) { l.x = GRAND_PALACE_CENTER.x; l.y = GRAND_PALACE_CENTER.y; continue; }
    mapEntity(l, 'other');
  }
  const towerOffs = [[-1320, -900], [1320, -900], [-1320, 900], [1320, 900]];
  (k.towers ?? []).forEach((t, i) => {
    const [ox, oy] = towerOffs[i % towerOffs.length];
    const spot = openSpotNear(s, GRAND_PALACE_CENTER.x + ox, GRAND_PALACE_CENTER.y + oy, 'other', PROMISED_LAND);
    t.x = spot.x; t.y = spot.y;
  });

  // Migrate legacy gates -> 20 canonical gates (returning any stationed troops safely)
  migrateGateLayout(s, now);
  alignGates(s);

  // Rescale & re-route in-flight marches cleanly
  for (const m of s.marches ?? []) {
    const a = { x: m.sx, y: m.sy };
    const b = { x: m.tx, y: m.ty };
    const home = s.towns.find((t) => t.id === m.fromTownId);
    if (home && m.phase !== 'returning') { a.x = home.x; a.y = home.y; } else mapEntity(a, 'other');
    const targetTown = s.towns.find((t) => t.id === m.targetId);
    const targetGate = k.gates.find((g) => g.id === m.targetId);
    const targetLm = (s.landmarks ?? []).find((l) => l.id === m.targetId);
    if (m.phase === 'returning' && home) { b.x = home.x; b.y = home.y; }
    else if (targetTown) { b.x = targetTown.x; b.y = targetTown.y; }
    else if (targetGate) { b.x = targetGate.x; b.y = targetGate.y; }
    else if (targetLm) { b.x = targetLm.x; b.y = targetLm.y; }
    else mapEntity(b, 'other');
    m.sx = a.x; m.sy = a.y; m.tx = b.x; m.ty = b.y;
    m.path = computeMarchPathForState(s, m.owner, m.sx, m.sy, m.tx, m.ty, m.targetId, m.phase === 'returning');
  }

  k.mapVersion = ORGANIC_MAP_VERSION;
}

export function migrateKingdom(s: GameState, now: number): boolean { return ensureKingdom(s, now); }

// ---------- gate / tower strongholds ----------
export interface StrongholdLike {
  id: string; name: string; x: number; y: number; owner: string | null; allianceHolder?: string | null; garrison: Troops; neutralMax: Troops; regenAt: number | null; capturedAt: number | null; scouted?: boolean;
}

export function strongholdById(s: GameState, id: string): { sh: StrongholdLike; kind: 'gate' | 'tower' | 'dock' } | null {
  const g = gateById(s, id); if (g) return { sh: g, kind: 'gate' };
  const t = towerById(s, id); if (t) return { sh: t, kind: 'tower' };
  const dk = s.trade?.docks?.find((d) => d.id === id); if (dk) return { sh: dk, kind: 'dock' };
  return null;
}

const DOCK_WATCH_LOCAL: Troops = { militia: 30, archer: 15 };

export function strongholdDefenders(s: GameState, sh: StrongholdLike, kind: 'gate' | 'tower' | 'dock'): { troops: Troops; watch: boolean } {
  if (countT(sh.garrison) > 0) return { troops: sh.garrison, watch: false };
  if (sh.owner === null) return { troops: sh.garrison, watch: false };
  if (kind === 'dock') return { troops: cloneT(DOCK_WATCH_LOCAL), watch: true };
  const g = gateById(s, sh.id);
  return { troops: cloneT(kind === 'tower' ? TOWER_WATCH : GATE_WATCH[g?.kind ?? 'border']), watch: true };
}

export function strongholdDefensePower(s: GameState, sh: StrongholdLike, kind: 'gate' | 'tower' | 'dock'): number {
  const d = strongholdDefenders(s, sh, kind);
  return Math.max(1, defPower(d.troops) * (sh.owner === null ? 1.05 : 1));
}

/** Neutral gate / tower garrisons slowly recover. */
export function processStrongholdRegen(s: GameState, now: number) {
  for (const sh of [...gatesOf(s), ...towersOf(s), ...(s.trade?.docks ?? [])]) {
    if (sh.owner !== null || sh.regenAt === null || sh.regenAt > now) continue;
    let missing = 0;
    for (const u of UNIT_IDS) {
      const max = sh.neutralMax[u] ?? 0, have = sh.garrison[u] ?? 0;
      if (have < max) sh.garrison[u] = Math.min(max, have + Math.max(1, Math.ceil(max * 0.12)));
      missing += Math.max(0, max - (sh.garrison[u] ?? 0));
    }
    let next = sh.regenAt + 10 * MIN;
    while (next <= now) next += 10 * MIN;
    sh.regenAt = missing > 0 ? next : null;
  }
}

export function recallStrongholdGarrison(s: GameState, owner: string, id: string): Troops | null {
  const f = strongholdById(s, id);
  if (!f || f.sh.owner !== owner || countT(f.sh.garrison) === 0) return null;
  const t = { ...f.sh.garrison };
  f.sh.garrison = {};
  return t;
}

export function scoutStronghold(s: GameState, id: string): string | null {
  const f = strongholdById(s, id);
  if (!f) return 'Not found.';
  const block = crossZoneBlock(s, 'player', f.sh.x, f.sh.y, id);
  if (block) return block.message;
  f.sh.scouted = true;
  return null;
}

// ---------- density top-up for existing worlds (solo saves and the live multiplayer world) ----------
interface TopUpOcc { x: number; y: number; kind: 'castle' | 'resource' | 'fixture' }

/** Per-zone node / monster targets for the current density (monsters include the home-zone Apex Boss). */
function zoneResourceTargets(s: GameState, z: number): { nodes: number; monsters: number } {
  const home = s.kingdom?.homeZone;
  if (z === home) return { nodes: HOME_NODE_TARGET, monsters: HOME_MONSTER_TARGET };
  const ring = zoneById(z).ring;
  if (ring === 'center') return { nodes: 18, monsters: 9 };
  if (ring === 'middle') return { nodes: 15, monsters: 8 };
  return { nodes: 12, monsters: 6 };
}

/**
 * Add gathering nodes and monsters to each zone until it reaches the current per-zone targets.
 * Existing entities are never moved or removed: players' castles, marches, nodes being gathered and depleted /
 * slain entities waiting to respawn all stay as they are (waiting entities count toward their zone's total).
 * New spawns keep full clearance from castles (300), landmarks, gates, towers and alliance structures (185),
 * and the node/monster spacing (152). A zone that cannot fit its target simply stays a little under it.
 * Idempotent: running it again on a topped-up world adds nothing.
 */
export function topUpMapResources(s: GameState, now = Date.now()): { addedNodes: number; addedMonsters: number } {
  if (!s.kingdom || !Array.isArray(s.nodes) || !Array.isArray(s.monsters)) return { addedNodes: 0, addedMonsters: 0 };
  const occ: TopUpOcc[] = [];
  for (const t of s.towns) occ.push({ x: t.x, y: t.y, kind: 'castle' });
  for (const n of s.nodes) if (n.respawnAt === null) occ.push({ x: n.x, y: n.y, kind: 'resource' });
  for (const m of s.monsters) if (m.alive) occ.push({ x: m.x, y: m.y, kind: 'resource' });
  for (const l of landmarksOf(s)) occ.push({ x: l.x, y: l.y, kind: 'fixture' });
  for (const g of gatesOf(s)) occ.push({ x: g.x, y: g.y, kind: 'fixture' });
  for (const t of towersOf(s)) occ.push({ x: t.x, y: t.y, kind: 'fixture' });
  for (const d of s.trade?.docks ?? []) occ.push({ x: d.x, y: d.y, kind: 'fixture' });
  for (const a of s.territory?.alliances ?? []) for (const st of a.structures ?? []) occ.push({ x: st.x, y: st.y, kind: 'fixture' });
  const clear = (x: number, y: number, zone: number): boolean => {
    if (zoneAt(x, y) !== zone) return false;
    if (footprintOnBlocked(x, y, 'other') || tooCloseToGate(x, y, 'other')) return false;
    for (const o of occ) {
      const need = o.kind === 'castle' ? MAP_SPACING.castleOther : o.kind === 'resource' ? MAP_SPACING.resourceResource : MAP_SPACING.otherOther;
      if (Math.hypot(o.x - x, o.y - y) < need) return false;
    }
    return true;
  };
  // Deterministic candidate order per world, spread over the zone.
  let seed = (s.seed >>> 0) || 1;
  const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const findSpot = (zone: number): { x: number; y: number } | null => {
    const pts = zoneLattice('other', zone);
    if (!pts.length) return null;
    const start = Math.floor(rnd() * pts.length);
    for (let k = 0; k < pts.length; k++) {
      const p = pts[(start + k * 7) % pts.length];
      if (clear(p.x, p.y, zone)) return { x: p.x, y: p.y };
    }
    for (let k = 0; k < pts.length; k++) {
      const p = pts[(start + k) % pts.length];
      if (clear(p.x, p.y, zone)) return { x: p.x, y: p.y };
    }
    return null;
  };
  let addedNodes = 0, addedMonsters = 0;
  for (const z of ALL_ZONE_IDS) {
    const target = zoneResourceTargets(s, z);
    const ring = zoneById(z).ring;
    const isCenter = ring === 'center', isMiddle = ring === 'middle';
    let nodesHere = s.nodes.filter((n) => zoneAt(n.x, n.y) === z).length;
    for (let guard = 0; nodesHere < target.nodes && guard < target.nodes; guard++) {
      const spot = findSpot(z);
      if (!spot) break;
      const tier = isCenter ? 3 + Math.floor(rnd() * 3) : isMiddle ? 2 + Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * 2);
      const amt = NODE_BASE_AMOUNT[tier - 1];
      s.nodes.push({ id: 'n' + (s.nextId++).toString(36), kind: NODE_KINDS[nodesHere % 4], tier, x: spot.x, y: spot.y, amount: amt, maxAmount: amt, gathererMarchId: null, respawnAt: null });
      occ.push({ x: spot.x, y: spot.y, kind: 'resource' });
      nodesHere++; addedNodes++;
    }
    let monsHere = s.monsters.filter((m) => zoneAt(m.x, m.y) === z).length;
    for (let guard = 0; monsHere < target.monsters && guard < target.monsters; guard++) {
      const spot = findSpot(z);
      if (!spot) break;
      const level = isCenter ? 11 + Math.floor(rnd() * 4) : isMiddle ? 6 + Math.floor(rnd() * 4) : 1 + Math.floor(rnd() * 4);
      const pool = MONSTERS.filter((m) => !m.boss && level >= m.minLevel && level <= m.maxLevel);
      const def = pool[Math.floor(rnd() * pool.length)] ?? MONSTERS[0];
      s.monsters.push({ id: 'm' + (s.nextId++).toString(36), kind: def.kind, name: def.name, art: def.art, level, boss: false, tier: def.tier, kills: 0, x: spot.x, y: spot.y, power: MONSTER_POWER[level] ?? 1000, alive: true, respawnAt: null, roamAt: now + Math.round((15 + rnd() * 15) * MIN) });
      occ.push({ x: spot.x, y: spot.y, kind: 'resource' });
      monsHere++; addedMonsters++;
    }
  }
  return { addedNodes, addedMonsters };
}
