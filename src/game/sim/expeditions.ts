import { battleCasualties, CASUALTY_ORDER_TEXT } from './tierCasualties';
import { sortReports } from './reports';
// Hero Expeditions: one real hero activity with troops, replacing the instant Tavern Bounties and Hero Stage Trials.
// Pick a hero and troops, dispatch a timed expedition, and on return the squad fights with the full combat formula.
import type { GameState, Troops, Res, Hero } from './types';
import { UNIT_IDS, UNITS, type UnitId } from '../config/units';
import type { HeroId } from '../config/heroes';
import {
  makeBattleDetail, heroBattleImpact,
  playerTown, heroById, heroBusy, heroBonus, armyPower, t5CombatBonus, rand, troopCount, hospitalCap,
} from './engine';
import { isSiegeUnit, tavernRewardBonusAt } from './city';
import { scoutWorld, switchScoutPerspective } from './multiplayerScout';

export const EXPEDITION_STAGES = 20;
// Local time unit: engine.ts also imports this module, so its MIN may not be initialized yet.
const MIN = 60_000;
export const EXPEDITION_REPEAT_COOLDOWN_MS = 30 * MIN;

export interface ExpeditionStage {
  stage: number;
  name: string;
  enemy: string;
  power: number;
  /** Enemy composition (fractions) so class counters matter. */
  mix: Troops;
  minutes: number;
  xp: number;
  materials: number;
  medals: number;
  speedups: number;
  reward: Partial<Res>;
}

const NAMES: [string, string, Troops][] = [
  ['Bandit Camp', 'Bandit rabble', { militia: 0.7, archer: 0.3 }],
  ['Wolf Den', 'Dire wolves', { militia: 0.5, cavalry: 0.5 }],
  ['Goblin Warren', 'Goblin skirmishers', { archer: 0.7, militia: 0.3 }],
  ['Harpy Cliffs', 'Storm harpies', { archer: 0.6, cavalry: 0.4 }],
  ['Orc Outpost', 'Orc warriors', { militia: 0.8, archer: 0.2 }],
  ['Raider Ford', 'Mounted raiders', { cavalry: 0.8, archer: 0.2 }],
  ['Cultist Shrine', 'Cultist bowmen', { archer: 0.8, militia: 0.2 }],
  ['Ogre Bridge', 'Ogre brutes', { militia: 0.9, cavalry: 0.1 }],
  ['Wyvern Roost', 'Wyvern riders', { cavalry: 0.6, archer: 0.4 }],
  ['Iron Golem Vault', 'Iron golems', { militia: 1 }],
  ['Shadow Legion Camp', 'Shadow legion', { militia: 0.5, archer: 0.3, cavalry: 0.2 }],
  ['Drake Hollow', 'Drake brood', { cavalry: 0.5, militia: 0.5 }],
  ['Titan Gate', 'Titan guardians', { militia: 0.7, archer: 0.3 }],
  ['Ancient Wyrm Lair', 'The Ancient Wyrm', { militia: 0.4, archer: 0.3, cavalry: 0.3 }],
  // Rarer tiers unlocked by Tavern milestones.
  ['Sunken Vault', 'Vault wardens', { militia: 0.6, archer: 0.4 }],
  ['Obsidian Spire', 'Obsidian sentinels', { militia: 0.5, cavalry: 0.5 }],
  ['Storm Giant Hall', 'Storm giants', { militia: 0.8, archer: 0.2 }],
  ['Phoenix Crater', 'Phoenix guardians', { archer: 0.5, cavalry: 0.5 }],
  ['Void Knight Keep', 'Void knights', { cavalry: 0.6, militia: 0.4 }],
  ['Celestial Throne', 'Celestial champions', { militia: 0.4, archer: 0.3, cavalry: 0.3 }],
];

/** Tavern level that unlocks each rarer expedition tier (stages above the original 14). */
export const EXPEDITION_TIER_UNLOCKS: { fromStage: number; tavernLevel: number; name: string }[] = [
  { fromStage: 15, tavernLevel: 10, name: 'Veteran' },
  { fromStage: 17, tavernLevel: 15, name: 'Elite' },
  { fromStage: 19, tavernLevel: 20, name: 'Legendary' },
];
export const EXPEDITION_BASE_STAGES = 14;

export function expeditionTierName(stage: number): string | null {
  let name: string | null = null;
  for (const t of EXPEDITION_TIER_UNLOCKS) if (stage >= t.fromStage) name = t.name;
  return name;
}

export function expeditionTierTavernReq(stage: number): number {
  let req = 1;
  for (const t of EXPEDITION_TIER_UNLOCKS) if (stage >= t.fromStage) req = t.tavernLevel;
  return req;
}

/** Concurrent expedition slots: 1 from Tavern Lv 1, 2 from Lv 10, 3 from Lv 20. */
export function expeditionSlotsAt(level: number): number {
  const l = Math.max(0, level);
  if (l <= 0) return 0;
  return 1 + (l >= 10 ? 1 : 0) + (l >= 20 ? 1 : 0);
}

/** Expedition duration multiplier: 1% shorter per Tavern level after the first, down to 76% at Lv 25. */
export function expeditionDurationMultAt(level: number): number {
  return 1 - 0.01 * Math.max(0, Math.min(25, level) - 1);
}


export const EXPEDITIONS: ExpeditionStage[] = NAMES.map(([name, enemy, mix], i) => {
  const stage = i + 1;
  return {
    stage, name, enemy, mix,
    power: Math.round(60 * Math.pow(1.42, i)),
    minutes: Math.min(15, 2 + i),
    xp: 30 + 25 * i,
    materials: 2 + i + (stage > EXPEDITION_BASE_STAGES ? 2 * (stage - EXPEDITION_BASE_STAGES) : 0),
    medals: 1 + Math.floor(i / 4) + (stage > EXPEDITION_BASE_STAGES ? Math.ceil((stage - EXPEDITION_BASE_STAGES) / 2) : 0),
    speedups: 5 + 3 * i,
    reward: { food: 150 * stage, wood: 120 * stage, stone: 80 * stage, gold: 30 * stage },
  };
});

export interface ActiveExpedition {
  stage: number;
  heroId: HeroId;
  troops: Troops;
  startedAt: number;
  endsAt: number;
}

export interface ExpeditionState {
  /** Highest stage cleared (0 = none). */
  cleared: number;
  active: ActiveExpedition | null;
  /** All expeditions underway (concurrent slots). Older saves only have the single active slot. */
  actives?: ActiveExpedition[];
  /** When each cleared stage may be repeated. */
  repeatReadyAt: number[];
}

/** Expeditions underway, reading both the new list and the legacy single slot. */
export function activeExpeditions(e: ExpeditionState | undefined | null): ActiveExpedition[] {
  if (!e) return [];
  if (Array.isArray(e.actives)) return e.actives;
  return e.active ? [e.active] : [];
}

function setActiveExpeditions(e: ExpeditionState, list: ActiveExpedition[]): void {
  e.actives = list;
  e.active = list[0] ?? null;
}

declare module './types' {
  interface CityFeatures {
    /** Hero Expeditions (absent in saves made before expeditions replaced bounties and trials). */
    expedition?: ExpeditionState;
  }
  interface Hero {
    /** Hero is away on a Hero Expedition. */
  }
}

export function expeditionState(s: GameState): ExpeditionState {
  s.city ??= { bountyReadyAt: [0, 0, 0], trialsCleared: 0, trialDailyAt: [0, 0, 0, 0, 0] };
  const c = s.city;
  if (!c.expedition) {
    // Migrate old Hero Stage Trial progress (5 trials map onto the first stages).
    c.expedition = { cleared: Math.min(EXPEDITION_STAGES, c.trialsCleared ?? 0), active: null, repeatReadyAt: Array.from({ length: EXPEDITION_STAGES }, () => 0) };
  }
  normalizeExpeditionCooldowns(s);
  return c.expedition!;
}

const validCooldown = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Repair cooldowns saved as NaN (null in JSON) by older versions, using the player's latest victory report. */
export function normalizeExpeditionCooldowns(s: Pick<GameState, 'city' | 'reports'>): void {
  const e = s.city?.expedition;
  if (!e) return;
  if (!Array.isArray(e.actives)) e.actives = e.active ? [e.active] : [];
  else if (e.active && !e.actives.length) e.actives = [e.active];
  e.active = e.actives[0] ?? null;
  const arr = e.repeatReadyAt;
  if (Array.isArray(arr) && arr.length === EXPEDITION_STAGES && Array.from(arr).every(validCooldown)) return;
  if (Array.isArray(arr) && arr.length < EXPEDITION_STAGES && arr.length >= EXPEDITION_BASE_STAGES && Array.from(arr).every(validCooldown)) {
    e.repeatReadyAt = Array.from({ length: EXPEDITION_STAGES }, (_, i) => (i < arr.length ? arr[i] : 0));
    return;
  }
  const recovered = Array.from({ length: EXPEDITION_STAGES }, () => 0);
  for (const r of s.reports ?? []) {
    if (!r?.title?.startsWith('Expedition Victory:') || !Number.isFinite(r.at)) continue;
    const match = /^Stage (\d+): /.exec(r.lines?.[0] ?? '');
    const i = match ? Number(match[1]) - 1 : -1;
    if (i >= 0 && i < EXPEDITION_STAGES) recovered[i] = Math.max(recovered[i], r.at + EXPEDITION_REPEAT_COOLDOWN_MS);
  }
  e.repeatReadyAt = Array.from({ length: EXPEDITION_STAGES }, (_, i) => {
    const v = Array.isArray(arr) ? arr[i] : undefined;
    return validCooldown(v) ? v : recovered[i];
  });
}

export function expeditionHeroBusy(s: GameState, heroId: HeroId): boolean {
  return activeExpeditions(s.city?.expedition).some((a) => a.heroId === heroId);
}

function enemyTroops(st: ExpeditionStage): Troops {
  // Convert power into a troop mix using militia-equivalent stats.
  const out: Troops = {};
  for (const u of UNIT_IDS) {
    const f = st.mix[u] ?? 0;
    if (f > 0) out[u] = Math.max(1, Math.round((st.power * f) / Math.max(1, UNITS[u].defense)));
  }
  return out;
}

export function expeditionEnemyPower(st: ExpeditionStage): number {
  return Math.round(armyPower(enemyTroops(st), 'defense', 0));
}

/** Expected squad power for an expedition (hero, all gear slots, skills, research, counters). */
export function expeditionSquadPower(s: GameState, stage: number, troops: Troops, heroId: HeroId | null): number {
  const st = EXPEDITIONS[stage - 1];
  const p = playerTown(s);
  const hero = heroById(s, heroId);
  const hb = heroBonus(hero, s);
  const enemy = st ? enemyTroops(st) : undefined;
  return armyPower(troops, 'attack', hb.attack + hb.hunt * 0.5, hb.siege, p.research, enemy, hb.classAttack, t5CombatBonus(p));
}

export function expeditionDurationMs(s: GameState, st: ExpeditionStage): number {
  return Math.round(st.minutes * MIN * expeditionDurationMultAt(playerTown(s).buildings.tavern ?? 0));
}

export function expeditionBlockReason(s: GameState): string | null {
  const p = playerTown(s);
  if ((p.buildings.tavern ?? 0) <= 0) return 'Build the Tavern to send Hero Expeditions.';
  return null;
}

export function startExpedition(s: GameState, stage: number, heroId: HeroId | null, troops: Troops, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const why = expeditionBlockReason(s);
  if (why) return why;
  const st = EXPEDITIONS[stage - 1];
  if (!st) return 'Unknown expedition stage.';
  const e = expeditionState(s);
  const underway = activeExpeditions(e);
  const slots = expeditionSlotsAt(playerTown(s).buildings.tavern ?? 0);
  if (underway.length >= slots) return slots <= 1 ? 'An expedition is already underway.' : 'All ' + slots + ' expedition slots are in use.';
  if (underway.some((a) => a.stage === stage)) return 'An expedition to this stage is already underway.';
  if (stage > e.cleared + 1) return 'Clear Stage ' + (stage - 1) + ' first.';
  const tierReq = expeditionTierTavernReq(stage);
  if ((playerTown(s).buildings.tavern ?? 0) < tierReq) return 'Stage ' + stage + ' needs Tavern Lv ' + tierReq + '.';
  if (stage <= e.cleared && (e.repeatReadyAt[stage - 1] ?? 0) > now) return 'This stage can be repeated later.';
  const hero = heroById(s, heroId);
  if (!hero || !hero.unlocked) return 'Choose an unlocked hero to lead the expedition.';
  if (heroBusy(s, 'player', hero.id)) return 'That hero is busy.';
  const p = playerTown(s);
  let total = 0;
  const send: Troops = {};
  for (const key of Object.keys(troops ?? {})) {
    const n = (troops as Record<string, unknown>)[key];
    if (!(UNIT_IDS as readonly string[]).includes(key)) return 'Unknown troop type.';
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) return 'Troop counts must be whole numbers.';
    if (n > (p.troops[key as UnitId] ?? 0)) return 'Not enough ' + UNITS[key as UnitId].name + ' in your castle.';
    if (n > 0) send[key as UnitId] = n;
    total += n;
  }
  if (total <= 0) return 'Send at least one troop with your hero.';
  for (const u of UNIT_IDS) if (send[u]) p.troops[u] = (p.troops[u] ?? 0) - send[u]!;
  setActiveExpeditions(e, [...underway, { stage, heroId: hero.id, troops: send, startedAt: now, endsAt: now + expeditionDurationMs(s, st) }]);
  s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: 'Expedition departed: ' + st.name, lines: ['Stage ' + stage + ' · returns in about ' + st.minutes + ' minutes.'] });
  return null;
}

/** Best Squad: strongest free hero plus troops, preferring units that counter the stage's enemy mix. */
export function bestExpeditionSquad(s: GameState, stage: number): { heroId: HeroId | null; troops: Troops } {
  const p = playerTown(s);
  const troops: Troops = {};
  for (const u of UNIT_IDS) if ((p.troops[u] ?? 0) > 0 && !isSiegeUnit(u)) troops[u] = p.troops[u];
  if (!troopCount(troops)) for (const u of UNIT_IDS) if ((p.troops[u] ?? 0) > 0) troops[u] = p.troops[u];
  let heroId: HeroId | null = null;
  let best = -1;
  for (const h of s.heroes.filter((x) => x.unlocked && !heroBusy(s, 'player', x.id))) {
    const pw = expeditionSquadPower(s, stage, troops, h.id);
    if (pw > best) { best = pw; heroId = h.id; }
  }
  // Trim to roughly 1.3x the enemy power when possible, keeping counter units first.
  const target = expeditionEnemyPower(EXPEDITIONS[stage - 1] ?? EXPEDITIONS[0]) * 1.3;
  const order = UNIT_IDS.filter((u) => (troops[u] ?? 0) > 0).sort((a, b) => expeditionSquadPower(s, stage, { [b]: 1 }, heroId) - expeditionSquadPower(s, stage, { [a]: 1 }, heroId));
  const pick: Troops = {};
  for (const u of order) {
    const avail = troops[u] ?? 0;
    for (let n = 1; n <= avail; n++) {
      pick[u] = n;
      if (expeditionSquadPower(s, stage, pick, heroId) >= target) break;
    }
    if (expeditionSquadPower(s, stage, pick, heroId) >= target) break;
  }
  return { heroId, troops: pick };
}

export interface ExpeditionHooks { grantXp: (s: GameState, h: Hero | undefined, xp: number) => string[]; detail?: unknown }


/** Rewards an expedition actually pays: half on a repeat, then the Tavern bonus (+4% per Tavern level). */
export function expeditionRewards(s: GameState, stage: number, repeat: boolean) {
  const st = EXPEDITIONS[stage - 1];
  const share = (repeat ? 0.5 : 1) * (1 + tavernRewardBonusAt(playerTown(s).buildings.tavern ?? 0));
  const reward: Partial<Res> = {};
  for (const k of ['food', 'wood', 'stone', 'gold'] as (keyof Res)[]) reward[k] = Math.round((st.reward[k] ?? 0) * share);
  return {
    xp: Math.round(st.xp * share),
    materials: Math.max(1, Math.round(st.materials * share)),
    medals: Math.max(repeat ? 0 : 1, Math.round(st.medals * share)),
    speedups: Math.round(st.speedups * share),
    reward,
    tavernBonus: tavernRewardBonusAt(playerTown(s).buildings.tavern ?? 0),
  };
}

/** Resolve finished expeditions. Called from processEvents. */
export function processExpeditions(s: GameState, now: number, grantXp: (s: GameState, h: Hero | undefined, xp: number) => string[]) {
  const e = s.city?.expedition;
  if (!e) return;
  normalizeExpeditionCooldowns(s);
  const due = activeExpeditions(e).filter((x) => x.endsAt <= now).sort((x, y) => x.endsAt - y.endsAt);
  for (const a of due) {
  setActiveExpeditions(e, activeExpeditions(e).filter((x) => x !== a));
  const st = EXPEDITIONS[a.stage - 1];
  const p = playerTown(s);
  const hero = heroById(s, a.heroId);
  const enemy = enemyTroops(st);
  const ap = expeditionSquadPower(s, a.stage, a.troops, a.heroId) * (0.92 + rand(s) * 0.16);
  const dp = Math.max(1, armyPower(enemy, 'defense', 0, 0, undefined, a.troops) * (0.92 + rand(s) * 0.16));
  const win = ap > dp;
  const ratio = ap / dp;
  const lossFrac = win ? Math.max(0.03, Math.min(0.5, 0.3 / Math.max(0.2, ratio))) : Math.max(0.35, Math.min(0.8, 0.4 + 0.2 / Math.max(0.2, ratio)));
  const lines: string[] = ['Stage ' + st.stage + ': ' + st.name + ' · squad power ' + Math.round(ap) + ' vs ' + st.enemy + ' ' + Math.round(dp) + '.'];
  const losses: Troops = {};
  const woundedByUnit: Troops = {};
  const initialHero = hero ? heroBattleImpact(s, hero, { side: 'attacker', mode: 'attack', troops: a.troops, enemy, research: p.research, mine: true }) : null;
  let wounded = 0;
  const expeditionLosses = battleCasualties(a.troops, lossFrac);
  const repeat = a.stage <= e.cleared;
  let room = Math.max(0, hospitalCap(p) - troopCount(p.wounded) - p.healQueue.reduce((x, j) => x + troopCount(j.troops), 0));
  for (const u of UNIT_IDS) {
    const n = a.troops[u] ?? 0;
    if (!n) continue;
    const l = expeditionLosses[u] ?? 0;
    if (l > 0) losses[u] = l;
    // Expedition losses are wounded and go to the Hospital (overflow beyond its beds is lost).
    const w = Math.min(room, win ? l : Math.round(l * 0.75));
    room -= w;
    if (w > 0) p.wounded[u] = (p.wounded[u] ?? 0) + w;
    if (w > 0) woundedByUnit[u] = w;
    wounded += w;
    const back = n - l;
    if (back > 0) p.troops[u] = (p.troops[u] ?? 0) + back;
  }
  lines.push(CASUALTY_ORDER_TEXT);
  lines.push('Squad losses: ' + (UNIT_IDS.filter((u) => losses[u]).map((u) => losses[u] + ' ' + UNITS[u].name).join(', ') || 'none') + ' (' + wounded + ' wounded sent to the Hospital).');
  if (win) {
    const paid = expeditionRewards(s, a.stage, repeat);
    const xp = paid.xp;
    const mats = paid.materials;
    const medals = paid.medals;
    const sp = paid.speedups;
    s.materials += mats;
    s.medals += medals;
    s.speedups += sp;
    for (const k of ['food', 'wood', 'stone', 'gold'] as (keyof Res)[]) p.resources[k] += paid.reward[k] ?? 0;
    lines.push(...grantXp(s, hero, xp));
    lines.push((repeat ? 'Repeat reward: ' : 'Victory: ') + '+' + xp + ' hero XP, +' + mats + ' forging materials, +' + medals + ' medals, +' + sp + ' speedup minutes.');
    if (!repeat) e.cleared = a.stage;
    e.repeatReadyAt[a.stage - 1] = now + EXPEDITION_REPEAT_COOLDOWN_MS;
  } else {
    lines.push('The expedition was driven back. Train more troops, upgrade gear across all six slots, or pick units that counter the enemy.');
  }
  const reward: Partial<Res> = win ? expeditionRewards(s, a.stage, repeat).reward : {};
  const expeditionLoot: Res = { food: reward.food ?? 0, wood: reward.wood ?? 0, stone: reward.stone ?? 0, gold: reward.gold ?? 0 };
  const expeditionDetail = makeBattleDetail({
    battle: 'attack',
    attacker: { name: p.name, power: ap, troops: a.troops, losses, wounded: woundedByUnit },
    defender: { name: st.enemy, power: dp, troops: enemy, losses: {}, wounded: {} },
    playerSide: 'attacker', heroes: [initialHero],
    notes: ['Expedition: enemy casualties are not tracked.'],
  });
  expeditionDetail.loot = expeditionLoot;
  const lootText = (['food','wood','stone','gold'] as const).filter((k) => expeditionLoot[k] > 0).map((k) => expeditionLoot[k].toLocaleString('en-US') + ' ' + k).join(', ');
  lines.push('Loot: ' + (lootText || 'none') + '.');
  s.reports.unshift({ battleDetail: expeditionDetail, id: 'r' + (s.nextId++).toString(36), at: now, kind: 'battle', title: (win ? 'Expedition Victory: ' : 'Expedition Defeat: ') + st.name, lines, win });
  if (s.reports.length > 200) { sortReports(s.reports); s.reports.length = 200; }
  }
}

/** Multiplayer: the shared world usually runs as the first lord, so resolve every other lord's expedition as that lord. */
export function processOtherExpeditions(s: GameState, now: number, grantXp: (s: GameState, h: Hero | undefined, xp: number) => string[]) {
  const w = scoutWorld(s);
  if (!w) return;
  for (const id of Object.keys(w.players)) {
    if (w.bound === id) continue;
    const active = activeExpeditions(w.players[id].city?.expedition);
    if (!active.some((x) => x.endsAt <= now)) continue;
    const previous = w.bound ?? null;
    switchScoutPerspective(s, id);
    try { processExpeditions(s, now, grantXp); }
    finally { switchScoutPerspective(s, previous); }
  }
}

export function nextMultiplayerExpedition(s: GameState, from: number, next: number): number {
  const w = scoutWorld(s);
  if (!w) {
    for (const a of activeExpeditions(s.city?.expedition)) if (a.endsAt > from && a.endsAt < next) next = a.endsAt;
    return next;
  }
  for (const id of Object.keys(w.players)) {
    const p = w.players[id];
    for (const a of activeExpeditions((w.bound === id ? s.city : p.city)?.expedition)) if (a.endsAt > from && a.endsAt < next) next = a.endsAt;
  }
  return next;
}

export function unboundExpeditionHeroBusy(s: GameState, owner: string, heroId: HeroId): boolean {
  const w = scoutWorld(s);
  if (!w) return false;
  for (const p of Object.values(w.players)) {
    if (p.ownerKey === owner) return w.bound !== p.userId && activeExpeditions(p.city?.expedition).some((a) => a.heroId === heroId);
  }
  return false;
}

/** True when an expedition can be dispatched right now (for the city nudge). */
export function expeditionReady(s: GameState, now: number): boolean {
  if (expeditionBlockReason(s)) return false;
  const e = expeditionState(s);
  const underway = activeExpeditions(e);
  if (underway.length >= expeditionSlotsAt(playerTown(s).buildings.tavern ?? 0)) return false;
  if (!s.heroes.some((h) => h.unlocked && !heroBusy(s, 'player', h.id))) return false;
  const tavern = playerTown(s).buildings.tavern ?? 0;
  const open = (stage: number) => !underway.some((a) => a.stage === stage) && expeditionTierTavernReq(stage) <= tavern;
  if (e.cleared < EXPEDITION_STAGES && open(e.cleared + 1)) return true;
  return e.repeatReadyAt.some((t, i) => i <= e.cleared && t <= now && open(i + 1));
}
