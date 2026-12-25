// Gameplay for the 8 extra city buildings (Warehouse, Watchtower, Marketplace, Smithy,
// Tavern, Embassy, Siege Workshop, Hero Monument) and the upgrade-effect previews for all 18 buildings.
// Pure TypeScript, no React.
import { BUILDINGS, BUILDING_IDS, NEW_CITY_BUILDINGS, PRODUCTION_BASE_PER_HOUR, PRODUCTION_GROWTH, STORAGE_BASE, STORAGE_GROWTH, HOSPITAL_BASE_CAP, HOSPITAL_CAP_PER_LEVEL, type BuildingId } from '../config/buildings';
import { UNITS, UNIT_IDS, type UnitId } from '../config/units';
import { HEROES, GEAR_MATERIAL_COST, GEAR_GOLD_COST, RESEARCH, RESEARCH_IDS, heroXpForLevel, type HeroId } from '../config/heroes';
import { MARCH, SIEGE } from '../config/world';
import type { GameState, Town, Res, Troops, CityFeatures, Hero } from './types';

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
export function watchtowerIntelLabel(level: number): string {
  if (level <= 0) return 'None';
  if (level === 1) return 'Incoming alerts';
  if (level === 2) return 'Attacker & type';
  return 'Full troop & hero intel';
}

export interface IncomingThreat {
  id: string;
  kind: 'attack' | 'siege' | 'scout' | 'besieging';
  arriveAt: number;
  attackerName: string;
  troops: Troops;
  troopCount: number;
  heroName: string | null;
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
  for (const g of s.sieges) {
    if (g.targetTownId !== p.id || g.attacker === 'player') continue;
    out.push({ id: g.id, kind: 'besieging', arriveAt: g.endsAt, attackerName: nameOf(g.attacker), troops: g.troops, troopCount: count(g.troops), heroName: g.heroId ? HEROES[g.heroId].name : null });
  }
  return out.sort((a, b) => a.arriveAt - b.arriveAt);
}

// ======================= Marketplace =======================
export const MARKET_TRADE_AMOUNT = 500;
export function marketRate(level: number): number {
  if (level <= 0) return 0;
  return Math.min(0.95, 0.65 + 0.03 * (level - 1));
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
export function smithyDiscount(t: Town): number { return Math.min(0.4, 0.05 * lvlOf(t, 'smithy')); }
export function gearCosts(s: GameState, toTier: number): { materials: number; gold: number } {
  const d = smithyDiscount(playerTown(s));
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

// ======================= Siege Workshop =======================
export function isSiegeUnit(u: UnitId): boolean { return UNITS[u].siege > 0; }
export function siegeAttackBonus(t: Town | undefined): number { return 0.04 * lvlOf(t, 'siegeWorkshop'); }
export function siegeTrainSpeedBonus(level: number): number { return 0.05 * Math.max(0, level); }
/** Siege Workshop level that unlocks a siege unit (0 for non-siege units). */
export function siegeWorkshopReq(u: UnitId): number { return u === 'ram' ? 1 : u === 'catapult' ? 3 : 0; }
/** A unit can be trained if the Barracks meets its level, or (siege units) the Siege Workshop unlocks it. */
export function unitUnlocked(t: Town, u: UnitId): boolean {
  if (lvlOf(t, 'barracks') >= UNITS[u].barracksLevel) return true;
  const req = siegeWorkshopReq(u);
  return req > 0 && lvlOf(t, 'siegeWorkshop') >= req;
}
export function unitLockText(u: UnitId): string {
  const req = siegeWorkshopReq(u);
  return req > 0 ? `Requires Barracks Lv ${UNITS[u].barracksLevel} or Siege Workshop Lv ${req}` : `Requires Barracks level ${UNITS[u].barracksLevel}`;
}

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
  const r = t.research;
  if (res === 'food' || res === 'wood') rate *= 1 + 0.06 * (r.farming ?? 0);
  else rate *= 1 + 0.06 * (r.masonry ?? 0);
  if (t.siegeId) rate *= SIEGE.besiegedProduction;
  return rate * s.speed;
}
function storageAt(level: number): number { return level <= 0 ? 0 : Math.round(STORAGE_BASE * Math.pow(STORAGE_GROWTH, level - 1)); }
function marchSlotsAt(t: Town, castle: number): number {
  let n = MARCH.baseSlots;
  if (castle >= 5) n++;
  if (castle >= 10) n++;
  if ((t.research.logistics ?? 0) >= 3) n++;
  return n;
}
function hospitalCapAt(level: number): number { return level <= 0 ? 0 : HOSPITAL_BASE_CAP + HOSPITAL_CAP_PER_LEVEL * level; }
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
      const unitsAt = (l: number) => UNIT_IDS.filter((u) => l >= UNITS[u].barracksLevel).map((u) => UNITS[u].name);
      const before = unitsAt(a), after = unitsAt(b);
      out.push(text('Trainable troops', before.length ? before.join(', ') : 'None', after.join(', ') || 'None'));
      const fresh = after.filter((u) => !before.includes(u));
      if (fresh.length) out.push(text('New troops unlocked', '—', fresh.join(', ')));
      break;
    }
    case 'walls':
      out.push(percent('City defense bonus', 0.04 * a, 0.04 * b));
      out.push(num('Siege duration against you', siegeMinutesAt(town, a), siegeMinutesAt(town, b), ' game min'));
      break;
    case 'hospital':
      out.push(num('Wounded capacity', hospitalCapAt(a), hospitalCapAt(b)));
      out.push(percent('Healing speed', 0.15 * Math.max(0, a - 1), 0.15 * Math.max(0, b - 1)));
      break;
    case 'academy': {
      out.push(num('Max research level', Math.min(10, a + 1), Math.min(10, b + 1)));
      const before = RESEARCH_IDS.filter((r) => a >= RESEARCH[r].academyLevel).map((r) => RESEARCH[r].name);
      const after = RESEARCH_IDS.filter((r) => b >= RESEARCH[r].academyLevel).map((r) => RESEARCH[r].name);
      const fresh = after.filter((r) => !before.includes(r));
      if (fresh.length) out.push(text('New research unlocked', '—', fresh.join(', ')));
      break;
    }
    case 'herohall': {
      out.push(num('Max hero energy', 100 + 5 * a, 100 + 5 * b));
      break;
    }
    case 'warehouse':
      out.push(num('Protected per resource', WAREHOUSE_PROTECT_PER_LEVEL * a, WAREHOUSE_PROTECT_PER_LEVEL * b));
      break;
    case 'watchtower':
      out.push(text('Intel level', watchtowerIntelLabel(a), watchtowerIntelLabel(b)));
      out.push(percent('City defense', 0.02 * a, 0.02 * b));
      break;
    case 'marketplace': {
      const ra = marketRate(a), rb = marketRate(b);
      out.push({ label: 'Trade exchange rate', from: pct(ra), to: pct(rb), delta: rb > ra ? '+' + Math.round((rb - ra) * 100) + '%' : undefined });
      out.push(text(`Trade ${MARKET_TRADE_AMOUNT} gives`, a > 0 ? fmtN(marketReceive(a)) : '—', fmtN(marketReceive(b))));
      break;
    }
    case 'smithy':
      out.push(percent('Gear forge discount', Math.min(0.4, 0.05 * a), Math.min(0.4, 0.05 * b)));
      break;
    case 'tavern':
      out.push(percent('Bounty reward bonus', tavernRewardBonus(a), tavernRewardBonus(b)));
      break;
    case 'embassy':
      out.push(num('Aid timer reduction', embassyAidMinutes(a), embassyAidMinutes(b), 'm'));
      out.push(num('Reinforcement capacity', embassyGarrisonCap(a), embassyGarrisonCap(b), ' pop'));
      break;
    case 'siegeWorkshop': {
      out.push(percent('Siege attack', 0.04 * a, 0.04 * b));
      out.push(percent('Siege train speed', siegeTrainSpeedBonus(a), siegeTrainSpeedBonus(b)));
      const unlocks: string[] = [];
      if (a < 1 && b >= 1) unlocks.push('Battering Ram');
      if (a < 3 && b >= 3) unlocks.push('Catapult');
      if (unlocks.length) out.push(text('Unlocks', '—', unlocks.join(', ')));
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
