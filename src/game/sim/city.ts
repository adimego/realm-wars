// Gameplay for the 8 extra city buildings (Warehouse, Watchtower, Marketplace, Smithy,
// Tavern, Embassy, Siege Workshop, Hero Monument) and the upgrade-effect previews for all 18 buildings.
// Pure TypeScript, no React.
import { BUILDINGS, BUILDING_IDS, NEW_CITY_BUILDINGS, PRODUCTION_BASE_PER_HOUR, PRODUCTION_GROWTH, STORAGE_BASE, STORAGE_GROWTH, HOSPITAL_BASE_CAP, HOSPITAL_CAP_PER_LEVEL, type BuildingId } from '../config/buildings';
import { UNITS, UNIT_IDS, LEGACY_BARRACKS_SIEGE_LEVEL, type UnitId } from '../config/units';
import { HEROES, GEAR_MATERIAL_COST, GEAR_GOLD_COST, RESEARCH, RESEARCH_IDS, heroXpForLevel, type HeroId } from '../config/heroes';
import { MARCH, SIEGE } from '../config/world';
import { researchProductionMult, researchMarchSlotBonus, researchHospitalCapMult, researchEnergyBonus } from '../config/research';
import type { GameState, Town, Res, Troops, CityFeatures, Hero } from './types';
import { landmarkBuffs, landmarksOf } from './landmarks';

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
  if (!Array.isArray(c.trialDailyAt) || c.trialDailyAt.length !== TRIALS.length) { c.trialDailyAt = TRIALS.map(() => 0); changed = true; }
  return changed;
}

function city(s: GameState): CityFeatures {
  if (!s.city) s.city = freshCityFeatures();
  return s.city;
}

// ======================= Warehouse =======================
export const WAREHOUSE_PROTECT_PER_LEVEL = 600;
export function warehouseProtection(t: Town): number { return WAREHOUSE_PROTECT_PER_LEVEL * lvlOf(t, 'warehouse'); }

// ======================= Watchtower =======================
export function watchtowerDefenseBonus(t: Town): number { return 0.02 * lvlOf(t, 'watchtower'); }
/** Watchtower level at which each intel milestone unlocks (max level 25). Levels in between are garrison defense upgrades. */
export const WATCH_INTEL_LEVELS = { alerts: 1, attacker: 4, size: 7, heroType: 10, unitTypes: 15, exact: 20 } as const;

export type WatchIntelKey = keyof typeof WATCH_INTEL_LEVELS;
const WATCH_INTEL_NAMES: Record<WatchIntelKey, string> = {
  alerts: 'Incoming alerts',
  attacker: 'Attacker name',
  size: 'Rough army size',
  heroType: 'Hero & march type',
  unitTypes: 'Unit types',
  exact: 'Exact unit counts',
};
const WATCH_INTEL_ORDER: WatchIntelKey[] = ['alerts', 'attacker', 'size', 'heroType', 'unitTypes', 'exact'];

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
  /** Name of the next intel milestone and the level that unlocks it. */
  next: { level: number; name: string } | null;
}

/** What the player's Watchtower reveals about one incoming threat. Hidden details are returned as null so the UI cannot leak them. */
export function watchtowerThreatIntel(level: number, t: IncomingThreat): ThreatIntelView {
  const has = (k: WatchIntelKey) => watchtowerHasIntel(level, k);
  const kindLabel = t.kind === 'besieging' ? 'Siege' : t.kind[0].toUpperCase() + t.kind.slice(1);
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
    out.push({ id: m.id, kind: m.kind, arriveAt: m.arriveAt, attackerName: nameOf(m.owner), troops: m.troops, troopCount: count(m.troops), heroName: m.heroId ? HEROES[m.heroId].name : null });
  }
  // Rival marches on landmarks the player holds.
  const held = new Set(landmarksOf(s).filter((l) => l.owner === 'player').map((l) => l.id));
  for (const m of s.marches) {
    if (m.owner === 'player' || m.phase !== 'outbound' || m.targetType !== 'landmark' || !held.has(m.targetId)) continue;
    out.push({ id: m.id, kind: 'attack', arriveAt: m.arriveAt, attackerName: nameOf(m.owner), troops: m.troops, troopCount: count(m.troops), heroName: m.heroId ? HEROES[m.heroId].name : null, landmarkId: m.targetId });
  }
  for (const g of s.sieges) {
    if (g.targetTownId !== p.id || g.attacker === 'player') continue;
    out.push({ id: g.id, kind: 'besieging', arriveAt: g.endsAt, attackerName: nameOf(g.attacker), troops: g.troops, troopCount: count(g.troops), heroName: g.heroId ? HEROES[g.heroId].name : null });
  }
  return out.sort((a, b) => a.arriveAt - b.arriveAt);
}

// ======================= Marketplace =======================
export const MARKET_TRADE_AMOUNT = 500;
/** 65% at Lv 1, +3% per level up to 95% at Lv 11, then +0.25% per level up to 98.5% at Lv 25. */
export function marketRate(level: number): number {
  if (level <= 0) return 0;
  if (level <= 11) return Math.min(0.95, 0.65 + 0.03 * (level - 1));
  return Math.min(0.985, 0.95 + 0.0025 * (level - 11));
}
export function marketReceive(level: number, amount = MARKET_TRADE_AMOUNT): number {
  return Math.floor(amount * marketRate(level) + 1e-9);
}

/** Trade an amount of one resource for another at the Marketplace rate. */
export function tradeResources(s: GameState, give: keyof Res, get: keyof Res, amount = MARKET_TRADE_AMOUNT): string | null {
  const p = playerTown(s);
  const lvl = lvlOf(p, 'marketplace');
  if (lvl <= 0) return 'Build the Marketplace first.';
  if (give === get) return 'Choose two different resources.';
  if (!RES_KEYS.includes(give) || !RES_KEYS.includes(get)) return 'Unknown resource.';
  amount = Math.floor(amount);
  if (amount <= 0) return 'Choose an amount.';
  if (p.resources[give] < amount) return 'Not enough ' + RES_NAME[give].toLowerCase() + '.';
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
  return l <= 8 ? 0.05 * l : Math.min(0.57, 0.4 + 0.01 * (l - 8));
}
export function gearCosts(s: GameState, toTier: number): { materials: number; gold: number } {
  const d = Math.min(0.6, smithyDiscount(playerTown(s)) + landmarkBuffs(s, 'player').forgeDiscount);
  const baseM = GEAR_MATERIAL_COST[toTier] ?? 0;
  const baseG = GEAR_GOLD_COST[toTier] ?? 0;
  return {
    materials: baseM > 0 ? Math.max(1, Math.ceil(baseM * (1 - d) - 1e-9)) : 0,
    gold: baseG > 0 ? Math.max(1, Math.ceil(baseG * (1 - d) - 1e-9)) : 0,
  };
}

// ======================= Tavern =======================
export interface BountyDef { id: number; name: string; desc: string; cooldownMin: number; xp: number; medals: number; materials: number; speedups: number; reward: Partial<Res> }
export const BOUNTIES: BountyDef[] = [
  { id: 0, name: 'Quick Patrol', desc: 'Send a hero to patrol the roads around the castle.', cooldownMin: 15, xp: 30, medals: 0, materials: 1, speedups: 0, reward: { food: 150, wood: 150 } },
  { id: 1, name: 'Monster Bounty', desc: 'Track down beasts troubling the nearby villages.', cooldownMin: 30, xp: 60, medals: 1, materials: 2, speedups: 5, reward: { stone: 200, gold: 60 } },
  { id: 2, name: 'Supply Escort', desc: 'Escort a merchant caravan safely to the castle.', cooldownMin: 60, xp: 120, medals: 1, materials: 3, speedups: 10, reward: { food: 400, wood: 400, stone: 300, gold: 150 } },
];
export function tavernRewardBonus(level: number): number { return 0.15 * Math.max(0, level); }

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
  const ups = addHeroXp(hero, r.xp);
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
export function embassyGarrisonCap(level: number): number { return 50 * Math.max(0, level); }

/** Population of allied relief troops stationed in the player's besieged castle. */
export function stationedReliefPop(s: GameState): number {
  const p = playerTown(s);
  const g = p.siegeId ? s.sieges.find((x) => x.id === p.siegeId) : undefined;
  if (!g) return 0;
  return g.relief.reduce((a, r) => a + UNIT_IDS.reduce((b, u) => b + (r.troops[u] ?? 0) * UNITS[u].pop, 0), 0);
}

export type AidTarget = 'build' | 'research';
function aidKey(t: Town, target: AidTarget): string | null {
  if (target === 'build') { const j = t.buildQueue[0]; return j ? `b:${j.building}:${j.toLevel}:${j.startedAt}` : null; }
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
  const job = target === 'build' ? p.buildQueue[0] : p.researchQueue[0];
  if (!job) return target === 'build' ? 'No construction in progress.' : 'No research in progress.';
  const c = city(s);
  const key = aidKey(p, target)!;
  if (c.embassyAid[target] === key) return 'Kingdom Aid was already sent for this ' + (target === 'build' ? 'construction.' : 'research.');
  const cut = embassyAidMinutes(lvl) * MIN;
  job.endsAt = Math.max(now, job.endsAt - cut);
  c.embassyAid[target] = key;
  return null;
}

/**
 * How many AI allies can join, by Embassy level: Lv 1 → 1, Lv 2-6 → 2, Lv 7-12 → 3, Lv 13+ → 4.
 * (Previously the 3rd and 4th slots came at Lv 4 and Lv 6.) Allies already in the alliance are never removed.
 */
export function embassyAllySlots(level: number): number {
  if (level <= 0) return 0;
  if (level === 1) return 1;
  if (level <= 6) return 2;
  if (level <= 12) return 3;
  return 4;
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
  const p = UNITS[u].prereqResearch;
  return !p || (t.research?.[p.id] ?? 0) >= p.level;
}
/** A unit can be trained if its training building meets its level and its Academy prerequisite (if any) is researched. */
export function unitUnlocked(t: Town, u: UnitId): boolean {
  return unitBuildingMet(t, u) && unitResearchMet(t, u);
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
  if (!t || !unitBuildingMet(t, u)) parts.push(buildingReqText(u));
  const rt = unitResearchText(u);
  if (rt && (!t || !unitResearchMet(t, u))) parts.push(rt);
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
export function monumentXpBonus(t: Town | undefined): number { return 0.04 * lvlOf(t, 'heroMonument'); }
export function monumentPowerBonus(t: Town | undefined): number { return 0.02 * lvlOf(t, 'heroMonument'); }

export interface TrialDef { stage: number; name: string; enemy: string; power: number; medals: number; materials: number; xp: number }
export const TRIALS: TrialDef[] = [
  { stage: 1, name: 'Goblin Ambush', enemy: 'Goblin raiders', power: 45, medals: 1, materials: 3, xp: 40 },
  { stage: 2, name: 'Harpy Nest', enemy: 'Storm Harpies', power: 110, medals: 1, materials: 5, xp: 70 },
  { stage: 3, name: 'Orc Warband', enemy: 'Orc Warlord and guards', power: 190, medals: 2, materials: 8, xp: 110 },
  { stage: 4, name: 'Golem Guardian', enemy: 'Stone Golem', power: 290, medals: 2, materials: 12, xp: 160 },
  { stage: 5, name: 'Ancient Wyvern Trial', enemy: 'Ancient Wyvern', power: 420, medals: 3, materials: 18, xp: 240 },
];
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
    const xp = Math.round(def.xp * share * (1 + monumentXpBonus(p)));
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
  let rate = PRODUCTION_BASE_PER_HOUR * Math.pow(PRODUCTION_GROWTH, lvl - 1);
  rate *= researchProductionMult(t.research, res);
  if (t.siegeId) rate *= SIEGE.besiegedProduction;
  return rate * s.speed;
}
function storageAt(level: number): number { return level <= 0 ? 0 : Math.round(STORAGE_BASE * Math.pow(STORAGE_GROWTH, level - 1)); }
function marchSlotsAt(t: Town, castle: number): number {
  let n = MARCH.baseSlots;
  if (castle >= 5) n++;
  if (castle >= 10) n++;
  n += researchMarchSlotBonus(t.research);
  return n;
}
function hospitalCapAt(level: number, t?: Town): number { return level <= 0 ? 0 : Math.round((HOSPITAL_BASE_CAP + HOSPITAL_CAP_PER_LEVEL * level) * researchHospitalCapMult(t?.research)); }
function siegeMinutesAt(t: Town, walls: number): number {
  return Math.round(Math.max(SIEGE.floorGameMinutes, Math.min(SIEGE.capGameMinutes, SIEGE.baseGameMinutes + SIEGE.perCastleLevelGameMinutes * t.buildings.castle + SIEGE.perWallLevelGameMinutes * walls)));
}

/** Buildings whose construction requires a given Castle level. */
function unlockedAtCastle(level: number): string[] {
  const req: Partial<Record<BuildingId, number>> = { barracks: 1, walls: 1, warehouse: 1, watchtower: 1, hospital: 2, herohall: 2, marketplace: 2, smithy: 2, tavern: 2, academy: 3, embassy: 3, siegeWorkshop: 3, heroMonument: 3 };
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
      out.push(num('Storage per resource', storageAt(a), storageAt(b)));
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
      out.push(text('Trainable troops', before.length ? before.map((u) => UNITS[u].name).join(', ') : 'None', after.map((u) => UNITS[u].name).join(', ') || 'None'));
      const fresh = after.filter((u) => !before.includes(u));
      if (fresh.length) out.push(text('New troops unlocked', '—', fresh.map(label).join(', ')));
      break;
    }
    case 'walls':
      out.push(percent('City defense bonus', 0.04 * a, 0.04 * b));
      out.push(num('Siege duration against you', siegeMinutesAt(town, a), siegeMinutesAt(town, b), ' game min'));
      break;
    case 'hospital':
      out.push(num('Wounded capacity', hospitalCapAt(a, town), hospitalCapAt(b, town)));
      out.push(percent('Healing speed', 0.15 * Math.max(0, a - 1), 0.15 * Math.max(0, b - 1)));
      break;
    case 'academy': {
      out.push(percent('Research speed', academyResearchSpeedBonus(a), academyResearchSpeedBonus(b)));
      out.push(num('Max research level', Math.min(10, a + 1), Math.min(10, b + 1)));
      const before = RESEARCH_IDS.filter((r) => a >= RESEARCH[r].academyLevel).map((r) => RESEARCH[r].name);
      const after = RESEARCH_IDS.filter((r) => b >= RESEARCH[r].academyLevel).map((r) => RESEARCH[r].name);
      const fresh = after.filter((r) => !before.includes(r));
      if (fresh.length) out.push(text('New research unlocked', '—', fresh.join(', ')));
      break;
    }
    case 'herohall': {
      const eb = researchEnergyBonus(town.research);
      out.push(num('Max hero energy', 100 + 5 * a + eb, 100 + 5 * b + eb));
      break;
    }
    case 'warehouse':
      out.push(num('Protected per resource', WAREHOUSE_PROTECT_PER_LEVEL * a, WAREHOUSE_PROTECT_PER_LEVEL * b));
      break;
    case 'watchtower': {
      out.push(percent('Garrison defense', 0.02 * a, 0.02 * b));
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
      const ra = marketRate(a), rb = marketRate(b);
      const p1 = (n: number) => `${Math.round(n * 1000) / 10}%`;
      const dd = Math.round((rb - ra) * 1000) / 10;
      out.push({ label: 'Trade exchange rate', from: p1(ra), to: p1(rb), delta: dd > 0 ? '+' + dd + '%' : undefined });
      out.push(text(`Trade ${MARKET_TRADE_AMOUNT} gives`, a > 0 ? fmtN(marketReceive(a)) : '—', fmtN(marketReceive(b))));
      break;
    }
    case 'smithy':
      out.push(percent('Gear forge discount', smithyDiscountAt(a), smithyDiscountAt(b)));
      break;
    case 'tavern':
      out.push(percent('Bounty reward bonus', tavernRewardBonus(a), tavernRewardBonus(b)));
      break;
    case 'embassy':
      out.push(num('Aid timer reduction', embassyAidMinutes(a), embassyAidMinutes(b), 'm'));
      out.push(num('Reinforcement capacity', embassyGarrisonCap(a), embassyGarrisonCap(b), ' pop'));
      out.push(num('Allied lord slots', embassyAllySlots(a), embassyAllySlots(b)));
      break;
    case 'siegeWorkshop': {
      out.push(percent('Siege attack', 0.04 * a, 0.04 * b));
      out.push(percent('Siege train speed', siegeTrainSpeedBonus(a), siegeTrainSpeedBonus(b)));
      const before = unitsUnlockedByHall('siegeWorkshop', a), after = unitsUnlockedByHall('siegeWorkshop', b);
      const fresh = after.filter((u) => !before.includes(u));
      if (fresh.length) out.push(text('New siege unlocked', '—', fresh.map((u) => { const rt = unitResearchText(u); return UNITS[u].name + (rt && !unitResearchMet(town, u) ? ` (needs ${rt})` : ''); }).join(', ')));
      break;
    }
    case 'heroMonument':
      out.push(percent('Hero XP aura', 0.04 * a, 0.04 * b));
      out.push(percent('Hero power aura', 0.02 * a, 0.02 * b));
      if (a < 1 && b >= 1) out.push(text('Unlocks', '—', 'Hero Stage Trials'));
      break;
    default:
      break;
  }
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
  researchMarchSpeedMult, researchCavalrySpeedMult, researchScoutSpeedMult, researchSiegeProgressMult, researchSiegeResistanceMult,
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
    let rate = PRODUCTION_BASE_PER_HOUR * Math.pow(PRODUCTION_GROWTH, t.buildings[b] - 1) * researchProductionMult(t.research, res);
    if (t.siegeId) rate *= SIEGE.besiegedProduction;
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
  const slots = (t: Town) => { let n = MARCH.baseSlots; if (t.buildings.castle >= 5) n++; if (t.buildings.castle >= 10) n++; return n + slotBonus(t.research); };
  const hosp = (t: Town) => t.buildings.hospital <= 0 ? 0 : Math.round((HOSPITAL_BASE_CAP + HOSPITAL_CAP_PER_LEVEL * t.buildings.hospital) * hospMult(t.research));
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
      out.push(multLine('Siege attack', researchUnitAttackMult(ra, 'ram') / (1 + 0.04 * (ra.drills ?? 0)), researchUnitAttackMult(rb, 'ram') / (1 + 0.04 * (rb.drills ?? 0))));
      out.push(multLine('Siege progress speed', researchSiegeProgressMult(ra), researchSiegeProgressMult(rb)));
      break;
    case 'tracking':
      out.push(multLine('Hunt damage', researchHuntDamageMult(ra), researchHuntDamageMult(rb)));
      out.push(multLine('Hero XP from hunts', researchHuntXpMult(ra), researchHuntXpMult(rb)));
      break;
    case 'trophyLooting': {
      out.push(multLine('Hunt rewards', researchHuntRewardMult(ra), researchHuntRewardMult(rb)));
      const ea = 100 + 5 * town.buildings.herohall + 5 * a;
      const eb = 100 + 5 * town.buildings.herohall + 5 * b;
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
      out.push(multLine('Siege resistance', researchSiegeResistanceMult(ra), researchSiegeResistanceMult(rb)));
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
    default:
      break;
  }
  return out;
}
