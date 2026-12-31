import { castleWallDurability } from './wallDurability';
import { normalizeExpeditionCooldowns } from './expeditions';
import { scoutAttackMult, scoutDefenseResearchMult, SCOUT_STEALTH_DEEP_LEVEL } from './trainedScouts';
// Gameplay for the 8 extra city buildings (Warehouse, Watchtower, Marketplace, Smithy,
// Tavern, Embassy, Siege Workshop, Hero Monument) and the upgrade-effect previews for all 18 buildings.
// Pure TypeScript, no React.
import { BUILDINGS, BUILDING_IDS, NEW_CITY_BUILDINGS, type BuildingId } from '../config/buildings';
import { marketTaxRate, marketMaxPerTrade, dailyTradeLimit, maxOpenListings } from '../config/marketplace';
import { UNITS, UNIT_IDS, LEGACY_BARRACKS_SIEGE_LEVEL, type UnitId } from '../config/units';
import { HEROES, GEAR_MATERIAL_COST, GEAR_GOLD_COST, RESEARCH, RESEARCH_IDS, heroXpForLevel, type HeroId } from '../config/heroes';
import { MARCH } from '../config/world';
import { researchProductionMult, researchMarchSlotBonus, researchHospitalCapMult, researchEnergyBonus } from '../config/research';
import type { GameState, Town, Res, Troops, CityFeatures, Hero } from './types';
import { landmarkBuffs, landmarksOf } from './landmarks';
import { curveBonus, productionAtLevel, cityStorageAt, warehouseStorageAt, milestoneCount, hospitalBedsAt, heroHallEnergy, heroHallXpMult } from '../config/progression';
import { heroXpBonus, heroHallXpBonusAt, legacyMonumentXpBonusAt, trainingSlotsAt, trainingXpPerHourAt, normalizeTraining } from './heroTraining';
import { expeditionSlotsAt, expeditionDurationMultAt, EXPEDITION_TIER_UNLOCKS } from './expeditions';

import { STANDARD_SPEED } from '../config/world';

const MIN = 60_000;
const RES_KEYS: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];
const RES_NAME: Record<keyof Res, string> = { food: 'Food', wood: 'Wood', stone: 'Stone', gold: 'Gold' };

function playerTown(s: GameState): Town { return s.towns.find((t) => t.owner === 'player')!; }
function townOf(s: GameState, owner: string): Town | undefined { return s.towns.find((t) => t.owner === owner); }
const lvlOf = (t: Town | undefined, b: BuildingId) => Math.max(0, t?.buildings?.[b] ?? 0);
const fmtN = (n: number) => Math.floor(n + 1e-6).toLocaleString('en-US');
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function freshCityFeatures(): CityFeatures {
  return {
    bountyReadyAt: [0, 0, 0],
    embassyAid: {},
    trialsCleared: 0,
    trialDailyAt: [0, 0, 0, 0, 0],
  };
}

/** Saves made before the 8 extra buildings get them at level 0 (every town), plus fresh feature state. */
export function migrateCityBuildings(s: GameState): boolean {
  let changed = false;
  for (const t of s.towns ?? []) {
    if (!t.buildings) continue;
    for (const b of NEW_CITY_BUILDINGS) {
      if (typeof t.buildings[b] !== 'number' || !isFinite(t.buildings[b])) { t.buildings[b] = 0; changed = true; }
    }
  }
  if (!s.city || typeof s.city !== 'object') { s.city = freshCityFeatures(); changed = true; }
  const c = s.city;
  if (!Array.isArray(c.bountyReadyAt) || c.bountyReadyAt.length !== 3) { c.bountyReadyAt = [0, 0, 0]; changed = true; }
  if (!c.embassyAid || typeof c.embassyAid !== 'object') { c.embassyAid = {}; changed = true; }
  if (typeof c.trialsCleared !== 'number') { c.trialsCleared = 0; changed = true; }
  if (!Array.isArray(c.trialDailyAt)) { c.trialDailyAt = TRIALS.map(() => 0); changed = true; }
  else if (c.trialDailyAt.length !== TRIALS.length) {
    // Keep saved daily timers and pad new trial stages.
    c.trialDailyAt = TRIALS.map((_, i) => (typeof c.trialDailyAt[i] === 'number' && Number.isFinite(c.trialDailyAt[i]) ? c.trialDailyAt[i] : 0));
    changed = true;
  }
  if (typeof c.heroXpBonusFloor !== 'number' || !Number.isFinite(c.heroXpBonusFloor)) {
    // Passive hero XP bonus moved from the Monument to the Hero Hall: remember the old combined bonus.
    const pt = (s.towns ?? []).find((t) => t.owner === 'player');
    c.heroXpBonusFloor = pt ? legacyMonumentXpBonusAt(pt.buildings.heroMonument ?? 0) + (heroHallXpMult(pt.buildings.herohall ?? 0) - 1) : 0;
    changed = true;
  }
  normalizeTraining(s);
  normalizeExpeditionCooldowns(s);
  return changed;
}

function city(s: GameState): CityFeatures {
  if (!s.city) s.city = freshCityFeatures();
  return s.city;
}

// ======================= Warehouse =======================
export const WAREHOUSE_PROTECT_PER_LEVEL = 80;
/** Warehouse: +80 protected per level, plus +200 at Lv 5, 10, 15, 20 and 25. */
export function warehouseProtectionAt(level: number): number { return WAREHOUSE_PROTECT_PER_LEVEL * Math.max(0, level) + 200 * milestoneCount(level); }
export function warehouseProtection(t: Town): number { return warehouseProtectionAt(lvlOf(t, 'warehouse')); }

// ======================= Watchtower =======================
/** Watchtower garrison defense: +2% per level, Endgame +4% at 21, +4% at 23, +6% at 25 (instead of the normal +2%). */
export function watchtowerDefenseAt(level: number): number {
  const l = Math.max(0, level);
  return 0.02 * l + (l >= 21 ? 0.02 : 0) + (l >= 23 ? 0.02 : 0) + (l >= 25 ? 0.04 : 0);
}
export function watchtowerDefenseBonus(t: Town): number { return watchtowerDefenseAt(lvlOf(t, 'watchtower')); }
/** Watchtower level at which each intel milestone unlocks (max level 25). Levels in between are garrison defense upgrades. */
export const WATCH_INTEL_LEVELS = { alerts: 1, attacker: 5, size: 10, heroType: 15, unitTypes: 20, castleLevel: 22, allianceTag: 24, exact: 25 } as const;

export type WatchIntelKey = keyof typeof WATCH_INTEL_LEVELS;
const WATCH_INTEL_NAMES: Record<WatchIntelKey, string> = {
  alerts: 'Incoming alerts',
  attacker: 'Attacker name',
  size: 'Rough army size',
  heroType: 'Hero & march type',
  unitTypes: 'Unit types',
  exact: 'Exact unit counts',
  castleLevel: "Attacker's Castle level",
  allianceTag: "Attacker's alliance tag",
};
const WATCH_INTEL_ORDER: WatchIntelKey[] = ['alerts', 'attacker', 'size', 'heroType', 'unitTypes', 'castleLevel', 'allianceTag', 'exact'];

/** Highest intel milestone reached at this Watchtower level (null if not built). */
export function watchtowerIntelTier(level: number): WatchIntelKey | null {
  let best: WatchIntelKey | null = null;
  for (const k of WATCH_INTEL_ORDER) if (level >= WATCH_INTEL_LEVELS[k]) best = k;
  return best;
}
export function watchtowerHasIntel(level: number, key: WatchIntelKey): boolean {
  return level >= WATCH_INTEL_LEVELS[key];
}
/** Intel milestones newly unlocked by raising the Watchtower from `from` to `to`. */
export function watchtowerNewIntel(from: number, to: number): string[] {
  return WATCH_INTEL_ORDER.filter((k) => from < WATCH_INTEL_LEVELS[k] && to >= WATCH_INTEL_LEVELS[k]).map((k) => WATCH_INTEL_NAMES[k]);
}
/** Next intel milestone above this level, if any. */
export function watchtowerNextIntel(level: number): { level: number; name: string } | null {
  const k = WATCH_INTEL_ORDER.find((x) => WATCH_INTEL_LEVELS[x] > level);
  return k ? { level: WATCH_INTEL_LEVELS[k], name: WATCH_INTEL_NAMES[k] } : null;
}
export function watchtowerIntelLabel(level: number): string {
  const t = watchtowerIntelTier(level);
  return t ? WATCH_INTEL_NAMES[t] : 'None';
}

export function roughArmySize(n: number): string {
  if (n < 100) return 'Small force';
  if (n < 500) return 'Medium force';
  if (n < 2000) return 'Large force';
  return 'Massive force';
}
/** Rounded total used by the unit-types intel tier (never exact unless the army is tiny). */
export function approximateTroopTotal(n: number): number {
  if (n < 50) return Math.round(n / 10) * 10;
  if (n < 500) return Math.round(n / 50) * 50;
  if (n < 2000) return Math.round(n / 100) * 100;
  return Math.round(n / 500) * 500;
}

export interface ThreatIntelView {
  tier: WatchIntelKey | null;
  /** March type label, only from the Hero & march type tier. */
  kind: string | null;
  attackerName: string | null;
  sizeLabel: string | null;
  heroKnown: boolean;
  unitTypes: UnitId[] | null;
  approxTotal: number | null;
  exactTroops: Troops | null;
  exactTotal: number | null;
  /** Attacker's Castle level (Watchtower Lv 22+). */
  attackerCastle: number | null;
  /** Attacker's alliance tag (Watchtower Lv 24+), '' if the attacker has no alliance. */
  attackerTag: string | null;
  /** Name of the next intel milestone and the level that unlocks it. */
  next: { level: number; name: string } | null;
}

/** What the player's Watchtower reveals about one incoming threat. Hidden details are returned as null so the UI cannot leak them. */
export function watchtowerThreatIntel(level: number, t: IncomingThreat): ThreatIntelView {
  const has = (k: WatchIntelKey) => watchtowerHasIntel(level, k);
  const kindLabel = t.kind === 'siege' ? 'Attack' : t.kind[0].toUpperCase() + t.kind.slice(1);
  return {
    tier: watchtowerIntelTier(level),
    kind: has('heroType') ? kindLabel : null,
    attackerName: has('attacker') ? t.attackerName : null,
    sizeLabel: has('size') ? roughArmySize(t.troopCount) : null,
    heroKnown: has('heroType'),
    unitTypes: has('unitTypes') ? UNIT_IDS.filter((u) => (t.troops[u] ?? 0) > 0) : null,
    approxTotal: has('unitTypes') && !has('exact') ? approximateTroopTotal(t.troopCount) : null,
    exactTroops: has('exact') ? { ...t.troops } : null,
    exactTotal: has('exact') ? t.troopCount : null,
    attackerCastle: has('castleLevel') ? (t.attackerCastle ?? null) : null,
    attackerTag: has('allianceTag') ? (t.attackerTag ?? '') : null,
    next: watchtowerNextIntel(level),
  };
}

export interface IncomingThreat {
  id: string;
  kind: 'attack' | 'siege' | 'scout' | 'besieging';
  arriveAt: number;
  attackerName: string;
  troops: Troops;
  troopCount: number;
  heroName: string | null;
  /** Set when the march targets a landmark the player holds instead of the castle. */
  landmarkId?: string;
  attackerCastle?: number;
  attackerTag?: string;
}

/** Public facts about an attacker used by Watchtower Lv 22 / 24 intel. */
function attackerFacts(s: GameState, owner: string): { attackerCastle: number; attackerTag: string } {
  const castle = townOf(s, owner)?.buildings.castle ?? 0;
  let tag = '';
  const a = s.alliance;
  if (owner === 'player' || a?.members?.includes(owner)) tag = a?.founded ? a.tag : '';
  else tag = s.kingdom?.aiAlliances?.find((x) => x.members.includes(owner))?.tag ?? '';
  return { attackerCastle: castle, attackerTag: tag };
}

/** Enemy marches heading for the player's castle, plus sieges already underway. */
export function incomingThreats(s: GameState): IncomingThreat[] {
  const p = playerTown(s);
  const out: IncomingThreat[] = [];
  const nameOf = (owner: string) => townOf(s, owner)?.name ?? 'Unknown lord';
  const count = (t: Troops) => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0);
  for (const m of s.marches) {
    if (m.owner === 'player' || m.phase !== 'outbound' || m.targetType !== 'town' || m.targetId !== p.id) continue;
    if (m.kind !== 'attack' && m.kind !== 'siege' && m.kind !== 'scout') continue;
    out.push({ id: m.id, kind: m.kind, arriveAt: m.arriveAt, attackerName: nameOf(m.owner), troops: m.troops, troopCount: count(m.troops), heroName: m.heroId ? HEROES[m.heroId].name : null, ...attackerFacts(s, m.owner) });
  }
  // Rival marches on landmarks the player holds.
  const held = new Set(landmarksOf(s).filter((l) => l.owner === 'player').map((l) => l.id));
  for (const m of s.marches) {
    if (m.owner === 'player' || m.phase !== 'outbound' || m.targetType !== 'landmark' || !held.has(m.targetId)) continue;
    out.push({ id: m.id, kind: 'attack', arriveAt: m.arriveAt, attackerName: nameOf(m.owner), troops: m.troops, troopCount: count(m.troops), heroName: m.heroId ? HEROES[m.heroId].name : null, landmarkId: m.targetId, ...attackerFacts(s, m.owner) });
  }
  return out.sort((a, b) => a.arriveAt - b.arriveAt);
}

// ======================= Marketplace =======================
export const MARKET_TRADE_AMOUNT = 60;
/** System conversion loses half of the offered resources at every Marketplace level. */
export const SYSTEM_TRADE_RATE = 0.5;
export function marketRate(level: number): number {
  return level <= 0 ? 0 : SYSTEM_TRADE_RATE;
}
/** Base amount for the instant system exchange; player Marketplace listing limits scale separately. */
export function marketTradeAmount(_level: number): number { return MARKET_TRADE_AMOUNT; }
export function marketReceive(level: number, amount = marketTradeAmount(level)): number {
  return Math.floor(amount * marketRate(level) + 1e-9);
}

/** Trade an amount of one resource for another at the Marketplace rate. */
export function tradeResources(s: GameState, give: keyof Res, get: keyof Res, amount?: number, _now: number = Date.now(), useFreeTrade = false): string | null {
  const p = playerTown(s);
  const lvl = lvlOf(p, 'marketplace');
  if (lvl <= 0) return 'Build the Marketplace first.';
  if (give === get) return 'Choose two different resources.';
  if (!RES_KEYS.includes(give) || !RES_KEYS.includes(get)) return 'Unknown resource.';
  amount = Math.floor(amount ?? marketTradeAmount(lvl));
  if (amount <= 0) return 'Choose an amount.';
  if (p.resources[give] < amount) return 'Not enough ' + RES_NAME[give].toLowerCase() + '.';
  if (useFreeTrade) return 'The improved daily system trade is no longer available.';
  const receive = marketReceive(lvl, amount);
  if (receive <= 0) return 'Trade too small.';
  p.resources[give] -= amount;
  p.resources[get] += receive;
  return null;
}

// ======================= Smithy =======================
/** 5% per level up to Lv 8 (40%), then +1% per level up to 57% at Lv 25. */
export function smithyDiscount(t: Town): number { return smithyDiscountAt(lvlOf(t, 'smithy')); }
export function smithyDiscountAt(level: number): number {
  const l = Math.max(0, level);
  const base = l <= 8 ? 0.05 * l : Math.min(0.57, 0.4 + 0.01 * (l - 8));
  // Endgame perks: +3% at 21, +3% at 23, +5% at 25.
  return base + (l >= 21 ? 0.03 : 0) + (l >= 23 ? 0.03 : 0) + (l >= 25 ? 0.05 : 0);
}
/** Smithy level needed to forge / upgrade gear to a tier: tiers 2-5 need Smithy 5, 10, 15, 20. */
export function smithyTierReq(toTier: number): number { return toTier <= 1 ? 0 : Math.min(20, 5 * (toTier - 1)); }
export function gearTierLockReason(s: GameState, toTier: number): string | null {
  const req = smithyTierReq(toTier);
  const have = lvlOf(playerTown(s), 'smithy');
  return have < req ? `Requires Smithy Lv ${req}` : null;
}
export function gearCosts(s: GameState, toTier: number): { materials: number; gold: number } {
  const smithy = lvlOf(playerTown(s), 'smithy');
  const d = Math.min(0.75, smithyDiscount(playerTown(s)) + landmarkBuffs(s, 'player').forgeDiscount);
  // Lv 22: gear upgrade cost -3% extra (upgrades to tier 2+). Lv 24: gear materials cost -5%.
  const up = toTier >= 2 && smithy >= 22 ? 0.03 : 0;
  const matExtra = smithy >= 24 ? 0.05 : 0;
  const baseM = GEAR_MATERIAL_COST[toTier] ?? 0;
  const baseG = GEAR_GOLD_COST[toTier] ?? 0;
  return {
    materials: baseM > 0 ? Math.max(1, Math.ceil(baseM * (1 - d) * (1 - up) * (1 - matExtra) - 1e-9)) : 0,
    gold: baseG > 0 ? Math.max(1, Math.ceil(baseG * (1 - d) * (1 - up) - 1e-9)) : 0,
  };
}

// ======================= Tavern =======================
export interface BountyDef { id: number; name: string; desc: string; cooldownMin: number; xp: number; medals: number; materials: number; speedups: number; reward: Partial<Res> }
export const BOUNTIES: BountyDef[] = [
  { id: 0, name: 'Quick Patrol', desc: 'Send a hero to patrol the roads around the castle.', cooldownMin: 15, xp: 30, medals: 0, materials: 1, speedups: 0, reward: { food: 40, wood: 40 } },
  { id: 1, name: 'Monster Bounty', desc: 'Track down beasts troubling the nearby villages.', cooldownMin: 30, xp: 60, medals: 1, materials: 2, speedups: 5, reward: { stone: 50, gold: 15 } },
  { id: 2, name: 'Supply Escort', desc: 'Escort a merchant caravan safely to the castle.', cooldownMin: 60, xp: 120, medals: 1, materials: 3, speedups: 10, reward: { food: 100, wood: 100, stone: 75, gold: 40 } },
];
export function tavernRewardBonus(level: number): number { return tavernRewardBonusAt(level); }

export function bountyRewards(level: number, id: number) {
  const b = BOUNTIES[id];
  const m = 1 + tavernRewardBonus(level);
  const reward: Partial<Res> = {};
  for (const k of RES_KEYS) if (b.reward[k]) reward[k] = Math.round(b.reward[k]! * m);
  return { xp: Math.round(b.xp * m), medals: b.medals > 0 ? Math.max(b.medals, Math.round(b.medals * m)) : 0, materials: Math.round(b.materials * m), speedups: Math.round(b.speedups * m), reward };
}

function addHeroXp(h: Hero, xp: number): string[] {
  const lines: string[] = [];
  h.xp += xp;
  while (h.xp >= heroXpForLevel(h.level) && h.level < 60) { h.xp -= heroXpForLevel(h.level); h.level++; lines.push(`${HEROES[h.id].name} reached level ${h.level}!`); }
  return lines;
}

/** Complete a Tavern bounty: rewards go to the chosen unlocked hero (XP) and the realm. */
export function claimBounty(s: GameState, id: number, heroId: HeroId | null, now: number): string | null {
  const p = playerTown(s);
  const lvl = lvlOf(p, 'tavern');
  if (lvl <= 0) return 'Build the Tavern first.';
  const b = BOUNTIES[id];
  if (!b) return 'Unknown bounty.';
  const c = city(s);
  if ((c.bountyReadyAt[id] ?? 0) > now) return 'This bounty is not ready yet.';
  const hero = heroId ? s.heroes.find((h) => h.id === heroId && h.unlocked) : s.heroes.find((h) => h.unlocked);
  if (!hero) return 'No hero available for this bounty.';
  const r = bountyRewards(lvl, id);
  const ups = addHeroXp(hero, Math.round(r.xp * (1 + heroXpBonus(s))));
  s.medals += r.medals;
  s.materials += r.materials;
  s.speedups += r.speedups;
  for (const k of RES_KEYS) p.resources[k] += r.reward[k] ?? 0;
  c.bountyReadyAt[id] = now + b.cooldownMin * MIN;
  const parts = [`+${r.xp} XP for ${HEROES[hero.id].name}`];
  if (r.medals) parts.push(`+${r.medals} medals`);
  if (r.materials) parts.push(`+${r.materials} materials`);
  if (r.speedups) parts.push(`+${r.speedups}m speedups`);
  for (const k of RES_KEYS) if (r.reward[k]) parts.push(`+${fmtN(r.reward[k]!)} ${k}`);
  s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: `Bounty complete: ${b.name}`, lines: [parts.join(', ') + '.', ...ups] });
  if (s.reports.length > 80) s.reports.length = 80;
  return null;
}

// ======================= Embassy =======================
export function embassyAidMinutes(level: number): number { return 2 * Math.max(0, level); }
/** Embassy reinforcement cap: 50 pop per level, +100 at Lv 10 and 20, Endgame +150 at 21, +200 at 23, +300 at 25. */
export function embassyGarrisonCap(level: number): number {
  const l = Math.max(0, level);
  return 50 * l + (l >= 10 ? 100 : 0) + (l >= 20 ? 100 : 0) + (l >= 21 ? 150 : 0) + (l >= 23 ? 200 : 0) + (l >= 25 ? 300 : 0);
}

/** Population of allied relief troops stationed in the player's besieged castle. */
export function stationedReliefPop(s: GameState): number {
  const p = playerTown(s);
  const g = p.siegeId ? s.sieges.find((x) => x.id === p.siegeId) : undefined;
  if (!g) return 0;
  return g.relief.reduce((a, r) => a + UNIT_IDS.reduce((b, u) => b + (r.troops[u] ?? 0) * UNITS[u].pop, 0), 0);
}

export type AidTarget = 'build' | 'research' | 'train';
function aidKey(t: Town, target: AidTarget): string | null {
  if (target === 'build') { const j = t.buildQueue[0]; return j ? `b:${j.building}:${j.toLevel}:${j.startedAt}` : null; }
  if (target === 'train') { const j = t.trainQueue[0]; return j ? `t:${j.unit}:${j.count}:${j.startedAt}` : null; }
  const j = t.researchQueue[0]; return j ? `r:${j.research}:${j.toLevel}:${j.startedAt}` : null;
}
export function embassyAidUsed(s: GameState, target: AidTarget): boolean {
  const key = aidKey(playerTown(s), target);
  return !!key && city(s).embassyAid[target] === key;
}

/** Kingdom Aid: shave 2 minutes per Embassy level off the active construction or research, once per queue item. */
export function embassyAid(s: GameState, target: AidTarget, now: number): string | null {
  const p = playerTown(s);
  const lvl = lvlOf(p, 'embassy');
  if (lvl <= 0) return 'Build the Embassy first.';
  if (target === 'train' && lvl < 22) return 'Kingdom Aid works on training from Embassy Lv 22.';
  const job = target === 'build' ? p.buildQueue[0] : target === 'train' ? p.trainQueue[0] : p.researchQueue[0];
  if (!job) return target === 'build' ? 'No construction in progress.' : target === 'train' ? 'No training in progress.' : 'No research in progress.';
  const c = city(s);
  const key = aidKey(p, target)!;
  if (c.embassyAid[target] === key) return 'Kingdom Aid was already sent for this ' + (target === 'build' ? 'construction.' : target === 'train' ? 'training batch.' : 'research.');
  const cut = (embassyAidMinutes(lvl) + (lvl >= 25 ? 10 : 0)) * MIN;
  job.endsAt = Math.max(now, job.endsAt - cut);
  c.embassyAid[target] = key;
  return null;
}

/**
 * How many AI allies can join, by Embassy level: Lv 1 → 1, Lv 2-6 → 2, Lv 7-12 → 3, Lv 13+ → 4.
 * (Previously the 3rd and 4th slots came at Lv 4 and Lv 6.) Allies already in the alliance are never removed.
 */
/** An alliance holds at most 5 people: you plus up to 4 allied lords. */
import { allianceMemberMax } from '../config/alliance';
export { allianceMemberMax };
export const ALLIANCE_MAX_MEMBERS = allianceMemberMax();
export const ALLIANCE_MAX_ALLIES = ALLIANCE_MAX_MEMBERS - 1;

/** Allied lord slots by Embassy level: 1 at Lv 1, +1 at Lv 5, 10 and 15, capped at 4 (5 members including you). */
export function embassyAllySlots(level: number, s?: unknown): number {
  if (level <= 0) return 0;
  return Math.max(0, allianceMemberMax(s, 'player') - 1);
}

// ======================= Siege Workshop =======================
export function isSiegeUnit(u: UnitId): boolean { return UNITS[u].siege > 0; }
export function siegeAttackBonus(t: Town | undefined): number { return 0.04 * lvlOf(t, 'siegeWorkshop'); }
export function siegeTrainSpeedBonus(level: number): number { return 0.05 * Math.max(0, level); }
/** Siege Workshop level that unlocks a siege unit (0 for non-siege units). */
export function siegeWorkshopReq(u: UnitId): number { return UNITS[u].trainedIn === 'siegeWorkshop' ? UNITS[u].barracksLevel : 0; }
/** Building-level part of the unlock: Barracks level for barracks troops; Siege Workshop level (or legacy Barracks level) for siege. */
export function unitBuildingMet(t: Town, u: UnitId): boolean {
  const d = UNITS[u];
  if (d.trainedIn === 'barracks') return lvlOf(t, 'barracks') >= d.barracksLevel;
  if (lvlOf(t, 'siegeWorkshop') >= d.barracksLevel) return true;
  const legacy = LEGACY_BARRACKS_SIEGE_LEVEL[u] ?? 0;
  return legacy > 0 && lvlOf(t, 'barracks') >= legacy;
}
export function unitResearchMet(t: Town, u: UnitId): boolean {
  const d = UNITS[u];
  const p = d.prereqResearch;
  // Only completed research counts; research in progress never unlocks a troop tier.
  if (!p) return d.tier < 3;
  const completed = t.research?.[p.id] ?? 0;
  return Number.isFinite(completed) && completed >= p.level;
}
/** A unit can be trained if its training building meets its level and its Academy prerequisite (if any) is researched. */
export function unitUnlocked(t: Town, u: UnitId): boolean {
  // Legacy saves may keep an older building-level unlock, but never skip required research.
  const building = unitBuildingMet(t, u) || !!t.grandfatheredUnits?.includes(u);
  return building && unitResearchMet(t, u);
}
function buildingReqText(u: UnitId): string {
  const d = UNITS[u];
  if (d.trainedIn === 'barracks') return `Barracks Lv ${d.barracksLevel}`;
  const legacy = LEGACY_BARRACKS_SIEGE_LEVEL[u] ?? 0;
  return legacy > 0 ? `Siege Workshop Lv ${d.barracksLevel} or Barracks Lv ${legacy}` : `Siege Workshop Lv ${d.barracksLevel}`;
}
export function unitResearchText(u: UnitId): string | null {
  const p = UNITS[u].prereqResearch;
  return p ? `${RESEARCH[p.id].name} Lv ${p.level}` : null;
}
/**
 * Why a unit is locked for this town ('' when unlocked), e.g. "Requires Barracks Lv 6 · Infantry Tactics Lv 3".
 * Called without a town it lists every requirement.
 */
export function unitLockText(u: UnitId, t?: Town): string {
  const parts: string[] = [];
  if (!t || (!unitBuildingMet(t, u) && !t.grandfatheredUnits?.includes(u))) parts.push(buildingReqText(u));
  const rt = unitResearchText(u);
  if (rt && (!t || !unitResearchMet(t, u))) parts.push(rt);
  else if (!rt && UNITS[u].tier >= 3) parts.push('Academy research');
  return parts.length ? 'Requires ' + parts.join(' · ') : '';
}
/** Troops whose building requirement is met at `level` of `hall` (research prerequisites ignored). */
export function unitsUnlockedByHall(hall: 'barracks' | 'siegeWorkshop', level: number): UnitId[] {
  return UNIT_IDS.filter((u) => {
    const d = UNITS[u];
    if (hall === 'siegeWorkshop') return d.trainedIn === 'siegeWorkshop' && level >= d.barracksLevel;
    if (d.trainedIn === 'barracks') return level >= d.barracksLevel;
    const legacy = LEGACY_BARRACKS_SIEGE_LEVEL[u] ?? 0;
    return legacy > 0 && level >= legacy;
  });
}

// ======================= Barracks & Academy late-level bonuses =======================
/** Barracks: +1% training speed for Barracks troops per level (keeps levels past the last troop unlock useful). */
export function barracksTrainSpeedBonus(level: number): number { return 0.01 * Math.max(0, level); }
/** Academy: +2% research speed per level (keeps levels past the research caps useful). */
export function academyResearchSpeedBonus(level: number): number { return 0.02 * Math.max(0, level); }

// ======================= Hero Monument =======================
/** The Monument XP aura moved to the Hero Hall. Kept for older callers; use heroXpBonus. */
export function monumentXpBonus(t: Town | undefined): number { return legacyMonumentXpBonusAt(lvlOf(t, 'heroMonument')); }
export function monumentPowerBonus(t: Town | undefined): number { return monumentPowerBonusAt(lvlOf(t, 'heroMonument')); }

export interface TrialDef { stage: number; name: string; enemy: string; power: number; medals: number; materials: number; xp: number }
export const TRIALS: TrialDef[] = [
  { stage: 1, name: 'Goblin Ambush', enemy: 'Goblin raiders', power: 45, medals: 1, materials: 3, xp: 40 },
  { stage: 2, name: 'Harpy Nest', enemy: 'Storm Harpies', power: 110, medals: 1, materials: 5, xp: 70 },
  { stage: 3, name: 'Orc Warband', enemy: 'Orc Warlord and guards', power: 190, medals: 2, materials: 8, xp: 110 },
  { stage: 4, name: 'Golem Guardian', enemy: 'Stone Golem', power: 290, medals: 2, materials: 12, xp: 160 },
  { stage: 5, name: 'Ancient Wyvern Trial', enemy: 'Ancient Wyvern', power: 420, medals: 3, materials: 18, xp: 240 },
  { stage: 6, name: 'Dragonbone Crypt', enemy: 'Bone dragon', power: 570, medals: 3, materials: 24, xp: 320 },
  { stage: 7, name: 'Storm Giant Hall', enemy: 'Storm giant king', power: 750, medals: 4, materials: 31, xp: 410 },
  { stage: 8, name: 'Phoenix Spire', enemy: 'Elder phoenix', power: 960, medals: 4, materials: 39, xp: 510 },
  { stage: 9, name: 'Void Knight Keep', enemy: 'Void knight commander', power: 1200, medals: 5, materials: 48, xp: 620 },
  { stage: 10, name: 'Celestial Champion', enemy: 'Celestial champion', power: 1480, medals: 6, materials: 58, xp: 740 },
];

/** Monument level required for each trial stage. Stages 1-5 need only a built Monument. */
export function trialMonumentReq(stage: number): number {
  return stage <= 5 ? 1 : Math.min(25, 5 * (stage - 5));
}

/** Highest trial stage available at a Monument level. */
export function trialStagesAt(level: number): number {
  let n = 0;
  for (const t of TRIALS) if (level >= trialMonumentReq(t.stage)) n = t.stage;
  return n;
}
export const TRIAL_DAILY_MS = 24 * 60 * MIN;

/** Combined might of the player's unlocked heroes (levels, gear and the Monument power aura). */
export function heroTrialPower(s: GameState): number {
  const aura = 1 + monumentPowerBonus(playerTown(s));
  let p = 0;
  for (const h of s.heroes) {
    if (!h.unlocked) continue;
    const gear = h.gear.weapon + h.gear.armor + h.gear.boots;
    p += (40 + 12 * h.level + 10 * gear) * (1 + 0.5 * (HEROES[h.id].attackBonus + HEROES[h.id].defenseBonus));
  }
  return Math.round(p * aura);
}

export interface TrialResult { win: boolean; lines: string[] }

/** Fight a Hero Stage Trial with all unlocked heroes. Stage n needs stage n-1 cleared first. */
export function runHeroTrial(s: GameState, stage: number, now: number): { error: string | null; result?: TrialResult } {
  const p = playerTown(s);
  if (lvlOf(p, 'heroMonument') <= 0) return { error: 'Build the Hero Monument first.' };
  const def = TRIALS.find((t) => t.stage === stage);
  if (!def) return { error: 'Unknown trial.' };
  const c = city(s);
  if (stage > c.trialsCleared + 1) return { error: `Clear Stage ${stage - 1} first.` };
  if (lvlOf(p, 'heroMonument') < trialMonumentReq(stage)) return { error: `Stage ${stage} needs Hero Monument Lv ${trialMonumentReq(stage)}.` };
  const repeat = stage <= c.trialsCleared;
  if (repeat && (c.trialDailyAt[stage - 1] ?? 0) + TRIAL_DAILY_MS > now) return { error: "This trial's daily reward is not ready yet." };
  const power = heroTrialPower(s);
  const win = power >= def.power;
  const lines = [`Hero power ${fmtN(power)} vs ${def.enemy} ${fmtN(def.power)}.`];
  const heroes = s.heroes.filter((h) => h.unlocked);
  if (win) {
    const share = repeat ? 0.5 : 1;
    const medals = Math.max(1, Math.round(def.medals * share));
    const mats = Math.max(1, Math.round(def.materials * share));
    const xp = Math.round(def.xp * share * (1 + heroXpBonus(s)));
    s.medals += medals; s.materials += mats;
    for (const h of heroes) lines.push(...addHeroXp(h, xp));
    if (!repeat) c.trialsCleared = stage;
    c.trialDailyAt[stage - 1] = now;
    lines.push(`${repeat ? 'Daily reward' : 'First clear'}: +${medals} hero medals, +${mats} gear materials, +${xp} XP to each hero.`);
  } else {
    lines.push('Your heroes were driven back. Level them up, craft gear or upgrade the Hero Monument and try again.');
  }
  s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: `${win ? 'Trial cleared' : 'Trial failed'}: ${def.name}`, lines, win });
  if (s.reports.length > 80) s.reports.length = 80;
  return { error: null, result: { win, lines } };
}

// ======================= Upgrade effect previews =======================
export interface UpgradeEffect { label: string; from: string; to: string; delta?: string }

function num(label: string, a: number, b: number, unit = ''): UpgradeEffect {
  const d = Math.floor(b + 1e-6) - Math.floor(a + 1e-6);
  return { label, from: fmtN(a) + unit, to: fmtN(b) + unit, delta: d !== 0 ? (d > 0 ? '+' : '−') + fmtN(Math.abs(d)) + unit : undefined };
}
function percent(label: string, a: number, b: number): UpgradeEffect {
  const d = Math.round((b - a) * 100);
  return { label, from: '+' + pct(a), to: '+' + pct(b), delta: d !== 0 ? (d > 0 ? '+' : '−') + Math.abs(d) + '%' : undefined };
}
function text(label: string, from: string, to: string): UpgradeEffect { return { label, from, to }; }

function prodAt(s: GameState, t: Town, res: keyof Res, lvl: number): number {
  if (lvl <= 0) return 0;
  let rate = productionAtLevel(lvl) / STANDARD_SPEED;
  rate *= researchProductionMult(t.research, res);
  if (t.buildings.castle >= 25) rate *= 1.10;
  return rate * s.speed;
}
function marchSlotsAt(t: Town, castle: number): number {
  let n = MARCH.baseSlots;
  for (const l of [5, 10, 15, 20, 22, 24]) if (castle >= l) n++;
  n += researchMarchSlotBonus(t.research);
  return n;
}
function hospitalCapAt(level: number, t?: Town): number { return level <= 0 ? 0 : Math.round(hospitalBedsAt(level) * researchHospitalCapMult(t?.research)); }

/** Buildings whose construction requires a given Castle level. */
function unlockedAtCastle(level: number): string[] {
  const req: Partial<Record<BuildingId, number>> = { barracks: 1, warehouse: 1, walls: 2, watchtower: 2, hospital: 3, academy: 3, goldmine: 3, herohall: 4, tavern: 4, embassy: 5, marketplace: 5, smithy: 6, siegeWorkshop: 8, heroMonument: 10 };
  return BUILDING_IDS.filter((b) => req[b] === level).map((b) => BUILDINGS[b].name);
}

/**
 * Exact before/after effects of raising a building from `fromLevel` to `toLevel`,
 * using the same live formulas as the rest of the game.
 */
export function getBuildingUpgradeEffects(s: GameState, town: Town, buildingId: BuildingId, fromLevel: number, toLevel: number): UpgradeEffect[] {
  const a = Math.max(0, fromLevel), b = Math.max(a, toLevel);
  const out: UpgradeEffect[] = [];
  const def = BUILDINGS[buildingId];
  if (def.produces) {
    const res = def.produces;
    out.push(num(`${RES_NAME[res]} production`, prodAt(s, town, res, a), prodAt(s, town, res, b), '/h'));
  }
  switch (buildingId) {
    case 'castle': {
      out.push(num('Max building level', a + 1, b + 1));
      out.push(num('Storage per resource', cityStorageAt(a, town.buildings.warehouse), cityStorageAt(b, town.buildings.warehouse)));
      out.push(num('March slots', marchSlotsAt(town, a), marchSlotsAt(town, b)));
      const unlocks: string[] = [];
      for (let l = a + 1; l <= b; l++) unlocks.push(...unlockedAtCastle(l));
      if (unlocks.length) out.push(text('Unlocks construction of', '—', unlocks.join(', ')));
      break;
    }
    case 'barracks': {
      out.push(percent('Training speed', barracksTrainSpeedBonus(a), barracksTrainSpeedBonus(b)));
      const label = (u: UnitId) => { const rt = unitResearchText(u); return UNITS[u].name + (rt && !unitResearchMet(town, u) ? ` (needs ${rt})` : ''); };
      const unitsAt = (l: number) => unitsUnlockedByHall('barracks', l);
      const before = unitsAt(a), after = unitsAt(b);
      if (before.join(',') !== after.join(',')) out.push(text('Trainable troops', before.length ? before.map((u) => UNITS[u].name).join(', ') : 'None', after.map((u) => UNITS[u].name).join(', ') || 'None'));
      const fresh = after.filter((u) => !before.includes(u));
      if (fresh.length) out.push(text('New troops unlocked', '—', fresh.map(label).join(', ')));
      break;
    }
    case 'walls':
      out.push(percent('City defense bonus', wallsDefenseAt(a), wallsDefenseAt(b)));
      out.push(num('Wall durability', castleWallDurability(a), castleWallDurability(b)));
      break;
    case 'hospital':
      out.push(num('Wounded capacity', hospitalCapAt(a, town), hospitalCapAt(b, town)));
      out.push(percent('Healing speed', hospitalHealSpeedBonusAt(a), hospitalHealSpeedBonusAt(b)));
      break;
    case 'academy': {
      out.push(percent('Research speed', academyResearchSpeedBonus(a), academyResearchSpeedBonus(b)));
      out.push(num('Max research level', Math.min(25, a), Math.min(25, b)));
      const before = RESEARCH_IDS.filter((r) => a >= RESEARCH[r].academyLevel).map((r) => RESEARCH[r].name);
      const after = RESEARCH_IDS.filter((r) => b >= RESEARCH[r].academyLevel).map((r) => RESEARCH[r].name);
      const fresh = after.filter((r) => !before.includes(r));
      if (fresh.length) out.push(text('New research unlocked', '—', fresh.join(', ')));
      break;
    }
    case 'herohall': {
      const eb = researchEnergyBonus(town.research);
      out.push(num('Max hero energy', 100 + heroHallEnergy(a) + eb, 100 + heroHallEnergy(b) + eb));
      out.push(num('Training slots', trainingSlotsAt(a), trainingSlotsAt(b)));
      out.push(num('Training XP per hour', trainingXpPerHourAt(a), trainingXpPerHourAt(b)));
      out.push(percent('Hero XP bonus', heroHallXpBonusAt(a), heroHallXpBonusAt(b)));
      break;
    }
    case 'warehouse':
      out.push(num('Warehouse storage bonus', warehouseStorageAt(a), warehouseStorageAt(b)));
      out.push(num('Storage per resource', cityStorageAt(town.buildings.castle, a), cityStorageAt(town.buildings.castle, b)));
      out.push(num('Protected per resource', warehouseProtectionAt(a), warehouseProtectionAt(b)));
      break;
    case 'watchtower': {
      out.push(percent('Garrison defense', watchtowerDefenseAt(a), watchtowerDefenseAt(b)));
      out.push(text('Intel level', watchtowerIntelLabel(a), watchtowerIntelLabel(b)));
      const fresh = watchtowerNewIntel(a, b);
      if (fresh.length) out.push(text('Unlocks intel', '—', fresh.join(', ')));
      else if (b > a) {
        const nx = watchtowerNextIntel(b);
        out.push(text('Next intel unlock', '—', nx ? `${nx.name} at Lv ${nx.level}` : 'All intel unlocked'));
      }
      break;
    }
    case 'marketplace': {
      const p1 = (n: number) => Math.round(marketTaxRate(n) * 1000) / 10 + '%';
      out.push({ label: 'Market tax (burned)', from: a > 0 ? p1(a) : '—', to: b > 0 ? p1(b) : '—' });
      out.push(num('Max per trade', marketMaxPerTrade(a), marketMaxPerTrade(b)));
      out.push(num('Daily trade volume', dailyTradeLimit(a), dailyTradeLimit(b)));
      out.push(num('Open listings', maxOpenListings(a), maxOpenListings(b)));
      break;
    }
    case 'smithy':
      out.push(percent('Gear forge discount', smithyDiscountAt(a), smithyDiscountAt(b)));
      break;
    case 'tavern':
      out.push(percent('Expedition reward bonus', tavernRewardBonus(a), tavernRewardBonus(b)));
      out.push(num('Expedition slots', expeditionSlotsAt(a), expeditionSlotsAt(b)));
      out.push(text('Expedition duration', Math.round(expeditionDurationMultAt(Math.max(1, a)) * 100) + '%', Math.round(expeditionDurationMultAt(Math.max(1, b)) * 100) + '%'));
      {
        const tiers = EXPEDITION_TIER_UNLOCKS.filter((t) => t.tavernLevel > a && t.tavernLevel <= b).map((t) => t.name + ' expeditions');
        if (tiers.length) out.push(text('Unlocks', '—', tiers.join(', ')));
      }
      break;
    case 'embassy':
      out.push(num('Aid timer reduction', embassyAidMinutes(a), embassyAidMinutes(b), 'm'));
      out.push(num('Reinforcement capacity', embassyGarrisonCap(a), embassyGarrisonCap(b), ' pop'));
      out.push(num('Allied lord slots', embassyAllySlots(a), embassyAllySlots(b)));
      break;
    case 'siegeWorkshop': {
      out.push(percent('Siege attack', 0.04 * a, 0.04 * b));
      out.push(percent('Wall damage', 0.04 * a, 0.04 * b));
      out.push(percent('Siege train speed', siegeTrainSpeedBonus(a), siegeTrainSpeedBonus(b)));
      const before = unitsUnlockedByHall('siegeWorkshop', a), after = unitsUnlockedByHall('siegeWorkshop', b);
      const fresh = after.filter((u) => !before.includes(u));
      if (fresh.length) out.push(text('New siege engine unlocked', '—', fresh.map((u) => { const rt = unitResearchText(u); return UNITS[u].name + (rt && !unitResearchMet(town, u) ? ` (needs ${rt})` : ''); }).join(', ')));
      break;
    }
    case 'heroMonument':
      out.push(percent('Hero power aura', monumentPowerBonusAt(a), monumentPowerBonusAt(b)));
      out.push(num('Trial stages available', trialStagesAt(a), trialStagesAt(b)));
      if (a < 1 && b >= 1) out.push(text('Unlocks', '—', 'Hero Trials'));
      break;
    default:
      break;
  }
  for (const pk of endgamePerksBetween(buildingId, a, b)) out.push(text('Endgame perk', '—', pk));
  return out;
}

/** Plain-English summary line, e.g. "Wood production: 1,200/h → 1,440/h (+240/h)". */
export function formatUpgradeEffect(e: UpgradeEffect): string {
  return `${e.label}: ${e.from} → ${e.to}${e.delta ? ` (${e.delta})` : ''}`;
}

// ---------- Academy research upgrade previews ----------
import {
  researchGatherSpeedMult, researchCarryMult, researchBuildSpeedMult, researchTrainSpeedMult,
  researchHealSpeedMult, researchHospitalCapMult as hospMult, researchHuntDamageMult, researchHuntXpMult, researchHuntRewardMult,
  researchMarchSpeedMult, researchCavalrySpeedMult, researchScoutSpeedMult,
  researchCityDefenseBonus as cityDefRes, researchMarchSlotBonus as slotBonus, researchUnitAttackMult, researchUnitDefenseMult,
  type ResearchId,
} from '../config/research';

function withResearch(town: Town, id: ResearchId, level: number): Town {
  return { ...town, research: { ...town.research, [id]: level } };
}
function pctOf(mult: number): string { return '+' + Math.round((mult - 1) * 100) + '%'; }
function multLine(label: string, a: number, b: number): UpgradeEffect {
  const d = Math.round((b - a) * 100);
  return { label, from: pctOf(a), to: pctOf(b), delta: d !== 0 ? (d > 0 ? '+' : '−') + Math.abs(d) + '%' : undefined };
}
function fmtDur(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return sec + 's';
  const m = Math.floor(sec / 60), r = sec % 60;
  if (m < 60) return r ? `${m}m ${r}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

/**
 * Exact before/after effects of raising a research tech from `fromLevel` to `toLevel`,
 * using the same live formulas as the simulation (production /h, times, capacities, power).
 */
export function getResearchUpgradeEffects(s: GameState, town: Town, researchId: ResearchId, fromLevel: number, toLevel: number): UpgradeEffect[] {
  const a = Math.max(0, fromLevel), b = Math.max(a, toLevel);
  const ta = withResearch(town, researchId, a), tb = withResearch(town, researchId, b);
  const ra = ta.research, rb = tb.research;
  const out: UpgradeEffect[] = [];
  const prod = (res: keyof Res, t: Town) => {
    const b = BUILDING_IDS.find((id) => BUILDINGS[id].produces === res);
    if (!b || t.buildings[b] <= 0) return 0;
    let rate = productionAtLevel(t.buildings[b]) / STANDARD_SPEED * researchProductionMult(t.research, res);
    if (t.buildings.castle >= 25) rate *= 1.10;
      return rate * s.speed;
  };
  const prodLine = (res: keyof Res) => {
    const pa = prod(res, ta), pb = prod(res, tb);
    const d = Math.round(pb) - Math.round(pa);
    out.push({ label: `${RES_NAME[res]} production`, from: `${pctOf(researchProductionMult(ra, res))} (${fmtN(pa)}/h)`, to: `${pctOf(researchProductionMult(rb, res))} (${fmtN(pb)}/h)`, delta: d !== 0 ? (d > 0 ? '+' : '−') + fmtN(Math.abs(d)) + '/h' : undefined });
  };
  const timeLine = (label: string, base: number, ma: number, mb: number) => {
    out.push({ label, from: fmtDur(base / ma), to: fmtDur(base / mb), delta: mb > ma ? '−' + Math.round((1 - ma / mb) * 100) + '%' : undefined });
  };
  const slots = (t: Town) => { let n = MARCH.baseSlots; for (const l of [5, 10, 15, 20, 22, 24]) if (t.buildings.castle >= l) n++; return n + slotBonus(t.research); };
  const hosp = (t: Town) => t.buildings.hospital <= 0 ? 0 : Math.round(hospitalBedsAt(t.buildings.hospital) * hospMult(t.research));
  const sample = (units: UnitId[]): Troops => { const tr: Troops = {}; for (const u of units) tr[u] = 100; return tr; };
  const atkPower = (tr: Troops, t: Town) => UNIT_IDS.reduce((x, u) => x + (tr[u] ?? 0) * UNITS[u].attack * researchUnitAttackMult(t.research, u), 0);
  const defPower = (tr: Troops, t: Town) => UNIT_IDS.reduce((x, u) => x + (tr[u] ?? 0) * UNITS[u].defense * researchUnitDefenseMult(t.research, u), 0);
  const carryOf = (t: Town) => Math.round(UNIT_IDS.reduce((x, u) => x + 100 * UNITS[u].carry, 0) * researchCarryMult(t.research));
  const nextBuild = town.buildQueue[0];
  const buildBase = nextBuild ? Math.max(1000, nextBuild.endsAt - nextBuild.startedAt) * researchBuildSpeedMult(town.research) : ((BUILDINGS.farm.baseMinutes * Math.pow(BUILDINGS.farm.timeGrowth, Math.max(0, Math.max(2, town.buildings.farm + 1) - 2))) / s.speed) * MIN;
  const trainBase = ((UNITS.militia.minutes * 100) / s.speed) * MIN;
  const healBase = ((UNITS.militia.minutes * 100 * 0.5) / s.speed) * MIN / (1 + 0.15 * Math.max(0, town.buildings.hospital - 1));

  switch (researchId) {
    case 'farming': prodLine('food'); break;
    case 'forestry': prodLine('wood'); break;
    case 'masonry': prodLine('stone'); prodLine('gold'); break;
    case 'logistics':
      out.push(multLine('Gathering speed', researchGatherSpeedMult(ra), researchGatherSpeedMult(rb)));
      out.push(num('Carry capacity (sample army)', carryOf(ta), carryOf(tb)));
      if (slots(tb) !== slots(ta) || b >= 3) out.push(num('March slots', slots(ta), slots(tb)));
      break;
    case 'architecture':
      out.push(multLine('Construction speed', researchBuildSpeedMult(ra), researchBuildSpeedMult(rb)));
      timeLine(nextBuild ? `Current ${BUILDINGS[nextBuild.building].name} build` : 'Farm upgrade time', buildBase, researchBuildSpeedMult(ra), researchBuildSpeedMult(rb));
      break;
    case 'drills':
      out.push(multLine('Infantry attack', researchUnitAttackMult(ra, 'militia'), researchUnitAttackMult(rb, 'militia')));
      out.push(multLine('Infantry defense', researchUnitDefenseMult(ra, 'militia'), researchUnitDefenseMult(rb, 'militia')));
      out.push(num('Infantry power (100 Militia + 100 Spearman)', Math.round(atkPower(sample(['militia', 'spearman']), ta)), Math.round(atkPower(sample(['militia', 'spearman']), tb))));
      out.push(multLine('Other troops attack', researchUnitAttackMult(ra, 'archer'), researchUnitAttackMult(rb, 'archer')));
      break;
    case 'fletching':
      out.push(multLine('Archer attack', researchUnitAttackMult(ra, 'archer'), researchUnitAttackMult(rb, 'archer')));
      out.push(num('Archer power (100 Archers)', Math.round(atkPower(sample(['archer']), ta)), Math.round(atkPower(sample(['archer']), tb))));
      break;
    case 'horsemanship':
      out.push(multLine('Cavalry attack', researchUnitAttackMult(ra, 'cavalry'), researchUnitAttackMult(rb, 'cavalry')));
      out.push(num('Cavalry power (100 Cavalry)', Math.round(atkPower(sample(['cavalry']), ta)), Math.round(atkPower(sample(['cavalry']), tb))));
      out.push(multLine('Cavalry march speed', researchCavalrySpeedMult(ra), researchCavalrySpeedMult(rb)));
      break;
    case 'conscription':
      out.push(multLine('Training speed', researchTrainSpeedMult(ra), researchTrainSpeedMult(rb)));
      timeLine('Train 100 Militia', trainBase, researchTrainSpeedMult(ra), researchTrainSpeedMult(rb));
      break;
    case 'siegeEngineering':
      out.push(multLine('Siege engine attack (every attack)', researchUnitAttackMult(ra, 'ram'), researchUnitAttackMult(rb, 'ram')));
      out.push(multLine('Wall damage', researchUnitAttackMult(ra, 'ram'), researchUnitAttackMult(rb, 'ram')));
      break;
    case 'tracking':
      out.push(multLine('Hunt damage', researchHuntDamageMult(ra), researchHuntDamageMult(rb)));
      out.push(multLine('Hero XP from hunts', researchHuntXpMult(ra), researchHuntXpMult(rb)));
      break;
    case 'trophyLooting': {
      out.push(multLine('Hunt rewards', researchHuntRewardMult(ra), researchHuntRewardMult(rb)));
      out.push(multLine('Hero XP from hunts', researchHuntRewardMult(ra), researchHuntRewardMult(rb)));
      const ea = 100 + heroHallEnergy(town.buildings.herohall) + curveBonus('energy', a);
      const eb = 100 + heroHallEnergy(town.buildings.herohall) + curveBonus('energy', b);
      out.push(num('Max Hero Energy', ea, eb));
      break;
    }
    case 'marching':
      out.push(multLine('March speed', researchMarchSpeedMult(ra), researchMarchSpeedMult(rb)));
      break;
    case 'fieldCommand':
      out.push(multLine('March speed', researchMarchSpeedMult(ra), researchMarchSpeedMult(rb)));
      out.push(num('March slots', slots(ta), slots(tb)));
      break;
    case 'fortifiedRamparts':
      out.push(multLine('City wall defense', 1 + cityDefRes(ra), 1 + cityDefRes(rb)));
      break;
    case 'armor':
      out.push(multLine('Troop defense', researchUnitDefenseMult(ra, 'archer'), researchUnitDefenseMult(rb, 'archer')));
      out.push(num('Army defense (100 of each troop)', Math.round(defPower(sample(UNIT_IDS), ta)), Math.round(defPower(sample(UNIT_IDS), tb))));
      out.push(multLine('City defense', 1 + cityDefRes(ra), 1 + cityDefRes(rb)));
      break;
    case 'medicine':
      out.push(num('Hospital capacity', hosp(ta), hosp(tb)));
      out.push(multLine('Healing speed', researchHealSpeedMult(ra), researchHealSpeedMult(rb)));
      if (town.buildings.hospital > 0) timeLine('Heal 100 Militia', healBase, researchHealSpeedMult(ra), researchHealSpeedMult(rb));
      break;
    case 'signalScouts':
      out.push(multLine('Scout march speed', researchScoutSpeedMult(ra), researchScoutSpeedMult(rb)));
      out.push(multLine('City defense', 1 + cityDefRes(ra), 1 + cityDefRes(rb)));
      break;
    case 'scoutAttack':
      out.push(multLine('Attacking scout strength', scoutAttackMult(a), scoutAttackMult(b)));
      break;
    case 'scoutDefense':
      out.push(multLine('Defending scout strength', scoutDefenseResearchMult(a), scoutDefenseResearchMult(b)));
      break;
    case 'scoutStealth': {
      const txt = (l: number) => 'Lv ' + l + ': ' + (l >= SCOUT_STEALTH_DEEP_LEVEL ? 'target sees only vague movement' : l >= 1 ? 'successful scouts stay unnamed' : 'normal warnings');
      out.push({ label: 'Scout stealth', from: txt(a), to: txt(b) });
      break;
    }
    default:
      break;
  }
  return out;
}

// ======================= Milestone steps & Endgame perks =======================
/** Walls city defense: +4% per level, +2% bonus step at Lv 5/10/15/20/25, Endgame +6% at 21 and 23, +10% at 25 (instead of +4%). */
export function wallsDefenseAt(level: number): number {
  const l = Math.max(0, level);
  return 0.04 * l + 0.02 * milestoneCount(l) + (l >= 21 ? 0.02 : 0) + (l >= 23 ? 0.02 : 0) + (l >= 25 ? 0.06 : 0);
}
/** Siege duration multiplier from Walls Endgame perks (Lv 22 and 24: sieges against you last 10% longer each). */
export function wallsSiegeDurationMult(level: number): number { return (level >= 22 ? 1.1 : 1) * (level >= 24 ? 1.1 : 1); }
/** Walls Lv 25: attackers lose 5% more troops. */
export function wallsAttackerLossMult(level: number): number { return level >= 25 ? 1.05 : 1; }
/** Tavern expedition reward bonus: +4% per Tavern level (level 0 gives none). */
export const TAVERN_EXPEDITION_BONUS_PER_LEVEL = 0.04;
export function tavernRewardBonusAt(level: number): number { return TAVERN_EXPEDITION_BONUS_PER_LEVEL * Math.max(0, level); }
/** Hero Monument XP aura: +4% per level plus +2% bonus step at Lv 5/10/15/20/25. */
export function monumentXpBonusAt(level: number): number { return 0.04 * Math.max(0, level) + 0.02 * milestoneCount(level); }
/** Hero Monument power aura: +2% per level plus +1% bonus step at Lv 5/10/15/20/25. */
export function monumentPowerBonusAt(level: number): number { return 0.02 * Math.max(0, level) + 0.01 * milestoneCount(level); }

/** Named Lv 21-25 Endgame perks gained when raising a building from -> to. */
export const ENDGAME_PERKS: Partial<Record<BuildingId, Record<number, string>>> = {
  castle: { 21: 'Storage +3,000; all city construction +3%', 22: '+1 march slot', 23: 'Storage +4,000; all city construction +3%', 24: '+1 march slot', 25: 'Storage +5,500; all production +10%; grand citadel look' },
  barracks: { 21: 'Training speed +3%', 22: 'T5 troop cost −5%', 23: 'Training speed +4%', 24: 'T5 training time −10%', 25: 'Training speed +5%; T5 troops +5% attack and defense' },
  walls: { 21: 'City defense +6% (instead of +4%)', 22: 'Reinforced curtain walls', 23: 'City defense +6% (instead of +4%)', 24: 'Reinforced gatehouse', 25: 'City defense +10% (instead of +4%); attackers lose 5% more troops' },
  watchtower: { 21: 'Garrison defense +4% (instead of +2%)', 22: "Shows the attacker's Castle level", 23: 'Garrison defense +4% (instead of +2%)', 24: "Shows the attacker's alliance tag", 25: 'Exact unit counts; garrison defense +6% (instead of +2%)' },
  embassy: { 21: 'Reinforcement cap +150 pop', 22: 'Kingdom Aid also works on training', 23: 'Reinforcement cap +200 pop', 24: 'Alliances hold 5 lords, leader included', 25: 'Reinforcement cap +300 pop; Kingdom Aid −10 min extra' },
  academy: { 21: 'Research speed +4%', 22: 'Research cost −3%', 23: 'Research speed +5%', 24: 'Research cost −3%', 25: 'Research speed +6%; research cost −4%' },
  smithy: { 21: 'Gear discount +3%', 22: 'Gear upgrade cost −3% extra', 23: 'Gear discount +3%', 24: 'Gear materials cost −5%', 25: 'Gear discount +5%; hero gear bonus +5%' },
  hospital: { 21: '+150 beds', 22: 'Healing speed +10%', 23: '+200 beds', 24: 'Healing cost −10%', 25: '+300 beds; healing speed +15%' },
  herohall: { 21: '+10 max energy', 22: 'Hero XP gain +5%', 23: '+10 max energy', 24: 'Energy regen 10% faster', 25: '+15 max energy; hero XP gain +5%' },
};
export function endgamePerksBetween(b: BuildingId, from: number, to: number): string[] {
  const m = ENDGAME_PERKS[b];
  if (!m) return [];
  const out: string[] = [];
  for (let l = Math.max(21, from + 1); l <= to; l++) if (m[l]) out.push('Lv ' + l + ': ' + m[l]);
  return out;
}

/** Hospital healing-speed multiplier from the Hospital level, including Lv 22 and Lv 25 endgame perks. */
export function hospitalHealSpeedMult(level: number): number { return (1 + (level >= 22 ? 0.10 : 0)) * (1 + (level >= 25 ? 0.15 : 0)); }
/** Total healing-speed bonus of a Hospital level, as a fraction. */
export function hospitalHealSpeedBonusAt(level: number): number {
  if (level <= 0) return 0;
  return (1 + 0.15 * (level - 1)) * hospitalHealSpeedMult(level) - 1;
}
