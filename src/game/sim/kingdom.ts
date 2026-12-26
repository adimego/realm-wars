// 9-zone kingdom: zones, alliance-controlled mountain-pass gates, the Grand Palace,
// Palace Watch-Towers and the weekly Sunday 3-phase Grand Palace Siege Day.
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import { MAP_W, MAP_H, ZONE_W, ZONE_H, footprintOnBlocked, type BarrierType, minSpacing, MAP_EDGE_MARGIN, GRAND_PALACE_CENTER, NODE_KINDS, NODE_BASE_AMOUNT, MONSTERS, MONSTER_POWER, type MapPlaceKind } from '../config/world';
import { maskZoneAt } from '../config/zoneMask';
import { UNIT_IDS, UNITS } from '../config/units';
import { UNLOCK_CASTLE } from '../config/progression';
import type { GameState, Troops, Landmark, LandmarkKey, Report, BotMind, Town } from './types';
import { landmarksOf, LANDMARK_BY_ID, NEUTRAL_GARRISON } from './landmarks';

const MIN = 60_000;
const HOUR = 60 * MIN;

// ---------- zones ----------
export type ZoneRing = 'corner' | 'middle' | 'center';
export interface ZoneDef { id: number; key: string; name: string; compass: string; gx: number; gy: number; center: boolean; ring: ZoneRing }

/** Ring order around the Promised Land, starting north-west. */
export const ZONES: ZoneDef[] = [
  { id: 0, key: 'frostmarch', name: 'Frostmarch', compass: 'NW', gx: 0, gy: 0, center: false, ring: 'corner' },
  { id: 1, key: 'northvale', name: 'Northvale', compass: 'N', gx: 1, gy: 0, center: false, ring: 'middle' },
  { id: 2, key: 'suncrest', name: 'Suncrest', compass: 'NE', gx: 2, gy: 0, center: false, ring: 'corner' },
  { id: 3, key: 'eastwatch', name: 'Eastwatch', compass: 'E', gx: 2, gy: 1, center: false, ring: 'middle' },
  { id: 4, key: 'emberfall', name: 'Emberfall', compass: 'SE', gx: 2, gy: 2, center: false, ring: 'corner' },
  { id: 5, key: 'southreach', name: 'Southreach', compass: 'S', gx: 1, gy: 2, center: false, ring: 'middle' },
  { id: 6, key: 'dawnwood', name: 'Dawnwood', compass: 'SW', gx: 0, gy: 2, center: false, ring: 'corner' },
  { id: 7, key: 'westmere', name: 'Westmere', compass: 'W', gx: 0, gy: 1, center: false, ring: 'middle' },
  { id: 8, key: 'promised', name: 'The Promised Land', compass: 'Center', gx: 1, gy: 1, center: true, ring: 'center' },
];
export const PROMISED_LAND = 8;
/** Legacy home zone: pre-9-zone saves migrate into Southreach (a Middle Zone). */
export const PLAYER_HOME_ZONE = 5;
/** Ring 1: the 4 Corner Starting Zones. New games start in one of these, picked from the seeded RNG. */
export const CORNER_START_ZONES = [0, 2, 6, 4];
/** Ring 2: the 4 Cardinal Middle Zones, each guarding one centered Promised Land gate. */
export const MIDDLE_ZONES = [1, 3, 5, 7];
export const ZONE_RING_LABEL: Record<ZoneRing, string> = { corner: 'Corner Start', middle: 'Middle Zone', center: 'Promised Land' };
export const OUTER_ZONE_IDS = [0, 1, 2, 3, 4, 5, 6, 7];

export function zoneById(id: number): ZoneDef { return ZONES[id] ?? ZONES[8]; }

/** Zone of the old 3x3 grid layout (used only to remember an entity's zone during the organic-map migration). */
export function legacyZoneAt(x: number, y: number): number {
  const gx = Math.max(0, Math.min(2, Math.floor(x / ZONE_W)));
  const gy = Math.max(0, Math.min(2, Math.floor(y / ZONE_H)));
  return ZONES.find((z) => z.gx === gx && z.gy === gy)!.id;
}

/** Organic province under (x, y), read from the painted continent's zone mask. */
export function zoneAt(x: number, y: number): number {
  return maskZoneAt(x, y);
}

export function zoneBounds(id: number): { x0: number; y0: number; x1: number; y1: number } {
  const z = zoneById(id);
  return { x0: z.gx * ZONE_W, y0: z.gy * ZONE_H, x1: (z.gx + 1) * ZONE_W, y1: (z.gy + 1) * ZONE_H };
}

export function zoneCenter(id: number): { x: number; y: number } {
  const b = zoneBounds(id);
  return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
}

export function zoneLabel(id: number): string {
  const z = zoneById(id);
  return z.center ? z.name : z.name + ' (' + z.compass + ')';
}

// ---------- gates ----------
export type GateKind = 'border' | 'promised';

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
  garrison: Troops;
  neutralMax: Troops;
  regenAt: number | null;
  capturedAt: number | null;
  scouted?: boolean;
}

export interface AiAlliance { id: string; name: string; tag: string; members: string[] }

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
  event: PalaceEventState;
}

export const GRAND_PALACE_ID = 'lm_citadel';
export const PALACE_BUFF_TEXT = '+20% All Combat Stats, +20% Resource Production, +15% Construction / Research / Training Speed, +15% March Speed, plus the weekly Monarch Chest';
export const TOWER_BUFF_EACH = 0.06;
export const CROWN_POINTS_PER_MIN = 10;

export const GATE_GARRISON: Record<GateKind, Troops> = {
  border: { militia: 60, archer: 30 },
  promised: { militia: 140, spearman: 70, archer: 60, cavalry: 25 },
};
export const TOWER_GARRISON: Troops = { militia: 90, spearman: 40, archer: 40 };
const GATE_WATCH: Record<GateKind, Troops> = {
  border: { militia: 20, archer: 10 },
  promised: { militia: 45, spearman: 20, archer: 20 },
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
  return ai ? ai.id : owner;
}

export function allianceNameOf(s: GameState, key: string | null): string {
  if (!key) return 'Neutral';
  if (key === 'player') {
    const a = s.alliance;
    return a?.founded ? '[' + a.tag + '] ' + a.name : 'Your Realm';
  }
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai) return '[' + ai.tag + '] ' + ai.name;
  return s.towns.find((t) => t.owner === key)?.name ?? 'A rival lord';
}

/** Holder label for a gate / tower / landmark from the player's point of view. */
export function holderLabelOf(s: GameState, owner: string | null): string {
  if (owner === null) return 'Neutral';
  const key = allianceKeyOf(s, owner);
  if (owner === 'player') return 'You';
  if (key === 'player') return 'Ally · ' + (s.towns.find((t) => t.owner === owner)?.name ?? 'Ally');
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  const lord = s.towns.find((t) => t.owner === owner)?.name ?? 'Rival';
  return ai ? '[' + ai.tag + '] ' + lord : lord;
}

export function heldBySameAlliance(s: GameState, holder: string | null, owner: string): boolean {
  return holder !== null && allianceKeyOf(s, holder) === allianceKeyOf(s, owner);
}

// ---------- cross-zone movement ----------
export interface GateBlock { message: string; gateId: string; gateName: string }

const touches = (g: Gate, z: number) => g.a === z || g.b === z;
const otherSide = (g: Gate, z: number) => (g.a === z ? g.b : g.a);

/** Zones reachable from `from` through gates controlled by the owner's alliance. */
export function reachableZones(s: GameState, owner: string, from: number): Set<number> {
  const seen = new Set<number>([from]);
  const queue = [from];
  while (queue.length) {
    const z = queue.shift()!;
    for (const g of gatesOf(s)) {
      if (!touches(g, z) || !heldBySameAlliance(s, g.owner, owner)) continue;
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
    return chain.find((g) => !heldBySameAlliance(s, g.owner, owner)) ?? chain[0] ?? null;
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
    return { gateId: need.id, gateName: need.name, message: 'Your alliance must capture ' + need.name + ' before your troops can reach ' + gate.name + '.' };
  }
  const to = zoneAt(tx, ty);
  if (reach.has(to)) return null;
  const need = neededGate(s, owner, reach, [to]);
  if (!need) return null;
  return { gateId: need.id, gateName: need.name, message: zoneLabel(to) + ' is closed to your troops: your alliance must capture ' + need.name + ' first.' };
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
  return p ? allianceKeyOf(s, p.owner) : null;
}

function kreport(s: GameState, title: string, lines: string[], at: number) {
  const r: Report = { id: 'r' + (s.nextId++).toString(36), at, kind: 'info', title, lines: lines.filter(Boolean) };
  s.reports.push(r);
  if (s.reports.length > 200) s.reports.splice(0, s.reports.length - 200);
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
    if (palace.owner !== rep && !(palace.owner && allianceKeyOf(s, palace.owner) === best)) {
      palace.owner = rep; palace.capturedAt = now; palace.scouted = false;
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
  return towersOf(s).filter((t) => t.owner !== null && allianceKeyOf(s, t.owner) === key).length;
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
  return !!p && p.owner !== null && allianceKeyOf(s, p.owner) === allianceKeyOf(s, owner);
}

// ---------- placement helpers ----------
interface Occ { x: number; y: number; kind: MapPlaceKind }
function occupants(s: GameState): Occ[] {
  const out: Occ[] = [];
  for (const t of s.towns) out.push({ x: t.x, y: t.y, kind: 'castle' });
  for (const n of s.nodes) if (n.respawnAt === null) out.push({ x: n.x, y: n.y, kind: 'other' });
  for (const m of s.monsters) if (m.alive) out.push({ x: m.x, y: m.y, kind: 'other' });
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
    for (let y = edge; y <= MAP_H - edge; y += 20) for (let x = edge; x <= MAP_W - edge; x += 20) {
      if (zoneAt(x, y) !== zone) continue;
      if (!footprintOnBlocked(x, y, kind)) pts.push({ x, y });
    }
    per[zone] = pts;
  }
  return per[zone];
}

function spacedFrom(x: number, y: number, kind: MapPlaceKind, others: Occ[], scale: number): boolean {
  if (scale <= 0) return true;
  for (const o of others) if (Math.hypot(o.x - x, o.y - y) < minSpacing(kind, o.kind) * scale) return false;
  return true;
}

/** Nearest open spot to (px, py) inside a zone (relaxes spacing as a last resort). */
export function openSpotNear(s: GameState, px: number, py: number, kind: MapPlaceKind, zone: number | null): { x: number; y: number } {
  const others = occupants(s);
  const zones = zone === null ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [zone];
  for (const scale of [1, 0.8, 0.6, 0]) {
    let best: { x: number; y: number } | null = null, bd = Infinity;
    for (const z of zones) for (const p of zoneLattice(kind, z)) {
      const d = Math.hypot(p.x - px, p.y - py);
      if (d >= bd) continue;
      if (!spacedFrom(p.x, p.y, kind, others, scale)) continue;
      best = p; bd = d;
    }
    if (best) return { x: best.x, y: best.y };
  }
  return { x: px, y: py };
}

function randomOpenInZone(s: GameState, zone: number, kind: MapPlaceKind, rng: () => number): { x: number; y: number } {
  const pts = zoneLattice(kind, zone);
  const others = occupants(s);
  for (let i = 0; i < 120 && pts.length; i++) {
    const p = pts[Math.floor(rng() * pts.length)];
    if (spacedFrom(p.x, p.y, kind, others, 1)) return { x: p.x, y: p.y };
  }
  // Random sampling missed: scan the zone for any fully spaced open spot (keeps spacing guarantees).
  const start = pts.length ? Math.floor(rng() * pts.length) : 0;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[(start + k) % pts.length];
    if (spacedFrom(p.x, p.y, kind, others, 1)) return { x: p.x, y: p.y };
  }
  for (const scale of [0.8, 0.6]) for (const p of pts) if (spacedFrom(p.x, p.y, kind, others, scale)) return { x: p.x, y: p.y };
  const b = zoneBounds(zone);
  return openSpotNear(s, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, kind, zone);
}

// ---------- kingdom creation & migration ----------
const RING_NEXT: Record<number, number> = { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 0 };

function borderPoint(a: number, b: number): { x: number; y: number } {
  const A = zoneBounds(a), B = zoneBounds(b);
  const ox0 = Math.max(A.x0, B.x0), ox1 = Math.min(A.x1, B.x1);
  const oy0 = Math.max(A.y0, B.y0), oy1 = Math.min(A.y1, B.y1);
  if (ox1 - ox0 < 1 && oy1 - oy0 > 1) return { x: ox0, y: (oy0 + oy1) / 2 };
  if (oy1 - oy0 < 1 && ox1 - ox0 > 1) return { x: (ox0 + ox1) / 2, y: oy0 };
  // Corner contact (corner zones touch the Promised Land at a single corner).
  return { x: ox0, y: oy0 };
}

/** Barrier type of each outer-border seam, keyed by the gate id. */
export const BORDER_BARRIERS: Record<string, BarrierType> = {
  gate_b0_1: 'mountain', // Frostmarch ↔ Northvale
  gate_b1_2: 'mountain', // Northvale ↔ Suncrest
  gate_b2_3: 'river',    // Suncrest ↔ Eastwatch (Suncrest River)
  gate_b3_4: 'mountain', // Eastwatch ↔ Emberfall
  gate_b4_5: 'river',    // Emberfall ↔ Southreach (Ember River)
  gate_b5_6: 'forest',   // Southreach ↔ Dawnwood (Great Dawnwood)
  gate_b6_7: 'forest',   // Dawnwood ↔ Westmere (Deepwood)
  gate_b7_0: 'river',    // Westmere ↔ Frostmarch (Frostmere River)
};

export function barrierTypeOf(g: Gate): BarrierType {
  if (g.barrierType) return g.barrierType;
  if (g.kind === 'promised') return 'wall';
  return BORDER_BARRIERS[g.id] ?? 'mountain';
}

export const BARRIER_GATE_LABEL: Record<BarrierType, string> = {
  mountain: 'Mountain Pass Gate',
  river: 'Great River Bridge Gate',
  forest: 'Ancient Forest Gate',
  wall: 'Promised Land Wall Gate',
};

/**
 * Canonical gate spots, sitting exactly on their seam so the painted barrier or wall meets the gate sprite.
 * The Promised Land has exactly 4 gates, one centered on each regal wall (guarded by the 4 Middle Zones).
 */
const CANONICAL_GATES: Record<string, { x: number; y: number }> = {
  gate_b0_1: { x: 2534, y: 987 },
  gate_b1_2: { x: 4406, y: 909 },
  gate_b2_3: { x: 5850, y: 1849 },
  gate_b3_4: { x: 5877, y: 3509 },
  gate_b4_5: { x: 4666, y: 4413 },
  gate_b5_6: { x: 2501, y: 4401 },
  gate_b6_7: { x: 1296, y: 3466 },
  gate_b7_0: { x: 1291, y: 1942 },
  gate_p1: { x: 3600, y: 1925 },
  gate_p3: { x: 4633, y: 2700 },
  gate_p5: { x: 3600, y: 3475 },
  gate_p7: { x: 2567, y: 2700 },
};

/** Promised Land gates of the old 16-gate layout that stood beside the corner zones (removed in the 12-gate layout). */
export const REMOVED_GATE_IDS = ['gate_p0', 'gate_p2', 'gate_p4', 'gate_p6'];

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
    x = m.sx + (m.tx - m.sx) * f; y = m.sy + (m.ty - m.sy) * f;
  }
  const legDist = Math.hypot(m.tx - m.sx, m.ty - m.sy);
  const speed = legDist > 1 && m.arriveAt > m.departAt ? legDist / (m.arriveAt - m.departAt) : 0.05;
  m.phase = 'returning';
  m.sx = x; m.sy = y; m.tx = home.x; m.ty = home.y;
  m.departAt = now;
  m.arriveAt = now + Math.max(1000, Math.round(Math.hypot(home.x - x, home.y - y) / Math.max(1e-6, speed)));
}

/**
 * 16-gate -> 12-gate layout: drop the 4 corner-adjacent Promised Land gates.
 * Troops stationed on a removed gate go home to their lord, marches heading to one turn back,
 * and rallies preparing against one are cancelled with every contingent returned. Idempotent.
 */
export function migrateGateLayout(s: GameState, now: number): void {
  const k = s.kingdom;
  if (!k || !Array.isArray(k.gates)) return;
  const removed = new Set(REMOVED_GATE_IDS);
  const gone = k.gates.filter((g) => removed.has(g.id));
  // Also drop any stray Promised Land gate that touches a corner zone.
  for (const g of k.gates) if (g.kind === 'promised' && !gone.includes(g) && (CORNER_START_ZONES.includes(g.a) || CORNER_START_ZONES.includes(g.b))) { gone.push(g); removed.add(g.id); }
  if (!gone.length) return;
  k.gates = k.gates.filter((g) => !removed.has(g.id));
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
  const rep: Report = { id: 'r' + (s.nextId++).toString(36), at, kind: 'info', title: 'Kingdom gates reorganized',
    lines: ['The Promised Land now has 4 gates, one centered on each regal wall and guarded by a Middle Zone. The 4 corner gates into the Promised Land were removed; any troops stationed at or marching to them have returned home.', 'Corner Starting Zones reach the Promised Land by first breaking into a neighboring Middle Zone.'] };
  if (Array.isArray(s.reports)) { s.reports.push(rep); if (s.reports.length > 200) s.reports.splice(0, s.reports.length - 200); }
}

/** Snap every gate onto its seam and fill in a missing barrierType (older saves). */
export function alignGates(s: GameState): void {
  for (const g of s.kingdom?.gates ?? []) {
    const c = CANONICAL_GATES[g.id];
    if (c && (g.x !== c.x || g.y !== c.y)) {
      const ox = g.x, oy = g.y;
      g.x = c.x; g.y = c.y;
      for (const m of s.marches ?? []) {
        if (m.targetId === g.id && m.phase !== 'returning') { m.tx = c.x; m.ty = c.y; }
      }
      void ox; void oy;
    }
    if (!g.barrierType) g.barrierType = g.kind === 'promised' ? 'wall' : (BORDER_BARRIERS[g.id] ?? 'mountain');
  }
}

function freshGate(id: string, name: string, kind: GateKind, a: number, b: number, x: number, y: number): Gate {
  const g = cloneT(GATE_GARRISON[kind]);
  return { id, name, kind, a, b, x, y, owner: null, garrison: g, neutralMax: cloneT(g), regenAt: null, capturedAt: null };
}

const BOT_NAME_POOL = ['Wolfcrest', 'Ashenmoor', 'Greywatch', 'Ravenholt', 'Stormgard', 'Duskvale', 'Brightwater', 'Coldharbor', 'Mistral', 'Ironwood', 'Falconridge', 'Shadowmere', 'Goldleaf', 'Whitecliff', 'Dragonmoor', 'Thistledown', 'Rimehollow', 'Sableford', 'Copperhill', 'Moonbrook', 'Elderwyn', 'Starfall'];
const AI_ALLIANCE_DEFS = [
  { id: 'ai_frost', name: 'Frost Legion', tag: 'FRL' },
  { id: 'ai_sun', name: 'Sunsworn Pact', tag: 'SUN' },
  { id: 'ai_ember', name: 'Ember Covenant', tag: 'EMB' },
];
const PERSONALITIES = ['steward', 'raider', 'castellan', 'claimant'] as const;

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
  if (s.kingdom && s.kingdom.version === 1) { repairKingdom(s); migrateGateLayout(s, now); migrateOrganicMap(s); alignGates(s); clearBarrierOccupants(s); return false; }
  if (!Array.isArray(s.towns) || !Array.isArray(s.nodes) || !Array.isArray(s.monsters)) return false;
  const rng = rngOf(s);
  // New games start at random in one of the 4 Corner Starting Zones; pre-9-zone saves keep their realm in Southreach.
  const homeZone = opts.newGame ? CORNER_START_ZONES[Math.min(3, Math.floor(rng() * 4))] : PLAYER_HOME_ZONE;
  const home = zoneBounds(homeZone);
  // Old maps were ZONE_W x ZONE_H at the origin. Southreach is the middle column (gx 1), mirrored in x.
  const mv = (o: { x: number; y: number }) => {
    if (o.x <= ZONE_W + 1 && o.y <= ZONE_H + 1) {
      o.x = homeZone === PLAYER_HOME_ZONE ? home.x0 + (ZONE_W - Math.max(0, o.x)) : home.x0 + Math.max(0, o.x);
      o.y = home.y0 + Math.max(0, o.y);
    }
  };
  for (const t of s.towns) mv(t);
  for (const n of s.nodes) mv(n);
  for (const m of s.monsters) mv(m);
  for (const m of s.marches ?? []) {
    const a = { x: m.sx, y: m.sy }, b = { x: m.tx, y: m.ty };
    mv(a); mv(b); m.sx = a.x; m.sy = a.y; m.tx = b.x; m.ty = b.y;
  }
  for (const al of s.alliance?.alerts ?? []) mv(al);

  // The old home rectangle does not match the organic province, so pull mapped starters back into it.
  const pullHome = (o: { x: number; y: number }, kind: MapPlaceKind) => {
    if (zoneAt(o.x, o.y) === homeZone && !footprintOnBlocked(o.x, o.y, kind)) return;
    const spot = openSpotNear(s, o.x, o.y, kind, homeZone);
    o.x = spot.x; o.y = spot.y;
  };
  for (const t of s.towns) pullHome(t, 'castle');
  for (const n of s.nodes) pullHome(n, 'other');
  for (const m of s.monsters) pullHome(m, 'other');

  s.kingdom = { version: 1, mapVersion: ORGANIC_MAP_VERSION, homeZone, gates: [], towers: [], aiAlliances: [], event: freshEvent(now) };
  const k = s.kingdom;

  for (const z of OUTER_ZONE_IDS) {
    const n = RING_NEXT[z];
    const p = borderPoint(z, n);
    k.gates.push(freshGate('gate_b' + z + '_' + n, zoneById(z).name + '–' + zoneById(n).name + ' Pass', 'border', z, n, p.x, p.y));
  }
  // Only the 4 Cardinal Middle Zones have a Promised Land gate (centered on their regal wall).
  for (const z of MIDDLE_ZONES) {
    const p = borderPoint(z, PROMISED_LAND);
    k.gates.push(freshGate('gate_p' + z, zoneById(z).name + ' Gate of the Promised Land', 'promised', z, PROMISED_LAND, p.x, p.y));
  }
  alignGates(s);

  // Landmarks: one per outer zone, randomly placed inside it; the Grand Palace in the Promised Land.
  const existing = Array.isArray(s.landmarks) ? s.landmarks : [];
  const zones = [...OUTER_ZONE_IDS];
  for (let i = zones.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [zones[i], zones[j]] = [zones[j], zones[i]]; }
  const lms: Landmark[] = [];
  s.landmarks = lms;
  OUTER_LANDMARK_KEYS.forEach((key, i) => {
    const id = 'lm_' + key;
    const old = existing.find((l) => l.id === id);
    const spot = randomOpenInZone(s, zones[i], 'other', rng);
    const tier = LANDMARK_BY_ID[id]?.tier ?? 'shrine';
    const g = cloneT(NEUTRAL_GARRISON[tier]);
    const lm: Landmark = old
      ? { ...old, key, x: spot.x, y: spot.y }
      : { id, key, x: spot.x, y: spot.y, owner: null, garrison: g, neutralMax: cloneT(g), regenAt: null, capturedAt: null };
    lms.push(lm);
  });
  const oldPalace = existing.find((l) => l.id === GRAND_PALACE_ID);
  const pc = zoneCenter(PROMISED_LAND);
  const pspot = { x: pc.x, y: pc.y };
  const pg = cloneT(NEUTRAL_GARRISON.citadel);
  const palace: Landmark = oldPalace
    ? { ...oldPalace, key: 'citadel', x: pspot.x, y: pspot.y }
    : { id: GRAND_PALACE_ID, key: 'citadel', x: pspot.x, y: pspot.y, owner: null, garrison: pg, neutralMax: cloneT(pg), regenAt: null, capturedAt: null };
  lms.push(palace);

  const offs = [[-520, -380], [520, -380], [-520, 380], [520, 380]];
  const tnames = ['Northwatch Tower', 'Eastwatch Tower', 'Westwatch Tower', 'Southwatch Tower'];
  offs.forEach(([ox, oy], i) => {
    const spot = openSpotNear(s, palace.x + ox, palace.y + oy, 'other', PROMISED_LAND);
    k.towers.push({ id: 'tower_' + (i + 1), name: tnames[i], x: spot.x, y: spot.y, owner: null, garrison: cloneT(TOWER_GARRISON), neutralMax: cloneT(TOWER_GARRISON), regenAt: null, capturedAt: null });
  });

  const names = [...BOT_NAME_POOL];
  let botSeq = s.bots.reduce((a, b) => Math.max(a, parseInt(b.id.replace(/\D/g, ''), 10) || 0), 0);
  const newBotsByZone: Record<number, string[]> = {};
  for (const z of [...OUTER_ZONE_IDS, PROMISED_LAND]) {
    const center = z === PROMISED_LAND;
    if (!(center || z === homeZone)) {
    newBotsByZone[z] = [];
    for (let i = 0; i < 3; i++) {
      const spot = randomOpenInZone(s, z, 'castle', rng);
      botSeq++;
      const id = 'bot' + botSeq;
      const lvl = 1 + Math.floor(rng() * 4);
      const b = { castle: lvl + 1, farm: 1, lumber: 1, quarry: 1, goldmine: 0, barracks: 0, hospital: 0, academy: 0, herohall: 0, walls: 0, warehouse: 0, watchtower: 0, marketplace: 0, smithy: 0, tavern: 0, embassy: 0, siegeWorkshop: 0, heroMonument: 0 } as Town['buildings'];
      for (const key of ['farm', 'lumber', 'quarry', 'goldmine', 'barracks', 'hospital', 'academy', 'herohall', 'walls'] as (keyof Town['buildings'])[]) {
        const req = key === 'farm' || key === 'lumber' || key === 'quarry' ? 0 : (UNLOCK_CASTLE[key] ?? 1);
        b[key] = b.castle >= req ? Math.max(1, lvl + Math.floor(rng() * 3) - 1) : 0;
      }
      const ni = Math.floor(rng() * names.length);
      const name = names.splice(ni, 1)[0] ?? 'Rival Hold ' + botSeq;
      s.towns.push({ id: 'town_' + id, owner: id, name, x: spot.x, y: spot.y, buildings: b,
        resources: { food: 530, wood: 530, stone: 425, gold: 215 },
        troops: { militia: 30 + lvl * 15, archer: 10 + lvl * 8, spearman: lvl * 5, ram: lvl >= 3 ? 2 : 0 }, wounded: {},
        buildQueue: [], trainQueue: [], healQueue: [], researchQueue: [], research: {}, siegeId: null });
      const personality = PERSONALITIES[botSeq % 4];
      const sleepStart = (22 + rng() * 3) % 24;
      const sleepLen = 6.5 + rng() * 2.5;
      const mind: BotMind = { id, personality, sleepStart, sleepEnd: (sleepStart + sleepLen) % 24, wakeOnAlert: 0.2 + rng() * 0.5, nextLoginAt: now + Math.round((2 + rng() * 18) * MIN), groggyWakeAt: null, pendingAlerts: [], lastActionAt: now };
      s.bots.push(mind);
      newBotsByZone[z].push(id);
    }
    }
    const nodeCount = z === homeZone ? 0 : center ? 12 : 11;
    for (let i = 0; i < nodeCount; i++) {
      const spot = randomOpenInZone(s, z, 'other', rng);
      const tier = center ? 3 + Math.floor(rng() * 3) : 1 + Math.floor(rng() * 4);
      const amt = NODE_BASE_AMOUNT[tier - 1];
      s.nodes.push({ id: 'n' + (s.nextId++).toString(36), kind: NODE_KINDS[i % 4], tier, x: spot.x, y: spot.y, amount: amt, maxAmount: amt, gathererMarchId: null, respawnAt: null });
    }
    const monCount = z === homeZone ? 0 : center ? 6 : 5;
    for (let i = 0; i < monCount; i++) {
      const spot = randomOpenInZone(s, z, 'other', rng);
      let level = center ? 8 + Math.floor(rng() * 7) : 1 + Math.floor(rng() * 9);
      if (level === 5 || level === 10) level -= 1; // apex levels belong to the Named Apex Bosses
      const pool = MONSTERS.filter((m) => !m.boss && level >= m.minLevel && level <= m.maxLevel);
      const def = pool[Math.floor(rng() * pool.length)] ?? MONSTERS[0];
      s.monsters.push({ id: 'm' + (s.nextId++).toString(36), kind: def.kind, name: def.name, art: def.art, level, boss: false, tier: def.tier, kills: 0, x: spot.x, y: spot.y, power: MONSTER_POWER[level] ?? 1000, alive: true, respawnAt: null, roamAt: now + Math.round((15 + rng() * 15) * MIN) });
    }
  }


  k.aiAlliances = AI_ALLIANCE_DEFS.map((d) => ({ ...d, members: [] as string[] }));
  const groups: number[][] = [[0, 1, 7], [2, 3], [4, 6]];
  groups.forEach((zs, gi) => { for (const z of zs) k.aiAlliances[gi].members.push(...(newBotsByZone[z] ?? [])); });

  for (const m of s.marches ?? []) {
    if (m.targetType !== 'landmark' || m.phase === 'returning') continue;
    const l = s.landmarks.find((x) => x.id === m.targetId);
    if (l) { m.tx = l.x; m.ty = l.y; }
  }
  clearBarrierOccupants(s);
  return true;
}


/** Move towns, nodes, monsters, landmarks and watch-towers out of barrier corridors and off the regal walls. */
function clearBarrierOccupants(s: GameState) {
  const move = (o: { x: number; y: number }, kind: MapPlaceKind) => {
    if (!footprintOnBlocked(o.x, o.y, kind)) return;
    const spot = openSpotNear(s, o.x, o.y, kind, zoneAt(o.x, o.y));
    o.x = spot.x; o.y = spot.y;
  };
  for (const t of s.towns ?? []) move(t, 'castle');
  for (const n of s.nodes ?? []) if (n.respawnAt === null) move(n, 'other');
  for (const m of s.monsters ?? []) if (m.alive) move(m, 'other');
  for (const l of s.landmarks ?? []) {
    if (l.id === GRAND_PALACE_ID) { const c = zoneCenter(PROMISED_LAND); l.x = c.x; l.y = c.y; continue; }
    move(l, 'other');
  }
  for (const t of s.kingdom?.towers ?? []) move(t, 'other');
}

function repairKingdom(s: GameState) {
  const k = s.kingdom!;
  if (!Array.isArray(k.gates)) k.gates = [];
  if (!Array.isArray(k.towers)) k.towers = [];
  if (!Array.isArray(k.aiAlliances)) k.aiAlliances = [];
  if (!k.event) k.event = freshEvent(s.lastTick);
  if (!k.event.points) k.event.points = {};
  // Restore any missing regional landmark or the Grand Palace (e.g. saves edited or partially written).
  if (!Array.isArray(s.landmarks)) s.landmarks = [];
  const rng = rngOf(s);
  OUTER_LANDMARK_KEYS.forEach((key, i) => {
    const id = 'lm_' + key;
    if (s.landmarks!.some((l) => l.id === id)) return;
    const spot = randomOpenInZone(s, OUTER_ZONE_IDS[i], 'other', rng);
    const tier = LANDMARK_BY_ID[id]?.tier ?? 'shrine';
    const g = cloneT(NEUTRAL_GARRISON[tier]);
    s.landmarks!.push({ id, key, x: spot.x, y: spot.y, owner: null, garrison: g, neutralMax: cloneT(g), regenAt: null, capturedAt: null });
  });
  if (!s.landmarks.some((l) => l.id === GRAND_PALACE_ID)) {
    const pc = zoneCenter(PROMISED_LAND);
    // The Grand Palace always stands at the centre of the plaza, even though that plaza is now a spawn exclusion.
    const spot = { x: pc.x, y: pc.y };
    const g = cloneT(NEUTRAL_GARRISON.citadel);
    s.landmarks.push({ id: GRAND_PALACE_ID, key: 'citadel', x: spot.x, y: spot.y, owner: null, garrison: g, neutralMax: cloneT(g), regenAt: null, capturedAt: null });
  }
}


export const ORGANIC_MAP_VERSION = 3;

/**
 * One-time move of existing saves onto the painted organic continent.
 * Each entity keeps the zone it had under the old 3x3 grid. If its spot is now blocked terrain
 * or lies in a different organic province, it snaps to the nearest open clearing in that old zone.
 * Gates are moved by alignGates(); ownership, garrisons and timers are untouched. Idempotent.
 */
export function migrateOrganicMap(s: GameState): void {
  const k = s.kingdom;
  if (!k || k.mapVersion === ORGANIC_MAP_VERSION) return;
  const move = (o: { x: number; y: number }, kind: MapPlaceKind) => {
    const oldZone = legacyZoneAt(o.x, o.y);
    if (!footprintOnBlocked(o.x, o.y, kind) && zoneAt(o.x, o.y) === oldZone) return;
    const spot = openSpotNear(s, o.x, o.y, kind, oldZone);
    o.x = spot.x; o.y = spot.y;
  };
  for (const t of s.towns ?? []) move(t, 'castle');
  for (const n of s.nodes ?? []) move(n, 'other');
  for (const m of s.monsters ?? []) move(m, 'other');
  for (const l of s.landmarks ?? []) {
    if (l.id === GRAND_PALACE_ID) { l.x = GRAND_PALACE_CENTER.x; l.y = GRAND_PALACE_CENTER.y; continue; }
    move(l, 'other');
  }
  for (const t of k.towers ?? []) move(t, 'other');
  for (const m of s.marches ?? []) {
    const a = { x: m.sx, y: m.sy };
    const b = { x: m.tx, y: m.ty };
    move(a, 'other');
    // Targets that are gates/towns are updated by alignGates / entity moves; still snap free points.
    const targetIsEntity = (s.towns ?? []).some((t) => t.id === m.targetId) || (k.gates ?? []).some((g) => g.id === m.targetId);
    if (!targetIsEntity) move(b, 'other');
    m.sx = a.x; m.sy = a.y;
    if (!targetIsEntity) { m.tx = b.x; m.ty = b.y; }
  }
  k.mapVersion = ORGANIC_MAP_VERSION;
}

export function migrateKingdom(s: GameState, now: number): boolean { return ensureKingdom(s, now); }

// ---------- gate / tower strongholds ----------
export interface StrongholdLike {
  id: string; name: string; x: number; y: number; owner: string | null; garrison: Troops; neutralMax: Troops; regenAt: number | null; capturedAt: number | null; scouted?: boolean;
}

export function strongholdById(s: GameState, id: string): { sh: StrongholdLike; kind: 'gate' | 'tower' } | null {
  const g = gateById(s, id); if (g) return { sh: g, kind: 'gate' };
  const t = towerById(s, id); if (t) return { sh: t, kind: 'tower' };
  return null;
}

export function strongholdDefenders(s: GameState, sh: StrongholdLike, kind: 'gate' | 'tower'): { troops: Troops; watch: boolean } {
  if (countT(sh.garrison) > 0) return { troops: sh.garrison, watch: false };
  if (sh.owner === null) return { troops: sh.garrison, watch: false };
  const g = gateById(s, sh.id);
  return { troops: cloneT(kind === 'tower' ? TOWER_WATCH : GATE_WATCH[g?.kind ?? 'border']), watch: true };
}

export function strongholdDefensePower(s: GameState, sh: StrongholdLike, kind: 'gate' | 'tower'): number {
  const d = strongholdDefenders(s, sh, kind);
  return Math.max(1, defPower(d.troops) * (sh.owner === null ? 1.05 : 1));
}

/** Neutral gate / tower garrisons slowly recover. */
export function processStrongholdRegen(s: GameState, now: number) {
  for (const sh of [...gatesOf(s), ...towersOf(s)]) {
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
  f.sh.scouted = true;
  return null;
}
