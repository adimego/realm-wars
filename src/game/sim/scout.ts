// Scouting: fast scout marches to rival castles, gates, watch-towers, landmarks and the Grand Palace,
// producing structured, Watchtower-tiered Scout Reports. Never reads or reveals secret bot behaviour.
import { UNITS, UNIT_IDS, type UnitId } from '../config/units';
import { HEROES } from '../config/heroes';
import { rlvl, researchCityDefenseBonus } from '../config/research';
import type { GameState, Town, Troops, March, Report, Res } from './types';
import { playerTown, townById, beginReturn, armyPower, troopCount, startMarch } from './engine';
import { warehouseProtection, watchtowerDefenseBonus, wallsDefenseAt, WATCH_INTEL_LEVELS } from './city';
import { landmarkDef, landmarkDefenders, landmarksOf } from './landmarks';
import { strongholdById, strongholdDefenders, holderLabelOf, palaceLockReason, zoneAt, zoneLabel } from './kingdom';
import { botHeroOf, homeGarrisonBonus } from './heroesGear';
import { isAlly } from './alliances';
import { recordPushEvent } from './pushShared';
import { resolveBotScout } from './botTactics';
import { scoutWorld, humanByOwner, mpReinforcements, humanHeroIntel, mpRallyCount, mpScoutBlock, addHumanReport, switchScoutPerspective, tierLimitedIntel } from './multiplayerScout';

export type ScoutTargetType = 'town' | 'landmark' | 'gate' | 'tower';
export type ScoutOdds = 'Favorable' | 'Even' | 'Risky' | 'Overwhelming';

export interface ScoutUnitLine { unit: UnitId; name: string; count: number; approx: boolean }

export interface ScoutIntel {
  targetId: string;
  targetType: ScoutTargetType;
  targetName: string;
  x: number;
  y: number;
  holder: string;
  scoutedAt: number;
  watchtowerLevel: number;
  signalScoutsLevel: number;
  /** 0 = basic … 5 = full detail. */
  tier: number;
  tierLabel: string;
  nextIntel: string | null;
  castleLevel?: number;
  zone?: string;
  resources?: Res;
  resourcesApprox?: boolean;
  plunderable?: number;
  storehouseProtection?: number;
  garrisonBand?: string;
  garrisonTotal?: number;
  garrisonApprox?: boolean;
  garrison?: ScoutUnitLine[];
  reinforcements?: number;
  walls?: number;
  watchtower?: number;
  defenseBonusPct?: number;
  shield?: string;
  hero?: string;
  outgoingMarches?: number;
  activeRallies?: number;
  yourPower: number;
  enemyPower?: number;
  odds: ScoutOdds;
  oddsNote: string;
}

export interface ScoutReport extends Report { kind: 'scout'; scout: ScoutIntel }

const RES_KEYS = ['food', 'wood', 'stone', 'gold'] as const;

/** Scouts ride light: base scout speed multiplier on top of Signal Scouts research. */
export const SCOUT_SPEED_MULT = 2.2;

export function scoutIntelTier(watchtower: number, signalScouts: number): number {
  let t = 0;
  if (watchtower >= WATCH_INTEL_LEVELS.attacker) t = 1;
  if (watchtower >= WATCH_INTEL_LEVELS.size) t = 2;
  if (watchtower >= WATCH_INTEL_LEVELS.heroType) t = 3;
  if (watchtower >= WATCH_INTEL_LEVELS.unitTypes) t = 4;
  if (watchtower >= WATCH_INTEL_LEVELS.exact) t = 5;
  // Signal Scouts synergy: Lv 5+ sharpens intel by one tier, Lv 15+ by two.
  if (signalScouts >= 15) t += 2; else if (signalScouts >= 5) t += 1;
  return Math.min(5, t);
}

export const SCOUT_TIER_LABELS = [
  'Basic: rough garrison size',
  'Holder details, Walls & resources (rounded)',
  'Fortifications, defense bonus & shield status',
  'Defending hero, marches & rallies',
  'Unit types with approximate counts',
  'Exact per-unit garrison & resources',
];

function nextIntelText(watchtower: number, tier: number): string | null {
  if (tier >= 5) return null;
  const order: [number, string][] = [
    [WATCH_INTEL_LEVELS.attacker, SCOUT_TIER_LABELS[1]],
    [WATCH_INTEL_LEVELS.size, SCOUT_TIER_LABELS[2]],
    [WATCH_INTEL_LEVELS.heroType, SCOUT_TIER_LABELS[3]],
    [WATCH_INTEL_LEVELS.unitTypes, SCOUT_TIER_LABELS[4]],
    [WATCH_INTEL_LEVELS.exact, SCOUT_TIER_LABELS[5]],
  ];
  const n = order.find(([lv]) => watchtower < lv);
  return n ? 'Watchtower Lv ' + n[0] + ' reveals: ' + n[1] : 'Research Signal Scouts to Lv 5 / 15 to sharpen intel by one more tier.';
}

function band(n: number): string {
  if (n <= 0) return 'Empty';
  if (n < 100) return 'Small';
  if (n < 400) return 'Medium';
  if (n < 1500) return 'Large';
  return 'Massive';
}
const roundTo = (n: number, step: number) => Math.round(n / step) * step;
function approxCount(n: number): number {
  if (n < 20) return Math.max(n > 0 ? 5 : 0, roundTo(n, 5));
  if (n < 200) return roundTo(n, 10);
  if (n < 2000) return roundTo(n, 50);
  return roundTo(n, 100);
}

interface TargetFacts {
  type: ScoutTargetType; name: string; x: number; y: number; owner: string | null;
  defenders: Troops; reinforcements: Troops; town?: Town;
}

function addT(a: Troops, b: Troops) { for (const u of UNIT_IDS) if (b[u]) a[u] = (a[u] ?? 0) + b[u]!; }

export function scoutTargetFacts(s: GameState, targetId: string): TargetFacts | null {
  const town = townById(s, targetId);
  if (town) {
    const reinforcements: Troops = {};
    const siege = town.siegeId ? s.sieges.find((g) => g.id === town.siegeId) : undefined;
    const w = scoutWorld(s);
    if (w) addT(reinforcements, mpReinforcements(w, town.id, town));
    else {
      if (siege) for (const r of siege.relief) addT(reinforcements, r.troops);
      if (town.owner === 'player') for (const g of s.alliance?.embassyGarrison ?? []) addT(reinforcements, g.troops);
      for (const aid of s.alliance?.playerAid ?? []) if (aid.targetId === town.id) addT(reinforcements, aid.troops);
    }
    return { type: 'town', name: town.name, x: town.x, y: town.y, owner: town.owner, defenders: { ...town.troops }, reinforcements, town };
  }
  const lm = landmarksOf(s).find((l) => l.id === targetId);
  if (lm) {
    const w = scoutWorld(s);
    return { type: 'landmark', name: landmarkDef(lm).name, x: lm.x, y: lm.y, owner: lm.owner, defenders: { ...landmarkDefenders(lm).troops }, reinforcements: w ? mpReinforcements(w, lm.id) : {} };
  }
  const sh = strongholdById(s, targetId);
  if (sh) return { type: sh.kind, name: sh.sh.name, x: sh.sh.x, y: sh.sh.y, owner: sh.sh.owner, defenders: { ...strongholdDefenders(s, sh.sh, sh.kind).troops }, reinforcements: {} };
  return null;
}

/** Pick a small, fast scout party: one of the fastest available troops (prefers cavalry scouts). */
export function scoutParty(s: GameState): Troops {
  const p = playerTown(s);
  const avail = UNIT_IDS.filter((u) => (p.troops[u] ?? 0) > 0).sort((a, b) => UNITS[b].speed - UNITS[a].speed);
  return avail.length ? { [avail[0]]: 1 } : {};
}

export function scoutBlockReason(s: GameState, targetId: string): string | null {
  const f = scoutTargetFacts(s, targetId);
  if (!f) return 'Target not found.';
  if (f.type === 'town' && f.owner === 'player') return 'You cannot scout your own castle.';
  const mpBlock = mpScoutBlock(s, f.owner);
  if (mpBlock) return mpBlock;
  if (troopCount(playerTown(s).troops) <= 0) return 'Train at least one troop to send as a scout.';
  return null;
}

/** Send a scout march (uses one fast troop unless a party is given). */
export function sendScout(s: GameState, targetId: string, now: number, troops?: Troops): string | null {
  const why = scoutBlockReason(s, targetId);
  if (why) return why;
  const party = troops && troopCount(troops) > 0 ? troops : scoutParty(s);
  return startMarch(s, 'player', { kind: 'scout', targetId, troops: party, heroId: null }, now);
}

function oddsOf(ratio: number): { odds: ScoutOdds; note: string } {
  if (ratio >= 1.35) return { odds: 'Favorable', note: 'Your available army clearly outmatches the defenders.' };
  if (ratio >= 0.9) return { odds: 'Even', note: 'Forces are closely matched — bring a hero and counters.' };
  if (ratio >= 0.5) return { odds: 'Risky', note: 'The defenders are stronger. Consider a rally with allies.' };
  return { odds: 'Overwhelming', note: 'The defenders far outmatch your army. Rally allies or grow first.' };
}

export function buildScoutIntel(s: GameState, targetId: string, now: number): ScoutIntel | null {
  const f = scoutTargetFacts(s, targetId);
  if (!f) return null;
  const p = playerTown(s);
  const wt = p.buildings.watchtower ?? 0;
  const ss = rlvl(p.research, 'signalScouts');
  const tier = scoutIntelTier(wt, ss);
  const all: Troops = { ...f.defenders };
  addT(all, f.reinforcements);
  const total = troopCount(all);
  const intel: ScoutIntel = {
    targetId, targetType: f.type, targetName: f.name, x: f.x, y: f.y,
    holder: f.type === 'town' ? (f.owner === 'player' ? 'You' : (isAlly(s, f.owner ?? '') ? 'Ally · ' : '') + f.name) : holderLabelOf(s, f.owner),
    scoutedAt: now, watchtowerLevel: wt, signalScoutsLevel: ss, tier, tierLabel: SCOUT_TIER_LABELS[tier], nextIntel: nextIntelText(wt, tier),
    yourPower: 0, odds: 'Even', oddsNote: '',
  };
  intel.garrisonBand = band(total);
  if (tier >= 1) {
    intel.zone = zoneLabel(zoneAt(f.x, f.y));
    if (f.town) {
      intel.castleLevel = f.town.buildings.castle;
      const res = {} as Res;
      for (const k of RES_KEYS) res[k] = tier >= 5 ? Math.floor(f.town.resources[k]) : roundTo(f.town.resources[k], f.town.resources[k] > 5000 ? 500 : 100);
      intel.resources = res;
      intel.resourcesApprox = tier < 5;
      const safe = warehouseProtection(f.town);
      intel.storehouseProtection = safe;
      let plunder = 0;
      for (const k of RES_KEYS) plunder += Math.floor(Math.min(Math.max(0, f.town.resources[k] - safe), f.town.resources[k] * 0.25));
      intel.plunderable = tier >= 5 ? plunder : roundTo(plunder, plunder > 5000 ? 500 : 50);
    }
    intel.walls = f.town ? (f.town.buildings.walls ?? 0) : undefined;
  }
  if (tier >= 2) {
    if (f.town) {
      intel.watchtower = f.town.buildings.watchtower ?? 0;
      const bonus = wallsDefenseAt(f.town.buildings.walls ?? 0) + researchCityDefenseBonus(f.town.research) + watchtowerDefenseBonus(f.town);
      intel.defenseBonusPct = Math.round(bonus * 100);
    }
    const lock = f.type === 'landmark' && targetId === 'lm_citadel' ? palaceLockReason(s, targetId, now) : null;
    intel.shield = lock ? 'Shielded — ' + lock : 'No shield';
    intel.garrisonTotal = tier >= 5 ? total : approxCount(total);
    intel.garrisonApprox = tier < 5;
  }
  const w = scoutWorld(s);
  if (tier >= 3) {
    const human = w ? humanByOwner(w, f.owner) : undefined;
    if (w && human && f.owner !== 'player') {
      intel.hero = humanHeroIntel(w, human);
    } else if (f.owner && f.owner !== 'player' && f.type === 'town') {
      const bh = botHeroOf(s, f.owner);
      if (bh) {
        const away = s.marches.some((m) => m.owner === f.owner && m.heroId === bh.archetype);
        intel.hero = bh.name + ' (' + HEROES[bh.archetype].name + ') · Lv ' + bh.level + (away ? ' · away marching' : ' · defending');
      } else intel.hero = 'No defending hero';
    } else if (f.owner) {
      const g = homeGarrisonBonus(s, f.owner).hero;
      intel.hero = g ? 'Garrison hero present' : 'No defending hero';
    } else intel.hero = 'Neutral garrison';
    intel.outgoingMarches = f.owner ? s.marches.filter((m) => m.owner === f.owner && m.phase === 'outbound').length : 0;
    if (w) intel.activeRallies = f.owner ? mpRallyCount(w, f.owner) : 0;
    else {
    const a = s.alliance;
    intel.activeRallies = f.owner === 'player' || (f.owner && isAlly(s, f.owner))
      ? (a?.rallies.length ?? 0) + (a?.alliedRallies?.length ?? 0)
      : (a?.counterRallies ?? []).filter((r) => r.leaderId === f.owner || r.joined.some((j) => j.owner === f.owner)).length;
    }
    intel.reinforcements = troopCount(f.reinforcements);
  }
  if (tier >= 4) {
    const exact = tier >= 5;
    intel.garrison = UNIT_IDS.filter((u) => (all[u] ?? 0) > 0).map((u) => ({ unit: u, name: UNITS[u].name, count: exact ? all[u]! : approxCount(all[u]!), approx: !exact }));
  }
  // Strength comparison vs the player's available army (best available hero not included).
  const mine = armyPower(p.troops, 'attack', 0, 0, p.research);
  let defBonus = 0;
  if (f.town) defBonus = wallsDefenseAt(f.town.buildings.walls ?? 0) + researchCityDefenseBonus(f.town.research) + watchtowerDefenseBonus(f.town);
  const theirs = armyPower(all, 'defense', defBonus, 0, f.town?.research);
  intel.yourPower = Math.round(mine);
  const ratio = theirs <= 0 ? 99 : mine / theirs;
  const o = oddsOf(ratio);
  intel.odds = o.odds;
  intel.oddsNote = o.note;
  if (tier >= 2) intel.enemyPower = Math.round(theirs);
  return intel;
}

export function scoutLines(i: ScoutIntel): string[] {
  const lines: string[] = ['Held by: ' + i.holder + (i.zone ? ' · ' + i.zone : '') + (i.castleLevel ? ' · Castle Lv ' + i.castleLevel : '') + '.'];
  lines.push('Garrison: ' + (i.garrison ? (i.garrison.map((g) => (g.approx ? '~' : '') + g.count + ' ' + g.name).join(', ') || 'none') : (i.garrisonTotal !== undefined ? '~' + i.garrisonTotal + ' troops (' + i.garrisonBand + ')' : i.garrisonBand)) + '.');
  if (i.resources) lines.push('Resources: ' + RES_KEYS.map((k) => (i.resourcesApprox ? '~' : '') + i.resources![k] + ' ' + k).join(', ') + '.');
  lines.push('Battle odds: ' + i.odds + '.');
  return lines;
}

/** Called when a scout march arrives. Returns true if handled. */
function resolveMultiplayerScout(s: GameState, m: March, now: number): boolean {
  const w = scoutWorld(s)!;
  const scouter = humanByOwner(w, m.owner);
  if (!scouter) return false;
  // Two lords' scouts can arrive in the same instant: resolve each one from its own lord's point of view.
  if (w.bound !== scouter.userId) {
    const previous = w.bound ?? null;
    switchScoutPerspective(s, scouter.userId);
    try { resolveMultiplayerScout(s, m, now); }
    finally { switchScoutPerspective(s, previous); }
    return true;
  }
  const f = scoutTargetFacts(s, m.targetId);
  const moved = f?.type === 'town' && (m.scoutTargetMoved || f.x !== m.tx || f.y !== m.ty);
  const blocked = f ? mpScoutBlock(s, f.owner) : null;
  if (!f || moved || blocked) {
    const line = !f ? 'The target was no longer there. Your scout is returning without intel.'
      : moved ? 'The castle relocated while your scout was travelling. Your scout is returning without intel.'
      : 'The target is now held by you or an ally. Your scout is returning without intel.';
    addHumanReport(w, scouter, { id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: '🔭 Scout returned without intel', lines: [line] });
    beginReturn(s, m, m.tx, m.ty, now);
    return true;
  }
  if (f.type === 'landmark' || f.type === 'gate' || f.type === 'tower') {
    const lm = landmarksOf(s).find((l) => l.id === m.targetId);
    if (lm) lm.scouted = true;
    const sh = strongholdById(s, m.targetId);
    if (sh) sh.sh.scouted = true;
  }
  const intel = buildScoutIntel(s, m.targetId, now);
  if (intel) {
    const safe = tierLimitedIntel(intel);
    const r: ScoutReport = { id: 'r' + (s.nextId++).toString(36), at: now, kind: 'scout', title: '🔭 Scout report: ' + f.name, lines: scoutLines(safe), scout: safe };
    addHumanReport(w, scouter, r);
    const victim = f.type === 'town' ? humanByOwner(w, f.owner) : undefined;
    if (victim && f.town && victim.userId !== scouter.userId) {
      const known = (f.town.buildings.watchtower ?? 0) >= WATCH_INTEL_LEVELS.attacker;
      if (s.multiplayer) recordPushEvent(s, () => ({ type: 'scouting', owner: victim.userId === w.bound ? 'player' : victim.ownerKey, id: m.id, scouter: scouter.userId === w.bound ? 'player' : scouter.ownerKey, at: now }));
      addHumanReport(w, victim, {
        id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: 'Your castle was scouted',
        lines: [known ? 'Your castle was scouted by ' + scouter.lordName + '.' : 'Your castle was scouted by an unknown scout.'],
      });
    }
  }
  beginReturn(s, m, m.tx, m.ty, now);
  return true;
}

export function resolveScoutArrival(s: GameState, m: March, now: number): boolean {
  if (m.kind !== 'scout') return false;
  if (m.owner !== 'player' && resolveBotScout(s, m, now)) return true;
  if (scoutWorld(s) && resolveMultiplayerScout(s, m, now)) return true;
  const f = scoutTargetFacts(s, m.targetId);
  if (f && (f.type === 'landmark' || f.type === 'gate' || f.type === 'tower')) {
    const lm = landmarksOf(s).find((l) => l.id === m.targetId);
    if (lm) lm.scouted = true;
    const sh = strongholdById(s, m.targetId);
    if (sh) sh.sh.scouted = true;
  }
  if (m.owner === 'player' && f) {
    const intel = buildScoutIntel(s, m.targetId, now);
    if (intel) {
      const r: ScoutReport = { id: 'r' + (s.nextId++).toString(36), at: now, kind: 'scout', title: '🔭 Scout report: ' + f.name, lines: scoutLines(intel), scout: intel };
      s.reports.unshift(r);
      if (s.reports.length > 80) s.reports.length = 80;
    }
  }
  beginReturn(s, m, m.tx, m.ty, now);
  return true;
}

export function isScoutReport(r: Report): r is ScoutReport { return r.kind === 'scout' && !!(r as ScoutReport).scout; }

export const ALLY_RESOURCE_GIFT = 150;

/** Marketplace: send a bundle of resources to an allied lord. */
export function sendAllyResources(s: GameState, botId: string, now: number): string | null {
  const p = playerTown(s);
  if ((p.buildings.marketplace ?? 0) < 1) return 'Build the Marketplace to send resources to allies.';
  if (!isAlly(s, botId)) return 'That lord is not your ally.';
  const t = s.towns.find((x) => x.owner === botId);
  if (!t) return 'Ally not found.';
  for (const k of RES_KEYS) if (p.resources[k] < ALLY_RESOURCE_GIFT) return 'You need ' + ALLY_RESOURCE_GIFT + ' of each resource to send aid.';
  for (const k of RES_KEYS) { p.resources[k] -= ALLY_RESOURCE_GIFT; t.resources[k] += ALLY_RESOURCE_GIFT; }
  void now;
  return null;
}
