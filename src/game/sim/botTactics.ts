import { botRevengeAttack, botWarAttack } from './botSocialPlans';
import { routineAllowsAttack, targetPresenceAllowed, targetAbsence, routineNow, routineRallyMode } from './botRoutine';
import { sortReports } from './reports';
import { bringSiegeEngines } from './wallDurability';
// SECRET bot war planning. All memory written here must stay out of client projections.
import type { BotMind, BotIntel, BotWarMemory, GameState, March, Town, Troops, Hero } from './types';
import type { HeroId } from '../config/heroes';
import type { Personality } from '../config/ai';
import { UNITS, UNIT_IDS } from '../config/units';
import { rlvl, researchCityDefenseBonus } from '../config/research';
import {
  allianceHooks, armyAttackPower, armyDefensePower, armyPower, beginReturn, botIsAsleep, castleDefenders, heroBonus,
  marchHero, marchSlots, rand, t5CombatBonus, townById, townOf, troopCount, startMarch, validateMarch,
} from './engine';
import { heroStatBonuses, homeGarrisonBonus } from './heroesGear';
import { landmarkBuffs } from './landmarks';
import { royalBuffsFor } from './royal';
import { territoryDefenseBonus, allianceTerritory } from './territory';
import { allianceKeyOf, reachableZones, zoneAt, crossZoneBlock } from './kingdom';
import { siegeAttackBonus, wallsDefenseAt, warehouseProtection, watchtowerDefenseBonus, WATCH_INTEL_LEVELS } from './city';
import { scoutIntelTier, fightScouts, warnTarget, finishScout, scoutTargetFacts, type ScoutOutcome } from './scout';
import { homeScouts, migrateTrainedScouts, scoutCapacity, trainScouts, scoutTrainBlock, scoutTrainCost, structureScouts } from './trainedScouts';
import { addHumanReport, humanByOwner, privateAlliance, sameMpAlliance, scoutWorld, stableOwner } from './multiplayerScout';
import { recordPushEvent } from './pushShared';

const MIN = 60_000;
export const BOT_INTEL_FRESH_MS = 90 * MIN;
export const BOT_INTEL_STALE_MS = 180 * MIN;
export const BOT_HUMAN_SCOUT_GAP_MS = 120 * MIN;
const BOT_OTHER_SCOUT_GAP_MS = 30 * MIN;
const ATTACK_GAP_MS = 30 * MIN;

/** Required attack/defense ratio and the share of the army kept at home. */
const PROFILE: Record<Personality, { margin: number; reserve: number }> = {
  raider: { margin: 1.2, reserve: 0.2 },
  claimant: { margin: 1.3, reserve: 0.25 },
  steward: { margin: 1.4, reserve: 0.25 },
  castellan: { margin: 1.45, reserve: 0.3 },
};

export const diplomaticConflictHooks: { record?: (s: GameState, attacker: string, defender: string | null, now: number) => void } = {};

/** Diplomacy registers these so a returning scout can continue a planned rally. */
export const botRallyHooks: {
  current: null | {
    lead: (s: GameState, botId: string, targetId: string, now: number) => void;
    join: (s: GameState, botId: string, rallyId: string, now: number) => void;
  };
} = { current: null };

export function mindOf(s: GameState, id: string): BotMind | undefined {
  for (const b of s.bots) if (b.id === id) return b;
  return undefined;
}
function mem(b: BotMind): BotWarMemory {
  b.war ??= { intel: [], avoid: [] };
  b.war.intel ??= [];
  b.war.avoid ??= [];
  return b.war;
}
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

function isHuman(s: GameState, owner: string): boolean {
  const w = scoutWorld(s);
  return w ? !!humanByOwner(w, owner) : owner === 'player';
}

/** Diplomatic eligibility, independent of which human is bound during a multiplayer tick. */
export function botTargetFilter(s: GameState, botId: string, now: number): (target: Town) => boolean {
  const w = scoutWorld(s);
  const botKey = allianceKeyOf(s, botId);
  const forbidden = new Set<string>([botId]);
  if (w) {
    const norm = (o: string) => stableOwner(w, o);
    for (const h of Object.values(w.players)) {
      const a = privateAlliance(w, h);
      const group = Object.values(w.players).filter((p) => p === h || sameMpAlliance(w, h, p));
      const members = group.flatMap((p) => (privateAlliance(w, p)?.members ?? []).map(norm));
      const humanSide = [...group.map((p) => p.ownerKey), ...members];
      if (members.includes(botId)) for (const o of humanSide) forbidden.add(o);
      const pact = (a?.pacts ?? []).some((p) => p.expiresAt > now && (p.otherKey === botKey || p.otherKey === botId));
      if (pact) {
        forbidden.add(h.ownerKey);
        for (const o of (a?.members ?? [])) forbidden.add(norm(o));
      }
      for (const c of a?.coalitions ?? []) {
        if (c.expiresAt <= now || !botKey || !c.members.includes(botKey)) continue;
        const humanKey = w.bound === h.userId ? 'player' : h.ownerKey;
        if (c.members.includes(humanKey) || c.members.includes(h.ownerKey)) for (const o of humanSide) forbidden.add(o);
      }
    }
  }
  const home = townOf(s, botId);
  const reach = home && s.kingdom ? reachableZones(s, botId, zoneAt(home.x, home.y)) : null;
  const mind = mindOf(s, botId);
  return (target: Town) => {
    if (mind?.routine && !targetPresenceAllowed(s, mind, target.id, now)) return false;
    if (!target.owner || target.siegeId || target.owner === 'mp:__host__') return false;
    if (!(allianceHooks.current?.allowsBotTarget(s, botId, target.owner) ?? true)) return false;
    const normalized = w ? stableOwner(w, target.owner) : target.owner;
    if (forbidden.has(normalized) || forbidden.has(target.owner)) return false;
    const key = allianceKeyOf(s, target.owner);
    if (key !== null && key === botKey) return false;
    if (reach && !reach.has(zoneAt(target.x, target.y)) && crossZoneBlock(s, botId, target.x, target.y, target.id)) return false;
    return true;
  };
}

/** Castles already claimed by another bot attack, bot scout or preparing rally. */
export function reservedCastles(s: GameState, ignoreBot?: string, ignoreRally?: string, includeScouts = true): Set<string> {
  const out = new Set<string>();
  const w = scoutWorld(s);
  for (const m of s.marches) {
    if (m.phase !== 'outbound' || m.targetType !== 'town') continue;
    if (ignoreRally && m.rallyId === ignoreRally) continue;
    if (m.allianceRole === 'counterJoin' || m.allianceRole === 'alliedRallyJoin' || m.allianceRole === 'rallyJoin') continue;
    if (m.kind === 'attack' || m.kind === 'siege') {
      if (mindOf(s, m.owner)) out.add(m.targetId);
    } else if (includeScouts && m.kind === 'scout' && m.owner !== ignoreBot && mindOf(s, m.owner)) {
      out.add(m.targetId);
    }
  }
  const addRallies = (list: { id: string; leaderId: string; targetId: string; phase: string }[] | undefined, coord?: (id: string) => string) => {
    for (const r of list ?? []) {
      if (r.id === ignoreRally || r.phase !== 'prep') continue;
      if (!mindOf(s, r.leaderId)) continue;
      out.add(coord ? coord(r.targetId) : r.targetId);
    }
  };
  addRallies(s.alliance?.alliedRallies);
  addRallies(s.alliance?.counterRallies);
  if (w) {
    const bound = w.bound ? w.players[w.bound] : undefined;
    for (const p of Object.values(w.players)) {
      if (p === bound) continue;
      // Unbound records store stable ids. The bound lord's own castle is 'town_player' in its records,
      // and that lord's records are the ones held in s.alliance.
      const norm = (id: string) => bound && id === bound.townId ? 'town_player' : id;
      addRallies(p.alliance?.alliedRallies, norm);
      addRallies(p.alliance?.counterRallies, norm);
    }
  }
  return out;
}

function limitOf(s: GameState, targetId: string) {
  return s.botCastleLimits?.find((l) => l.targetId === targetId);
}
function setLimit(s: GameState, targetId: string, field: 'scoutAt' | 'attackAt', now: number) {
  const list = (s.botCastleLimits ??= []).filter((l) =>
    (l.scoutAt !== undefined && now - l.scoutAt < BOT_HUMAN_SCOUT_GAP_MS) ||
    (l.attackAt !== undefined && now - l.attackAt < ATTACK_GAP_MS));
  s.botCastleLimits = list;
  let l = list.find((x) => x.targetId === targetId);
  if (!l) { l = { targetId }; list.push(l); }
  l[field] = now;
}
function recentlyAttacked(s: GameState, targetId: string, now: number): boolean {
  const at = limitOf(s, targetId)?.attackAt;
  return at !== undefined && now - at < ATTACK_GAP_MS;
}
function avoiding(b: BotMind, targetId: string, now: number): boolean {
  return !!b.war?.avoid?.some((a) => a.targetId === targetId && a.until > now);
}
export function botCanScout(s: GameState, target: Town, now: number): boolean {
  if (s.marches.some((m) => m.kind === 'scout' && m.phase === 'outbound' && m.targetId === target.id && !!mindOf(s, m.owner))) return false;
  const at = limitOf(s, target.id)?.scoutAt;
  const gap = isHuman(s, target.owner) ? BOT_HUMAN_SCOUT_GAP_MS : BOT_OTHER_SCOUT_GAP_MS;
  return at === undefined || now - at >= gap;
}

export function botIntel(s: GameState, b: BotMind, target: Town, now: number): BotIntel | undefined {
  const i = b.war?.intel?.find((x) => x.targetId === target.id);
  if (!i) return undefined;
  void s;
  if (i.owner !== target.owner || i.x !== target.x || i.y !== target.y || now - i.at > BOT_INTEL_STALE_MS) return undefined;
  return i;
}

/** How many trained scouts a bot sends: enough for a useful report, more after failed attempts, never its last few defenders. */
export function botScoutPartySize(s: GameState, b: BotMind, target: Town): number {
  const home = townOf(s, b.id);
  if (!home) return 0;
  const have = homeScouts(home);
  const fails = b.war?.scoutFails?.[target.id] ?? 0;
  const want = Math.min(have, 4 + 2 * (home.buildings.watchtower ?? 0) + 4 * fails + (b.personality === 'raider' ? 2 : 0));
  const reserve = Math.floor(have * 0.25);
  return Math.max(0, Math.min(want, have - reserve, have));
}

/** Bots train scouts like players: keep a stock for scouting and, for careful personalities, a strong home defense. */
export function botManageScouts(s: GameState, b: BotMind, now: number): void {
  const home = townOf(s, b.id);
  if (!home || (home.buildings.watchtower ?? 0) < 1) return;
  migrateTrainedScouts(s);
  botStationScouts(s, b, now);
  if (home.scoutQueue) return;
  const wt = home.buildings.watchtower ?? 0;
  const cap = scoutCapacity(wt);
  const share = b.personality === 'castellan' ? 0.8 : b.personality === 'steward' ? 0.5 : b.personality === 'claimant' ? 0.45 : 0.35;
  const target = Math.max(6, Math.floor(cap * share));
  const away = s.marches.filter((m) => m.owner === b.id && m.kind === 'scout').reduce((a, m) => a + (m.scouts ?? 0), 0);
  const need = target - homeScouts(home) - away;
  if (need <= 0) return;
  const c = scoutTrainCost(1);
  const affordable = Math.floor(Math.min(home.resources.food / c.food, home.resources.wood / c.wood, home.resources.gold / c.gold) * 0.3);
  const n = Math.min(need, affordable, cap - homeScouts(home));
  if (n <= 0 || scoutTrainBlock(s, b.id, n)) return;
  trainScouts(s, b.id, n, now);
}

/**
 * Careful bots station a few spare scouts at their alliance's Fortress (or a frontier Watchpost) to help
 * defend it against enemy scouts. Only on the bot's own turn, only from its own surplus.
 */
function botStationScouts(s: GameState, b: BotMind, now: number): void {
  const home = townOf(s, b.id);
  if (!home || !s.territory) return;
  if (b.personality !== 'castellan' && b.personality !== 'steward') return;
  const key = allianceKeyOf(s, b.id);
  const a = key ? allianceTerritory(s, key) : undefined;
  if (!a) return;
  const spare = homeScouts(home) - Math.max(6, Math.floor(scoutCapacity(home.buildings.watchtower ?? 0) * 0.4));
  if (spare < 3) return;
  if (s.marches.some((m) => m.owner === b.id && m.scoutStation)) return;
  const posts = a.structures.filter((st) => st.status === 'intact' || st.status === 'burning');
  const target = posts.find((st) => st.kind === 'fortress') ?? posts[0];
  if (!target) return;
  const there = structureScouts(target).scouts ?? 0;
  if (there >= 6) return;
  const n = Math.min(spare, 4, 6 - there);
  if (n <= 0) return;
  startMarch(s, b.id, { kind: 'scout', targetId: target.id, troops: {}, heroId: null, scouts: n, scoutStation: true }, now);
  void now;
}

/** Send one fast troop as a real scout march, unless this castle was scouted recently by any bot. */
export function sendBotScout(s: GameState, b: BotMind, target: Town, now: number, purpose: 'raid' | 'rally' | 'join' = 'raid', rallyId?: string): boolean {
  const home = townOf(s, b.id);
  if (!home || botIsAsleep(b, now)) return false;
  const m = mem(b);
  clearFinishedPending(s, b);
  if (m.pending && purpose !== 'rally') return false;
  if (!botCanScout(s, target, now)) return false;
  migrateTrainedScouts(s);
  const n = botScoutPartySize(s, b, target);
  if (n <= 0) return false;
  if (startMarch(s, b.id, { kind: 'scout', targetId: target.id, troops: {}, heroId: null, scouts: n }, now) !== null) return false;
  const march = s.marches[s.marches.length - 1];
  setLimit(s, target.id, 'scoutAt', now);
  m.pending = { marchId: march.id, targetId: target.id, purpose, ...(rallyId ? { rallyId } : {}) };
  return true;
}

function clearFinishedPending(s: GameState, b: BotMind) {
  const p = b.war?.pending;
  if (!p) return;
  if (p.decideAt !== undefined) return;
  if (!s.marches.some((m) => m.id === p.marchId)) delete b.war!.pending;
}

function attackingHero(s: GameState, owner: string): HeroId | null {
  const bh = s.botHeroes?.find((h) => h.owner === owner);
  if (!bh) return null;
  return s.marches.some((m) => m.owner === owner && m.heroId === bh.archetype) || s.sieges.some((g) => g.attacker === owner && g.heroId === bh.archetype)
    ? null : bh.archetype;
}

/** Capture only what the bot's scout sees, at the precision of the bot's Watchtower. */
function captureIntel(s: GameState, home: Town, target: Town, now: number, outcome?: ScoutOutcome | null): BotIntel {
  const cap = scoutIntelTier(home.buildings.watchtower ?? 0, rlvl(home.research, 'signalScouts'));
  const tier = outcome ? Math.max(0, Math.min(cap, outcome.survivalTier)) : cap;
  const def = castleDefenders(s, target);
  const w = scoutWorld(s);
  const human = w ? humanByOwner(w, target.owner) : undefined;
  let g = homeGarrisonBonus(s, target.owner);
  if (w && human && w.bound !== human.userId) {
    // Every human's own defending hero counts, whichever human the shared world is bound to.
    let best = 0; let hero: Hero | null = null;
    for (const h of human.heroes) {
      if (!h.unlocked) continue;
      if (s.marches.some((m) => m.owner === target.owner && m.heroId === h.id)) continue;
      if (s.sieges.some((x) => x.attacker === target.owner && x.heroId === h.id)) continue;
      const st = heroStatBonuses(h);
      const v = (st.garrison ?? 0) + (st.armyDefense ?? 0) * 0.5;
      if (v > best) { best = v; hero = h; }
    }
    g = { bonus: best, hero };
  }
  // Use the same defense terms as the castle battle.
  const lm = landmarkBuffs(s, target.owner);
  const defenseBonus = wallsDefenseAt(target.buildings.walls) + researchCityDefenseBonus(target.research) + watchtowerDefenseBonus(target)
    + g.bonus + lm.armyDefense + royalBuffsFor(s, target.owner).armyDefense + lm.garrisonDefense + territoryDefenseBonus(s, target);
  const actual = homeGarrisonBonus(s, target.owner);
  const dh = heroBonus(g.hero ? (g.hero as Hero) : undefined, g.hero && actual.hero === g.hero ? s : undefined);
  const t5 = defBonusT5(target);
  const i: BotIntel = {
    targetId: target.id, owner: target.owner, x: target.x, y: target.y, at: now, tier,
    troops: {}, defenseBonus, t5, rallyDefense: Math.max(1, armyDefensePower(target.troops, target)),
  };
  if (tier >= 1) {
    const safe = warehouseProtection(target);
    i.loot = (['food', 'wood', 'stone', 'gold'] as const).reduce((a, k) => a + Math.floor(Math.min(Math.max(0, target.resources[k] - safe), target.resources[k] * 0.25)), 0);
    if (tier < 5) i.loot = Math.round(i.loot / 100) * 100;
  }
  if (tier === 5) {
    i.troops = { ...def };
    i.research = { ...target.research };
    i.classDefense = { ...dh.classDefense };
    return i;
  }
  const uncertainty = [0.1, 0.08, 0.06, 0.04, 0.02][tier] ?? 0;
  const factor = 1 + (rand(s) * 2 - 1) * uncertainty;
  if (tier === 4) {
    for (const u of UNIT_IDS) {
      const n = def[u] ?? 0;
      if (n > 0) i.troops[u] = Math.max(1, Math.round(n * factor));
    }
    i.research = { ...target.research };
    i.classDefense = { ...dh.classDefense };
  } else {
    // Lower tiers reveal approximate overall strength, not the defending troop types.
    // Store a generic equivalent garrison with the same observed defensive strength.
    const power = armyPower(def, 'defense', 0, 0, target.research, undefined, dh.classDefense, t5);
    if (power > 0) i.troops = { militia: (power * factor) / UNITS.militia.defense };
  }
  i.rallyDefense = Math.max(1, i.rallyDefense * factor);
  return i;
}
const defBonusT5 = (t: Town) => t5CombatBonus(t);

/** Bot scout arrives: remember the snapshot and tell a human target. */
export function resolveBotScout(s: GameState, m: March, now: number): boolean {
  const b = mindOf(s, m.owner);
  if (!b || m.kind !== 'scout' || m.targetType !== 'town') return false;
  const target = townById(s, m.targetId);
  const home = townOf(s, b.id);
  const p = b.war?.pending;
  if (!target || !home || m.scoutTargetMoved || target.x !== m.tx || target.y !== m.ty) {
    if (p?.marchId === m.id) delete b.war!.pending;
    beginReturn(s, m, m.tx, m.ty, now);
    return true;
  }
  if (!botTargetFilter(s, b.id, now)(target)) {
    if (p?.marchId === m.id) delete b.war!.pending;
    beginReturn(s, m, m.tx, m.ty, now);
    return true;
  }
  const facts = scoutTargetFacts(s, target.id);
  const outcome = facts ? fightScouts(s, m, facts) : null;
  if (outcome?.failed) {
    m.scoutFailed = true;
    const memory0 = mem(b);
    memory0.scoutFails = memory0.scoutFails ?? {};
    memory0.scoutFails[target.id] = (memory0.scoutFails[target.id] ?? 0) + 1;
    if (facts) warnTarget(s, m, facts, outcome, now, home.name, b.id);
    finishScout(s, m, now);
    return true;
  }
  if (b.war?.scoutFails) delete b.war.scoutFails[target.id];
  const memory = mem(b);
  const intel = captureIntel(s, home, target, now, outcome);
  memory.intel = memory.intel.filter((i) => i.targetId !== target.id && now - i.at <= BOT_INTEL_STALE_MS);
  memory.intel.unshift(intel);
  if (memory.intel.length > 5) memory.intel.length = 5;

  if (outcome && facts) warnTarget(s, m, facts, outcome, now, home.name, b.id);
  else {
    const known = (target.buildings.watchtower ?? 0) >= WATCH_INTEL_LEVELS.attacker;
    const report = {
      kind: 'info' as const, title: 'Your castle was scouted',
      lines: [known ? 'Your castle was scouted by ' + home.name + '.' : 'Your castle was scouted by an unknown scout.'],
    };
    const w = scoutWorld(s);
    const victim = w ? humanByOwner(w, target.owner) : undefined;
    if (w && victim) {
      recordPushEvent(s, () => ({ type: 'scouting', owner: victim.userId === w.bound ? 'player' : victim.ownerKey, id: m.id, scouter: b.id, at: now }));
      addHumanReport(w, victim, { id: 'r' + (s.nextId++).toString(36), at: now, ...report });
    } else if (!w && target.owner === 'player') {
      s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, ...report });
      if (s.reports.length > 80) { sortReports(s.reports); s.reports.length = 80; }
    }
  }
  finishScout(s, m, now);
  return true;
}

/** The scout brought its report home. The bot looks at it a few minutes later if it is awake. */
export function botMarchReturned(s: GameState, m: March, now: number): void {
  if (m.kind !== 'scout') return;
  const b = mindOf(s, m.owner);
  const p = b?.war?.pending;
  if (!b || !p || p.marchId !== m.id) return;
  p.decideAt = now + (2 + rand(s) * 4) * MIN;
}

interface Estimate { ratio: number; ap: number; dp: number }
function estimate(s: GameState, home: Town, i: BotIntel, troops: Troops, heroId: HeroId | null): Estimate {
  const hb = heroBonus(marchHero(s, home.owner, heroId), s);
  const ap = armyPower(troops, 'attack', hb.attack + landmarkBuffs(s, home.owner).armyAttack + royalBuffsFor(s, home.owner).armyAttack,
    siegeAttackBonus(home) + (hb.siege ?? 0), home.research, i.troops, hb.classAttack, t5CombatBonus(home));
  const dp = Math.max(1, armyPower(i.troops, 'defense', i.defenseBonus, 0, i.research, troops, i.classDefense, i.t5 ?? 0));
  return { ratio: ap / dp, ap, dp };
}

/** Proportional army of exactly n troops, as far as the home garrison allows. */
export function pickArmy(home: Troops, n: number): Troops {
  const total = troopCount(home);
  const out: Troops = {};
  if (total <= 0 || n <= 0) return out;
  n = Math.min(total, Math.floor(n));
  let used = 0;
  const rest: { u: (typeof UNIT_IDS)[number]; r: number }[] = [];
  for (const u of UNIT_IDS) {
    const exact = ((home[u] ?? 0) * n) / total;
    const c = Math.floor(exact);
    if (c > 0) out[u] = c;
    used += c;
    rest.push({ u, r: exact - c });
  }
  rest.sort((a, c) => c.r - a.r);
  while (used < n) {
    let added = false;
    for (const x of rest) {
      if (used >= n) break;
      if ((out[x.u] ?? 0) < (home[x.u] ?? 0)) { out[x.u] = (out[x.u] ?? 0) + 1; used++; added = true; }
    }
    if (!added) break;
  }
  return out;
}

export interface BotAttackPlan { target: Town; troops: Troops; heroId: HeroId | null; intel: BotIntel; ratio: number; defense: number }

/** Smallest army that gives the bot the edge its personality wants, while keeping troops at home. */
export function planBotAttack(s: GameState, b: BotMind, target: Town, i: BotIntel): BotAttackPlan | null {
  const home = townOf(s, b.id);
  if (!home) return null;
  const prof = PROFILE[b.personality] ?? PROFILE.steward;
  const total = troopCount(home.troops);
  const reserve = Math.max(3, Math.ceil(total * prof.reserve));
  const max = total - reserve;
  if (max < 5) return null;
  const heroId = attackingHero(s, b.id);
  let margin = prof.margin;
  if (i.at < s.lastTick - BOT_INTEL_FRESH_MS) margin += 0.1;
  const full = estimate(s, home, i, pickArmy(home.troops, max), heroId);
  if (full.ratio < margin) return null;
  let lo = Math.min(5, max), hi = max;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (estimate(s, home, i, pickArmy(home.troops, mid), heroId).ratio >= margin) hi = mid;
    else lo = mid + 1;
  }
  const troops = pickArmy(home.troops, lo);
  // Bring the siege engines along against castle walls when the home reserve still stays intact.
  const withSiege = bringSiegeEngines(home, { ...troops });
  if (troopCount(withSiege) <= max) for (const u of UNIT_IDS) if (withSiege[u]) troops[u] = withSiege[u];
  const e = estimate(s, home, i, troops, heroId);
  return { target, troops, heroId, intel: i, ratio: e.ratio, defense: e.dp };
}

/** Last-resort safety check: stale intel may cause a mistake, never a hopeless suicidal attack. */
function hopelessNow(s: GameState, home: Town, target: Town, troops: Troops, heroId: HeroId | null, i: BotIntel): boolean {
  const def = castleDefenders(s, target);
  const dp = armyPower(def, 'defense', 0, 0, target.research);
  const base = armyPower(i.troops, 'defense', 0, 0, i.research);
  if (troopCount(def) === 0) return false;
  const e = estimate(s, home, i, troops, heroId);
  // Compare against the stored fortifications, adjusting only for a changed garrison.
  const currentDp = base > 0 ? e.dp * dp / base : dp;
  return e.ap < currentDp * 0.7;
}

function scoreIntel(s: GameState, b: BotMind, home: Town, plan: BotAttackPlan): number {
  const t = plan.target;
  const loot = plan.intel.loot ?? 0;
  const strength = plan.defense;
  const revenge = b.war?.revenge && b.war.revenge.targetId === t.id && b.war.revenge.until > s.lastTick ? 0.65 : 0;
  return 1.4 / (1 + strength / 1500)
    + 0.8 * (1 - Math.min(1, dist(home, t) / 1500))
    + 0.9 * Math.min(1, loot / 2000)
    - (b.routine ? targetAbsence(s, t.id, routineNow(s)) * 3 : 0)
    + revenge;
}

/**
 * Consider a raid. True means the bot attacked or sent a scout; false means it should do something peaceful.
 * followUp: the scout just returned, so decide from stored intel without sending another scout.
 */
export function botCastleRaid(s: GameState, b: BotMind, now: number, followUp = false): boolean {
  const home = townOf(s, b.id);
  if (!home || botIsAsleep(b, now)) return false;
  if (b.routine && (b.routine.attackUntil ?? 0) < now) return false;
  if (now - s.createdAt < 120 * MIN) return false;
  if (botWarAttack(s, b, now) || botRevengeAttack(s, b, now)) return true;
  const memory = mem(b);
  memory.avoid = memory.avoid.filter((a) => a.until > now);
  memory.intel = memory.intel.filter((i) => now - i.at <= BOT_INTEL_STALE_MS);
  if (!followUp && memory.pending) return false;
  const allowed = botTargetFilter(s, b.id, now);
  const reserved = reservedCastles(s, b.id);
  const candidates = s.towns.filter((t) => t !== home && dist(home, t) < 1500 && !reserved.has(t.id)
    && !avoiding(b, t.id, now) && !recentlyAttacked(s, t.id, now) && allowed(t));

  // Occasionally act on older information, like a person who doesn't check everything again.
  const trustStale = rand(s) < 0.2;
  const plans: { plan: BotAttackPlan; score: number }[] = [];
  for (const t of candidates) {
    const i = botIntel(s, b, t, now);
    if (!i) continue;
    if (now - i.at > BOT_INTEL_FRESH_MS && !trustStale) continue;
    const plan = planBotAttack(s, b, t, i);
    if (plan) plans.push({ plan, score: scoreIntel(s, b, home, plan) });
  }
  plans.sort((a, c) => c.score - a.score);
  for (const { plan } of plans.slice(0, 3)) {
    if (hopelessNow(s, home, plan.target, plan.troops, plan.heroId, plan.intel)) {
      memory.intel = memory.intel.filter((i) => i.targetId !== plan.target.id);
      continue;
    }
    const req = { kind: 'attack' as const, targetId: plan.target.id, troops: plan.troops, heroId: plan.heroId };
    // Routes can close after scouting (a gate changes hands); skip unreachable castles instead of failing.
    if (validateMarch(s, b.id, req) !== null) continue;
    if (startMarch(s, b.id, req, now) === null) {
      setLimit(s, plan.target.id, 'attackAt', now);
      if (memory.revenge?.targetId === plan.target.id) delete memory.revenge;
      return true;
    }
  }
  if (followUp) return false;
  if (troopCount(home.troops) <= 15) return false;

  // Before seeing a castle, judge only what is visible on the map: distance and castle level.
  const unknown = candidates.filter((t) => {
    const i = botIntel(s, b, t, now);
    if (i && now - i.at <= BOT_INTEL_FRESH_MS) return false;
    return botCanScout(s, t, now);
  }).map((t) => ({
    t,
    score: -dist(home, t) / 1000
      + Math.max(-6, Math.min(6, (home.buildings.castle ?? 1) - (t.buildings.castle ?? 1))) * 0.08
      + (memory.revenge?.targetId === t.id && memory.revenge.until > now ? 0.8 : 0)
      - (b.routine ? targetAbsence(s, t.id, now) * 3 : 0)
      + rand(s) * 0.45,
  })).sort((a, c) => c.score - a.score);

  for (const { t } of unknown.slice(0, 3)) {
    if (sendBotScout(s, b, t, now, 'raid')) return true;
  }
  return false;
}

export function processBotWarFollowUps(s: GameState, now: number): void {
  for (const b of s.bots) {
    const p = b.war?.pending;
    if (!p) continue;
    if (p.decideAt === undefined) { clearFinishedPending(s, b); continue; }
    if (now < p.decideAt) continue;
    delete b.war!.pending;
    if (botIsAsleep(b, now)) continue;
    if (p.purpose === 'rally') { botRallyHooks.current?.lead(s, b.id, p.targetId, now); continue; }
    if (p.purpose === 'join') { if (p.rallyId) botRallyHooks.current?.join(s, b.id, p.rallyId, now); continue; }
    const busy = s.marches.filter((m) => m.owner === b.id && m.phase !== 'returning').length + s.sieges.filter((g) => g.attacker === b.id).length;
    if (busy < marchSlots(s, b.id)) botCastleRaid(s, b, now, true);
  }
}

/** Remember battle results. Called for every castle battle. */
export function recordBotCastleBattle(s: GameState, attacker: string, target: Town, win: boolean, lossShare: number, now: number): void {
  diplomaticConflictHooks.record?.(s, attacker, target.owner, now);
  const a = mindOf(s, attacker);
  if (a) {
    const m = mem(a);
    if (!win || lossShare >= 0.45) {
      const hours = !win ? 3 + rand(s) * 3 : 1.5 + rand(s);
      m.avoid = m.avoid.filter((x) => x.targetId !== target.id && x.until > now);
      m.avoid.push({ targetId: target.id, until: now + hours * 60 * MIN });
      if (m.avoid.length > 8) m.avoid.shift();
      m.intel = m.intel.filter((i) => i.targetId !== target.id);
    } else {
      // The castle has changed after the battle; the next raid needs fresh information.
      m.intel = m.intel.filter((i) => i.targetId !== target.id);
    }
  }
  const d = mindOf(s, target.owner);
  if (d && attacker !== target.owner && !d.routine) {
    const from = townOf(s, attacker);
    if (from) mem(d).revenge = { targetId: from.id, until: now + 4 * 60 * MIN };
  }
}

// ---------- rallies ----------
function rallyAttack(s: GameState, leaderId: string, troops: Troops, heroId: HeroId | null): number {
  const lt = townOf(s, leaderId);
  if (!lt) return 0;
  const bonus = 1 + heroBonus(marchHero(s, leaderId, heroId), s).attack + landmarkBuffs(s, leaderId).armyAttack + royalBuffsFor(s, leaderId).armyAttack;
  return armyAttackPower(troops, lt) * bonus;
}

/** Ratio of a combined rally against remembered intel, or null when there is no intel. */
export function botRallyRatio(s: GameState, botId: string, target: Town, combined: Troops, now: number, leaderId = botId, heroId: HeroId | null = null): number | null {
  const b = mindOf(s, botId);
  if (!b) return null;
  const i = botIntel(s, b, target, now);
  if (!i) return null;
  if (humanRallyLeaderIs(s, leaderId)) {
    // A human-led rally fights like a normal castle assault.
    return null;
  }
  return rallyAttack(s, leaderId, combined, heroId) / Math.max(1, i.rallyDefense);
}
function humanRallyLeaderIs(s: GameState, leaderId: string): boolean {
  return !mindOf(s, leaderId);
}

export function botRallyMargin(s: GameState, botId: string): number {
  const b = mindOf(s, botId);
  return (b ? PROFILE[b.personality]?.margin : undefined) ?? 1.35;
}

/** Whether a bot may consider a castle for a rally at all right now. */
export function botCastleRallyFree(s: GameState, botId: string, target: Town, now: number, ignoreRally?: string): boolean {
  const b = mindOf(s, botId);
  if (!b) return true;
  if (avoiding(b, target.id, now)) return false;
  if (!ignoreRally && recentlyAttacked(s, target.id, now)) return false;
  if (reservedCastles(s, botId, ignoreRally).has(target.id)) return false;
  return botTargetFilter(s, botId, now)(target);
}

/** Potential help from awake allies or coalition partners. Uses only publicly allied armies at home. */
export function expectedRallyHelp(s: GameState, leaderId: string, partners: string[], now: number): Troops {
  void now;
  const out: Troops = {};
  const lt = townOf(s, leaderId);
  if (!lt) return out;
  const nearby = partners.filter((id) => id !== leaderId).map((id) => ({ id, t: townOf(s, id), b: mindOf(s, id) }))
    .filter((x): x is { id: string; t: Town; b: BotMind } => !!x.t && !!x.b && !botIsAsleep(x.b, s.lastTick))
    .sort((a, c) => dist(lt, a.t) - dist(lt, c.t)).slice(0, 3);
  for (const x of nearby) {
    for (const u of UNIT_IDS) {
      const c = Math.floor((x.t.troops[u] ?? 0) * 0.25);
      if (c > 0) out[u] = (out[u] ?? 0) + c;
    }
  }
  return out;
}

export function mergeBotTroops(a: Troops, ...rest: Troops[]): Troops {
  const out: Troops = { ...a };
  for (const r of rest) for (const u of UNIT_IDS) if (r[u]) out[u] = (out[u] ?? 0) + r[u]!;
  return out;
}

/**
 * Prepare a bot-led rally against a castle.
 * Returns null when the rally may start; otherwise a reason. May send a scout.
 */
export function prepareBotCastleRally(s: GameState, leaderId: string, target: Town, own: Troops, partners: string[], now: number, scoutFor: 'rally' | null = 'rally'): string | null {
  const b = mindOf(s, leaderId);
  if (!b) return null;
  if (!botCastleRallyFree(s, leaderId, target, now)) return 'Target is unavailable.';
  if (b.routine && !routineAllowsAttack(s, b.id, target.id, routineNow(s))) return 'The rally leader is unavailable.';
  const i = botIntel(s, b, target, now);
  if (!i || now - i.at > BOT_INTEL_FRESH_MS) {
    if (scoutFor && !b.war?.pending) sendBotScout(s, b, target, now, scoutFor);
    // A recent older report may still be used if refreshing is currently limited.
    if (!i || now - i.at > BOT_INTEL_STALE_MS || b.war?.pending) return 'Scouting the target first.';
  }
  const intel = botIntel(s, b, target, now);
  if (!intel) return 'No scouting information.';
  const combined = mergeBotTroops(own, expectedRallyHelp(s, leaderId, partners, now));
  const ratio = rallyAttack(s, leaderId, combined, null) / Math.max(1, intel.rallyDefense);
  return ratio >= botRallyMargin(s, leaderId) ? null : 'The defenders are too strong for this rally.';
}

/** Departure decision for a bot-led rally. */
export function botRallyDeparture(s: GameState, leaderId: string, rallyId: string, targetId: string, combined: Troops, heroId: HeroId | null, now: number): { waitUntil?: number; cancel?: boolean } {
  const b = mindOf(s, leaderId);
  const target = townById(s, targetId);
  if (!b || !target) return {};
  const scout = s.marches.find((m) => m.owner === leaderId && m.kind === 'scout' && m.phase === 'outbound' && m.targetId === targetId);
  if (scout) return { waitUntil: scout.arriveAt + 1000 };
  if (botIsAsleep(b, now) && routineRallyMode(b) !== 'surprise') {
    // Leave the troops gathered briefly; the caller cancels if the bot cannot act.
    return { cancel: true };
  }
  if (!botCastleRallyFree(s, leaderId, target, now, rallyId)) return { cancel: true };
  const i = botIntel(s, b, target, now);
  if (!i) return { cancel: true };
  const ratio = rallyAttack(s, leaderId, combined, heroId) / Math.max(1, i.rallyDefense);
  if (ratio < botRallyMargin(s, leaderId)) return { cancel: true };
  // Safety against badly stale information.
  const live = Math.max(1, armyDefensePower(target.troops, target));
  if (rallyAttack(s, leaderId, combined, heroId) < live * 0.7) return { cancel: true };
  setLimit(s, target.id, 'attackAt', now);
  return {};
}

/** A bot considering joining someone else's rally against a castle. */
export function botJoinCastleRally(s: GameState, botId: string, rallyId: string, targetId: string, leaderId: string, combined: Troops, contribute: Troops, now: number, humanLed = false): boolean {
  const b = mindOf(s, botId);
  const target = townById(s, targetId);
  if (!b || !target) return true;
  if (avoiding(b, target.id, now)) return false;
  if (!botTargetFilter(s, botId, now)(target)) return false;
  const others = reservedCastles(s, botId, rallyId, false);
  if (others.has(target.id)) return false;

  // Coalition and allied members share what the rally leader learned.
  const leader = mindOf(s, leaderId);
  let i = botIntel(s, b, target, now);
  if (!i && leader) i = botIntel(s, leader, target, now);
  if (!i) {
    if (!b.war?.pending) sendBotScout(s, b, target, now, 'join', rallyId);
    // A human leader's rally has a short gathering time. Support it now and withdraw
    // before departure if the returning scout finds a hopeless defense.
    return humanLed;
  }
  const all = mergeBotTroops(combined, contribute);
  if (humanLed) {
    const home = townOf(s, leaderId);
    if (!home) return false;
    const e = estimate(s, home, i, all, attackingHumanHero(s, leaderId, rallyId));
    // Joining is worthwhile if the combined army can win, or if the bot's contingent makes a close fight winnable.
    // Also allow helping when more allies may still join, as long as this is not hopeless.
    return e.ratio >= 0.85;
  }
  const ratio = rallyAttack(s, leaderId, all, null) / Math.max(1, i.rallyDefense);
  if (ratio >= botRallyMargin(s, botId)) return true;
  // The rally may still collect more members; decline only clearly hopeless combined forces.
  // Departure rechecks the final combined army before anything marches.
  return ratio >= 0.65;
}

function attackingHumanHero(s: GameState, leaderId: string, rallyId: string): HeroId | null {
  if (leaderId === 'player') return s.alliance?.rallies.find((r) => r.id === rallyId)?.heroId ?? null;
  const w = scoutWorld(s);
  const h = w ? humanByOwner(w, leaderId) : undefined;
  return w && h ? privateAlliance(w, h)?.rallies.find((r) => r.id === rallyId)?.heroId ?? null : null;
}

/** Trim a rally leader's army before departure when fewer troops are enough. */
export function trimBotRally(s: GameState, leaderId: string, targetId: string, leader: Troops, joined: Troops, heroId: HeroId | null, now: number): Troops {
  const b = mindOf(s, leaderId);
  const target = townById(s, targetId);
  if (!b || !target) return {};
  const i = botIntel(s, b, target, now);
  if (!i) return {};
  const margin = botRallyMargin(s, leaderId);
  const need = Math.max(1, i.rallyDefense) * margin;
  const total = troopCount(leader);
  let lo = 0, hi = total;
  if (rallyAttack(s, leaderId, mergeBotTroops(leader, joined), heroId) < need) return {};
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (rallyAttack(s, leaderId, mergeBotTroops(pickArmy(leader, mid), joined), heroId) >= need) hi = mid;
    else lo = mid + 1;
  }
  const keep = pickArmy(leader, lo);
  const back: Troops = {};
  for (const u of UNIT_IDS) {
    const n = (leader[u] ?? 0) - (keep[u] ?? 0);
    if (n > 0) back[u] = n;
  }
  return back;
}

/** Before a human-led castle rally departs, bot allies withdraw if their scouts found the fight hopeless. */
export function botWithdrawFromHumanRally(s: GameState, botId: string, targetId: string, combined: Troops, heroId: HeroId | null, now: number): boolean {
  const b = mindOf(s, botId);
  const target = townById(s, targetId);
  if (!b || !target) return false;
  if (avoiding(b, target.id, now) || !botTargetFilter(s, botId, now)(target)) return true;
  const i = botIntel(s, b, target, now);
  const home = townOf(s, 'player');
  if (!i || !home) return false;
  return estimate(s, home, i, combined, heroId).ratio < 0.85;
}

export function markSocialCastleAttack(s: GameState, t: Town, now: number): void {
  setLimit(s, t.id, 'attackAt', now);
}
