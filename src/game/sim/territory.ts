import { botInactive } from './botRoutine';
import { routineAllowsAttack, targetAbsence } from './botRoutine';
import { battleCasualties, CASUALTY_ORDER_TEXT } from './tierCasualties';
import { allianceBuildBlock, allianceRank, processBotGenerals, allianceDevelopmentActor } from './allianceGenerals';
import { leadsActiveRally } from './rallyLimits';
import { sortReports } from './reports';
import { holdingAllianceKey } from './kingdom';
import { embassyBonusContribution, EMBASSY_ALLIANCE_BONUS_CAP } from './embassy';
import { gateShape, gateSideDistance, gateShapeDistance, insideGateShape, circleToGateShape, gateShapesDistance, adaptGateShape, copyGateShape } from './gateShape';
import { setLandmarkBenefitCheck } from './landmarks';
import { wallHitLines, bringSiegeEngines, setPendingStructureSiege, setPendingStructureNow, takeStructureWallHit, type WallHit } from './wallDurability';
import { hospitalize, sumTroops } from './wounds';
// Hybrid Alliance Fortress & Frontier Watchposts territory system.
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import {
  MAP_W, MAP_H, MAP_EDGE_MARGIN, STANDARD_SPEED, footprintOnBlocked, isWaterAt, inStreamWater,
} from '../config/world';
import { maskBlockedAt } from '../config/zoneMask';
import { UNITS, UNIT_IDS } from '../config/units';
import type { GameState, Troops, Town, Point, March } from './types';
import type { AllianceState } from './allianceTypes';
import type { StructureScouts } from './trainedScouts';
import {
  zoneAt, zoneLabel, zoneCenter, allianceKeyOf, allianceNameOf, gatesOf, reachableZones, openSpotNear,
  type Gate,
} from './kingdom';
import { humanAllianceByKey, allHumanAllianceKeys, isAllianceKey } from './humanAlliances';
import { landmarksOf, landmarkDef, landmarkTreasuryIncomePerHour } from './landmarks';
import {
  ALLIANCE_RESEARCH_BY_ID, isAllianceResearchId, allianceResearchCost, allianceResearchDurationMs,
  allianceWatchpostCapBonus, allianceBuildSpeedMult, allianceTreasuryIncomeMult,
  allianceRepairCostMult, allianceRebuildTimeMult, allianceFireResponseMult, allianceGarrisonDefenseBonus,
  type AllianceResearchId, type AllianceResearchLevels,
} from '../config/allianceResearch';

const MIN = 60_000;
/** Bot marches to alliance structures use a fixed pace (map units per game minute); raised 15% with the global march speed. */
export const BOT_STRUCTURE_MARCH_SPEED = 90 * 1.15;
const HOUR = 60 * MIN;

// ---------- constants (approved design — territory rework v2) ----------
export const FORTRESS_RADIUS = 400;
export const WATCHPOST_RADIUS = 300;
/** Radius of the former circular gate ring. The inner core keeps its previous ownership priority; shapes now have two lobes. */
export const GATE_TERRITORY_RADIUS = WATCHPOST_RADIUS;
/** Territory around a Dock or Shrine held by an alliance: the same as a gate's central radius. */
export const LANDMARK_TERRITORY_RADIUS = GATE_TERRITORY_RADIUS;
/** Legacy v1 radii used only for grandfathered links on pre-v2 structures. */
export const LEGACY_FORTRESS_RADIUS = 560;
export const LEGACY_WATCHPOST_RADIUS = 460;
export const LEGACY_LINK_OVERLAP = 80;
/** Two structures link when their circles overlap by at least this distance. */
export const LINK_OVERLAP = 50;
/** Connected territory must reach within this distance of a Gate / Landmark to assault it. */
export const TARGET_ATTACH_RANGE = 60;
/** Neutral no-claim ring around every Gate and Landmark so multiple alliances can contest it. */
export const OBJECTIVE_NEUTRAL_RADIUS = 170;
/** Structures must stand at least this far from any gate or landmark. */
export const GATE_STRUCTURE_CLEARANCE = 200;
export const STRUCTURE_CLEARANCE = 200;
export const CASTLE_STRUCTURE_CLEARANCE = 150;
export const INTER_STRUCTURE_CLEARANCE = 140;
export const WATCHPOST_CAP_BASE = 6;
/** Base cap before Alliance Frontier Logistics research (up to +10 more -> 28 max). */
export const WATCHPOST_CAP_MAX = 18;
export const WATCHPOST_CAP_HARD_MAX = 28;
export const FOOTHOLD_DISTANCE = 210;
export const FORTRESS_BUILD_GAME_MIN = 1200; // 60 real min at Standard speed
export const WATCHPOST_BUILD_GAME_MIN = 500; // 25 real min
export const WATCHPOST_BUILD_STEP_GAME_MIN = 50; // +2.5 real min per existing post
export const WATCHPOST_BUILD_CAP_GAME_MIN = 1000; // 50 real min
export const WATCHPOST_COST_BASE = { wood: 2200, stone: 2450, gold: 1000 };
export const WATCHPOST_COST_GROWTH = 1.14;
export const BUILDER_CUT = 0.10;
export const BUILDER_MAX_ALLIES = 4;
export const BURN_WATCHPOST_GAME_MIN = 400; // 20 real min
export const BURN_FORTRESS_GAME_MIN = 600; // 30 real min
export const DISCONNECT_CRUMBLE_GAME_MIN = 1200; // 60 real min
export const FOOTHOLD_EXEMPT_GAME_MIN = 28800; // 24 real hours
export const GATE_BREACH_FREE_GAME_MIN = 600; // 30 real min
export const TERRITORY_RELOCATE_COOLDOWN_GAME_MIN = 120; // 6 real min
export const BURN_REFUND_SHARE = 0.5;
export const INCOME_FORTRESS = { wood: 505, stone: 580, gold: 275 };
export const INCOME_WATCHPOST = { wood: 50, stone: 25, gold: 10 };
export const INCOME_GATE = { wood: 60, stone: 245, gold: 75 };
export const INCOME_DOCK = { wood: 80, stone: 30, gold: 55 };
export const TERRITORY_GATHER_BONUS = 0.15;
export const TERRITORY_MARCH_BONUS = 0.10;
export const TERRITORY_DEFENSE_BONUS = 0.10;
/** Small local watch defending a structure whose garrison is empty. */
export const STRUCTURE_WATCH: Troops = { militia: 30, archer: 12 };

// ---------- types ----------
export interface Treasury { wood: number; stone: number; gold: number }
export type StructureKind = 'fortress' | 'watchpost';
/** building = under construction; intact = standing; burning = garrison defeated, fire timer running; ruined = burned-down Fortress awaiting rebuild. */
export type StructureStatus = 'building' | 'intact' | 'burning' | 'ruined';

export interface TerritoryStructure {
  id: string;
  allianceKey: string;
  kind: StructureKind;
  x: number;
  y: number;
  zone: number;
  status: StructureStatus;
  buildStartedAt: number;
  buildEndsAt: number;
  /** Distinct allied lords whose builders helped (max 4). */
  builders: string[];
  garrison: Troops;
  /** Troops stationed by each member, so they can be sent home. */
  garrisonBy: { owner: string; troops: Troops }[];
  burnEndsAt: number | null;
  burnStartedAt: number | null;
  /** Emergency Repair is unavailable until this time. */
  emergencyRepairReadyAt?: number;
  /** When this completed structure lost its link to the Fortress (null while connected). */
  disconnectedAt: number | null;
  /** Grandfathered v1 structure: keeps its link distance to other pre-v2 structures so migration never disconnects existing territory. */
  legacyLink?: boolean;
  /** Foothold Watchposts are exempt from the cap until this time. */
  footholdUntil: number | null;
  /** Gate this foothold is linked across. */
  linkedGateId: string | null;
  /** Derived territory node of a captured gate. Never stored in saves. */
  gateRing?: { id: string; a: number; b: number };
  /** Derived territory node of a captured Dock or Shrine. Never stored in saves. */
  landmarkRing?: { id: string };
  /** Saved links preserving territory that previously depended on removed gate footholds. */
  preservedGateLinks?: string[];
  /** Structure existed before gate lobes; keeps its land and its former circular gate links. */
  beforeGateLobes?: boolean;
  /** Treasury cost paid (for the burn-down refund). */
  cost: Treasury;
  placedAt: number;
}

export interface GateBreach { gateId: string; at: number; until: number; footholdId: string | null; zone: number }

export interface ActiveAllianceResearch {
  id: AllianceResearchId;
  targetLevel: number;
  startedAt: number;
  endsAt: number;
  startedBy: string;
  startedByName: string;
}

export interface AllianceResearchFeedEntry {
  id: string;
  at: number;
  text: string;
}

export interface AllianceTerritory {
  allianceKey: string;
  treasury: Treasury;
  structures: TerritoryStructure[];
  incomeAt: number;
  breaches: GateBreach[];
  /** Gate id -> alliance key holding it at the last check (detects captures). */
  gateHolders?: Record<string, string | null>;
  /** Internal AI cadence (never shown). */
  aiNextAt?: number;
  /** Internal AI research cadence (never shown). */
  aiResearchNextAt?: number;
  /** Alliance War Banner active until this time (+8% army attack & defense for all members). */
  warBannerUntil?: number;
  /** Alliance Harvest Decree active until this time (+15% gathering for all members). */
  harvestUntil?: number;
  /** When the alliance may proclaim its next War Banner / Harvest Decree. */
  decreeReadyAt?: number;
  /** Lifetime treasury spending on repairs, rebuilds and decrees (stats / diagnostics). */
  treasurySpent?: Partial<Treasury>;
  /** Completed alliance research levels. */
  research?: AllianceResearchLevels;
  /** Currently running alliance research project (at most one at a time). */
  activeResearch?: ActiveAllianceResearch | null;
  /** Fortress under construction at a new site; the current Fortress keeps working until it finishes. */
  fortressMove?: FortressMove;
  /** When the alliance may next start moving its Fortress. */
  fortressMoveReadyAt?: number;
  /** Public alliance research activity feed (who started / completed research). */
  researchFeed?: AllianceResearchFeedEntry[];
}

export interface TerritoryState {
  version: 1 | 2;
  alliances: AllianceTerritory[];
  /** One-time multiplayer cleanup of automatically placed human alliance territory. */
  autoSeedCleanupV1?: boolean;
  /** Legacy gate-created Watchposts have been converted into gate territory rings. */
  gateRingsV1?: boolean;
  /** Existing territory was preserved when gate rings became two-lobed shapes. */
  gateLobesV1?: boolean;
}

declare module './types' {
  interface GameState {
    /** Alliance Fortresses, Frontier Watchposts and Alliance Treasuries (absent in saves made before territory). */
    territory?: TerritoryState;
  }
}

// ---------- helpers ----------
function trand(s: GameState): number {
  let t = (s.rngState = (s.rngState + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const zeroT = (): Treasury => ({ wood: 0, stone: 0, gold: 0 });
const TK: (keyof Treasury)[] = ['wood', 'stone', 'gold'];
const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
const countT = (t: Troops | undefined) => (t ? UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0) : 0);
const defPower = (t: Troops) => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0) * UNITS[u].defense, 0);
const atkPower = (t: Troops) => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0) * UNITS[u].attack, 0);

/** Real milliseconds for a duration expressed in game minutes at Standard speed (scales with game speed). */
export function gameMinMs(s: GameState, gameMin: number): number {
  return (gameMin / Math.max(1, s.speed || STANDARD_SPEED)) * MIN;
}

function uid(s: GameState, p: string): string { return p + (s.nextId++).toString(36); }

function treport(s: GameState, title: string, lines: string[], at: number) {
  s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at, kind: 'info', title, lines });
  if (s.reports.length > 200) { sortReports(s.reports); s.reports.length = 200; }
}

const fmtT = (t: Partial<Treasury>) => TK.filter((k) => (t[k] ?? 0) > 0).map((k) => Math.round(t[k]!) + ' ' + k).join(', ') || 'nothing';

export function radiusOf(st: { kind: StructureKind }): number {
  return st.kind === 'fortress' ? FORTRESS_RADIUS : WATCHPOST_RADIUS;
}

/** Completed structures project territory (burning ones still stand). */
export function projects(st: TerritoryStructure): boolean {
  return st.status === 'intact' || st.status === 'burning';
}

function legacyRadiusOf(st: { kind: StructureKind }): number {
  return st.kind === 'fortress' ? LEGACY_FORTRESS_RADIUS : LEGACY_WATCHPOST_RADIUS;
}

/**
 * One-time migration from v1 (560/460 radii) to v2 (400/300 radii + neutral objective rings).
 * Marks every structure that was connected under v1 with `legacyLink: true` so no existing
 * structure becomes disconnected or crumbles when the smaller radii take effect.
 */
export function migrateTerritoryV2(s: GameState): { grandfathered: number } {
  const ts = s.territory;
  if (!ts || ts.version >= 2) return { grandfathered: 0 };
  let grandfathered = 0;
  for (const a of ts.alliances) {
    const fort = a.structures.find((x) => x.kind === 'fortress');
    if (fort && projects(fort)) {
      const live = a.structures.filter(projects);
      const reached = new Set<string>([fort.id]);
      const q: TerritoryStructure[] = [fort];
      for (let qi = 0; qi < q.length; qi++) {
        const cur = q[qi];
        for (const o of live) {
          if (reached.has(o.id)) continue;
          const legacyDist = legacyRadiusOf(cur) + legacyRadiusOf(o) - LEGACY_LINK_OVERLAP;
          if (dist(cur.x, cur.y, o.x, o.y) <= legacyDist || legacyGateLink(s, cur, o)) {
            reached.add(o.id);
            q.push(o);
          }
        }
      }
      for (const st of a.structures) {
        if (reached.has(st.id)) {
          st.legacyLink = true;
          st.disconnectedAt = null;
          grandfathered++;
        }
      }
    }
  }
  ts.version = 2;
  fields.delete(s);
  return { grandfathered };
}

export function territoryState(s: GameState): TerritoryState {
  if (!s.territory || (s.territory.version !== 1 && s.territory.version !== 2) || !Array.isArray(s.territory.alliances)) {
    s.territory = { version: 2, alliances: [], gateLobesV1: true };
  } else if (s.territory.version < 2) {
    migrateTerritoryV2(s);
  }
  return s.territory;
}

export function allianceTerritory(s: GameState, key: string | null): AllianceTerritory | undefined {
  if (!key || !s.territory) return undefined;
  return s.territory.alliances.find((a) => a.allianceKey === key);
}

function ensureAllianceTerritory(s: GameState, key: string, now: number): AllianceTerritory {
  const ts = territoryState(s);
  let a = ts.alliances.find((x) => x.allianceKey === key);
  if (!a) { a = { allianceKey: key, treasury: zeroT(), structures: [], incomeAt: now, breaches: [] }; ts.alliances.push(a); }
  if (!a.treasury) a.treasury = zeroT();
  if (!Array.isArray(a.structures)) a.structures = [];
  if (!Array.isArray(a.breaches)) a.breaches = [];
  return a;
}

export function allStructures(s: GameState): TerritoryStructure[] {
  return s.territory ? s.territory.alliances.flatMap((a) => a.structures) : [];
}

export function structureById(s: GameState, id: string): TerritoryStructure | undefined {
  return allStructures(s).find((x) => x.id === id);
}

/** Keys of every alliance that can hold territory: the player's alliance (once founded) and each rival AI alliance. */
export function territoryAllianceKeys(s: GameState): string[] {
  const keys: string[] = [];
  if (s.alliance?.founded) keys.push('player');
  for (const ai of s.kingdom?.aiAlliances ?? []) keys.push(ai.id);
  for (const key of allHumanAllianceKeys(s)) keys.push(key);
  return keys;
}

export function membersOfKey(s: GameState, key: string): string[] {
  if (key === 'player') return ['player', ...(s.alliance?.members ?? [])];
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
  if (ai) return [...ai.members];
  return s.towns.some((t) => t.owner === key) ? [key] : [];
}

function leaderOfKey(s: GameState, key: string): Town | undefined {
  if (key === 'player') return s.towns.find((t) => t.owner === 'player');
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
  const ids = ai ? ai.members : [key];
  const towns = ids.map((id) => s.towns.find((t) => t.owner === id)).filter((t): t is Town => !!t);
  towns.sort((a, b) => b.buildings.castle - a.buildings.castle);
  return towns[0];
}

function embassyOfKey(s: GameState, key: string): number {
  let best = 0;
  for (const id of membersOfKey(s, key)) best = Math.max(best, s.towns.find((t) => t.owner === id)?.buildings.embassy ?? 0);
  return best;
}

export function landmarksHeldByKey(s: GameState, key: string): number {
  return landmarksOf(s).filter((l) => l.owner !== null && holdingAllianceKey(s, l) === key).length;
}

export function gatesHeldByKey(s: GameState, key: string): Gate[] {
  return gatesOf(s).filter((g) => g.owner !== null && holdingAllianceKey(s, g) === key);
}

/** Watchpost cap: 3 base, +1 at Embassy Lv 5/10/15/20, +1 per 2 members, +1 per landmark held (max +2), capped at 12. */
export function watchpostCap(s: GameState, key: string): number {
  const emb = embassyOfKey(s, key);
  const embBonus = [5, 10, 15, 20].filter((l) => emb >= l).length;
  const memBonus = Math.floor(membersOfKey(s, key).length / 2);
  const lmBonus = Math.min(2, landmarksHeldByKey(s, key));
  const resBonus = allianceWatchpostCapBonus(allianceResearchLevels(s, key));
  return Math.min(WATCHPOST_CAP_HARD_MAX, Math.min(WATCHPOST_CAP_MAX + resBonus, WATCHPOST_CAP_BASE + embBonus + memBonus + lmBonus + resBonus));
}

export function isCapExempt(st: TerritoryStructure, now: number): boolean {
  return st.kind === 'watchpost' && typeof st.footholdUntil === 'number' && st.footholdUntil > now;
}

/** Watchposts counting against the cap (footholds are exempt for their first 24 real hours). */
export function watchpostCount(s: GameState, key: string, now: number): number {
  const a = allianceTerritory(s, key);
  if (!a) return 0;
  return a.structures.filter((x) => x.kind === 'watchpost' && !isCapExempt(x, now)).length;
}

/** Cost of the next Watchpost for an alliance. */
export function watchpostCost(s: GameState, key: string): Treasury {
  const a = allianceTerritory(s, key);
  const n = a ? a.structures.filter((x) => x.kind === 'watchpost').length : 0;
  const m = Math.pow(WATCHPOST_COST_GROWTH, n);
  return { wood: Math.round(WATCHPOST_COST_BASE.wood * m), stone: Math.round(WATCHPOST_COST_BASE.stone * m), gold: Math.round(WATCHPOST_COST_BASE.gold * m) };
}

/** Build duration (real ms) of the next Watchpost. */
export function watchpostBuildMs(s: GameState, key: string): number {
  const a = allianceTerritory(s, key);
  const n = a ? a.structures.filter((x) => x.kind === 'watchpost').length : 0;
  const baseMs = gameMinMs(s, Math.min(WATCHPOST_BUILD_CAP_GAME_MIN, WATCHPOST_BUILD_GAME_MIN + WATCHPOST_BUILD_STEP_GAME_MIN * n));
  return Math.round(baseMs / allianceBuildSpeedMult(allianceResearchLevels(s, key)));
}

export function fortressRebuildCost(): Treasury {
  return { wood: WATCHPOST_COST_BASE.wood * BURN_REFUND_SHARE, stone: WATCHPOST_COST_BASE.stone * BURN_REFUND_SHARE, gold: WATCHPOST_COST_BASE.gold * BURN_REFUND_SHARE };
}

function canPay(t: Treasury, c: Treasury): boolean { return TK.every((k) => t[k] >= c[k]); }
function payT(t: Treasury, c: Treasury) { for (const k of TK) t[k] -= c[k]; }
function addTres(t: Treasury, c: Partial<Treasury>, mult = 1) { for (const k of TK) t[k] += (c[k] ?? 0) * mult; }

// ---------- connectivity ----------
function touchesGate(st: TerritoryStructure, g: Gate): boolean {
  if (st.linkedGateId === g.id) return true;
  return dist(st.x, st.y, g.x, g.y) <= radiusOf(st) + TARGET_ATTACH_RANGE;
}

// ---------- exclusive ownership ----------
/** Score of a structure at a point: fraction of its radius used. Fortresses reach farther and win slightly more ground. */
export function territoryScore(st: { kind: StructureKind; x: number; y: number }, x: number, y: number): number {
  return dist(st.x, st.y, x, y) / radiusOf(st);
}

interface Claim {
  st: TerritoryStructure;
  key: string;
  rank: number;
}

interface Snap {
  ref: TerritoryStructure;
  id: string;
  key: string;
  ownKey: string;
  kind: StructureKind;
  x: number;
  y: number;
  zone: number;
  live: boolean;
  gate: string | null;
  placedAt: number;
}

interface Field {
  dockSig?: string;
  snaps: Snap[];
  allianceCount: number;
  claims: Claim[];
  buckets: (Claim[] | undefined)[];
  objectives: { x: number; y: number }[];
  gateSig: string;
  gateRings: Claim[];
  landmarkRings: Claim[];
  landmarkSig: string;
  neutralGates?: Gate[];
  multi: boolean;
  links: Map<TerritoryStructure, Map<TerritoryStructure, boolean>>;
  conn: Map<string, { sig: string; result: Connectivity }>;
  present: Set<TerritoryStructure>;
}

const BUCKET = 512;
const BW = Math.ceil(MAP_W / BUCKET);
const BH = Math.ceil(MAP_H / BUCKET);
const EMPTY_CLAIMS: Claim[] = [];
const fields = new WeakMap<GameState, Field>();

function cmp(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

/** Stable across multiplayer views: structure data, never the viewer-relative alliance key. */
function claimOrder(a: Claim, b: Claim): number {
  const x = a.st, y = b.st;
  return ((x.placedAt || 0) - (y.placedAt || 0)) || cmp(x.id ?? '', y.id ?? '') || x.x - y.x || x.y - y.y || cmp(x.kind, y.kind);
}

function dockSigOf(s: GameState): string {
  const ds = s.trade?.docks;
  if (!ds || !ds.length) return '';
  let sig = '';
  for (const d of ds) sig += d.x + ',' + d.y + ';';
  return sig;
}

function gateFieldSig(s: GameState): string {
  const gates = gatesOf(s);
  let c = gateSigCache.get(s);
  if (!c) {
    c = { ids: [], xs: [], ys: [], holders: [], sig: '' };
    gateSigCache.set(s, c);
  }
  let changed = c.ids.length !== gates.length || !c.ready;
  for (let i = 0; i < gates.length; i++) {
    const g = gates[i];
    const k = g.owner === null ? null : holdingAllianceKey(s, g);
    const holder = isAllianceKey(s, k) ? k : '';
    if (c.ids[i] !== g.id || c.xs[i] !== g.x || c.ys[i] !== g.y || c.holders[i] !== holder) {
      changed = true;
      c.ids[i] = g.id; c.xs[i] = g.x; c.ys[i] = g.y; c.holders[i] = holder;
    }
  }
  if (changed) {
    c.ids.length = gates.length; c.xs.length = gates.length; c.ys.length = gates.length; c.holders.length = gates.length;
    let sig = '';
    for (let i = 0; i < gates.length; i++) sig += c.ids[i] + ',' + c.xs[i] + ',' + c.ys[i] + ',' + c.holders[i] + ';';
    c.sig = sig;
    c.ready = true;
  }
  return c.sig;
}
type GateSigCache = { ids: string[]; xs: number[]; ys: number[]; holders: (string | null)[]; sig: string; ready?: boolean };
const gateSigCache = new WeakMap<GameState, GateSigCache>();

/** Extent used for spatial lookups; normal structures remain circular. */
export function territoryExtent(st: TerritoryStructure): number {
  return st.gateRing ? Math.max(300, gateShape(st).extent) : radiusOf(st);
}

function territoryDistance(st: TerritoryStructure, x: number, y: number): number {
  return st.gateRing ? gateShapeDistance(st, x, y) : dist(st.x, st.y, x, y) - radiusOf(st);
}

function territoryStructuresGap(a: TerritoryStructure, b: TerritoryStructure): number {
  if (a.gateRing && b.gateRing) return gateShapesDistance(a, b);
  if (a.gateRing) return circleToGateShape(a, b.x, b.y, radiusOf(b), b.zone);
  if (b.gateRing) return circleToGateShape(b, a.x, a.y, radiusOf(a), a.zone);
  return dist(a.x, a.y, b.x, b.y) - radiusOf(a) - radiusOf(b);
}

const syncedShapes = new WeakMap<GameState, { gates: Gate[]; sig: string }>();

function syncGateShapes(s: GameState): void {
  const objectives = [...landmarksOf(s), ...(s.trade?.docks ?? [])];
  for (const g of gatesOf(s)) adaptGateShape(g, objectives, OBJECTIVE_NEUTRAL_RADIUS);
  syncedShapes.set(s, { gates: [...gatesOf(s)], sig: gateFieldSig(s) + objectivesSig(s) });
}

function ensureGateShapes(s: GameState): void {
  const prev = syncedShapes.get(s);
  const gates = gatesOf(s);
  if (prev && prev.gates.length === gates.length && prev.gates.every((g, i) => g === gates[i]) &&
      prev.sig === gateFieldSig(s) + objectivesSig(s)) return;
  syncGateShapes(s);
}

function objectivesSig(s: GameState): string {
  let sig = dockSigOf(s) + '|';
  for (const l of landmarksOf(s)) sig += l.x + ',' + l.y + ';';
  return sig;
}

/** Preserve structures built before the circular gate rings were reshaped. */
export function migrateGateLobes(s: GameState): void {
  const ts = s.territory;
  if (!ts || ts.gateLobesV1) return;
  ts.gateLobesV1 = true;
  for (const a of ts.alliances) for (const st of a.structures) {
    if (gatesOf(s).some((g) => dist(st.x, st.y, g.x, g.y) < 1900)) st.beforeGateLobes = true;
  }
  fields.delete(s);
}

export function gateTerritoryNodes(s: GameState, key?: string): TerritoryStructure[] {
  ensureGateShapes(s);
  const out: TerritoryStructure[] = [];
  for (const g of gatesOf(s)) {
    if (g.owner === null) continue;
    const holder = holdingAllianceKey(s, g);
    if (!holder || !isAllianceKey(s, holder) || (key !== undefined && holder !== key)) continue;
    out.push({
      id: 'gate-ring:' + g.id, allianceKey: holder, kind: 'watchpost', x: g.x, y: g.y, zone: g.a,
      status: 'intact', buildStartedAt: 0, buildEndsAt: 0, builders: [], garrison: {}, garrisonBy: [],
      burnEndsAt: null, burnStartedAt: null, disconnectedAt: null, footholdUntil: null, linkedGateId: null,
      cost: zeroT(), placedAt: g.capturedAt ?? 0, gateRing: { id: g.id, a: g.a, b: g.b },
    });
    copyGateShape(g, out[out.length - 1]);
  }
  return out;
}

function landmarkFieldSig(s: GameState): string {
  let sig = '';
  for (const l of landmarksOf(s)) {
    if (l.owner === null || landmarkDef(l).tier !== 'shrine') continue;
    sig += l.id + ',' + l.x + ',' + l.y + ',' + (holdingAllianceKey(s, l) ?? '') + ',' + (l.capturedAt ?? 0) + ';';
  }
  for (const d of s.trade?.docks ?? []) {
    if (d.owner === null) continue;
    sig += d.id + ',' + d.x + ',' + d.y + ',' + d.zoneId + ',' + (holdingAllianceKey(s, d) ?? '') + ',' + (d.capturedAt ?? 0) + ';';
  }
  return sig;
}

/** Derived territory of Docks and Shrines, owned by the alliance recorded for the holding. */
export function landmarkTerritoryNodes(s: GameState, key?: string): TerritoryStructure[] {
  const out: TerritoryStructure[] = [];
  const add = (h: { id: string; x: number; y: number; owner: string | null; allianceHolder?: string | null; capturedAt: number | null }, zone: number) => {
    if (h.owner === null) return;
    const holder = holdingAllianceKey(s, h);
    if (!holder || !isAllianceKey(s, holder) || (key !== undefined && holder !== key)) return;
    out.push({
      id: 'landmark-ring:' + h.id, allianceKey: holder, kind: 'watchpost', x: h.x, y: h.y, zone,
      status: 'intact', buildStartedAt: 0, buildEndsAt: 0, builders: [], garrison: {}, garrisonBy: [],
      burnEndsAt: null, burnStartedAt: null, disconnectedAt: null, footholdUntil: null, linkedGateId: null,
      cost: zeroT(), placedAt: h.capturedAt ?? 0, landmarkRing: { id: h.id },
    });
  };
  for (const l of landmarksOf(s)) if (l.owner !== null && landmarkDef(l).tier === 'shrine') add(l, zoneAt(l.x, l.y));
  for (const d of s.trade?.docks ?? []) if (d.owner !== null) add(d, d.zoneId ?? zoneAt(d.x, d.y));
  return out.sort((a, b) => (a.placedAt || 0) - (b.placedAt || 0) || cmp(a.id, b.id));
}

function fieldOf(s: GameState): Field {
  if (s.territory && s.territory.version < 2) migrateTerritoryV2(s);
  if (s.territory && !s.territory.gateLobesV1) migrateGateLobes(s);
  const old = fields.get(s);
  const alliances = s.territory?.alliances;
  const gateSig = gateFieldSig(s);
  const landmarkSig = landmarkFieldSig(s);
  if (old) {
    let i = 0, same = old.gateSig === gateSig && old.landmarkSig === landmarkSig && old.allianceCount === (alliances?.length ?? 0) && old.dockSig === objectivesSig(s);
    if (same && alliances) {
      outer: for (const a of alliances) {
        for (const st of a.structures) {
          const p = old.snaps[i++];
          if (!p || p.ref !== st || p.key !== a.allianceKey || p.ownKey !== st.allianceKey || p.x !== st.x || p.y !== st.y ||
              p.zone !== st.zone || p.kind !== st.kind || p.live !== projects(st) || p.gate !== (st.linkedGateId ?? null) ||
              p.id !== st.id || p.placedAt !== st.placedAt) { same = false; break outer; }
        }
      }
    }
    if (same && i === old.snaps.length) return old;
  }
  const objectives: { x: number; y: number }[] = [];
  for (const l of landmarksOf(s)) objectives.push({ x: l.x, y: l.y });
  for (const d of s.trade?.docks ?? []) objectives.push({ x: d.x, y: d.y });
  ensureGateShapes(s);
  const gateRings: Claim[] = gateTerritoryNodes(s).map((st) => ({ st, key: st.allianceKey, rank: 0 }));
  const landmarkRings: Claim[] = landmarkTerritoryNodes(s).map((st) => ({ st, key: st.allianceKey, rank: 0 }));
  const f: Field = { gateSig, gateRings, landmarkRings, landmarkSig, dockSig: objectivesSig(s), snaps: [], allianceCount: alliances?.length ?? 0, claims: [], buckets: [], objectives, multi: false, links: new Map(), conn: new Map(), present: new Set() };
  let first: string | null = null;
  for (const a of alliances ?? []) {
    for (const st of a.structures) {
      f.present.add(st);
      f.snaps.push({ ref: st, id: st.id, key: a.allianceKey, ownKey: st.allianceKey, kind: st.kind, x: st.x, y: st.y, zone: st.zone, live: projects(st), gate: st.linkedGateId ?? null, placedAt: st.placedAt });
      if (!projects(st)) continue;
      f.claims.push({ st, key: a.allianceKey, rank: 0 });
      if (first === null) first = a.allianceKey;
      else if (first !== a.allianceKey) f.multi = true;
    }
  }
  for (const c of [...gateRings, ...landmarkRings]) {
    f.claims.push(c);
    if (first === null) first = c.key;
    else if (first !== c.key) f.multi = true;
  }
  f.neutralGates = gatesOf(s).filter((g) => g.owner === null || !isAllianceKey(s, holdingAllianceKey(s, g)));
  f.claims.sort(claimOrder);
  f.buckets = new Array(BW * BH);
  f.claims.forEach((c, i) => {
    c.rank = i;
    const r = territoryExtent(c.st);
    const x0 = Math.max(0, Math.floor((c.st.x - r) / BUCKET)), x1 = Math.min(BW - 1, Math.floor((c.st.x + r) / BUCKET));
    const y0 = Math.max(0, Math.floor((c.st.y - r) / BUCKET)), y1 = Math.min(BH - 1, Math.floor((c.st.y + r) / BUCKET));
    for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) {
      const k = by * BW + bx;
      (f.buckets[k] ??= []).push(c);
    }
  });
  fields.set(s, f);
  return f;
}

/** Identity of the cached territory state; changes whenever structures change. */
export function territoryVersion(s: GameState): object {
  return fieldOf(s);
}

function claimsAt(f: Field, x: number, y: number): Claim[] {
  if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) return f.buckets[Math.floor(y / BUCKET) * BW + Math.floor(x / BUCKET)] ?? EMPTY_CLAIMS;
  return f.claims;
}

function covers(st: TerritoryStructure, x: number, y: number, zone: number): boolean {
  if (st.gateRing) {
    return insideGateShape(st, x, y, zone);
  } else if (st.zone !== undefined && st.zone !== zone) return false;
  const dx = st.x - x, dy = st.y - y, r = radiusOf(st);
  return dx * dx + dy * dy <= r * r;
}

/**
 * All standing structures decide ownership, including disconnected ones until they crumble.
 * This keeps ownership independent of connectivity, so links cannot oscillate.
 */
/** True when (x, y) lies inside the neutral contested ring around any Gate or Landmark. */
export function inObjectiveNeutralRing(s: GameState, x: number, y: number): boolean {
  const f = fieldOf(s);
  return !gateClaimAt(f, x, y) && !(f.landmarkRings.length && landmarkClaimAt(f, x, y)) && inFieldNeutralRing(f, x, y);
}

/** Visible extent of one gate's own ring, excluding landmarks' and Docks' neutral rings and territory preserved for others. */
export function gateTerritoryVisibleAt(s: GameState, g: Gate, x: number, y: number): boolean {
  const f = fieldOf(s);
  if (!insideGateShape(g, x, y, zoneAt(x, y))) return false;
  if (!outerGateArea(g, x, y)) return true;
  return !objectiveRingAt(f, x, y);
}

function objectiveRingAt(f: Field, x: number, y: number): boolean {
  const r2 = OBJECTIVE_NEUTRAL_RADIUS * OBJECTIVE_NEUTRAL_RADIUS;
  for (let i = 0; i < f.objectives.length; i++) {
    const o = f.objectives[i];
    const dx = o.x - x, dy = o.y - y;
    if (dx * dx + dy * dy < r2) return true;
  }
  return false;
}

/** Captured Docks and Shrines claim their own formerly neutral centre; outer areas keep earlier rival land. */
function landmarkClaimAt(f: Field, x: number, y: number): Claim | null {
  let outer: Claim | null = null;
  for (const c of f.landmarkRings) {
    const dx = c.st.x - x, dy = c.st.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 > LANDMARK_TERRITORY_RADIUS * LANDMARK_TERRITORY_RADIUS) continue;
    const z = zoneAt(x, y);
    if (c.st.zone !== z) continue;
    if (d2 < OBJECTIVE_NEUTRAL_RADIUS * OBJECTIVE_NEUTRAL_RADIUS) return c;
    if (!outer && !objectiveRingAt(f, x, y) && !inFieldNeutralRing(f, x, y) && !preservedUnderGate(f, c, x, y, z)) outer = c;
  }
  return outer;
}

function normalCovers(st: TerritoryStructure, x: number, y: number, zone: number): boolean {
  if (st.gateRing || st.landmarkRing) return false;
  if (st.zone !== undefined && st.zone !== zone) return false;
  const dx = st.x - x, dy = st.y - y;
  const r = st.kind === 'fortress' ? FORTRESS_RADIUS : WATCHPOST_RADIUS;
  return dx * dx + dy * dy <= r * r;
}

function outerGateArea(g: { x: number; y: number }, x: number, y: number): boolean {
  return (g.x - x) ** 2 + (g.y - y) ** 2 > GATE_TERRITORY_RADIUS * GATE_TERRITORY_RADIUS;
}

/** Lobes leave earlier rival territory intact rather than cutting through it. */
function preservedUnderGate(f: Field, gate: Claim, x: number, y: number, zone: number): boolean {
  const list = claimsAt(f, x, y);
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c.key === gate.key || !normalCovers(c.st, x, y, zone)) continue;
    if (c.st.beforeGateLobes || (c.st.placedAt || 0) < (gate.st.placedAt || 0)) return true;
  }
  return false;
}

function gateClaimAt(f: Field, x: number, y: number): Claim | null {
  for (const c of f.gateRings) {
    const dx = c.st.x - x, dy = c.st.y - y;
    const extent = territoryExtent(c.st);
    if (dx * dx + dy * dy <= extent * extent) {
      const z = zoneAt(x, y);
      if (!insideGateShape(c.st, x, y, z)) continue;
      if (outerGateArea(c.st, x, y) && (objectiveRingAt(f, x, y) || preservedUnderGate(f, c, x, y, z))) continue;
      return c;
    }
  }
  return null;
}

function inFieldNeutralRing(f: Field, x: number, y: number, extra?: TerritoryStructure): boolean {
  if (objectiveRingAt(f, x, y)) return true;
  if (f.neutralGates) for (const g of f.neutralGates) {
    const dx = g.x - x, dy = g.y - y;
    const extent = gateShape(g).extent;
    if (dx * dx + dy * dy > extent * extent) continue;
    const z = zoneAt(x, y);
    if (!insideGateShape(g, x, y, z)) continue;
    if (!outerGateArea(g, x, y)) return true;
    // The extended neutral lobe does not erase territory already projected by alliances.
    const list = claimsAt(f, x, y);
    let occupied = !!extra && normalCovers(extra, x, y, z);
    for (let i = 0; i < list.length && !occupied; i++) occupied = normalCovers(list[i].st, x, y, z);
    if (!occupied) return true;
  }
  return false;
}

function winnerAt(f: Field, x: number, y: number, extra?: TerritoryStructure): Claim | null {
  const gate = gateClaimAt(f, x, y);
  if (gate) return gate;
  if (f.landmarkRings.length) {
    const landmark = landmarkClaimAt(f, x, y);
    if (landmark) return landmark;
  }
  if (inFieldNeutralRing(f, x, y, extra)) return null;
  return normalWinnerAt(f, x, y, extra);
}

function normalWinnerAt(f: Field, x: number, y: number, extra?: TerritoryStructure): Claim | null {
  const list = claimsAt(f, x, y);
  if (!list.length && !extra) return null;
  const zone = zoneAt(x, y);
  let best: Claim | null = null, bestScore = Infinity;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const st = c.st;
    if (st.gateRing || st.landmarkRing) continue;
    if (st.zone !== undefined && st.zone !== zone) continue;
    const dx = st.x - x, dy = st.y - y;
    const r = st.kind === 'fortress' ? FORTRESS_RADIUS : WATCHPOST_RADIUS;
    const d2 = dx * dx + dy * dy;
    if (d2 > r * r) continue;
    const score = Math.sqrt(d2) / r;
    if (score < bestScore) { best = c; bestScore = score; }
  }
  if (extra && covers(extra, x, y, zone)) {
    const score = territoryScore(extra, x, y);
    if (!best || score < bestScore) return { st: extra, key: extra.allianceKey, rank: Infinity };
  }
  return best;
}

/** The single alliance owning (x, y), or null. Shared by the simulation and the map. */
export function territoryOwnerAt(s: GameState, x: number, y: number, extra?: TerritoryStructure): string | null {
  if (!s.territory && !extra) return null;
  return winnerAt(fieldOf(s), x, y, extra)?.key ?? null;
}

/** Snapshot sampler for drawing:  -1 = unclaimed, otherwise alliance index * 2 + (0 connected, 1 disconnected). */
export function territorySampler(s: GameState, extra?: TerritoryStructure, previewOnly = false): (x: number, y: number) => number {
  const f = fieldOf(s);
  const index = new Map<string, number>();
  (s.territory?.alliances ?? []).forEach((a, i) => { if (!index.has(a.allianceKey)) index.set(a.allianceKey, i); });
  if (previewOnly && extra) {
    return (x, y) => {
      const zone = zoneAt(x, y);
      return covers(extra, x, y, zone) && winnerAt(f, x, y, extra)?.key === extra.allianceKey ? 0 : -1;
    };
  }
  const conn = new Map<string, { ids: Set<string>; list: TerritoryStructure[] }>();
  for (const key of index.keys()) conn.set(key, { ids: connectivityOf(s, key).connected, list: connectedStructures(s, key) });
  return (x, y) => {
    const w = winnerAt(f, x, y, extra);
    if (!w) return -1;
    const i = index.get(w.key);
    if (i === undefined) return -1;
    const c = conn.get(w.key)!;
    if (c.ids.has(w.st.id)) return i * 2;
    const zone = zoneAt(x, y);
    for (const st of c.list) if (covers(st, x, y, zone)) return i * 2;
    return i * 2 + 1;
  };
}

/** Visual blending radius; affects only the drawn union of friendly gates and structures. */
export const TERRITORY_JOIN_RADIUS = 160;

/** Map-only sampler: every area of one owner, including its captured gates, is one region. */
export function territoryVisualSampler(s: GameState, keys: readonly string[]): (x: number, y: number) => number {
  const f = fieldOf(s);
  const index = new Map<string, number>();
  keys.forEach((key, i) => { if (!index.has(key)) index.set(key, i); });
  type Part = { st: TerritoryStructure; label: number };
  const connected = new Map<string, Set<string>>();
  for (const key of index.keys()) connected.set(key, connectivityOf(s, key).connected);
  const coloredGates = new Map<string, TerritoryStructure[]>();
  const derived = f.landmarkRings.length ? [...f.gateRings, ...f.landmarkRings] : f.gateRings;
  for (const c of derived) {
    const list = coloredGates.get(c.key);
    if (list) list.push(c.st); else coloredGates.set(c.key, [c.st]);
  }
  const joins = new Map<number, Part[]>();
  const shapeCache = new Map<TerritoryStructure, ReturnType<typeof gateShape>>();
  if (derived.length) {
    for (const c of f.claims) {
      const i = index.get(c.key);
      const gates = coloredGates.get(c.key);
      if (i === undefined || !gates) continue;
      const isDerived = !!(c.st.gateRing || c.st.landmarkRing);
      if (!isDerived && !connected.get(c.key)!.has(c.st.id)) continue;
      const r = territoryExtent(c.st);
      // Include only structures close enough to blend with one of this owner's gates.
      if (!isDerived && !gates.some((g) => Math.hypot(g.x - c.st.x, g.y - c.st.y) <= territoryExtent(g) + r + TERRITORY_JOIN_RADIUS)) continue;
      if (c.st.gateRing) shapeCache.set(c.st, gateShape(c.st));
      const reach = r + TERRITORY_JOIN_RADIUS;
      const x0 = Math.max(0, Math.floor((c.st.x - reach) / BUCKET)), x1 = Math.min(BW - 1, Math.floor((c.st.x + reach) / BUCKET));
      const y0 = Math.max(0, Math.floor((c.st.y - reach) / BUCKET)), y1 = Math.min(BH - 1, Math.floor((c.st.y + reach) / BUCKET));
      for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) {
        const k = by * BW + bx;
        let list = joins.get(k);
        if (!list) { list = []; joins.set(k, list); }
        list.push({ st: c.st, label: i * 2 });
      }
    }
  }
  // Only buckets containing both a gate and friendly structures can contain a blended join.
  for (const [k, list] of joins) {
    const gateLabels = new Set<number>(), normalLabels = new Set<number>();
    for (const p of list) (p.st.gateRing || p.st.landmarkRing ? gateLabels : normalLabels).add(p.label);
    const useful = new Set([...gateLabels].filter((l) => normalLabels.has(l)));
    // Captured Docks and Shrines also blend with friendly captured gates and other Docks or Shrines.
    for (const p of list) if (p.st.landmarkRing && list.filter((q) => q.label === p.label).length > 1) useful.add(p.label);
    if (!useful.size) joins.delete(k);
    else joins.set(k, list.filter((p) => useful.has(p.label)));
  }
  const groups = new Map<number, { gate: number; normal: number }>();
  const conn = new Map<string, TerritoryStructure[]>();
  for (const key of index.keys()) {
    const list = connectedStructures(s, key);
    conn.set(key, [...list, ...(coloredGates.get(key) ?? [])]);
  }
  return (x, y) => {
    const w = winnerAt(f, x, y);
    if (w) {
      const i = index.get(w.key);
      if (i === undefined) return -1;
      if (w.st.gateRing || w.st.landmarkRing || connected.get(w.key)!.has(w.st.id)) return i * 2;
      const zone = zoneAt(x, y);
      for (const st of conn.get(w.key)!) if (covers(st, x, y, zone)) return i * 2;
      return i * 2 + 1;
    }
    if (!joins.size || x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return -1;
    const parts = joins.get(Math.floor(y / BUCKET) * BW + Math.floor(x / BUCKET));
    if (!parts) return -1;
    groups.clear();
    const zone = zoneAt(x, y);
    // Circle distances are cheap; evaluate the more expensive gate shapes only near a friendly circle.
    for (const p of parts) {
      const st = p.st;
      if (st.gateRing || st.landmarkRing || (st.zone !== undefined && st.zone !== zone)) continue;
      const dx = x - st.x, dy = y - st.y;
      const r = radiusOf(st), reach = r + TERRITORY_JOIN_RADIUS;
      const d2 = dx * dx + dy * dy;
      if (d2 >= reach * reach) continue;
      const d = Math.sqrt(d2) - r;
      const g = groups.get(p.label);
      if (g) g.normal = Math.min(g.normal, d);
      else groups.set(p.label, { gate: Infinity, normal: d });
    }
    // Blend between captured Docks/Shrines and other friendly territory, never a single region with itself.
    let landmarkBest = -1, landmarkBestD = Infinity;
    if (f.landmarkRings.length) {
      const blendDistance = (st: TerritoryStructure): number => {
        if (st.gateRing) {
          const sh = shapeCache.get(st)!;
          if (zone !== sh.a && zone !== sh.b) return Infinity;
          return Math.min(gateSideDistance(sh.sides[0], x, y), gateSideDistance(sh.sides[1], x, y));
        }
        if (st.zone !== undefined && st.zone !== zone) return Infinity;
        return Math.hypot(x - st.x, y - st.y) - radiusOf(st);
      };
      for (let i = 0; i < parts.length; i++) {
        const a = parts[i];
        if (!a.st.landmarkRing) continue;
        const da = blendDistance(a.st);
        if (da > TERRITORY_JOIN_RADIUS * 0.25) continue;
        for (let j = 0; j < parts.length; j++) {
          if (i === j) continue;
          const b = parts[j];
          if (b.label !== a.label || (b.st.landmarkRing && j < i)) continue;
          const db = blendDistance(b.st);
          if (db > TERRITORY_JOIN_RADIUS * 0.25) continue;
          const h = Math.max(TERRITORY_JOIN_RADIUS - Math.abs(da - db), 0) / TERRITORY_JOIN_RADIUS;
          const d = Math.min(da, db) - h * h * TERRITORY_JOIN_RADIUS * 0.25;
          if (d <= 0 && d < landmarkBestD) { landmarkBest = a.label; landmarkBestD = d; }
        }
      }
    }
    if (!groups.size && landmarkBest < 0) return -1;
    for (const p of parts) {
      const st = p.st;
      if (!st.gateRing) continue;
      const g = groups.get(p.label);
      if (!g) continue;
      // A blend can only fill a point within a quarter of the blending radius of both shapes.
      if (g.normal > TERRITORY_JOIN_RADIUS * 0.25) continue;
      const sh = shapeCache.get(st)!;
      if (zone !== sh.a && zone !== sh.b) continue;
      const d = Math.min(gateSideDistance(sh.sides[0], x, y), gateSideDistance(sh.sides[1], x, y));
      g.gate = Math.min(g.gate, d);
    }
    let best = -1, bestD = Infinity;
    for (const [label, g] of groups) {
      if (!Number.isFinite(g.gate) || !Number.isFinite(g.normal)) continue;
      const h = Math.max(TERRITORY_JOIN_RADIUS - Math.abs(g.gate - g.normal), 0) / TERRITORY_JOIN_RADIUS;
      const d = Math.min(g.gate, g.normal) - h * h * TERRITORY_JOIN_RADIUS * 0.25;
      if (d <= 0 && d < bestD) { best = label; bestD = d; }
    }
    if (landmarkBest >= 0 && landmarkBestD < bestD) { best = landmarkBest; bestD = landmarkBestD; }
    if (best < 0) return -1;
    if (inFieldNeutralRing(f, x, y)) return -1;
    // Keep independent neutral gate regions visually distinct.
    for (const g of f.neutralGates ?? []) {
      const dx = x - g.x, dy = y - g.y;
      if (dx * dx + dy * dy <= gateShape(g).extent ** 2 && insideGateShape(g, x, y, zone)) return -1;
    }
    return best;
  };
}

export function rivalTerritoryReason(s: GameState, key: string, x: number, y: number): string | null {
  const owner = territoryOwnerAt(s, x, y);
  const rounded = territoryOwnerAt(s, Math.round(x), Math.round(y));
  if ((owner !== null && owner !== key) || (rounded !== null && rounded !== key))
    return 'This spot is inside another alliance\'s territory — build on your own or unclaimed land.';
  return null;
}

/** Hypothetical completed structure used to preview a placement. */
export function previewStructure(key: string, kind: StructureKind, x: number, y: number): TerritoryStructure {
  x = Math.round(x); y = Math.round(y);
  return {
    id: '__preview', allianceKey: key, kind, x, y, zone: zoneAt(x, y), status: 'intact', buildStartedAt: 0, buildEndsAt: 0,
    builders: [], garrison: {}, garrisonBy: [], burnEndsAt: null, burnStartedAt: null, disconnectedAt: null, footholdUntil: null, linkedGateId: null, cost: zeroT(), placedAt: 0,
  };
}
/** Whether two structures of the same alliance link (circle overlap not cut by a rival, or across a gate the alliance holds). */
export function structuresLink(s: GameState, a: TerritoryStructure, b: TerritoryStructure): boolean {
  return linkWith(s, a, b);
}

function rivalSeparates(f: Field, a: TerritoryStructure, b: TerritoryStructure, extra?: TerritoryStructure): boolean {
  if (!f.multi && !extra) return false;
  if (extra && !f.multi && f.claims.every((c) => c.key === a.allianceKey)) return false;

  // Canonical direction keeps the result symmetric.
  if (a.x > b.x || (a.x === b.x && a.y > b.y)) { const t = a; a = b; b = t; }
  const key = a.allianceKey;
  const d = dist(a.x, a.y, b.x, b.y);
  if (d === 0) return false;

  let relevant = false;
  for (const c of f.claims) {
    if (c.key === key) continue;
    const rr = territoryExtent(c.st);
    if (dist(c.st.x, c.st.y, a.x, a.y) <= territoryExtent(a) + rr || dist(c.st.x, c.st.y, b.x, b.y) <= territoryExtent(b) + rr) { relevant = true; break; }
  }
  if (!relevant) return false;

  const blocked = (x: number, y: number): boolean => {
    const w = winnerAt(f, x, y, extra);
    return !!w && w.key !== key;
  };
  const steps = Math.max(2, Math.ceil(d / 24));
  let cut = false;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (blocked(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) { cut = true; break; }
  }
  if (!cut) return false;
  if (blocked(a.x, a.y) || blocked(b.x, b.y)) return true;

  // The straight line is blocked; keep the link if friendly land still offers a way around.
  const G = 40;
  const minX = Math.floor((Math.min(a.x - territoryExtent(a), b.x - territoryExtent(b))) / G) * G;
  const minY = Math.floor((Math.min(a.y - territoryExtent(a), b.y - territoryExtent(b))) / G) * G;
  const maxX = Math.max(a.x + territoryExtent(a), b.x + territoryExtent(b));
  const maxY = Math.max(a.y + territoryExtent(a), b.y + territoryExtent(b));
  const w = Math.ceil((maxX - minX) / G) + 1;
  const h = Math.ceil((maxY - minY) / G) + 1;
  const state = new Int8Array(w * h); // 0 unknown, 1 open, -1 closed
  const seen = new Uint8Array(w * h);
  const ra2 = radiusOf(a) ** 2, rb2 = radiusOf(b) ** 2;
  const open = (i: number): boolean => {
    if (state[i] !== 0) return state[i] === 1;
    const x = minX + (i % w) * G, y = minY + Math.floor(i / w) * G;
    const inside = (a.gateRing ? territoryDistance(a, x, y) <= 0 : (x - a.x) ** 2 + (y - a.y) ** 2 <= ra2)
      || (b.gateRing ? territoryDistance(b, x, y) <= 0 : (x - b.x) ** 2 + (y - b.y) ** 2 <= rb2);
    let ok = false;
    if (inside) {
      const win = winnerAt(f, x, y, extra);
      ok = !!win && win.key === key;
    }
    state[i] = ok ? 1 : -1;
    return ok;
  };
  const near = (p: Point): number[] => {
    const out: number[] = [];
    const cx = Math.round((p.x - minX) / G), cy = Math.round((p.y - minY) / G);
    for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = y * w + x;
      if (!open(i)) continue;
      const mx = (p.x + minX + x * G) / 2, my = (p.y + minY + y * G) / 2;
      if (!blocked(mx, my)) out.push(i);
    }
    return out;
  };
  const targets = new Set(near(b));
  const queue = near(a);
  for (const i of queue) seen[i] = 1;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    if (targets.has(i)) return false;
    const x = i % w, y = Math.floor(i / w);
    for (let k = 0; k < 4; k++) {
      const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0);
      const ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (seen[j]) continue;
      if (!open(j)) { seen[j] = 1; continue; }
      if (blocked(minX + (x + nx) * G / 2, minY + (y + ny) * G / 2)) continue;
      seen[j] = 1;
      queue.push(j);
    }
  }
  return true;
}

function linkWith(s: GameState, a: TerritoryStructure, b: TerritoryStructure, extra?: TerritoryStructure): boolean {
  if (a.allianceKey !== b.allianceKey) return false;
  if (a.landmarkRing || b.landmarkRing) {
    // Captured Docks and Shrines link on touching or overlapping territory, like captured gates.
    const l = a.landmarkRing ? a : b;
    const o = l === a ? b : a;
    if (o.gateRing ? l.zone !== o.gateRing.a && l.zone !== o.gateRing.b : l.zone !== o.zone) return false;
    if (dist(a.x, a.y, b.x, b.y) > territoryExtent(a) + territoryExtent(b)) return false;
    if (territoryStructuresGap(a, b) > 0) return false;
    return !rivalSeparates(fieldOf(s), a, b, extra);
  }
  if (a.gateRing || b.gateRing) {
    const d = dist(a.x, a.y, b.x, b.y);
    if (a.gateRing && b.preservedGateLinks?.includes(a.gateRing.id)) return true;
    if (b.gateRing && a.preservedGateLinks?.includes(b.gateRing.id)) return true;
    const gap = d > territoryExtent(a) + territoryExtent(b) ? Infinity : territoryStructuresGap(a, b);
    const legacy = a.legacyLink || b.legacyLink;
    // Structures must stand outside gate territory and link by touching or overlapping its edge.
    const linked = gap <= 0;
    const grandfathered = !(a.gateRing && b.gateRing) && ((a.gateRing && b.beforeGateLobes) || (b.gateRing && a.beforeGateLobes));
    const other = a.gateRing ? b : a;
    const keepPrevious = grandfathered && d <= GATE_TERRITORY_RADIUS + radiusOf(other) - (legacy ? 0 : LINK_OVERLAP);
    if (!linked && !keepPrevious) return false;
    if (!a.gateRing && a.zone !== b.gateRing!.a && a.zone !== b.gateRing!.b) return false;
    if (!b.gateRing && b.zone !== a.gateRing!.a && b.zone !== a.gateRing!.b) return false;
    return !rivalSeparates(fieldOf(s), a, b, extra);
  }
  const maxDist = (a.legacyLink && b.legacyLink)
    ? Math.max(radiusOf(a) + radiusOf(b) - LINK_OVERLAP, legacyRadiusOf(a) + legacyRadiusOf(b) - LEGACY_LINK_OVERLAP)
    : radiusOf(a) + radiusOf(b) - LINK_OVERLAP;
  if (dist(a.x, a.y, b.x, b.y) <= maxDist) {
    const f = fieldOf(s);
    if (extra) {
      if (!rivalSeparates(f, a, b, extra)) return true;
    } else {
      let m = f.links.get(a);
      if (!m) { m = new Map(); f.links.set(a, m); }
      let cut = m.get(b);
      if (cut === undefined) {
        cut = rivalSeparates(f, a, b);
        if (f.present.has(a) && f.present.has(b)) m.set(b, cut);
      }
      if (!cut) return true;
    }
  }
  return false;
}

export interface Connectivity { connected: Set<string>; fortress: TerritoryStructure | null }

/** Signature of gate ownership / alliance membership, which also decides links. */
function connectivitySig(s: GameState): string {
  let sig = '';
  for (const g of gatesOf(s)) if (g.owner !== null) sig += g.id + ':' + g.owner + ':' + (holdingAllianceKey(s, g) ?? '') + ';';
  return sig;
}

/** BFS from the alliance's standing Fortress (memoised until structures or gate ownership change). */
export function connectivityOf(s: GameState, key: string): Connectivity {
  const a = allianceTerritory(s, key);
  if (a) {
    const sig = connectivitySig(s);
    const m = fieldOf(s).conn;
    const hit = m.get(key);
    if (hit && hit.sig === sig) return hit.result;
    const result = connectivityOfUncached(s, key);
    m.set(key, { sig, result });
    return result;
  }
  return connectivityOfUncached(s, key);
}

function connectivityOfUncached(s: GameState, key: string): Connectivity {
  const a = allianceTerritory(s, key);
  const connected = new Set<string>();
  if (!a) return { connected, fortress: null };
  const fort = a.structures.find((x) => x.kind === 'fortress') ?? null;
  if (!fort || !projects(fort)) return { connected, fortress: fort };
  const f = fieldOf(s);
  const live = [...a.structures.filter(projects), ...[...f.gateRings, ...f.landmarkRings].map((c) => c.st).filter((g) => g.allianceKey === a.allianceKey && isAllianceKey(s, a.allianceKey))];
  connected.add(fort.id);
  const queue = [fort];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    for (const o of live) {
      if (connected.has(o.id)) continue;
      if (structuresLink(s, cur, o)) { connected.add(o.id); queue.push(o); }
    }
  }
  return { connected, fortress: fort };
}

export function isConnected(s: GameState, st: TerritoryStructure): boolean {
  return connectivityOf(s, st.allianceKey).connected.has(st.id);
}

export function connectedStructures(s: GameState, key: string): TerritoryStructure[] {
  const a = allianceTerritory(s, key);
  if (!a) return [];
  const c = connectivityOf(s, key).connected;
  return a.structures.filter((x) => c.has(x.id));
}

/** Connected physical structures plus captured gates that carry the alliance network. */
export function connectedTerritoryNodes(s: GameState, key: string): TerritoryStructure[] {
  const real = connectedStructures(s, key);
  if (!real.length) return real;
  const c = connectivityOf(s, key).connected;
  const f = fieldOf(s);
  return [...real, ...[...f.gateRings, ...f.landmarkRings].map((x) => x.st).filter((g) => g.allianceKey === key && c.has(g.id))];
}

/** True if (x, y) lies inside the alliance's connected territory. */
export function inConnectedTerritory(s: GameState, key: string | null, x: number, y: number): boolean {
  if (!key || !s.territory) return false;
  const w = winnerAt(fieldOf(s), x, y);
  if (!w || w.key !== key) return false;
  if (connectivityOf(s, key).connected.has(w.st.id)) return true;
  const zone = zoneAt(x, y);
  for (const st of connectedTerritoryNodes(s, key)) if (covers(st, x, y, zone)) return true;
  return false;
}

export function inOwnerTerritory(s: GameState, owner: string, x: number, y: number): boolean {
  return inConnectedTerritory(s, allianceKeyOf(s, owner), x, y);
}

/** Distance from the alliance's connected territory edge to a point (negative = inside). Infinity if no connected territory. */
export function territoryGapTo(s: GameState, key: string, x: number, y: number): number {
  let best = Infinity;
  for (const st of connectedTerritoryNodes(s, key)) best = Math.min(best, territoryDistance(st, x, y));
  return best;
}

/**
 * Local gate/landmark assault eligibility: a connected structure must reach within TARGET_ATTACH_RANGE
 * of the target AND have an unblocked local approach to the edge of the target's neutral ring
 * (not cut off by a rival alliance's territory).
 */
export function isTerritoryTouchingTarget(s: GameState, key: string | null, x: number, y: number): boolean {
  if (!key) return false;
  const f = fieldOf(s);
  for (const st of connectedTerritoryNodes(s, key)) {
    const d = dist(st.x, st.y, x, y);
    if (st.gateRing ? gateShapeDistance(st, x, y) > TARGET_ATTACH_RANGE : d > radiusOf(st) + TARGET_ATTACH_RANGE) continue;
    // Check approach from the structure to the outer edge of the objective's neutral ring.
    const edgeDist = Math.min(d, OBJECTIVE_NEUTRAL_RADIUS + 8);
    const stopFrac = d > 0 ? Math.max(0, (d - edgeDist) / d) : 0;
    let blocked = false;
    for (let i = 1; i <= 4; i++) {
      const t = (stopFrac * i) / 4;
      const w = winnerAt(f, st.x + (x - st.x) * t, st.y + (y - st.y) * t);
      if (w && w.key !== key) { blocked = true; break; }
    }
    if (!blocked) return true;
  }
  return false;
}

/** Whether the owner's connected territory touches a particular gate's ring. */
export function isTerritoryTouchingGate(s: GameState, key: string | null, g: Gate): boolean {
  if (!key) return false;
  for (const st of connectedTerritoryNodes(s, key)) {
    if (st.gateRing?.id === g.id) continue;
    if (!st.gateRing && st.zone !== g.a && st.zone !== g.b) continue;
    const gap = st.gateRing ? gateShapesDistance(st, g) : circleToGateShape(g, st.x, st.y, radiusOf(st), st.zone);
    if (gap <= 0) return true;
  }
  return false;
}

/** Landmark income and Dock tariffs require a real alliance and a connection to its territory. Landmark buffs do not. */
export function holdingBenefitsActive(s: GameState, owner: string | null, x: number, y: number, holding?: { owner: string | null; allianceHolder?: string | null }): boolean {
  if (owner === null) return false;
  const key = holding ? holdingAllianceKey(s, holding) : allianceKeyOf(s, owner);
  if (!key || !isAllianceKey(s, key)) return false;
  return isTerritoryTouchingTarget(s, key, x, y);
}

export function holdingBenefitStatus(s: GameState, h: { owner: string | null; x: number; y: number }, landmark = false): string | null {
  if (h.owner === null) return null;
  if (holdingBenefitsActive(s, h.owner, h.x, h.y, h)) return 'Connected · alliance benefits active';
  if (!isAllianceKey(s, holdingAllianceKey(s, h))) return landmark ? 'No alliance · no treasury income (buffs active for holder only)' : 'No alliance · no treasury income';
  return landmark ? 'Disconnected · no treasury income (buffs still active)' : 'Disconnected · no treasury income';
}

/**
 * Shrines, other landmarks and Docks may be attacked without connecting Watchposts; cross-zone routes are checked separately.
 * A gate may be attacked by any alliance whose connected territory touches that gate's ring.
 */
export function territoryAssaultBlock(s: GameState, owner: string, targetId: string): string | null {
  const g = gatesOf(s).find((x) => x.id === targetId);
  if (!g) return null;
  const key = allianceKeyOf(s, owner);
  if (!key || !isAllianceKey(s, key)) return 'Join or found an alliance and extend its territory to this gate before assaulting it.';
  if (g.owner !== null && holdingAllianceKey(s, g) === key) return null;
  if (isTerritoryTouchingGate(s, key, g)) return null;
  return "Your alliance's connected territory must touch this gate's territory ring before it can be assaulted. Extend Frontier Watchposts toward it first.";
}

/** Territory status text for a gate from the player's point of view. */
export function gateTerritoryStatus(s: GameState, gateId: string): { touching: boolean; label: string | null } {
  const g = gatesOf(s).find((x) => x.id === gateId);
  if (!g) return { touching: false, label: null };
  const key = allianceKeyOf(s, 'player');
  if (!isAllianceKey(s, key)) return { touching: false, label: 'Join or found an alliance to assault this gate' };
  if (g.owner !== null && holdingAllianceKey(s, g) === key) return { touching: true, label: null };
  const touching = isTerritoryTouchingGate(s, key, g);
  return { touching, label: touching ? 'Territory touches gate — Ready to Assault' : 'Extend territory to this gate ring to assault it' };
}

// ---------- placement ----------
export type PlaceCheck = { ok: true } | { ok: false; reason: string };

export function structureTerrainReason(x: number, y: number): string | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 'Pick a spot on the map.';
  const e = MAP_EDGE_MARGIN.other;
  if (x < e || y < e || x > MAP_W - e || y > MAP_H - e) return 'Too close to the edge of the kingdom.';
  if (maskBlockedAt(x, y) || isWaterAt(x, y) || inStreamWater(x, y) || footprintOnBlocked(x, y, 'other')) return 'Structures must stand on open land, clear of mountains, water and barriers.';
  return null;
}

function clearOfCastles(s: GameState, x: number, y: number): boolean {
  return !s.towns.some((t) => dist(t.x, t.y, x, y) < CASTLE_STRUCTURE_CLEARANCE);
}

/** No new alliance structure may stand in any gate's corridor or lobes, whether the gate is neutral or held. */
export function gateTerritoryPlacementReason(s: GameState, x: number, y: number): string | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  ensureGateShapes(s);
  const rx = Math.round(x), ry = Math.round(y);
  const z = zoneAt(x, y), rz = zoneAt(rx, ry);
  for (const g of gatesOf(s)) {
    if (insideGateShape(g, x, y, z) || insideGateShape(g, rx, ry, rz)) return "Can't build inside gate territory.";
  }
  return null;
}

function clearOfTargets(s: GameState, x: number, y: number): string | null {
  const gateTerritory = gateTerritoryPlacementReason(s, x, y);
  if (gateTerritory) return gateTerritory;
  for (const g of gatesOf(s)) if (dist(g.x, g.y, x, y) < GATE_STRUCTURE_CLEARANCE) return 'Too close to a Mountain Pass Gate. Move a bit further away.';
  for (const l of landmarksOf(s)) if (dist(l.x, l.y, x, y) < STRUCTURE_CLEARANCE) return 'Too close to a landmark. Move a bit further away.';
  for (const d of s.trade?.docks ?? []) if (dist(d.x, d.y, x, y) < STRUCTURE_CLEARANCE) return 'Too close to a Dock. Move a bit further away.';
  return null;
}

function clearOfStructures(s: GameState, x: number, y: number, skipId?: string): boolean {
  // A site where a Fortress is moving to is reserved.
  for (const a of s.territory?.alliances ?? []) {
    const mv = a.fortressMove;
    if (mv && mv.id !== skipId && dist(mv.x, mv.y, x, y) < INTER_STRUCTURE_CLEARANCE) return false;
  }
  return !allStructures(s).some((o) => o.id !== skipId && dist(o.x, o.y, x, y) < INTER_STRUCTURE_CLEARANCE);
}

/** Zones an alliance may build in: zones reachable from its Fortress (or leader) through gates it holds. */
export function allianceAccessibleZones(s: GameState, key: string): Set<number> {
  const a = allianceTerritory(s, key);
  const fort = a?.structures.find((x) => x.kind === 'fortress');
  const anchor = fort ? fort.zone : (() => { const l = leaderOfKey(s, key); return l ? zoneAt(l.x, l.y) : 0; })();
  const rep = membersOfKey(s, key)[0] ?? key;
  const zones = s.kingdom ? reachableZones(s, rep, anchor) : new Set<number>([anchor]);
  // Territory already established in a zone (e.g. a foothold) keeps that zone accessible.
  for (const st of a?.structures ?? []) if (projects(st)) zones.add(st.zone);
  return zones;
}

/** Would a new Watchpost at (x, y) link into the alliance's connected network? */
export function wouldConnect(s: GameState, key: string, x: number, y: number): boolean {
  const conn = connectedTerritoryNodes(s, key);
  if (!conn.length) return false;
  // Structures already in the field were validated unchanged by connectedStructures above.
  const fake = previewStructure(key, 'watchpost', x, y);
  for (const c of conn) if ((c.gateRing || c.landmarkRing) && linkWith(s, c, fake, fake)) return true;
  // Prefer links whose current straight line is clear, then check with the new structure's own claim.
  const f = fieldOf(s);
  const candidates = conn.filter((c) => !c.gateRing && !c.landmarkRing && dist(c.x, c.y, fake.x, fake.y) <= radiusOf(c) + radiusOf(fake) - LINK_OVERLAP);
  candidates.sort((a, b) => dist(a.x, a.y, fake.x, fake.y) - dist(b.x, b.y, fake.x, fake.y));
  for (const c of candidates) if (!rivalSeparates(f, c, fake, fake)) return true;
  return false;
}

function legacyGateLink(s: GameState, a: TerritoryStructure, b: TerritoryStructure): boolean {
  if (a.allianceKey !== b.allianceKey) return false;
  // A foothold is linked across its gate to the alliance's structures on the other side of that gate.
  for (let i = 0; i < 2; i++) {
    const fh = i === 0 ? a : b, other = i === 0 ? b : a;
    if (!fh.linkedGateId) continue;
    const g = gatesOf(s).find((x) => x.id === fh.linkedGateId);
    if (!g || g.owner === null || holdingAllianceKey(s, g) !== a.allianceKey) continue;
    if (other.zone !== fh.zone && (other.zone === g.a || other.zone === g.b)) return true;
  }
  for (const g of gatesOf(s)) {
    if (g.owner === null || holdingAllianceKey(s, g) !== a.allianceKey) continue;
    if (touchesGate(a, g) && touchesGate(b, g)) return true;
  }
  return false;
}

/** Nearest connected structure to (x, y) for drawing the placement connection line. */
export function nearestConnected(s: GameState, key: string, x: number, y: number): TerritoryStructure | null {
  let best: TerritoryStructure | null = null, bd = Infinity;
  for (const c of connectedStructures(s, key)) { const d = dist(c.x, c.y, x, y); if (d < bd) { bd = d; best = c; } }
  return best;
}

/** Gates / landmarks a prospective Watchpost at (x, y) would bring within assault range. */
export function previewReaches(s: GameState, x: number, y: number): { id: string; name: string; kind: 'gate' | 'landmark' | 'dock' }[] {
  const out: { id: string; name: string; kind: 'gate' | 'landmark' | 'dock' }[] = [];
  fieldOf(s);
  const zone = zoneAt(x, y);
  for (const g of gatesOf(s)) if (circleToGateShape(g, x, y, WATCHPOST_RADIUS, zone) <= 0) out.push({ id: g.id, name: g.name, kind: 'gate' });
  for (const l of landmarksOf(s)) if (dist(l.x, l.y, x, y) - WATCHPOST_RADIUS <= TARGET_ATTACH_RANGE) out.push({ id: l.id, name: l.id, kind: 'landmark' });
  for (const d of s.trade?.docks ?? []) if (dist(d.x, d.y, x, y) - WATCHPOST_RADIUS <= TARGET_ATTACH_RANGE) out.push({ id: d.id, name: d.name, kind: 'dock' });
  return out;
}

function actorKey(s: GameState, actor: string): string | null { return allianceKeyOf(s, actor); }

type Bounds = { x0: number; x1: number; y0: number; y1: number };
const NODE_ASPECT: Record<string, number> = { food: 274 / 384, wood: 326 / 384, stone: 334 / 384, gold: 324 / 384 };
const MONSTER_ASPECT: Record<string, number> = {
  dragon: 331 / 384, goblin: 384 / 363, golem: 384 / 282, gryphon: 384 / 372,
  harpy: 347 / 384, lion: 384 / 379, orc: 384 / 333, wyvern: 349 / 384,
};
const MONSTER_SHAPE: Record<string, string> = {
  harpy: 'harpy', gryphon: 'gryphon', apex_skyfang: 'gryphon', dire_lion: 'lion',
  orc_warlord: 'orc', stone_golem: 'golem', apex_ironback: 'golem', emerald_wyvern: 'wyvern',
  crimson_dragon: 'dragon', apex_cinderlord: 'dragon', treant: 'golem', golem: 'golem',
  ghost: 'orc', orc: 'orc', ogre: 'orc', necromancer: 'orc', dragon: 'dragon',
};

/** Conservative overlap check for a resource or monster that is about to spawn or roam to (x, y). */
export function structureOverlapsResource(kind: StructureKind, sx: number, sy: number, x: number, y: number, resource?: object): boolean {
  if (Math.abs(x - sx) > 220 || Math.abs(y - sy) > 320) return false;
  const b = structureBounds(kind, sx, sy);
  const r = resource as Partial<ResourceObject> | undefined;
  if (r && typeof r.kind === 'string' && r.kind in NODE_ASPECT && typeof r.tier === 'number')
    return overlaps(b, x, y, 62 + r.tier * 9, NODE_ASPECT[r.kind]);
  if (r && typeof r.level === 'number' && typeof r.alive === 'boolean') {
    const w = r.boss ? 124 : Math.round(44 + r.level * 4.2);
    return overlaps(b, x, y, w, monsterSpriteRatio(r.kind ?? '', !!r.boss, r.art));
  }
  // Unknown entity: reserve the largest bounds.
  return overlaps(b, x, y, 124, 1.362);
}
interface ResourceObject { kind?: string; tier?: number; level?: number; alive?: boolean; boss?: boolean; art?: string }

function monsterSpriteRatio(kind: string, boss: boolean, art?: string): number {
  let shape = MONSTER_SHAPE[kind];
  if (!shape) {
    if (['goblin_chieftain', 'slime', 'mushroom', 'boar', 'bat', 'goblin', 'spider'].includes(kind)) shape = 'goblin';
    else if (art && art.startsWith('monsters/')) shape = art.slice(9).replace(/\.webp$/, '');
    else shape = boss ? 'dragon' : 'goblin';
  }
  return MONSTER_ASPECT[shape] ?? 1.362;
}

/** Visible sprite bounds of an Alliance Fortress or Frontier Watchpost, as drawn on the map. */
function structureBounds(kind: StructureKind, x: number, y: number): Bounds {
  const w = kind === 'fortress' ? 190 : 104;
  const bottom = w * 0.28, top = bottom - w;
  return kind === 'fortress'
    ? { x0: x - w * 0.491, x1: x + w * 0.491, y0: y + top + w * 0.309, y1: y + top + w * 0.991 }
    : { x0: x - w * 0.269, x1: x + w * 0.269, y0: y + top + w * 0.013, y1: y + top + w * 0.988 };
}
function overlaps(a: Bounds, x: number, y: number, w: number, ratio: number): boolean {
  const h = w * ratio;
  const bottom = y + 0.22 * h - 0.78 * 19;
  const m = 8;
  return a.x0 < x + w / 2 + m && x - w / 2 < a.x1 + m && a.y0 < bottom + m && bottom - h < a.y1 + m;
}

/** Reject alliance structures whose sprite overlaps a visible resource node or monster. */
export function structureResourceReason(s: GameState, kind: StructureKind, x: number, y: number): string | null {
  const boxes = [structureBounds(kind, Math.round(x), Math.round(y))];
  for (const n of s.nodes ?? []) {
    if (n.respawnAt !== null) continue;
    if (overlaps(boxes[0], n.x, n.y, 62 + n.tier * 9, NODE_ASPECT[n.kind] ?? 0.87)) return 'Too close to a resource node.';
  }
  for (const m of s.monsters ?? []) {
    if (!m.alive) continue;
    const w = m.boss ? 124 : Math.round(44 + m.level * 4.2);
    if (overlaps(boxes[0], m.x, m.y, w, monsterSpriteRatio(m.kind, !!m.boss, m.art))) return 'Too close to a monster.';
  }
  return null;
}

/** Full placement validation for a Watchpost (does not check treasury funds). */
export function canPlaceWatchpost(s: GameState, actor: string, x: number, y: number, now: number): PlaceCheck {
  const key = actorKey(s, actor);
  if (!key || !territoryAllianceKeys(s).includes(key)) return { ok: false, reason: 'Found an alliance to build Frontier Watchposts.' };
  const rankBlock = allianceBuildBlock(s, actor);
  if (rankBlock) return { ok: false, reason: rankBlock };
  const a = allianceTerritory(s, key);
  const fort = a?.structures.find((f) => f.kind === 'fortress');
  if (!a || !fort) return { ok: false, reason: 'Your alliance needs an Alliance Fortress first.' };
  if (!projects(fort)) return { ok: false, reason: fort.status === 'ruined' ? 'Your Alliance Fortress has burned down — rebuild it first.' : 'Your Alliance Fortress is still under construction.' };
  const gateTerritory = gateTerritoryPlacementReason(s, x, y);
  if (gateTerritory) return { ok: false, reason: gateTerritory };
  const terr = structureTerrainReason(x, y);
  if (terr) return { ok: false, reason: terr };
  const zone = zoneAt(x, y);
  if (!allianceAccessibleZones(s, key).has(zone)) return { ok: false, reason: zoneLabel(zone) + ' is closed: your alliance must hold the connecting gate.' };
  const clr = clearOfTargets(s, x, y);
  if (clr) return { ok: false, reason: clr };
  if (!clearOfCastles(s, x, y)) return { ok: false, reason: 'Too close to a castle — pick a more open spot.' };
  if (!clearOfStructures(s, x, y)) return { ok: false, reason: 'Too close to another alliance structure.' };
  const resource = structureResourceReason(s, 'watchpost', x, y);
  if (resource) return { ok: false, reason: resource };
  const rival = rivalTerritoryReason(s, key, x, y);
  if (rival) return { ok: false, reason: rival };
  if (watchpostCount(s, key, now) >= watchpostCap(s, key)) return { ok: false, reason: 'Watchpost cap reached (' + watchpostCount(s, key, now) + ' / ' + watchpostCap(s, key) + ').' };
  if (!wouldConnect(s, key, x, y)) return { ok: false, reason: 'Must overlap your alliance\'s connected territory (or link across a gate you hold).' };
  return { ok: true };
}

/** Placement validation for a new Fortress (only when the alliance has none). */
export function canPlaceFortress(s: GameState, actor: string, x: number, y: number): PlaceCheck {
  const key = actorKey(s, actor);
  if (!key || !territoryAllianceKeys(s).includes(key)) return { ok: false, reason: 'Found an alliance to raise an Alliance Fortress.' };
  const rankBlock = allianceBuildBlock(s, actor);
  if (rankBlock) return { ok: false, reason: rankBlock };
  const a = allianceTerritory(s, key);
  if (a?.structures.some((f) => f.kind === 'fortress')) return { ok: false, reason: 'Your alliance already has an Alliance Fortress.' };
  const gateTerritory = gateTerritoryPlacementReason(s, x, y);
  if (gateTerritory) return { ok: false, reason: gateTerritory };
  const terr = structureTerrainReason(x, y);
  if (terr) return { ok: false, reason: terr };
  const clr = clearOfTargets(s, x, y);
  if (clr) return { ok: false, reason: clr };
  if (!clearOfCastles(s, x, y)) return { ok: false, reason: 'Too close to a castle — pick a more open spot.' };
  if (!clearOfStructures(s, x, y)) return { ok: false, reason: 'Too close to another alliance structure.' };
  const resource = structureResourceReason(s, 'fortress', x, y);
  if (resource) return { ok: false, reason: resource };
  const rival = rivalTerritoryReason(s, key, x, y);
  if (rival) return { ok: false, reason: rival };
  return { ok: true };
}

function newStructure(s: GameState, key: string, kind: StructureKind, x: number, y: number, now: number, buildMs: number, cost: Treasury): TerritoryStructure {
  return {
    id: uid(s, kind === 'fortress' ? 'af' : 'wp'), allianceKey: key, kind, x: Math.round(x), y: Math.round(y), zone: zoneAt(x, y),
    status: buildMs > 0 ? 'building' : 'intact', buildStartedAt: now, buildEndsAt: now + buildMs, builders: [], garrison: {}, garrisonBy: [],
    burnEndsAt: null, burnStartedAt: null, disconnectedAt: null, footholdUntil: null, linkedGateId: null, cost: { ...cost }, placedAt: now,
  };
}

/** Place the free Alliance Fortress (60 real min build). */
export function placeFortress(s: GameState, actor: string, x: number, y: number, now: number): string | null {
  const chk = canPlaceFortress(s, actor, x, y);
  if (!chk.ok) return chk.reason;
  const key = actorKey(s, actor)!;
  const a = ensureAllianceTerritory(s, key, now);
  const fortMs = Math.round(gameMinMs(s, FORTRESS_BUILD_GAME_MIN) / allianceBuildSpeedMult(allianceResearchLevels(s, key)));
  const placedFort = newStructure(s, key, 'fortress', x, y, now, fortMs, zeroT());
  placedFort.placedBy = actor;
  a.structures.push(placedFort);
  if (key === 'player') treport(s, 'Alliance Fortress construction started', ['Your free Alliance Fortress is rising. It projects alliance territory once complete.'], now);
  return null;
}

/** Build a Frontier Watchpost paid from the Alliance Treasury. */
export function placeWatchpost(s: GameState, actor: string, x: number, y: number, now: number): string | null {
  const chk = canPlaceWatchpost(s, actor, x, y, now);
  if (!chk.ok) return chk.reason;
  const key = actorKey(s, actor)!;
  const a = allianceTerritory(s, key)!;
  const cost = watchpostCost(s, key);
  if (!canPay(a.treasury, cost)) return 'The Alliance Treasury needs ' + fmtT(cost) + ' for the next Watchpost.';
  const ms = watchpostBuildMs(s, key);
  payT(a.treasury, cost);
  const placedWatchpost = newStructure(s, key, 'watchpost', x, y, now, ms, cost);
  placedWatchpost.placedBy = actor;
  a.structures.push(placedWatchpost);
  if (key === 'player' && actor === 'player') treport(s, 'Frontier Watchpost construction started', ['Paid ' + fmtT(cost) + ' from the Alliance Treasury.'], now);
  return null;
}

/** Allied builder help: each distinct ally cuts 10% off the remaining build time (max 4 allies). */
export function sendBuilders(s: GameState, actor: string, structureId: string, now: number): string | null {
  const st = structureById(s, structureId);
  if (!st) return 'Structure not found.';
  if (allianceKeyOf(s, actor) !== st.allianceKey) return 'Only members of this alliance can send builders.';
  if (st.status !== 'building') return 'This structure is not under construction.';
  if (st.builders.includes(actor)) return 'Your builders are already helping here.';
  if (st.builders.length >= BUILDER_MAX_ALLIES) return 'Four allied builder groups are already helping (maximum 40%).';
  st.builders.push(actor);
  st.buildEndsAt = now + Math.max(0, st.buildEndsAt - now) * (1 - BUILDER_CUT);
  return null;
}

// ---------- treasury ----------
export function donateToTreasury(s: GameState, actor: string, amount: Partial<Treasury>, now: number): string | null {
  const key = allianceKeyOf(s, actor);
  if (!key || !territoryAllianceKeys(s).includes(key)) return 'Found an alliance to use the Alliance Treasury.';
  const t = s.towns.find((x) => x.owner === actor);
  if (!t) return 'Castle not found.';
  const give: Treasury = { wood: Math.max(0, Math.floor(amount.wood ?? 0)), stone: Math.max(0, Math.floor(amount.stone ?? 0)), gold: Math.max(0, Math.floor(amount.gold ?? 0)) };
  if (TK.every((k) => give[k] === 0)) return 'Choose resources to donate.';
  for (const k of TK) if (t.resources[k] < give[k]) return 'Not enough ' + k + '.';
  const a = ensureAllianceTerritory(s, key, now);
  for (const k of TK) t.resources[k] -= give[k];
  addTres(a.treasury, give);
  return null;
}

/** Passive hourly income (per real hour at Standard speed) from connected structures and held gates. Held gates always pay their alliance. */
export function treasuryIncomePerHour(s: GameState, key: string): Treasury {
  const out = zeroT();
  const conn = connectedStructures(s, key);
  for (const st of conn) addTres(out, st.kind === 'fortress' ? INCOME_FORTRESS : INCOME_WATCHPOST);
  if (isAllianceKey(s, key)) addTres(out, INCOME_GATE, gatesHeldByKey(s, key).length);
  if (isAllianceKey(s, key) || s.multiplayer) addTres(out, landmarkTreasuryIncomePerHour(s, key, allianceKeyOf));
  if (isAllianceKey(s, key) && s.trade?.docks) {
    for (const d of s.trade.docks) {
      if (d.owner !== null && holdingAllianceKey(s, d) === key && holdingBenefitsActive(s, d.owner, d.x, d.y, d)) addTres(out, INCOME_DOCK);
    }
  }
  const mult = allianceTreasuryIncomeMult(allianceResearchLevels(s, key));
  if (mult !== 1) {
    out.wood = Math.round(out.wood * mult);
    out.stone = Math.round(out.stone * mult);
    out.gold = Math.round(out.gold * mult);
  }
  return out;
}

function accrueIncome(s: GameState, a: AllianceTerritory, now: number) {
  if (typeof a.incomeAt !== 'number') { a.incomeAt = now; return; }
  const dt = now - a.incomeAt;
  if (dt <= 0) return;
  a.incomeAt = now;
  const hours = (dt / HOUR) * (Math.max(1, s.speed || STANDARD_SPEED) / STANDARD_SPEED);
  addTres(a.treasury, treasuryIncomePerHour(s, a.allianceKey), hours);
}

// ---------- garrisons, burning, extinguish ----------
export function structureDefenders(st: TerritoryStructure): { troops: Troops; watch: boolean } {
  if (countT(st.garrison) > 0) return { troops: st.garrison, watch: false };
  return { troops: { ...STRUCTURE_WATCH }, watch: true };
}

function returnGarrison(s: GameState, st: TerritoryStructure, share: number, now: number) {
  for (const g of st.garrisonBy ?? []) {
    const home = s.towns.find((t) => t.owner === g.owner);
    if (!home) continue;
    const back: Troops = {};
    for (const u of UNIT_IDS) { const n = Math.floor((g.troops[u] ?? 0) * share); if (n > 0) back[u] = n; }
    if (!countT(back)) continue;
    s.marches.push({
      id: uid(s, 'x'), owner: g.owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
      sx: st.x, sy: st.y, tx: home.x, ty: home.y, departAt: now, arriveAt: now + 2 * MIN, troops: back, heroId: null,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: 'Garrison returning',
    });
  }
  st.garrisonBy = [];
  st.garrison = {};
}

function startBurning(s: GameState, st: TerritoryStructure, attacker: string, now: number) {
  rememberBurnRecipients(s, st);
  st.status = 'burning';
  st.burnStartedAt = now;
  st.burnEndsAt = now + gameMinMs(s, st.kind === 'fortress' ? BURN_FORTRESS_GAME_MIN : BURN_WATCHPOST_GAME_MIN);
  returnGarrison(s, st, 0.5, now);
  const mine = st.allianceKey === 'player';
  const byMine = allianceKeyOf(s, attacker) === 'player';
  if (mine || byMine) {
    const name = st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost';
    treport(s, name + ' is burning!', [mine
      ? 'An enemy broke the garrison. Reinforce it before the fire consumes it to extinguish the flames.'
      : 'The garrison was defeated and the ' + name + ' of ' + allianceNameOf(s, st.allianceKey) + ' is burning.'], now);
  }
}

export interface StructureAttackResult { win: boolean; burning: boolean; atkLoss: Troops; defLoss: Troops; atkWounded?: Troops; defWounded?: Troops; atkPower?: number; defPower?: number; wall?: WallHit }

/** Full combat calculation supplied by the engine (heroes, research, gear, class counters, siege engines, territory defense). */
export interface StructureCombat {
  fight: (s: GameState, attacker: string, st: TerritoryStructure, atk: Troops, def: Troops, heroId: string | null) => { win: boolean; atkLoss: Troops; defLoss: Troops; atkPower: number; defPower: number };
  /** Whether a bot lord is currently awake (used so sleeping allies never send builders). */
  awake: (s: GameState, botId: string, now: number) => boolean;
  personality: (s: GameState, botId: string) => string | null;
  /** Normal march start, including validation and closed gates. Supplied by the engine. */
  startMarch?: (s: GameState, owner: string, req: { kind: 'attack' | 'reinforce'; targetId: string; troops: Troops; heroId: null }, now: number) => string | null;
  /** Normal march validation (routes, closed gates, slots). Supplied by the engine. */
  validate?: (s: GameState, owner: string, req: { kind: 'attack' | 'reinforce'; targetId: string; troops: Troops; heroId: null }) => string | null;
}
export const structureCombatHook: { current: StructureCombat | null } = { current: null };

/** Resolve an attack on a Fortress / Watchpost. Defeating the garrison sets it Burning. Mutates the attacking troops. */
function resolveStructureAttackInner(s: GameState, attacker: string, structureId: string, troops: Troops, now: number, opts?: { heroId?: string | null; deferAttackerWounds?: boolean; siegeAllies?: { owner: string; troops: Troops }[] }): StructureAttackResult | null {
  const st = structureById(s, structureId);
  if (!st || !projects(st)) return null;
  if (allianceKeyOf(s, attacker) === st.allianceKey) return null;
  const def = structureDefenders(st);
  let wallHit: WallHit | null = null;
  let ap: number, dp: number, win: boolean;
  const atkLoss: Troops = {}, defLoss: Troops = {};
  const hook = structureCombatHook.current;
  if (hook) {
    setPendingStructureSiege(opts?.siegeAllies ?? null);
    setPendingStructureNow(now);
    const r = hook.fight(s, attacker, st, troops, def.troops, opts?.heroId ?? null);
    wallHit = takeStructureWallHit();
    ap = r.atkPower; dp = r.defPower; win = r.win;
    for (const u of UNIT_IDS) {
      if (r.atkLoss[u]) { const l = Math.min(troops[u] ?? 0, r.atkLoss[u]!); if (l > 0) { atkLoss[u] = l; troops[u] = troops[u]! - l; if (!troops[u]) delete troops[u]; } }
      if (r.defLoss[u]) defLoss[u] = Math.min(def.troops[u] ?? 0, r.defLoss[u]!);
    }
  } else {
    ap = atkPower(troops) * (0.92 + trand(s) * 0.16);
    dp = Math.max(1, defPower(def.troops)) * (0.92 + trand(s) * 0.16);
    win = ap > dp;
    const ratio = ap / Math.max(1, dp);
    const atkFrac = win ? Math.max(0.03, Math.min(0.6, 0.35 / Math.max(0.2, ratio))) : Math.max(0.45, Math.min(0.9, 0.45 + 0.2 / Math.max(0.2, ratio)));
    const defFrac = win ? Math.max(0.3, Math.min(1, 0.5 * ratio)) : Math.max(0.05, Math.min(0.5, 0.3 * ratio));
    const fallbackAtk = battleCasualties(troops, atkFrac);
    const fallbackDef = battleCasualties(def.troops, defFrac);
    for (const u of UNIT_IDS) {
      if (fallbackAtk[u]) { const l = fallbackAtk[u]!; atkLoss[u] = l; troops[u] = (troops[u] ?? 0) - l; if (!troops[u]) delete troops[u]; }
      if (fallbackDef[u]) defLoss[u] = fallbackDef[u];
    }
  }
  const defWounded: Troops = {};
  if (!def.watch) {
    const owned: Troops[] = (st.garrisonBy ?? []).map(() => ({}));
    for (const u of UNIT_IDS) if (defLoss[u]) {
      const before = st.garrison[u] ?? 0;
      st.garrison[u] = Math.max(0, before - defLoss[u]!);
      (st.garrisonBy ?? []).forEach((g, i) => {
        if (before > 0 && g.troops[u]) {
          const prev = g.troops[u]!;
          g.troops[u] = Math.max(0, prev - Math.round(defLoss[u]! * (prev / before)));
          owned[i][u] = prev - (g.troops[u] ?? 0);
        }
      });
    }
    (st.garrisonBy ?? []).forEach((g, i) => hospitalize(s, g.owner, owned[i], 'defender', defWounded));
  }
  let burning = st.status === 'burning';
  if (win && st.status === 'intact') { startBurning(s, st, attacker, now); burning = true; }
  if (burning && win) territoryWarStats(s).burns++;
  const atkWounded: Troops = {};
  if (!opts?.deferAttackerWounds) hospitalize(s, attacker, atkLoss, 'attacker', atkWounded);
  if (attacker === 'player' || st.allianceKey === 'player') {
    const name = st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost';
    s.reports.unshift({
      id: 'r' + (s.nextId++).toString(36), at: now, kind: 'battle', title: 'Battle at ' + allianceNameOf(s, st.allianceKey) + ' ' + name,
      lines: ['Attack power ' + Math.round(ap) + ' vs defense ' + Math.round(dp) + (def.watch ? ' (small local watch)' : '') + '.', win ? (burning ? 'The garrison was defeated — the structure is burning.' : 'The attackers won.') : 'The garrison held.',
        ...(!opts?.deferAttackerWounds && sumTroops(atkLoss) > 0 ? ['Attackers lost ' + sumTroops(atkLoss) + ' troops (' + sumTroops(atkWounded) + ' wounded).'] : []),
        ...(!def.watch && sumTroops(defLoss) > 0 ? ['Defenders lost ' + sumTroops(defLoss) + ' troops (' + sumTroops(defWounded) + ' wounded).'] : []),
        ...wallHitLines(wallHit), CASUALTY_ORDER_TEXT],
      win: attacker === 'player' ? win : !win,
    });
    if (s.reports.length > 200) { sortReports(s.reports); s.reports.length = 200; }
  }
  defenseResult(s, { win, ap, dp, atkLoss, defLoss, wall: wallHit ?? undefined });
  return { win, burning, atkLoss, defLoss, atkWounded, defWounded, atkPower: Math.round(ap), defPower: Math.round(dp), wall: wallHit ?? undefined };
}

/** Station troops from a member's march into a structure's garrison; reinforcing a burning structure extinguishes it. */
export function reinforceStructure(s: GameState, owner: string, structureId: string, troops: Troops, now: number): string | null {
  const st = structureById(s, structureId);
  if (!st) return 'Structure not found.';
  if (allianceKeyOf(s, owner) !== st.allianceKey) return 'You can only reinforce your own alliance\'s structures.';
  if (st.status === 'ruined') return 'This Fortress has burned down — rebuild it first.';
  if (!countT(troops)) return 'Choose at least one troop.';
  for (const u of UNIT_IDS) if (troops[u]) st.garrison[u] = (st.garrison[u] ?? 0) + troops[u]!;
  const by = st.garrisonBy.find((g) => g.owner === owner);
  if (by) { for (const u of UNIT_IDS) if (troops[u]) by.troops[u] = (by.troops[u] ?? 0) + troops[u]!; } else st.garrisonBy.push({ owner, troops: { ...troops } });
  if (st.status === 'burning') extinguish(s, st, now);
  return null;
}

function extinguish(s: GameState, st: TerritoryStructure, now: number) {
  delete st.burnReportTo;
  st.status = 'intact';
  st.burnEndsAt = null;
  st.burnStartedAt = null;
  if (st.allianceKey === 'player') treport(s, (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost') + ' extinguished', ['Allied reinforcements put out the fire.'], now);
}

/** Player/ally action: extinguish a burning structure (sends no troops itself if already reinforced; requires a garrison present). */
export function extinguishStructure(s: GameState, actor: string, structureId: string, now: number): string | null {
  const st = structureById(s, structureId);
  if (!st) return 'Structure not found.';
  if (allianceKeyOf(s, actor) !== st.allianceKey) return 'Only members of this alliance can extinguish it.';
  if (st.status !== 'burning') return 'This structure is not burning.';
  if (countT(st.garrison) === 0) return 'Send reinforcements to the structure to put out the fire.';
  extinguish(s, st, now);
  return null;
}

/** Recall the actor's stationed troops from a structure. */
export function recallStructureGarrison(s: GameState, actor: string, structureId: string, now: number): string | null {
  const st = structureById(s, structureId);
  if (!st) return 'Structure not found.';
  const mine = st.garrisonBy.find((g) => g.owner === actor);
  if (!mine || !countT(mine.troops)) return 'You have no troops stationed here.';
  const home = s.towns.find((t) => t.owner === actor);
  if (!home) return 'Castle not found.';
  for (const u of UNIT_IDS) if (mine.troops[u]) { st.garrison[u] = Math.max(0, (st.garrison[u] ?? 0) - mine.troops[u]!); if (!st.garrison[u]) delete st.garrison[u]; }
  st.garrisonBy = st.garrisonBy.filter((g) => g !== mine);
  s.marches.push({
    id: uid(s, 'x'), owner: actor, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
    sx: st.x, sy: st.y, tx: home.x, ty: home.y, departAt: now, arriveAt: now + 2 * MIN, troops: { ...mine.troops }, heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: 'Garrison returning',
  });
  return null;
}

/** Refund to the Alliance Treasury for dismantling a Watchpost: half of what was paid. */
export function watchpostDismantleRefund(st: TerritoryStructure): Treasury {
  const c = st.cost ?? zeroT();
  return { wood: Math.floor((c.wood ?? 0) * 0.5), stone: Math.floor((c.stone ?? 0) * 0.5), gold: Math.floor((c.gold ?? 0) * 0.5) };
}

/** Dismantle one of your alliance's Watchposts (50% refund to the Alliance Treasury). */
export function demolishStructure(s: GameState, actor: string, structureId: string, now: number): string | null {
  const st = structureById(s, structureId);
  if (!st) return 'Structure not found.';
  if (allianceKeyOf(s, actor) !== st.allianceKey) return 'Only members of this alliance can dismantle it.';
  if (st.kind === 'fortress') return 'The Alliance Fortress cannot be demolished.';
  const a = allianceTerritory(s, st.allianceKey)!;
  accrueIncome(s, a, now);
  const refund = watchpostDismantleRefund(st);
  addTres(a.treasury, refund);
  returnGarrison(s, st, 1, now);
  a.structures = a.structures.filter((x) => x.id !== st.id);
  refreshConnectivity(s, a, now);
  return null;
}

/** Rebuild a burned-down Fortress in place (costs 50% of the 1st Watchpost, 60 real min build). */
export function rebuildFortress(s: GameState, actor: string, now: number): string | null {
  const rankBlock = allianceBuildBlock(s, actor);
  if (rankBlock) return rankBlock;
  const key = allianceKeyOf(s, actor);
  const a = allianceTerritory(s, key);
  const fort = a?.structures.find((x) => x.kind === 'fortress');
  if (!a || !fort) return 'Your alliance has no Alliance Fortress.';
  if (fort.status !== 'ruined') return 'The Alliance Fortress does not need rebuilding.';
  const levels = allianceResearchLevels(s, key);
  const rawCost = fortressRebuildCost();
  const costMult = allianceRepairCostMult(levels);
  const cost: Treasury = {
    wood: Math.round(rawCost.wood * costMult),
    stone: Math.round(rawCost.stone * costMult),
    gold: Math.round(rawCost.gold * costMult),
  };
  if (!canPay(a.treasury, cost)) return 'The Alliance Treasury needs ' + fmtT(cost) + ' to rebuild the Fortress.';
  payT(a.treasury, cost);
  fort.status = 'building';
  fort.buildStartedAt = now;
  const rebuildMs = Math.round(gameMinMs(s, FORTRESS_BUILD_GAME_MIN) * allianceRebuildTimeMult(levels) / allianceBuildSpeedMult(levels));
  fort.buildEndsAt = now + rebuildMs;
  fort.builders = [];
  return null;
}

/** Repair = rebuild alias used by the UI. */
export const repairFortress = rebuildFortress;

function removeStructure(s: GameState, a: AllianceTerritory, st: TerritoryStructure, now: number) {
  returnGarrison(s, st, 0.5, now);
  a.structures = a.structures.filter((x) => x.id !== st.id);
}

function refreshConnectivity(s: GameState, a: AllianceTerritory, now: number) {
  const c = connectivityOf(s, a.allianceKey).connected;
  for (const st of a.structures) {
    if (!projects(st)) { if (st.status === 'building') st.disconnectedAt = null; continue; }
    if (c.has(st.id)) st.disconnectedAt = null;
    else if (st.disconnectedAt === null || typeof st.disconnectedAt !== 'number') st.disconnectedAt = now;
  }
}

// ---------- footholds ----------
function spotOpen(s: GameState, x: number, y: number, zone: number, kind: StructureKind = 'watchpost'): boolean {
  if (zoneAt(x, y) !== zone) return false;
  if (gateTerritoryPlacementReason(s, x, y)) return false;
  if (structureTerrainReason(x, y)) return false;
  if (!clearOfCastles(s, x, y) || !clearOfStructures(s, x, y)) return false;
  return !structureResourceReason(s, kind, x, y);
}

/** Open structure ground inside a zone (terrain, castles and other structures respected). */
export function spotOpenForFortress(s: GameState, x: number, y: number, zone: number): boolean {
  return spotOpen(s, x, y, zone, 'fortress');
}

/** Open land ~250 px on the far side of a gate (the side away from the alliance's connected territory / Fortress). */
export function footholdSpot(s: GameState, key: string, g: Gate): Point | null {
  const conn = connectedStructures(s, key);
  const a = allianceTerritory(s, key);
  const fort = a?.structures.find((x) => x.kind === 'fortress');
  const sideGap = (z: number) => {
    const c = zoneCenter(z);
    let best = Infinity;
    for (const st of conn) if (st.zone === z) best = Math.min(best, dist(st.x, st.y, g.x, g.y));
    if (!isFinite(best) && fort) best = dist(fort.x, fort.y, g.x, g.y) + (fort.zone === z ? 0 : 5000);
    return isFinite(best) ? best : dist(c.x, c.y, g.x, g.y);
  };
  const far = sideGap(g.a) <= sideGap(g.b) ? g.b : g.a;
  const c = zoneCenter(far);
  let dx = c.x - g.x, dy = c.y - g.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  const at = (d: number, rot: number): Point => {
    const rx = dx * Math.cos(rot) - dy * Math.sin(rot), ry = dx * Math.sin(rot) + dy * Math.cos(rot);
    return { x: Math.round(g.x + rx * d), y: Math.round(g.y + ry * d) };
  };
  let rivalFallback: Point | null = null;
  for (const d of [FOOTHOLD_DISTANCE, 300, 340, 380, 220]) {
    for (const rot of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
      const p = at(d, rot);
      if (!spotOpen(s, p.x, p.y, far)) continue;
      if (!rivalTerritoryReason(s, key, p.x, p.y)) return p;
      rivalFallback ??= p;
    }
  }
  const near = openSpotNear(s, g.x + dx * FOOTHOLD_DISTANCE, g.y + dy * FOOTHOLD_DISTANCE, 'other', far);
  if (zoneAt(near.x, near.y) === far && !structureTerrainReason(near.x, near.y) && !structureResourceReason(s, 'watchpost', near.x, near.y)) {
    if (!rivalTerritoryReason(s, key, near.x, near.y)) return near;
    rivalFallback ??= near;
  }
  // Look a little farther on the same side for land no rival owns.
  for (const d of [420, 480, 560, 640, 720, 800]) {
    for (const rot of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4]) {
      const p = at(d, rot);
      if (spotOpen(s, p.x, p.y, far) && !clearOfTargets(s, p.x, p.y) && !rivalTerritoryReason(s, key, p.x, p.y)) return p;
    }
  }
  // Capturing a gate is the one exception: if the whole far side is rival land, the gate still grants its foothold.
  return rivalFallback;
}

/** Capturing a gate claims its territory ring and opens the 30-minute free relocation window. No structure is created. */
export function onGateCaptured(s: GameState, g: Gate, now: number): TerritoryStructure | null {
  if (g.owner === null) return null;
  const key = holdingAllianceKey(s, g);
  if (!key || !territoryAllianceKeys(s).includes(key)) return null;
  const a = ensureAllianceTerritory(s, key, now);
  const fort = a.structures.find((x) => x.kind === 'fortress');
  if (!fort) return null;
  const farZone = fort.zone === g.a ? g.b : g.a;
  a.breaches = a.breaches.filter((b) => b.gateId !== g.id);
  a.breaches.push({ gateId: g.id, at: now, until: now + gameMinMs(s, GATE_BREACH_FREE_GAME_MIN), footholdId: null, zone: farZone });
  refreshConnectivity(s, a, now);
  if (key === 'player') treport(s, 'Gate captured: ' + g.name, ['The territory ring around this gate now belongs to your alliance and links your territory across the pass.', 'For 30 real minutes, relocating into the new territory is free with no cooldown.'], now);
  return null;
}

function detectGateCaptures(s: GameState, now: number) {
  const gates = gatesOf(s);
  if (!gates.length || !s.territory) return;
  for (const a of s.territory.alliances) {
    if (!a.gateHolders) {
      a.gateHolders = {};
      for (const g of gates) a.gateHolders[g.id] = g.owner === null ? null : holdingAllianceKey(s, g);
    }
  }
  for (const g of gates) {
    const holder = g.owner === null ? null : holdingAllianceKey(s, g);
    let captured = false;
    for (const a of s.territory.alliances) {
      const prev = a.gateHolders![g.id] ?? null;
      if (holder && holder === a.allianceKey && prev !== holder) captured = true;
      a.gateHolders![g.id] = holder;
    }
    if (captured) onGateCaptured(s, g, now);
  }
}

/** Active free-relocation breach for an owner into (x, y), if any. */
export function freeBreachAt(s: GameState, owner: string, x: number, y: number, now: number): GateBreach | null {
  const key = allianceKeyOf(s, owner);
  const a = allianceTerritory(s, key);
  if (!a || !key) return null;
  for (const b of a.breaches) {
    if (b.until <= now) continue;
    const fh = b.footholdId ? a.structures.find((x2) => x2.id === b.footholdId) : undefined;
    if (fh && dist(fh.x, fh.y, x, y) <= radiusOf(fh) && inConnectedTerritory(s, key, x, y)) return b;
    if (!fh && zoneAt(x, y) === b.zone) {
      if (inConnectedTerritory(s, key, x, y)) return b;
      // Castles must stand farther from a gate than its own ring reaches. Keep a temporary landing area beyond it.
      const g = gatesOf(s).find((q) => q.id === b.gateId);
      if (g && g.owner !== null && holdingAllianceKey(s, g) === key &&
          dist(g.x, g.y, x, y) <= FOOTHOLD_DISTANCE + WATCHPOST_RADIUS &&
          connectivityOf(s, key).connected.has('gate-ring:' + g.id)) return b;
    }
  }
  return null;
}

export function activeBreaches(s: GameState, key: string, now: number): GateBreach[] {
  return (allianceTerritory(s, key)?.breaches ?? []).filter((b) => b.until > now);
}

// ---------- bonuses ----------
/** Alliance-wide timed buffs bought from the Alliance Treasury. */
export const ALLIANCE_WAR_BANNER_BONUS = 0.08;
export const ALLIANCE_HARVEST_BONUS = 0.15;
export const ALLIANCE_DECREE_GAME_HOURS = 4;
export const ALLIANCE_DECREE_COOLDOWN_GAME_HOURS = 12;
export const ALLIANCE_DECREE_COST: Treasury = { wood: 4800, stone: 6000, gold: 2500 };

export function allianceDecreeBuffs(s: GameState, owner: string, now: number = s.lastTick): { armyAttack: number; armyDefense: number; gather: number } {
  const a = allianceTerritory(s, allianceKeyOf(s, owner));
  if (!a) return { armyAttack: 0, armyDefense: 0, gather: 0 };
  const war = (a.warBannerUntil ?? 0) > now;
  return { armyAttack: war ? ALLIANCE_WAR_BANNER_BONUS : 0, armyDefense: war ? ALLIANCE_WAR_BANNER_BONUS : 0, gather: (a.harvestUntil ?? 0) > now ? ALLIANCE_HARVEST_BONUS : 0 };
}

function noteSpend(a: AllianceTerritory, c: Treasury) {
  a.treasurySpent ??= {};
  for (const k of TK) a.treasurySpent[k] = (a.treasurySpent[k] ?? 0) + c[k];
}

/** Cost of an Emergency Repair on a structure. */
export function emergencyRepairCost(st: TerritoryStructure, s?: GameState): Treasury {
  const base = st.status === 'ruined'
    ? fortressRebuildCost()
    : (st.kind === 'fortress' ? { wood: 2200, stone: 2650, gold: 1150 } : { wood: 1080, stone: 1300, gold: 550 });
  const mult = s ? allianceRepairCostMult(allianceResearchLevels(s, st.allianceKey)) : 1;
  if (mult === 1) return base;
  return { wood: Math.round(base.wood * mult), stone: Math.round(base.stone * mult), gold: Math.round(base.gold * mult) };
}

/** Each structure can receive one Emergency Repair every 30 minutes. */
export const EMERGENCY_REPAIR_COOLDOWN_MS = 30 * MIN;

/** Rebuilding a burned-down Fortress is never blocked by this cooldown. */
export function emergencyRepairCooldown(st: TerritoryStructure, now: number): number {
  if (st.status === 'ruined' || typeof st.emergencyRepairReadyAt !== 'number') return 0;
  return Math.max(0, st.emergencyRepairReadyAt - now);
}

/**
 * Emergency Repair: spend Alliance Treasury resources to put out a burning Fortress / Watchpost,
 * or to start rebuilding a burned-down Fortress.
 */
export function emergencyRepair(s: GameState, actor: string, structureId: string, now: number): string | null {
  const st = structureById(s, structureId);
  if (!st) return 'Structure not found.';
  const key = allianceKeyOf(s, actor);
  if (key !== st.allianceKey) return 'Only members of this alliance can repair it.';
  const a = allianceTerritory(s, key)!;
  if (st.status !== 'burning' && st.status !== 'ruined') return 'This structure is not damaged.';
  const cooldown = emergencyRepairCooldown(st, now);
  if (cooldown > 0) {
    const secs = Math.ceil(cooldown / 1000);
    const mins = Math.floor(secs / 60);
    const left = mins > 0 ? mins + 'm ' + (secs % 60) + 's' : secs + 's';
    return 'Emergency Repair for this structure is on cooldown for another ' + left + '.';
  }
  const cost = emergencyRepairCost(st, s);
  if (!canPay(a.treasury, cost)) return 'The Alliance Treasury needs ' + fmtT(cost) + ' for this repair.';
  if (st.status === 'ruined') {
    const err = rebuildFortress(s, actor, now);
    if (err) return err;
    noteSpend(a, cost);
    return null;
  }
  payT(a.treasury, cost);
  noteSpend(a, cost);
  st.emergencyRepairReadyAt = now + EMERGENCY_REPAIR_COOLDOWN_MS;
  st.status = 'intact';
  st.burnEndsAt = null;
  st.burnStartedAt = null;
  if (key === 'player' || actor === 'player') treport(s, 'Emergency Repair: ' + (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost'), ['Alliance engineers put out the fire using ' + fmtT(cost) + ' from the Alliance Treasury.'], now);
  return null;
}

/** Proclaim an alliance-wide War Banner or Harvest Decree paid from the Alliance Treasury. */
export function proclaimAllianceDecree(s: GameState, actor: string, kind: 'war' | 'harvest', now: number): string | null {
  const key = allianceKeyOf(s, actor);
  if (!key || !territoryAllianceKeys(s).includes(key)) return 'Found an alliance to use the Alliance Treasury.';
  const a = allianceTerritory(s, key);
  if (!a) return 'Your alliance has no territory yet.';
  if ((a.decreeReadyAt ?? 0) > now) return 'Alliance decrees are on cooldown.';
  if (kind === 'war' && (a.warBannerUntil ?? 0) > now) return 'The War Banner is already flying.';
  if (kind === 'harvest' && (a.harvestUntil ?? 0) > now) return 'The Harvest Decree is already in effect.';
  if (!canPay(a.treasury, ALLIANCE_DECREE_COST)) return 'The Alliance Treasury needs ' + fmtT(ALLIANCE_DECREE_COST) + '.';
  payT(a.treasury, ALLIANCE_DECREE_COST);
  noteSpend(a, ALLIANCE_DECREE_COST);
  const dur = gameMinMs(s, ALLIANCE_DECREE_GAME_HOURS * 60);
  if (kind === 'war') a.warBannerUntil = now + dur; else a.harvestUntil = now + dur;
  a.decreeReadyAt = now + gameMinMs(s, ALLIANCE_DECREE_COOLDOWN_GAME_HOURS * 60);
  if (key === 'player') treport(s, kind === 'war' ? 'Alliance War Banner raised' : 'Alliance Harvest Decree proclaimed', [kind === 'war' ? 'All alliance members gain +8% army attack and defense for 4 game hours.' : 'All alliance members gather 15% faster for 4 game hours.'], now);
  return null;
}

export function territoryGatherMult(s: GameState, owner: string, node: { x?: number; y?: number }): number {
  if (typeof node.x !== 'number' || typeof node.y !== 'number') return 1;
  return (inOwnerTerritory(s, owner, node.x, node.y) ? 1 + TERRITORY_GATHER_BONUS : 1) + allianceDecreeBuffs(s, owner).gather;
}

export function allianceEmbassyBonus(s: GameState, owner: string): number {
  const key = allianceKeyOf(s, owner);
  if (!key || !isAllianceKey(s, key)) return 0;
  let members: string[];
  if (key === 'player') members = ['player', ...(s.alliance?.members ?? [])];
  else {
    const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
    members = ai?.members ?? [];
  }
  const unique = new Set(members);
  let total = 0;
  const seen = new Set<string>();
  for (const t of s.towns) {
    if (!unique.has(t.owner) || seen.has(t.owner)) continue;
    seen.add(t.owner);
    total += embassyBonusContribution(t.buildings.embassy ?? 0);
  }
  return Math.min(EMBASSY_ALLIANCE_BONUS_CAP, Math.round(total * 100000) / 100000);
}

export function territoryMarchMult(s: GameState, owner: string, sx: number, sy: number, tx: number, ty: number): number {
  const key = allianceKeyOf(s, owner);
  if (!key || !allianceTerritory(s, key)) return 1;
  return inConnectedTerritory(s, key, sx, sy) || inConnectedTerritory(s, key, tx, ty) ? 1 + TERRITORY_MARCH_BONUS + allianceEmbassyBonus(s, owner) : 1;
}

/** Departing rallies did not previously receive the base territory bonus; they receive the Embassy alliance bonus. */
export function embassyRallyMarchMult(s: GameState, owner: string, sx: number, sy: number, tx: number, ty: number): number {
  const bonus = allianceEmbassyBonus(s, owner);
  if (!bonus) return 1;
  const key = allianceKeyOf(s, owner);
  if (!key || !allianceTerritory(s, key)) return 1;
  return inConnectedTerritory(s, key, sx, sy) || inConnectedTerritory(s, key, tx, ty) ? 1 + bonus : 1;
}

export function territoryDefenseBonus(s: GameState, town: { owner: string; x: number; y: number }): number {
  return inOwnerTerritory(s, town.owner, town.x, town.y) ? TERRITORY_DEFENSE_BONUS : 0;
}

// ---------- processing ----------
function completeBuilds(s: GameState, a: AllianceTerritory, now: number) {
  for (const st of a.structures) {
    if (st.status === 'building' && st.buildEndsAt <= now) {
      st.status = 'intact';
      if (a.allianceKey === 'player') treport(s, (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost') + ' completed', ['It now projects alliance territory.'], now);
    }
  }
}

/** Defenders first send reinforcements; automatic treasury repairs are a last resort near the end of a fire. */
function botFireRepairAt(st: TerritoryStructure): number | null {
  if (st.status !== 'burning' || st.burnEndsAt === null) return null;
  const start = st.burnStartedAt ?? st.burnEndsAt;
  return start + (st.burnEndsAt - start) * 0.9;
}

function processBotFireRepairs(s: GameState, a: AllianceTerritory, now: number) {
  for (const st of a.structures) {
    const at = botFireRepairAt(st);
    if (at === null || now < at || st.burnEndsAt === null || now >= st.burnEndsAt) continue;
    if (emergencyRepairCooldown(st, now) > 0) continue;
    if (!canPay(a.treasury, emergencyRepairCost(st, s))) continue;
    const botIds = new Set(s.bots.map((b) => b.id));
    const actor = membersOfKey(s, a.allianceKey).find((id) => botIds.has(id) && allianceKeyOf(s, id) === a.allianceKey && botAwake(s, id, now));
    if (actor && emergencyRepair(s, actor, st.id, now) === null) territoryWarStats(s).repairs++;
  }
}

function processBurns(s: GameState, a: AllianceTerritory, now: number) {
  for (const st of [...a.structures]) {
    if (st.status !== 'burning' || st.burnEndsAt === null || st.burnEndsAt > now) continue;
    reportBurnedDown(s, st, now);
    if (st.kind === 'watchpost') {
      const refund = { wood: Math.round(st.cost.wood * BURN_REFUND_SHARE), stone: Math.round(st.cost.stone * BURN_REFUND_SHARE), gold: Math.round(st.cost.gold * BURN_REFUND_SHARE) };
      addTres(a.treasury, refund);
      removeStructure(s, a, st, now);
      if (a.allianceKey === 'player') treport(s, 'Frontier Watchpost burned down', ['50% of its cost (' + fmtT(refund) + ') was refunded to the Alliance Treasury.'], now);
    } else {
      st.status = 'ruined';
      st.burnEndsAt = null;
      returnGarrison(s, st, 0.5, now);
      if (a.allianceKey === 'player') treport(s, 'Alliance Fortress burned down', ['Your whole territory network is disconnected until the Fortress is rebuilt.'], now);
    }
  }
}

function processCrumble(s: GameState, a: AllianceTerritory, now: number) {
  const limit = gameMinMs(s, DISCONNECT_CRUMBLE_GAME_MIN);
  for (const st of [...a.structures]) {
    if (st.kind !== 'watchpost' || typeof st.disconnectedAt !== 'number' || st.disconnectedAt === null) continue;
    if (now - st.disconnectedAt >= limit) {
      removeStructure(s, a, st, now);
      if (a.allianceKey === 'player') treport(s, 'Disconnected Watchpost crumbled', ['A Frontier Watchpost cut off from your Alliance Fortress crumbled after 60 real minutes.'], now);
    }
  }
}

/** Advance territory timers: income, construction, burning, footholds, gate captures, crumbling and alliance AI. */

// ---------- Alliance Research ----------

export function allianceResearchLevels(s: GameState, key: string | null): AllianceResearchLevels {
  if (!key) return {};
  return allianceTerritory(s, key)?.research ?? {};
}

export function activeAllianceResearch(s: GameState, key: string | null): ActiveAllianceResearch | null {
  if (!key) return null;
  return allianceTerritory(s, key)?.activeResearch ?? null;
}

export function allianceResearchFeed(s: GameState, key: string | null): AllianceResearchFeedEntry[] {
  if (!key) return [];
  return allianceTerritory(s, key)?.researchFeed ?? [];
}

export function allianceStructureGarrisonDefense(s: GameState, key: string | null): number {
  return allianceGarrisonDefenseBonus(allianceResearchLevels(s, key));
}

export function allianceFireResponseSpeed(s: GameState, key: string | null): number {
  return allianceFireResponseMult(allianceResearchLevels(s, key));
}

function pushResearchFeed(s: GameState, a: AllianceTerritory, at: number, text: string) {
  a.researchFeed ??= [];
  a.researchFeed.unshift({ id: uid(s, 'rf'), at, text });
  if (a.researchFeed.length > 20) a.researchFeed.length = 20;
}

export function canStartAllianceResearch(
  s: GameState,
  key: string | null,
  id: AllianceResearchId,
  isLeader = true,
): string | null {
  if (!key || !territoryAllianceKeys(s).includes(key)) return 'Found an alliance to start alliance research.';
  if (!isLeader) return 'Only the alliance leader or a General can start alliance research.';
  if (!isAllianceResearchId(id)) return 'Unknown alliance research.';
  const a = allianceTerritory(s, key);
  if (a?.activeResearch) return 'Your alliance is already researching ' + ALLIANCE_RESEARCH_BY_ID[a.activeResearch.id].name + '.';
  const def = ALLIANCE_RESEARCH_BY_ID[id];
  const cur = a?.research?.[id] ?? 0;
  if (cur >= def.maxLevel) return def.name + ' is already at max level.';
  const cost = allianceResearchCost(id, cur + 1);
  if (!a || !canPay(a.treasury, cost)) return 'The Alliance Treasury needs ' + fmtT(cost) + ' for ' + def.name + ' Lv ' + (cur + 1) + '.';
  return null;
}

/** Start an alliance research project funded from the Alliance Treasury (leader only, one at a time, timed in real hours). */
export function startAllianceResearch(
  s: GameState,
  actor: string,
  id: AllianceResearchId,
  now: number,
  opts?: { isLeader?: boolean; actorName?: string },
): string | null {
  const key = allianceKeyOf(s, actor);
  let isLeader = opts?.isLeader ?? true;
  if (s.multiplayer) {
    const rank = allianceRank(s, actor);
    if (rank === 'General') isLeader = true;
    else if (allianceBuildBlock(s, actor)) isLeader = false;
  }
  const err = canStartAllianceResearch(s, key, id, isLeader);
  if (err) return err;
  const a = ensureAllianceTerritory(s, key!, now);
  const def = ALLIANCE_RESEARCH_BY_ID[id];
  const nextLv = (a.research?.[id] ?? 0) + 1;
  const cost = allianceResearchCost(id, nextLv);
  payT(a.treasury, cost);
  noteSpend(a, cost);
  const durMs = allianceResearchDurationMs(id, nextLv);
  const actorName = opts?.actorName ?? s.towns.find((t) => t.owner === actor)?.name ?? 'Leader';
  a.activeResearch = {
    id,
    targetLevel: nextLv,
    startedAt: now,
    endsAt: now + durMs,
    startedBy: actor,
    startedByName: actorName,
  };
  pushResearchFeed(s, a, now, actorName + ' started ' + def.name + ' Lv ' + nextLv + '.');
  if (key === 'player') {
    treport(s, 'Alliance Research started: ' + def.name + ' Lv ' + nextLv, [actorName + ' funded ' + def.name + ' Lv ' + nextLv + ' from the Alliance Treasury (' + fmtT(cost) + ').'], now);
  }
  return null;
}

function tickAllianceResearch(s: GameState, a: AllianceTerritory, now: number) {
  const ar = a.activeResearch;
  if (!ar || now < ar.endsAt) return;
  a.research ??= {};
  a.research[ar.id] = Math.max(a.research[ar.id] ?? 0, ar.targetLevel);
  const def = ALLIANCE_RESEARCH_BY_ID[ar.id];
  pushResearchFeed(s, a, now, def.name + ' Lv ' + ar.targetLevel + ' completed!');
  if (a.allianceKey === 'player') {
    treport(s, 'Alliance Research completed: ' + def.name + ' Lv ' + ar.targetLevel, [def.name + ' reached Lv ' + ar.targetLevel + '.'], now);
  }
  a.activeResearch = null;
}

const BOT_RESEARCH_POOL: readonly AllianceResearchId[] = [
  'treasury_income', 'build_speed', 'watchpost_slots', 'garrison_defense', 'repair_mastery',
];

function botConsiderAllianceResearch(s: GameState, a: AllianceTerritory, actor: string, now: number) {
  if (a.activeResearch) return;
  if ((a.aiResearchNextAt ?? 0) > now) return;
  a.aiResearchNextAt = now + (2.5 + trand(s) * 4.5) * HOUR;
  // Keep a small reserve so bot alliances can still place watchposts or repair structures.
  const reserve = { wood: 2000, stone: 2200, gold: 700 };
  const candidates: AllianceResearchId[] = [];
  for (const id of BOT_RESEARCH_POOL) {
    const def = ALLIANCE_RESEARCH_BY_ID[id];
    const cur = a.research?.[id] ?? 0;
    if (cur >= def.maxLevel) continue;
    const cost = allianceResearchCost(id, cur + 1);
    if (
      a.treasury.wood >= cost.wood + reserve.wood &&
      a.treasury.stone >= cost.stone + reserve.stone &&
      a.treasury.gold >= cost.gold + reserve.gold
    ) {
      candidates.push(id);
    }
  }
  if (!candidates.length) return;
  const pick = chooseAllianceResearch(s, a, candidates);
  const developer = allianceDevelopmentActor(s, a.allianceKey, actor) ?? actor;
  startAllianceResearch(s, developer, pick, now, { isLeader: true });
}

/** Pick the alliance tech that suits the alliance's situation; lower levels stay preferred for balance. */
export function chooseAllianceResearch(s: GameState, a: AllianceTerritory, candidates: AllianceResearchId[]): AllianceResearchId {
  const posts = a.structures.filter((x) => x.kind === 'watchpost').length;
  const atCap = posts >= watchpostCap(s, a.allianceKey);
  const damaged = a.structures.some((x) => x.status === 'burning' || x.status === 'ruined' || x.disconnectedAt);
  const threatened = a.structures.some((x) => s.marches.some((m) => m.targetId === x.id && m.kind === 'attack' && m.phase === 'outbound'));
  const building = a.structures.some((x) => x.status === 'building');
  const zones = allianceAccessibleZones(s, a.allianceKey);
  let frontier = false;
  for (const g of gatesOf(s)) {
    if (g.owner !== null && holdingAllianceKey(s, g) === a.allianceKey) continue;
    if ((zones.has(g.a) || zones.has(g.b)) && !isTerritoryTouchingGate(s, a.allianceKey, g)) { frontier = true; break; }
  }
  const weight = (id: AllianceResearchId): number => {
    let w = 1 / (1 + (a.research?.[id] ?? 0) * 0.5);
    if (id === 'watchpost_slots') w *= atCap && frontier ? 4 : frontier ? 1.8 : 0.6;
    if (id === 'build_speed') w *= building || frontier ? 1.8 : 1;
    if (id === 'repair_mastery') w *= damaged ? 3 : 0.9;
    if (id === 'garrison_defense') w *= threatened || damaged ? 2.5 : 1;
    if (id === 'treasury_income') w *= frontier || damaged ? 1 : 1.6;
    return w;
  };
  let total = 0;
  for (const id of candidates) total += weight(id);
  let roll = trand(s) * total;
  for (const id of candidates) { roll -= weight(id); if (roll <= 0) return id; }
  return candidates[candidates.length - 1];
}

const isHumanMember = (id: string) => id === 'player' || id.startsWith('mp:');
/** True for alliances led by or containing a human lord (Solo player or any Multiplayer human). */
export function isHumanAllianceKey(s: GameState, key: string): boolean {
  if (key === 'player' || key.startsWith('mp:') || (s.multiplayer && key.startsWith('mpa_'))) return true;
  if ((s.kingdom?.aiAlliances ?? []).some((ai) => ai.id === key)) return false;
  return membersOfKey(s, key).some(isHumanMember) || s.towns.some((t) => t.owner === key && isHumanMember(t.owner));
}

export function processTerritory(s: GameState, now: number) {
  if (!s.kingdom) return;
  if (s.territory && !s.territory.gateRingsV1) {
    migrateGateWatchposts(s);
    s.territory.gateRingsV1 = true;
  }
  bootstrapTerritory(s, now);
  const ts = s.territory;
  if (!ts) return;
  detectGateCaptures(s, now);
  processBotGenerals(s, now, botAwake);
  for (const a of ts.alliances) {
    accrueIncome(s, a, now);
    tickAllianceResearch(s, a, now);
    completeBuilds(s, a, now);
    processBotFireRepairs(s, a, now);
    processBurns(s, a, now);
    processFortressMove(s, a, now);
    a.breaches = a.breaches.filter((b) => b.until > now);
    refreshConnectivity(s, a, now);
    processCrumble(s, a, now);
    refreshConnectivity(s, a, now);
  }
}

/**
 * Alliance territory decisions for one bot, called only from that bot's own turn (awake bots only),
 * so sleeping bots never act. Allied members of the player's alliance only defend / donate.
 */
export function botConsiderTerritory(s: GameState, botId: string, now: number) {
  if (!s.territory) return;
  const key = allianceKeyOf(s, botId);
  if (!key) return;
  const a = allianceTerritory(s, key);
  if (!a) return;
  if (typeof a.aiNextAt === 'number' && a.aiNextAt > now) return;
  a.aiNextAt = now + (4 + Math.floor(trand(s) * 4)) * MIN;
  aiDonate(s, key, now);
  aiTreasurySink(s, key, botId, now);
  aiBuilders(s, key, now);
  if (aiDefend(s, key, now)) return;
  const humanLed = isHumanAllianceKey(s, key);
  if (!humanLed && aiAttackTerritory(s, key, botId, now)) return;
  if (!humanLed) {
    // Dismantle one disconnected Watchpost left behind by a Fortress move rather than letting it crumble.
    if (a.fortressMoveReadyAt !== undefined && !a.fortressMove && botAwake(s, botId, now)) {
      const cut = a.structures.find((st) => st.kind === 'watchpost' && st.status === 'intact' && st.disconnectedAt !== null);
      if (cut && now - cut.disconnectedAt! >= gameMinMs(s, DISCONNECT_CRUMBLE_GAME_MIN / 2)) demolishStructure(s, botId, cut.id, now);
    }
    botConsiderAllianceResearch(s, a, botId, now);
    if (fortressMoveHooks.bot?.(s, botId, now, () => trand(s))) return;
    aiExpand(s, key, now);
  }
  else {
    const fort = a.structures.find((x) => x.kind === 'fortress');
    if (fort?.status === 'ruined') rebuildFortress(s, botId, now);
  }
}

export function territoryNextEvent(s: GameState, t: number, limit: number): number {
  let best = limit;
  for (const a of s.territory?.alliances ?? []) {
    if (a.fortressMove && a.fortressMove.endsAt > t && a.fortressMove.endsAt < best) best = a.fortressMove.endsAt;
    if (a.activeResearch && a.activeResearch.endsAt > t && a.activeResearch.endsAt < best) best = a.activeResearch.endsAt;
    for (const st of a.structures) {
      if (st.status === 'building' && st.buildEndsAt > t && st.buildEndsAt < best) best = st.buildEndsAt;
      if (st.status === 'burning' && st.burnEndsAt !== null && st.burnEndsAt > t && st.burnEndsAt < best) best = st.burnEndsAt;
      const repairAt = botFireRepairAt(st);
      if (repairAt !== null && repairAt > t && repairAt < best) best = repairAt;
    }
  }
  return best;
}

// ---------- bootstrap ----------
function findFortressSpot(s: GameState, key: string): Point | null {
  const leader = leaderOfKey(s, key);
  if (!leader) return null;
  const zone = zoneAt(leader.x, leader.y);
  for (const r of [380, 460, 540, 320, 620, 700]) {
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const x = Math.round(leader.x + Math.cos(ang) * r), y = Math.round(leader.y + Math.sin(ang) * r);
      if (!spotOpen(s, x, y, zone, 'fortress') || clearOfTargets(s, x, y) || rivalTerritoryReason(s, key, x, y)) continue;
      return { x, y };
    }
  }
  const p = openSpotNear(s, leader.x + 400, leader.y, 'other', zone);
  if (!structureTerrainReason(p.x, p.y) && !gateTerritoryPlacementReason(s, p.x, p.y) && !rivalTerritoryReason(s, key, p.x, p.y) && !structureResourceReason(s, 'fortress', p.x, p.y)) return p;
  for (const r of [800, 900, 1000, 1200, 1400, 1600]) {
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      const x = Math.round(leader.x + Math.cos(ang) * r), y = Math.round(leader.y + Math.sin(ang) * r);
      if (!spotOpen(s, x, y, zone, 'fortress') || clearOfTargets(s, x, y) || rivalTerritoryReason(s, key, x, y)) continue;
      return { x, y };
    }
  }
  return null;
}

function nearestGateFor(s: GameState, key: string, from: Point): Gate | null {
  const zones = allianceAccessibleZones(s, key);
  let best: Gate | null = null, bd = Infinity;
  for (const g of gatesOf(s)) {
    if (!zones.has(g.a) && !zones.has(g.b)) continue;
    const held = g.owner !== null && holdingAllianceKey(s, g) === key;
    const d = dist(from.x, from.y, g.x, g.y) + (held ? 100000 : 0);
    if (d < bd) { bd = d; best = g; }
  }
  return best;
}

/** Seed a free intact Fortress near the leader plus one linked Watchpost aimed at the nearest gate. */
export function seedAllianceTerritory(s: GameState, key: string, now: number): boolean {
  const a = ensureAllianceTerritory(s, key, now);
  if (a.structures.some((x) => x.kind === 'fortress')) return false;
  const spot = findFortressSpot(s, key);
  if (!spot) return false;
  const fort = newStructure(s, key, 'fortress', spot.x, spot.y, now, 0, zeroT());
  a.structures.push(fort);
  const gate = nearestGateFor(s, key, fort);
  if (gate) {
    const dx = gate.x - fort.x, dy = gate.y - fort.y;
    const len = Math.hypot(dx, dy) || 1;
    for (const d of [540, 480, 580, 420, 610, 360]) {
      let placed = false;
      for (const rot of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.3, -1.3]) {
        const rx = (dx / len) * Math.cos(rot) - (dy / len) * Math.sin(rot), ry = (dx / len) * Math.sin(rot) + (dy / len) * Math.cos(rot);
        const x = Math.round(fort.x + rx * d), y = Math.round(fort.y + ry * d);
        if (!spotOpen(s, x, y, fort.zone) || clearOfTargets(s, x, y) || rivalTerritoryReason(s, key, x, y)) continue;
        if (!wouldConnect(s, key, x, y)) continue;
        a.structures.push(newStructure(s, key, 'watchpost', x, y, now, 0, { ...WATCHPOST_COST_BASE }));
        placed = true;
        break;
      }
      if (placed) break;
    }
  }
  a.gateHolders = {};
  for (const g of gatesOf(s)) a.gateHolders[g.id] = g.owner === null ? null : holdingAllianceKey(s, g);
  refreshConnectivity(s, a, now);
  return true;
}

/** Create territory records for active alliances that lack them (older saves, newly founded alliances). Never moves castles. */
export function bootstrapTerritory(s: GameState, now: number): number {
  if (!s.kingdom) return 0;
  territoryState(s);
  let n = 0;
  for (const key of territoryAllianceKeys(s)) {
    // Organically founded rival alliances raise their own Fortress over time (never pre-built).
    if (key !== 'player' && s.kingdom.aiAlliances.find((ai) => ai.id === key)?.organic) {
      if (!allianceTerritory(s, key)) ensureAllianceTerritory(s, key, now);
      continue;
    }
    const a = allianceTerritory(s, key);
    // Players choose where to place their own free Fortress, whichever human is currently bound.
    if (key === 'player' || (s.multiplayer && key.startsWith('mpa_'))) {
      if (!a) ensureAllianceTerritory(s, key, now);
      continue;
    }
    if (a && a.structures.some((x) => x.kind === 'fortress')) continue;
    if (seedAllianceTerritory(s, key, now)) n++;
  }
  return n;
}

// ---------- alliance AI (rival alliances and allied members) ----------
function aiDonate(s: GameState, key: string, now: number) {
  const a = allianceTerritory(s, key);
  if (!a) return;
  const modest = isHumanAllianceKey(s, key);
  for (const id of membersOfKey(s, key)) {
    if (!isBotLord(s, id)) continue;
    const t = s.towns.find((x) => x.owner === id);
    if (!t) continue;
    const give: Treasury = { wood: 0, stone: 0, gold: 0 };
    // Bot members of a human alliance donate only modestly from their own surplus.
    for (const k of TK) { const spare = t.resources[k] - 4000; if (spare > 1500) give[k] = Math.floor(spare * (modest ? 0.06 : 0.15)); }
    // Give the building resource the Treasury needs and avoid piling up a surplus of the other.
    const need = watchpostCost(s, key);
    for (const k of ['wood', 'stone'] as const) {
      const other = k === 'wood' ? 'stone' : 'wood';
      const have = a.treasury[k] / need[k];
      const otherHave = a.treasury[other] / need[other];
      if (have >= 1 && have > otherHave * 1.25 + 0.25) {
        give[k] = 0;
      } else if (a.treasury[k] < need[k] && (have < otherHave || otherHave === 0)) {
        const spare = t.resources[k] - 4000;
        if (spare > 1500) {
          const extra = Math.floor(spare * (modest ? 0.12 : 0.25));
          give[k] = Math.max(give[k], Math.min(extra, Math.max(0, Math.ceil(need[k] - a.treasury[k]))));
        }
      }
    }
    // Bot alliances short of the next Watchpost's cost collect that resource from members' spare stock,
    // so planned posts toward gates and Docks are not stuck waiting on one resource.
    if (!modest && watchpostCount(s, key, now) < watchpostCap(s, key)) {
      const cost = watchpostCost(s, key);
      for (const k of TK) {
        const gap = cost[k] - a.treasury[k] - give[k];
        if (gap <= 0) continue;
        const spare = t.resources[k] - 1500 - give[k];
        if (spare > 300) give[k] += Math.floor(Math.min(spare * 0.5, gap));
      }
    }
    if (TK.some((k) => give[k] > 0)) donateToTreasury(s, id, give, now);
  }
}

/** A single lord briefly helps its alliance with a modest donation or defensive reinforcement. */
export function botQuickAllianceHelp(s: GameState, botId: string, now: number, donate: boolean): void {
  const key = allianceKeyOf(s, botId);
  if (!key) return;
  const a = allianceTerritory(s, key);
  const t = s.towns.find((x) => x.owner === botId);
  if (!a || !t) return;
  for (const st of a.structures) {
    const threatened = projects(st) && s.marches.some((m) => m.targetId === st.id && m.kind === 'attack'
      && m.phase === 'outbound' && allianceKeyOf(s, m.owner) !== key);
    if (st.status !== 'burning' && !threatened) continue;
    if (countT(t.troops) < 60 || countT(st.garrison) >= 150) continue;
    if (s.marches.some((m) => m.owner === botId && m.targetId === st.id)) continue;
    const send: Troops = {};
    for (const u of UNIT_IDS) { const n = Math.floor((t.troops[u] ?? 0) * 0.2); if (n > 0) send[u] = n; }
    if (countT(send) < 10) continue;
    const probe = structureCombatHook.current?.validate;
    if (probe && probe(s, botId, { kind: 'reinforce', targetId: st.id, troops: send, heroId: null }) !== null) continue;
    if (startBotStructureMarch(s, botId, 'reinforce', st.id, send, now)) return;
  }
  if (donate) {
    const give: Treasury = { wood: 0, stone: 0, gold: 0 };
    for (const k of ['wood', 'stone', 'gold'] as const) {
      const spare = t.resources[k] - 5000;
      if (spare > 0) give[k] = Math.floor(Math.min(150, spare * 0.03));
    }
    if (give.wood || give.stone || give.gold) donateToTreasury(s, botId, give, now);
  }
}

function aiDefend(s: GameState, key: string, now: number): boolean {
  const a = allianceTerritory(s, key);
  if (!a) return false;
  let acted = false;
  for (const st of a.structures) {
    const threatened = projects(st) && s.marches.some((m) => m.targetId === st.id && m.kind === 'attack' && m.phase === 'outbound' && structureById(s, st.id)!.allianceKey !== allianceKeyOf(s, m.owner));
    if (st.status !== 'burning' && !threatened && !(projects(st) && countT(st.garrison) < 20)) continue;
    if (st.status !== 'burning' && !threatened && trand(s) > 0.25) continue;
    if (threatened && st.status !== 'burning' && countT(st.garrison) >= 150) continue;
    for (const id of membersOfKey(s, key)) {
      if (!isBotLord(s, id)) continue;
      if (botInactive(s.bots.find((b) => b.id === id), now)) continue;
      const t = s.towns.find((x) => x.owner === id);
      if (!t || countT(t.troops) < 60) continue;
      if (s.marches.some((m) => m.owner === id && m.targetId === st.id)) continue;
      const send: Troops = {};
      for (const u of UNIT_IDS) { const n = Math.floor((t.troops[u] ?? 0) * 0.3); if (n > 0) send[u] = n; }
      if (countT(send) < 10) continue;
      // Skip members whose route is closed or who cannot march right now, instead of trying and failing.
      const probe = structureCombatHook.current?.validate;
      if (probe && probe(s, id, { kind: 'reinforce', targetId: st.id, troops: send, heroId: null }) !== null) continue;
      if (!startBotStructureMarch(s, id, 'reinforce', st.id, send, now)) continue;
      acted = true;
      break;
    }
    if (acted) break;
  }
  return acted;
}

/** Candidate Watchpost spots that extend the network toward (tx, ty). */
function expansionCandidates(s: GameState, key: string, tx: number, ty: number): Point[] {
  const conn = connectedStructures(s, key);
  const out: { p: Point; score: number }[] = [];
  for (const c of conn) {
    const step = radiusOf(c) + WATCHPOST_RADIUS - LINK_OVERLAP - 30;
    const base = Math.atan2(ty - c.y, tx - c.x);
    for (const d of [step, Math.max(INTER_STRUCTURE_CLEARANCE + 20, step - 90), Math.max(INTER_STRUCTURE_CLEARANCE + 20, step - 180)]) {
      for (const rot of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1]) {
        const x = Math.round(c.x + Math.cos(base + rot) * d), y = Math.round(c.y + Math.sin(base + rot) * d);
        out.push({ p: { x, y }, score: dist(x, y, tx, ty) });
      }
    }
  }
  for (const c of connectedTerritoryNodes(s, key)) {
    if (!c.gateRing) continue;
    for (const side of gateShape(c).sides) {
      for (const [along, across] of [[0, 0], [0, 200], [0, -200], [250, 0], [250, 220], [250, -220], [450, 0]]) {
        const ux = Math.cos(side.angle), uy = Math.sin(side.angle);
        const x = Math.round(side.x + ux * along - uy * across), y = Math.round(side.y + uy * along + ux * across);
        out.push({ p: { x, y }, score: dist(x, y, tx, ty) });
      }
    }
  }
  out.sort((p, q) => p.score - q.score);
  return out.map((o) => o.p);
}

function aiExpand(s: GameState, key: string, now: number): boolean {
  const a = allianceTerritory(s, key);
  if (!a) return false;
  const fort = a.structures.find((x) => x.kind === 'fortress');
  if (!fort) return false;
  if (fort.status === 'ruined') { rebuildFortress(s, membersOfKey(s, key).find((m) => isBotLord(s, m)) ?? key, now); return true; }
  if (a.structures.some((x) => x.status === 'building')) return false;
  // Rebuild severed links first: aim a new post between the Fortress network and a disconnected post.
  const conn = connectivityOf(s, key).connected;
  const cut = a.structures.find((x) => projects(x) && !conn.has(x.id));
  const zones = allianceAccessibleZones(s, key);
  let target: Point | null = cut ? { x: cut.x, y: cut.y } : null;
  if (!target) {
    // Prefer unheld gates bordering accessible zones, then unheld landmarks in accessible zones.
    let bd = Infinity;
    for (const g of gatesOf(s)) {
      if (g.owner !== null && holdingAllianceKey(s, g) === key) continue;
      if (!zones.has(g.a) && !zones.has(g.b)) continue;
      if (isTerritoryTouchingGate(s, key, g)) continue;
      const d = territoryGapTo(s, key, g.x, g.y);
      if (d < bd) { bd = d; target = { x: g.x, y: g.y }; }
    }
    if (!target) {
      for (const l of [...landmarksOf(s), ...(s.trade?.docks ?? [])]) {
        if (l.owner !== null && holdingAllianceKey(s, l) === key) continue;
        if (!zones.has(zoneAt(l.x, l.y)) || isTerritoryTouchingTarget(s, key, l.x, l.y)) continue;
        const d = territoryGapTo(s, key, l.x, l.y);
        if (d < bd) { bd = d; target = { x: l.x, y: l.y }; }
      }
    }
  }
  if (!cut && target && territoryGapTo(s, key, target.x, target.y) < 700) {
    // Close to the objective already: try to anchor a post beside its neutral ring so the local-assault rule is met.
    if (tryAssaultAnchor(s, key, target, now)) return true;
  }
  if (!target) {
    // Territory already reaches its objectives from afar, but the local-assault rule needs a post close to the
    // objective's neutral ring. Add one closer post toward a gate or Dock the alliance wants.
    target = closerAssaultTarget(s, key);
    if (target) {
      if (watchpostCount(s, key, now) >= watchpostCap(s, key)) return false;
      const c0 = watchpostCost(s, key);
      if (!canPay(a.treasury, c0)) return false;
      const actor0 = allianceDevelopmentActor(s, key, membersOfKey(s, key).find((m) => isBotLord(s, m)));
      if (!actor0) return false;
      for (const p of assaultAnchorCandidates(target.x, target.y, connectedStructures(s, key), s)) {
        if (!canPlaceWatchpost(s, actor0, p.x, p.y, now).ok) continue;
        if (placeWatchpost(s, actor0, p.x, p.y, now) !== null) continue;
        const placed = a.structures[a.structures.length - 1];
        // Keep it only if it actually opens the assault; otherwise it wasted treasury.
        if (placed && anchorOpens(s, key, target, placed)) return true;
        if (placed) a.structures.pop();
        if (placed) { a.treasury.wood += c0.wood; a.treasury.stone += c0.stone; a.treasury.gold += c0.gold; }
      }
      return false;
    }
  }
  if (!target) return false;
  if (watchpostCount(s, key, now) >= watchpostCap(s, key)) return false;
  const cost = watchpostCost(s, key);
  if (!canPay(a.treasury, cost)) return false;
  const actor = allianceDevelopmentActor(s, key, membersOfKey(s, key).find((m) => isBotLord(s, m))) ?? key;
  if (key === 'player') return false; // the player's alliance expands only by player decision
  for (const p of expansionCandidates(s, key, target.x, target.y)) {
    if (!canPlaceWatchpost(s, actor, p.x, p.y, now).ok) continue;
    return placeWatchpost(s, actor, p.x, p.y, now) === null;
  }
  return false;
}

/**
 * A gate or Dock bordering the alliance's reachable zones that its territory comes near but cannot yet assault
 * under the local rule (needs a connected post within radius + TARGET_ATTACH_RANGE).
 */
function closerAssaultTarget(s: GameState, key: string): Point | null {
  const zones = allianceAccessibleZones(s, key);
  const conn = connectedStructures(s, key);
  if (!conn.length) return null;
  let best: Point | null = null, bd = Infinity;
  const consider = (x: number, y: number, owner: string | null) => {
    if (owner !== null && allianceKeyOf(s, owner) === key) return;
    if (isTerritoryTouchingTarget(s, key, x, y)) return;
    let near = Infinity;
    for (const st of conn) near = Math.min(near, dist(st.x, st.y, x, y));
    // Only when a post is already in the neighbourhood; otherwise normal expansion walks toward it.
    if (near > 1100 || near >= bd) return;
    bd = near; best = { x, y };
  };
  for (const g of gatesOf(s)) if (zones.has(g.a) || zones.has(g.b)) consider(g.x, g.y, g.owner);
  for (const d of s.trade?.docks ?? []) if (zones.has(zoneAt(d.x, d.y))) consider(d.x, d.y, d.owner);
  return best;
}

/** Spots just outside an objective's clearance that would put a Watchpost within local assault range. */
function assaultAnchorCandidates(tx: number, ty: number, conn: TerritoryStructure[], s?: GameState): Point[] {
  const out: { p: Point; d: number }[] = [];
  for (const r of [215, 240, 270, 300, 330, 355]) {
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      const p = { x: Math.round(tx + Math.cos(ang) * r), y: Math.round(ty + Math.sin(ang) * r) };
      let d = Infinity;
      for (const st of conn) d = Math.min(d, dist(st.x, st.y, p.x, p.y));
      out.push({ p, d });
    }
  }
  const gate = s ? gatesOf(s).find((g) => g.x === tx && g.y === ty) : undefined;
  if (gate) {
    for (const side of gateShape(gate).sides) {
      for (const r of [0, 180, 360, 500]) for (let i = 0; i < (r === 0 ? 1 : 12); i++) {
        const ang = i * Math.PI / 6;
        const p = { x: Math.round(side.x + Math.cos(ang) * r), y: Math.round(side.y + Math.sin(ang) * r) };
        let d = Infinity;
        for (const st of conn) d = Math.min(d, dist(st.x, st.y, p.x, p.y));
        out.push({ p, d });
      }
    }
  }
  out.sort((a, b) => a.d - b.d);
  return out.map((o) => o.p);
}

function anchorOpens(s: GameState, key: string, target: Point, placed: TerritoryStructure): boolean {
  // Judge the post as it will stand once construction finishes (building posts project nothing yet).
  const was = placed.status;
  placed.status = 'intact';
  refreshConnectivity(s, allianceTerritory(s, key)!, s.lastTick);
  const gate = gatesOf(s).find((g) => g.x === target.x && g.y === target.y);
  const opens = gate ? isTerritoryTouchingGate(s, key, gate) : isTerritoryTouchingTarget(s, key, target.x, target.y);
  placed.status = was;
  refreshConnectivity(s, allianceTerritory(s, key)!, s.lastTick);
  return opens;
}

/** Try to place one Watchpost beside an objective's neutral ring that opens the local assault. */
function tryAssaultAnchor(s: GameState, key: string, target: Point, now: number): boolean {
  const a = allianceTerritory(s, key);
  if (!a) return false;
  if (watchpostCount(s, key, now) >= watchpostCap(s, key)) return false;
  const c0 = watchpostCost(s, key);
  if (!canPay(a.treasury, c0)) return false;
  const actor0 = membersOfKey(s, key).find((m) => isBotLord(s, m));
  if (!actor0) return false;
  for (const p of assaultAnchorCandidates(target.x, target.y, connectedStructures(s, key), s)) {
    if (!canPlaceWatchpost(s, actor0, p.x, p.y, now).ok) continue;
    if (placeWatchpost(s, actor0, p.x, p.y, now) !== null) continue;
    const placed = a.structures[a.structures.length - 1];
    if (placed && anchorOpens(s, key, target, placed)) return true;
    if (placed) {
      a.structures.pop();
      a.treasury.wood += c0.wood; a.treasury.stone += c0.stone; a.treasury.gold += c0.gold;
    }
  }
  return false;
}

/** Rival attack on an enemy structure: used by tests and future rally hooks. */
export function territorySummaryFor(s: GameState, key: string, now: number) {
  const a = allianceTerritory(s, key);
  const conn = a ? connectivityOf(s, key).connected : new Set<string>();
  return {
    treasury: a ? { ...a.treasury } : zeroT(),
    income: treasuryIncomePerHour(s, key),
    cap: watchpostCap(s, key),
    count: watchpostCount(s, key, now),
    structures: (a?.structures ?? []).map((st) => ({
      id: st.id, kind: st.kind, x: st.x, y: st.y, status: st.status, connected: conn.has(st.id),
      buildEndsAt: st.buildEndsAt, burnEndsAt: st.burnEndsAt, disconnectedAt: st.disconnectedAt, foothold: isCapExempt(st, now),
      garrison: countT(st.garrison),
    })),
  };
}


// ---------- contested territory: rival attacks, allied builders, treasury sinks ----------

declare module './types' {
  interface GameState {
    /** Diagnostics for territory warfare (counts only). */
    territoryWars?: { attacks: number; rallies: number; burns: number; repairs: number; decrees: number; builders: number };
  }
}
export function territoryWarStats(s: GameState) {
  return (s.territoryWars ??= { attacks: 0, rallies: 0, burns: 0, repairs: 0, decrees: 0, builders: 0 });
}


const isBotLord = (s: GameState, id: string) => s.bots.some((b) => b.id === id);

function startBotStructureMarch(s: GameState, owner: string, kind: 'attack' | 'reinforce', targetId: string, troops: Troops, now: number): boolean {
  const start = structureCombatHook.current?.startMarch;
  if (!start) return false;
  return start(s, owner, { kind, targetId, troops, heroId: null }, now) === null;
}
const botAwake = (s: GameState, id: string, now: number) => structureCombatHook.current?.awake(s, id, now) ?? true;
const botPersonality = (s: GameState, id: string) => structureCombatHook.current?.personality(s, id) ?? null;
/** Would an attack march be accepted right now (route, gates, slots)? Checked without sending. */
function startProbe(s: GameState, owner: string, targetId: string, troops: Troops): string | null {
  const v = structureCombatHook.current?.validate;
  return v ? v(s, owner, { kind: 'attack', targetId, troops, heroId: null }) : null;
}

/** Allied bots send builders to friendly structures under construction while they are awake. */
function aiBuilders(s: GameState, key: string, now: number) {
  const a = allianceTerritory(s, key);
  if (!a) return;
  for (const st of a.structures) {
    if (st.status !== 'building' || st.builders.length >= BUILDER_MAX_ALLIES) continue;
    for (const id of membersOfKey(s, key)) {
      if (!isBotLord(s, id) || st.builders.includes(id)) continue;
      if (!botAwake(s, id, now)) continue;
      if (st.builders.length >= BUILDER_MAX_ALLIES) break;
      if (sendBuilders(s, id, st.id, now) === null) territoryWarStats(s).builders++;
    }
  }
}

/** Rival alliances spend surplus treasury on repairs and alliance decrees. */
function aiTreasurySink(s: GameState, key: string, botId: string, now: number) {
  const a = allianceTerritory(s, key);
  if (!a) return;
  const actor = key === 'player' ? botId : botId;
  for (const st of a.structures) {
    if (st.status !== 'burning' && st.status !== 'ruined') continue;
    // Keep the fire running in the background while reinforcements travel to put it out.
    if (st.status === 'burning') {
      const repairAt = botFireRepairAt(st);
      if (repairAt === null || now < repairAt || st.burnEndsAt === null || now >= st.burnEndsAt) continue;
      if (emergencyRepairCooldown(st, now) > 0) continue;
    }
    const before = st.status;
    if (emergencyRepair(s, actor, st.id, now) === null && before) territoryWarStats(s).repairs++;
  }
  // Decrees are a leader decision: bot members of a human alliance never proclaim them.
  const surplus = !isHumanAllianceKey(s, key) && TK.every((k) => a.treasury[k] >= ALLIANCE_DECREE_COST[k] * 3);
  if (surplus && (a.decreeReadyAt ?? 0) <= now) {
    const kind = (a.warBannerUntil ?? 0) > now ? 'harvest' : trand(s) < 0.6 ? 'war' : 'harvest';
    if (proclaimAllianceDecree(s, actor, kind, now) === null) territoryWarStats(s).decrees++;
  }
}

const tpow = (t: Troops, side: 'attack' | 'defense') => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0) * (side === 'attack' ? UNITS[u].attack : UNITS[u].defense), 0);

/** Rough attack/defense ratio for a structure assault. */
export function botStructureOdds(send: Troops, st: TerritoryStructure): number {
  return tpow(send, 'attack') / Math.max(1, tpow(structureDefenders(st).troops, 'defense'));
}

/** Enemy structures a rival alliance may strike: exposed posts first (burning, frontier watchposts, disconnected links). */
function enemyStructureTargets(s: GameState, key: string, from: Point): { st: TerritoryStructure; score: number }[] {
  const out: { st: TerritoryStructure; score: number }[] = [];
  for (const other of s.territory?.alliances ?? []) {
    if (other.allianceKey === key) continue;
    for (const st of other.structures) {
      if (!projects(st)) continue;
      // Already burning: piling on adds nothing, so leave it alone.
      if (st.status === 'burning') continue;
      // Another army from this alliance is already on its way there.
      if (s.marches.some((m) => m.targetId === st.id && m.kind === 'attack' && m.phase === 'outbound' && allianceKeyOf(s, m.owner) === key)) continue;
      const d = dist(from.x, from.y, st.x, st.y);
      if (d > 4200) continue;
      let score = 2 - d / 3000;
      if (st.kind === 'fortress') score += 0.6;
      if (st.kind === 'watchpost') score += 0.8;
      if (st.disconnectedAt) score += 0.6;
      if (countT(st.garrison) < 20) score += 0.5;
      out.push({ st, score });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * Rival alliance territory warfare. Called only on an awake bot's own turn.
 * Aggressive raiders and claimants strike more often; sometimes a second member joins as a rally.
 */
function aiAttackTerritory(s: GameState, key: string, botId: string, now: number): boolean {
  const t = s.towns.find((x) => x.owner === botId);
  if (!t || countT(t.troops) < 80) return false;
  const pers = botPersonality(s, botId);
  const chance = pers === 'raider' ? 0.55 : pers === 'claimant' ? 0.4 : pers === 'castellan' ? 0.2 : 0.1;
  if (trand(s) >= chance) return false;
  if (s.marches.some((m) => m.owner === botId && m.targetType === 'territory' && m.phase === 'outbound')) return false;
  const mind = s.bots.find((b) => b.id === botId);
  let targets = enemyStructureTargets(s, key, t);
  if (mind?.routine) {
    targets = targets.filter((c) => routineAllowsAttack(s, botId, c.st.id, now));
    if (targets.some((c) => targetAbsence(s, c.st.id, now) > 0)) {
      targets = [...targets].sort((a, c) => targetAbsence(s, a.st.id, now) - targetAbsence(s, c.st.id, now));
    }
  }
  if (!targets.length) return false;
  const share = pers === 'raider' || pers === 'claimant' ? 0.6 : 0.45;
  const send: Troops = {};
  // Keep at least 20% of troops home.
  for (const u of UNIT_IDS) { const n = Math.floor((t.troops[u] ?? 0) * Math.min(share, 0.8)); if (n > 0) send[u] = n; }
  bringSiegeEngines(t, send);
  if (countT(send) < 30) return false;
  // Estimate the odds from the visible garrison and only pick fights that look winnable.
  const margin = pers === 'raider' ? 1.15 : 1.3;
  const viable = targets.slice(0, 5).filter((c) => botStructureOdds(send, c.st) >= margin
    && startProbe(s, botId, c.st.id, send) === null);
  if (!viable.length) return false;
  const pick = viable[Math.floor(trand(s) * Math.min(3, viable.length))];
  const st = pick.st;
  if (!startBotStructureMarch(s, botId, 'attack', st.id, send, now)) return false;
  const march = [...s.marches].reverse().find((m) => m.owner === botId && m.targetId === st.id && m.kind === 'attack');
  if (!march) return false;
  // Rally: a second awake member contributes troops to the same strike.
  const rallyRoll = trand(s);
  if (rallyRoll < 0.45 && !leadsActiveRally(s, botId)) {
    for (const id of membersOfKey(s, key)) {
      if (id === botId || !isBotLord(s, id)) continue;
      if (!botAwake(s, id, now)) continue;
      const mt = s.towns.find((x) => x.owner === id);
      if (!mt || countT(mt.troops) < 80) continue;
      const join: Troops = {};
      for (const u of UNIT_IDS) { const n = Math.floor((mt.troops[u] ?? 0) * 0.4); if (n > 0) join[u] = n; }
      if (countT(join) < 20) continue;
      for (const u of UNIT_IDS) if (join[u]) mt.troops[u] = (mt.troops[u] ?? 0) - join[u]!;
      march.rallyAllies = [{ owner: id, troops: join }];
      march.label = 'Rally';
      territoryWarStats(s).rallies++;
      break;
    }
  }
  // startMarch already added this march; pushing it again duplicated the army.
  territoryWarStats(s).attacks++;
  if (st.allianceKey === 'player') {
    treport(s, 'Enemy army marching on your ' + (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost'), [allianceNameOf(s, key) + ' sent ' + (march.rallyAllies ? 'a rally' : 'an army') + ' against your ' + (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost') + '. Reinforce it!'], now);
  }
  return true;
}

setLandmarkBenefitCheck((st, _owner, x, y, holding) => holdingBenefitsActive(st, _owner, x, y, holding));

/** Remove legacy foothold Watchposts created by capturing gates. The gates' own territory rings replace them. */
export function migrateGateWatchposts(s: GameState): { removed: number; refunds: Record<string, Treasury> } {
  const removedIds = new Set<string>();
  const refunds: Record<string, Treasury> = {};
  const ts = s.territory;
  if (!ts) return { removed: 0, refunds };
  for (const a of ts.alliances) {
    const old = a.structures.filter((st) => st.kind === 'watchpost' && !!st.linkedGateId);
    // Include every alliance: older direct gate links may also need preserving.
    const live = a.structures.filter(projects);
    const oldLink = (x: TerritoryStructure, y: TerritoryStructure) => {
      if (x === y) return false;
      if (legacyGateLink(s, x, y)) return true;
      const maxDist = x.legacyLink && y.legacyLink
        ? Math.max(radiusOf(x) + radiusOf(y) - LINK_OVERLAP, legacyRadiusOf(x) + legacyRadiusOf(y) - LEGACY_LINK_OVERLAP)
        : radiusOf(x) + radiusOf(y) - LINK_OVERLAP;
      return dist(x.x, x.y, y.x, y.y) <= maxDist && structuresLink(s, x, y);
    };
    const fort = a.structures.find((x) => x.kind === 'fortress');
    const before = new Set<TerritoryStructure>();
    if (fort && projects(fort)) {
      before.add(fort);
      const q = [fort];
      for (let i = 0; i < q.length; i++) for (const y of live) {
        if (!before.has(y) && oldLink(q[i], y)) { before.add(y); q.push(y); }
      }
    }

    for (const st of old) {
      removedIds.add(st.id);
      const recorded = st.cost ?? zeroT();
      const paid = (recorded.wood ?? 0) + (recorded.stone ?? 0) + (recorded.gold ?? 0);
      // Free legacy footholds recorded a zero cost; refund half the base Watchpost value for those.
      const base = paid > 0 ? recorded : { wood: 3000, stone: 2200, gold: 750 };
      const refund = {
        wood: Math.round((base.wood ?? 0) * BURN_REFUND_SHARE),
        stone: Math.round((base.stone ?? 0) * BURN_REFUND_SHARE),
        gold: Math.round((base.gold ?? 0) * BURN_REFUND_SHARE),
      };
      a.treasury ??= zeroT();
      addTres(a.treasury, refund);
      const total = refunds[a.allianceKey] ?? zeroT();
      addTres(total, refund);
      refunds[a.allianceKey] = total;

      const remaining: Record<string, number> = { ...(st.garrison as Record<string, number>) };
      const give = (home: Town, troops: Troops) => {
        for (const u of UNIT_IDS) {
          const n = Math.max(0, troops[u] ?? 0);
          if (n) home.troops[u] = (home.troops[u] ?? 0) + n;
        }
      };
      const fallback = leaderOfKey(s, a.allianceKey);
      for (const g of st.garrisonBy ?? []) {
        const home = s.towns.find((town) => town.owner === g.owner) ?? fallback;
        const part: Troops = {};
        for (const u of UNIT_IDS) {
          const n = Math.min(remaining[u] ?? 0, g.troops[u] ?? 0);
          if (n > 0) { part[u] = n; remaining[u] = (remaining[u] ?? 0) - n; }
        }
        if (home) give(home, part);
        else for (const u of UNIT_IDS) remaining[u] = (remaining[u] ?? 0) + (part[u] ?? 0);
      }
      if (fallback) give(fallback, remaining as Troops);
      const ss = st as TerritoryStructure & { scouts?: number; scoutsBy?: { owner: string; count: number }[] };
      let scoutsLeft = ss.scouts ?? 0;
      for (const g of ss.scoutsBy ?? []) {
        const home = s.towns.find((town) => town.owner === g.owner) ?? fallback;
        if (home) { home.scouts = (home.scouts ?? 0) + g.count; scoutsLeft -= g.count; }
      }
      if (scoutsLeft > 0 && fallback) fallback.scouts = (fallback.scouts ?? 0) + scoutsLeft;
    }
    if (old.length) a.structures = a.structures.filter((st) => !old.includes(st));
    for (const b of a.breaches ?? []) if (b.footholdId && removedIds.has(b.footholdId)) b.footholdId = null;
    fields.delete(s);

    // Preserve every previously connected structure by attaching it to the gate ring that carried the old connection.
    const needs = () => {
      const now = connectivityOf(s, a.allianceKey).connected;
      return a.structures.some((st) => before.has(st) && !now.has(st.id));
    };
    if (before.size && needs()) {
      const preserve = (st: TerritoryStructure, gateId: string) => {
        const g = gatesOf(s).find((x) => x.id === gateId);
        if (!g || g.owner === null || holdingAllianceKey(s, g) !== a.allianceKey) return;
        if (!st.preservedGateLinks?.includes(gateId)) (st.preservedGateLinks ??= []).push(gateId);
      };
      for (const x of a.structures) {
        if (!before.has(x)) continue;
        for (const y of live) {
          if (!oldLink(x, y)) continue;
          if (old.includes(y) && y.linkedGateId) preserve(x, y.linkedGateId);
          else if (!old.includes(y) && legacyGateLink(s, x, y)) {
            for (const g of gatesOf(s)) if (touchesGate(x, g) && touchesGate(y, g)) preserve(x, g.id);
          }
        }
      }
      // A removed foothold chain can connect through another removed foothold.
      for (const removed of old) {
        const chain = new Set<TerritoryStructure>([removed]);
        const q = [removed];
        for (let i = 0; i < q.length; i++) for (const y of old) {
          if (!chain.has(y) && oldLink(q[i], y)) { chain.add(y); q.push(y); }
        }
        for (const x of a.structures) if (before.has(x) && q.some((y) => oldLink(x, y))) {
          for (const y of q) if (y.linkedGateId) preserve(x, y.linkedGateId);
        }
      }
      fields.delete(s);
    }
    const connected = connectivityOf(s, a.allianceKey).connected;
    for (const st of a.structures) if (before.has(st) && connected.has(st.id)) st.disconnectedAt = null;
  }

  if (removedIds.size) {
    for (const m of s.marches ?? []) {
      if (m.phase === 'returning' || !removedIds.has(m.targetId)) continue;
      const home = s.towns.find((town) => town.id === m.fromTownId) ?? s.towns.find((town) => town.owner === m.owner);
      if (!home) continue;
      for (const j of m.rallyAllies ?? []) {
        const ally = s.towns.find((town) => town.owner === j.owner);
        if (ally) for (const u of UNIT_IDS) if (j.troops[u]) ally.troops[u] = (ally.troops[u] ?? 0) + j.troops[u]!;
      }
      delete m.rallyAllies;
      m.phase = 'returning';
      m.tx = home.x; m.ty = home.y;
      m.sx = home.x; m.sy = home.y;
      delete m.path;
      m.arriveAt = s.lastTick;
      m.departAt = s.lastTick;
      m.targetId = home.id;
      m.targetType = 'town';
      m.label = 'Returning home';
    }
    const allies = [s.alliance].filter((x): x is NonNullable<typeof x> => !!x);
    for (const al of allies) {
      for (const r of [...(al.rallies ?? [])]) {
        if (r.phase !== 'prep' || !removedIds.has(r.targetId)) continue;
        const groups = [{ owner: 'player', troops: r.troops }, ...r.joined];
        for (const j of groups) {
          const home = s.towns.find((town) => town.owner === j.owner);
          if (home) for (const u of UNIT_IDS) if (j.troops[u]) home.troops[u] = (home.troops[u] ?? 0) + j.troops[u]!;
        }
        al.rallies = al.rallies.filter((x) => x !== r);
      }
    }
  }
  fields.delete(s);
  return { removed: removedIds.size, refunds };
}

export function resolveStructureAttack(s: GameState, attacker: string, structureId: string, troops: Troops, now: number, opts?: { heroId?: string | null; deferAttackerWounds?: boolean; siegeAllies?: { owner: string; troops: Troops }[] }): StructureAttackResult | null {
  return withDefenseReports(s, structureId, attacker, troops, undefined, now, false, () => resolveStructureAttackInner(s, attacker, structureId, troops, now, opts), opts?.heroId);
}
import { withDefenseReports, defenseResult, rememberBurnRecipients, reportBurnedDown } from './defenseReportHooks';

// ---------- moving the Alliance Fortress ----------
export const FORTRESS_MOVE_COST: Readonly<Treasury> = { wood: 850, stone: 1125, gold: 500 };
export const FORTRESS_MOVE_BUILD_GAME_MIN = 600; // 30 real min at Standard speed
export const FORTRESS_MOVE_COOLDOWN_GAME_MIN = 28800; // 24 real hours at Standard speed

export interface FortressMove {
  /** Id of the new Fortress. */
  id: string;
  /** Id of the Fortress being replaced. */
  fromId: string;
  x: number;
  y: number;
  zone: number;
  startedAt: number;
  endsAt: number;
  paid: Treasury;
  previousCooldown: number | null;
}

type MoveAlliance = Pick<AllianceState, 'rallies' | 'alliedRallies' | 'counterRallies'>;
const moveWorlds = new WeakMap<GameState, { alliances: () => MoveAlliance[]; isLeader: () => boolean }>();
/** Lets the Fortress move check rallies and leadership stored per human in a multiplayer world. */
export function attachFortressMoveWorld(s: GameState, w: NonNullable<ReturnType<typeof moveWorlds.get>>): void {
  moveWorlds.set(s, w);
}
/** Engine hook that turns back marches headed for a removed Fortress. */
export const fortressMoveHooks: {
  removed?: (s: GameState, m: March, now: number) => void;
  bot?: (s: GameState, botId: string, now: number, random: () => number) => boolean;
} = {};

function moveDurationText(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / MIN));
  const h = Math.floor(mins / 60), m = mins % 60;
  return h > 0 ? h + 'h' + (m ? ' ' + m + 'm' : '') : m + 'm';
}

function moveLeaderReason(s: GameState, actor: string): string | null {
  const key = actorKey(s, actor);
  if (!key || !territoryAllianceKeys(s).includes(key)) return 'Found an alliance to move its Alliance Fortress.';
  if (key === 'player') {
    if (actor !== 'player') return 'Only the alliance leader can move the Alliance Fortress.';
    if (s.multiplayer) {
      if (s.mpIsAllianceLeader === false) return 'Only the alliance leader can move the Alliance Fortress.';
      const w = moveWorlds.get(s);
      if (w && !w.isLeader()) return 'Only the alliance leader can move the Alliance Fortress.';
    }
    return null;
  }
  const human = humanAllianceByKey(s, key);
  if (human) return human.leader === actor ? null : 'Only the alliance leader can move the Alliance Fortress.';
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (!ai || isHumanAllianceKey(s, key) || !ai.members.includes(actor)) return 'Only the alliance leader can move the Alliance Fortress.';
  return null;
}

/** Why the Fortress itself cannot move right now because of combat, or null. */
export function fortressCombatBlock(s: GameState, fort: TerritoryStructure): string | null {
  if (fort.status === 'burning') return 'Your Alliance Fortress is burning — put out the fire before moving it.';
  if (s.marches.some((m) => m.targetId === fort.id && m.phase !== 'returning' &&
      (m.kind === 'attack' || m.kind === 'siege' || m.kind === 'capture' || m.allianceRole === 'rally' || m.allianceRole === 'alliedRally' || m.allianceRole === 'counterRally') &&
      allianceKeyOf(s, m.owner) !== fort.allianceKey)) return 'Your Alliance Fortress is under attack — wait until the attack is over.';
  const alliances: (MoveAlliance | undefined)[] = [s.alliance, ...(moveWorlds.get(s)?.alliances() ?? [])];
  for (const a of alliances) {
    if (!a) continue;
    if ([...(a.rallies ?? []), ...(a.alliedRallies ?? []), ...(a.counterRallies ?? [])].some((r) => r.targetId === fort.id))
      return 'A rally is gathered against your Alliance Fortress — wait until it is over.';
  }
  return null;
}

export function fortressMoveBuildMs(s: GameState, key: string): number {
  return Math.round(gameMinMs(s, FORTRESS_MOVE_BUILD_GAME_MIN) / allianceBuildSpeedMult(allianceResearchLevels(s, key)));
}

/** Whether the alliance can start a Fortress move now (does not check the chosen spot). */
export function fortressMoveBlock(s: GameState, actor: string, now: number): string | null {
  const leader = moveLeaderReason(s, actor);
  if (leader) return leader;
  const a = allianceTerritory(s, actorKey(s, actor));
  const fort = a?.structures.find((x) => x.kind === 'fortress');
  if (!a || !fort) return 'Your alliance needs an Alliance Fortress first.';
  if (fort.status === 'ruined') return 'Your Alliance Fortress has burned down — rebuild it first.';
  if (fort.status === 'building') return 'Your Alliance Fortress is still under construction.';
  if (a.fortressMove) return 'Your Alliance Fortress is already moving.';
  const combat = fortressCombatBlock(s, fort);
  if (combat) return combat;
  if ((a.fortressMoveReadyAt ?? 0) > now) return 'Your alliance can move its Fortress again in ' + moveDurationText(a.fortressMoveReadyAt! - now) + '.';
  if (!canPay(a.treasury, { ...FORTRESS_MOVE_COST })) return 'The Alliance Treasury needs ' + fmtT(FORTRESS_MOVE_COST) + ' to move the Fortress.';
  return null;
}

/** Placement rules for moving: normal Fortress rules, and only inside the alliance's current connected territory. */
export function canMoveFortressTo(s: GameState, actor: string, x: number, y: number): PlaceCheck {
  const leader = moveLeaderReason(s, actor);
  if (leader) return { ok: false, reason: leader };
  const key = actorKey(s, actor)!;
  const a = allianceTerritory(s, key);
  if (!a?.structures.some((f) => f.kind === 'fortress')) return { ok: false, reason: 'Your alliance needs an Alliance Fortress first.' };
  // Captured-gate territory belongs to its holder, but no structure may be built or moved into it.
  const gateTerritory = gateTerritoryPlacementReason(s, x, y);
  if (gateTerritory) return { ok: false, reason: gateTerritory };
  const terr = structureTerrainReason(x, y);
  if (terr) return { ok: false, reason: terr };
  const rx = Math.round(x), ry = Math.round(y);
  const clr = clearOfTargets(s, x, y) ?? clearOfTargets(s, rx, ry);
  if (clr) return { ok: false, reason: clr };
  const rival = rivalTerritoryReason(s, key, x, y);
  if (rival) return { ok: false, reason: 'This spot is inside another alliance\'s territory — move your Fortress within your own territory.' };
  if (!inConnectedTerritory(s, key, x, y) || !inConnectedTerritory(s, key, rx, ry))
    return { ok: false, reason: 'The new site must be inside your alliance\'s connected territory — pick a spot near your Fortress or a connected Watchpost.' };
  if (!clearOfCastles(s, x, y) || !clearOfCastles(s, rx, ry)) return { ok: false, reason: 'Too close to a castle — pick a more open spot.' };
  if (!clearOfStructures(s, x, y) || !clearOfStructures(s, rx, ry)) return { ok: false, reason: 'Too close to another alliance structure.' };
  const resource = structureResourceReason(s, 'fortress', rx, ry);
  if (resource) return { ok: false, reason: resource };
  return { ok: true };
}

export function moveFortress(s: GameState, actor: string, x: number, y: number, now: number): string | null {
  const block = fortressMoveBlock(s, actor, now);
  if (block) return block;
  const chk = canMoveFortressTo(s, actor, x, y);
  if (!chk.ok) return chk.reason;
  const key = actorKey(s, actor)!;
  const a = allianceTerritory(s, key)!;
  const fort = a.structures.find((f) => f.kind === 'fortress')!;
  accrueIncome(s, a, now);
  const paid = { ...FORTRESS_MOVE_COST };
  payT(a.treasury, paid);
  noteSpend(a, paid);
  const ms = fortressMoveBuildMs(s, key);
  a.fortressMove = {
    id: uid(s, 'af'), fromId: fort.id, x: Math.round(x), y: Math.round(y), zone: zoneAt(Math.round(x), Math.round(y)),
    startedAt: now, endsAt: now + ms, paid, previousCooldown: a.fortressMoveReadyAt ?? null,
  };
  a.fortressMoveReadyAt = now + gameMinMs(s, FORTRESS_MOVE_COOLDOWN_GAME_MIN);
  if (key === 'player') treport(s, 'Alliance Fortress move started', ['Paid ' + fmtT(paid) + ' from the Alliance Treasury. Your current Fortress keeps working until the new one is complete.'], now);
  return null;
}

function refundMove(a: AllianceTerritory): Treasury {
  const mv = a.fortressMove!;
  addTres(a.treasury, mv.paid);
  if (a.treasurySpent) for (const k of TK) a.treasurySpent[k] = Math.max(0, (a.treasurySpent[k] ?? 0) - mv.paid[k]);
  if (mv.previousCooldown === null) delete a.fortressMoveReadyAt;
  else a.fortressMoveReadyAt = mv.previousCooldown;
  delete a.fortressMove;
  return mv.paid;
}

export function cancelFortressMove(s: GameState, actor: string, now: number): string | null {
  const leader = moveLeaderReason(s, actor);
  if (leader) return leader === 'Only the alliance leader can move the Alliance Fortress.' ? 'Only the alliance leader can cancel a Fortress move.' : leader;
  const a = allianceTerritory(s, actorKey(s, actor));
  if (!a?.fortressMove) return 'Your alliance is not moving its Fortress.';
  accrueIncome(s, a, now);
  const paid = refundMove(a);
  if (a.allianceKey === 'player') treport(s, 'Alliance Fortress move cancelled', ['The full cost (' + fmtT(paid) + ') was refunded to the Alliance Treasury.'], now);
  return null;
}

/** Render-only view of a Fortress move's new site. Stored outside the alliance's structures so the current Fortress stays the only one. */
export function pendingFortressMoves(s: GameState): (TerritoryStructure & { fortressMove: true })[] {
  const out: (TerritoryStructure & { fortressMove: true })[] = [];
  for (const a of s.territory?.alliances ?? []) {
    const mv = a.fortressMove;
    if (!mv) continue;
    out.push({ ...previewStructure(a.allianceKey, 'fortress', mv.x, mv.y), id: mv.id, zone: mv.zone, status: 'building', buildStartedAt: mv.startedAt, buildEndsAt: mv.endsAt, placedAt: mv.startedAt, fortressMove: true });
  }
  return out;
}

/** Watchposts that would be connected if the Fortress stood at (x, y). Does not change the game. */
export function watchpostsAfterFortressMove(s: GameState, key: string, x: number, y: number): Set<string> | null {
  const a = allianceTerritory(s, key);
  const old = a?.structures.find((f) => f.kind === 'fortress');
  if (!a || !old) return null;
  const original = a.structures;
  const saved = original.map((st) => st.disconnectedAt);
  const next = { ...previewStructure(key, 'fortress', x, y), id: '__move_preview', placedAt: s.lastTick };
  try {
    a.structures = [next, ...original.filter((st) => st !== old)];
    fields.delete(s);
    return new Set(connectivityOf(s, key).connected);
  } finally {
    a.structures = original;
    original.forEach((st, i) => { st.disconnectedAt = saved[i]; });
    fields.delete(s);
  }
}

function processFortressMove(s: GameState, a: AllianceTerritory, now: number) {
  const mv = a.fortressMove;
  if (!mv) return;
  const old = a.structures.find((st) => st.id === mv.fromId && st.kind === 'fortress');
  if (!old || old.status === 'ruined') {
    // A destroyed Fortress stays destroyed under the normal burn-and-destroy rules.
    const paid = refundMove(a);
    if (a.allianceKey === 'player') treport(s, 'Alliance Fortress move cancelled', ['Your Alliance Fortress burned down, so the move was cancelled. The full cost (' + fmtT(paid) + ') was refunded.'], now);
    return;
  }
  if (mv.endsAt > now) return;
  // A Fortress under attack cannot slip away by finishing a move; the move completes once the danger passes.
  if (fortressCombatBlock(s, old)) return;

  if (!inConnectedTerritory(s, a.allianceKey, mv.x, mv.y) ||
      gateTerritoryPlacementReason(s, mv.x, mv.y) ||
      structureTerrainReason(mv.x, mv.y) || clearOfTargets(s, mv.x, mv.y) ||
      structureResourceReason(s, 'fortress', mv.x, mv.y) ||
      !clearOfCastles(s, mv.x, mv.y) ||
      allStructures(s).some((o) => dist(o.x, o.y, mv.x, mv.y) < INTER_STRUCTURE_CLEARANCE)) {
    const paid = refundMove(a);
    if (a.allianceKey === 'player') treport(s, 'Alliance Fortress move cancelled', ['The new site is no longer valid. Your Fortress remains where it was, and the full cost (' + fmtT(paid) + ') was refunded.'], now);
    return;
  }

  const next = newStructure(s, a.allianceKey, 'fortress', mv.x, mv.y, now, 0, old.cost ?? zeroT());
  next.id = mv.id;
  next.zone = mv.zone;
  if (old.emergencyRepairReadyAt !== undefined) next.emergencyRepairReadyAt = old.emergencyRepairReadyAt;
  next.buildStartedAt = mv.startedAt;
  // The whole garrison and all stationed scouts transfer to the new Fortress.
  next.garrison = old.garrison;
  next.garrisonBy = old.garrisonBy;
  const oldScouts = old as TerritoryStructure & StructureScouts;
  const nextScouts = next as TerritoryStructure & StructureScouts;
  if (oldScouts.scouts !== undefined) nextScouts.scouts = oldScouts.scouts;
  if (oldScouts.scoutsBy !== undefined) nextScouts.scoutsBy = oldScouts.scoutsBy;
  a.structures = [next, ...a.structures.filter((st) => st !== old)];
  delete a.fortressMove;
  fields.delete(s);

  for (const m of s.marches) {
    if (m.targetId !== old.id || m.phase === 'returning') continue;
    fortressMoveHooks.removed?.(s, m, now);
  }
  refreshConnectivity(s, a, now);
  const cut = a.structures.filter((st) => st.kind === 'watchpost' && projects(st) && st.disconnectedAt !== null).length;
  if (a.allianceKey === 'player') treport(s, 'Alliance Fortress moved', [
    'Your Alliance Fortress now stands in ' + zoneLabel(next.zone) + '. Its garrison and scouts moved with it.',
    ...(cut ? [cut + ' Watchpost' + (cut === 1 ? ' is' : 's are') + ' no longer connected and no longer give territory or income. Dismantle them for a 50% refund or reconnect them before they crumble.'] : []),
  ], now);
}
