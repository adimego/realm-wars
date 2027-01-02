import { routineSurpriseDue, takeSurpriseCheckIn, routineQuickDue, beginQuickSession, finishRoutineLogin, withRoutineQuickAction, withRoutineTime, routineNow, routineAllowsGrowth, migrateBotRoutines, botRoutineStatus, routineIsSleeping, workBreakCheck, nextRoutineLogin, chooseBotSession, routineRoll, routineAllowsAttack, recordRoutineAttack, PERSONA_ACTIVITY, targetAbsence } from './botRoutine';
import { battleCasualties, tierCasualties, retreatSurvivors, CASUALTY_ORDER_TEXT } from './tierCasualties';
import { reconcileJoinMoves, migrateStarterAllianceMoves } from './allianceJoinMove';
import { rebalanceResearchCost } from '../config/researchCosts';
import { embassyRallyMarchMult, botQuickAllianceHelp } from './territory';
import { sortReports } from './reports';
import { migrateAllianceHoldings } from './allianceHoldings';
import { holdsForLord } from './kingdom';
import { attachHoldingToAlliance } from './allianceHoldings';
import { pruneSoloWarAlertsRead } from './allianceWarAlerts';
import { beginKillTrace, endKillTrace, refreshRankings } from './rankings';
import {
  relocationCastleBounds, relocationNodeBounds, relocationMonsterBounds, relocationBoundsBlock,
  type RelocationBounds,
} from './relocationClearance';
import { invalidateHoldingIntel } from './intelInvalidation';
import { recordPushEvent } from './pushShared';
import { pathLength, pointAlongPath } from './pathing';
import { pathZoneCrossings, crossingGate } from './armyPathing';
import { cancelMarchedRally } from './humanAlliances';
import { canPassGate, findMarchPathForState, ORGANIC_MAP_VERSION } from './kingdom';
// Pure TypeScript simulation for Realm Wars. No React imports allowed here.
import { BUILDINGS, BUILDING_IDS, type BuildingId } from '../config/buildings';
import { UNITS, UNIT_IDS, UNIT_CLASS_NAMES, COUNTERS, COUNTER_BONUS, type UnitId, type UnitClass } from '../config/units';
import { HEROES, HERO_IDS, GEAR_MAX_TIER, RESEARCH, RESEARCH_IDS, heroXpForLevel, type HeroId, type GearSlot, type ResearchId } from '../config/heroes';
import {
  researchProductionMult, researchGatherSpeedMult, researchCarryMult, researchBuildSpeedMult, researchTrainSpeedMult,
  researchHealSpeedMult, researchHospitalCapMult, researchHuntDamageMult, researchHuntXpMult, researchHuntRewardMult, researchEnergyBonus,
  researchMarchSpeedMult, researchCavalrySpeedMult, researchScoutSpeedMult,
  researchCityDefenseBonus, researchMarchSlotBonus, researchUnitAttackMult, researchUnitDefenseMult, isCavalry, type ResearchLevels,
} from '../config/research';
import { PERSONALITIES, WAKE_SPREAD, type Personality } from '../config/ai';
import { STANDARD_SPEED, MAP_W, MAP_H, NODE_KINDS, NODE_NAMES, NODE_TIER_RATE, NODE_BASE_AMOUNT, NODE_GATHER_PER_MIN, NODE_RESPAWN_REAL_MIN, MONSTERS, MONSTER_POWER, BOSS_POWER_MULT, APEX_BOSSES, MONSTER_BY_KIND, monsterPool, regularLevels, tierForLevel, type MonsterTier, MONSTER_RESPAWN_REAL_MIN, BOSS_RESPAWN_REAL_MIN, MARCH, ENERGY, WOUNDED_SHARE, DEFENDER_WOUNDED_SHARE, HUNT_WOUNDED_SHARE, NEUTRAL_CAPTURE_WOUNDED_SHARE, footprintOnBlocked, spacingBetween, castleSpritesOverlap, MAP_EDGE_MARGIN, MAP_SPACING, ZONE_W, ZONE_H, type MapPlaceKind } from '../config/world';
import { freshTutorial } from './tutorial';
import { cleanRound, productionAtLevel, cityStorageAt, upgradeTotalCost, upgradeTimeMinutes, splitByMix, RESEARCH_COST_ANCHORS, RESEARCH_TIME_ANCHORS, interpGeo, hospitalBedsAt, heroHallEnergy, UPKEEP_ECONOMY_SCALE } from '../config/progression';
import { structureSiegeSources, structureNow, recordStructureWallHit, strikeWall, wallHitLines, wallHitDetail, bringSiegeEngines } from './wallDurability';
import { freshCityFeatures, warehouseProtection, barracksTrainSpeedBonus, academyResearchSpeedBonus, watchtowerDefenseBonus, gearCosts, gearTierLockReason, wallsDefenseAt, wallsAttackerLossMult, siegeAttackBonus, siegeTrainSpeedBonus, unitUnlocked, unitLockText, isSiegeUnit, monumentPowerBonus, hospitalHealSpeedMult } from './city';
export { hospitalHealSpeedMult };
import type { GameState, Town, Res, Troops, March, MarchKind, Hero, Report, BotMind, Quest, Monster, HuntProgress, BotHero } from './types';
import { migrateHeroesGear, heroStatBonuses, classBonusOf, skillLevel, cityHeroBonus, homeGarrisonBonus, botHeroOf, progressBotHero, botHeroSummary, emptyGear, type BonusMap } from './heroesGear';
import { HERO_SKILLS, SLOT_STATS } from '../config/heroSkills';
import type { ResearchLevels as RL } from '../config/research';
import { processExpeditions, expeditionHeroBusy, processOtherExpeditions, nextMultiplayerExpedition, unboundExpeditionHeroBusy } from './expeditions';
import { heroTraining, heroXpBonus, settleTraining, settleOtherTraining, processBotArena } from './heroTraining';
import { migrateChapters, noteChapterEvent } from './chapters';
import { migrateVassals } from './vassals';
import {
  processVassalTribute, canGuardVassal, stationVassalGuard, vassalGuardTroops,
} from './vassals';
import { landmarkBuffs, landmarkDef, landmarkDefenders, landmarksOf, troopCountOf, NEUTRAL_REGEN_MIN, LANDMARK_DEFS } from './landmarks';
import type { Landmark, BattleDetail, BattleHeroImpact } from './types';
import { casualtyRows, counterSwingText, spreadWounded } from './battleDetail';
import { hospitalize, hospitalizeIn, mergeTroops, capTroops, troopsDiff } from './wounds';
import {
  ensureKingdom, palaceStatus, zoneLabel, processPalaceEvent, processStrongholdRegen, crossZoneBlock, computeMarchPathForState, strongholdById, strongholdDefenders, strongholdDefensePower,
  palaceLockReason, palaceTowerBonus, heldBySameAlliance, allianceKeyOf, holderLabelOf, gatesOf, zoneAt, reachableZones, accruePoints,
  GRAND_PALACE_ID, countT as kCount, type StrongholdLike,
  tooCloseToGate, footprintNearBlocked, CASTLE_TERRAIN_MARGIN, nearestSpacedSpotInZone,
} from './kingdom';
import { setPalaceAlliance } from './landmarks';
setPalaceAlliance(allianceKeyOf);
export * from './landmarks';
import { ensureTrade, processTrade, tradeNextEvent, botConsiderTrade } from './trade';
import { botGrowthTurn, processBotGrowth, botSessionNext, botDrivenLoginScale, noteBotProgress, noteBotHuntWin, botHuntRoll, setBotGrowthScout, takeBotFollowUp, botOnExpeditionHero, botMayUpgradeCastle, botCasualArmyFull, botQuickCollect } from './botGrowth';
import { botConsiderFortressMove, weightedPick, botBuildingWeight, botResearchWeight, botPickGatherNode, botPickMonster } from './botBrain';
export * from './trade';
export * from './heroesGear';
export * from './alliances';
export * from './kingdom';
export * from './relocation';
export * from './royal';
export * from './territory';
export * from './aiAlliances';
export * from './vassals';
export * from './chapters';
export * from './expeditions';

export const MIN = 60_000;

// ---------- alliance hooks (filled by alliances.ts; avoids a circular import at module init) ----------
export interface AllianceHooks {
  beginReturn: (s: GameState, m: March, x: number, y: number, now: number) => void;
  defenderExtras: (s: GameState, town: Town) => Troops;
  applyDefenderLosses: (s: GameState, town: Town, losses: Troops, defBefore: Troops, now: number, wounded?: Troops) => string[];
  embassyDefenseLines: (s: GameState, town: Town) => string[];
  validate: (s: GameState, owner: string, kind: MarchKind, targetId: string) => string | null;
  tagMarch: (s: GameState, owner: string, m: March) => void;
  allowsBotTarget: (s: GameState, botId: string, targetOwner: string | null) => boolean;
  onArrive: (s: GameState, m: March, now: number) => boolean;
  onBattle: (s: GameState, attacker: string, defenderTownOwner: string | null, now: number, playerWon: boolean) => void;
  onPlayerVictory: (s: GameState, enemy: string | null) => void;
  onLandmarkAttack: (s: GameState, attacker: string, lm: Landmark, prevOwner: string | null, now: number) => void;
  botTurn: (s: GameState, botId: string, now: number) => void;
  botQuickTurn?: (s: GameState, botId: string, now: number) => void;
  botRallyTurn?: (s: GameState, botId: string, now: number, surprise?: boolean) => boolean;
  process: (s: GameState, now: number) => void;
  nextEvent: (s: GameState, from: number, to: number) => number;
  heroBusy: (s: GameState, heroId: HeroId) => boolean;
  landmarkExtraDefenders: (s: GameState, lm: Landmark) => Troops;
  landmarkDefenderLosses: (s: GameState, lm: Landmark, losses: Troops, defendersBefore: Troops, wounded?: Troops) => void;
}
export const allianceHooks: { current: AllianceHooks | null } = { current: null };
const AH = () => allianceHooks.current;
const RES_KEYS: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];

// ---------- helpers ----------
export function rand(s: GameState): number {
  // mulberry32
  let t = (s.rngState += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rint = (s: GameState, a: number, b: number) => a + Math.floor(rand(s) * (b - a + 1));
const pick = <T,>(s: GameState, arr: T[]): T => arr[Math.floor(rand(s) * arr.length)];
const uid = (s: GameState, p: string) => p + (s.nextId++).toString(36);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export const zeroRes = (): Res => ({ food: 0, wood: 0, stone: 0, gold: 0 });
export function troopCount(t: Troops): number { return UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0); }
export function troopPop(t: Troops): number { return UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0) * UNITS[u].pop, 0); }
export function siegeWeight(t: Troops, hero: HeroId | null): number {
  return UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0) * UNITS[u].siege, 0) + (hero ? HEROES[hero].siegeWeight : 0);
}
export function carryCapacity(t: Troops): number { return UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0) * UNITS[u].carry, 0); }

/**
 * Carry capacity of a gathering march: sum of each troop's carry stat, times the Academy Logistics bonus
 * (+10% per level). Heroes, skills and gear do not change carry (hero gather bonuses only speed gathering up).
 */
export function computeGatherCarryCapacity(research: ResearchLevels, troops: Troops): number {
  return carryCapacity(troops) * researchCarryMult(research);
}

/** Resources a gathering march brings home when left undisturbed: floor(min(capacity, node remaining)). */
export function gatherYield(capacity: number, remaining: number): number {
  return Math.floor(Math.min(Math.min(capacity, remaining), remaining));
}

/** Effective carry of one troop of this type, including the Logistics bonus. */
export function unitCarry(u: UnitId, research: ResearchLevels): number {
  return UNITS[u].carry * researchCarryMult(research);
}

/**
 * Pick the fewest available troops that can carry `targetAmount` (e.g. a node's remaining resources),
 * preferring the best haulers (highest carry per troop). If the whole army cannot cover it, returns all of it.
 * Returns {} when the target is empty or nothing is available.
 */
export function selectTroopsForCarry(available: Troops, targetAmount: number, carryMultiplier = 1): Troops {
  const out: Troops = {};
  if (!(targetAmount > 0)) return out;
  const order = UNIT_IDS.filter((u) => (available[u] ?? 0) > 0 && UNITS[u].carry > 0)
    .sort((a, b) => UNITS[b].carry - UNITS[a].carry || UNIT_IDS.indexOf(a) - UNIT_IDS.indexOf(b));
  let cap = 0;
  const eps = 1e-9;
  for (const u of order) {
    if (cap >= targetAmount - eps) break;
    const per = UNITS[u].carry * carryMultiplier;
    const need = Math.ceil((targetAmount - cap) / per - eps);
    const take = Math.min(available[u] ?? 0, Math.max(0, need));
    if (take > 0) { out[u] = take; cap += take * per; }
  }
  return out;
}

/**
 * Real-time gathering duration for a march, matching arriveGather: the amount it can take (min(capacity, remaining))
 * divided by the node rate, boosted by hero gather bonus, Logistics and game speed; minimum 15 s.
 */
export function gatherDurationMs(s: GameState, owner: string, node: { tier: number; amount: number; x?: number; y?: number }, troops: Troops, heroId: HeroId | null): number {
  const t = townOf(s, owner);
  const hero = marchHero(s, owner, heroId);
  const want = Math.min(computeGatherCarryCapacity(t?.research, troops), node.amount);
  const rate = NODE_GATHER_PER_MIN * NODE_TIER_RATE[node.tier - 1] * (1 + heroBonus(hero, s).gather) * researchGatherSpeedMult(t?.research) * (1 + landmarkBuffs(s, owner).gather + royalBuffsFor(s, owner).gather) * territoryGatherMult(s, owner, node) * (s.speed / STANDARD_SPEED);
  return Math.max(MIN * 0.25, (want / rate) * MIN);
}
function addTroops(a: Troops, b: Troops, sign = 1) { for (const u of UNIT_IDS) { const v = (a[u] ?? 0) + sign * (b[u] ?? 0); if (v > 0) a[u] = v; else delete a[u]; } }
function canAfford(have: Res, cost: Res | Partial<Res>, mult = 1) { return RES_KEYS.every((k) => have[k] >= (cost[k] ?? 0) * mult); }
function pay(have: Res, cost: Res | Partial<Res>, mult = 1) { for (const k of RES_KEYS) have[k] -= (cost[k] ?? 0) * mult; }
function dist(ax: number, ay: number, bx: number, by: number) { return Math.hypot(ax - bx, ay - by); }

export function townOf(s: GameState, owner: string): Town | undefined { return s.towns.find((t) => t.owner === owner); }
export function playerTown(s: GameState): Town { return townOf(s, 'player')!; }
export function townById(s: GameState, id: string): Town | undefined { return s.towns.find((t) => t.id === id); }
export function heroById(s: GameState, id: HeroId | null): Hero | undefined { return id ? s.heroes.find((h) => h.id === id) : undefined; }

export function storageCap(t: Town): number { return cityStorageAt(t.buildings.castle, t.buildings.warehouse); }
export function hospitalCap(t: Town): number { return Math.round(hospitalCapBase(t) * researchHospitalCapMult(t.research)); }
export function marchSlots(s: GameState, owner: string): number {
  const t = townOf(s, owner); if (!t) return 0;
  let n = MARCH.baseSlots;
  for (const l of [5, 10, 15, 20, 22, 24]) if (t.buildings.castle >= l) n++;
  n += researchMarchSlotBonus(t.research);
  return n;
}
export function energyMax(s: GameState): number { const p = playerTown(s); return ENERGY.baseMax + heroHallEnergy(p.buildings.herohall) + researchEnergyBonus(p.research); }
export function hospitalCapBase(t: Town): number { return hospitalBedsAt(t.buildings.hospital); }

/**
 * Construction of buildings that start unbuilt (level 0) in a new game.
 * `castle` is the Castle level required before construction may begin.
 */
export const CONSTRUCT: Partial<Record<BuildingId, { castle: number; seconds: number; cost: Res }>> = {
  barracks: { castle: 1, seconds: 5, cost: { food: 60, wood: 80, stone: 30, gold: 0 } },
  walls: { castle: 2, seconds: 10, cost: { food: 30, wood: 60, stone: 120, gold: 0 } },
  hospital: { castle: 3, seconds: 30, cost: { food: 120, wood: 140, stone: 100, gold: 20 } },
  herohall: { castle: 4, seconds: 30, cost: { food: 140, wood: 160, stone: 120, gold: 40 } },
  academy: { castle: 3, seconds: 45, cost: { food: 160, wood: 160, stone: 140, gold: 60 } },
  warehouse: { castle: 1, seconds: 15, cost: { food: 80, wood: 120, stone: 80, gold: 0 } },
  watchtower: { castle: 2, seconds: 15, cost: { food: 60, wood: 100, stone: 120, gold: 0 } },
  marketplace: { castle: 5, seconds: 30, cost: { food: 120, wood: 140, stone: 80, gold: 20 } },
  smithy: { castle: 6, seconds: 30, cost: { food: 100, wood: 140, stone: 120, gold: 20 } },
  tavern: { castle: 4, seconds: 30, cost: { food: 140, wood: 140, stone: 80, gold: 30 } },
  embassy: { castle: 5, seconds: 45, cost: { food: 150, wood: 160, stone: 160, gold: 60 } },
  siegeWorkshop: { castle: 8, seconds: 45, cost: { food: 120, wood: 200, stone: 120, gold: 40 } },
  heroMonument: { castle: 10, seconds: 45, cost: { food: 150, wood: 150, stone: 200, gold: 60 } },
  goldmine: { castle: 3, seconds: 30, cost: { food: 100, wood: 110, stone: 80, gold: 0 } },
};

/** Castle level needed to construct a level-0 building (1 when there is no special requirement). */
export function constructCastleReq(b: BuildingId): number { return CONSTRUCT[b]?.castle ?? 1; }

/** Why a level-0 building cannot be constructed yet, or null if it is constructible (or already built). */
export function constructLockReason(t: Town, b: BuildingId): string | null {
  if (t.buildings[b] > 0) return null;
  const req = constructCastleReq(b);
  return t.buildings.castle < req ? `Unlocks at Castle Lv ${req}` : null;
}

export function buildingCost(b: BuildingId, toLevel: number): Res {
  const d = BUILDINGS[b];
  if (toLevel === 1 && CONSTRUCT[b]) {
    const c = CONSTRUCT[b]!;
    return { food: c.cost.food, wood: c.cost.wood, stone: c.cost.stone, gold: c.cost.gold };
  }
  return splitByMix(upgradeTotalCost(b, Math.max(2, toLevel)), d.baseCost);
}
/**
 * Build duration in real ms. Upgrade times follow the rescaled curve (real minutes at Standard speed,
 * scaled by the game speed); Academy / Barracks endgame perks and Castle endgame construction perks apply.
 */
export function buildingTimeMs(s: GameState, t: Town, b: BuildingId, toLevel: number): number {
  if (toLevel === 1 && CONSTRUCT[b]) {
    let cms = CONSTRUCT[b]!.seconds * 1000;
    return cms;
  }
  const realMin = upgradeTimeMinutes(b, Math.max(2, toLevel)) * (STANDARD_SPEED / Math.max(1, s.speed));
  let ms = realMin * MIN;
  ms /= researchBuildSpeedMult(t.research);
  ms /= 1 + cityHeroBonus(s, t.owner).build;
  ms /= 1 + landmarkBuffs(s, t.owner).build + royalBuffsFor(s, t.owner).build;
  ms /= 1 + castleConstructionBonus(t.buildings.castle);
  return ms;
}
/** Castle Lv 21 and 23 each speed up all city construction by 3%. */
export function castleConstructionBonus(castle: number): number { return (castle >= 21 ? 0.03 : 0) + (castle >= 23 ? 0.03 : 0); }
const PRODUCER_OF: Partial<Record<keyof Res, BuildingId>> = Object.fromEntries(BUILDING_IDS.filter((id) => BUILDINGS[id].produces).map((id) => [BUILDINGS[id].produces, id]));
export function productionPerHour(t: Town, res: keyof Res): number {
  const b = PRODUCER_OF[res];
  if (!b) return 0;
  const lvl = t.buildings[b];
  if (lvl <= 0) return 0;
  // Table is real-time per hour at Standard speed; the sim works in game hours.
  let rate = productionAtLevel(lvl) / STANDARD_SPEED;
  rate *= researchProductionMult(t.research, res);
  if (t.buildings.castle >= 25) rate *= 1.10; // Castle Lv 25 Endgame perk: all production +10%
  return rate;
}

function report(s: GameState, kind: Report['kind'], title: string, lines: string[], at: number, win?: boolean): Report {
  if (kind === 'battle' && !lines.includes(CASUALTY_ORDER_TEXT)) lines.push(CASUALTY_ORDER_TEXT);
  const r: Report = { id: uid(s, 'r'), at, kind, title, lines, win };
  s.reports.unshift(r);
  if (s.reports.length > 80) { sortReports(s.reports); s.reports.length = 80; }
  return r;
}
/** Attach a structured breakdown to a report that was just created (no-op when no report was written). */
function withDetail(r: Report | null | undefined, detail: BattleDetail | null): void {
  if (r && detail) r.battleDetail = detail;
}

function questProgress(s: GameState, track: Quest['track'], n = 1) {
  for (const q of s.quests) if (q.track === track) q.progress = Math.min(q.goal, q.progress + n);
}

// ---------- new game ----------
const INITIAL_NODES = 14;
const INITIAL_MONSTERS = 7;
const BOT_NAMES = ['Ironvale', 'Dunmoor', 'Redhollow', 'Silverfen', 'Oakenshield', 'Blackbriar', 'Highmarch', 'Thornwick'];
const PERSONALITY_ORDER: Personality[] = ['steward', 'raider', 'castellan', 'claimant'];
/** Bots placed around the player before the kingdom layout (the rest are added across the outer zones by ensureKingdom). */
const HOME_START_BOTS = 4;


// ---------- map placement (river/rock/tree exclusion + spacing) ----------
interface Placed { x: number; y: number; kind: MapPlaceKind; ref: object; res?: boolean; structure?: 'fortress' | 'watchpost'; resource?: object }

/** Visible map entities that occupy space: all castles, live nodes, living monsters. */
function placedEntities(s: GameState, skip?: object): Placed[] {
  const out: Placed[] = [];
  for (const t of s.towns) if (t !== skip) out.push({ x: t.x, y: t.y, kind: 'castle', ref: t });
  for (const n of s.nodes) if (n !== skip && n.respawnAt === null) out.push({ x: n.x, y: n.y, kind: 'other', ref: n, res: true });
  for (const m of s.monsters) if (m !== skip && m.alive) out.push({ x: m.x, y: m.y, kind: 'other', ref: m, res: true });
  for (const l of landmarksOf(s)) if ((l as object) !== skip) out.push({ x: l.x, y: l.y, kind: 'other', ref: l });
  for (const g of s.kingdom?.gates ?? []) if ((g as object) !== skip) out.push({ x: g.x, y: g.y, kind: 'other', ref: g });
  for (const g of s.kingdom?.towers ?? []) if ((g as object) !== skip) out.push({ x: g.x, y: g.y, kind: 'other', ref: g });
  return out;
}

/** Terrain, edge, gate clearance (and castle terrain margin) check shared by placement and save sanitizing. */
function terrainClear(x: number, y: number, kind: MapPlaceKind): boolean {
  if (footprintOnBlocked(x, y, kind) || tooCloseToGate(x, y, kind)) return false;
  if (kind === 'castle' && footprintNearBlocked(x, y, kind, CASTLE_TERRAIN_MARGIN)) return false;
  return true;
}

function fitsTerrainAndEdge(x: number, y: number, kind: MapPlaceKind): boolean {
  const edge = MAP_EDGE_MARGIN[kind];
  if (x < edge || y < edge || x > MAP_W - edge || y > MAP_H - edge) return false;
  return terrainClear(x, y, kind);
}

function fitsAgainst(x: number, y: number, kind: MapPlaceKind, others: Placed[]): boolean {
  const edge = MAP_EDGE_MARGIN[kind];
  if (x < edge || y < edge || x > MAP_W - edge || y > MAP_H - edge) return false;
  if (!terrainClear(x, y, kind)) return false;
  return spacingOk(x, y, kind, others);
}

function canPlaceAt(s: GameState, x: number, y: number, kind: MapPlaceKind, skip?: object): boolean {
  return fitsAgainst(x, y, kind, placedEntities(s, skip));
}

/** Terrain-valid lattice points (step 10) per kind, computed once. */
const candidateCache: Partial<Record<MapPlaceKind, { x: number; y: number }[]>> = {};
const zoneCandidateCache: Partial<Record<MapPlaceKind, { x: number; y: number }[]>> = {};
/** While true, placement stays inside the original top-left zone (used while a new realm is generated, before the kingdom is laid out). */
let legacyZoneOnly = false;
function terrainCandidates(kind: MapPlaceKind): { x: number; y: number }[] {
  const cache = legacyZoneOnly ? zoneCandidateCache : candidateCache;
  let pts = cache[kind];
  if (!pts) {
    pts = [];
    const edge = MAP_EDGE_MARGIN[kind];
    const maxX = legacyZoneOnly ? ZONE_W : MAP_W, maxY = legacyZoneOnly ? ZONE_H : MAP_H;
    if (legacyZoneOnly) {
      for (let y = edge; y <= maxY - edge; y += 20) for (let x = edge; x <= maxX - edge; x += 20) {
        if (!footprintOnBlocked(x, y, kind)) pts.push({ x, y });
      }
    } else {
      // Scan the whole kingdom: barrier corridors and the regal walls differ from zone to zone.
      for (let y = edge; y <= MAP_H - edge; y += 20) for (let x = edge; x <= MAP_W - edge; x += 20) {
        if (footprintOnBlocked(x, y, kind) || tooCloseToGate(x, y, kind)) continue;
        if (kind === 'castle' && footprintNearBlocked(x, y, kind, CASTLE_TERRAIN_MARGIN)) continue;
        pts.push({ x, y });
      }
    }
    cache[kind] = pts;
  }
  return pts;
}

function spacingOk(x: number, y: number, kind: MapPlaceKind, others: Placed[]): boolean {
  const res = kind === 'other' && !legacyZoneOnly;
  for (let i = 0; i < others.length; i++) {
    const o = others[i];
    const dx = o.x - x, dy = o.y - y;
    if (o.structure) {
      if (structureOverlapsResource(o.structure, o.x, o.y, x, y, o.resource)) return false;
      continue;
    }
    if (dx >= 420 || dx <= -420 || dy >= 420 || dy <= -420) continue;
    const need = spacingBetween(kind, o.kind, res, !!o.res && !legacyZoneOnly);
    if (dx * dx + dy * dy < need * need) return false;
  }
  return true;
}

/**
 * Closest terrain-valid spot to (fx, fy).
 * Prefers a spot that also meets the minimum spacing. If the map is too crowded for that
 * (legacy saves with many entities), falls back to the nearest terrain-valid spot so nothing
 * is ever left on water, a boulder or trees. Returns null only if no terrain-valid spot exists.
 */
function nearestValidSpot(kind: MapPlaceKind, fx: number, fy: number, others: Placed[]): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null, bestD = Infinity;
  let loose: { x: number; y: number } | null = null, looseD = Infinity;
  for (const p of terrainCandidates(kind)) {
    const d = dist(p.x, p.y, fx, fy);
    if (d < looseD) { loose = p; looseD = d; }
    if (d < bestD && spacingOk(p.x, p.y, kind, others)) { best = p; bestD = d; }
  }
  return best ?? loose;
}

/** Well-spaced, terrain-valid candidate whose nearest neighbour is as far away as possible, or null. */
function farthestSpacedSpot(kind: MapPlaceKind, others: Placed[]): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null, bestD = -1;
  for (const p of terrainCandidates(kind)) {
    let dmin = Infinity;
    let ok = true;
    for (const o of others) {
      const d = dist(p.x, p.y, o.x, o.y);
      if (d < spacingBetween(kind, o.kind, kind === 'other' && !legacyZoneOnly, !!o.res && !legacyZoneOnly)) { ok = false; break; }
      if (d < dmin) dmin = d;
    }
    if (!ok) continue;
    if (dmin > bestD) { bestD = dmin; best = p; }
  }
  return best;
}

/** Keep newly spawned or roaming resources and monsters from overlapping alliance structures. */
function avoidAllianceStructures(s: GameState, others: Placed[], resource: object | undefined): Placed[] {
  if (!s.territory) return others;
  for (const a of s.territory.alliances) {
    for (const st of a.structures ?? []) others.push({ x: st.x, y: st.y, kind: 'other', ref: st, structure: st.kind, resource });
    if (a.fortressMove) others.push({ x: a.fortressMove.x, y: a.fortressMove.y, kind: 'other', ref: a.fortressMove, structure: 'fortress', resource });
  }
  return others;
}

function resourceBounds(s: GameState, ref: object | undefined): RelocationBounds | null {
  if (!ref) return null;
  const n = s.nodes.find((x) => x === ref);
  if (n) return relocationNodeBounds(n);
  const m = s.monsters.find((x) => x === ref);
  return m ? relocationMonsterBounds(m) : null;
}

/** Nearby terrain-valid spot for a resource that must move away from a castle. */
function nearestResourceSpot(s: GameState, ref: object, bounds: RelocationBounds, fx: number, fy: number): { x: number; y: number } | null {
  const others = avoidAllianceStructures(s, placedEntities(s, ref), ref);
  const castles = s.towns.map((t) => ({ t, b: relocationCastleBounds(s, t) }));
  const zone = zoneAt(fx, fy);
  const clearOfCastles = (x: number, y: number) =>
    castles.every(({ t, b }) => !relocationBoundsBlock(b, t.x, t.y, bounds, x, y));
  const local: { x: number; y: number }[] = [];
  for (let r = 10; r <= 360; r += 10) {
    const count = Math.max(8, Math.ceil(2 * Math.PI * r / 20));
    for (let i = 0; i < count; i++) {
      const a = i / count * Math.PI * 2;
      local.push({ x: Math.round(fx + Math.cos(a) * r), y: Math.round(fy + Math.sin(a) * r) });
    }
  }
  // Keep the resource nearby; only require that visible objects do not overlap.
  const nearby = others.filter((o) => Math.abs(o.x - fx) < 900 && Math.abs(o.y - fy) < 900)
    .map((o) => ({ o, b: o.res ? resourceBoundsForPlaced(o) : null }));
  for (const p of local) {
    if (!clearOfCastles(p.x, p.y)) continue;
    if (s.kingdom && zoneAt(p.x, p.y) !== zone) continue;
    let free = true;
    for (const { o, b: ob } of nearby) {
      if (o.kind === 'castle') continue;
      if (o.structure) {
        if (structureOverlapsResource(o.structure, o.x, o.y, p.x, p.y, o.resource)) { free = false; break; }
        continue;
      }
      if (ob) {
        if (Math.abs(p.x - o.x) < bounds.halfW + ob.halfW &&
            p.y + bounds.top < o.y + ob.bottom && o.y + ob.top < p.y + bounds.bottom) { free = false; break; }
      } else if (Math.hypot(p.x - o.x, p.y - o.y) < MAP_SPACING.otherOther) { free = false; break; }
    }
    if (free && fitsTerrainAndEdge(p.x, p.y, 'other')) return p;
  }
  let best: { x: number; y: number } | null = null, bd = Infinity;
  for (const p of terrainCandidates('other')) {
    const d = Math.hypot(p.x - fx, p.y - fy);
    if (d < bd && clearOfCastles(p.x, p.y)) { best = p; bd = d; }
  }
  return best ? { x: best.x, y: best.y } : null;
}

function resourceBoundsForPlaced(o: Placed): RelocationBounds | null {
  const r = o.ref as Partial<Monster> & Partial<import('./types').Node>;
  if (typeof r.alive === 'boolean') return relocationMonsterBounds(o.ref as Monster);
  return relocationNodeBounds(r as import('./types').Node);
}

/** A completed castle upgrade grows the sprite; move neighboring nodes and monsters just far enough apart. */
function separateUpgradedCastle(s: GameState, t: Town, before: RelocationBounds) {
  const after = relocationCastleBounds(s, t);
  const check = (ref: Monster | import('./types').Node, getBounds: () => RelocationBounds) => {
    if (Math.abs(ref.x - t.x) >= 300 || Math.abs(ref.y - t.y) >= 300) return;
    const bounds = getBounds();
    if (!relocationBoundsBlock(after, t.x, t.y, bounds, ref.x, ref.y)) return;
    // Only resolve overlaps introduced by this upgrade.
    if (relocationBoundsBlock(before, t.x, t.y, bounds, ref.x, ref.y)) return;
    const spot = nearestResourceSpot(s, ref, bounds, ref.x, ref.y);
    if (spot) moveResourceFromGrowingCastle(s, ref, spot);
  };
  for (const n of s.nodes) if (n.respawnAt === null) check(n, () => relocationNodeBounds(n));
  for (const m of s.monsters) if (m.alive) check(m, () => relocationMonsterBounds(m));
}

function moveResourceFromGrowingCastle(s: GameState, ref: Monster | import('./types').Node, spot: { x: number; y: number }) {
  ref.x = spot.x; ref.y = spot.y;
  for (const m of s.marches) {
    if (m.targetId === ref.id) { m.tx = spot.x; m.ty = spot.y; }
  }
}

/** Random terrain-valid, well-spaced spot. `skip` is the entity being respawned (its old spot stays available). */
function randomValidSpot(s: GameState, kind: MapPlaceKind, skip?: object, avoidStructures = false): { x: number; y: number } {
  const others = placedEntities(s, skip);
  if (avoidStructures) avoidAllianceStructures(s, others, skip ?? {});
  const pts = terrainCandidates(kind);
  const n = pts.length;
  if (n === 0) return { x: MAP_W / 2, y: MAP_H / 2 };
  const start = Math.floor(rand(s) * n);
  const stride = 1 + Math.floor(rand(s) * Math.max(1, n - 1));
  // walk the candidate list in a seed-dependent order until a well-spaced spot is found
  let idx = start;
  for (let k = 0; k < n; k++) {
    const p = pts[idx];
    if (spacingOk(p.x, p.y, kind, others)) return { x: p.x, y: p.y };
    idx = (idx + stride) % n;
  }
  // stride may share a factor with n; fall back to a linear scan
  for (let k = 0; k < n; k++) {
    const p = pts[(start + k) % n];
    if (spacingOk(p.x, p.y, kind, others)) return { x: p.x, y: p.y };
  }
  const old = skip as { x: number; y: number } | undefined;
  if (old && typeof old.x === 'number') {
    const resource = resourceBounds(s, skip);
    if (kind === 'other' && resource) {
      const overlapsCastle = (x: number, y: number) => s.towns.some((t) =>
        relocationBoundsBlock(relocationCastleBounds(s, t), t.x, t.y, resource, x, y));
      if (overlapsCastle(old.x, old.y)) {
        const safe = nearestResourceSpot(s, skip!, resource, old.x, old.y);
        if (safe) return safe;
      }
    }
    return { x: old.x, y: old.y };
  }
  return nearestValidSpot(kind, MAP_W / 2, MAP_H / 2, others) ?? { x: pts[0].x, y: pts[0].y };
}

/** Move a map entity and keep any marches tied to it pointing at the new spot. */
function relocateEntity(s: GameState, ref: { id: string; x: number; y: number }, kind: MapPlaceKind, x: number, y: number) {
  const ox = ref.x, oy = ref.y;
  ref.x = x; ref.y = y;
  for (const m of s.marches) {
    if (m.targetId === ref.id && m.phase !== 'returning') { m.tx = x; m.ty = y; }
    if (kind === 'castle') {
      if (m.fromTownId === ref.id && m.phase !== 'returning' && m.sx === ox && m.sy === oy) { m.sx = x; m.sy = y; }
      if (m.phase === 'returning' && m.tx === ox && m.ty === oy) { m.tx = x; m.ty = y; }
    }
  }
}

/**
 * Fix an existing map: any castle, live node or living monster that sits on the river, a boulder or a tree
 * exclusion zone or breaks the minimum spacing is moved to the nearest dry, well-spaced spot.
 * Valid entities never move. Used when loading saves made before these rules existed.
 */
export function sanitizeMapPlacement(s: GameState, hiddenHost?: Town): number {
  if (!Array.isArray(s.towns) || !Array.isArray(s.nodes) || !Array.isArray(s.monsters)) return 0;
  const all: { ref: { id: string; x: number; y: number }; kind: MapPlaceKind; res?: boolean }[] = [];
  for (const t of s.towns) all.push({ ref: t, kind: 'castle' });
  for (const n of s.nodes) if (n.respawnAt === null) all.push({ ref: n, kind: 'other', res: true });
  for (const m of s.monsters) if (m.alive) all.push({ ref: m, kind: 'other', res: true });
  const accepted: Placed[] = [];
  let moved = 0;
  for (const e of all) {
    // Existing saved maps may contain castles that were deliberately relocated closer together.
    let existing = accepted;
    if (e.kind === 'other' && e.res) {
      // Preserve castles deliberately relocated beside resource nodes and monsters.
      const rb = resourceBoundsForPlaced({ x: e.ref.x, y: e.ref.y, kind: e.kind, ref: e.ref, res: true });
      if (rb) existing = accepted.filter((o) => {
        if (o.kind !== 'castle') return true;
        if (hiddenHost && o.ref === hiddenHost) return true;
        return relocationBoundsBlock(relocationCastleBounds(s, o.ref as Town), o.x, o.y, rb, e.ref.x, e.ref.y);
      });
    }
    if (e.kind === 'castle') {
      existing = accepted.filter((o) => {
        if (o.kind !== 'castle') return true;
        // The hidden multiplayer host is invisible and must not push visible castles away.
        if (hiddenHost && (e.ref === hiddenHost || o.ref === hiddenHost)) return false;
        return castleSpritesOverlap(o.x, o.y, e.ref.x, e.ref.y);
      });
    }
    if (fitsAgainst(e.ref.x, e.ref.y, e.kind, existing)) { accepted.push({ x: e.ref.x, y: e.ref.y, kind: e.kind, ref: e.ref, res: e.res }); continue; }
    const spot = nearestValidSpot(e.kind, e.ref.x, e.ref.y, accepted);
    const spaced = !!spot && spacingOk(spot.x, spot.y, e.kind, accepted);
    const terrainOk = fitsTerrainAndEdge(e.ref.x, e.ref.y, e.kind);
    // Move when a fully valid spot exists, or when the current spot is on blocked terrain / off the edge.
    // A crowded legacy entity that is already on open ground stays put if no spaced spot exists, so reloads are stable.
    if (spot && (spaced || !terrainOk) && (spot.x !== e.ref.x || spot.y !== e.ref.y)) { relocateEntity(s, e.ref, e.kind, spot.x, spot.y); moved++; }
    accepted.push({ x: e.ref.x, y: e.ref.y, kind: e.kind, ref: e.ref, res: e.res });
  }
  return moved;
}

/**
 * Fresh-game cleanup: move any castle, live node or living monster that breaks terrain, edge, gate clearance or spacing
 * to the nearest fully valid spot inside its own zone (so ring tiers and the home-zone boss stay put). Valid entities never move.
 */
function respaceKingdomPlacement(s: GameState): number {
  const all: { ref: { id: string; x: number; y: number }; kind: MapPlaceKind; res?: boolean }[] = [];
  for (const t of s.towns) all.push({ ref: t, kind: 'castle' });
  for (const n of s.nodes) if (n.respawnAt === null) all.push({ ref: n, kind: 'other', res: true });
  for (const m of s.monsters) if (m.alive) all.push({ ref: m, kind: 'other', res: true });
  const accepted: Placed[] = [];
  // Fixed fixtures keep their full clearance from anything this pass moves.
  for (const l of landmarksOf(s)) accepted.push({ x: l.x, y: l.y, kind: 'other', ref: l });
  for (const g of s.kingdom?.gates ?? []) accepted.push({ x: g.x, y: g.y, kind: 'other', ref: g });
  for (const g of s.kingdom?.towers ?? []) accepted.push({ x: g.x, y: g.y, kind: 'other', ref: g });
  let moved = 0;
  for (const e of all) {
    if (fitsAgainst(e.ref.x, e.ref.y, e.kind, accepted)) { accepted.push({ x: e.ref.x, y: e.ref.y, kind: e.kind, ref: e.ref, res: e.res }); continue; }
    const zone = zoneAt(e.ref.x, e.ref.y);
    const best = nearestSpacedSpotInZone(e.ref.x, e.ref.y, e.kind, zone, accepted, !!e.res);
    if (best) { relocateEntity(s, e.ref, e.kind, best.x, best.y); moved++; }
    accepted.push({ x: e.ref.x, y: e.ref.y, kind: e.kind, ref: e.ref, res: e.res });
  }
  return moved;
}

export function newGame(now: number, seed = Math.floor(Math.random() * 1e9)): GameState {
  const s: GameState = {
    version: 1, seed, rngState: seed >>> 0, createdAt: now, lastTick: now, speed: STANDARD_SPEED, nextId: 1,
    towns: [], bots: [], heroes: [], energy: 0, energyUpdatedAt: now, nodes: [], monsters: [], marches: [], sieges: [], reports: [],
    researchTreeV2: true, overhaulV1: true, speedups: 10, materials: 0, medals: 0, quests: [], stats: { hunts: 0, gathers: 0, upgrades: 0, trained: 0, researched: 0 },
    tutorial: freshTutorial(),
    huntProgress: freshHuntProgress(),
    city: freshCityFeatures(),
  };
  // Everyone starts fresh: bots begin at Castle Lv 1 with the same starter city as the player.
  const playerBuildings = () => ({ castle: 1, farm: 1, lumber: 1, quarry: 1, goldmine: 0, barracks: 0, hospital: 0, academy: 0, herohall: 0, walls: 0, warehouse: 0, watchtower: 0, marketplace: 0, smithy: 0, tavern: 0, embassy: 0, siegeWorkshop: 0, heroMonument: 0 });
  legacyZoneOnly = true;
  let px = ZONE_W * 0.5 + rint(s, -150, 150), py = ZONE_H * 0.52 + rint(s, -120, 120);
  if (!canPlaceAt(s, px, py, 'castle')) ({ x: px, y: py } = randomValidSpot(s, 'castle'));
  s.towns.push({ id: 'town_player', owner: 'player', name: 'My Castle', x: px, y: py, buildings: playerBuildings(),
    resources: { food: 400, wood: 400, stone: 320, gold: 160 }, troops: { militia: 40, archer: 10 }, wounded: {},
    buildQueue: [], trainQueue: [], healQueue: [], researchQueue: [], research: {}, siegeId: null });

  // 4 neighbours here; ensureKingdom adds the rest so all 33 bots spread evenly (4-5 per outer zone) across the 8 outer zones.
  const botCount = HOME_START_BOTS;
  for (let i = 0; i < botCount; i++) {
    const ang = (i / botCount) * Math.PI * 2 + rand(s) * 0.5;
    const rad = 520 + rand(s) * 380;
    let x = clamp(px + Math.cos(ang) * rad * 1.25, 120, ZONE_W - 120);
    let y = clamp(py + Math.sin(ang) * rad * 0.95, 120, ZONE_H - 120);
    // Prefer the ring position around the player; if it is blocked by terrain or spacing,
    // use the well-spaced open-meadow candidate farthest from every castle already placed.
    // Placing stubborn castles this way keeps all 8 castles at full spacing on every seed,
    // which nearest-spot fallbacks could not guarantee once rocks and trees are excluded.
    if (!canPlaceAt(s, x, y, 'castle')) {
      const spot = farthestSpacedSpot('castle', placedEntities(s));
      ({ x, y } = spot ?? randomValidSpot(s, 'castle'));
    }
    const id = 'bot' + (i + 1);
    s.towns.push({ id: 'town_' + id, owner: id, name: BOT_NAMES[i], x, y, buildings: playerBuildings(),
      resources: { food: 400, wood: 400, stone: 320, gold: 160 },
      troops: { militia: 40, archer: 10 }, wounded: {},
      buildQueue: [], trainQueue: [], healQueue: [], researchQueue: [], research: {}, siegeId: null });
    const personality = PERSONALITY_ORDER[i % 4];
    const sleepStart = (22 + rand(s) * 3) % 24; // 22:00 - 01:00
    const sleepLen = 6.5 + rand(s) * 2.5;
    s.bots.push({ id, personality, sleepStart, sleepEnd: (sleepStart + sleepLen) % 24,
      wakeOnAlert: clamp(PERSONALITIES[personality].wakeOnAlert + (rand(s) * 2 - 1) * WAKE_SPREAD, 0.02, 0.98),
      nextLoginAt: now + rint(s, 2, 20) * MIN, groggyWakeAt: null, pendingAlerts: [], lastActionAt: now });
  }

  s.heroes = HERO_IDS.map((id) => ({ id, unlocked: HEROES[id].medalsToUnlock === 0, level: 1, xp: 0, gear: emptyGear(), medals: 0, skills: Object.fromEntries(HERO_SKILLS[id].map((k) => [k.id, 1])) }));
  s.energy = energyMax(s);

  // nodes: spread across the map, tiers rise toward the center
  const cx = ZONE_W / 2, cy = ZONE_H / 2;
  for (let i = 0; i < INITIAL_NODES; i++) {
    let x = rint(s, 80, ZONE_W - 80), y = rint(s, 80, ZONE_H - 80);
    if (!canPlaceAt(s, x, y, 'other')) {
      let found = false;
      for (let tries = 0; tries < 300 && !found; tries++) {
        x = rint(s, 80, ZONE_W - 80); y = rint(s, 80, ZONE_H - 80);
        if (canPlaceAt(s, x, y, 'other')) found = true;
      }
      if (!found) ({ x, y } = randomValidSpot(s, 'other'));
    }
    const dc = dist(cx, cy, x, y) / 1400;
    let tier = dc < 0.18 ? 5 : dc < 0.32 ? 4 : dc < 0.48 ? 3 : dc < 0.66 ? 2 : 1;
    if (rand(s) < 0.25) tier = clamp(tier + (rand(s) < 0.5 ? -1 : 1), 1, 5);
    const kind = NODE_KINDS[i % 4];
    const amt = NODE_BASE_AMOUNT[tier - 1];
    s.nodes.push({ id: uid(s, 'n'), kind, tier, x, y, amount: amt, maxAmount: amt, gathererMarchId: null, respawnAt: null });
  }
  for (let i = 0; i < INITIAL_MONSTERS; i++) spawnMonster(s, i);
  // Stagger the first wander so the starting monsters don't all move on the same second.
  s.monsters.forEach((m, i) => {
    const frac = s.monsters.length > 1 ? i / (s.monsters.length - 1) : 0.5;
    m.roamAt = now + Math.round((15 + 15 * frac) * MIN);
  });
  ensureTierSpread(s);
  // Landmarks are placed by the kingdom layout below (1 per outer zone + the Grand Palace).
  legacyZoneOnly = false;
  // Lay out the 9-zone kingdom: the starting realm moves into Southreach, gates, landmarks and rival zones are added.
  ensureKingdom(s, now, { newGame: true });
  ensureTrade(s, now);
  // The pre-layout starter realm is generated on the legacy top-left patch, which overlaps painted mountains; when the
  // random home zone is the outer zone covering that patch, crowded fallback spots can survive the move. Re-space them.
  respaceKingdomPlacement(s);
  s.quests = makeQuests();
  report(s, 'info', 'Welcome to Realm Wars', ['Build up your castle, gather from resource nodes, hunt monsters with your hero, and attack rival castles to plunder their stores.', 'Speedups are earned only through play: hunts, quests and victories.'], now);
  s.reportsSeenIds = s.reports.map((r) => r.id);
  migrateHeroesGear(s);
  migrateTrainedScouts(s);
  migrateStarterAllianceMoves(s, now);
  migrateBotRoutines(s);
  return s;
}

function makeQuests(): Quest[] {
  const q = (id: string, title: string, desc: string, track: Quest['track'], goal: number, rewardSpeedupMin: number, reward: Partial<Res>): Quest =>
    ({ id, title, desc, goal, progress: 0, claimed: false, rewardSpeedupMin, reward, track });
  return [
    q('q1', 'First Foundations', 'Upgrade any building 3 times.', 'upgrade', 3, 5, { wood: 100 }),
    q('q2', 'Raise an Army', 'Train 50 troops.', 'train', 50, 5, { food: 120 }),
    q('q3', 'Foragers', 'Complete 3 gathering marches.', 'gather', 3, 10, { stone: 100 }),
    q('q4', 'Monster Hunter', 'Defeat 3 monsters.', 'hunt', 3, 15, { gold: 60 }),
    q('q5', 'Scholar', 'Complete 2 Academy researches.', 'research', 2, 10, { gold: 40 }),
    q('q6', 'Beast Slayer', 'Defeat 10 monsters.', 'hunt', 10, 30, { gold: 160 }),
    q('q7', 'Growing Realm', 'Upgrade buildings 15 times.', 'upgrade', 15, 30, { wood: 400, stone: 400 }),
  ];
}


/** With fewer nodes, make sure every node tier still appears at least once. */
function ensureTierSpread(s: GameState) {
  for (let tier = 1; tier <= 5; tier++) {
    if (s.nodes.some((n) => n.tier === tier)) continue;
    const counts = [0, 0, 0, 0, 0, 0];
    for (const n of s.nodes) counts[n.tier]++;
    let best = s.nodes[0], bestScore = Infinity;
    for (const n of s.nodes) {
      if (counts[n.tier] < 2) continue;
      const score = Math.abs(n.tier - tier);
      if (score < bestScore) { best = n; bestScore = score; }
    }
    best.tier = tier;
    best.maxAmount = NODE_BASE_AMOUNT[tier - 1];
    best.amount = best.maxAmount;
  }
}

function monsterPower(s: GameState, level: number, boss: boolean): number {
  return Math.round(MONSTER_POWER[level] * (boss ? BOSS_POWER_MULT : 1) * (0.9 + rand(s) * 0.2));
}

/** Turn a map monster into the given roster entry at the given level. */
function applyMonsterDef(m: Monster, def: (typeof MONSTERS)[number], level: number) {
  m.kind = def.kind; m.name = def.name; m.art = def.art; m.level = level; m.boss = !!def.boss; m.tier = def.tier;
}

/** Pick a regular monster of tier at level (level is clamped into the tier's regular range). */
function setRegularMonster(s: GameState, m: Monster, tier: MonsterTier, level: number) {
  const lv = regularLevels(tier);
  level = Math.max(lv[0], Math.min(lv[lv.length - 1], level));
  applyMonsterDef(m, pick(s, monsterPool(tier, level)), level);
  m.power = monsterPower(s, level, false);
}

function setApexBoss(s: GameState, m: Monster, def: (typeof MONSTERS)[number]) {
  applyMonsterDef(m, def, def.minLevel);
  m.power = monsterPower(s, def.minLevel, true);
}


// ---------- hunt progress: monster levels scale with the player's own hunts ----------
/** Regular (non-apex) monster levels in ascending order; apex levels 5 / 10 / 15 are bosses only. */
export const REGULAR_MONSTER_LEVELS: number[] = [1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14];
/** Ladder steps the spawn curve advances per player kill (about two kills per level). */
const HUNT_STEP_PER_KILL = 0.55;
const HUNT_SPREAD = 0.72;

export function freshHuntProgress(): HuntProgress {
  return { totalKills: 0, killsByLevel: {}, highestDefeatedLevel: 0 };
}

function killsAtLevel(p: HuntProgress, level: number): number {
  const v = (p.killsByLevel as Record<string, number> | undefined)?.[String(level)];
  return typeof v === 'number' && isFinite(v) ? Math.max(0, v) : 0;
}

/** Ladder index of a level (boss levels map onto the regular level just below them). */
function ladderIndexAtOrBelow(level: number): number {
  let idx = 0;
  REGULAR_MONSTER_LEVELS.forEach((l, i) => { if (l <= level) idx = i; });
  return idx;
}

/**
 * Position of the player's hunting frontier on the regular-level ladder (0 = Lv 1).
 * Every player kill advances it by ~0.55 steps, and defeating a high level (or an Apex Boss)
 * pulls it straight up to that band.
 */
export function huntLadderPosition(p: HuntProgress): number {
  const total = Math.max(0, Number(p.totalKills) || 0);
  let pos = total * HUNT_STEP_PER_KILL;
  const h = Math.max(0, Number(p.highestDefeatedLevel) || 0);
  if (h > 0) {
    let reached: number;
    if (h === 5 || h === 10 || h === 15) {
      const next = REGULAR_MONSTER_LEVELS.findIndex((l) => l > h);
      reached = next === -1 ? REGULAR_MONSTER_LEVELS.length - 1 : next;
    } else reached = ladderIndexAtOrBelow(h);
    const extra = Math.max(0, killsAtLevel(p, h) - 1) * 0.35;
    pos = Math.max(pos, reached + extra);
  }
  return Math.min(REGULAR_MONSTER_LEVELS.length - 1, pos);
}

/** Spawn weights per regular level for the given hunt progress (sums to 1). */
export function monsterLevelWeights(progress: HuntProgress): { level: number; weight: number }[] {
  const total = Math.max(0, Number(progress.totalKills) || 0);
  const highest = Math.max(0, Number(progress.highestDefeatedLevel) || 0);
  if (total === 0 && highest === 0) {
    // Fresh map: strong Lv 1 bias.
    return REGULAR_MONSTER_LEVELS.map((level) => ({ level, weight: level === 1 ? 0.7 : level === 2 ? 0.3 : 0 }));
  }
  const pos = huntLadderPosition(progress);
  const raw = REGULAR_MONSTER_LEVELS.map((level, i) => ({ level, weight: Math.exp(-((i - pos) ** 2) / (2 * HUNT_SPREAD * HUNT_SPREAD)) }));
  const sum = raw.reduce((a, b) => a + b.weight, 0);
  return raw.map((w) => ({ level: w.level, weight: w.weight / sum }));
}

/**
 * Level for a respawning regular monster, based on the player's hunt progress.
 * Safety floor: if fewer than 2 living monsters are at or below the highest level the player has
 * defeated (at least Lv 1), the respawn is kept at or below that level so easy targets remain.
 */
export function pickNextMonsterLevel(progress: HuntProgress, existingMonsters: Monster[], rng: () => number, exclude?: Monster): number {
  let weights = monsterLevelWeights(progress);
  const cap = Math.max(1, Number(progress.highestDefeatedLevel) || 0);
  const approachable = existingMonsters.filter((m) => m !== exclude && m.alive && m.level <= cap).length;
  if (approachable < 2) {
    const low = weights.filter((w) => w.level <= cap);
    const sum = low.reduce((a, b) => a + b.weight, 0);
    if (sum <= 0) return Math.min(cap, REGULAR_MONSTER_LEVELS.filter((l) => l <= cap).pop() ?? 1);
    weights = low.map((w) => ({ level: w.level, weight: w.weight / sum }));
  }
  let roll = rng();
  for (const w of weights) {
    if (w.weight <= 0) continue;
    roll -= w.weight;
    if (roll < 0) return w.level;
  }
  for (let i = weights.length - 1; i >= 0; i--) if (weights[i].weight > 0) return weights[i].level;
  return 1;
}

/** Record a monster victory by the player. */
function recordPlayerHunt(s: GameState, level: number) {
  const p = (s.huntProgress ??= freshHuntProgress());
  p.totalKills = (Number(p.totalKills) || 0) + 1;
  p.killsByLevel ??= {};
  p.killsByLevel[level] = killsAtLevel(p, level) + 1;
  p.highestDefeatedLevel = Math.max(Number(p.highestDefeatedLevel) || 0, level);
}

/** Whether a tier's Named Apex Boss has been unlocked by the player's hunting progress. */
export function apexUnlocked(s: GameState, tier: MonsterTier): boolean {
  if (tier === 1) return true;
  const p = s.huntProgress ?? freshHuntProgress();
  const h = Number(p.highestDefeatedLevel) || 0;
  // A player victory over Skarr (Lv 5) or Kragor (Lv 10) already lifts highestDefeatedLevel past these thresholds.
  if (tier === 2) return h >= 4;
  return h >= 9;
}

function addApexBoss(s: GameState, def: (typeof MONSTERS)[number], now: number) {
  const spot = randomValidSpot(s, 'other');
  const m: Monster = { id: uid(s, 'm'), kind: '', name: '', art: '', level: 1, boss: false, x: spot.x, y: spot.y, power: 0, alive: true, respawnAt: null, roamAt: now + MONSTER_ROAM_MS };
  setApexBoss(s, m, def);
  s.monsters.push(m);
}

/**
 * Bring Tier 2 / Tier 3 Named Apex Bosses onto the map once the player has reached their tier.
 * Never removes a boss that is already on the map. Announces each newly arrived boss once.
 */
export function ensureProgressiveApexBosses(s: GameState, now: number, announce = true): number {
  if (!Array.isArray(s.monsters)) return 0;
  let added = 0;
  for (const def of APEX_BOSSES) {
    if (s.monsters.some((m) => m.kind === def.kind)) continue;
    if (!apexUnlocked(s, def.tier)) continue;
    addApexBoss(s, def, now);
    added++;
    if (announce && def.tier !== 1) {
      const hero = def.unlocksHero ? HEROES[def.unlocksHero].name : 'a new hero';
      report(s, 'info', def.name + ' has entered the realm!', [
        'The Lv ' + def.minLevel + ' Named Apex Boss ' + def.name + ' now roams the world map as stronger monsters appear.',
        'Defeat it to unlock ' + hero + '.',
      ], now);
    }
  }
  return added;
}

/**
 * Ensure huntProgress exists. Saves made before hunt-scaled spawning get their past player hunts
 * (stats.hunts) as totalKills, with a highest defeated level estimated from that count, so a
 * veteran realm keeps spawning monsters near the levels it already hunts.
 */
export function migrateHuntProgress(s: GameState): boolean {
  const p = s.huntProgress as HuntProgress | undefined;
  if (p && typeof p === 'object' && typeof p.totalKills === 'number' && typeof p.highestDefeatedLevel === 'number') {
    if (!p.killsByLevel || typeof p.killsByLevel !== 'object') p.killsByLevel = {};
    return false;
  }
  const np = freshHuntProgress();
  const hunts = Math.max(0, Number(s.stats?.hunts) || 0);
  np.totalKills = hunts;
  if (hunts > 0) {
    const pos = Math.min(REGULAR_MONSTER_LEVELS.length - 1, Math.floor(hunts * HUNT_STEP_PER_KILL));
    np.highestDefeatedLevel = Math.max(1, REGULAR_MONSTER_LEVELS[pos] - 1);
  }
  s.huntProgress = np;
  return true;
}

/**
 * Starting lineup for a fresh map: approachable Tier 1 monsters only.
 * 6 regulars (4x Lv 1, 2x Lv 2) plus the Tier 1 Named Apex Boss Skarr the Skyfang (Lv 5).
 * Tier 2 / Tier 3 monsters and bosses arrive later as the player's hunts progress.
 */
const MONSTER_LINEUP: { level?: number; apex?: boolean }[] = [
  { level: 1 }, { level: 1 }, { level: 2 }, { level: 1 }, { level: 2 }, { level: 1 }, { apex: true },
];

function spawnMonster(s: GameState, i: number) {
  const spot = randomValidSpot(s, 'other');
  const slot = MONSTER_LINEUP[i % MONSTER_LINEUP.length];
  const m: Monster = { id: uid(s, 'm'), kind: '', name: '', art: '', level: 1, boss: false, x: spot.x, y: spot.y, power: 0, alive: true, respawnAt: null };
  if (slot.apex) setApexBoss(s, m, APEX_BOSSES.find((b) => b.tier === 1)!);
  else setRegularMonster(s, m, 1, slot.level ?? 1);
  s.monsters.push(m);
}

/**
 * Respawn: regular monsters return at a level chosen from the player's hunt progress
 * (fresh realms lean Lv 1, and levels climb as the player hunts more).
 * Named Apex Bosses always return at their own level 5 / 10 / 15.
 */
function respawnMonsterKind(s: GameState, m: Monster) {
  const def = MONSTER_BY_KIND[m.kind];
  const tier: MonsterTier = def?.tier ?? m.tier ?? tierForLevel(m.level);
  if (m.boss || def?.boss) {
    setApexBoss(s, m, APEX_BOSSES.find((b) => b.tier === tier) ?? APEX_BOSSES[0]);
    return;
  }
  const progress = s.huntProgress ?? freshHuntProgress();
  const level = pickNextMonsterLevel(progress, s.monsters.filter((o) => o.alive), () => rand(s), m);
  setRegularMonster(s, m, tierForLevel(level), level);
}

/**
 * Migrate saves made before the tiered roster: old kinds (slime, boar, dragon, ...) are mapped onto the
 * new tiered monsters, and the map is topped up so all three tiers and all three Named Apex Bosses appear.
 * Idempotent: a map already on the new roster is left unchanged.
 */
export function migrateMonsterRoster(s: GameState): number {
  if (!Array.isArray(s.monsters)) return 0;
  let changed = 0;
  // Legacy = unknown kind, an old display name (e.g. "Wild Boar"), or a kind/level/boss combination
  // that does not fit the tiered roster. Such monsters are rebuilt from their level.
  const isLegacy = (m: Monster) => {
    const def = MONSTER_BY_KIND[m.kind];
    if (!def) return true;
    if (m.name !== def.name) return true;
    if (!!m.boss !== !!def.boss) return true;
    if (m.level < def.minLevel || m.level > def.maxLevel) return true;
    return false;
  };
  const legacy = s.monsters.filter(isLegacy);
  if (legacy.length) {
    // Old bosses become Named Apex Bosses (spread over the three tiers); old regulars keep their
    // relative strength inside Tier 1 (old levels 1-5 map onto Tier 1 levels 1-4).
    let bossIdx = 0;
    for (const m of legacy) {
      if (m.boss) {
        setApexBoss(s, m, APEX_BOSSES[bossIdx % 3]);
        bossIdx++;
      } else {
        // Keep the saved level where it fits the new roster (1-15), otherwise fold old levels into Tier 1.
        const lvl = Math.max(1, Math.min(15, Math.round(m.level) || 1));
        if (lvl === 5 || lvl === 10 || lvl === 15) setRegularMonster(s, m, tierForLevel(lvl), lvl - 1);
        else setRegularMonster(s, m, tierForLevel(lvl), lvl);
      }
      changed++;
    }
  }
  // Fresh maps now start with Tier 1 only, so only saves that still had legacy monsters are topped up
  // to all three tiers and all three Named Apex Bosses. Current-roster saves keep exactly what they have.
  const toppedUp = legacy.length > 0;
  // Make sure every Named Apex Boss is present (alive or waiting to respawn).
  for (const apex of toppedUp ? APEX_BOSSES : []) {
    if (s.monsters.some((m) => m.kind === apex.kind)) continue;
    const regulars = s.monsters.filter((m) => !m.boss);
    const tierOf = (m: Monster) => m.tier ?? tierForLevel(m.level);
    const dup = regulars.find((m) => tierOf(m) === apex.tier && regulars.filter((o) => o.level === m.level).length > 1)
      ?? regulars.find((m) => tierOf(m) === apex.tier)
      ?? (regulars.length > 3 ? regulars[regulars.length - 1] : undefined);
    if (dup) { setApexBoss(s, dup, apex); changed++; continue; }
    const spot = randomValidSpot(s, 'other');
    const m: Monster = { id: uid(s, 'm'), kind: '', name: '', art: '', level: 1, boss: false, x: spot.x, y: spot.y, power: 0, alive: true, respawnAt: null };
    setApexBoss(s, m, apex);
    s.monsters.push(m);
    changed++;
  }
  // Make sure every tier has at least one regular monster.
  for (const tier of (toppedUp ? [1, 2, 3] : []) as MonsterTier[]) {
    const tierOf = (m: Monster) => m.tier ?? tierForLevel(m.level);
    if (s.monsters.some((m) => !m.boss && tierOf(m) === tier)) continue;
    const regulars = s.monsters.filter((m) => !m.boss);
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const m of regulars) counts[tierOf(m)]++;
    const donor = regulars.find((m) => counts[tierOf(m)] > 1);
    if (donor) { setRegularMonster(s, donor, tier, regularLevels(tier)[0]); changed++; continue; }
    const spot = randomValidSpot(s, 'other');
    const m: Monster = { id: uid(s, 'm'), kind: '', name: '', art: '', level: 1, boss: false, x: spot.x, y: spot.y, power: 0, alive: true, respawnAt: null };
    setRegularMonster(s, m, tier, regularLevels(tier)[0]);
    s.monsters.push(m);
    changed++;
  }
  // Refresh tier/art/name on roster monsters (keeps saves consistent).
  for (const m of s.monsters) {
    const def = MONSTER_BY_KIND[m.kind];
    if (def && (m.tier !== def.tier || m.art !== def.art || m.name !== def.name || m.boss !== !!def.boss)) { m.tier = def.tier; m.art = def.art; m.name = def.name; m.boss = !!def.boss; changed++; }
    if (def?.boss && m.level !== def.minLevel) { m.level = def.minLevel; m.power = Math.round(MONSTER_POWER[def.minLevel] * BOSS_POWER_MULT); changed++; }
  }
  return changed;
}

// ---------- time / bots secrecy helpers ----------
export function localHour(ms: number): number {
  const d = new Date(ms);
  return d.getHours() + d.getMinutes() / 60;
}
export function isSleepHour(b: BotMind, ms: number): boolean {
  if (b.routine) return routineIsSleeping(b.routine, ms);
  const h = localHour(ms);
  return b.sleepStart <= b.sleepEnd ? h >= b.sleepStart && h < b.sleepEnd : h >= b.sleepStart || h < b.sleepEnd;
}
/** True if the bot is currently asleep (sleeping hours and not groggily woken). */
export function botIsAsleep(b: BotMind, ms: number): boolean {
  if (b.routine) return botRoutineStatus(b, ms) !== 'free';
  if (!isSleepHour(b, ms)) return false;
  return !(b.groggyWakeAt !== null && ms >= b.groggyWakeAt);
}

// ---------- heroes ----------
export interface HeroBonus {
  attack: number; defense: number; march: number; gather: number; hunt: number; woundReduce: number;
  /** Extra attack/defense for one troop class (hero skills + gear). */
  classAttack: Partial<Record<UnitClass, number>>;
  classDefense: Partial<Record<UnitClass, number>>;
  /** Siege engine attack bonus (Siege Breaker, shields). */
  siege: number;
  /** Troop carry bonus (accessories). */
  carry: number;
  stats: BonusMap;
}
/** A hero that can lead a march: a player hero, or a rival bot hero viewed as a hero. */
export type MarchHero = Hero | (Hero & { botName: string });
function botHeroAsHero(b: BotHero): MarchHero {
  return { id: b.archetype, unlocked: true, level: b.level, xp: 0, gear: b.gear, medals: 0, skills: b.skills, botName: b.name };
}
export function heroDisplayName(h: Hero | undefined): string {
  if (!h) return '';
  return (h as { botName?: string }).botName ?? HEROES[h.id].name;
}
/** The hero leading `owner`'s march (player hero or rival bot hero), if any. */
export function marchHero(s: GameState, owner: string, heroId: HeroId | null | undefined): Hero | undefined {
  if (!heroId) return undefined;
  if (owner === 'player') return heroById(s, heroId);
  const bh = botHeroOf(s, owner);
  return bh && bh.archetype === heroId ? botHeroAsHero(bh) : undefined;
}
export function heroBonus(h: Hero | undefined, s?: GameState): HeroBonus {
  if (!h || !h.unlocked) return { attack: 0, defense: 0, march: 0, gather: 0, hunt: 0, woundReduce: 0, classAttack: {}, classDefense: {}, siege: 0, carry: 0, stats: {} };
  const d = HEROES[h.id];
  const lv = h.level - 1;
  // Hero Monument power aura applies to the player's own heroes.
  const aura = s && s.heroes.includes(h) ? monumentPowerBonus(playerTown(s)) : 0;
  const st = heroStatBonuses(h);
  const cls = (side: 'attack' | 'defense') => {
    const out: Partial<Record<UnitClass, number>> = {};
    for (const c of ['infantry', 'archer', 'cavalry', 'siege'] as UnitClass[]) out[c] = classBonusOf(st, c, side);
    return out;
  };
  return {
    attack: (d.attackBonus * (1 + 0.12 * lv) + (st.armyAttack ?? 0)) * (1 + aura),
    defense: (d.defenseBonus * (1 + 0.12 * lv) + (st.armyDefense ?? 0)) * (1 + aura),
    march: d.marchBonus + 0.005 * lv * (d.marchBonus > 0 ? 3 : 1) + (st.march ?? 0),
    gather: d.gatherBonus * (1 + 0.1 * lv) + (st.gather ?? 0),
    hunt: d.huntBonus * (1 + 0.1 * lv) + (st.hunt ?? 0),
    woundReduce: (h.id === 'paladin' ? 0.01 * h.level : 0) + (st.woundReduce ?? 0),
    classAttack: cls('attack'),
    classDefense: cls('defense'),
    siege: st.siege ?? 0,
    carry: st.carry ?? 0,
    stats: st,
  };
}
export function heroBusy(s: GameState, owner: string, heroId: HeroId): boolean {
  if (s.botGrowth && owner.startsWith('bot') && botOnExpeditionHero(s, owner)) return true;
  return s.marches.some((m) => m.owner === owner && m.heroId === heroId) || s.sieges.some((g) => g.attacker === owner && g.heroId === heroId) || (owner === 'player' && !!AH()?.heroBusy(s, heroId)) || (owner === 'player' && expeditionHeroBusy(s, heroId)) || (owner === 'player' && heroTraining(s, heroId)) || (s.multiplayer === true && owner !== 'player' && owner.startsWith('mp:') && unboundExpeditionHeroBusy(s, owner, heroId));
}
function grantXp(h: Hero | undefined, xp: number, s?: GameState): string[] {
  if (!h) return [];
  const lines: string[] = [];
  if (s && s.heroes.includes(h)) xp = Math.round(xp * (1 + heroXpBonus(s)));
  h.xp += xp;
  while (h.xp >= heroXpForLevel(h.level) && h.level < 60) { h.xp -= heroXpForLevel(h.level); h.level++; lines.push(`${HEROES[h.id].name} reached level ${h.level}!`); }
  return lines;
}

// ---------- marches ----------
/**
 * Global march-speed factor applied to every unit's base speed.
 * 1.75 scaled the old map up to the 14,400x10,800 world; raised a further 15% (1.75 x 1.15)
 * so nearby trips no longer take ~10 minutes. Every march that uses travelMs
 * (attacks, scouts, gathers, hunts, captures, reinforcements, rallies, returns) benefits.
 */
export const BASE_MARCH_SPEED_FACTOR = 1.75 * 1.15;
export function marchSpeed(s: GameState, owner: string, troops: Troops, hero: Hero | undefined, kind?: MarchKind): number {
  const t = townOf(s, owner);
  const r = t?.research;
  let slowest = Infinity;
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) slowest = Math.min(slowest, UNITS[u].speed * (isCavalry(u) ? researchCavalrySpeedMult(r) : 1));
  if (!isFinite(slowest)) slowest = 50;
  const research = researchMarchSpeedMult(r) * (kind === 'scout' ? researchScoutSpeedMult(r) * SCOUT_SPEED_MULT : 1);
  return slowest * BASE_MARCH_SPEED_FACTOR * research * (1 + heroBonus(hero, s).march) * (1 + landmarkBuffs(s, owner).march + royalBuffsFor(s, owner).march) * (s.speed / STANDARD_SPEED);
}
export function travelMs(s: GameState, owner: string, d: number, troops: Troops, hero: Hero | undefined, kind?: MarchKind): number {
  return Math.max(8_000, (d / marchSpeed(s, owner, troops, hero, kind)) * MIN);
}

export interface MarchRequest { kind: MarchKind; targetId: string; troops: Troops; heroId: HeroId | null; /** Trained scouts to send (scout marches). */ scouts?: number; scoutStation?: boolean }

function scoutTravelMs(s: GameState, owner: string, d: number): number {
  const r = townOf(s, owner)?.research;
  const speed = SCOUT_UNIT_SPEED * BASE_MARCH_SPEED_FACTOR * researchMarchSpeedMult(r) * researchScoutSpeedMult(r) * SCOUT_SPEED_MULT * (s.speed / STANDARD_SPEED);
  return Math.max(8_000, (d / speed) * MIN);
}

function targetPos(s: GameState, kind: MarchKind, targetId: string): { x: number; y: number; type: March['targetType'] } | null {
  if (kind === 'gather') { const n = s.nodes.find((n) => n.id === targetId); return n ? { x: n.x, y: n.y, type: 'node' } : null; }
  if (kind === 'hunt') { const m = s.monsters.find((m) => m.id === targetId); return m ? { x: m.x, y: m.y, type: 'monster' } : null; }
  const sh = strongholdById(s, targetId);
  if (sh) return { x: sh.sh.x, y: sh.sh.y, type: sh.kind };
  const ts = structureById(s, targetId);
  if (ts) return { x: ts.x, y: ts.y, type: 'territory' };
  if (kind === 'capture' || ((kind === 'reinforce' || kind === 'scout') && LANDMARK_DEFS.some((d) => d.id === targetId))) {
    const l = landmarksOf(s).find((l) => l.id === targetId);
    return l ? { x: l.x, y: l.y, type: 'landmark' } : null;
  }
  const t = townById(s, targetId); return t ? { x: t.x, y: t.y, type: 'town' } : null;
}

function counterRallyJoin(s: GameState, owner: string, req: MarchRequest): boolean {
  if (req.kind !== 'attack') return false;
  const counters = s.alliance?.counterRallies ?? [];
  return counters.some((r) => {
    if (r.phase !== 'prep' || r.leaderId === owner) return false;
    return townOf(s, r.leaderId)?.id === req.targetId;
  });
}

export function validateMarch(s: GameState, owner: string, req: MarchRequest): string | null {
  const town = townOf(s, owner);
  if (!town) return 'No town.';
  if (owner.startsWith('bot') && botInactive(s.bots.find((b) => b.id === owner), routineNow(s))) return 'This lord is away right now.';
  if (owner.startsWith('bot') && s.allianceWars && (req.kind === 'attack' || req.kind === 'siege' || req.kind === 'capture')
      && truceWarHooks.truce?.(s, owner, req.targetId, routineNow(s))) return 'This lord is not ready to attack right now.';
  if (owner.startsWith('bot') && (req.kind === 'attack' || req.kind === 'siege' || req.kind === 'capture')
      && !counterRallyJoin(s, owner, req) && !routineAllowsAttack(s, owner, req.targetId, routineNow(s))) {
    return 'This lord is not ready to attack right now.';
  }
  const total = troopCount(req.troops);
  const trained = req.kind === 'scout' && req.scouts !== undefined;
  if (trained) {
    const n = Math.floor(req.scouts ?? 0);
    if (n <= 0) return 'Choose how many scouts to send.';
    if (n > homeScouts(town)) return 'You only have ' + homeScouts(town) + ' scouts at home. Train more at the Watchtower.';
  } else if (total <= 0) return 'Choose at least one troop.';
  for (const u of UNIT_IDS) if ((req.troops[u] ?? 0) > (town.troops[u] ?? 0)) return 'Not enough troops.';
  if (trained) {
    const missions = s.marches.filter((m) => m.owner === owner && m.kind === 'scout' && m.scouts !== undefined && m.phase !== 'returning').length;
    if (missions >= SCOUT_MISSION_LIMIT) return 'All ' + SCOUT_MISSION_LIMIT + ' scout parties are already out.';
  } else {
    const active = s.marches.filter((m) => m.owner === owner && m.phase !== 'returning' && !(m.kind === 'scout' && m.scouts !== undefined)).length + s.sieges.filter((g) => g.attacker === owner).length;
    if (active >= marchSlots(s, owner)) return 'All march slots are busy.';
  }
  const tp = targetPos(s, req.kind, req.targetId);
  if (!tp) return 'Target not found.';
  if (req.heroId) {
    if (!(HERO_IDS as readonly string[]).includes(req.heroId)) return 'Hero not available.';
    const h = heroById(s, req.heroId);
    if (owner === 'player' && (!h || !h.unlocked)) return 'Hero not available.';
    if (heroBusy(s, owner, req.heroId)) return 'That hero is already marching.';
  }
  if (req.kind === 'hunt') {
    const m = s.monsters.find((m) => m.id === req.targetId)!;
    if (!m.alive) return 'That monster is gone.';
    if (owner === 'player') {
      if (!req.heroId) return 'Hunts need a hero to lead the march.';
      if (s.energy < (m.boss ? MARCH.bossEnergy : MARCH.huntEnergy)) return 'Not enough hero energy.';
    }
  }
  if (req.kind === 'gather') {
    const n = s.nodes.find((n) => n.id === req.targetId)!;
    if (n.respawnAt !== null) return 'This node is depleted.';
  }
  if (req.kind === 'siege') {
    // Timed castle sieges were removed: a legacy siege request is validated like a direct attack.
    const t = townById(s, req.targetId)!;
    if (t.owner === owner) return 'You cannot attack your own castle.';
  }
  if (tp.type === 'gate' || tp.type === 'tower' || tp.type === 'dock') {
    const sh = strongholdById(s, req.targetId)!.sh;
    const held = holdsForLord(s, sh, owner);
    if (req.kind === 'capture' && sh.owner === owner) return 'You already hold this ' + tp.type + '. Reinforce its garrison instead.';
    if (req.kind === 'capture' && held) return 'Your alliance already holds this ' + tp.type + '. Reinforce it instead.';
    if (req.kind === 'reinforce' && !held) return 'You can only reinforce a ' + tp.type + ' held by your alliance.';
    if (req.kind !== 'capture' && req.kind !== 'reinforce' && req.kind !== 'scout') return 'Send a capture or reinforce march here.';
  }
  if (req.kind === 'capture' && tp.type === 'landmark') {
    const l = landmarksOf(s).find((l) => l.id === req.targetId)!;
    if (l.owner === owner) return 'You already hold this landmark. Reinforce its garrison instead.';
  }
  if (req.kind === 'reinforce' && tp.type === 'landmark') {
    const l = landmarksOf(s).find((l) => l.id === req.targetId)!;
    if (l.owner !== owner && !holdsForLord(s, l, owner)) return 'You can only reinforce a landmark you hold.';
  }
  if (tp.type === 'territory') {
    const st = structureById(s, req.targetId)!;
    const friendly = st.allianceKey === allianceKeyOf(s, owner);
    if (st.status === 'ruined') return 'This Alliance Fortress has burned down.';
    if (st.status === 'building') return 'This structure is still under construction.';
    if (req.kind === 'scout' && trained) {
      if (friendly && !req.scoutStation) return 'This is your alliance\'s structure. Station scouts there instead.';
      if (!friendly && req.scoutStation) return 'You can only station scouts at your own alliance\'s structures.';
    } else {
    if (friendly && req.kind !== 'reinforce') return 'This is your alliance\'s structure. Send reinforcements instead.';
    if (!friendly && req.kind === 'reinforce') return 'You can only reinforce your own alliance\'s structures.';
    if (!friendly && req.kind !== 'attack') return 'Send an attack march to assault an enemy alliance structure.';
    }
  }
  if (req.kind === 'capture' && (tp.type === 'gate' || tp.type === 'landmark' || tp.type === 'dock')) {
    const tb = territoryAssaultBlock(s, owner, req.targetId);
    if (tb) return tb;
  }
  const lock = palaceLockReason(s, req.targetId, s.lastTick);
  if (lock && req.kind !== 'scout') return lock;
  const xb = crossZoneBlock(s, owner, tp.x, tp.y, req.targetId);
  // Scouts obey the same gates as armies, whether or not their lord belongs to an alliance.
  if (xb) return xb.message;
  if (s.kingdom && !findMarchPathForState(s, owner, town.x, town.y, tp.x, tp.y, req.targetId, false)) {
    return 'No route to this target through gates controlled by your alliance.';
  }
  // Territory structures are not towns: only a town target can be the attacker's own castle.
  if (req.kind === 'attack' && tp.type === 'town' && townById(s, req.targetId)?.owner === owner) return 'You cannot attack your own castle.';
  const allyErr = AH()?.validate(s, owner, req.kind, req.targetId);
  if (allyErr) return allyErr;
  return null;
}

/** Test-only counters (disabled in play). */
export const botDiag: { enabled: boolean; attempts: number; blocked: number; reasons?: Record<string, number> } = { enabled: false, attempts: 0, blocked: 0 };

export function startMarch(s: GameState, owner: string, req: MarchRequest, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const err = validateMarch(s, owner, req);
  if (botDiag.enabled && owner !== 'player' && !owner.startsWith('mp:')) {
    botDiag.attempts++;
    if (err) { botDiag.blocked++; const k = req.kind + '@' + (targetPos(s, req.kind, req.targetId)?.type ?? '?') + ': ' + err.replace(/\d+/g, 'N').slice(0, 70); (botDiag.reasons ??= {})[k] = ((botDiag.reasons ?? {})[k] ?? 0) + 1; }
  }
  if (err) return err;
  const town = townOf(s, owner)!;
  const tp = targetPos(s, req.kind, req.targetId)!;
  const troops: Troops = {};
  for (const u of UNIT_IDS) if ((req.troops[u] ?? 0) > 0) troops[u] = Math.floor(req.troops[u]!);
  addTroops(town.troops, troops, -1);
  const trainedScouts = req.kind === 'scout' && req.scouts !== undefined ? Math.floor(req.scouts) : undefined;
  if (trainedScouts !== undefined) town.scouts = homeScouts(town) - trainedScouts;
  const hero = marchHero(s, owner, req.heroId);
  if (req.kind === 'hunt' && owner === 'player') {
    const m = s.monsters.find((m) => m.id === req.targetId)!;
    s.energy -= m.boss ? MARCH.bossEnergy : MARCH.huntEnergy;
  }
  const path = computeMarchPathForState(s, owner, town.x, town.y, tp.x, tp.y, req.targetId, false);
  const m: March = {
    id: uid(s, 'x'), owner, kind: req.kind, phase: 'outbound', fromTownId: town.id, targetId: req.targetId, targetType: tp.type,
    sx: town.x, sy: town.y, tx: tp.x, ty: tp.y, path, departAt: now, arriveAt: now + (trainedScouts !== undefined ? scoutTravelMs(s, owner, pathLength(path)) : travelMs(s, owner, pathLength(path), troops, hero, req.kind)) / (territoryMarchMult(s, owner, town.x, town.y, tp.x, tp.y) * (tp.type === 'territory' && req.kind === 'reinforce' && structureById(s, req.targetId)?.status === 'burning' ? allianceFireResponseSpeed(s, allianceKeyOf(s, owner)) : 1)),
    troops, heroId: req.heroId, cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null, label: '',
    ...(trainedScouts !== undefined ? { scouts: trainedScouts, scoutsSent: trainedScouts, ...(req.scoutStation ? { scoutStation: true } : {}) } : {}),
  };
  AH()?.tagMarch(s, owner, m);
  s.marches.push(m);
  if (owner.startsWith('bot') && (req.kind === 'attack' || req.kind === 'siege' || req.kind === 'capture') && !counterRallyJoin(s, owner, req)) {
    recordRoutineAttack(s, owner, now);
  }
  if (owner === 'player' && req.kind === 'scout' && tp.type === 'town') noteChapterEvent(s, 'scouts');
  if (owner.startsWith('bot') && req.kind === 'scout' && tp.type === 'town' && !req.scoutStation) noteBotProgress(s, owner, 'scouts');
  if (owner === 'player' && (tp.type === 'tower' || req.targetId === 'lm_citadel') && req.kind !== 'scout') noteChapterEvent(s, 'palaceFights');
  if (owner.startsWith('bot') && (tp.type === 'tower' || req.targetId === 'lm_citadel') && req.kind !== 'scout') noteBotProgress(s, owner, 'palaceFights');
  return null;
}

/** Travel time of the march that startMarch (or a departing rally) would create, along the actual route. */
export function marchTravelEstimate(s: GameState, owner: string, kind: MarchKind, targetId: string, troops: Troops, heroId: HeroId | null, rally = false): number | null {
  const town = townOf(s, owner);
  const tp = targetPos(s, kind, targetId);
  if (!town || !tp) return null;
  const path = findMarchPathForState(s, owner, town.x, town.y, tp.x, tp.y, targetId, false);
  if (!path) return null;
  const selected: Troops = {};
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) selected[u] = Math.floor(troops[u]!);
  const army = Object.keys(selected).length ? selected : town.troops;
  const hero = marchHero(s, owner, heroId);
  if (rally) return travelMs(s, owner, pathLength(path), army, hero, kind) / embassyRallyMarchMult(s, owner, town.x, town.y, tp.x, tp.y);
  const mult = territoryMarchMult(s, owner, town.x, town.y, tp.x, tp.y) *
    (tp.type === 'territory' && kind === 'reinforce' && structureById(s, targetId)?.status === 'burning' ? allianceFireResponseSpeed(s, allianceKeyOf(s, owner)) : 1);
  return travelMs(s, owner, pathLength(path), army, hero, kind) / mult;
}

export function recallMarch(s: GameState, owner: string, marchId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const m = s.marches.find((m) => m.id === marchId && m.owner === owner);
  if (!m) return 'March not found.';
  if (m.phase === 'returning') return 'Already returning.';
  if (m.phase === 'besieging') { beginReturn(s, m, m.tx, m.ty, now); return null; }
  const p = marchPosition(m, now);
  if (m.phase === 'gathering') {
    const n = s.nodes.find((n) => n.id === m.targetId);
    if (n && n.gathererMarchId === m.id) { finishGathering(s, m, n, now, true); return null; }
  }
  beginReturn(s, m, p.x, p.y, now);
  return null;
}

export function marchPosition(m: March, now: number): { x: number; y: number } {
  if (m.phase === 'gathering' || m.phase === 'besieging') return { x: m.tx, y: m.ty };
  const f = clamp((now - m.departAt) / Math.max(1, m.arriveAt - m.departAt), 0, 1);
  if (m.path && m.path.length >= 2) {
    const p = pointAlongPath(m.path, f);
    return { x: p.x, y: p.y };
  }
  return { x: m.sx + (m.tx - m.sx) * f, y: m.sy + (m.ty - m.sy) * f };
}

export function beginReturn(s: GameState, m: March, x: number, y: number, now: number) {
  const home = townById(s, m.fromTownId)!;
  // Gate attacks and scouts may stop on the near side: return from where the army actually arrived.
  if (m.phase !== 'returning' && m.targetType === 'gate' && m.path?.length && x === m.tx && y === m.ty) {
    const end = m.path[m.path.length - 1];
    x = end.x; y = end.y;
  }
  const hero = marchHero(s, m.owner, m.heroId);
  const retPath = computeMarchPathForState(s, m.owner, x, y, home.x, home.y, undefined, true);
  if (!retPath.length && s.kingdom) {
    restoreMarchHome(s, m, now);
    return;
  }
  m.phase = 'returning';
  m.sx = x; m.sy = y; m.tx = home.x; m.ty = home.y;
  m.path = retPath;
  m.departAt = now;
  // Landmark marches may return with only the hero (troops stayed as the garrison); they still travel the distance.
  const travellers = troopCount(m.troops) > 0 || m.targetType === 'landmark';
  m.arriveAt = now + (m.scouts !== undefined ? ((m.scouts > 0 || travellers) ? scoutTravelMs(s, m.owner, pathLength(retPath)) / territoryMarchMult(s, m.owner, x, y, home.x, home.y) : 1000) : travellers ? travelMs(s, m.owner, pathLength(retPath), m.troops, hero, m.kind) / territoryMarchMult(s, m.owner, x, y, home.x, home.y) : 1000);
}

interface CrossingCache { total: number; length: number; key: string; crossings: ReturnType<typeof pathZoneCrossings> }
const pathCrossingCache = new WeakMap<object, CrossingCache>();

/** Whether the part of an army or scout march still ahead crosses only gates held by its alliance. */
export function remainingMarchRouteLegal(s: GameState, m: March, now: number): boolean {
  if (!s.kingdom || (m.phase !== 'outbound' && m.phase !== 'returning')) return true;
  if (m.path && m.path.length === 0) return false;
  const hasPath = !!m.path && m.path.length >= 2;
  const cacheKey: object = hasPath ? m.path! : m;
  const key = hasPath ? '' : m.sx + ',' + m.sy + ',' + m.tx + ',' + m.ty;
  let c = pathCrossingCache.get(cacheKey);
  const length = hasPath ? m.path!.length : 2;
  if (!c || c.key !== key || c.length !== length) {
    const path = hasPath ? m.path! : [{ x: m.sx, y: m.sy }, { x: m.tx, y: m.ty }];
    c = { total: pathLength(path), length, key, crossings: pathZoneCrossings(path) };
    pathCrossingCache.set(cacheKey, c);
  }
  const fraction = clamp((now - m.departAt) / Math.max(1, m.arriveAt - m.departAt), 0, 1);
  const travelled = c.total * fraction;
  for (const crossing of c.crossings) {
    if (crossing.distance + 0.001 < travelled) continue;
    const g = crossingGate(gatesOf(s), crossing);
    if (!g || !canPassGate(s, g, m.owner)) return false;
  }
  return true;
}

/** Cancel a march and restore every troop, scout, allied contingent and carried resource without losses. */
function restoreMarchHome(s: GameState, m: March, now: number): void {
  const home = townById(s, m.fromTownId) ?? townOf(s, m.owner);
  if (!home) throw new Error('Cannot restore march home: unknown town ' + m.fromTownId);
  addTroops(home.troops, m.troops);
  if (m.scouts) home.scouts = homeScouts(home) + m.scouts;
  if (m.cargo) {
    const cap = storageCap(home);
    for (const k of RES_KEYS) {
      if (m.cargo[k] > 0) home.resources[k] = Math.max(home.resources[k], Math.min(cap * 1.5, home.resources[k] + m.cargo[k]));
    }
    m.cargo = zeroRes();
  }
  for (const j of m.rallyAllies ?? []) {
    const ally = townOf(s, j.owner);
    addTroops((ally ?? home).troops, j.troops);
  }
  for (const n of s.nodes) if (n.gathererMarchId === m.id) n.gathererMarchId = null;
  if (m.rallyId && m.phase !== 'returning') cancelMarchedRally(s, m.id);
  m.troops = {};
  if (m.scouts !== undefined) m.scouts = 0;
  delete m.rallyAllies;
  m.phase = 'returning';
  m.sx = home.x; m.sy = home.y; m.tx = home.x; m.ty = home.y;
  m.path = [{ x: home.x, y: home.y }, { x: home.x, y: home.y }];
  m.departAt = now; m.arriveAt = now;
  m.label = 'Returned home: gates closed';
  s.marches = s.marches.filter((x) => x !== m);
  if (isPlayer(m.owner)) report(s, 'info', 'March returned home', ['No legal route through your alliance gates was available. Your troops, scouts and cargo returned home intact.'], now);
  botMarchReturned(s, m, now);
}

/**
 * Shared by Solo and Multiplayer, on load and during play.
 * Reroute illegal army and scout marches from their current positions, or bring them home intact.
 * Trade caravans use separate routes and are unaffected.
 */
export function reconcileMarchRoutes(s: GameState, now = s.lastTick): { rerouted: number; returned: number; restored: number } {
  const result = { rerouted: 0, returned: 0, restored: 0 };
  if (!s.kingdom?.gates?.length || !s.marches?.length) return result;
  if (s.kingdom.mapVersion !== ORGANIC_MAP_VERSION) return result;
  for (const m of [...s.marches]) {
    if (m.phase !== 'outbound' && m.phase !== 'returning') continue;
    if ((m.kind as string) === 'trade') continue;
    if (remainingMarchRouteLegal(s, m, now)) continue;
    const pos = m.path && m.path.length === 0 ? { x: m.sx, y: m.sy } : marchPosition(m, now);
    const home = townById(s, m.fromTownId) ?? townOf(s, m.owner);
    const oldPath = m.path && m.path.length >= 2 ? m.path : [{ x: m.sx, y: m.sy }, { x: m.tx, y: m.ty }];
    const oldLength = pathLength(oldPath);
    const duration = m.arriveAt - m.departAt;
    const speed = oldLength > 0 && duration > 0 ? oldLength / duration : 0.08;
    const returning = m.phase === 'returning';
    const dest = returning && home ? { x: home.x, y: home.y } : { x: m.tx, y: m.ty };
    let path = findMarchPathForState(s, m.owner, pos.x, pos.y, dest.x, dest.y, returning ? undefined : m.targetId, returning);
    if (path) result.rerouted++;
    else if (!returning && home) {
      path = findMarchPathForState(s, m.owner, pos.x, pos.y, home.x, home.y, undefined, true);
      if (path) {
        for (const j of m.rallyAllies ?? []) addTroops((townOf(s, j.owner) ?? home).troops, j.troops);
        delete m.rallyAllies;
        if (m.rallyId) cancelMarchedRally(s, m.id);
        m.phase = 'returning';
        m.label = 'Turned back by a closed gate';
        result.returned++;
      }
    }
    if (!path) {
      restoreMarchHome(s, m, now);
      result.restored++;
      continue;
    }
    if (m.phase === 'returning' && home) { m.tx = home.x; m.ty = home.y; }
    m.sx = path[0].x; m.sy = path[0].y;
    m.path = path;
    m.departAt = now;
    m.arriveAt = now + Math.max(1000, Math.round(pathLength(path) / Math.max(speed, 1e-6)));
  }
  return result;
}

// ---------- combat ----------
interface FightResult { win: boolean; atkLoss: Troops; defLoss: Troops; atkPower: number; defPower: number; counterLines: string[] }

// ---------- tactical counters (Infantry > Cavalry > Archers > Infantry) ----------
const CLASS_LIST: UnitClass[] = ['infantry', 'archer', 'cavalry', 'siege'];
/** Share (0..1) of an army, by troop count, belonging to each class. */
function classShares(t: Troops): Record<UnitClass, number> {
  const n: Record<UnitClass, number> = { infantry: 0, archer: 0, cavalry: 0, siege: 0 };
  let total = 0;
  for (const u of UNIT_IDS) { const c = t[u] ?? 0; if (c > 0) { n[UNITS[u].unitClass] += c; total += c; } }
  if (total > 0) for (const k of CLASS_LIST) n[k] /= total;
  return n;
}
/** Counter multiplier for one unit fighting `enemy` (1 = no counter advantage). */
export function unitCounterMult(u: UnitId, enemy: Troops): number {
  const target = COUNTERS[UNITS[u].unitClass];
  if (!target) return 1;
  return 1 + COUNTER_BONUS * classShares(enemy)[target];
}
export function armyPower(t: Troops, side: 'attack' | 'defense', bonus: number, siegeBonus = 0, research?: ResearchLevels, enemy?: Troops, classBonus?: Partial<Record<UnitClass, number>>, t5Bonus = 0): number {
  let p = 0;
  for (const u of UNIT_IDS) {
    const rm = side === 'attack' ? researchUnitAttackMult(research, u) : researchUnitDefenseMult(research, u);
    const cm = enemy ? unitCounterMult(u, enemy) : 1;
    const km = 1 + (classBonus?.[UNITS[u].unitClass] ?? 0);
    p += (t[u] ?? 0) * (side === 'attack' ? UNITS[u].attack : UNITS[u].defense) * rm * cm * km * (UNITS[u].tier === 5 ? 1 + t5Bonus : 1) * (side === 'attack' && isSiegeUnit(u) ? 1 + siegeBonus : 1);
  }
  return p * (1 + bonus);
}

/** Overall counter advantage (fraction, e.g. 0.14 = +14%) of `own` against `enemy`, weighted by each unit's power. */
export function armyCounterAdvantage(own: Troops, enemy: Troops): number {
  let base = 0, boosted = 0;
  for (const u of UNIT_IDS) {
    const b = (own[u] ?? 0) * UNITS[u].attack;
    base += b; boosted += b * unitCounterMult(u, enemy);
  }
  return base > 0 ? boosted / base - 1 : 0;
}
/** Per-class counter gains of `own` vs `enemy`, e.g. [{ cls: 'cavalry', pct: 14 }]. */
function classCounterGains(own: Troops, enemy: Troops): { cls: UnitClass; pct: number }[] {
  const shares = classShares(enemy);
  const out: { cls: UnitClass; pct: number }[] = [];
  for (const cls of CLASS_LIST) {
    const target = COUNTERS[cls];
    if (!target || !UNIT_IDS.some((u) => UNITS[u].unitClass === cls && (own[u] ?? 0) > 0)) continue;
    const pct = Math.round(COUNTER_BONUS * shares[target] * 100);
    if (pct >= 5) out.push({ cls, pct });
  }
  return out.sort((a, b) => b.pct - a.pct);
}
/**
 * Battle-report lines about tactical counters, from the player's point of view.
 * `atkIsPlayer` says whether the attacking side belongs to the player.
 */
export function tacticalCounterLines(atk: Troops, def: Troops, atkIsPlayer: boolean): string[] {
  const lines: string[] = [];
  const side = (own: Troops, enemy: Troops, mine: boolean) => {
    for (const g of classCounterGains(own, enemy)) {
      const vs = UNIT_CLASS_NAMES[COUNTERS[g.cls]!];
      lines.push(mine
        ? `Tactical counter: your ${UNIT_CLASS_NAMES[g.cls]} gained +${g.pct}% vs enemy ${vs}.`
        : `Tactical counter: enemy ${UNIT_CLASS_NAMES[g.cls]} gained +${g.pct}% vs your ${vs}.`);
    }
  };
  side(atk, def, atkIsPlayer);
  side(def, atk, !atkIsPlayer);
  return lines;
}

/** Deterministic army power (no battle randomness) for previews and tests. */
export function armyAttackPower(t: Troops, town: Town, siegeBonus = 0): number { return armyPower(t, 'attack', 0, siegeBonus, town.research, undefined, undefined, t5CombatBonus(town)); }
export function armyDefensePower(t: Troops, town: Town): number { return armyPower(t, 'defense', 0, 0, town.research, undefined, undefined, t5CombatBonus(town)); }
/** Barracks Lv 25 Endgame perk: T5 troops +5% attack and defense. */
export function t5CombatBonus(town: Town | undefined): number { return town && (town.buildings.barracks ?? 0) >= 25 ? 0.05 : 0; }
/** City defense fraction from walls, Watchtower and defense research. */
export function cityDefenseBonus(town: Town): number { return wallsDefenseAt(town.buildings.walls) + researchCityDefenseBonus(town.research) + watchtowerDefenseBonus(town); }
function splitLosses(t: Troops, frac: number): Troops {
  return battleCasualties(t, frac);
}
interface FightHeroes { atk?: HeroBonus; def?: HeroBonus }
function fight(s: GameState, atk: Troops, def: Troops, atkBonus: number, defBonus: number, siegeBonus = 0, atkResearch?: ResearchLevels, defResearch?: ResearchLevels, heroes?: FightHeroes, t5Atk = 0, t5Def = 0): FightResult {
  const ap = armyPower(atk, 'attack', atkBonus, siegeBonus + (heroes?.atk?.siege ?? 0), atkResearch, def, heroes?.atk?.classAttack, t5Atk) * (0.92 + rand(s) * 0.16);
  const dp = Math.max(1, armyPower(def, 'defense', defBonus, 0, defResearch, atk, heroes?.def?.classDefense, t5Def) * (0.92 + rand(s) * 0.16));
  const win = ap > dp;
  const ratio = ap / dp;
  const atkFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
  const defFrac = win ? clamp(0.5 * ratio, 0.3, 1) : clamp(0.3 * ratio, 0.05, 0.5);
  return { win, atkLoss: splitLosses(atk, atkFrac), defLoss: splitLosses(def, defFrac), atkPower: Math.round(ap), defPower: Math.round(dp), counterLines: tacticalCounterLines(atk, def, true) };
}

interface LossResult { wounded: number; dead: number; woundedByUnit: Troops; deadByUnit: Troops }
function applyLosses(s: GameState, town: Town, troops: Troops, losses: Troops, woundedShare: number): LossResult {
  addTroops(troops, losses, -1);
  void s;
  return hospitalizeIn(town, losses, woundedShare);
}
function troopList(t: Troops): string {
  const parts = UNIT_IDS.filter((u) => (t[u] ?? 0) > 0).map((u) => `${t[u]} ${UNITS[u].name}`);
  return parts.length ? parts.join(', ') : 'none';
}
function resList(r: Res): string {
  const parts = RES_KEYS.filter((k) => r[k] > 0).map((k) => `${Math.floor(r[k])} ${k}`);
  return parts.length ? parts.join(', ') : 'nothing';
}
const isPlayer = (o: string) => o === 'player';
const townName = (s: GameState, owner: string) => townOf(s, owner)?.name ?? 'A rival lord';


/** Wall / Watchtower / research / allied garrison facts for a defended castle. */
function townDefenseFacts(s: GameState, town: Town, defBefore: Troops): Partial<BattleDetail['defense']> {
  const extra: Troops = town.owner === 'player' ? (AH()?.defenderExtras(s, town) ?? {}) : {};
  const relief: Troops = {};
  const siege = town.siegeId ? s.sieges.find((g) => g.id === town.siegeId) : undefined;
  if (siege) for (const r of siege.relief) addTroops(relief, r.troops);
  void defBefore;
  const g = homeGarrisonBonus(s, town.owner);
  const lb = landmarkBuffs(s, town.owner);
  return {
    wallsLevel: town.buildings.walls ?? 0,
    wallsPct: r1(100 * wallsDefenseAt(town.buildings.walls ?? 0)),
    watchtowerLevel: town.buildings.watchtower ?? 0,
    watchtowerPct: r1(watchtowerDefenseBonus(town) * 100),
    researchPct: r1(researchCityDefenseBonus(town.research) * 100),
    alliedTroops: sumT(extra) + sumT(relief),
    garrisonHeroPct: r1(g.bonus * 100),
    landmarkDefensePct: r1((lb.armyDefense + lb.garrisonDefense) * 100),
  };
}

// ---------- structured battle report detail ----------
type HeroLike = Hero | BotHero;
const r1 = (x: number) => Math.round(x * 10) / 10;
const sumT = (t: Troops) => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0);

function heroLikeName(h: HeroLike): string {
  return 'owner' in h ? (h as BotHero).name : HEROES[(h as Hero).id].name;
}
function heroLikeArch(h: HeroLike): HeroId {
  return 'owner' in h ? (h as BotHero).archetype : (h as Hero).id;
}

/** Hero stat bonuses split into the part from skills and the part from equipped gear. */
function heroSourceStats(h: HeroLike): { skills: BonusMap; gear: BonusMap } {
  const skills: BonusMap = {}, gear: BonusMap = {};
  const add = (m: BonusMap, k: keyof BonusMap, v: number) => { m[k] = (m[k] ?? 0) + v; };
  for (const sk of HERO_SKILLS[heroLikeArch(h)] ?? []) {
    const lv = skillLevel(h, sk.id);
    for (const e of sk.effects) add(skills, e.effect, e.perLevel * lv);
  }
  for (const slot of ['weapon', 'helm', 'armor', 'boots', 'shield', 'accessory'] as GearSlot[]) {
    const tier = Math.max(0, Math.min(GEAR_MAX_TIER, h.gear?.[slot] ?? 0));
    if (!tier) continue;
    for (const st of SLOT_STATS[slot]) add(gear, st.effect, st.perTier * tier);
  }
  return { skills, gear };
}

export interface HeroImpactOpts {
  side: 'attacker' | 'defender';
  mode: 'attack' | 'defense' | 'hunt';
  troops: Troops;
  enemy?: Troops;
  research?: RL;
  /** Extra multiplier applied to the hero's whole bonus (landmark home-hero half bonus etc.). */
  scale?: number;
  /** Extra flat defense from the home garrison hero (already includes its own scaling). */
  garrisonScale?: number;
  mine: boolean;
}

/**
 * Hero contribution to a battle, split into base hero level, combat skills and gear, measured as the
 * percentage change in this side's army power using the same army-power math as the fight.
 */
export function heroBattleImpact(s: GameState, h: HeroLike | null | undefined, o: HeroImpactOpts): BattleHeroImpact | null {
  if (!h) return null;
  if (!('owner' in h) && !(h as Hero).unlocked) return null;
  const d = HEROES[heroLikeArch(h)];
  const lv = h.level - 1;
  const aura = s.heroes.includes(h as Hero) ? monumentPowerBonus(playerTown(s)) : 0;
  const src = heroSourceStats(h);
  const scale = o.scale ?? 1;
  const power = (part: 'none' | 'base' | 'skill' | 'gear' | 'all') => {
    const useBase = part === 'base' || part === 'skill' || part === 'gear' || part === 'all';
    const useSkill = part === 'skill' || part === 'all';
    const useGear = part === 'gear' || part === 'all';
    let bonus = 0;
    const cls: Partial<Record<UnitClass, number>> = {};
    if (o.mode === 'defense') {
      bonus = (useBase ? d.defenseBonus * (1 + 0.12 * lv) : 0) + (useSkill ? src.skills.armyDefense ?? 0 : 0) + (useGear ? src.gear.armyDefense ?? 0 : 0);
      bonus *= 1 + aura;
      bonus *= scale;
      if (o.garrisonScale) {
        const g = (useSkill ? src.skills.garrison ?? 0 : 0) + (useGear ? src.gear.garrison ?? 0 : 0) + ((useSkill ? src.skills.armyDefense ?? 0 : 0) + (useGear ? src.gear.armyDefense ?? 0 : 0)) * 0.5;
        bonus += g * o.garrisonScale;
      }
      for (const c of ['infantry', 'archer', 'cavalry'] as UnitClass[]) cls[c] = ((useSkill ? classBonusOf(src.skills, c, 'defense') : 0) + (useGear ? classBonusOf(src.gear, c, 'defense') : 0)) * (1 + aura);
      return armyPower(o.troops, 'defense', bonus, 0, o.research, o.enemy, cls);
    }
    bonus = (useBase ? d.attackBonus * (1 + 0.12 * lv) : 0) + (useSkill ? src.skills.armyAttack ?? 0 : 0) + (useGear ? src.gear.armyAttack ?? 0 : 0);
    if (o.mode === 'hunt') bonus += (useBase ? d.huntBonus * (1 + 0.1 * lv) : 0) + (useSkill ? src.skills.hunt ?? 0 : 0) + (useGear ? src.gear.hunt ?? 0 : 0);
    bonus *= 1 + aura;
    bonus *= scale;
    for (const c of ['infantry', 'archer', 'cavalry'] as UnitClass[]) cls[c] = ((useSkill ? classBonusOf(src.skills, c, 'attack') : 0) + (useGear ? classBonusOf(src.gear, c, 'attack') : 0)) * (1 + aura);
    const siege = (useSkill ? src.skills.siege ?? 0 : 0) + (useGear ? src.gear.siege ?? 0 : 0);
    return armyPower(o.troops, 'attack', bonus, siege, o.research, o.enemy, cls);
  };
  const none = power('none');
  const rel = (part: 'base' | 'skill' | 'gear') => (none > 0 ? r1((power(part) / none - 1) * 100) : 0);
  return { side: o.side, name: heroLikeName(h), level: h.level, basePct: rel('base'), skillPct: rel('skill'), gearPct: rel('gear'), mine: o.mine };
}

export interface DetailSide {
  name: string;
  power: number;
  troops: Troops;
  losses: Troops;
  wounded: Troops;
}
export interface DetailInput {
  battle: BattleDetail['battle'];
  attacker: DetailSide;
  defender: DetailSide;
  playerSide: 'attacker' | 'defender';
  heroes?: (BattleHeroImpact | null)[];
  defense?: Partial<BattleDetail['defense']>;
  vsMonster?: boolean;
  noCounters?: boolean;
  notes?: string[];
}

/** Build the structured breakdown stored on a battle report. */
export function makeBattleDetail(i: DetailInput): BattleDetail {
  const aAdv = i.noCounters || i.vsMonster ? 0 : armyCounterAdvantage(i.attacker.troops, i.defender.troops);
  const dAdv = i.noCounters || i.vsMonster ? 0 : armyCounterAdvantage(i.defender.troops, i.attacker.troops);
  const swing = counterSwingText({ attackerAdv: aAdv, defenderAdv: dAdv, attackerTroops: i.attacker.troops, defenderTroops: i.defender.troops, playerSide: i.playerSide, vsMonster: i.vsMonster });
  const dz: BattleDetail['defense'] = { wallsLevel: 0, wallsPct: 0, watchtowerLevel: 0, watchtowerPct: 0, researchPct: 0, alliedTroops: 0, garrisonHeroPct: 0, landmarkAttackPct: 0, landmarkDefensePct: 0, landmarkFortPct: 0 };
  return {
    version: 1,
    battle: i.battle,
    attackerName: i.attacker.name,
    defenderName: i.defender.name,
    attackerPower: Math.round(i.attacker.power),
    defenderPower: Math.round(i.defender.power),
    playerSide: i.playerSide,
    attackerTroops: { ...i.attacker.troops },
    defenderTroops: { ...i.defender.troops },
    counters: { attackerPct: r1(aAdv * 100), defenderPct: r1(dAdv * 100), text: swing.text, tone: swing.tone },
    heroes: (i.heroes ?? []).filter((h): h is BattleHeroImpact => !!h),
    defense: { ...dz, ...(i.defense ?? {}) },
    attackerCasualties: casualtyRows(i.attacker.troops, i.attacker.losses, i.attacker.wounded),
    defenderCasualties: casualtyRows(i.defender.troops, i.defender.losses, i.defender.wounded),
    notes: [...(i.notes ?? []).filter((n) => n !== CASUALTY_ORDER_TEXT), CASUALTY_ORDER_TEXT],
  };
}
void r1;
void spreadWounded; void sumT;

// ---------- arrivals ----------
let reportArrival: { s: GameState; m: March } | null = null;
function onArrive(s: GameState, m: March, now: number) {
  const previous = reportArrival;
  reportArrival = { s, m };
  const remember = s.kingdom ? socialSnapshot(s, m, now) : null;
  try {
    onArriveCurrent(s, m, now);
    remember?.();
  }
  finally { reportArrival = previous; }
}
function onArriveCurrent(s: GameState, m: March, now: number) {
  if (s.kingdom?.mapVersion === ORGANIC_MAP_VERSION && !remainingMarchRouteLegal(s, m, m.departAt)) {
    // Recheck the final part from the stored route if control changed earlier in this event.
    if (!remainingMarchRouteLegal(s, m, now)) {
      reconcileMarchRoutes(s, now);
      if (!s.marches.includes(m) || m.arriveAt > now) return;
    }
  }
  if (m.phase === 'returning') {
    const home = townById(s, m.fromTownId)!;
    addTroops(home.troops, m.troops);
    if (m.scouts) home.scouts = homeScouts(home) + m.scouts;
    const cap = storageCap(home);
    for (const k of RES_KEYS) {
      const carried = m.cargo?.[k] ?? 0;
      if (carried > 0) home.resources[k] = Math.max(home.resources[k], Math.min(cap * 1.5, home.resources[k] + carried));
    }
    if (m.owner.startsWith('bot') && RES_KEYS.some((k) => m.cargo[k] > 0)) noteBotProgress(s, m.owner, 'gathers');
    if (isPlayer(m.owner) && RES_KEYS.some((k) => m.cargo[k] > 0)) {
      report(s, 'gather', 'Gatherers returned', [`Brought home ${resList(m.cargo)}.`], now);
      s.stats.gathers++; questProgress(s, 'gather');
    }
    s.marches = s.marches.filter((x) => x.id !== m.id);
    botMarchReturned(s, m, now);
    return;
  }
  if (m.phase === 'outbound' && s.kingdom && townById(s, m.fromTownId)) {
    // Recheck marches dispatched before this rule, and marches whose alliance or gate control changed in transit.
    const block = crossZoneBlock(s, m.owner, m.tx, m.ty, m.targetId);
    if (block) {
      for (const j of m.rallyAllies ?? []) {
        const home = townOf(s, j.owner);
        if (home) addTroops(home.troops, j.troops);
      }
      m.rallyAllies = undefined;
      m.label = 'Turned back by a closed gate';
      if (isPlayer(m.owner)) report(s, 'info', 'March turned back', [block.message, 'Your troops are returning home.'], now);
      beginReturn(s, m, m.sx, m.sy, now);
      return;
    }
  }
  if (m.kind === 'scout' && m.phase === 'outbound' && resolveScoutArrival(s, m, now)) return;
  if (AH()?.onArrive(s, m, now)) return;
  if (m.targetType === 'territory' && m.kind !== 'scout') return arriveTerritory(s, m, now);
  if (m.kind === 'gather') return arriveGather(s, m, now);
  if (m.kind === 'hunt') return arriveHunt(s, m, now);
  if (m.kind === 'attack' || m.kind === 'scout') return arriveAttack(s, m, now);
  // Legacy 'siege' marches (older saves / callers) resolve as a direct castle attack.
  if (m.kind === 'siege') return arriveAttack(s, m, now);
  if (m.kind === 'reinforce' && (m.targetType === 'gate' || m.targetType === 'tower' || m.targetType === 'dock')) return arriveStronghold(s, m, now);
  if (m.kind === 'reinforce') return arriveReinforce(s, m, now);
  if (m.targetType === 'territory') return arriveTerritory(s, m, now);
  if (m.targetType === 'gate' || m.targetType === 'tower' || m.targetType === 'dock') return arriveStronghold(s, m, now);
  if (m.kind === 'capture') return arriveCapture(s, m, now);
}

function arriveGather(s: GameState, m: March, now: number) {
  const n = s.nodes.find((n) => n.id === m.targetId);
  if (!n || n.respawnAt !== null || n.amount <= 0) {
    if (isPlayer(m.owner)) report(s, 'gather', 'Node depleted', ['The resource node was gone when your march arrived. The troops are heading home.'], now);
    beginReturn(s, m, m.tx, m.ty, now); return;
  }
  if (n.gathererMarchId && n.gathererMarchId !== m.id) {
    const other = s.marches.find((x) => x.id === n.gathererMarchId);
    if (other && other.owner !== m.owner && m.owner.startsWith('bot') && s.allianceWars
        && truceWarHooks.truceLord?.(s, m.owner, other.owner, now)) {
      beginReturn(s, m, m.tx, m.ty, now); return;
    }
    if (other && other.owner !== m.owner) {
      // contest: field battle against the gatherer
      const hero = marchHero(s, m.owner, m.heroId);
      const oh = marchHero(s, other.owner, other.heroId);
      const at = townById(s, m.fromTownId)!; const ot = townById(s, other.fromTownId)!;
      const res = fight(s, m.troops, other.troops, heroBonus(hero, s).attack + (landmarkBuffs(s, m.owner).armyAttack + royalBuffsFor(s, m.owner).armyAttack), heroBonus(oh, s).defense + (landmarkBuffs(s, other.owner).armyDefense + royalBuffsFor(s, other.owner).armyDefense), 0, at.research, ot.research, { atk: heroBonus(hero, s), def: heroBonus(oh, s) }, t5CombatBonus(at), t5CombatBonus(ot));
      const sentA: Troops = { ...m.troops }, sentD: Troops = { ...other.troops };
      const fieldKills = beginKillTrace(s, n.id, [{ owner: m.owner, troops: { ...sentA } }], [{ owner: other.owner, troops: { ...sentD } }], true, other.owner);
      let la: ReturnType<typeof applyLosses>, lo: ReturnType<typeof applyLosses>;
      let fieldOk = false;
      try {
        la = applyLosses(s, at, m.troops, res.atkLoss, WOUNDED_SHARE);
        lo = applyLosses(s, ot, other.troops, res.defLoss, DEFENDER_WOUNDED_SHARE);
        fieldOk = true;
      } finally { endKillTrace(fieldKills, fieldOk); }
      const finishField = beginFieldBattle(s, m.owner, other.owner, res, now);
      if (isPlayer(m.owner) || isPlayer(other.owner)) {
        const won = isPlayer(m.owner) ? res.win : !res.win;
        report(s, 'battle', `Node contested at ${NODE_NAMES[n.kind]} Lv ${n.tier}`, [
          `${townName(s, m.owner)} attacked gatherers from ${townName(s, other.owner)}.`,
          res.win ? 'The attackers drove off the gatherers.' : 'The gatherers held the node.',
          ...tacticalCounterLines(m.troops, other.troops, isPlayer(m.owner)),
          isPlayer(m.owner) ? `Your losses: ${troopList(res.atkLoss)} (${la.wounded} wounded)` : `Your losses: ${troopList(res.defLoss)} (${lo.wounded} wounded)`,
        ], now, won).battleDetail = makeBattleDetail({
          battle: 'attack',
          attacker: { name: townName(s, m.owner), power: res.atkPower, troops: sentA, losses: res.atkLoss, wounded: la.woundedByUnit },
          defender: { name: townName(s, other.owner) + ' gatherers', power: res.defPower, troops: sentD, losses: res.defLoss, wounded: lo.woundedByUnit },
          playerSide: isPlayer(m.owner) ? 'attacker' : 'defender',
          heroes: [
            heroBattleImpact(s, hero, { side: 'attacker', mode: 'attack', troops: sentA, enemy: sentD, research: at.research, mine: isPlayer(m.owner) }),
            heroBattleImpact(s, oh, { side: 'defender', mode: 'defense', troops: sentD, enemy: sentA, research: ot.research, mine: isPlayer(other.owner) }),
          ],
          defense: { landmarkAttackPct: r1((landmarkBuffs(s, m.owner).armyAttack + royalBuffsFor(s, m.owner).armyAttack) * 100), landmarkDefensePct: r1((landmarkBuffs(s, other.owner).armyDefense + royalBuffsFor(s, other.owner).armyDefense) * 100) },
        });
      }
      const fieldWorld = reportScoutWorld(s);
      if (fieldWorld) {
        for (const viewer of [m.owner, other.owner]) {
          if (isPlayer(viewer) || !reportHumanByOwner(fieldWorld, viewer)) continue;
          const mineAttack = viewer === m.owner;
          const human = reportHumanByOwner(fieldWorld, viewer)!;
          const ownMarch = mineAttack ? m : other;
          const ownHero = (reportHeroesOf(fieldWorld, human) ?? []).find((h) => h.id === ownMarch.heroId && h.unlocked);
          const d = makeBattleDetail({
          battle: 'attack',
          attacker: { name: townName(s, m.owner), power: res.atkPower, troops: sentA, losses: res.atkLoss, wounded: la.woundedByUnit },
          defender: { name: townName(s, other.owner) + ' gatherers', power: res.defPower, troops: sentD, losses: res.defLoss, wounded: lo.woundedByUnit },
          playerSide: isPlayer(m.owner) ? 'attacker' : 'defender',
          heroes: [
            heroBattleImpact(s, hero, { side: 'attacker', mode: 'attack', troops: sentA, enemy: sentD, research: at.research, mine: isPlayer(m.owner) }),
            heroBattleImpact(s, oh, { side: 'defender', mode: 'defense', troops: sentD, enemy: sentA, research: ot.research, mine: isPlayer(other.owner) }),
          ],
          defense: { landmarkAttackPct: r1((landmarkBuffs(s, m.owner).armyAttack + royalBuffsFor(s, m.owner).armyAttack) * 100), landmarkDefensePct: r1((landmarkBuffs(s, other.owner).armyDefense + royalBuffsFor(s, other.owner).armyDefense) * 100) },
        });
          d.playerSide = mineAttack ? 'attacker' : 'defender';
          d.loot = { food: 0, wood: 0, stone: 0, gold: 0 };
          d.heroes = d.heroes.filter((h) => h.side !== d.playerSide);
          const impact = heroBattleImpact(s, ownHero, {
            side: d.playerSide, mode: mineAttack ? 'attack' : 'defense',
            troops: mineAttack ? sentA : sentD, enemy: mineAttack ? sentD : sentA,
            research: (mineAttack ? at : ot).research, mine: true,
          });
          for (const h of d.heroes) h.mine = false;
          if (impact) d.heroes.push(impact);
          const result = mineAttack ? la : lo;
          const ownLoss = mineAttack ? res.atkLoss : res.defLoss;
          deliverPersonalReport(s, viewer, {
            at: now, kind: 'battle', title: 'Node contested at ' + NODE_NAMES[n.kind] + ' Lv ' + n.tier,
            lines: [
              townName(s, m.owner) + ' attacked gatherers from ' + townName(s, other.owner) + '.',
              res.win ? 'The attackers drove off the gatherers.' : 'The gatherers held the node.',
              'Your losses: ' + troopList(ownLoss) + ' (' + result.wounded + ' wounded)',
              'Loot: none.',
            ],
            win: mineAttack ? res.win : !res.win, battleDetail: d,
          });
        }
      }

      finishField();
      if (res.win) {
        finishGathering(s, other, n, now, true);
        if (troopCount(m.troops) === 0) { beginReturn(s, m, m.tx, m.ty, now); return; }
      } else {
        beginReturn(s, m, m.tx, m.ty, now); return;
      }
    } else if (other) {
      beginReturn(s, m, m.tx, m.ty, now); return;
    }
  }
  m.phase = 'gathering';
  m.gatherStartAt = now;
  m.gatherDoneAt = now + gatherDurationMs(s, m.owner, n, m.troops, m.heroId);
  n.gathererMarchId = m.id;
}

function finishGathering(s: GameState, m: March, n: GameState['nodes'][number], now: number, interrupted: boolean) {
  const t = townOf(s, m.owner);
  const cap = computeGatherCarryCapacity(t?.research, m.troops) * (1 + heroBonus(marchHero(s, m.owner, m.heroId), s).carry);
  const start = m.gatherStartAt ?? now, done = m.gatherDoneAt ?? now;
  const frac = interrupted ? clamp((now - start) / Math.max(1, done - start), 0, 1) : 1;
  const want = Math.min(cap, n.amount) * frac;
  const got = Math.floor(Math.min(want, n.amount));
  n.amount -= got;
  m.cargo[n.kind] += got;
  if (n.gathererMarchId === m.id) n.gathererMarchId = null;
  if (n.amount <= 0) { n.amount = 0; n.respawnAt = now + NODE_RESPAWN_REAL_MIN * MIN; }
  beginReturn(s, m, n.x, n.y, now);
}


// ---------- hunt odds (shared by hunt resolution and the Hunt panel readout) ----------
/** Hunt power is rolled with a uniform multiplier in [HUNT_ROLL_MIN, HUNT_ROLL_MIN + HUNT_ROLL_SPAN). */
export const HUNT_ROLL_MIN = 0.92;
export const HUNT_ROLL_SPAN = 0.16;

/**
 * Expected hunt power of `owner`'s army before the random roll: troop attack power with unit attack research,
 * the leading hero's attack + hunt bonuses (levels, weapon gear, Hero Monument aura) and Monster Tracking.
 * Only the player brings a hero to a hunt, matching arriveHunt.
 */
export function huntBasePower(s: GameState, owner: string, troops: Troops, heroId: HeroId | null | undefined): number {
  const hero = marchHero(s, owner, heroId ?? null);
  const hb = heroBonus(hero, s);
  const t = townOf(s, owner);
  const lb = landmarkBuffs(s, owner);
  return armyPower(troops, 'attack', hb.attack + hb.hunt, 0, t?.research, undefined, hb.classAttack, t5CombatBonus(t)) * researchHuntDamageMult(t?.research) * (1 + lb.hunt + royalBuffsFor(s, owner).hunt + royalBuffsFor(s, owner).armyAttack);
}

/** Exact probability (0..1) that a hunt with expected power `base` beats `monsterPower` (win when rolled power > monster power). */
export function huntWinProbability(base: number, monsterPower: number): number {
  if (!(base > 0)) return 0 > monsterPower ? 1 : 0;
  const need = monsterPower / base; // must roll above this multiplier
  if (need < HUNT_ROLL_MIN) return 1;
  if (need >= HUNT_ROLL_MIN + HUNT_ROLL_SPAN) return 0;
  return Math.min(1, Math.max(0, (HUNT_ROLL_MIN + HUNT_ROLL_SPAN - need) / HUNT_ROLL_SPAN));
}

export type HuntTone = 'good' | 'warn' | 'danger' | 'neutral';
export interface HuntEstimate {
  /** Expected hunt power before the ±8% roll. */
  playerPower: number;
  monsterPower: number;
  ratio: number;
  /** Win probability, 0–100. */
  winChance: number;
  label: string;
  tone: HuntTone;
  /** Expected power the chosen hero adds over sending the same troops with no hero. */
  heroPowerAdded: number;
  heroName: string | null;
  noTroops: boolean;
  tip: string;
}

/** Live hunt outlook for the player's Hunt panel, using the same power math as hunt resolution. */
export function estimateHuntOutcome(s: GameState, monster: Monster, troops: Troops, heroId: HeroId | null | undefined): HuntEstimate {
  const base = huntBasePower(s, 'player', troops, heroId);
  const noHeroBase = huntBasePower(s, 'player', troops, null);
  const mp = monster.power;
  const p = huntWinProbability(base, mp);
  const winChance = p * 100;
  const noTroops = troopCount(troops) === 0;
  const hero = heroId ? heroById(s, heroId) : undefined;
  const heroName = hero && hero.unlocked ? HEROES[hero.id].name : null;
  let label: string;
  let tone: HuntTone;
  if (noTroops) { label = 'Select troops to see hunt odds'; tone = 'neutral'; }
  else if (p >= 1) { label = 'Guaranteed Victory (100%)'; tone = 'good'; }
  else if (p <= 0) { label = 'Defeat (0%)'; tone = 'danger'; }
  else {
    const shown = Math.min(99, Math.max(1, Math.round(winChance)));
    if (p >= 0.8) { label = `Success likelihood: High (~${shown}%)`; tone = 'good'; }
    else if (p >= 0.55) { label = `Success likelihood: Good (~${shown}%)`; tone = 'good'; }
    else if (p >= 0.35) { label = `Close fight (~${shown}%)`; tone = 'warn'; }
    else if (p >= 0.15) { label = `Risky (~${shown}%)`; tone = 'warn'; }
    else { label = `Very Risky (~${shown}%)`; tone = 'danger'; }
  }
  if (!noTroops && !heroName) tone = 'neutral';
  let tip = '';
  if (noTroops) tip = 'Slide troops in to estimate your chances.';
  else if (!heroName) tip = 'Hunts need a hero to lead the march.';
  else if (p >= 1) tip = 'Even the worst luck roll (−8%) still wins.';
  else if (p <= 0) tip = 'Even the best luck roll (+8%) falls short. Add troops, level your hero or research Monster Tracking.';
  else tip = 'Luck swings hunt power by ±8%, so close fights can go either way.';
  return {
    playerPower: base, monsterPower: mp, ratio: mp > 0 ? base / mp : Infinity, winChance, label, tone,
    heroPowerAdded: heroName ? base - noHeroBase : 0, heroName, noTroops, tip,
  };
}

function arriveHunt(s: GameState, m: March, now: number) {
  const mon = s.monsters.find((x) => x.id === m.targetId);
  const home = townById(s, m.fromTownId)!;
  if (!mon || !mon.alive) {
    if (isPlayer(m.owner)) { report(s, 'hunt', 'Monster gone', ['The monster had already been slain. Your hero energy was refunded.'], now); s.energy = Math.min(energyMax(s), s.energy + MARCH.huntEnergy); }
    beginReturn(s, m, m.tx, m.ty, now); return;
  }
  const hero = marchHero(s, m.owner, m.heroId);
  const hb = heroBonus(hero, s);
  const t = townOf(s, m.owner);
  const base = huntBasePower(s, m.owner, m.troops, m.heroId);
  const ap = base * (HUNT_ROLL_MIN + rand(s) * HUNT_ROLL_SPAN);
  const win = ap > mon.power;
  const ratio = ap / Math.max(1, mon.power);
  const lossFrac = win ? clamp(0.3 / Math.max(0.3, ratio), 0.02, 0.45) : clamp(0.4 + 0.15 / Math.max(0.2, ratio), 0.4, 0.8);
  const losses = splitLosses(m.troops, lossFrac);
  const share = clamp(HUNT_WOUNDED_SHARE + hb.woundReduce, 0.2, 0.9);
  const huntSent: Troops = { ...m.troops };
  const lr = applyLosses(s, home, m.troops, losses, share);
  const huntDetail = (): BattleDetail => makeBattleDetail({
    battle: 'hunt',
    attacker: { name: isPlayer(m.owner) ? 'Your army' : townName(s, m.owner), power: ap, troops: huntSent, losses, wounded: lr.woundedByUnit },
    defender: { name: mon.name + ' Lv ' + mon.level, power: mon.power, troops: {}, losses: {}, wounded: {} },
    playerSide: 'attacker',
    vsMonster: true,
    heroes: [heroBattleImpact(s, hero, { side: 'attacker', mode: 'hunt', troops: huntSent, research: t?.research, mine: isPlayer(m.owner) })],
    defense: { landmarkAttackPct: r1(landmarkBuffs(s, m.owner).hunt * 100) },
    notes: landmarkBuffs(s, m.owner).hunt > 0 ? ['Landmark hunt buff included in army power.'] : [],
  });
  const lines: string[] = [`Army power ${Math.round(ap)} vs monster power ${mon.power}.`, `Losses: ${troopList(losses)} (${lr.wounded} wounded, sent to the Hospital; ${lr.dead} fallen).`];
  if (win) {
    mon.alive = false;
    mon.respawnAt = now + (mon.boss ? BOSS_RESPAWN_REAL_MIN : MONSTER_RESPAWN_REAL_MIN) * MIN;
    const track = researchHuntRewardMult(t?.research);
    const firstKill = mon.boss && !(mon.kills ?? 0);
    mon.kills = (mon.kills ?? 0) + 1;
    // Named Apex Bosses pay richer rewards than regular monsters; the first victory over each is richer still.
    const mult = (mon.boss ? (firstKill ? 5 : 4) : 1) * track;
    const xp = Math.round((25 + 20 * mon.level) * mult * researchHuntXpMult(t?.research));
    const loot = Math.round((20 + 15 * mon.level) * mult);
    const kinds: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];
    m.cargo[pick(s, kinds)] += loot;
    m.cargo[pick(s, kinds)] += Math.round(loot * 0.5);
    if (m.owner.startsWith('bot')) noteBotHuntWin(s, m.owner, mon.level, mon.boss, firstKill, botHuntRoll(m.id + ':' + mon.id));
    if (isPlayer(m.owner)) {
      const mats = Math.round((1 + mon.level * (mon.boss ? 2 : 1)) * (firstKill ? 1.5 : 1) * (0.8 + rand(s) * 0.5) * track);
      s.materials += mats;
      const sp = mon.boss ? (firstKill ? 60 : 30) + 2 * mon.level : rand(s) < Math.min(0.9, 0.35 + 0.05 * mon.level) ? 5 * Math.ceil(mon.level / 2) : 0;
      s.speedups += sp;
      let medals = 0;
      if (mon.boss) medals = (firstKill ? 4 : 2) + (mon.tier ?? tierForLevel(mon.level));
      else if (rand(s) < Math.min(0.95, 0.3 + 0.05 * mon.level)) medals = 1;
      s.medals += medals;
      lines.push('Hero XP: +' + xp + '. Loot: ' + resList(m.cargo) + '. Gear materials: +' + mats + '.');
      if (sp) lines.push('Earned speedups: ' + sp + ' minutes.');
      if (medals) lines.push('Hero medals: +' + medals + ' (total ' + s.medals + ').');
      if (mon.boss && firstKill) lines.push('First victory over ' + mon.name + ': bonus rewards!');
      lines.push(...grantXp(hero, xp, s));
      const apex = MONSTER_BY_KIND[mon.kind];
      if (mon.boss && apex?.unlocksHero) {
        const h = heroById(s, apex.unlocksHero);
        if (h && !h.unlocked) {
          h.unlocked = true;
          questProgress(s, 'hero');
          lines.push('Unlocked Hero: ' + HEROES[apex.unlocksHero].name + '!');
        }
      }
      s.stats.hunts++; questProgress(s, 'hunt');
      recordPlayerHunt(s, mon.level);
      ensureProgressiveApexBosses(s, now);
      withDetail(report(s, 'hunt', `Victory: ${mon.name} Lv ${mon.level}`, lines, now, true), huntDetail());
    }
  } else if (isPlayer(m.owner)) {
    lines.push(...grantXp(hero, 5 * mon.level, s));
    withDetail(report(s, 'hunt', `Defeat: ${mon.name} Lv ${mon.level}`, lines, now, false), huntDetail());
  }
  beginReturn(s, m, mon.x, mon.y, now);
}

/** Battle-report lines naming rival bot heroes (public name, level, skills, gear and bonuses only). */
function rivalHeroLines(s: GameState, attacker: string, attackerHero: HeroId | null, defender: string, defenderHero: Hero | BotHero | null): string[] {
  const out: string[] = [];
  if (attacker !== 'player' && attackerHero) { const bh = botHeroOf(s, attacker); if (bh) out.push(`Attacking hero: ${botHeroSummary(bh)}.`); }
  if (defender !== 'player' && defenderHero && 'owner' in defenderHero) out.push(`Defending hero: ${botHeroSummary(defenderHero as BotHero)}.`);
  return out;
}

export function castleDefenders(s: GameState, town: Town): Troops { return defenderTroops(s, town); }
function defenderTroops(s: GameState, town: Town): Troops {
  const d: Troops = { ...town.troops };
  const siege = town.siegeId ? s.sieges.find((g) => g.id === town.siegeId) : undefined;
  if (siege) for (const r of siege.relief) addTroops(d, r.troops);
  const extra = AH()?.defenderExtras(s, town);
  if (extra) addTroops(d, extra);
  addTroops(d, vassalGuardTroops(town));
  return d;
}


/** Walls Lv 25 Endgame perk: attackers of this town lose 5% more troops. */
function wallsExtraAttackerLoss(town: Town, losses: Troops, sent: Troops): Troops {
  const m = wallsAttackerLossMult(town.buildings.walls ?? 0);
  if (m === 1) return losses;
  let total = 0;
  for (const u of UNIT_IDS) { const l = losses[u] ?? 0; if (l > 0) total += Math.min(sent[u] ?? l, Math.round(l * m)); }
  return tierCasualties(sent, total);
}

function arriveAttackInner(s: GameState, m: March, now: number) {
  const town = townById(s, m.targetId);
  const home = townById(s, m.fromTownId)!;
  if (!town || town.owner === m.owner) { beginReturn(s, m, m.tx, m.ty, now); return; }
  const hero = marchHero(s, m.owner, m.heroId);
  const def = defenderTroops(s, town);
  const defBefore = { ...def };
  // Siege engines damage the walls at the start of the battle; the Walls bonus in this battle scales with what is left.
  const wallHit = strikeWall(s, town.id, [{ owner: m.owner, troops: m.troops, heroSiege: heroBonus(hero, s).siege }, ...(m.rallyAllies ?? []).map((j) => ({ owner: j.owner, troops: j.troops }))], now);
  const wallIntegrity = wallHit ? wallHit.integrity : 1;
  const wallBonus = wallsDefenseAt(town.buildings.walls) * wallIntegrity + researchCityDefenseBonus(town.research) + watchtowerDefenseBonus(town);
  const garrison = homeGarrisonBonus(s, town.owner);
  const res = fight(s, m.troops, def, heroBonus(hero, s).attack + (landmarkBuffs(s, m.owner).armyAttack + royalBuffsFor(s, m.owner).armyAttack), wallBonus + garrison.bonus + (landmarkBuffs(s, town.owner).armyDefense + royalBuffsFor(s, town.owner).armyDefense) + landmarkBuffs(s, town.owner).garrisonDefense + territoryDefenseBonus(s, town), siegeAttackBonus(home), home.research, town.research, { atk: heroBonus(hero, s), def: garrison.hero ? heroBonus(garrison.hero as Hero, s) : undefined }, t5CombatBonus(home), t5CombatBonus(town));
  // The town and its reinforcements share the losses of each unit.
  const sentA: Troops = { ...m.troops };
  const garrisonLoss: Troops = {};
  const defenseExtras = AH()?.defenderExtras(s, town) ?? {};
  for (const u of UNIT_IDS) {
    const total = res.defLoss[u] ?? 0;
    const extra = defenseExtras[u] ?? 0;
    const before = defBefore[u] ?? 0;
    const own = extra > 0 && before > 0 ? Math.max(0, total - Math.round(total * Math.min(1, extra / before))) : total;
    garrisonLoss[u] = Math.min(town.troops[u] ?? 0, own);
  }
  const dl = applyLosses(s, town, town.troops, garrisonLoss, DEFENDER_WOUNDED_SHARE);
  const allyWounded: Troops = {};
  const allyLines = AH()?.applyDefenderLosses(s, town, res.defLoss, defBefore, now, allyWounded) ?? [];
  const allDefWounded = mergeTroops({ ...dl.woundedByUnit }, allyWounded);
  res.atkLoss = wallsExtraAttackerLoss(town, res.atkLoss, m.troops);
  const al = applyLosses(s, home, m.troops, res.atkLoss, WOUNDED_SHARE);
  const attackDetail = (): BattleDetail => makeBattleDetail({
    battle: 'attack',
    attacker: { name: townName(s, m.owner), power: res.atkPower, troops: sentA, losses: res.atkLoss, wounded: al.woundedByUnit },
    defender: { name: town.name, power: res.defPower, troops: defBefore, losses: res.defLoss, wounded: allDefWounded },
    playerSide: isPlayer(m.owner) ? 'attacker' : 'defender',
    heroes: [
      heroBattleImpact(s, hero, { side: 'attacker', mode: 'attack', troops: sentA, enemy: defBefore, research: home.research, mine: isPlayer(m.owner) }),
      heroBattleImpact(s, garrison.hero, { side: 'defender', mode: 'defense', troops: defBefore, enemy: sentA, research: town.research, scale: 0, garrisonScale: 1, mine: isPlayer(town.owner) }),
    ],
    defense: { ...townDefenseFacts(s, town, defBefore), wallsPct: r1(100 * wallsDefenseAt(town.buildings.walls ?? 0) * wallIntegrity), wall: wallHitDetail(wallHit), landmarkAttackPct: r1((landmarkBuffs(s, m.owner).armyAttack + royalBuffsFor(s, m.owner).armyAttack) * 100) },
  });
  defenseResult(s, { win: res.win, ap: res.atkPower, dp: res.defPower, atkLoss: res.atkLoss, defLoss: res.defLoss, defTroops: defBefore, wall: wallHit ?? undefined });
  recordBotCastleBattle(s, m.owner, town, res.win, troopCount(res.atkLoss) / Math.max(1, troopCount(sentA)), now);
  AH()?.onBattle(s, m.owner, town.owner, now, res.win);
  if (m.owner === 'player' && res.win) AH()?.onPlayerVictory(s, town.owner);
  if (m.owner === 'player' && res.win) noteChapterEvent(s, 'castleWins');
  if (m.owner.startsWith('bot') && res.win) noteBotProgress(s, m.owner, 'castleWins');
  const lines = [`${townName(s, m.owner)} attacked ${town.name}.`, `Attack power ${res.atkPower} vs defense ${res.defPower}.`, ...wallHitLines(wallHit)];
  lines.push(...allyLines, ...(AH()?.embassyDefenseLines(s, town) ?? []));
  lines.push(...rivalHeroLines(s, m.owner, m.heroId, town.owner, garrison.hero));
  lines.push(...tacticalCounterLines(m.troops, def, isPlayer(m.owner)));
  if (res.win) {
    const plunder: Res = zeroRes();
    const cap = carryCapacity(m.troops);
    let left = cap;
    // Warehouse: a fixed amount of each resource is stored safely and cannot be plundered.
    const safe = warehouseProtection(town);
    for (const k of RES_KEYS) { const exposed = Math.max(0, town.resources[k] - safe); const take = Math.floor(Math.min(exposed, town.resources[k] * 0.25, left / 4)); plunder[k] = take; town.resources[k] -= take; left -= take; }
    if (safe > 0 && isPlayer(town.owner)) lines.push(`Your Warehouse protected up to ${safe.toLocaleString('en-US')} of each resource.`);
    defenseLoot(s, plunder);
    for (const k of RES_KEYS) m.cargo[k] += plunder[k];
    lines.push(`Attackers won and plundered ${resList(plunder)}.`);
  } else lines.push('The defenders held.');
  if (isPlayer(m.owner)) { lines.push(`Your losses: ${troopList(res.atkLoss)} (${al.wounded} wounded).`); lines.push(...grantXp(hero, res.win ? 40 : 10, s)); }
  if (isPlayer(town.owner)) lines.push(`Your losses: ${troopList(garrisonLoss)} (${dl.wounded} wounded).`);
  if (s.multiplayer) recordPushEvent(s, () => ({ type: 'result', owner: town.owner, marchId: m.id, attacker: m.owner, attackerWon: res.win, troops: Object.values(sentA).reduce<number>((a, b) => a + (b ?? 0), 0) + (m.rallyAllies ?? []).reduce<number>((a, r) => a + Object.values(r.troops).reduce<number>((c, d) => c + (d ?? 0), 0), 0), at: now }));
  if (isPlayer(m.owner) || isPlayer(town.owner)) withDetail(report(s, 'battle', `Battle at ${town.name}`, lines, now, isPlayer(m.owner) ? res.win : !res.win), attackDetail());
  beginReturn(s, m, town.x, town.y, now);
}

function arriveReinforce(s: GameState, m: March, now: number) {
  if (m.targetType === 'landmark') return arriveLandmarkReinforce(s, m, now);
  const town = townById(s, m.targetId);
  if (!town) { beginReturn(s, m, m.tx, m.ty, now); return; }
  if (town.owner === m.owner) { addTroops(town.troops, m.troops); s.marches = s.marches.filter((x) => x.id !== m.id); return; }
  if (canGuardVassal(s, town, m.owner) && troopCount(m.troops) > 0) {
    stationVassalGuard(s, m.owner, town, m.troops);
    if (isPlayer(m.owner) || isPlayer(town.owner)) report(s, 'info', 'Guard stationed at ' + town.name, [townName(s, m.owner) + ' stationed ' + troopList(m.troops) + ' to defend the vassal outpost ' + town.name + '.'], now);
    s.marches = s.marches.filter((x) => x.id !== m.id);
    return;
  }
  beginReturn(s, m, m.tx, m.ty, now);
}

/** Send an allied rally contingent home from a finished siege. */
function sendRallyAllyHome(s: GameState, owner: string, from: Town, troops: Troops, now: number) {
  const home = townOf(s, owner);
  if (!home) return;
  s.marches.push({
    id: uid(s, 'x'), owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
    sx: from.x, sy: from.y, tx: home.x, ty: home.y, departAt: now, arriveAt: now + 2 * MIN, troops: { ...troops }, heroId: null,
    cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null, label: 'Rally contingent returning',
  });
}

/** Send a relief march from owner to a besieged town. */
export function sendRelief(s: GameState, owner: string, targetTownId: string, troops: Troops, now: number): string | null {
  now = Math.max(now, s.lastTick);
  return startMarch(s, owner, { kind: 'reinforce', targetId: targetTownId, troops, heroId: null }, now);
}

// ---------- town queues (1 active + 1 Next-up per queue) ----------
function refund(t: Town, paid: Res | Partial<Res> | undefined, share: number) {
  if (!paid) return;
  const cap = storageCap(t);
  for (const k of RES_KEYS) t.resources[k] = Math.min(Math.max(cap, t.resources[k]), t.resources[k] + Math.floor((paid[k] ?? 0) * share));
}
function totalCost(c: Res | Partial<Res>, mult = 1): Res {
  return { food: (c.food ?? 0) * mult, wood: (c.wood ?? 0) * mult, stone: (c.stone ?? 0) * mult, gold: (c.gold ?? 0) * mult };
}

/** Current level plus every active or queued upgrade of the same building. */
export function projectedBuilding(t: Town, b: BuildingId): number {
  let l = t.buildings[b] ?? 0;
  for (let i = 0; i < t.buildQueue.length; i++) if (t.buildQueue[i].building === b) l++;
  if (t.buildNext?.building === b) l++;
  return l;
}
/** Current level plus every active or queued upgrade of the same research. */
export function projectedResearch(t: Town, r: ResearchId): number {
  let l = t.research[r] ?? 0;
  for (let i = 0; i < t.researchQueue.length; i++) if (t.researchQueue[i].research === r) l++;
  if (t.researchNext?.research === r) l++;
  return l;
}

/**
 * Why a building upgrade to `to` cannot be queued given projected levels, or null.
 * `projected` uses the levels the town will have when the queued job starts.
 */
export function buildQueueLockReason(t: Town, b: BuildingId, projected: boolean): string | null {
  const cur = projected ? projectedBuilding(t, b) : (t.buildings[b] ?? 0);
  const to = cur + 1;
  if (to > BUILDINGS[b].maxLevel) return 'Already at max level';
  const castle = projected ? projectedBuilding(t, 'castle') : t.buildings.castle;
  if (b !== 'castle' && to > castle + 1) return 'Upgrade the Castle first';
  if (cur === 0) {
    const req = constructCastleReq(b);
    if (castle < req) return `Unlocks at Castle Lv ${req}`;
  }
  return null;
}

export function upgradeBuilding(s: GameState, owner: string, b: BuildingId, now: number): string | null {
  now = Math.max(now, s.lastTick);
  if (owner.startsWith('bot') && !routineAllowsGrowth(s, owner, b === 'castle')) return 'This lord is not developing the city right now.';
  const t = townOf(s, owner); if (!t) return 'No town.';
  if (!Object.prototype.hasOwnProperty.call(BUILDINGS, b)) return 'Choose a building.';
  const active = t.buildQueue.length > 0;
  if (active && t.buildNext) return 'The builders are busy and one project is already queued.';
  const lock = buildQueueLockReason(t, b, active);
  if (lock) return lock + '.';
  const to = (active ? projectedBuilding(t, b) : (t.buildings[b] ?? 0)) + 1;
  const cost = buildingCost(b, to);
  if (!canAfford(t.resources, cost)) return 'Not enough resources.';
  pay(t.resources, cost);
  if (!active) {
    t.buildQueue.push({ building: b, toLevel: to, startedAt: now, endsAt: now + buildingTimeMs(s, t, b, to), paid: { ...cost } });
  } else {
    t.buildNext = { building: b, toLevel: to, startedAt: 0, endsAt: 0, paid: { ...cost }, queued: true };
  }
  return null;
}

/** Training cost for a batch, including the Barracks Lv 22 Endgame perk (T5 troop cost -5%). */
export function trainCost(t: Town, u: UnitId, count: number): Res {
  const c = totalCost(UNITS[u].cost, count);
  if (UNITS[u].tier === 5 && (t.buildings.barracks ?? 0) >= 22) for (const k of RES_KEYS) c[k] = Math.ceil(c[k] * 0.95 - 1e-9);
  return c;
}

/** Training duration in real ms for a batch. */
export function trainTimeMs(s: GameState, t: Town, u: UnitId, count: number): number {
  let ms = ((UNITS[u].minutes * count) / s.speed) * MIN;
  ms /= researchTrainSpeedMult(t.research);
  const bl = t.buildings.barracks ?? 0;
  if (!isSiegeUnit(u)) {
    let bonus = barracksTrainSpeedBonus(bl);
    if (bl >= 21) bonus += 0.03;
    if (bl >= 23) bonus += 0.04;
    if (bl >= 25) bonus += 0.05;
    ms /= 1 + bonus;
  }
  if (UNITS[u].tier === 5 && bl >= 24) ms /= 1.10; // Barracks Lv 24: T5 training time -10%
  ms /= 1 + landmarkBuffs(s, t.owner).train + royalBuffsFor(s, t.owner).train;
  if (isSiegeUnit(u)) ms /= 1 + siegeTrainSpeedBonus(t.buildings.siegeWorkshop ?? 0);
  return ms;
}

function trainHallMissing(t: Town, u: UnitId): string | null {
  const siegeHall = isSiegeUnit(u) && (t.buildings.siegeWorkshop ?? 0) > 0;
  if (t.buildings.barracks <= 0 && !siegeHall) return 'Build the Barracks first.';
  return null;
}

export function trainTroops(s: GameState, owner: string, u: UnitId, count: number, now: number): string | null {
  now = Math.max(now, s.lastTick);
  if (owner.startsWith('bot') && !routineAllowsGrowth(s, owner)) return 'This lord is not developing the city right now.';
  const t = townOf(s, owner); if (!t) return 'No town.';
  if (!Object.prototype.hasOwnProperty.call(UNITS, u)) return 'Choose troops to train.';
  count = Math.floor(count);
  if (!Number.isFinite(count) || count <= 0) return 'Choose a quantity.';
  const active = t.trainQueue.length > 0;
  if (active && t.trainNext) return 'The Barracks is busy and one batch is already queued.';
  const miss = trainHallMissing(t, u);
  if (miss) return miss;
  // Both immediate and queued training require completed research and completed buildings.
  if (!unitUnlocked(t, u)) return unitLockText(u, t) + '.';
  const cost = trainCost(t, u, count);
  if (!canAfford(t.resources, cost)) return 'Not enough resources.';
  pay(t.resources, cost);
  if (!active) t.trainQueue.push({ unit: u, count, startedAt: now, endsAt: now + trainTimeMs(s, t, u, count), paid: { ...cost } });
  else t.trainNext = { unit: u, count, paid: { ...cost } };
  return null;
}

export function healCost(troops: Troops): Res {
  const c = zeroRes();
  for (const u of UNIT_IDS) for (const k of RES_KEYS) c[k] += Math.ceil(UNITS[u].cost[k] * 0.4) * (troops[u] ?? 0);
  return c;
}
/** Hospital Lv 24 Endgame perk: healing cost -10%. */
export function healCostFor(t: Town, troops: Troops): Res {
  const c = healCost(troops);
  if ((t.buildings.hospital ?? 0) >= 24) for (const k of RES_KEYS) c[k] = Math.floor(c[k] * 0.9 + 1e-9);
  return c;
}
/** Hospital Endgame perks: healing speed +10% at Lv 22 and +15% at Lv 25. */

export function healWounded(s: GameState, owner: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const t = townOf(s, owner); if (!t) return 'No town.';
  if (t.buildings.hospital <= 0) return 'Build the Hospital first.';
  if (t.healQueue.length > 0) return 'The Hospital is busy.';
  if (troopCount(t.wounded) === 0) return 'No wounded troops.';
  const cost = healCostFor(t, t.wounded);
  if (!canAfford(t.resources, cost)) return 'Not enough resources.';
  pay(t.resources, cost);
  let gm = 0;
  for (const u of UNIT_IDS) gm += UNITS[u].minutes * (t.wounded[u] ?? 0) * 0.5;
  gm /= (1 + 0.15 * (t.buildings.hospital - 1)) * researchHealSpeedMult(t.research) * hospitalHealSpeedMult(t.buildings.hospital);
  gm /= 1 + royalBuffsFor(s, owner).heal;
  const troops = { ...t.wounded };
  t.wounded = {};
  t.healQueue.push({ troops, startedAt: now, endsAt: now + Math.max(5000, (gm / s.speed) * MIN) });
  return null;
}

/** Lv 1 research cost total for a tech: 15% of its old base total, from 60 (Forced March / Crop Rotation) up to ~110. */
export function researchBaseCost(r: ResearchId): number {
  const c = RESEARCH[r].baseCost;
  const sum = c.food + c.wood + c.stone + c.gold;
  if (r === 'marching') return 60;
  return Math.max(60, Math.min(110, Math.round(sum * 0.15 / 5) * 5));
}
function previousResearchCost(r: ResearchId, toLevel: number): Res {
  const total = cleanRound(researchBaseCost(r) * interpGeo(RESEARCH_COST_ANCHORS, Math.max(1, toLevel)));
  return splitByMix(total, RESEARCH[r].baseCost);
}
/** Original cost, used only to refund very old research jobs that did not record what was paid. */
function legacyResearchRefund(r: ResearchId, toLevel: number, t: Town): Res {
  return discountedResearchCost(previousResearchCost(r, toLevel), t);
}
export function researchCost(r: ResearchId, toLevel: number, t?: Town): Res {
  return discountedResearchCost(rebalanceResearchCost(previousResearchCost(r, toLevel), RESEARCH[r].baseCost, toLevel), t);
}
function discountedResearchCost(out: Res, t?: Town): Res {
  const disc = t ? academyCostDiscount(t.buildings.academy) : 0;
  if (disc > 0) for (const k of RES_KEYS) out[k] = Math.floor(out[k] * (1 - disc) + 1e-9);
  return out;
}
/** Academy Lv 22 / 24 / 25 Endgame perks: research cost -3% / -3% / -4%. */
export function academyCostDiscount(academy: number): number {
  return (academy >= 22 ? 0.03 : 0) + (academy >= 24 ? 0.03 : 0) + (academy >= 25 ? 0.04 : 0);
}
/** Academy Lv 21 / 23 / 25 Endgame perks: research speed +4% / +5% / +6% (on top of the normal +2% per level). */
export function academyEndgameSpeed(academy: number): number {
  return (academy >= 21 ? 0.04 : 0) + (academy >= 23 ? 0.05 : 0) + (academy >= 25 ? 0.06 : 0);
}
/** Research duration in real ms. */
export function researchTimeMs(s: GameState, t: Town, r: ResearchId, toLevel: number): number {
  const cropMin = interpGeo(RESEARCH_TIME_ANCHORS, Math.max(1, toLevel));
  const realMin = cropMin * (RESEARCH[r].baseMinutes / 15) * (STANDARD_SPEED / Math.max(1, s.speed));
  let ms = realMin * MIN;
  ms /= 1 + cityHeroBonus(s, t.owner).research;
  ms /= 1 + academyResearchSpeedBonus(t.buildings.academy) + academyEndgameSpeed(t.buildings.academy);
  ms /= 1 + landmarkBuffs(s, t.owner).research + royalBuffsFor(s, t.owner).research;
  return ms;
}
/**
 * Why `owner` cannot research the next level of `r` right now (ignoring cost and the busy queue), or null if allowed.
 * Reasons read like "Requires Academy Lv 2" or "Requires Crop Rotation Lv 1".
 */
export function researchLockReason(t: Town, r: ResearchId): string | null {
  if (t.buildings.academy <= 0) return 'Build the Academy first';
  const d = RESEARCH[r];
  const to = (t.research[r] ?? 0) + 1;
  if (to > d.maxLevel) return 'Already at max level';
  const needAcademy = Math.max(d.academyLevel, to);
  if (t.buildings.academy < needAcademy) return `Requires Academy Lv ${needAcademy}`;
  if (d.prereq && (t.research[d.prereq.id] ?? 0) < d.prereq.level) return `Requires ${RESEARCH[d.prereq.id].name} Lv ${d.prereq.level}`;
  return null;
}
export function canStartResearch(s: GameState, owner: string, r: ResearchId): string | null {
  const t = townOf(s, owner); if (!t) return 'No town';
  const lock = researchLockReason(t, r);
  if (lock) return lock;
  if (t.researchQueue.length > 0) return 'The Academy is busy';
  if (!canAfford(t.resources, researchCost(r, (t.research[r] ?? 0) + 1))) return 'Not enough resources';
  return null;
}

/**
 * Older saves: Crop Rotation used to boost wood too, and Monster Tracking used to boost hunt rewards.
 * Copy those levels into the new Forestry / Trophy Looting techs once so no existing bonus is lost.
 */
export function migrateResearchTree(s: GameState): boolean {
  if (s.researchTreeV2) return false;
  for (const t of s.towns) {
    if (!t.research) { t.research = {}; continue; }
    const farming = t.research.farming ?? 0;
    if (farming > 0 && t.research.forestry === undefined) t.research.forestry = Math.min(farming, RESEARCH.forestry.maxLevel);
    const tracking = t.research.tracking ?? 0;
    if (tracking > 0 && t.research.trophyLooting === undefined) t.research.trophyLooting = Math.min(tracking, RESEARCH.trophyLooting.maxLevel);
  }
  s.researchTreeV2 = true;
  return true;
}

/** Research lock reason using projected Academy / research levels (for queueing behind in-progress work). */
export function researchQueueLockReason(t: Town, r: ResearchId): string | null {
  const acad = Math.max(t.buildings.academy, projectedBuilding(t, 'academy'));
  if (t.buildings.academy <= 0 && acad <= 0) return 'Build the Academy first';
  const d = RESEARCH[r];
  const to = projectedResearch(t, r) + 1;
  if (to > d.maxLevel) return 'Already at max level';
  const needAcademy = Math.max(d.academyLevel, to);
  if (acad < needAcademy) return `Requires Academy Lv ${needAcademy}`;
  if (d.prereq && projectedResearch(t, d.prereq.id) < d.prereq.level) return `Requires ${RESEARCH[d.prereq.id].name} Lv ${d.prereq.level}`;
  return null;
}

export function startResearch(s: GameState, owner: string, r: ResearchId, now: number): string | null {
  now = Math.max(now, s.lastTick);
  if (owner.startsWith('bot') && !routineAllowsGrowth(s, owner)) return 'This lord is not developing the city right now.';
  const t = townOf(s, owner); if (!t) return 'No town.';
  if (!Object.prototype.hasOwnProperty.call(RESEARCH, r)) return 'Choose a research.';
  if (t.buildings.academy <= 0) return 'Build the Academy first.';
  const active = t.researchQueue.length > 0;
  if (active && t.researchNext) return 'The Academy is busy and one research is already queued.';
  const lock = active ? researchQueueLockReason(t, r) : researchLockReason(t, r);
  if (lock) return lock + '.';
  const to = (active ? projectedResearch(t, r) : (t.research[r] ?? 0)) + 1;
  const cost = researchCost(r, to, t);
  if (!canAfford(t.resources, cost)) return 'Not enough resources.';
  pay(t.resources, cost);
  if (!active) t.researchQueue.push({ research: r, toLevel: to, startedAt: now, endsAt: now + researchTimeMs(s, t, r, to), paid: { ...cost } });
  else t.researchNext = { research: r, toLevel: to, paid: { ...cost } };
  return null;
}

export type QueueKind = 'build' | 'train' | 'research';

/**
 * Cancel a job. slot 0 = active job (50% refund), slot 1 = Next-up job (100% refund).
 * Cancelling the active job promotes the Next-up job, which starts now (or is refunded if its prerequisites fail).
 */
export function cancelQueueJob(s: GameState, kind: QueueKind, slot: 0 | 1, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const t = playerTown(s);
  if (slot === 1) {
    if (kind === 'build') { if (!t.buildNext) return 'Nothing queued.'; refund(t, t.buildNext.paid ?? buildingCost(t.buildNext.building, t.buildNext.toLevel), 1); t.buildNext = null; }
    if (kind === 'train') { if (!t.trainNext) return 'Nothing queued.'; refund(t, t.trainNext.paid ?? trainCost(t, t.trainNext.unit, t.trainNext.count), 1); t.trainNext = null; }
    if (kind === 'research') { if (!t.researchNext) return 'Nothing queued.'; refund(t, t.researchNext.paid ?? legacyResearchRefund(t.researchNext.research, t.researchNext.toLevel, t), 1); t.researchNext = null; }
    return null;
  }
  if (kind === 'build') {
    const j = t.buildQueue[0]; if (!j) return 'Nothing in progress.';
    refund(t, j.paid ?? buildingCost(j.building, j.toLevel), 0.5);
    t.buildQueue = [];
  } else if (kind === 'train') {
    const j = t.trainQueue[0]; if (!j) return 'Nothing in progress.';
    refund(t, j.paid ?? trainCost(t, j.unit, j.count), 0.5);
    t.trainQueue = [];
  } else {
    const j = t.researchQueue[0]; if (!j) return 'Nothing in progress.';
    refund(t, j.paid ?? legacyResearchRefund(j.research, j.toLevel, t), 0.5);
    t.researchQueue = [];
  }
  startNextJobs(s, t, now, now);
  return null;
}

function queueReport(s: GameState, t: Town, title: string, line: string, at: number) {
  if (!isPlayer(t.owner)) return;
  report(s, 'info', title, [line], at);
}

/**
 * Start the Next-up job of each queue if the active slot is free. `at` is the moment the active job ended
 * (exact hand-off time, so offline catch-up does not lose time). Failed prerequisites refund 100%.
 */
function startNextJobs(s: GameState, t: Town, at: number, reportAt: number) {
  if (t.buildQueue.length === 0 && t.buildNext) {
    const n = t.buildNext; t.buildNext = null;
    const ok = (t.buildings[n.building] ?? 0) + 1 === n.toLevel && buildQueueLockReason(t, n.building, false) === null;
    if (ok) t.buildQueue.push({ building: n.building, toLevel: n.toLevel, startedAt: at, endsAt: at + buildingTimeMs(s, t, n.building, n.toLevel), paid: n.paid });
    else {
      refund(t, n.paid, 1);
      queueReport(s, t, 'Queued construction cancelled', `${BUILDINGS[n.building].name} → Lv ${n.toLevel} could not start (${buildQueueLockReason(t, n.building, false) ?? 'requirements not met'}). Resources refunded in full.`, reportAt);
    }
  }
  if (t.researchQueue.length === 0 && t.researchNext) {
    const n = t.researchNext; t.researchNext = null;
    const ok = (t.research[n.research] ?? 0) + 1 === n.toLevel && researchLockReason(t, n.research) === null;
    if (ok) t.researchQueue.push({ research: n.research, toLevel: n.toLevel, startedAt: at, endsAt: at + researchTimeMs(s, t, n.research, n.toLevel), paid: n.paid });
    else {
      refund(t, n.paid, 1);
      queueReport(s, t, 'Queued research cancelled', `${RESEARCH[n.research].name} → Lv ${n.toLevel} could not start (${researchLockReason(t, n.research) ?? 'requirements not met'}). Resources refunded in full.`, reportAt);
    }
  }
  if (t.trainQueue.length === 0 && t.trainNext) {
    const n = t.trainNext; t.trainNext = null;
    if (!trainHallMissing(t, n.unit) && unitUnlocked(t, n.unit)) t.trainQueue.push({ unit: n.unit, count: n.count, startedAt: at, endsAt: at + trainTimeMs(s, t, n.unit, n.count), paid: n.paid });
    else {
      refund(t, n.paid, 1);
      queueReport(s, t, 'Queued training cancelled', `${n.count} ${UNITS[n.unit].name} could not start (${trainHallMissing(t, n.unit) ?? unitLockText(n.unit, t)}). Resources refunded in full.`, reportAt);
    }
  }
}

export type SpeedupTarget = 'build' | 'train' | 'heal' | 'research';
export function useSpeedup(s: GameState, target: SpeedupTarget, minutes: number, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const t = playerTown(s);
  if (minutes <= 0 || s.speedups < minutes) return 'Not enough speedups.';
  const q: { startedAt: number; endsAt: number }[] = target === 'build' ? t.buildQueue : target === 'train' ? t.trainQueue : target === 'heal' ? t.healQueue : t.researchQueue;
  if (q.length === 0) return 'Nothing to speed up.';
  s.speedups -= minutes;
  q[0].endsAt -= minutes * MIN;
  q[0].startedAt -= minutes * MIN;
  if (now <= s.lastTick) processEvents(s, now);
  else tick(s, now);
  return null;
}

// ---------- heroes commands ----------
export function unlockHero(s: GameState, id: HeroId): string | null {
  const h = heroById(s, id)!;
  if (h.unlocked) return 'Already unlocked.';
  if (s.medals < HEROES[id].medalsToUnlock) return `Needs ${HEROES[id].medalsToUnlock} hero medals.`;
  s.medals -= HEROES[id].medalsToUnlock;
  h.unlocked = true;
  questProgress(s, 'hero');
  return null;
}
export function craftGear(s: GameState, id: HeroId, slot: GearSlot): string | null {
  const h = heroById(s, id)!;
  if (!h.unlocked) return 'Hero is locked.';
  const to = h.gear[slot] + 1;
  if (to > GEAR_MAX_TIER) return 'Gear is at max tier.';
  const tierLock = gearTierLockReason(s, to);
  if (tierLock) return tierLock + ' to forge tier ' + to + ' gear.';
  const t = playerTown(s);
  const gc = gearCosts(s, to);
  if (s.materials < gc.materials) return 'Not enough gear materials.';
  if (t.resources.gold < gc.gold) return 'Not enough gold.';
  s.materials -= gc.materials;
  t.resources.gold -= gc.gold;
  h.gear[slot] = to;
  return null;
}
export function claimQuest(s: GameState, id: string): string | null {
  const q = s.quests.find((q) => q.id === id);
  if (!q) return 'Quest not found.';
  if (q.claimed) return 'Already claimed.';
  if (q.progress < q.goal) return 'Quest not complete.';
  q.claimed = true;
  s.speedups += q.rewardSpeedupMin;
  const t = playerTown(s);
  for (const k of RES_KEYS) t.resources[k] += q.reward[k] ?? 0;
  return null;
}

// ---------- bots ----------
function botLoginInterval(s: GameState, b: BotMind, now: number): number {
  // irregular: 6-45 real minutes, heavy tail
  const base = 6 + Math.pow(rand(s), 1.6) * 40;
  void now;
  return base * MIN * botDrivenLoginScale(s, b);
}

/** The rival lord's hero, if it is at home and free to march. */
function botMarchHeroId(s: GameState, owner: string): HeroId | null {
  const bh = botHeroOf(s, owner);
  if (!bh) return null;
  // Hidden arena use: a training rival hero leaves the arena instantly when its lord marches.
  if (s.botArena?.[owner]) s.botArena[owner].since = undefined;
  if (heroBusy(s, owner, bh.archetype)) return null;
  return bh.archetype;
}

function botAct(s: GameState, b: BotMind, now: number) {
  const t = townOf(s, b.id);
  if (!t || t.owner !== b.id || botInactive(b, now)) return;
  botSocialVisit(s, b, now);
  botTeleportLogin(s, b, now, 'full');
  const p = PERSONALITIES[b.personality];
  b.lastActionAt = now;
  progressBotHero(s, b.id);
  botManageScouts(s, b, now);
  AH()?.botTurn(s, b.id, now);

  b.pendingAlerts = [];

  const offensive = !b.routine || ((b.routine.attackUntil ?? 0) >= now
    && ((b.routine.sessionAttacks ?? 0) > 0 || b.routine.lastAttackAt === undefined || now - b.routine.lastAttackAt >= PERSONA_ACTIVITY[b.routine.persona].attackGap));
  // landmarks: sometimes march to capture a nearby neutral or weakly held landmark
  if (offensive && botConsiderLandmark(s, b, now)) { /* marched on a landmark this visit */ }
  // gates / palace: awake rivals push on gates and the Sunday siege
  if (!b.routine || (b.routine.attackUntil ?? 0) >= now) botConsiderKingdom(s, b, now);
  // forward staging: sometimes move the castle into a higher zone the alliance opened
  botConsiderRelocation(s, b.id, now, () => rand(s));
  // rival alliances: found, join or recruit organically once Embassy-ready
  botConsiderAlliance(s, b.id, now);
  // alliance territory: defend burning posts, donate, expand Watchposts
  botConsiderOrganicFortress(s, b.id, now);
  botConsiderTerritory(s, b.id, now);
  botConsiderTrade(s, b.id, now);
  // monarch powers: an awake bot holding the Grand Palace may grant titles or proclaim a decree
  botConsiderRoyal(s, b.id, now, () => rand(s));

  // driven bots (hidden trait) develop efficiently; casual bots keep their old habits
  const driven = botGrowthTurn(s, b, now, { dist, rand: () => rand(s) });
  // build
  if (!driven && (t.buildQueue.length === 0 || !t.buildNext) && rand(s) < 0.35 + p.build * 0.1) {
    // Bots use every building the staggered unlock schedule has opened, and may line up one Next-up project.
    const queuedB = t.buildNext?.building;
    const options = BUILDING_IDS.filter((id) => id !== queuedB && projectedBuilding(t, id) < BUILDINGS[id].maxLevel && buildQueueLockReason(t, id, t.buildQueue.length > 0) === null && (id !== 'castle' || botMayUpgradeCastle(s, b.id, t, now)));
    let affordable = options.filter((id) => canAfford(t.resources, buildingCost(id, t.buildings[id] + 1)));
    // Once the Castle opens the Embassy (Lv 5), lords work toward it so alliances can form at a natural pace:
    // they build it when they can, and otherwise hold back gold (mostly spent on other projects) until they can.
    const savingForEmbassy = t.buildings.castle >= 5 && (t.buildings.embassy ?? 0) < 1
      && !t.buildQueue.some((j) => j.building === 'embassy') && t.buildNext?.building !== 'embassy';
    if (savingForEmbassy && !affordable.includes('embassy')) {
      const need = buildingCost('embassy', 1).gold;
      affordable = affordable.filter((id) => buildingCost(id, (t.buildings[id] ?? 0) + 1).gold <= 0 || t.resources.gold - buildingCost(id, (t.buildings[id] ?? 0) + 1).gold >= need);
    }
    if (affordable.length) {
      const wantsEmbassy = savingForEmbassy && affordable.includes('embassy') && rand(s) < 0.6;
      // When storage is nearly full or too small for the next Castle upgrade, expand a lagging Warehouse.
      const botCap = storageCap(t);
      const castleCost = t.buildings.castle < BUILDINGS.castle.maxLevel ? buildingCost('castle', t.buildings.castle + 1) : null;
      const wantsWarehouse = !wantsEmbassy && affordable.includes('warehouse') && (t.buildings.warehouse ?? 0) < t.buildings.castle
        && RES_KEYS.some((k) => t.resources[k] >= botCap * 0.9 || (castleCost !== null && castleCost[k] > botCap));
      // Keep the Castle progressing so the Embassy and alliances unlock at a natural pace.
      // Otherwise choose by need and personality (storage pressure, wounds, trade, military).
      const chosen = wantsEmbassy ? 'embassy' : wantsWarehouse ? 'warehouse'
        : affordable.includes('castle') && rand(s) < 0.3 ? 'castle'
        : weightedPick(affordable, (id) => botBuildingWeight(t, id, b.personality, botCap), rand(s));
      upgradeBuilding(s, b.id, chosen, now);
    }
  }
  // train
  if (!driven && (t.trainQueue.length === 0 || !t.trainNext) && rand(s) < 0.6 && !botCasualArmyFull(s, b.id, t)) {
    let opts = UNIT_IDS.filter((u) => unitUnlocked(t, u));
    // Saving gold for the Embassy: skip gold-costing troops until it is built.
    if (t.buildings.castle >= 5 && (t.buildings.embassy ?? 0) < 1) {
      const free = opts.filter((u) => (UNITS[u].cost.gold ?? 0) <= 0);
      if (free.length) opts = free;
    }
    const u = opts.length ? pick(s, opts) : null;
    let n = 1;
    if (u) {
    while (n < 40 && canAfford(t.resources, UNITS[u].cost, n + 1)) n++;
    if (canAfford(t.resources, UNITS[u].cost, 1)) trainTroops(s, b.id, u, Math.max(1, Math.floor(n * 0.6)), now);
    }
  }
  // heal
  if (t.healQueue.length === 0 && troopCount(t.wounded) > 0) healWounded(s, b.id, now);
  // research
  if (!driven && (t.researchQueue.length === 0 || !t.researchNext) && rand(s) < 0.3) {
    const opts = RESEARCH_IDS.filter((r) => researchLockReason(t, r) === null && canAfford(t.resources, researchCost(r, (t.research[r] ?? 0) + 1)));
    if (opts.length) startResearch(s, b.id, weightedPick(opts, (r) => botResearchWeight(t, r, b.personality, storageCap(t)), rand(s)), now);
  }
  // marches: gather / hunt / raid
  const busy = s.marches.filter((m) => m.owner === b.id && m.phase !== 'returning').length + s.sieges.filter((g) => g.attacker === b.id).length;
  if (busy < marchSlots(s, b.id) && troopCount(t.troops) > 15) {
    const total = p.farm + p.hunt + p.raid + p.siege;
    let roll = rand(s) * total;
    let action: 'farm' | 'hunt' | 'raid' | 'siege' = 'farm';
    for (const a of ['farm', 'hunt', 'raid', 'siege'] as const) { roll -= p[a]; if (roll <= 0) { action = a; break; } }
    if (b.routine) {
      if ((b.routine.attackUntil ?? 0) >= now) action = 'raid';
      else if (action === 'raid' || action === 'siege') action = 'farm';
    }
    // A bot that was recently attacked may consider revenge, using the same scouting rules.
    if ((action !== 'raid' && action !== 'siege') && (!b.routine || (b.routine.attackUntil ?? 0) >= now) && b.war?.revenge && b.war.revenge.until > now && now - s.createdAt >= 120 * MIN && rand(s) < 0.4) action = 'raid';
    if (action === 'farm') {
      const n = botPickGatherNode(s, b.id, t, s.nodes, storageCap(t), b.personality, rand(s), dist);
      if (n) {
        const send: Troops = {};
        for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * 0.35); if (c > 0 && UNITS[u].siege === 0) send[u] = c; }
        if (troopCount(send) > 0) startMarch(s, b.id, { kind: 'gather', targetId: n.id, troops: send, heroId: null }, now);
      }
    } else if (action === 'hunt') {
      // Skip monsters another lord's hunt is already marching toward.
      const send: Troops = {};
      for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * 0.5); if (c > 0) send[u] = c; }
      const heroId = botMarchHeroId(s, b.id);
      const m = troopCount(send) > 0 ? botPickMonster(s, b.id, t, s.monsters, () => huntBasePower(s, b.id, send, heroId), rand(s), dist, (id) => monsterHasInboundHunt(s, id)) : null;
      if (m) startMarch(s, b.id, { kind: 'hunt', targetId: m.id, troops: send, heroId }, now);
      else {
        const n = botPickGatherNode(s, b.id, t, s.nodes, storageCap(t), b.personality, rand(s), dist);
        if (n) {
          const g: Troops = {};
          for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * 0.35); if (c > 0 && UNITS[u].siege === 0) g[u] = c; }
          if (troopCount(g) > 0) startMarch(s, b.id, { kind: 'gather', targetId: n.id, troops: g, heroId: null }, now);
        }
      }
    } else {
      // raid a rival (player or other bot); only once the world is older than 2 hours to give the player time
      if (now - s.createdAt < 2 * 60 * MIN) return;
      if (!botCastleRaid(s, b, now)) botPeacefulFallback(s, b, now);
    }
  }
}

/** No worthwhile castle to attack: gather, hunt, train or wait. */
function botPeacefulFallback(s: GameState, b: BotMind, now: number) {
  const t = townOf(s, b.id);
  if (!t) return;
  const hero = botMarchHeroId(s, b.id);
  if (hero && rand(s) < 0.5) {
    const send = pickArmy(t.troops, Math.floor(troopCount(t.troops) * 0.5));
    const m = troopCount(send) > 0 ? botPickMonster(s, b.id, t, s.monsters, () => huntBasePower(s, b.id, send, hero), rand(s), dist, (id) => monsterHasInboundHunt(s, id)) : null;
    if (m) {
      if (huntBasePower(s, b.id, send, hero) >= m.power * 1.2) {
        if (startMarch(s, b.id, { kind: 'hunt', targetId: m.id, troops: send, heroId: hero }, now) === null) return;
      }
    }
  }
  const node = botPickGatherNode(s, b.id, t, s.nodes, storageCap(t), b.personality, rand(s), dist) ?? undefined;
  if (node) {
    const send: Troops = {};
    for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * 0.35); if (c > 0 && UNITS[u].siege === 0) send[u] = c; }
    if (troopCount(send) > 0 && startMarch(s, b.id, { kind: 'gather', targetId: node.id, troops: send, heroId: null }, now) === null) return;
  }
  if (t.trainQueue.length === 0 && !t.trainNext) {
    const u: UnitId = 'militia';
    let n = 10;
    while (n > 0 && !canAfford(t.resources, UNITS[u].cost, n)) n--;
    if (n > 0) trainTroops(s, b.id, u, n, now);
  }
}

function botSocialTurn(s: GameState, b: BotMind, now: number, collectOnlyChance = 0.75) {
  const t = townOf(s, b.id);
  if (!t || t.owner !== b.id) return;
  b.lastActionAt = now;
  if (b.routine?.siegePlan?.attend && b.routine.siegePlan.windows.some((w) => now >= w.from - 2 * 60 * MIN && now < w.from)
      && t.resources.food >= storageCap(t) * 0.35) return;
  const busy = s.marches.some((m) => m.owner === b.id && m.kind === 'gather' && m.phase !== 'returning');
  if (!busy && troopCount(t.troops) > 15 && routineRoll(b, now, 'collect') < collectOnlyChance) {
    const n = botPickGatherNode(s, b.id, t, s.nodes, storageCap(t), b.personality, routineRoll(b, now, 'node'), dist);
    if (n) {
      const send: Troops = {};
      for (const u of UNIT_IDS) {
        const c = Math.floor((t.troops[u] ?? 0) * 0.25);
        if (c > 0 && UNITS[u].siege === 0) send[u] = c;
      }
      if (troopCount(send) > 0) startMarch(s, b.id, { kind: 'gather', targetId: n.id, troops: send, heroId: null }, now);
    }
  }
}

function botShortTurn(s: GameState, b: BotMind, now: number) {
  const t = townOf(s, b.id);
  if (!t || t.owner !== b.id) return;
  b.lastActionAt = now;
  if (!routineAllowsGrowth(s, b.id)) {
    botSocialTurn(s, b, now);
    return;
  }
  if (t.healQueue.length === 0 && troopCount(t.wounded) > 0) healWounded(s, b.id, now);
  const castleOk = botMayUpgradeCastle(s, b.id, t, now);
  const options = BUILDING_IDS.filter((id) => projectedBuilding(t, id) < BUILDINGS[id].maxLevel
    && buildQueueLockReason(t, id, t.buildQueue.length > 0) === null
    && (id !== 'castle' || castleOk)
    && canAfford(t.resources, buildingCost(id, t.buildings[id] + 1)));
  const savingForSiege = botPreparingSiege(s, b, now) && RES_KEYS.some((k) => t.resources[k] < storageCap(t) * 0.35);
  if (t.buildQueue.length === 0 && options.length && !savingForSiege) {
    const chosen = options.includes('embassy') && (t.buildings.embassy ?? 0) === 0 ? 'embassy'
      : options.includes('castle') && routineRoll(b, now, 'short-build') < 0.45 ? 'castle'
      : weightedPick(options, (id) => botBuildingWeight(t, id, b.personality, storageCap(t)), routineRoll(b, now, 'short-choice'));
    upgradeBuilding(s, b.id, chosen, now);
  } else if (t.researchQueue.length === 0) {
    const research = RESEARCH_IDS.filter((id) => researchLockReason(t, id) === null && canAfford(t.resources, researchCost(id, (t.research[id] ?? 0) + 1, t)));
    if (research.length) {
      const id = weightedPick(research, (r) => botResearchWeight(t, r, b.personality, storageCap(t)), routineRoll(b, now, 'short-research'));
      startResearch(s, b.id, id, now);
    }
  }
  if (t.trainQueue.length === 0 && !t.trainNext && !botCasualArmyFull(s, b.id, t)
      && routineRoll(b, now, 'short-train') < (b.routine?.persona === 'dedicated' ? 0.8 : b.routine?.persona === 'regular' ? 0.6 : 0.45)) {
    const units = UNIT_IDS.filter((u) => unitUnlocked(t, u) && UNITS[u].siege === 0 && canAfford(t.resources, UNITS[u].cost, 15));
    if (units.length) {
      const u = units[Math.floor(routineRoll(b, now, 'short-unit') * units.length)];
      const count = b.routine?.persona === 'dedicated' ? 35 : b.routine?.persona === 'regular' ? 25 : 15;
      trainTroops(s, b.id, u, canAfford(t.resources, UNITS[u].cost, count) ? count : 15, now);
    }
  }
  if (!(s.alliance?.founded && s.alliance.members.includes(b.id)) && !s.kingdom?.aiAlliances.some((a) => a.members.includes(b.id))
      && routineRoll(b, now, 'short-alliance') < 0.3) {
    botConsiderAlliance(s, b.id, now);
  }
  if (routineRoll(b, now, 'short-relocate') < 0.5) botConsiderRelocation(s, b.id, now, () => rand(s));
  botSocialTurn(s, b, now, 0.6);
}

function botQuickTurn(s: GameState, b: BotMind, now: number) {
  const t = townOf(s, b.id);
  if (!t || t.owner !== b.id || botInactive(b, now)) return;
  withRoutineQuickAction(b, () => {
    b.lastActionAt = now;
    botSocialVisit(s, b, now);
    botTeleportLogin(s, b, now, 'quick');
    botQuickCollect(s, b, now);
    if (t.healQueue.length === 0 && troopCount(t.wounded) > 0) healWounded(s, b.id, now);
    AH()?.botQuickTurn?.(s, b.id, now);
    botQuickAllianceHelp(s, b.id, now, routineRoll(b, now, 'quick-donate') < 0.2);
    botConsiderAlliance(s, b.id, now);
    botSocialTurn(s, b, now, 0.9);
  });
}

function botBeforeSession(s: GameState, b: BotMind, now: number, session: string): void {
  if (session !== 'full' && session !== 'idle') {
    botSocialVisit(s, b, now);
    botTeleportLogin(s, b, now, 'short');
  }
}

function processBots(s: GameState, now: number) {
  if (!s.botRoutineV1 || s.bots.some((b) => !b.routine || b.routine.scheduleVersion !== 2 || b.routine.tactician === undefined
      || (b.routine.tactician && b.routine.surpriseAt === undefined))) migrateBotRoutines(s);
  updateBotLife(s, now);
  if (s.allianceJoinRequests && now - (requestCleanup.get(s) ?? -Infinity) >= 60_000) { requestCleanup.set(s, now); cleanJoinRequests(s, now); }
  if (s.allianceWars && now - (warCleanup.get(s) ?? -Infinity) >= 60_000) { warCleanup.set(s, now); cleanAllianceWars(s, now); }
  processBotWarFollowUps(s, now);
  for (const b of s.bots) {
    const r = b.routine;
    if (r) {
      b.groggyWakeAt = null;
      if (botInactive(b, now)) {
        if (now >= b.nextLoginAt) holdInactiveBot(b);
        continue;
      }
      if (now < b.nextLoginAt) continue;
      if (routineSurpriseDue(b, now)) {
        if (takeSurpriseCheckIn(s, b, now)) {
          botDiplomacyLogin(s, b, now);
          b.lastActionAt = now;
          r.visits = (r.visits ?? 0) + 1;
          AH()?.botRallyTurn?.(s, b.id, now, true);
        }
        continue;
      }
      if (routineQuickDue(s, b, now)) {
        const previousSession = r.session;
        const previousAt = r.sessionAt;
        const previousMinutes = r.sessionMinutes;
        if (beginQuickSession(b, now)) {
          botDiplomacyLogin(s, b, now);
          botQuickTurn(s, b, now);
          // Keep deferred actions from an earlier normal session able to finish.
          if (previousSession === undefined) delete r.session; else r.session = previousSession;
          if (previousAt === undefined) delete r.sessionAt; else r.sessionAt = previousAt;
          if (previousMinutes === undefined) delete r.sessionMinutes; else r.sessionMinutes = previousMinutes;
        }
        continue;
      }
      const status = botRoutineStatus(b, now);
      const work = status === 'work' ? workBreakCheck(b, now) : null;
      if (status !== 'free' && !work) {
        r.followUp = false;
        let next = now + (20 + routineRoll(b, now, 'wait') * 30) * MIN;
        for (let t = next; t <= now + 48 * 60 * MIN; t += 20 * MIN) {
          if (botRoutineStatus(b, t) === 'free' || workBreakCheck(b, t)) { next = t; break; }
        }
        b.nextLoginAt = finishRoutineLogin(b, now, next);
        continue;
      }
      if (work) r.lastWorkCheck = work;
      const previousFollowUp = !!r.followUp;
      let session = previousFollowUp && status === 'free' ? 'short' : chooseBotSession(s, b, now, !!work);
      const plannedSiege = !!r.siegePlan?.logins.some((t) => t <= now && now - t <= 30 * MIN);
      // Extra siege visits prepare or fight without always adding a full development session.
      if (plannedSiege && (session === 'idle' || session === 'full')) {
        if (session === 'idle' || routineRoll(b, now, 'siege-development') < 0.6) {
          session = 'social';
          r.session = 'social';
          r.followUp = false;
        }
      }
      if (previousFollowUp) {
        r.followUp = false;
        r.session = 'short';
      }
      botDiplomacyLogin(s, b, now);
      botBeforeSession(s, b, now, session);
      if (siegeAttending(b, now)) {
        if (session === 'full') {
          botSocialVisit(s, b, now);
        } else if (session === 'idle') botSocialVisit(s, b, now);
        if (status === 'free') botSiegeParticipate(s, b, now);
      }
      const rallied = status === 'free' && (session === 'social' || session === 'short') && now - s.createdAt >= 120 * MIN
        && routineRoll(b, now, 'short-rally-visit') < 0.6
        && !!AH()?.botRallyTurn?.(s, b.id, now);
      if (session === 'idle') b.lastActionAt = now;
      else if (session === 'social' || session === 'break') {
        if (!rallied && session === 'social' && (r.attackUntil ?? 0) >= now && now - s.createdAt >= 120 * MIN) {
          if (!botConsiderLandmark(s, b, now) && !botConsiderKingdom(s, b, now)) botCastleRaid(s, b, now);
        }
        botSocialTurn(s, b, now);
      }
      else if (session === 'short') {
        if (!rallied && (r.attackUntil ?? 0) >= now && now - s.createdAt >= 120 * MIN) {
          if (!botConsiderLandmark(s, b, now) && !botConsiderKingdom(s, b, now)) botCastleRaid(s, b, now);
        }
        botShortTurn(s, b, now);
      }
      else {
        botAct(s, b, now);
        takeBotFollowUp(s, b.id);
      }
      if (r.siegePlan) r.siegePlan.logins = r.siegePlan.logins.filter((t) => t > now);
      if (!rallied && (r.sessionAttacks ?? 0) > 0 && (r.attackUntil ?? 0) >= now && status === 'free' && now - s.createdAt >= 120 * MIN) {
        if (!botConsiderKingdom(s, b, now) && !botConsiderLandmark(s, b, now)) botCastleRaid(s, b, now);
      }
      b.nextLoginAt = finishRoutineLogin(b, now, nextRoutineLogin(b, now));
      continue;
    }
    if (b.groggyWakeAt !== null && !isSleepHour(b, now)) b.groggyWakeAt = null;
    if (now < b.nextLoginAt) {
      if (b.groggyWakeAt !== null && now >= b.groggyWakeAt && b.nextLoginAt > b.groggyWakeAt) b.nextLoginAt = b.groggyWakeAt;
      if (now < b.nextLoginAt) continue;
    }
    if (botIsAsleep(b, now)) {
      // asleep: check again later, irregularly
      b.nextLoginAt = now + rint(s, 20, 50) * MIN;
      if (b.groggyWakeAt !== null && b.groggyWakeAt > now) b.nextLoginAt = Math.min(b.nextLoginAt, b.groggyWakeAt);
      continue;
    }
    botDiplomacyLogin(s, b, now);
    if (takeBotFollowUp(s, b.id)) {
      const ft = townOf(s, b.id);
      if (ft && ft.owner === b.id) {
        b.lastActionAt = now;
        if (ft.healQueue.length === 0 && troopCount(ft.wounded) > 0) healWounded(s, b.id, now);
        botGrowthTurn(s, b, now, { dist, rand: () => rand(s) });
      }
    } else botAct(s, b, now);
    b.nextLoginAt = botSessionNext(s, b, now, () => rand(s)) ?? now + botLoginInterval(s, b, now);
  }
}

// ---------- tick ----------
function completeQueues(s: GameState, t: Town, now: number) {
  // Building completions first so a Next-up job that depended on them sees the new level.
  for (const j of [...t.buildQueue]) if (j.endsAt <= now) {
    const castleBefore = j.building === 'castle' ? relocationCastleBounds(s, t) : null;
    t.buildings[j.building] = j.toLevel;
    t.buildQueue = t.buildQueue.filter((x) => x !== j);
    if (castleBefore) separateUpgradedCastle(s, t, castleBefore);
    if (s.multiplayer) recordPushEvent(s, () => ({ type: 'building', owner: t.owner, building: j.building, level: j.toLevel, at: now }));
    if (isPlayer(t.owner)) { s.stats.upgrades++; questProgress(s, 'upgrade'); } else noteBotProgress(s, t.owner, 'upgrades');
    if (isPlayer(t.owner) && j.building === 'castle') announceUnlocks(s, t, j.toLevel, now);
    if (t.buildNext) startNextJobs(s, t, j.endsAt, now);
  }
  completeScoutTraining(t, now);
  for (const j of [...t.trainQueue]) if (j.endsAt <= now) {
    t.troops[j.unit] = (t.troops[j.unit] ?? 0) + j.count;
    t.trainQueue = t.trainQueue.filter((x) => x !== j);
    if (isPlayer(t.owner)) { s.stats.trained += j.count; questProgress(s, 'train', j.count); } else noteBotProgress(s, t.owner, 'trained', j.count);
    if (t.trainNext) startNextJobs(s, t, j.endsAt, now);
  }
  for (const j of [...t.healQueue]) if (j.endsAt <= now) {
    addTroops(t.troops, j.troops);
    t.healQueue = t.healQueue.filter((x) => x !== j);
  }
  for (const j of [...t.researchQueue]) if (j.endsAt <= now) {
    t.research[j.research] = j.toLevel;
    t.researchQueue = t.researchQueue.filter((x) => x !== j);
    if (isPlayer(t.owner)) { s.stats.researched++; questProgress(s, 'research'); } else noteBotProgress(s, t.owner, 'researched');
    if (t.researchNext) startNextJobs(s, t, j.endsAt, now);
  }
}

const UNLOCK_NOTES: Partial<Record<BuildingId, string>> = {
  embassy: 'Alliances are now available from the Embassy.',
  academy: 'Research is now available at the Academy.',
  goldmine: 'Gold production is now available from the Gold Mine.',
};
function announceUnlocks(s: GameState, t: Town, castleLevel: number, now: number) {
  const opened = BUILDING_IDS.filter((b) => (CONSTRUCT[b]?.castle ?? 0) === castleLevel && (t.buildings[b] ?? 0) === 0);
  if (!opened.length) return;
  const lines = opened.map((b) => `${BUILDINGS[b].name}${UNLOCK_NOTES[b] ? ': ' + UNLOCK_NOTES[b] : ''}`);
  report(s, 'info', `New building${opened.length > 1 ? 's' : ''} unlocked`, [`Castle Lv ${castleLevel} opens:`, ...lines], now);
}

interface ProdCache {
  mult: number; heroStamp: number; busy: number;
  lmOwners: (string | null)[]; members: string[] | undefined; memLen: number; aiLens: number[];
  rates: number[]; upkeep: number; cap: number;
  b: number[]; r: number[]; siege: string | null; troopsSig: number;
}
const prodCache = new WeakMap<Town, ProdCache>();
let prodStep = 0;
const PROD_BUILDINGS: BuildingId[] = RES_KEYS.map((k) => PRODUCER_OF[k]).filter((b): b is BuildingId => !!b);
const PROD_RESEARCH = ['farming', 'forestry', 'masonry'] as const;
const rlvlOf = (t: Town, r: (typeof PROD_RESEARCH)[number]) => Math.max(0, Math.floor((t.research as Record<string, number> | undefined)?.[r] ?? 0));

const botHeroIndex = new WeakMap<GameState, { list: BotHero[] | undefined; len: number; map: Map<string, BotHero> }>();
function botHeroLookup(s: GameState, owner: string): BotHero | undefined {
  const list = s.botHeroes;
  let idx = botHeroIndex.get(s);
  if (!idx || idx.list !== list || idx.len !== (list?.length ?? 0)) {
    const map = new Map<string, BotHero>();
    if (list) for (const bh of list) map.set(bh.owner, bh);
    idx = { list, len: list?.length ?? 0, map };
    botHeroIndex.set(s, idx);
  }
  return idx.map.get(owner);
}

let busyStep = -1;
let busyState: GameState | null = null;
const busyCounts = new Map<string, number>();
/** Heroes of `owner` that are marching or sieging, counted once per time step. */
function busyHeroCount(s: GameState, owner: string): number {
  if (busyStep !== prodStep || busyState !== s) {
    busyStep = prodStep; busyState = s;
    busyCounts.clear();
    const ms = s.marches;
    for (let i = 0; i < ms.length; i++) if (ms[i].heroId) busyCounts.set(ms[i].owner, (busyCounts.get(ms[i].owner) ?? 0) + 1);
    const gs = s.sieges;
    for (let i = 0; i < gs.length; i++) if (gs[i].heroId) busyCounts.set(gs[i].attacker, (busyCounts.get(gs[i].attacker) ?? 0) + 1);
  }
  return busyCounts.get(owner) ?? 0;
}

let lmStep = -1;
let lmState: GameState | null = null;
let lmVersion = 0;
let lmSnap: { owners: (string | null)[]; members: string[] | undefined; memLen: number; aiLens: number[] } = { owners: [], members: undefined, memLen: -1, aiLens: [] };
/** True if landmark holders and alliance membership are unchanged since this town last refreshed its multiplier. */
function landmarkDepsSame(s: GameState, c: ProdCache): boolean {
  if (lmStep !== prodStep || lmState !== s) {
    lmStep = prodStep; lmState = s;
    let same = true;
    const lms = s.landmarks;
    const n = lms?.length ?? 0;
    if (n !== lmSnap.owners.length) same = false;
    else if (lms) for (let i = 0; i < n; i++) if (lms[i].owner !== lmSnap.owners[i]) { same = false; break; }
    const members = s.alliance?.members;
    if (members !== lmSnap.members || (members?.length ?? 0) !== lmSnap.memLen) same = false;
    if (same && s.kingdom) {
      const ais = s.kingdom.aiAlliances;
      if (ais.length !== lmSnap.aiLens.length) same = false;
      else for (let i = 0; i < ais.length; i++) if (ais[i].members.length !== lmSnap.aiLens[i]) { same = false; break; }
    }
    if (!same) {
      lmVersion++;
      lmSnap = { owners: lms ? lms.map((l) => l.owner) : [], members, memLen: members?.length ?? 0, aiLens: s.kingdom ? s.kingdom.aiAlliances.map((a) => a.members.length) : [] };
    }
  }
  return (c as ProdCache & { lmVer?: number }).lmVer === lmVersion;
}

function produce(s: GameState, t: Town, dtMs: number) {
  const hours = (dtMs / 3_600_000) * s.speed; // game hours
  let c = prodCache.get(t);
  if (!c) {
    c = { mult: 1, heroStamp: NaN, busy: -1, lmOwners: [], members: undefined, memLen: -1, aiLens: [], rates: [0, 0, 0, 0], upkeep: 0, cap: 0, b: [], r: [], siege: null, troopsSig: NaN };
    prodCache.set(t, c);
  }
  // Hero + landmark multiplier: recompute only when heroes, marching heroes, landmark holders or alliances change.
  let heroStamp = 0;
  if (t.owner === 'player') {
    const hs = s.heroes;
    for (let i = 0; i < hs.length; i++) {
      const h = hs[i];
      heroStamp = heroStamp * 31 + (h.unlocked ? 1 : 0) + h.level;
      const sk = h.skills; if (sk) for (const k in sk) heroStamp = heroStamp * 7 + sk[k];
      const gr = h.gear; if (gr) for (const k in gr) heroStamp = heroStamp * 5 + (gr[k as GearSlot] ?? 0);
    }
  } else if (s.botHeroes) {
    const bh = botHeroLookup(s, t.owner);
    if (bh) {
      heroStamp = bh.level;
      for (const k in bh.skills) heroStamp = heroStamp * 7 + bh.skills[k];
      for (const k in bh.gear) heroStamp = heroStamp * 5 + (bh.gear[k as GearSlot] ?? 0);
    }
  }
  const busy = busyHeroCount(s, t.owner);
  const lmSame = landmarkDepsSame(s, c);
  const royalProd = royalBuffsFor(s, t.owner).production;
  const cc = c as ProdCache & { royalProd?: number };
  if (c.heroStamp !== heroStamp || c.busy !== busy || !lmSame || cc.royalProd !== royalProd) {
    cc.royalProd = royalProd;
    c.mult = (1 + cityHeroBonus(s, t.owner).production) * (1 + landmarkBuffs(s, t.owner).production + royalBuffsFor(s, t.owner).production);
    c.heroStamp = heroStamp; c.busy = busy;
    (c as ProdCache & { lmVer?: number }).lmVer = lmVersion;
  }
  // Base rates, storage cap and upkeep: recompute only when buildings, research, siege state or troops change.
  let dirty = c.b.length !== PROD_BUILDINGS.length + 1;
  if (!dirty) {
    for (let i = 0; i < PROD_BUILDINGS.length; i++) if (c.b[i] !== t.buildings[PROD_BUILDINGS[i]]) { dirty = true; break; }
    if (c.b[PROD_BUILDINGS.length] !== t.buildings.castle) dirty = true;
  }
  if (!dirty && c.cap !== storageCap(t)) dirty = true;
  if (!dirty) for (let i = 0; i < PROD_RESEARCH.length; i++) if (c.r[i] !== rlvlOf(t, PROD_RESEARCH[i])) { dirty = true; break; }
  if (!dirty && c.siege !== t.siegeId) dirty = true;
  let troopsSig = 0;
  for (const u of UNIT_IDS) troopsSig = troopsSig * 1000003 + (t.troops[u] ?? 0);
  troopsSig = troopsSig * 1000003 + homeScouts(t);
  if (dirty || c.troopsSig !== troopsSig) {
    for (let i = 0; i < RES_KEYS.length; i++) c.rates[i] = productionPerHour(t, RES_KEYS[i]);
    c.cap = storageCap(t);
    let upkeep = 0;
    for (const u of UNIT_IDS) upkeep += (t.troops[u] ?? 0) * UNITS[u].foodUpkeepPerHour;
    upkeep += scoutUpkeep(t);
    c.upkeep = upkeep;
    c.b = PROD_BUILDINGS.map((b) => t.buildings[b]);
    c.b.push(t.buildings.castle);
    c.r = PROD_RESEARCH.map((r) => rlvlOf(t, r));
    c.siege = t.siegeId;
    c.troopsSig = troopsSig;
  }
  const cap = c.cap;
  for (let i = 0; i < RES_KEYS.length; i++) {
    const k = RES_KEYS[i];
    const add = c.rates[i] * c.mult * hours;
    if (t.resources[k] < cap) t.resources[k] = Math.min(cap, t.resources[k] + add);
  }
  t.resources.food = Math.max(0, t.resources.food - c.upkeep * hours * 0.25 * UPKEEP_ECONOMY_SCALE);
}

function nextEventTime(s: GameState, from: number, to: number): number {
  let next = to;
  const consider = (x: number | null | undefined) => { if (x !== null && x !== undefined && x > from && x < next) next = x; };
  for (const t of s.towns) {
    for (const j of t.buildQueue) consider(j.endsAt);
    for (const j of t.trainQueue) consider(j.endsAt);
    consider(scoutTrainingEnd(t));
    for (const j of t.healQueue) consider(j.endsAt);
    for (const j of t.researchQueue) consider(j.endsAt);
  }
  for (const m of s.marches) { if (m.phase === 'gathering') consider(m.gatherDoneAt); else if (m.phase !== 'besieging') consider(m.arriveAt); }
  for (const g of s.sieges) consider(g.endsAt);
  for (const n of s.nodes) consider(n.respawnAt);
  for (const m of s.monsters) consider(m.respawnAt);
  for (const m of s.monsters) if (m.alive) consider(m.roamAt);
  for (const l of landmarksOf(s)) if (l.owner === null) consider(l.regenAt);
  for (const b of s.bots) { consider(b.nextLoginAt); consider(b.groggyWakeAt); consider(b.war?.pending?.decideAt); }
  if (AH()) next = AH()!.nextEvent(s, from, next);
  if (s.multiplayer && AH()) next = otherHumanAllianceNextEvent(s, from, next, (st, f, t) => AH()!.nextEvent(st, f, t));
  next = territoryNextEvent(s, from, next);
  next = tradeNextEvent(s, from, next);
  if (s.multiplayer) next = nextMultiplayerExpedition(s, from, next);
  return next;
}

function processEvents(s: GameState, now: number) {
  withRoutineTime(s, now, () => processEventSteps(s, now));
}
function processEventSteps(s: GameState, now: number) {
  reconcileMarchRoutes(s, now);
  settleTraining(s, now);
  if (s.multiplayer) settleOtherTraining(s, now);
  processBotArena(s, now);
  processExpeditions(s, now, (st, h, xp) => grantXp(h, xp, st));
  if (s.multiplayer) processOtherExpeditions(s, now, (st, h, xp) => grantXp(h, xp, st));
  migrateVassals(s);
  if (s.chapters?.version !== 1) migrateChapters(s, () => {});
  for (const t of s.towns) completeQueues(s, t, now);
  for (const m of [...s.marches]) {
    if (m.phase === 'gathering' && m.gatherDoneAt !== null && m.gatherDoneAt <= now) {
      const n = s.nodes.find((n) => n.id === m.targetId);
      if (n) finishGathering(s, m, n, m.gatherDoneAt, false); else beginReturn(s, m, m.tx, m.ty, now);
    } else if ((m.phase === 'outbound' || m.phase === 'returning') && m.arriveAt <= now) {
      onArrive(s, m, m.arriveAt);
    }
  }
  for (const n of s.nodes) if (n.respawnAt !== null && n.respawnAt <= now) {
    n.respawnAt = null;
    n.tier = clamp(n.tier + rint(s, -1, 1), 1, 5);
    n.kind = pick(s, NODE_KINDS);
    n.maxAmount = NODE_BASE_AMOUNT[n.tier - 1];
    n.amount = n.maxAmount;
    const spot = randomValidSpot(s, 'other', n, true);
    n.x = spot.x; n.y = spot.y;
  }
  for (const m of s.monsters) if (!m.alive && m.respawnAt !== null && m.respawnAt <= now) {
    m.alive = true; m.respawnAt = null;
    respawnMonsterKind(s, m);
    m.roamAt = now + MONSTER_ROAM_MS;
    const spot = randomValidSpot(s, 'other', m, true);
    m.x = spot.x; m.y = spot.y;
  }
  if (s.huntProgress) ensureProgressiveApexBosses(s, now);
  processNeutralLandmarkRegen(s, now);
  processStrongholdRegen(s, now);
  processTerritory(s, now);
  processTrade(s, now);
  processPalaceEvent(s, now);
  syncRoyal(s, now);
  setBotGrowthScout(sendBotScout);
  processBots(s, now);
  processBotGrowth(s, now);
  AH()?.process(s, now);
  if (s.multiplayer && AH()) processOtherHumanAlliances(s, now, () => AH()!.process(s, now));
  // After arrivals and bot decisions, so a hunt that lands exactly now resolves before its target wanders off.
  processMonsterRoaming(s, now);
  reconcileMarchRoutes(s, now);
}

// ---------- monster roaming: living monsters wander to a new spot every 30 real minutes ----------
/** How long a monster stays in one spot before wandering off. */
export const MONSTER_ROAM_MS = 30 * MIN;
/** How long a due wander is postponed while a hunt march is on its way to the monster. */
const MONSTER_ROAM_DEFER_MS = MIN;

/** True while any hunt march (player or bot) is still travelling to this monster. */
function monsterHasInboundHunt(s: GameState, id: string): boolean {
  return s.marches.some((m) => m.targetId === id && m.kind === 'hunt' && m.phase === 'outbound');
}

/** Move a living monster to a new terrain-valid, well-spaced spot (different from where it stands). */
function roamMonster(s: GameState, m: Monster) {
  const ox = m.x, oy = m.y;
  let spot = randomValidSpot(s, 'other', m, true);
  for (let i = 0; i < 6 && spot.x === ox && spot.y === oy; i++) spot = randomValidSpot(s, 'other', m, true);
  if (spot.x === ox && spot.y === oy) {
    const others = avoidAllianceStructures(s, placedEntities(s, m), m);
    let best: { x: number; y: number } | null = null, bestD = Infinity;
    for (const p of terrainCandidates('other')) {
      if (p.x === ox && p.y === oy) continue;
      const d = dist(p.x, p.y, ox, oy);
      if (d < bestD && spacingOk(p.x, p.y, 'other', others)) { best = p; bestD = d; }
    }
    if (best) spot = best;
  }
  m.x = spot.x; m.y = spot.y;
}

function processMonsterRoaming(s: GameState, now: number) {
  if (!Array.isArray(s.monsters)) return;
  for (const m of s.monsters) {
    if (!m.alive || typeof m.roamAt !== 'number' || !Number.isFinite(m.roamAt) || m.roamAt > now) continue;
    if (monsterHasInboundHunt(s, m.id)) { m.roamAt = now + MONSTER_ROAM_DEFER_MS; continue; }
    roamMonster(s, m);
    // Keep the 30-minute cadence; after a long offline gap, catch up to the next slot after now.
    let next = m.roamAt + MONSTER_ROAM_MS;
    while (next <= now) next += MONSTER_ROAM_MS;
    m.roamAt = next;
  }
}

/**
 * Saves made before monster roaming: give every monster a staggered first wander 10-30 minutes
 * after loading, so existing monsters start roaming naturally without all moving at once.
 */
export function migrateMonsterRoam(s: GameState, now: number): number {
  if (!Array.isArray(s.monsters)) return 0;
  let changed = 0;
  s.monsters.forEach((m, i) => {
    if (typeof m.roamAt === 'number' && Number.isFinite(m.roamAt)) return;
    m.roamAt = now + (10 + (i % 5) * 5) * MIN;
    changed++;
  });
  return changed;
}

/** Advance the simulation to `now` (real timestamp ms). Handles offline catch-up. */
/**
 * Individual castle sieges were removed: castle attacks and rallies now resolve immediately on arrival.
 * Old saves may still carry timed sieges (s.sieges, town.siegeId) or marches parked in the 'besieging' phase.
 * Send every besieging army (and its relief / rally contingents) home and clear the siege state so the save loads cleanly.
 * Legacy outbound 'siege' marches become ordinary attacks and fight on arrival.
 */
export function migrateCastleSieges(s: GameState): boolean {
  let changed = false;
  const at = s.lastTick;
  const giveBack = (owner: string, troops: Troops | undefined) => {
    const home = townOf(s, owner);
    if (home && troops) addTroops(home.troops, troops);
  };
  const legacy = Array.isArray(s.sieges) ? s.sieges : [];
  for (const g of legacy) {
    if (!g) continue;
    changed = true;
    const town = townById(s, g.targetTownId);
    const x = town?.x ?? 0, y = town?.y ?? 0;
    const pool: Troops = { ...(g.troops ?? {}) };
    // Rally sieges kept the combined survivors in siege.troops; split them back by contribution.
    const allies = (g.rallyAllies ?? []).map((j) => ({ owner: j.owner, troops: { ...(j.troops ?? {}) } }));
    if (allies.length) {
      const combined: Troops = { ...pool };
      for (const j of allies) addTroops(combined, j.troops);
      for (const j of allies) {
        const back: Troops = {};
        for (const u of UNIT_IDS) {
          const c = combined[u] ?? 0;
          if (c > 0 && j.troops[u]) back[u] = Math.min(j.troops[u]!, Math.round((pool[u] ?? 0) * j.troops[u]! / c));
        }
        for (const u of UNIT_IDS) if (back[u]) { pool[u] = Math.max(0, (pool[u] ?? 0) - back[u]!); if (!pool[u]) delete pool[u]; }
        j.troops = back;
      }
    }
    const march = s.marches.find((m) => m.id === g.attackerMarchId);
    if (march && townById(s, march.fromTownId)) {
      march.troops = pool;
      beginReturn(s, march, town?.x ?? march.tx, town?.y ?? march.ty, at);
      march.label = 'Army returning';
    } else {
      if (march) s.marches = s.marches.filter((m) => m !== march);
      giveBack(g.attacker, pool);
    }
    for (const r of g.relief ?? []) if (r) giveBack(r.owner, r.troops);
    for (const j of allies) {
      const home = townOf(s, j.owner);
      if (!home || troopCount(j.troops) === 0) continue;
      s.marches.push({
        id: uid(s, 'x'), owner: j.owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
        sx: x, sy: y, tx: home.x, ty: home.y, departAt: at, arriveAt: at + 2 * MIN, troops: { ...j.troops }, heroId: null,
        cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null, label: 'Rally contingent returning',
      });
    }
    const bot = s.bots.find((b) => b.id === town?.owner);
    if (bot?.pendingAlerts) bot.pendingAlerts = bot.pendingAlerts.filter((a) => a !== g.id && a !== 'aid:' + g.id);
  }
  if (legacy.length || !Array.isArray(s.sieges)) s.sieges = [];
  for (const t of s.towns) if (t && t.siegeId) { t.siegeId = null; changed = true; }
  for (const m of s.marches) {
    if (m.phase === 'besieging') {
      changed = true;
      if (townById(s, m.fromTownId)) beginReturn(s, m, m.tx, m.ty, at);
      else { giveBack(m.owner, m.troops); s.marches = s.marches.filter((x) => x !== m); }
    }
    if (m.kind === 'siege') { m.kind = 'attack'; changed = true; }
  }
  // Old siege / sally / vassal reports stay readable but are shown as ordinary battle reports.
  for (const r of s.reports ?? []) {
    if (/palace|sunday/i.test(r.title)) continue;
    if (r.kind === 'siege') { r.kind = 'battle'; changed = true; }
    const title = r.title
      .replace(/^Siege begun: /, 'Battle at ')
      .replace(/^Siege of (.+) failed$/, 'Battle at $1')
      .replace(/^Sally at /, 'Battle at ')
      .replace(/^Your castle fell to a siege$/, 'Your castle was attacked')
      .replace(/^(Vassal Outpost|Liberated|Vassal lost|Vassal liberated): /, 'Battle at ');
    if (title !== r.title) { r.title = title; changed = true; }
    const lines = r.lines.map((l) => l
      .replace(/ is besieging /, ' attacked ')
      .replace(/The siege will complete in about[^.]*\./, 'The battle was fought on arrival.')
      .replace(/Sally out or call for aid!/, '')
      .replace(/The sally broke the siege!/, 'The defenders won the battle.')
      .replace(/The sally failed; the siege continues\./, 'The attackers won the battle.')
      .replace(/[^.]*(Vassal Outpost|vassal of|pays it hourly tribute|forward staging point)[^.]*\.?/g, '')
      .trim()).filter((l) => l.length > 0);
    if (lines.join('|') !== r.lines.join('|')) { r.lines = lines; changed = true; }
    if (r.battleDetail && (r.battleDetail.battle === 'siege' || r.battleDetail.battle === 'sally')) { r.battleDetail.battle = 'attack'; changed = true; }
  }
  for (const b of s.bots) if (b.pendingAlerts?.some((a) => a.startsWith('aid:'))) {
    const before = b.pendingAlerts.length;
    b.pendingAlerts = b.pendingAlerts.filter((a) => !a.startsWith('aid:'));
    if (b.pendingAlerts.length !== before) changed = true;
  }
  return changed;
}

export function tick(s: GameState, now: number): void {
  migrateCastleSieges(s);
  reconcileMarchRoutes(s, s.lastTick);
  migrateAllianceHoldings(s);
  if (now <= s.lastTick) { s.lastTick = Math.max(s.lastTick, now); return; }
  // cap catch-up at 3 days
  const start = Math.max(s.lastTick, now - 3 * 24 * 60 * MIN);
  if (start > s.lastTick) s.lastTick = start;
  let t = s.lastTick;
  let guard = 0;
  while (t < now && guard++ < 200_000) {
    // process events scheduled exactly at t
    processEvents(s, t);
    let nt = nextEventTime(s, t, now);
    // also step at most 10 real minutes so production stays smooth
    nt = Math.min(nt, t + 10 * MIN, now);
    if (nt <= t) nt = Math.min(now, t + 1000);
    const dt = nt - t;
    prodStep++;
    for (const town of s.towns) produce(s, town, dt);
    processVassalTribute(s, nt, productionPerHour, storageCap);
    // energy regen
    const emax = energyMax(s);
    if (s.energy < emax) s.energy = Math.min(emax, s.energy + dt / (ENERGY.regenRealMinutes * MIN) * (playerTown(s).buildings.herohall >= 24 ? 1.10 : 1));
    t = nt;
  }
  processEvents(s, now);
  s.lastTick = now;
  if (!s.multiplayer) {
    reconcileJoinMoves(s, now);
    refreshRankings(s, now);
    pruneSoloWarAlertsRead(s);
  }
}

// ---------- capturable landmarks ----------
const landmarkById = (s: GameState, id: string) => landmarksOf(s).find((l) => l.id === id);
const ownerLabel = (s: GameState, owner: string | null) => (owner === null ? 'the Neutral Garrison' : townName(s, owner));

/** Send the march home; if it carries a hero but no troops, the hero still travels back. */
function returnFromLandmark(s: GameState, m: March, lm: Landmark, now: number) {
  beginReturn(s, m, lm.x, lm.y, now);
}

function addInto(dst: Troops, src: Troops) { addTroops(dst, src, 1); }

/** Expected (unrolled) attack power of a capture march, including hero, research and landmark buffs. */
function captureAttackPower(s: GameState, owner: string, troops: Troops, heroId: HeroId | null | undefined, defenders: Troops, extraBonus = 0): number {
  const hero = marchHero(s, owner, heroId ?? null);
  const hb = heroBonus(hero, s);
  const t = townOf(s, owner);
  return armyPower(troops, 'attack', hb.attack + landmarkBuffs(s, owner).armyAttack + royalBuffsFor(s, owner).armyAttack + extraBonus, 0, t?.research, defenders, hb.classAttack, t5CombatBonus(t));
}

/** Expected defense power of a landmark's defenders, including the holder's research, home hero and landmark buffs. */
function landmarkDefensePower(s: GameState, lm: Landmark, attackers: Troops, extraBonus = 0): number {
  const d = landmarkDefenders(lm);
  const extra = AH()?.landmarkExtraDefenders(s, lm);
  if (extra) { const merged: Troops = { ...d.troops }; for (const u of UNIT_IDS) if (extra[u]) merged[u] = (merged[u] ?? 0) + extra[u]!; d.troops = merged; if (troopCount(extra) > 0) d.watch = false; }
  if (lm.owner === null) return Math.max(1, armyPower(d.troops, 'defense', 0.05 + extraBonus, 0, undefined, attackers));
  const t = townOf(s, lm.owner);
  const g = homeGarrisonBonus(s, lm.owner);
  const lb = landmarkBuffs(s, lm.owner);
  const heroDef = g.hero ? heroBonus(g.hero as Hero, s).defense * 0.5 : 0;
  return Math.max(1, armyPower(d.troops, 'defense', g.bonus + heroDef + lb.armyDefense + royalBuffsFor(s, lm.owner!).armyDefense + extraBonus + (d.watch ? 0 : 0.05), 0, t?.research, attackers, g.hero ? heroBonus(g.hero as Hero, s).classDefense : undefined, t5CombatBonus(t)));
}

/**
 * Win probability for a field fight where both sides roll a uniform multiplier in [0.92, 1.08).
 * Computed on a fine grid over the two rolls.
 */
export function fieldWinProbability(atk: number, def: number): number {
  if (!(atk > 0)) return 0;
  if (!(def > 0)) return 1;
  const N = 80;
  let wins = 0;
  for (let i = 0; i < N; i++) {
    const u = 0.92 + 0.16 * (i + 0.5) / N;
    for (let j = 0; j < N; j++) {
      const v = 0.92 + 0.16 * (j + 0.5) / N;
      if (atk * u > def * v) wins++;
    }
  }
  return wins / (N * N);
}

export interface LandmarkEstimate {
  playerPower: number;
  defenderPower: number;
  winChance: number;
  label: string;
  tone: HuntTone;
  heroName: string | null;
  noTroops: boolean;
  watch: boolean;
  tip: string;
}

/** Live capture outlook for the player's Landmark panel, using the same combat math as capture resolution. */
export function estimateLandmarkCapture(s: GameState, lm: Landmark, troops: Troops, heroId: HeroId | null | undefined): LandmarkEstimate {
  const d = landmarkDefenders(lm);
  const tb = lm.id === GRAND_PALACE_ID ? palaceTowerBonus(s, 'player', s.lastTick) : 0;
  const ap = captureAttackPower(s, 'player', troops, heroId, d.troops, tb);
  const dp = landmarkDefensePower(s, lm, troops, lm.id === GRAND_PALACE_ID && lm.owner ? palaceTowerBonus(s, lm.owner, s.lastTick) : 0);
  const p = fieldWinProbability(ap, dp);
  const noTroops = troopCount(troops) === 0;
  const hero = heroId ? heroById(s, heroId) : undefined;
  const heroName = hero && hero.unlocked ? HEROES[hero.id].name : null;
  let label: string, tone: HuntTone;
  if (noTroops) { label = 'Select troops to see capture odds'; tone = 'neutral'; }
  else if (p >= 0.995) { label = 'Victory very likely (~100%)'; tone = 'good'; }
  else if (p <= 0.005) { label = 'Defeat likely (~0%)'; tone = 'danger'; }
  else {
    const shown = Math.min(99, Math.max(1, Math.round(p * 100)));
    if (p >= 0.8) { label = `Success likelihood: High (~${shown}%)`; tone = 'good'; }
    else if (p >= 0.55) { label = `Success likelihood: Good (~${shown}%)`; tone = 'good'; }
    else if (p >= 0.35) { label = `Close fight (~${shown}%)`; tone = 'warn'; }
    else if (p >= 0.15) { label = `Risky (~${shown}%)`; tone = 'warn'; }
    else { label = `Very Risky (~${shown}%)`; tone = 'danger'; }
  }
  const tip = noTroops ? 'Slide troops in to estimate your chances.'
    : p >= 0.55 ? 'Winning stations your surviving troops as the garrison and grants the realm-wide buff.'
    : 'Add troops, bring a stronger hero, or weaken the garrison first.';
  return { playerPower: ap, defenderPower: dp, winChance: p * 100, label, tone, heroName, noTroops, watch: d.watch, tip };
}

function applyDefenderGarrisonLosses(lm: Landmark, losses: Troops) {
  // Losses come out of the stationed garrison (a local watch is not made of real troops).
  if (troopCountOf(lm.garrison) === 0) return;
  addTroops(lm.garrison, losses, -1);
}

function arriveCaptureInner(s: GameState, m: March, now: number) {
  const lm = landmarkById(s, m.targetId);
  const home = townById(s, m.fromTownId)!;
  if (!lm) { beginReturn(s, m, m.tx, m.ty, now); return; }
  if (lm.id === GRAND_PALACE_ID && palaceLockReason(s, lm.id, now)) { beginReturn(s, m, lm.x, lm.y, now); return; }
  if (lm.owner === m.owner || (lm.owner !== null && holdsForLord(s, lm, m.owner))) {
    // Became ours while marching: join the garrison instead.
    return arriveLandmarkReinforce(s, m, now);
  }
  const def = landmarkDefenders(lm);
  const landmarkWatch = def.watch || lm.owner === null;
  {
    const extra = AH()?.landmarkExtraDefenders(s, lm);
    if (extra && troopCount(extra) > 0) { const merged: Troops = { ...def.troops }; for (const u of UNIT_IDS) if (extra[u]) merged[u] = (merged[u] ?? 0) + extra[u]!; def.troops = merged; def.watch = false; }
  }
  const prevOwner = lm.owner;
  const hero = marchHero(s, m.owner, m.heroId);
  const hb = heroBonus(hero, s);
  const isPalace = lm.id === GRAND_PALACE_ID;
  if (isPalace) accruePoints(s, now);
  const wallHit = strikeWall(s, lm.id, [{ owner: m.owner, troops: m.troops, heroSiege: hb.siege }, ...(m.rallyAllies ?? []).map((j) => ({ owner: j.owner, troops: j.troops }))], now);
  const lmFort = prevOwner === null ? 0.05 : (def.watch ? 0 : 0.05);
  const lmFortLoss = lmFort * (1 - (wallHit ? wallHit.integrity : 1));
  const ap = captureAttackPower(s, m.owner, m.troops, m.heroId, def.troops, isPalace ? palaceTowerBonus(s, m.owner, now) : 0) * (0.92 + rand(s) * 0.16);
  const dp = landmarkDefensePower(s, lm, m.troops, (isPalace && prevOwner ? palaceTowerBonus(s, prevOwner, now) : 0) - lmFortLoss) * (0.92 + rand(s) * 0.16);
  const win = ap > dp;
  const ratio = ap / Math.max(1, dp);
  const atkFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
  const defFrac = win ? clamp(0.5 * ratio, 0.3, 1) : clamp(0.3 * ratio, 0.05, 0.5);
  const atkLoss = splitLosses(m.troops, atkFrac);
  const defLoss = splitLosses(def.troops, defFrac);
  const landmarkFightVsLord = !landmarkWatch || troopCount(AH()?.landmarkExtraDefenders(s, lm) ?? {}) > 0;
  const share = landmarkFightVsLord ? WOUNDED_SHARE : clamp(NEUTRAL_CAPTURE_WOUNDED_SHARE + hb.woundReduce, 0.2, 0.9);
  const capSent: Troops = { ...m.troops };
  const al = applyLosses(s, home, m.troops, atkLoss, share);
  const name = landmarkDef(lm).name;
  const defTroopsBefore = { ...def.troops };
  // Losses are shared between the holder's garrison and any player troops stationed to help an ally.
  const garrisonShare: Troops = { ...defLoss };
  {
    const extra = AH()?.landmarkExtraDefenders(s, lm);
    if (extra) for (const u of UNIT_IDS) {
      const t = defTroopsBefore[u] ?? 0;
      if (t > 0 && extra[u]) garrisonShare[u] = Math.max(0, (defLoss[u] ?? 0) - Math.round((defLoss[u] ?? 0) * Math.min(1, extra[u]! / t)));
    }
  }
  const landmarkGarrisonBefore: Troops = { ...lm.garrison };
  if (!win) applyDefenderGarrisonLosses(lm, garrisonShare);
  const landmarkAllyWounded: Troops = {};
  AH()?.landmarkDefenderLosses(s, lm, defLoss, defTroopsBefore, landmarkAllyWounded);
  // Defender wounded go to each defender's own hospital. Local watches and neutral garrisons send nobody.
  let dl: { wounded: number; dead: number; woundedByUnit?: Troops } = { wounded: 0, dead: 0 };
  {
    const wounded: Troops = { ...landmarkAllyWounded };
    if (prevOwner !== null && !landmarkWatch) {
      const dt = townOf(s, prevOwner);
      if (dt) {
        let own = capTroops(garrisonShare, landmarkGarrisonBefore);
        if (win) {
          // On capture, half of the holder's original garrison retreats; only the remainder can be hospital casualties.
          const fallen: Troops = tierCasualties(landmarkGarrisonBefore, UNIT_IDS.reduce((sum, u) => { const g = landmarkGarrisonBefore[u] ?? 0; return sum + g - Math.floor(g * 0.5); }, 0));
          own = capTroops(own, fallen);
        } else own = capTroops(own, troopsDiff(landmarkGarrisonBefore, lm.garrison));
        dl = hospitalizeIn(dt, own, DEFENDER_WOUNDED_SHARE);
        mergeTroops(wounded, dl.woundedByUnit);
      }
    }
    dl = { wounded: sumT(wounded), dead: dl.dead, woundedByUnit: wounded };
  }
  defenseResult(s, { win, ap, dp, atkLoss, defLoss, defTroops: defTroopsBefore, wall: wallHit ?? undefined });
  AH()?.onLandmarkAttack(s, m.owner, lm, prevOwner, now);
  const captureDetail = (): BattleDetail => {
    const lbA = landmarkBuffs(s, m.owner);
    const lbD = prevOwner !== null ? landmarkBuffs(s, prevOwner) : null;
    const gD = prevOwner !== null ? homeGarrisonBonus(s, prevOwner) : null;
    const extra = prevOwner !== null ? sumT(AH()?.landmarkExtraDefenders(s, lm) ?? {}) : 0;
    return makeBattleDetail({
      battle: 'landmark',
      attacker: { name: townName(s, m.owner), power: ap, troops: capSent, losses: atkLoss, wounded: al.woundedByUnit },
      defender: { name: ownerLabel(s, prevOwner) + ' at ' + name, power: dp, troops: defTroopsBefore, losses: defLoss, wounded: dl.woundedByUnit ?? {} },
      playerSide: isPlayer(m.owner) ? 'attacker' : 'defender',
      heroes: [
        heroBattleImpact(s, hero, { side: 'attacker', mode: 'attack', troops: capSent, enemy: defTroopsBefore, research: home.research, mine: isPlayer(m.owner) }),
        gD ? heroBattleImpact(s, gD.hero, { side: 'defender', mode: 'defense', troops: defTroopsBefore, enemy: capSent, research: townOf(s, prevOwner!)?.research, scale: 0.5, garrisonScale: 1, mine: isPlayer(prevOwner!) }) : null,
      ],
      defense: {
        alliedTroops: extra,
        garrisonHeroPct: gD ? r1(gD.bonus * 100) : 0,
        landmarkAttackPct: r1((lbA.armyAttack + royalBuffsFor(s, m.owner).armyAttack) * 100),
        landmarkDefensePct: lbD ? r1(lbD.armyDefense * 100) : 0,
        landmarkFortPct: r1((prevOwner === null ? 5 : (def.watch ? 0 : 5)) * (wallHit ? wallHit.integrity : 1)),
        wall: wallHitDetail(wallHit),
      },
      notes: [def.watch ? 'Defended by a small local watch.' : prevOwner === null ? 'Neutral Garrison (+5% fortification).' : 'Landmark garrison (+5% fortification).'],
    });
  };
  if (m.owner === 'player' && win && prevOwner) AH()?.onPlayerVictory(s, prevOwner);
  const lines: string[] = [
    `${townName(s, m.owner)} attacked ${ownerLabel(s, prevOwner)} at ${name}.`,
    `Attack power ${Math.round(ap)} vs defense ${Math.round(dp)}${def.watch ? ' (local watch)' : ''}.`,
    ...wallHitLines(wallHit),
    ...tacticalCounterLines(m.troops, defTroopsBefore, isPlayer(m.owner)),
  ];
  if (win) {
    // Previous holder's surviving garrison is scattered.
    if (prevOwner !== null && prevOwner !== m.owner) {
      const dt = townOf(s, prevOwner);
      if (dt && troopCountOf(lm.garrison) > 0) {
        // Half of the remaining garrison escapes home, the rest is lost.
        const escaped = UNIT_IDS.reduce((sum, u) => sum + Math.floor((lm.garrison[u] ?? 0) * 0.5), 0);
        // Preserve the surviving higher tiers: earlier battle casualties already removed the lowest tiers.
        const back: Troops = retreatSurvivors(lm.garrison, escaped);
        addInto(dt.troops, back);
        if (troopCountOf(back) > 0) lines.push(`${townName(s, prevOwner)}'s surviving garrison (${troopList(back)}) retreated home.`);
      }
    }
    lm.owner = m.owner; attachHoldingToAlliance(s, lm, m.owner);
    noteHoldingCaptured(s, m.owner, lm.id, now);
    lm.capturedAt = now;
    lm.regenAt = null;
    lm.scouted = false; if (s.multiplayer) invalidateHoldingIntel(s, lm.id);
    lm.garrison = {};
    addInto(lm.garrison, m.troops);
    m.troops = {};
    lines.push(`Victory! ${townName(s, m.owner)} captured ${name}.`);
    lines.push(troopCountOf(lm.garrison) > 0
      ? `Surviving troops stationed as the garrison: ${troopList(lm.garrison)}.`
      : 'No troops survived, but a small local watch holds the landmark until it is defeated.');
    lines.push(`Realm-wide buff: ${landmarkDef(lm).buffText}.`);
    if (m.heroId) lines.push(`${heroDisplayName(hero)} returns home safely.`);
    if (isPlayer(m.owner)) lines.push(`Your losses: ${troopList(atkLoss)} (${al.wounded} wounded).`);
    if (landmarkFightVsLord) lines.push('Defending wounded sent to the Hospital: ' + dl.wounded + '.');
    if (isPlayer(m.owner) || isPlayer(prevOwner ?? '')) withDetail(report(s, 'battle', `Captured: ${name}`, lines, now, isPlayer(m.owner)), captureDetail());
    if (!isPlayer(m.owner)) progressBotHero(s, m.owner);
  } else {
    if (lm.owner === null && troopCountOf(lm.garrison) < troopCountOf(lm.neutralMax) && lm.regenAt === null) lm.regenAt = now + NEUTRAL_REGEN_MIN * MIN;
    lines.push(`${ownerLabel(s, prevOwner)} held ${name}.`);
    lines.push(`Defenders lost: ${troopList(defLoss)}.`);
    if (isPlayer(m.owner)) lines.push(`Your losses: ${troopList(atkLoss)} (${al.wounded} wounded).`);
    if (isPlayer(prevOwner ?? '')) lines.push('Your landmark held.');
    if (landmarkFightVsLord) lines.push('Defending wounded sent to the Hospital: ' + dl.wounded + '.');
    if (isPlayer(m.owner) || isPlayer(prevOwner ?? '')) withDetail(report(s, 'battle', `Battle at ${name}`, lines, now, isPlayer(prevOwner ?? '')), captureDetail());
  }
  returnFromLandmark(s, m, lm, now);
}

function arriveLandmarkReinforce(s: GameState, m: March, now: number) {
  const lm = landmarkById(s, m.targetId);
  if (!lm || (lm.owner !== m.owner && !(lm.owner !== null && holdsForLord(s, lm, m.owner)))) { beginReturn(s, m, m.tx, m.ty, now); return; }
  addInto(lm.garrison, m.troops);
  const sent = { ...m.troops };
  m.troops = {};
  if (isPlayer(m.owner)) report(s, 'info', `Reinforced ${landmarkDef(lm).name}`, [`${troopList(sent)} joined the garrison (now ${troopList(lm.garrison)}).`], now);
  beginReturn(s, m, lm.x, lm.y, now);
}

/** Recall every stationed troop from a landmark the player (or bot) holds. A small local watch keeps ownership. */
export function recallLandmarkGarrison(s: GameState, owner: string, landmarkId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const lm = landmarkById(s, landmarkId);
  if (!lm) return 'Landmark not found.';
  if (lm.owner !== owner) return 'You do not hold this landmark.';
  if (troopCountOf(lm.garrison) === 0) return 'No troops are stationed here.';
  const home = townOf(s, owner);
  if (!home) return 'No town.';
  const troops = { ...lm.garrison };
  lm.garrison = {};
  const m: March = {
    id: uid(s, 'x'), owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: lm.id, targetType: 'landmark',
    sx: lm.x, sy: lm.y, tx: home.x, ty: home.y, path: computeMarchPathForState(s, owner, lm.x, lm.y, home.x, home.y, undefined, true), departAt: now, arriveAt: now + travelMs(s, owner, pathLength(computeMarchPathForState(s, owner, lm.x, lm.y, home.x, home.y, undefined, true)), troops, undefined),
    troops, heroId: null, cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null, label: 'Garrison returning',
  };
  s.marches.push(m);
  return null;
}

/** Scout a rival-held landmark to reveal its garrison. */
export function scoutLandmark(s: GameState, landmarkId: string): string | null {
  const lm = landmarkById(s, landmarkId);
  if (!lm) return 'Landmark not found.';
  const block = crossZoneBlock(s, 'player', lm.x, lm.y, lm.id);
  if (block) return block.message;
  lm.scouted = true;
  return null;
}

/** Neutral garrisons slowly recover while the landmark is neutral. */
function processNeutralLandmarkRegen(s: GameState, now: number) {
  for (const lm of landmarksOf(s)) {
    if (lm.owner !== null || lm.regenAt === null || lm.regenAt > now) continue;
    let missing = 0;
    for (const u of UNIT_IDS) {
      const max = lm.neutralMax[u] ?? 0;
      const have = lm.garrison[u] ?? 0;
      if (have < max) {
        const add = Math.max(1, Math.ceil(max * 0.12));
        lm.garrison[u] = Math.min(max, have + add);
      }
      missing += Math.max(0, max - (lm.garrison[u] ?? 0));
    }
    let next = lm.regenAt + NEUTRAL_REGEN_MIN * MIN;
    while (next <= now) next += NEUTRAL_REGEN_MIN * MIN;
    lm.regenAt = missing > 0 ? next : null;
  }
}

/**
 * Awake rival bots occasionally march on a nearby landmark they do not hold, if their army looks strong enough.
 * Called only from botAct, which only runs on an awake bot's login.
 */
function botConsiderLandmark(s: GameState, b: BotMind, now: number): boolean {
  const t = townOf(s, b.id);
  if (!t) return false;
  const lms = landmarksOf(s);
  if (!lms.length) return false;
  const p = PERSONALITIES[b.personality];
  const chance = b.routine
    ? (b.routine.persona === 'dedicated' ? 0.8 : b.routine.persona === 'regular' ? 0.7 : 0.6)
    : 0.12 + 0.04 * (p.raid + p.siege);
  if (rand(s) >= chance) return false;
  const busy = s.marches.filter((m) => m.owner === b.id && m.phase !== 'returning').length + s.sieges.filter((g) => g.attacker === b.id).length;
  if (busy >= marchSlots(s, b.id)) return false;
  if (s.marches.some((m) => m.owner === b.id && m.targetType === 'landmark' && m.phase === 'outbound')) return false;
  const send: Troops = {};
  for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * 0.6); if (c > 0) send[u] = c; }
  bringSiegeEngines(t, send);
  if (troopCount(send) < 12) return false;
  const heroId = botMarchHeroId(s, b.id);
  let best: Landmark | null = null, bestScore = -Infinity;
  for (const lm of lms) {
    if (lm.owner === b.id) continue;
    if (!(AH()?.allowsBotTarget(s, b.id, lm.owner) ?? true)) continue;
    const d = dist(t.x, t.y, lm.x, lm.y);
    if (d > 1500) continue;
    const def = landmarkDefenders(lm);
    const ap = captureAttackPower(s, b.id, send, heroId, def.troops);
    const dp = landmarkDefensePower(s, lm, send);
    if (ap < dp * 1.15) continue;
    // Prefer neutral Heartland shrines and sanctums, then weaker rival holdings.
    const tier = landmarkDef(lm).tier;
    const absence = targetAbsence(s, lm.id, routineNow(s));
    const score = (lm.owner === null ? 3 : 1) + (tier === 'shrine' ? 1.5 : tier === 'sanctum' ? 1 : 0.5) - d / 1500 - (absence === 2 ? 10 : absence === 1 ? 3 : 0);
    if (score > bestScore) { bestScore = score; best = lm; }
  }
  if (b.routine && (botSiegeAttack(s, b, now) || botWarAttack(s, b, now) || botRevengeAttack(s, b, now))) return true;
  if (!best) return false;
  return startMarch(s, b.id, { kind: 'capture', targetId: best.id, troops: send, heroId }, now) === null;
}


// ---------- gates & Palace Watch-Towers ----------
function strongholdAttackPower(s: GameState, owner: string, troops: Troops, heroId: HeroId | null | undefined, defenders: Troops): number {
  return captureAttackPower(s, owner, troops, heroId, defenders);
}

function arriveStrongholdReinforce(s: GameState, m: March, sh: StrongholdLike, now: number) {
  if (!holdsForLord(s, sh, m.owner)) { beginReturn(s, m, sh.x, sh.y, now); return; }
  if (sh.owner === null) { sh.owner = m.owner; attachHoldingToAlliance(s, sh, m.owner); if (s.multiplayer) invalidateHoldingIntel(s, sh.id); }
  addPooledReinforcement(s, sh, m.owner, m.troops);
  for (const u of UNIT_IDS) if (m.troops[u]) sh.garrison[u] = (sh.garrison[u] ?? 0) + m.troops[u]!;
  m.troops = {};
  beginReturn(s, m, sh.x, sh.y, now);
}

function arriveStrongholdInner(s: GameState, m: March, now: number) {
  const found = strongholdById(s, m.targetId);
  if (!found) { beginReturn(s, m, m.tx, m.ty, now); return; }
  const { sh, kind } = found;
  const home = townById(s, m.fromTownId);
  if (!home) { beginReturn(s, m, sh.x, sh.y, now); return; }
  if (kind === 'tower' && palaceLockReason(s, sh.id, now)) { beginReturn(s, m, sh.x, sh.y, now); return; }
  if (m.kind === 'scout') {
    sh.scouted = true;
    if (m.owner === 'player') report(s, 'info', 'Scout report: ' + sh.name, ['Garrison: ' + troopList(strongholdDefenders(s, sh, kind).troops) + '.', 'Held by: ' + holderLabelOf(s, sh.owner) + '.'], now);
    beginReturn(s, m, sh.x, sh.y, now);
    return;
  }
  if (m.kind === 'reinforce' || holdsForLord(s, sh, m.owner)) return arriveStrongholdReinforce(s, m, sh, now);
  const def = strongholdDefenders(s, sh, kind);
  const prevOwner = sh.owner;
  const hero = marchHero(s, m.owner, m.heroId);
  const hb = heroBonus(hero, s);
  const wallHit = strikeWall(s, sh.id, [{ owner: m.owner, troops: m.troops, heroSiege: hb.siege }, ...(m.rallyAllies ?? []).map((j) => ({ owner: j.owner, troops: j.troops }))], now);
  const shFortMult = sh.owner === null && wallHit ? (1 + 0.05 * wallHit.integrity) / 1.05 : 1;
  const ap = strongholdAttackPower(s, m.owner, m.troops, m.heroId, def.troops) * (0.92 + rand(s) * 0.16);
  const dp = strongholdDefensePower(s, sh, kind) * shFortMult * (0.92 + rand(s) * 0.16);
  const win = ap > dp;
  const ratio = ap / Math.max(1, dp);
  const atkFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
  const defFrac = win ? clamp(0.5 * ratio, 0.3, 1) : clamp(0.3 * ratio, 0.05, 0.5);
  const atkLoss = splitLosses(m.troops, atkFrac);
  const defLoss = splitLosses(def.troops, defFrac);
  const strongholdVsLord = prevOwner !== null && !def.watch;
  const share = strongholdVsLord ? WOUNDED_SHARE : clamp(NEUTRAL_CAPTURE_WOUNDED_SHARE + hb.woundReduce, 0.2, 0.9);
  const shDefWounded = strongholdVsLord ? hospitalizePooled(s, sh, prevOwner, capTroops(defLoss, sh.garrison)) : null;
  defenseResult(s, { win, ap, dp, atkLoss, defLoss, wall: wallHit ?? undefined });
  const al = applyLosses(s, home, m.troops, atkLoss, share);
  const noun = kind === 'gate' ? 'Gate' : kind === 'dock' ? 'Dock' : 'Watch-Tower';
  const lines: string[] = [
    `${townName(s, m.owner)} attacked ${holderLabelOf(s, prevOwner)} at ${sh.name}.`,
    `Attack power ${Math.round(ap)} vs defense ${Math.round(dp)}${def.watch ? ' (local watch)' : ''}.`,
    ...wallHitLines(wallHit),
  ];
  if (shDefWounded) lines.push('Defending wounded sent to the Hospital: ' + shDefWounded.wounded + '.');
  if (win) {
    if (prevOwner !== null && !def.watch) {
      const dt = townOf(s, prevOwner);
      if (dt) {
        const remaining: Troops = {};
        let escaped = 0;
        for (const u of UNIT_IDS) {
          const n = Math.max(0, (sh.garrison[u] ?? 0) - (defLoss[u] ?? 0));
          if (n > 0) remaining[u] = n;
          escaped += Math.max(0, Math.floor(((sh.garrison[u] ?? 0) - (defLoss[u] ?? 0)) * 0.5));
        }
        const back: Troops = retreatSurvivors(remaining, escaped);
        if (!returnPooledSurvivors(s, sh, prevOwner, back)) addTroops(dt.troops, back, 1);
      }
    }
    sh.owner = m.owner; attachHoldingToAlliance(s, sh, m.owner);
    delete sh.pooledContributors;
    noteHoldingCaptured(s, m.owner, sh.id, now);
    sh.capturedAt = now;
    sh.regenAt = null;
    sh.scouted = false; if (s.multiplayer) invalidateHoldingIntel(s, sh.id);
    sh.garrison = {};
    addTroops(sh.garrison, m.troops, 1);
    m.troops = {};
    lines.push(`Victory! ${townName(s, m.owner)} captured ${sh.name}.`);
    if (kind === 'gate') {
      const g = gateByIdSafe(s, sh.id);
      if (g) lines.push(`Members of ${holderLabelOf(s, m.owner) === 'You' ? 'your alliance' : 'the holding alliance'} can now march between ${zoneLabelSafe(g.a)} and ${zoneLabelSafe(g.b)}.`);
    } else if (kind === 'dock') lines.push('Cross-zone trades routed through this Dock now pay tariffs into the Alliance Treasury of the capturing alliance.'); else lines.push('Each Palace Watch-Tower held grants the alliance +6% Palace Attack & Defense during the Siege Day.');
    if (isPlayer(m.owner)) lines.push(`Your losses: ${troopList(atkLoss)} (${al.wounded} wounded).`);
    if (isPlayer(m.owner) || isPlayer(prevOwner ?? '')) report(s, 'battle', `Captured: ${sh.name}`, lines, now, isPlayer(m.owner));
    if (!isPlayer(m.owner)) progressBotHero(s, m.owner);
  } else {
    for (const u of UNIT_IDS) if (defLoss[u]) sh.garrison[u] = Math.max(0, (sh.garrison[u] ?? 0) - defLoss[u]!);
    if (sh.owner === null && sh.regenAt === null) sh.regenAt = now + 10 * MIN;
    lines.push(`${holderLabelOf(s, prevOwner)} held ${sh.name}.`);
    lines.push(`Defenders lost: ${troopList(defLoss)}.`);
    if (isPlayer(m.owner)) lines.push(`Your losses: ${troopList(atkLoss)} (${al.wounded} wounded).`);
    if (isPlayer(m.owner) || isPlayer(prevOwner ?? '')) report(s, 'battle', `${noun} battle at ${sh.name}`, lines, now, isPlayer(prevOwner ?? ''));
  }
  beginReturn(s, m, sh.x, sh.y, now);
}

function arriveTerritoryInner(s: GameState, m: March, now: number) {
  const st = structureById(s, m.targetId);
  if (!st || st.status === 'ruined') { beginReturn(s, m, m.tx, m.ty, now); return; }
  if (st.allianceKey === allianceKeyOf(s, m.owner)) {
    reinforceStructure(s, m.owner, st.id, m.troops, now);
    m.troops = {};
    if (m.owner === 'player') report(s, 'info', 'Reinforced: ' + (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost'), ['Your troops joined the garrison.'], now);
  } else if (m.kind === 'attack' || m.allianceRole === 'rally') {
    const allies = m.rallyAllies ?? [];
    const combined: Troops = { ...m.troops };
    for (const j of allies) addTroops(combined, j.troops);
    const before: Troops = { ...combined };
    const structureResult = resolveStructureAttack(s, m.owner, st.id, combined, now, { heroId: m.heroId, deferAttackerWounds: allies.length > 0, siegeAllies: allies });
    if (allies.length) {
      const allyBefore = allies.map((j) => ({ owner: j.owner, troops: { ...j.troops } }));
      // Split survivors by contribution and send allied contingents home.
      const leader: Troops = {};
      for (const u of UNIT_IDS) {
        const b = before[u] ?? 0;
        const left = combined[u] ?? 0;
        if (!b || !left) continue;
        for (const j of allies) if (j.troops[u]) j.troops[u] = Math.floor(left * j.troops[u]! / b);
        const allySum = allies.reduce((x, j) => x + (j.troops[u] ?? 0), 0);
        const mine = Math.min(left - allySum, Math.round(left * (m.troops[u] ?? 0) / b));
        if (mine > 0) leader[u] = mine;
      }
      if (structureResult) {
        // Each participant's hospital receives wounded from the losses attributed to that participant.
        const attributed: Troops = {};
        allies.forEach((j, i) => {
          const lost = troopsDiff(allyBefore[i].troops, j.troops);
          mergeTroops(attributed, lost);
          hospitalize(s, j.owner, lost, 'attacker');
        });
        hospitalize(s, m.owner, troopsDiff(structureResult.atkLoss, attributed), 'attacker');
      }
      for (const j of allies) if (troopCount(j.troops) > 0) sendRallyAllyHome(s, j.owner, { x: st.x, y: st.y } as Town, j.troops, now);
      m.rallyAllies = undefined;
      m.allianceRole = undefined;
      m.troops = leader;
    } else m.troops = combined;
  }
  beginReturn(s, m, st.x, st.y, now);
}

const gateByIdSafe = (s: GameState, id: string) => gatesOf(s).find((g) => g.id === id);
const zoneLabelSafe = (z: number) => zoneLabel(z);

export function recallStronghold(s: GameState, owner: string, id: string, now: number): string | null {
  const f = strongholdById(s, id);
  if (!f) return 'Not found.';
  const sh = f.sh;
  if (sh.owner !== owner) return 'Only the lord who stationed the garrison can recall it.';
  if (kCount(sh.garrison) === 0) return 'No troops are stationed here.';
  const home = townOf(s, owner);
  if (!home) return 'No town.';
  const troops = { ...sh.garrison };
  sh.garrison = {};
  s.marches.push({
    id: uid(s, 'x'), owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: sh.id, targetType: f.kind,
    sx: sh.x, sy: sh.y, tx: home.x, ty: home.y, path: computeMarchPathForState(s, owner, sh.x, sh.y, home.x, home.y, undefined, true), departAt: now, arriveAt: now + travelMs(s, owner, pathLength(computeMarchPathForState(s, owner, sh.x, sh.y, home.x, home.y, undefined, true)), troops, undefined),
    troops, heroId: null, cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null, label: 'Garrison returning',
  });
  return null;
}

/** Live capture outlook for a gate or Watch-Tower panel. */
export function estimateStrongholdCapture(s: GameState, id: string, troops: Troops, heroId: HeroId | null) {
  const f = strongholdById(s, id);
  if (!f) return null;
  const d = strongholdDefenders(s, f.sh, f.kind);
  const ap = strongholdAttackPower(s, 'player', troops, heroId, d.troops);
  const dp = strongholdDefensePower(s, f.sh, f.kind);
  return { playerPower: ap, defenderPower: dp, winChance: fieldWinProbability(ap, dp), watch: d.watch, troops: d.troops };
}

/**
 * Awake rival bots work toward capturing gates next to their zone and pushing into the Promised Land,
 * and contest Palace Watch-Towers / the Grand Palace while the Sunday Siege is open.
 * Called only from botAct, which only runs on an awake bot's login.
 */
function botConsiderKingdom(s: GameState, b: BotMind, now: number): boolean {
  if (!s.kingdom) return false;
  const t = townOf(s, b.id);
  if (!t) return false;
  if (rand(s) >= (b.routine ? 0.72 : 0.35)) return false;
  const busy = s.marches.filter((m) => m.owner === b.id && m.phase !== 'returning').length + s.sieges.filter((g) => g.attacker === b.id).length;
  if (busy >= marchSlots(s, b.id)) return false;
  const send: Troops = {};
  for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * 0.6); if (c > 0) send[u] = c; }
  bringSiegeEngines(t, send);
  if (troopCount(send) < 12) return false;
  const heroId = botMarchHeroId(s, b.id);
  const myZone = zoneAt(t.x, t.y);
  const reach = reachableZones(s, b.id, myZone);
  type Cand = { id: string; x: number; y: number; score: number; troops: Troops };
  const cands: Cand[] = [];
  for (const g of gatesOf(s)) {
    if (holdsForLord(s, g, b.id)) continue;
    if (!reach.has(g.a) && !reach.has(g.b)) continue;
    const opens = (!reach.has(g.a) ? 1 : 0) + (!reach.has(g.b) ? 1 : 0);
    if (opens === 0) continue;
    const towardCenter = g.b === 8 || g.a === 8 ? 0.8 : 0;
    cands.push({ id: g.id, x: g.x, y: g.y, score: 2 + opens + towardCenter + (g.owner === null ? 0.5 : 0), troops: strongholdDefenders(s, g, 'gate').troops });
  }
  for (const dk of s.trade?.docks ?? []) {
    if (holdsForLord(s, dk, b.id)) continue;
    if (!reach.has(dk.zoneId)) continue;
    cands.push({ id: dk.id, x: dk.x, y: dk.y, score: dk.owner === null ? 2.2 : 1.6, troops: strongholdDefenders(s, dk, 'dock').troops });
  }
  const phase = palaceStatus(s, now).phase;
  if (phase !== 'locked') {
    for (const tw of s.kingdom.towers) {
      if (holdsForLord(s, tw, b.id)) continue;
      if (!reach.has(zoneAt(tw.x, tw.y))) continue;
      cands.push({ id: tw.id, x: tw.x, y: tw.y, score: phase === 'vanguard' ? 5 : 2.5, troops: strongholdDefenders(s, tw, 'tower').troops });
    }
    const palace = landmarksOf(s).find((l) => l.id === GRAND_PALACE_ID);
    if (palace && (phase === 'siege' || phase === 'final') && !holdsForLord(s, palace, b.id) && reach.has(zoneAt(palace.x, palace.y))) {
      cands.push({ id: palace.id, x: palace.x, y: palace.y, score: 6, troops: landmarkDefenders(palace).troops });
    }
  }
  const allowed = cands.filter((c) => {
      const o = strongholdById(s, c.id)?.sh.owner ?? landmarksOf(s).find((l) => l.id === c.id)?.owner ?? null;
      return (AH()?.allowsBotTarget(s, b.id, o) ?? true) && !territoryAssaultBlock(s, b.id, c.id);
    });
    cands.length = 0;
    cands.push(...allowed);
  cands.sort((a, c) => c.score - a.score);
  if (b.routine && (botSiegeAttack(s, b, now) || botWarAttack(s, b, now) || botRevengeAttack(s, b, now))) return true;
  for (const c of cands) {
    const ap = captureAttackPower(s, b.id, send, heroId, c.troops);
    const dp = Math.max(1, UNIT_IDS.reduce((a, u) => a + (c.troops[u] ?? 0) * UNITS[u].defense, 0));
    if (ap < dp * 1.1) continue;
    if (s.marches.some((m) => m.owner === b.id && m.targetId === c.id && m.phase === 'outbound')) continue;
    return startMarch(s, b.id, { kind: 'capture', targetId: c.id, troops: send, heroId }, now) === null;
  }
  return false;
}

import { botConsiderRelocation } from './relocation';
import { botConsiderAlliance, botConsiderOrganicFortress } from './aiAlliances';
import { royalBuffsFor, syncRoyal, botConsiderRoyal } from './royal';
import {
  territoryAssaultBlock, territoryGatherMult, territoryMarchMult, territoryDefenseBonus, processTerritory, territoryNextEvent,
  structureById, resolveStructureAttack, reinforceStructure, botConsiderTerritory, structureCombatHook, fortressMoveHooks, structureOverlapsResource, membersOfKey, allianceDecreeBuffs, TERRITORY_DEFENSE_BONUS,
  allianceStructureGarrisonDefense, allianceFireResponseSpeed,
} from './territory';

// Install alliance hooks once the engine module is fully initialised.
import { installAllianceHooks, noteHoldingCaptured } from './alliances';
import { processOtherHumanAlliances, otherHumanAllianceNextEvent } from './multiplayerScout';
import { resolveScoutArrival, SCOUT_SPEED_MULT } from './scout';
import { migrateTrainedScouts, homeScouts, completeScoutTraining, scoutTrainingEnd, scoutUpkeep, SCOUT_MISSION_LIMIT, SCOUT_UNIT_SPEED } from './trainedScouts';
import { botManageScouts, sendBotScout, botCastleRaid, botMarchReturned, pickArmy, processBotWarFollowUps, recordBotCastleBattle } from './botTactics';
installAllianceHooks(beginReturn);
import { botTeleportLogin, installBotTeleport } from './botTeleport';
installBotTeleport();
import { botInactive, updateBotLife, holdInactiveBot, siegeAttending } from './botRoutine';
import { botWarAttack, installBotSocialPlans, socialSnapshot, botSocialVisit, botRevengeAttack, botSiegeAttack, botSiegeParticipate, botPreparingSiege } from './botSocialPlans';
import { diplomacyRevengeRally } from './diplomacy';
import { botCastleRallyFree, botIntel as socialIntel, sendBotScout as socialScout, markSocialCastleAttack } from './botTactics';
installBotSocialPlans({
  startMarch, validateMarch, heal: healWounded, train: trainTroops, unlocked: unitUnlocked,
  collect: botQuickCollect, cap: storageCap, armyFull: botCasualArmyFull,
  castleAllowed: (s, b, t, now) => botCastleRallyFree(s, b.id, t, now),
  castleIntel: (s, b, t) => {
    const i = socialIntel(s, b, t, routineNow(s));
    return i ? i.troops : null;
  },
  scout: (s, b, t, now) => socialScout(s, b, t, now, 'raid'),
  revengeRally: diplomacyRevengeRally,
  markCastle: markSocialCastleAttack,
});

// ---------- progression & economy overhaul migration ----------
const OLD_STORAGE_BASE = 6000;
const OLD_STORAGE_GROWTH = 1.22;
/** Old troop unlock rules (before every-5-levels gates), used to grandfather tiers existing towns could already train. */
const OLD_UNIT_RULES: Record<string, { b: number; legacy?: number; r?: [ResearchId, number] }> = {
  militia: { b: 1 }, spearman: { b: 3 }, halberdier: { b: 6, r: ['drills', 3] }, royalGuard: { b: 9, r: ['drills', 6] },
  archer: { b: 2 }, crossbowman: { b: 4, r: ['fletching', 1] }, longbowman: { b: 7, r: ['fletching', 3] }, marksman: { b: 9, r: ['fletching', 6] },
  scoutRider: { b: 2 }, cavalry: { b: 4 }, knight: { b: 7, r: ['horsemanship', 3] }, paladin: { b: 10, r: ['horsemanship', 6] },
  siegeCart: { b: 1 }, ram: { b: 1, legacy: 3 }, catapult: { b: 3, legacy: 6 }, trebuchet: { b: 7, r: ['siegeEngineering', 4] },
};
function oldUnitUnlocked(t: Town, u: UnitId): boolean {
  const rule = OLD_UNIT_RULES[u];
  if (!rule) return false;
  const d = UNITS[u];
  let bOk: boolean;
  if (d.trainedIn === 'barracks') bOk = (t.buildings.barracks ?? 0) >= rule.b;
  else bOk = (t.buildings.siegeWorkshop ?? 0) >= rule.b || (!!rule.legacy && (t.buildings.barracks ?? 0) >= rule.legacy);
  const rOk = !rule.r || (t.research?.[rule.r[0]] ?? 0) >= rule.r[1];
  return bOk && rOk;
}

/**
 * One-time migration to the rescaled economy. Stockpiles keep their share of the old storage cap applied to the new cap;
 * resources on the map (node amounts, march cargo) are divided by 8. Building / research levels, troops and running jobs are kept.
 * Troop tiers a town could already train stay trainable. Idempotent via `overhaulV1`.
 */
export function migrateOverhaul(s: GameState): boolean {
  if (s.overhaulV1) return false;
  for (const t of s.towns ?? []) {
    const castle = Math.max(1, t.buildings?.castle ?? 1);
    const oldCap = Math.round(OLD_STORAGE_BASE * Math.pow(OLD_STORAGE_GROWTH, castle - 1));
    const newCap = storageCap(t);
    if (t.resources) for (const k of RES_KEYS) {
      const v = t.resources[k] ?? 0;
      t.resources[k] = Math.max(0, Math.round((v / oldCap) * newCap * 100) / 100);
    }
    const gf = UNIT_IDS.filter((u) => oldUnitUnlocked(t, u) && !(unitUnlocked({ ...t, grandfatheredUnits: undefined }, u)));
    if (gf.length) t.grandfatheredUnits = gf;
    // Jobs already paid keep their original timer; remember what was paid (old costs) is not needed for refunds:
    // refunds fall back to the current cost when `paid` is absent.
  }
  for (const n of s.nodes ?? []) {
    n.amount = Math.round((n.amount ?? 0) / 8);
    n.maxAmount = Math.max(1, Math.round((n.maxAmount ?? 0) / 8));
    if (n.amount > n.maxAmount) n.amount = n.maxAmount;
  }
  for (const m of s.marches ?? []) if (m.cargo) for (const k of RES_KEYS) m.cargo[k] = Math.round(((m.cargo[k] ?? 0) / 8) * 100) / 100;
  for (const q of s.quests ?? []) if (q.reward && !q.claimed) for (const k of RES_KEYS) if (q.reward[k]) q.reward[k] = Math.max(1, Math.round(q.reward[k]! / 5));
  const chest = s.kingdom?.event?.chest;
  if (chest?.resources && chest.resources.food > 6000) for (const k of RES_KEYS) chest.resources[k] = Math.round(chest.resources[k] / 10);
  s.overhaulV1 = true;
  return true;
}

// ---------- full combat for alliance territory structures ----------
fortressMoveHooks.bot = botConsiderFortressMove;
fortressMoveHooks.removed = (s, m, now) => {
  if (!s.towns.some((t) => t.id === m.fromTownId)) return;
  const f = Math.max(0, Math.min(1, (now - m.departAt) / Math.max(1, m.arriveAt - m.departAt)));
  const p = m.path && m.path.length >= 2 ? pointAlongPath(m.path, f) : { x: m.sx + (m.tx - m.sx) * f, y: m.sy + (m.ty - m.sy) * f };
  beginReturn(s, m, p.x, p.y, now);
};
structureCombatHook.current = {
  startMarch: (s, owner, req, now) => startMarch(s, owner, req, now),
  validate: (s, owner, req) => validateMarch(s, owner, req),
  fight(s, attacker, st, atk, def, heroId) {
    const home = townOf(s, attacker);
    const hero = marchHero(s, attacker, heroId as HeroId | null);
    const hb = heroBonus(hero, s);
    const dk = st.allianceKey;
    const members = membersOfKey(s, dk);
    // Defending side buffs come from the structure's alliance leader (public progression only).
    const lead = members.map((id) => townOf(s, id)).find((t) => !!t);
    const leadOwner = lead?.owner ?? dk;
    const g = homeGarrisonBonus(s, leadOwner);
    const ab = allianceDecreeBuffs(s, attacker);
    const db = allianceDecreeBuffs(s, leadOwner);
    const atkBonus = hb.attack + landmarkBuffs(s, attacker).armyAttack + royalBuffsFor(s, attacker).armyAttack + ab.armyAttack;
    const wallHit = strikeWall(s, st.id, structureSiegeSources(s, attacker, atk, hb.siege), structureNow(s.lastTick));
    recordStructureWallHit(wallHit);
    const fort = (st.kind === 'fortress' ? 0.15 : 0.05) * (wallHit ? wallHit.integrity : 1);
    const terr = st.status === 'intact' ? TERRITORY_DEFENSE_BONUS : 0;
    const resDef = allianceStructureGarrisonDefense(s, dk);
    const defBonus = fort + terr + resDef + g.bonus + landmarkBuffs(s, leadOwner).armyDefense + landmarkBuffs(s, leadOwner).garrisonDefense + royalBuffsFor(s, leadOwner).armyDefense + db.armyDefense;
    const res = fight(s, atk, def, atkBonus, defBonus, siegeAttackBonus(home), home?.research, lead?.research, { atk: hb, def: g.hero ? heroBonus(g.hero as Hero, s) : undefined }, t5CombatBonus(home), t5CombatBonus(lead));
    return { win: res.win, atkLoss: res.atkLoss, defLoss: res.defLoss, atkPower: res.atkPower, defPower: res.defPower };
  },
  awake(s, botId, now) {
    const b = s.bots.find((x) => x.id === botId);
    return !b || !botIsAsleep(b, now);
  },
  personality(s, botId) {
    return s.bots.find((x) => x.id === botId)?.personality ?? null;
  },
};

/** Grant hero XP to the player's strongest unlocked hero (chapter rewards). */
export function grantChapterXp(s: GameState, xp: number): void {
  const hs = s.heroes.filter((h) => h.unlocked).sort((a, b) => b.level - a.level);
  if (hs[0]) grantXp(hs[0], xp, s);
}

function arriveAttack(s: GameState, m: March, now: number): void {
  return withDefenseReports(s, m.targetId, m.owner, m.troops, undefined, now, false, () => arriveAttackInner(s, m, now));
}

function arriveCapture(s: GameState, m: March, now: number): void {
  return withDefenseReports(s, m.targetId, m.owner, m.troops, undefined, now, false, () => arriveCaptureInner(s, m, now));
}

function arriveStronghold(s: GameState, m: March, now: number): void {
  if (m.kind === 'scout') return arriveStrongholdInner(s, m, now);
  const f = strongholdById(s, m.targetId);
  if (!f || m.kind === 'reinforce' || heldBySameAlliance(s, f.sh.owner, m.owner)) return arriveStrongholdInner(s, m, now);
  return withDefenseReports(s, m.targetId, m.owner, m.troops, undefined, now, false, () => arriveStrongholdInner(s, m, now));
}


import { withDefenseReports, defenseResult, defenseLoot, deliverPersonalReport, addPooledReinforcement, hospitalizePooled, returnPooledSurvivors, stable as stableReportOwner } from './defenseReports';
import { scoutWorld as reportScoutWorld, humanByOwner as reportHumanByOwner, heroesOf as reportHeroesOf } from './multiplayerScout';

import { reportHeroHook } from './allianceWarHooks';
reportHeroHook.current = (s, targetId, leader, explicitHero) => {
  const w = reportScoutWorld(s);
  const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && stableReportOwner(s, a) === stableReportOwner(s, b);
  const march = reportArrival && reportArrival.s === s ? reportArrival.m : undefined;
  const matching = march && march.owner === leader && (march.targetId === targetId || march.targetId === 'town_player' || targetId === 'town_player') ? march :
    s.marches.find((m) => m.owner === leader && m.targetId === targetId && m.phase === 'outbound');
  const heroId = (explicitHero ?? matching?.heroId ?? null) as HeroId | null;
  let attacking: HeroLike | undefined;
  const human = w ? reportHumanByOwner(w, leader) : undefined;
  if (heroId) {
    if (w && human) attacking = (reportHeroesOf(w, human) ?? []).find((h) => h.id === heroId && h.unlocked);
    else {
      const bh = leader === 'player' ? undefined : botHeroOf(s, leader);
      attacking = bh && bh.archetype === heroId ? bh : marchHero(s, leader, heroId);
    }
  }
  let defending: HeroLike | null | undefined;
  let defenderOwner: string | null = null;
  let scale = 1;
  const town = s.towns.find((t) => t.id === targetId);
  const st = structureById(s, targetId);
  const lm = landmarksOf(s).find((l) => l.id === targetId);
  if (town) {
    defenderOwner = town.owner;
  } else if (st) {
    const lead = membersOfKey(s, st.allianceKey).map((id) => townOf(s, id)).find((t) => !!t);
    defenderOwner = lead?.owner ?? st.allianceKey;
    scale = 0;
  } else if (lm) {
    defenderOwner = lm.owner;
    scale = 0.5;
  }
  if (defenderOwner) {
    const dh = w ? reportHumanByOwner(w, defenderOwner) : undefined;
    if (!w || !dh || w.bound === dh.userId) defending = homeGarrisonBonus(s, w && dh ? 'player' : defenderOwner).hero;
    else {
      const candidates = (reportHeroesOf(w, dh) ?? []).filter((h) => h.unlocked && HEROES[h.id]);
      let best = 0;
      for (const h of candidates) {
        if (s.marches.some((m) => m.owner === dh.ownerKey && m.heroId === h.id) || s.sieges.some((g) => g.attacker === dh.ownerKey && g.heroId === h.id)) continue;
        const b = heroStatBonuses(h);
        const score = (b.garrison ?? 0) + (b.armyDefense ?? 0) * 0.5;
        if (score > best) { best = score; defending = h; }
      }
    }
  }
  const attackerSnapshot = attacking ? structuredClone(attacking) : undefined;
  const defenderSnapshot = defending ? structuredClone(defending) : undefined;
  const aResearch = { ...(townOf(s, leader)?.research ?? s.towns.find((t) => same(t.owner, leader))?.research) };
  const dResearch = { ...(town?.research ?? (defenderOwner ? townOf(s, defenderOwner)?.research : undefined) ?? {}) };
  const aOwner = stableReportOwner(s, leader);
  const dOwner = defenderOwner ? stableReportOwner(s, defenderOwner) : '';
  return (atk, def) => {
    const out: { owner: string; impact: BattleHeroImpact }[] = [];
    const a = heroBattleImpact(s, attackerSnapshot, { side: 'attacker', mode: 'attack', troops: atk, enemy: def, research: aResearch as RL, mine: false });
    const d = heroBattleImpact(s, defenderSnapshot, { side: 'defender', mode: 'defense', troops: def, enemy: atk, research: dResearch as RL, scale, garrisonScale: 1, mine: false });
    if (a) out.push({ owner: aOwner, impact: a });
    if (d) out.push({ owner: dOwner, impact: d });
    return out;
  };
};


function arriveTerritory(s: GameState, m: March, now: number): void {
  if (!m.rallyAllies?.length || m.kind === 'reinforce') return arriveTerritoryInner(s, m, now);
  return withDefenseReports(s, m.targetId, m.owner, m.troops, m.rallyAllies, now, true, () => arriveTerritoryInner(s, m, now));
}

import { beginFieldBattle, cleanAllianceWars, botWarLogin } from './allianceWars';
const warCleanup = new WeakMap<GameState, number>();
const requestCleanup = new WeakMap<GameState, number>();

import { botInviteLogin, queueBotInvite } from './botInvites';
import { botJoinRequestLogin, cleanJoinRequests } from './allianceRequests';
import { INVITE_HOOKS, WAR_HOOKS as truceWarHooks } from './botPlanHooks';
INVITE_HOOKS.queue = queueBotInvite;
function botDiplomacyLogin(s: GameState, b: BotMind, now: number): void {
  botInviteLogin(s, b, now);
  botJoinRequestLogin(s, b, now);
  botWarLogin(s, b, now);
}
