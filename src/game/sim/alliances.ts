import { scoutWorld, switchScoutPerspective } from './multiplayerScout';
import { targetPresenceAllowed, requestRoutineQuickLogin, routineCanHelpAlliance, botInactive } from './botRoutine';
import { battleCasualties, retreatSurvivors, tierCasualties, CASUALTY_ORDER_TEXT } from './tierCasualties';
import { joinMoveAlliance } from './allianceJoinMove';
import { clearAllianceGeneral } from './allianceGenerals';
import { rallyLimitReason } from './rallyLimits';
import { sortReports } from './reports';
import { holdingAllianceKey, holdsForLord } from './kingdom';
import { attachHoldingToAlliance } from './allianceHoldings';
import { territoryAssaultBlock, embassyRallyMarchMult } from './territory';
import { rallyRoom, splitEmbassyTroops } from './embassy';
import { botJoinCastleRally, botWithdrawFromHumanRally } from './botTactics';
import { joinHumanRallyAfterScout, diplomacyQuickTurn, diplomacyStartRallyTurn } from './diplomacy';
import { hospitalize, troopsDiff, sumTroops, mergeTroops, capTroops } from './wounds';
import { arriveHumanAllyRallyJoin } from './mpAlliance';
import { foreignAidAt, foreignAidTroops, unboundHostGarrison, applyForeignLosses, sharedInviteBlock } from './mpReinforce';
// AI Alliances, Embassy diplomacy, reinforcements and coordinated rallies.
// Pure TypeScript. Bot sleep schedules, active hours and personalities are read here only to decide
// WHEN an allied lord answers; nothing in this module ever writes them into reports, alerts or UI text.
import { invalidateHoldingIntel } from './intelInvalidation';
import { recordPushEvent } from './pushShared';
import type { GameState, March, Troops, Res, Town, Landmark, Report, BattleDetail } from './types';
import type {
  AllianceState, DiploRecord, Standing, Rally, RallyTargetType, EmbassyGarrison, PlayerAid, AllianceAlert,
} from './allianceTypes';
import { UNIT_IDS, UNITS } from '../config/units';
import { MARCH } from '../config/world';
import type { HeroId } from '../config/heroes';
import { embassyGarrisonCap, watchtowerDefenseBonus, embassyAllySlots } from './city';
export { embassyAllySlots };
import { researchCityDefenseBonus } from '../config/research';
import { pathLength } from './pathing';
import { landmarksOf, landmarkDef, landmarkDefenders } from './landmarks';
import { royalBuffsFor } from './royal';
import { canGuardVassal } from './vassals';
import { structureById, resolveStructureAttack } from './territory';
import { noteChapterEvent } from './chapters';
import { siegeAttackBonus, warehouseProtection, wallsDefenseAt } from './city';
import { strikeWall, wallHitLines, type WallHit } from './wallDurability';
import {
  diplomacyValidatePlayer, diplomacyAllowsBotTarget, diplomacyBlocksArrival, diplomacyOnArrive, diplomacyBotTurn,
  diplomacyProcess, diplomacyNextEvent, playerNapBlock, noteHoldingCaptured, migrateDiplomacy, recordDiplomaticConflict,
} from './diplomacy';
import { strongholdById, strongholdDefenders, strongholdDefensePower, heldBySameAlliance, holderLabelOf, crossZoneBlock, computeMarchPathForState, palaceLockReason, rallyPrepMult, accruePoints, palaceTowerBonus, GRAND_PALACE_ID, allianceKeyOf, allianceNameOf } from './kingdom';
import {
  rand, playerTown, townOf, townById, troopCount, troopPop, startMarch, travelMs, marchHero, heroBonus, heroBusy, makeBattleDetail, heroBattleImpact,
  armyAttackPower, armyDefensePower, cityDefenseBonus, huntBasePower, HUNT_ROLL_MIN, HUNT_ROLL_SPAN,
  botIsAsleep, isSleepHour, zeroRes, landmarkBuffs,
  allianceHooks, type AllianceHooks,
  armyPower, territoryDefenseBonus, vassalGuardTroops, tacticalCounterLines,
} from './engine';

const MIN = 60_000;
export const DEFAULT_ALLIANCE_NAME = 'Crown Vanguard';
export const DEFAULT_ALLIANCE_TAG = 'CRW';
export const FRIENDLY_TRUST = 60;
export const HOSTILE_TRUST = 30;
export const GIFT_COOLDOWN_MS = 10 * MIN;
export const GIFT_TRUST = 8;
export const GIFT_COST: Res = { food: 300, wood: 200, stone: 100, gold: 50 };
export const REINFORCE_CALL_COOLDOWN_MS = 10 * MIN;
export const REINFORCE_CALL_WINDOW_MS = 60 * MIN;
export const EMBASSY_STAY_MS = 45 * MIN;
export const RALLY_PREP_OPTIONS = [2, 5] as const;
export const RALLY_MIN_MONSTER_LEVEL = 5;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const uid = (s: GameState, p: string) => p + (s.nextId++).toString(36);
const rint = (s: GameState, a: number, b: number) => a + Math.floor(rand(s) * (b - a + 1));
const RES_KEYS: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];

function addT(a: Troops, b: Troops, sign = 1) {
  for (const u of UNIT_IDS) { const v = (a[u] ?? 0) + sign * (b[u] ?? 0); if (v > 0) a[u] = v; else delete a[u]; }
}
function copyT(t: Troops): Troops { const o: Troops = {}; for (const u of UNIT_IDS) if ((t[u] ?? 0) > 0) o[u] = t[u]; return o; }
function troopList(t: Troops): string {
  const parts = UNIT_IDS.filter((u) => (t[u] ?? 0) > 0).map((u) => u + '');
  const named = UNIT_IDS.filter((u) => (t[u] ?? 0) > 0).map((u) => String(t[u]) + ' ' + UNITS[u].name);
  void parts;
  return named.length ? named.join(', ') : 'none';
}
function resList(r: Partial<Res>): string {
  const parts = RES_KEYS.filter((k) => (r[k] ?? 0) > 0).map((k) => String(Math.floor(r[k]!)) + ' ' + k);
  return parts.length ? parts.join(', ') : 'nothing';
}
function report(s: GameState, kind: Report['kind'], title: string, lines: string[], at: number, win?: boolean): Report {
  const r: Report = { id: uid(s, 'r'), at, kind, title, lines: kind === 'battle' && !lines.includes(CASUALTY_ORDER_TEXT) ? [...lines.filter((l) => l !== ''), CASUALTY_ORDER_TEXT] : lines.filter((l) => l !== ''), win };
  s.reports.unshift(r);
  if (s.reports.length > 80) { sortReports(s.reports); s.reports.length = 80; }
  return r;
}
const lordName = (s: GameState, owner: string) => (owner === 'player' ? 'You' : townOf(s, owner)?.name ?? 'A lord');
const goHome = (s: GameState, m: March, x: number, y: number, now: number) => allianceHooks.current!.beginReturn(s, m, x, y, now);

// ---------- state ----------
/** Starting trust per bot index: three lords open Friendly, two Neutral, the rest wary. */
const START_TRUST = [64, 62, 66, 45, 40, 22, 18];

export function freshAlliance(s: GameState): AllianceState {
  return {
    founded: false, name: DEFAULT_ALLIANCE_NAME, tag: DEFAULT_ALLIANCE_TAG, members: [],
    diplo: s.bots.map((b, i) => ({ botId: b.id, trust: START_TRUST[i % START_TRUST.length], giftReadyAt: 0, gifts: 0 })),
    embassyGarrison: [], playerAid: [], reinforceReadyAt: 0, call: null, rallies: [], alerts: [],
  };
}

export function allianceOf(s: GameState): AllianceState {
  if (!s.alliance) s.alliance = freshAlliance(s);
  return s.alliance;
}

export function migrateAlliances(s: GameState): boolean {
  if (!s.alliance || typeof s.alliance !== 'object') { s.alliance = freshAlliance(s); return true; }
  let changed = false;
  const a = s.alliance;
  const d = freshAlliance(s);
  for (const k of ['members', 'diplo', 'embassyGarrison', 'playerAid', 'rallies', 'alerts'] as const) {
    if (!Array.isArray(a[k])) { (a as unknown as Record<string, unknown>)[k] = d[k]; changed = true; }
  }
  if (typeof a.founded !== 'boolean') { a.founded = false; changed = true; }
  if (typeof a.name !== 'string' || !a.name.trim()) { a.name = DEFAULT_ALLIANCE_NAME; changed = true; }
  if (typeof a.tag !== 'string' || !/^[A-Z]{3}$/.test(a.tag)) { a.tag = DEFAULT_ALLIANCE_TAG; changed = true; }
  if (typeof a.reinforceReadyAt !== 'number') { a.reinforceReadyAt = 0; changed = true; }
  if (a.call === undefined) { a.call = null; changed = true; }
  const botIds = new Set(s.bots.map((b) => b.id));
  for (const id of botIds) if (!a.diplo.some((r) => r.botId === id)) { a.diplo.push({ botId: id, trust: 40, giftReadyAt: 0, gifts: 0 }); changed = true; }
  const before = a.members.length;
  a.diplo = a.diplo.filter((r) => botIds.has(r.botId));
  a.members = a.members.filter((m) => botIds.has(m));
  if (a.members.length !== before) changed = true;
  for (const r of a.rallies) { if (!Array.isArray(r.joined)) r.joined = []; if (!Array.isArray(r.handled)) r.handled = []; }
  if (migrateDiplomacy(s)) changed = true;
  return changed;
}

export function embassyLevel(s: GameState): number { return playerTown(s).buildings.embassy ?? 0; }

export function standingOf(trust: number): Standing {
  return trust >= FRIENDLY_TRUST ? 'Friendly' : trust < HOSTILE_TRUST ? 'Hostile' : 'Neutral';
}

export function diploOf(s: GameState, botId: string): DiploRecord {
  const a = allianceOf(s);
  let r = a.diplo.find((d) => d.botId === botId);
  if (!r) { r = { botId, trust: 40, giftReadyAt: 0, gifts: 0 }; a.diplo.push(r); }
  return r;
}

export function isAlly(s: GameState, botId: string | null | undefined): boolean {
  return !!botId && botId !== 'player' && !!s.alliance && s.alliance.members.includes(botId);
}

/** True when an ally of the player holds this landmark. */
export function landmarkHeldByAlly(s: GameState, lm: Landmark): boolean {
  return lm.owner !== null && lm.owner !== 'player' && holdingAllianceKey(s, lm) === 'player' && !!s.alliance?.founded;
}

export function allianceTag(s: GameState): string | null {
  return s.alliance?.founded ? s.alliance.tag : null;
}

function adjustTrust(s: GameState, botId: string, delta: number) {
  const r = diploOf(s, botId);
  r.trust = clamp(r.trust + delta, 0, 100);
}

// ---------- diplomacy commands ----------
function cleanName(name: string): string { return name.replace(/\s+/g, ' ').trim().slice(0, 24); }
function cleanTag(tag: string): string { return tag.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 3); }

export function createAlliance(s: GameState, name = DEFAULT_ALLIANCE_NAME, tag = DEFAULT_ALLIANCE_TAG, now = s.lastTick): string | null {
  const a = allianceOf(s);
  if (embassyLevel(s) < 1) return 'Construct the Embassy to found an alliance.';
  if (a.founded) return 'Your alliance is already founded.';
  const n = cleanName(name) || DEFAULT_ALLIANCE_NAME;
  const t = cleanTag(tag) || DEFAULT_ALLIANCE_TAG;
  if (t.length !== 3) return 'The alliance tag must be 3 letters.';
  a.founded = true; a.name = n; a.tag = t;
  const lvl = embassyLevel(s);
  report(s, 'info', 'Alliance founded: [' + t + '] ' + n, ['Send gifts to build trust with neighbouring lords, then invite Friendly lords to join.', 'Embassy Lv ' + lvl + ' can host ' + embassyAllySlots(lvl, s) + (embassyAllySlots(lvl, s) === 1 ? ' allied lord' : ' allied lords') + ' and garrison ' + embassyGarrisonCap(lvl) + ' reinforcement population.'], now);
  return null;
}

export function renameAlliance(s: GameState, name: string, tag: string): string | null {
  const a = allianceOf(s);
  if (!a.founded) return 'Found your alliance first.';
  const n = cleanName(name);
  const t = cleanTag(tag);
  if (!n) return 'Enter an alliance name.';
  if (t.length !== 3) return 'The alliance tag must be 3 letters.';
  a.name = n; a.tag = t;
  return null;
}

export function sendGift(s: GameState, botId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  if (embassyLevel(s) < 1) return 'Construct the Embassy to send diplomatic gifts.';
  const bt = townOf(s, botId);
  if (!bt || botId === 'player') return 'Lord not found.';
  const r = diploOf(s, botId);
  if (now < r.giftReadyAt) return 'Your envoys are still returning. Try again soon.';
  const p = playerTown(s);
  for (const k of RES_KEYS) if (p.resources[k] < GIFT_COST[k]) return 'Not enough resources for a gift (' + resList(GIFT_COST) + ').';
  for (const k of RES_KEYS) { p.resources[k] -= GIFT_COST[k]; bt.resources[k] += GIFT_COST[k]; }
  const before = standingOf(r.trust);
  const prev = Math.round(r.trust);
  adjustTrust(s, botId, GIFT_TRUST);
  r.giftReadyAt = now + GIFT_COOLDOWN_MS;
  r.gifts++;
  const after = standingOf(r.trust);
  report(s, 'info', 'Gift sent to ' + bt.name, ['Your envoys delivered ' + resList(GIFT_COST) + '.', 'Trust ' + prev + ' → ' + Math.round(r.trust) + ' (' + after + ').', before !== 'Friendly' && after === 'Friendly' ? bt.name + ' is now Friendly and may accept an alliance invitation.' : ''], now);
  return null;
}

/** Marketplace trades are a private city matter and no longer change diplomatic trust (kept for save/API compatibility). */
export function noteTrade(_s: GameState) {
  // Intentionally does nothing.
}

export function inviteBlockReason(s: GameState, botId: string): string | null {
  const a = allianceOf(s);
  if (embassyLevel(s) < 1) return 'Construct the Embassy first.';
  if (!a.founded) return 'Found your alliance first.';
  if (a.members.includes(botId)) return 'Already an ally.';
  if (pendingInvite(s, botId)) return 'Invitation already sent.';
  if (s.multiplayer) { const shared = sharedInviteBlock(s); if (shared) return shared; }
  const slots = embassyAllySlots(embassyLevel(s), s);
  if (a.members.length >= slots) return 'Your alliance is full (' + (slots + 1) + ' lords, leader included).';
  const st = standingOf(diploOf(s, botId).trust);
  if (st !== 'Friendly') return st === 'Hostile' ? 'This lord is Hostile. Send gifts to build trust.' : 'This lord is Neutral. Build trust to Friendly first.';
  return null;
}

export function inviteToAlliance(s: GameState, botId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const why = inviteBlockReason(s, botId);
  if (why) return why;
  if (!townOf(s, botId) || !s.bots.some((b) => b.id === botId)) return 'Lord not found.';
  const key = relationAllianceOf(s, 'player');
  if (!key) return 'Found your alliance first.';
  queueBotInvite(s, botId, key, 'player', now, 'human');
  return null;
}

function removeAlly(s: GameState, botId: string, now: number, why: string) {
  const a = allianceOf(s);
  if (!a.members.includes(botId)) return;
  a.members = a.members.filter((m) => m !== botId);
  const leftTown = s.towns.find((x) => x.owner === botId);
  if (leftTown?.allianceJoinMove?.available && joinMoveAlliance(s, botId) !== leftTown.allianceJoinMove.alliance) leftTown.allianceJoinMove.available = false;
  clearAllianceGeneral(s, botId);
  for (const g of a.embassyGarrison.filter((g) => g.from === botId)) sendGarrisonHome(s, g, now);
  for (const aid of a.playerAid.filter((x) => x.ally === botId)) returnPlayerAid(s, aid, now);
  for (const m of s.marches) if (m.owner === botId && (m.allianceRole === 'rallyJoin' || m.allianceRole === 'embassy') && m.phase === 'outbound') {
    const f = clamp((now - m.departAt) / Math.max(1, m.arriveAt - m.departAt), 0, 1);
    goHome(s, m, m.sx + (m.tx - m.sx) * f, m.sy + (m.ty - m.sy) * f, now);
  }
  for (const r of a.rallies) {
    const j = r.joined.find((x) => x.owner === botId);
    if (j && r.phase === 'prep') { sendTroopsHomeMarch(s, botId, playerTown(s), j.troops, now, 'Rally contingent returning'); r.joined = r.joined.filter((x) => x !== j); }
  }
  report(s, 'info', lordName(s, botId) + ' left [' + a.tag + ']', [why], now);
}

export function dismissAlly(s: GameState, botId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  if (!isAlly(s, botId)) return 'That lord is not in your alliance.';
  removeAlly(s, botId, now, 'You dismissed this lord from your alliance.');
  return null;
}

export function leaveAlliance(s: GameState, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const a = allianceOf(s);
  if (!a.founded) return 'You have no alliance.';
  if (!s.multiplayer) forgetAllianceWars(s, 'player', now);
  for (const m of [...a.members]) removeAlly(s, m, now, 'The alliance was disbanded.');
  for (const r of [...a.rallies]) if (r.phase === 'prep') cancelRally(s, r.id, now);
  a.founded = false;
  delete a.generals;
  a.call = null;
  return null;
}

/** Player attacked a lord (castle or its landmark): trust drops, alliance breaks. */
function onPlayerAggression(s: GameState, botId: string | null, now: number) {
  if (!botId || botId === 'player') return;
  const wasAlly = isAlly(s, botId);
  adjustTrust(s, botId, wasAlly ? -45 : -22);
  if (wasAlly) removeAlly(s, botId, now, 'You attacked ' + lordName(s, botId) + ', breaking the alliance.');
}

/** Player struck a common enemy: allies think better of the player. */
function onCommonEnemy(s: GameState, enemy: string | null) {
  if (!enemy || enemy === 'player' || !s.alliance) return;
  for (const d of s.alliance.diplo) {
    if (d.botId === enemy) continue;
    d.trust = clamp(d.trust + (s.alliance.members.includes(d.botId) ? 3 : 1), 0, 100);
  }
}

// ---------- garrisons ----------
export function embassyGarrisonPop(s: GameState): number {
  return (s.alliance?.embassyGarrison ?? []).reduce((a, g) => a + troopPop(g.troops), 0);
}
export function embassyGarrisonTroops(s: GameState): Troops {
  const out: Troops = {};
  for (const g of s.alliance?.embassyGarrison ?? []) addT(out, g.troops);
  return out;
}
export function playerAidAt(s: GameState, targetId: string): PlayerAid[] {
  return (s.alliance?.playerAid ?? []).filter((x) => x.targetId === targetId);
}
function playerAidTroops(s: GameState, targetId: string): Troops {
  const out: Troops = {};
  for (const x of playerAidAt(s, targetId)) addT(out, x.troops);
  return out;
}

function sendTroopsHomeMarch(s: GameState, owner: string, from: { x: number; y: number }, troops: Troops, now: number, label: string) {
  const home = townOf(s, owner);
  if (!home || troopCount(troops) === 0) return;
  const m: March = {
    id: uid(s, 'x'), owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
    sx: from.x, sy: from.y, tx: home.x, ty: home.y, path: computeMarchPathForState(s, owner, from.x, from.y, home.x, home.y, undefined, true), departAt: now,
    arriveAt: now + travelMs(s, owner, pathLength(computeMarchPathForState(s, owner, from.x, from.y, home.x, home.y, undefined, true)), troops, undefined),
    troops: copyT(troops), heroId: null, cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null, label,
  };
  s.marches.push(m);
}

function sendGarrisonHome(s: GameState, g: EmbassyGarrison, now: number) {
  const a = allianceOf(s);
  a.embassyGarrison = a.embassyGarrison.filter((x) => x.id !== g.id);
  sendTroopsHomeMarch(s, g.from, playerTown(s), g.troops, now, 'Allied reinforcements returning');
}

export function sendAlliesHome(s: GameState, garrisonId: string | null, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const a = allianceOf(s);
  const list = garrisonId ? a.embassyGarrison.filter((g) => g.id === garrisonId) : [...a.embassyGarrison];
  if (!list.length) return 'No allied reinforcements are stationed here.';
  for (const g of list) sendGarrisonHome(s, g, now);
  report(s, 'info', 'Allied reinforcements sent home', list.map((g) => lordName(s, g.from) + ': ' + troopList(g.troops) + ' marched home.'), now);
  return null;
}

function returnPlayerAid(s: GameState, aid: PlayerAid, now: number) {
  const a = allianceOf(s);
  a.playerAid = a.playerAid.filter((x) => x.id !== aid.id);
  const from = aid.targetType === 'town' ? townById(s, aid.targetId) : landmarksOf(s).find((l) => l.id === aid.targetId);
  sendTroopsHomeMarch(s, 'player', from ?? playerTown(s), aid.troops, now, 'Aid returning');
}

/** Recall the player's troops stationed with an ally (castle or landmark). */
export function recallAllyReinforcement(s: GameState, targetId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const list = playerAidAt(s, targetId);
  if (!list.length) return 'You have no troops stationed here.';
  for (const aid of list) returnPlayerAid(s, aid, now);
  return null;
}

// ---------- reinforcement calls ----------
export function requestReinforcements(s: GameState, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const a = allianceOf(s);
  if (embassyLevel(s) < 1) return 'Construct the Embassy to receive reinforcements.';
  if (!a.founded || a.members.length === 0) return 'You need at least one allied lord to call for reinforcements.';
  if (now < a.reinforceReadyAt) return 'Reinforcements can be requested again in ' + Math.ceil((a.reinforceReadyAt - now) / MIN) + 'm.';
  if (embassyGarrisonPop(s) >= embassyGarrisonCap(embassyLevel(s))) return 'Your Embassy garrison is full.';
  a.reinforceReadyAt = now + REINFORCE_CALL_COOLDOWN_MS;
  a.call = { id: uid(s, 'c'), at: now, expiresAt: now + REINFORCE_CALL_WINDOW_MS, handled: [] };
  for (const id of a.members) nudgeAlly(s, id, now, false);
  report(s, 'info', 'Reinforcements requested', ['Messengers rode to ' + a.members.length + ' allied lord' + (a.members.length === 1 ? '' : 's') + '. Help arrives as each ally answers the call.'], now);
  return null;
}

/**
 * Secret scheduling: an allied lord answers on its next natural check-in. During an active siege of the
 * player's castle, a resting lord may be roused the same way siege alerts already rouse defenders.
 */
function nudgeAlly(s: GameState, botId: string, now: number, urgent: boolean) {
  const b = s.bots.find((x) => x.id === botId);
  if (!b) return;
  // Routine lords answer alliance activity with a brief check-in, if they are awake.
  if (b.routine) { requestRoutineQuickLogin(b, now); return; }
  if (!botIsAsleep(b, now)) b.nextLoginAt = Math.min(b.nextLoginAt, now + rint(s, 1, 3) * MIN);
  else if (urgent && isSleepHour(b, now) && rand(s) < b.wakeOnAlert && b.groggyWakeAt === null) {
    b.groggyWakeAt = now + rint(s, 4, 14) * MIN;
  }
}

/** Spare troops an allied bot is willing to send (keeps a home guard). */
function spareTroops(t: Town, share: number): Troops {
  const out: Troops = {};
  const total = troopCount(t.troops);
  const avail = Math.max(0, total - Math.min(total, 15));
  if (avail <= 0) return out;
  const want = Math.min(avail, Math.max(1, Math.floor(total * share)));
  for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * (want / total)); if (c > 0) out[u] = c; }
  return out;
}

/** Trim troops to a population budget. Returns [accepted, rest]. */
function fitPop(troops: Troops, budget: number): [Troops, Troops] {
  const acc: Troops = {}, rest: Troops = {};
  let room = budget;
  for (const u of UNIT_IDS) {
    const n = troops[u] ?? 0; if (!n) continue;
    const fit = Math.max(0, Math.min(n, Math.floor(room / UNITS[u].pop)));
    if (fit > 0) acc[u] = fit;
    if (n - fit > 0) rest[u] = n - fit;
    room -= fit * UNITS[u].pop;
  }
  return [acc, rest];
}

function allyDispatchReinforce(s: GameState, botId: string, now: number) {
  const a = allianceOf(s);
  const call = a.call;
  if (!call || call.handled.includes(botId)) return;
  call.handled.push(botId);
  const bt = townOf(s, botId);
  const p = playerTown(s);
  if (!bt || !isAlly(s, botId)) return;
  const inbound = s.marches.filter((m) => m.allianceRole === 'embassy' && m.phase === 'outbound').reduce((x, m) => x + troopPop(m.troops), 0);
  const room = embassyGarrisonCap(embassyLevel(s)) - embassyGarrisonPop(s) - inbound;
  const [send] = fitPop(spareTroops(bt, 0.4), Math.max(0, room));
  if (troopCount(send) < 3) return;
  if (startMarch(s, botId, { kind: 'reinforce', targetId: p.id, troops: send, heroId: null }, now) !== null) return;
  const m = [...s.marches].reverse().find((x) => x.owner === botId && x.kind === 'reinforce' && x.targetId === p.id && x.phase === 'outbound' && !x.allianceRole);
  if (m) m.allianceRole = 'embassy';
}

// ---------- shared alerts ----------
function pushAlert(s: GameState, targetId: string, targetType: 'town' | 'landmark', x: number, y: number, title: string, text: string, now: number) {
  const a = allianceOf(s);
  a.alerts.unshift({ id: uid(s, 'a'), at: now, targetId, targetType, x, y, title, text });
  if (a.alerts.length > 12) a.alerts.length = 12;
  report(s, 'info', title, [text, 'Open the Embassy or jump to the World Map to send reinforcements.'], now);
}

export function allianceAlerts(s: GameState): AllianceAlert[] { return s.alliance?.alerts ?? []; }
export function dismissAllianceAlert(s: GameState, id: string): void {
  if (s.alliance) s.alliance.alerts = s.alliance.alerts.filter((x) => x.id !== id);
}

// ---------- defense helpers ----------
function defenderExtras(s: GameState, town: Town): Troops {
  const out: Troops = {};
  if (town.owner === 'player') addT(out, embassyGarrisonTroops(s));
  else addT(out, playerAidTroops(s, town.id));
  if (s.multiplayer) {
    addT(out, foreignAidTroops(foreignAidAt(s, town.id, town)));
    const g = unboundHostGarrison(s, town);
    if (g) for (const e of g.alliance.embassyGarrison) addT(out, e.troops);
  }
  return out;
}

/** Apply defender losses proportionally across Embassy allies (player castle) or the player's aid (ally castle). */
function applyDefenderLosses(s: GameState, town: Town, losses: Troops, defBefore: Troops, now: number, wounded: Troops = {}): string[] {
  const lines: string[] = [];
  const portion = (g: Troops): Troops => {
    const o: Troops = {};
    for (const u of UNIT_IDS) { const l = losses[u] ?? 0, n = g[u] ?? 0, t = defBefore[u] ?? 0; if (l && n && t) o[u] = Math.min(n, Math.round(l * n / t)); }
    return o;
  };
  if (town.owner === 'player' && s.alliance && s.alliance.embassyGarrison.length) {
    const all = embassyGarrisonTroops(s);
    const lost = portion(all);
    let embassyWounded = 0;
    for (const g of s.alliance.embassyGarrison) {
      const before = { ...g.troops };
      for (const u of UNIT_IDS) {
        const n = Math.min(g.troops[u] ?? 0, Math.round((lost[u] ?? 0) * ((g.troops[u] ?? 0) / Math.max(1, all[u] ?? 0))));
        if (n > 0) { g.troops[u] = (g.troops[u] ?? 0) - n; if (!g.troops[u]) delete g.troops[u]; }
      }
      embassyWounded += hospitalize(s, g.from, troopsDiff(before, g.troops), 'defender', wounded).wounded;
    }
    s.alliance.embassyGarrison = s.alliance.embassyGarrison.filter((g) => troopCount(g.troops) > 0);
    if (troopCount(lost) > 0) lines.push('Allied Embassy reinforcements lost: ' + troopList(lost) + ' (' + embassyWounded + ' wounded).');
    else if (troopCount(all) > 0) lines.push('Allied Embassy reinforcements (' + troopCount(all) + ' troops) fought alongside your garrison.');
  }
  if (town.owner !== 'player') {
    const aids = playerAidAt(s, town.id);
    if (aids.length) {
      const all = playerAidTroops(s, town.id);
      const lost = portion(all);
      let aidWounded = 0;
      for (const aid of aids) {
        const before = { ...aid.troops };
        for (const u of UNIT_IDS) {
          const n = Math.min(aid.troops[u] ?? 0, Math.round((lost[u] ?? 0) * ((aid.troops[u] ?? 0) / Math.max(1, all[u] ?? 0))));
          if (n > 0) { aid.troops[u] = (aid.troops[u] ?? 0) - n; if (!aid.troops[u]) delete aid.troops[u]; }
        }
        aidWounded += hospitalize(s, 'player', troopsDiff(before, aid.troops), 'defender', wounded).wounded;
      }
      allianceOf(s).playerAid = allianceOf(s).playerAid.filter((x) => troopCount(x.troops) > 0);
      if (isAlly(s, town.owner)) {
        adjustTrust(s, town.owner, 4);
        report(s, 'battle', 'Your reinforcements defended ' + town.name, ['Your stationed troops helped defend your ally ' + town.name + '.', 'Your reinforcements lost: ' + troopList(lost) + ' (' + aidWounded + ' wounded).', 'Trust with your ally increased.'], now);
      }
    }
  }
  if (s.multiplayer) {
    const foreignWounded: Troops = {};
    const lost = applyForeignLosses(s, town, losses, defBefore, foreignWounded);
    mergeTroops(wounded, foreignWounded);
    if (troopCount(lost) > 0 || sumTroops(foreignWounded) > 0) lines.push('Allied reinforcements from fellow lords lost: ' + troopList(lost) + ' (' + sumTroops(foreignWounded) + ' wounded from allied reinforcements).');
  }
  return lines;
}

function embassyDefenseLines(s: GameState, town: Town): string[] {
  if (town.owner !== 'player') {
    const aid = playerAidTroops(s, town.id);
    return troopCount(aid) > 0 ? ['Your reinforcements stationed here: ' + troopList(aid) + '.'] : [];
  }
  const g = embassyGarrisonTroops(s);
  return troopCount(g) > 0 ? ['Allied reinforcements in your Embassy: ' + troopList(g) + '.'] : [];
}

// ---------- reinforcement arrivals ----------
function arriveEmbassyReinforcement(s: GameState, m: March, now: number) {
  const p = playerTown(s);
  const a = allianceOf(s);
  if (!isAlly(s, m.owner)) { goHome(s, m, p.x, p.y, now); return; }
  const room = embassyGarrisonCap(embassyLevel(s)) - embassyGarrisonPop(s);
  const [acc, rest] = fitPop(m.troops, Math.max(0, room));
  if (troopCount(rest) > 0) { const bt = townOf(s, m.owner); if (bt) addT(bt.troops, rest); }
  s.marches = s.marches.filter((x) => x.id !== m.id);
  if (troopCount(acc) === 0) return;
  a.embassyGarrison.push({ id: uid(s, 'g'), from: m.owner, troops: acc, arrivedAt: now, leavesAt: now + EMBASSY_STAY_MS });
  report(s, 'info', 'Reinforcements arrived from ' + lordName(s, m.owner), [lordName(s, m.owner) + ' stationed ' + troopList(acc) + ' in your Embassy.', 'Allied reinforcements fight alongside your garrison against incoming attacks.', troopCount(rest) > 0 ? 'Your Embassy was full, so some troops turned back.' : ''], now);
}

function arriveAllyHelp(s: GameState, m: March, now: number) {
  const a = allianceOf(s);
  const town = m.targetType === 'town' ? townById(s, m.targetId) : undefined;
  const lm = m.targetType === 'landmark' ? landmarksOf(s).find((l) => l.id === m.targetId) : undefined;
  const ally = town ? town.owner : lm?.owner ?? null;
  const pos = town ?? lm;
  if (!pos || !ally || !isAlly(s, ally)) { goHome(s, m, m.tx, m.ty, now); return; }
  const existing = a.playerAid.find((x) => x.targetId === m.targetId);
  if (existing) addT(existing.troops, m.troops);
  else a.playerAid.push({ id: uid(s, 'p'), ally, targetId: m.targetId, targetType: town ? 'town' : 'landmark', troops: copyT(m.troops) });
  const name = town ? town.name : landmarkDef(lm!).name;
  adjustTrust(s, ally, 5);
  report(s, 'info', 'Reinforcements stationed at ' + name, ['Your ' + troopList(m.troops) + ' are helping defend ' + name + ' (' + lordName(s, ally) + ').', 'Trust with your ally increased. Recall them anytime.'], now);
  s.marches = s.marches.filter((x) => x.id !== m.id);
}

// ---------- rallies ----------
export function rallyTargetInfo(s: GameState, targetId: string): { type: RallyTargetType; name: string; x: number; y: number; ok: boolean; why: string | null } | null {
  const town = townById(s, targetId);
  if (town) {
    if (town.owner === 'player') return { type: 'town', name: town.name, x: town.x, y: town.y, ok: false, why: 'You cannot rally against your own castle.' };
    if (isAlly(s, town.owner)) return { type: 'town', name: town.name, x: town.x, y: town.y, ok: false, why: 'That lord is your ally.' };
    const block = crossZoneBlock(s, 'player', town.x, town.y, town.id);
    return { type: 'town', name: town.name, x: town.x, y: town.y, ok: !block, why: block?.message ?? null };
  }
  const lm = landmarksOf(s).find((l) => l.id === targetId);
  if (lm) {
    const name = landmarkDef(lm).name;
    if (lm.owner === 'player') return { type: 'landmark', name, x: lm.x, y: lm.y, ok: false, why: 'You already hold this landmark.' };
    if (landmarkHeldByAlly(s, lm)) return { type: 'landmark', name, x: lm.x, y: lm.y, ok: false, why: 'Your ally holds this landmark.' };
    const plock = palaceLockReason(s, lm.id, s.lastTick);
    if (plock) return { type: 'landmark', name, x: lm.x, y: lm.y, ok: false, why: plock };
    const pblock = crossZoneBlock(s, 'player', lm.x, lm.y, lm.id);
    if (pblock) return { type: 'landmark', name, x: lm.x, y: lm.y, ok: false, why: pblock.message };
    return { type: 'landmark', name, x: lm.x, y: lm.y, ok: true, why: null };
  }
  const shf = strongholdById(s, targetId);
  if (shf) {
    const { sh, kind } = shf;
    const noun = kind === 'gate' ? 'Gate' : kind === 'dock' ? 'Dock' : 'Watch-Tower';
    if (holdsForLord(s, sh, 'player')) return { type: kind, name: sh.name, x: sh.x, y: sh.y, ok: false, why: 'Your alliance already holds this ' + noun + '.' };
    const lock = palaceLockReason(s, sh.id, s.lastTick);
    if (lock) return { type: kind, name: sh.name, x: sh.x, y: sh.y, ok: false, why: lock };
    const block = crossZoneBlock(s, 'player', sh.x, sh.y, sh.id);
    if (block) return { type: kind, name: sh.name, x: sh.x, y: sh.y, ok: false, why: block.message };
    return { type: kind, name: sh.name, x: sh.x, y: sh.y, ok: true, why: null };
  }
  const st = structureById(s, targetId);
  if (st) {
    const name = (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost') + ' (' + allianceNameOf(s, st.allianceKey) + ')';
    if (st.allianceKey === allianceKeyOf(s, 'player')) return { type: 'territory', name, x: st.x, y: st.y, ok: false, why: 'This is your alliance structure.' };
    if (st.status === 'ruined') return { type: 'territory', name, x: st.x, y: st.y, ok: false, why: 'This structure has burned down.' };
    if (st.status === 'building') return { type: 'territory', name, x: st.x, y: st.y, ok: false, why: 'This structure is still under construction.' };
    const block = crossZoneBlock(s, 'player', st.x, st.y, st.id);
    if (block) return { type: 'territory', name, x: st.x, y: st.y, ok: false, why: block.message };
    return { type: 'territory', name, x: st.x, y: st.y, ok: true, why: null };
  }
  const mon = s.monsters.find((x) => x.id === targetId);
  if (mon) {
    const block = crossZoneBlock(s, 'player', mon.x, mon.y, mon.id);
    if (block) return { type: 'monster', name: mon.name + ' Lv ' + mon.level, x: mon.x, y: mon.y, ok: false, why: block.message };
    const ok = mon.alive && (mon.level >= RALLY_MIN_MONSTER_LEVEL || mon.boss);
    return { type: 'monster', name: mon.name + ' Lv ' + mon.level, x: mon.x, y: mon.y, ok, why: ok ? null : !mon.alive ? 'That monster is gone.' : 'Rallies can hunt monsters of Lv ' + RALLY_MIN_MONSTER_LEVEL + '+.' };
  }
  return null;
}

export function rallyBlockReason(s: GameState, targetId: string): string | null {
  const a = allianceOf(s);
  const limit = rallyLimitReason(s, 'player');
  if (limit) return limit;
  if (!a.founded || a.members.length === 0) return 'You need at least one allied lord to launch a rally.';
  const info = rallyTargetInfo(s, targetId);
  if (!info) return 'Target not found.';
  if (info.why) return info.why;
  return playerNapBlock(s, targetId);
}

/**
 * Validate an exact per-unit troop selection against the player's home garrison.
 * Rejects negative, fractional or non-numeric counts, unknown unit types, a zero total,
 * and any unit count above what is available at home.
 */
export function validateExactTroops(troops: Troops, available: Troops): string | null {
  if (!troops || typeof troops !== 'object') return 'Choose at least one troop.';
  let total = 0;
  for (const key of Object.keys(troops)) {
    const n = (troops as Record<string, unknown>)[key];
    if (n === undefined || n === null) continue;
    if (!(UNIT_IDS as readonly string[]).includes(key)) return 'Unknown troop type.';
    if (typeof n !== 'number' || !Number.isFinite(n)) return 'Troop counts must be whole numbers.';
    if (n < 0) return 'Troop counts cannot be negative.';
    if (!Number.isInteger(n)) return 'Troop counts must be whole numbers.';
    const u = key as (typeof UNIT_IDS)[number];
    if (n > (available[u] ?? 0)) return 'Not enough ' + UNITS[u].name + ' in your castle garrison (' + (available[u] ?? 0) + ' available).';
    total += n;
  }
  if (total <= 0) return 'Choose at least one troop.';
  return null;
}

export function launchRally(s: GameState, targetId: string, troops: Troops, heroId: HeroId | null, prepMin: number, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const why = rallyBlockReason(s, targetId);
  if (why) return why;
  if (!(RALLY_PREP_OPTIONS as readonly number[]).includes(prepMin)) return 'Choose a 2m or 5m prep timer.';
  const p = playerTown(s);
  const bad = validateExactTroops(troops, p.troops);
  if (bad) return bad;
  if (!heroId) return 'A rally needs a hero to lead it.';
  const h = s.heroes.find((x) => x.id === heroId);
  if (!h || !h.unlocked) return 'Hero not available.';
  if (heroBusy(s, 'player', heroId)) return 'That hero is already marching.';
  const info = rallyTargetInfo(s, targetId)!;
  if (info.type === 'monster') {
    const mon = s.monsters.find((x) => x.id === targetId)!;
    if (s.energy < (mon.boss ? MARCH.bossEnergy : MARCH.huntEnergy)) return 'Not enough hero energy.';
    s.energy -= mon.boss ? MARCH.bossEnergy : MARCH.huntEnergy;
  }
  const committed = copyT(troops);
  for (const u of UNIT_IDS) if (committed[u]) committed[u] = Math.floor(committed[u]!);
  addT(p.troops, committed, -1);
  const a = allianceOf(s);
  const r: Rally = {
    id: uid(s, 'y'), targetId, targetType: info.type, prepMin, startedAt: now, departsAt: now + prepMin * MIN * rallyPrepMult(s, now),
    troops: committed, heroId, joined: [], handled: [], phase: 'prep', marchId: null,
  };
  a.rallies.push(r);
  noteChapterEvent(s, 'rallies');
  for (const id of a.members) nudgeAlly(s, id, now, false);
  report(s, 'info', 'Rally launched: ' + info.name, ['Your rally gathers at your castle for ' + prepMin + ' minutes. Allies join when they answer the call.', 'Your contingent: ' + troopList(committed) + '.'], now);
  return null;
}

function allyJoinRally(s: GameState, r: Rally, botId: string, now: number) {
  if (r.handled.includes(botId)) return;
  if (botInactive(s.bots.find((b) => b.id === botId), now)) return;
  const joiningMind = s.bots.find((b) => b.id === botId);
  if (joiningMind?.routine && (!routineCanHelpAlliance(joiningMind, now) || !targetPresenceAllowed(s, joiningMind, r.targetId, now))) return;
  const bt = townOf(s, botId);
  const p = playerTown(s);
  if (!bt || !isAlly(s, botId)) return;
  const [send] = splitEmbassyTroops(spareTroops(bt, 0.45), rallyRoom(s, r, 'player'));
  if (troopCount(send) < 3) { r.handled.push(botId); return; }
  r.handled.push(botId);
  if (!botJoinCastleRally(s, botId, r.id, r.targetId, 'player', rallyCombinedTroops(r), send, now, true)) return;
  if (!stageBotForRally(s, botId, r, 'player', send, now)) return;
  if (startMarch(s, botId, { kind: 'reinforce', targetId: p.id, troops: send, heroId: null }, now) !== null) return;
  const m = [...s.marches].reverse().find((x) => x.owner === botId && x.kind === 'reinforce' && x.targetId === p.id && x.phase === 'outbound' && !x.allianceRole);
  if (m) {
    m.allianceRole = 'rallyJoin'; m.rallyId = r.id;
    // Allied contingents travel at their real march speed; late arrivals turn back when the rally departs.
  }
}

function arriveRallyJoin(s: GameState, m: March, now: number) {
  if (s.multiplayer && m.rallyId && !(s.alliance?.rallies ?? []).some((x) => x.id === m.rallyId) && arriveHumanAllyRallyJoin(s, m, now)) return;
  const a = allianceOf(s);
  const r = a.rallies.find((x) => x.id === m.rallyId);
  const p = playerTown(s);
  s.marches = s.marches.filter((x) => x.id !== m.id);
  if (!r || r.phase !== 'prep' || !isAlly(s, m.owner)) {
    sendTroopsHomeMarch(s, m.owner, p, m.troops, now, 'Rally contingent returning');
    return;
  }
  const [accepted, overflow] = splitEmbassyTroops(m.troops, rallyRoom(s, r, 'player', false));
  if (troopCount(overflow) > 0) {
    sendTroopsHomeMarch(s, m.owner, p, overflow, now, 'Rally contingent returning');
    if (troopCount(accepted) === 0) {
      if (m.heroId) {
        const back = s.marches[s.marches.length - 1];
        if (back && back.owner === m.owner && back.phase === 'returning') back.heroId = m.heroId;
      }
      return;
    }
  }
  const ex = r.joined.find((j) => j.owner === m.owner);
  if (ex) addT(ex.troops, accepted);
  else r.joined.push({ owner: m.owner, troops: copyT(accepted), heroId: m.heroId });
  report(s, 'info', lordName(s, m.owner) + ' joined your rally', [troopList(accepted) + ' joined the rally gathering at your castle.', ...(troopCount(overflow) > 0 ? ['The rally was full, so the remaining troops returned home.'] : [])], now);
}

export function rallyCombinedTroops(r: Rally): Troops {
  const out = copyT(r.troops);
  for (const j of r.joined) addT(out, j.troops);
  return out;
}

export function rallyCombinedPower(s: GameState, r: Rally): number {
  if (r.targetType === 'monster') {
    let p = huntBasePower(s, 'player', r.troops, r.heroId);
    for (const j of r.joined) p += huntBasePower(s, j.owner, j.troops, null);
    return p;
  }
  const all = rallyCombinedTroops(r);
  const hero = marchHero(s, 'player', r.heroId);
  return armyAttackPower(all, playerTown(s)) * (1 + heroBonus(hero, s).attack);
}

function refundRallyEnergy(s: GameState, r: Rally) {
  if (r.targetType !== 'monster') return;
  const mon = s.monsters.find((x) => x.id === r.targetId);
  s.energy += mon?.boss ? MARCH.bossEnergy : MARCH.huntEnergy;
}

export function cancelRally(s: GameState, rallyId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const a = allianceOf(s);
  const r = a.rallies.find((x) => x.id === rallyId);
  if (!r) return 'Rally not found.';
  if (r.phase !== 'prep') return 'The rally has already departed.';
  const p = playerTown(s);
  addT(p.troops, r.troops);
  refundRallyEnergy(s, r);
  for (const j of r.joined) sendTroopsHomeMarch(s, j.owner, p, j.troops, now, 'Rally contingent returning');
  for (const m of s.marches) if (m.allianceRole === 'rallyJoin' && m.rallyId === r.id && m.phase === 'outbound') {
    const f = clamp((now - m.departAt) / Math.max(1, m.arriveAt - m.departAt), 0, 1);
    goHome(s, m, m.sx + (m.tx - m.sx) * f, m.sy + (m.ty - m.sy) * f, now);
  }
  a.rallies = a.rallies.filter((x) => x.id !== r.id);
  report(s, 'info', 'Rally cancelled', ['Your contingent returned to your castle and allied contingents marched home.'], now);
  return null;
}

function turnBackJoiners(s: GameState, r: Rally, now: number) {
  for (const m of s.marches) if (m.allianceRole === 'rallyJoin' && m.rallyId === r.id && m.phase === 'outbound') {
    const f = clamp((now - m.departAt) / Math.max(1, m.arriveAt - m.departAt), 0, 1);
    goHome(s, m, m.sx + (m.tx - m.sx) * f, m.sy + (m.ty - m.sy) * f, now);
  }
}

/** Allied contingents march at real speed; a rally holds its departure (up to the wait cap) while joiners are still on the road. */
export const RALLY_JOIN_WAIT_CAP_MIN = 90;
function holdForJoiners(s: GameState, r: { id: string; startedAt: number; departsAt: number }, role: string, now: number): boolean {
  const inbound = s.marches.filter((m) => m.allianceRole === role && m.rallyId === r.id && m.phase === 'outbound');
  if (!inbound.length) return false;
  const latest = Math.max(...inbound.map((m) => m.arriveAt));
  if (latest > r.startedAt + RALLY_JOIN_WAIT_CAP_MIN * MIN) return false;
  r.departsAt = Math.max(now + 1000, latest + 1000);
  return true;
}

function departRally(s: GameState, r: Rally, now: number) {
  if (holdForJoiners(s, r, 'rallyJoin', now)) return;
  const p = playerTown(s);
  const info = rallyTargetInfo(s, r.targetId);
  turnBackJoiners(s, r, now);
  if (!info) {
    addT(p.troops, r.troops);
    for (const j of r.joined) sendTroopsHomeMarch(s, j.owner, p, j.troops, now, 'Rally contingent returning');
    allianceOf(s).rallies = allianceOf(s).rallies.filter((x) => x.id !== r.id);
    return;
  }
  const gateBlock = crossZoneBlock(s, 'player', info.x, info.y, r.targetId)
    ? crossZoneBlock(s, 'player', info.x, info.y, r.targetId)!.message
    : (info.type === 'landmark' || info.type === 'dock' || info.type === 'gate') ? territoryAssaultBlock(s, 'player', r.targetId) : null;
  if (gateBlock) {
    addT(p.troops, r.troops);
    refundRallyEnergy(s, r);
    for (const j of r.joined) sendTroopsHomeMarch(s, j.owner, p, j.troops, now, 'Rally contingent returning');
    allianceOf(s).rallies = allianceOf(s).rallies.filter((x) => x.id !== r.id);
    report(s, 'info', 'Rally cancelled', [gateBlock], now);
    return;
  }
  if (townById(s, r.targetId)) {
    const combinedNow = rallyCombinedTroops(r);
    const keep: typeof r.joined = [];
    for (const j of r.joined) {
      if (botWithdrawFromHumanRally(s, j.owner, r.targetId, combinedNow, r.heroId, now)) {
        sendTroopsHomeMarch(s, j.owner, p, j.troops, now, 'Rally contingent returning');
        report(s, 'info', lordName(s, j.owner) + ' withdrew from the rally', [lordName(s, j.owner) + ' withdrew its troops because the attack looked too dangerous.'], now);
      } else keep.push(j);
    }
    r.joined = keep;
  }
  const combined = rallyCombinedTroops(r);
  const hero = marchHero(s, 'player', r.heroId);
  const kind = info.type === 'monster' ? 'hunt' : info.type === 'landmark' || info.type === 'gate' || info.type === 'tower' || info.type === 'dock' ? 'capture' : 'attack';
  const m: March = {
    id: uid(s, 'x'), owner: 'player', kind, phase: 'outbound', fromTownId: p.id, targetId: r.targetId,
    targetType: info.type === 'monster' ? 'monster' : info.type === 'landmark' ? 'landmark' : info.type === 'gate' || info.type === 'tower' || info.type === 'dock' || info.type === 'territory' ? info.type : 'town',
    sx: p.x, sy: p.y, tx: info.x, ty: info.y, path: computeMarchPathForState(s, 'player', p.x, p.y, info.x, info.y, r.targetId, false), departAt: now,
    arriveAt: now + travelMs(s, 'player', pathLength(computeMarchPathForState(s, 'player', p.x, p.y, info.x, info.y, r.targetId, false)), combined, hero, kind) / embassyRallyMarchMult(s, 'player', p.x, p.y, info.x, info.y),
    troops: copyT(r.troops), heroId: r.heroId, cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null,
    label: 'Rally', allianceRole: 'rally', rallyId: r.id,
    rallyAllies: r.joined.map((j) => ({ owner: j.owner, troops: copyT(j.troops) })),
  };
  s.marches.push(m);
  r.phase = 'marching';
  r.marchId = m.id;
  report(s, 'info', 'Rally departed: ' + info.name, ['The combined rally (' + troopCount(combined) + ' troops) marched from your castle.', ...contributorLines(s, r.troops, r.joined)], now);
}

function contributorLines(s: GameState, leader: Troops, joined: { owner: string; troops: Troops }[]): string[] {
  const total = troopCount(leader) + joined.reduce((a, j) => a + troopCount(j.troops), 0);
  const pct = (n: number) => Math.round((n / Math.max(1, total)) * 100);
  return ['Contributors:', '• You: ' + troopList(leader) + ' (' + pct(troopCount(leader)) + '%)', ...joined.map((j) => '• ' + lordName(s, j.owner) + ': ' + troopList(j.troops) + ' (' + pct(troopCount(j.troops)) + '%)')];
}

function splitLosses(t: Troops, frac: number): Troops {
  return battleCasualties(t, frac);
}

const ownerNameForLandmark = (s: GameState, owner: string | null) => (owner === null ? 'Neutral Garrison' : townOf(s, owner)?.name ?? 'A lord');

function resolveRallyInner(s: GameState, m: March, now: number) {
  const a = allianceOf(s);
  const r = a.rallies.find((x) => x.id === m.rallyId);
  const allies = (m.rallyAllies ?? []).map((j) => ({ owner: j.owner, troops: copyT(j.troops) }));
  const leader = copyT(m.troops);
  const combined = copyT(leader);
  for (const j of allies) addT(combined, j.troops);
  const p = playerTown(s);
  const info = rallyTargetInfo(s, m.targetId);
  const hero = marchHero(s, 'player', m.heroId);
  const lines: string[] = [];
  let win = false;
  let lossFrac = 0;
  let leaderStationed = false;
  const leaderRallyLoss = (): Troops => {
    const total = splitLosses(combined, lossFrac);
    const o: Troops = {};
    for (const u of UNIT_IDS) {
      const n = combined[u] ?? 0;
      if (n) { const l = Math.min(leader[u] ?? 0, Math.round((total[u] ?? 0) * (leader[u] ?? 0) / n)); if (l > 0) o[u] = l; }
    }
    return o;
  };
  const rallyAtkWounded: Troops = {}, rallyDefWounded: Troops = {};
  let rallyVsLord = false;
  let territoryCombat = false;
  let rallyWallHit: WallHit | null = null;
  const territoryAllyLoss: Troops[] = allies.map(() => ({}));
  const territoryAllyWounded: Troops[] = allies.map(() => ({}));
  let territoryLeaderLoss: Troops = {};
  let rallyDefLossTown: Troops = {};
  void rallyDefLossTown;
  const loot: Res = zeroRes();
  let title = 'Rally';
  let kind: Report['kind'] = 'battle';
  // Structured breakdown facts, filled by whichever target branch fought.
  let rd: { battle: BattleDetail['battle']; defName: string; ap: number; dp: number; defTroops: Troops; defLoss: Troops; vsMonster: boolean; defense: Partial<BattleDetail['defense']>; notes: string[] } | null = null;

  const mon = s.monsters.find((x) => x.id === m.targetId);
  if (!info || (info.type === 'monster' && !mon?.alive)) {
    title = 'Rally target gone';
    lines.push('The rally target was gone when the army arrived. Everyone marched home.');
    if (info?.type === 'monster' || m.targetType === 'monster') s.energy += MARCH.huntEnergy;
  } else {
    lines.push('Rally led by you against ' + info.name + '.');
    if (info.type === 'monster') {
      kind = 'hunt';
      let base = huntBasePower(s, 'player', leader, m.heroId);
      for (const j of allies) base += huntBasePower(s, j.owner, j.troops, null);
      const ap = base * (HUNT_ROLL_MIN + rand(s) * HUNT_ROLL_SPAN);
      win = ap > mon!.power;
      const ratio = ap / Math.max(1, mon!.power);
      lossFrac = win ? clamp(0.3 / Math.max(0.3, ratio), 0.02, 0.45) : clamp(0.4 + 0.15 / Math.max(0.2, ratio), 0.4, 0.8);
      lines.push('Combined rally power ' + Math.round(ap) + ' vs monster power ' + mon!.power + '.');
      rd = { battle: 'rally', defName: mon!.name + ' Lv ' + mon!.level, ap, dp: mon!.power, defTroops: {}, defLoss: {}, vsMonster: true, defense: { landmarkAttackPct: Math.round((landmarkBuffs(s, 'player').hunt + royalBuffsFor(s, 'player').hunt) * 1000) / 10 }, notes: [] };
      title = (win ? 'Rally Victory: ' : 'Rally Defeat: ') + mon!.name + ' Lv ' + mon!.level;
      if (win) {
        mon!.alive = false;
        mon!.respawnAt = now + 30 * MIN;
        mon!.kills = (mon!.kills ?? 0) + 1;
        const amount = Math.round(150 + 120 * mon!.level);
        loot.gold += Math.round(amount * 0.5); loot.food += amount;
        const mats = Math.round(1 + mon!.level);
        s.materials += mats;
        lines.push('Gear materials: +' + mats + '.');
        s.stats.hunts++;
      }
    } else if (info.type === 'territory') {
      const st = structureById(s, m.targetId);
      if (!st || st.status === 'ruined' || st.allianceKey === allianceKeyOf(s, 'player')) {
        title = 'Rally called off'; lines.push('The target structure is gone or now belongs to your alliance. Everyone marched home.');
      } else {
        const res = resolveStructureAttack(s, 'player', st.id, combined, now, { heroId: m.heroId, deferAttackerWounds: true, siegeAllies: allies });
        if (res) { territoryCombat = true; rallyVsLord = true; mergeTroops(rallyDefWounded, res.defWounded); }
        win = !!res?.win;
        title = (win ? 'Rally Victory: ' : 'Rally Defeat: ') + info.name;
        lines.push('Combined rally power ' + (res?.atkPower ?? 0) + ' vs defenders ' + (res?.defPower ?? 0) + ' (full combat formula: hero, gear, research, class counters, siege engines).');
        if (res) {
          lines.push('Attackers lost: ' + troopList(res.atkLoss) + '.');
          lines.push('Defenders lost: ' + troopList(res.defLoss) + '.');
          lines.push(win ? (res.burning ? 'The structure is burning! It will burn down unless its alliance puts out the fire.' : 'The defenders were beaten.') : 'The defenders held.');
          lines.push(...wallHitLines(res?.wall ?? null));
          rallyWallHit = res?.wall ?? null;
        }
        // Put the surviving combined force back on the march; losses were applied to `combined`.
        const territoryLeaderBefore: Troops = { ...leader };
        const territoryAlliesBefore: Troops[] = allies.map((j) => ({ ...j.troops }));
        for (const u of UNIT_IDS) {
          const before = (leader[u] ?? 0) + allies.reduce((x, j) => x + (j.troops[u] ?? 0), 0);
          const left = combined[u] ?? 0;
          if (before <= 0) continue;
          const lost = Math.max(0, before - left);
          const ll = Math.min(leader[u] ?? 0, Math.round(lost * (leader[u] ?? 0) / before));
          leader[u] = (leader[u] ?? 0) - ll;
          let rest = lost - ll;
          for (const j of allies) { const jl = Math.min(j.troops[u] ?? 0, rest); j.troops[u] = (j.troops[u] ?? 0) - jl; rest -= jl; if (!j.troops[u]) delete j.troops[u]; }
          if (!leader[u]) delete leader[u];
        }
        if (res) {
          territoryLeaderLoss = troopsDiff(territoryLeaderBefore, leader);
          allies.forEach((j, i) => { territoryAllyLoss[i] = troopsDiff(territoryAlliesBefore[i], j.troops); });
          hospitalize(s, 'player', territoryLeaderLoss, 'attacker', rallyAtkWounded);
          allies.forEach((j, i) => {
            hospitalize(s, j.owner, territoryAllyLoss[i], 'attacker', territoryAllyWounded[i]);
            mergeTroops(rallyAtkWounded, territoryAllyWounded[i]);
          });
          lines.push('Rally attackers sent to their Hospitals: ' + sumTroops(rallyAtkWounded) + ' wounded.');
          lines.push('Defenders sent to their Hospitals: ' + sumTroops(rallyDefWounded) + ' wounded.');
        }
      }
    } else if (info.type === 'town') {
      const town = townById(s, m.targetId)!;
      if (town.owner === 'player' || isAlly(s, town.owner)) {
        title = 'Rally called off'; lines.push('The target is no longer hostile. Everyone marched home.');
      } else {
        const def: Troops = { ...town.troops };
        addT(def, defenderExtras(s, town));
        addT(def, vassalGuardTroops(town));
        // Full combat formula: class counters, hero skills/gear, research, siege engines, landmark / royal / territory buffs.
        const hbR = heroBonus(hero, s);
        const ap0 = armyPower(combined, 'attack', hbR.attack + (landmarkBuffs(s, 'player').armyAttack + royalBuffsFor(s, 'player').armyAttack), siegeAttackBonus(p) + hbR.siege, p.research, def, hbR.classAttack, (p.buildings.barracks ?? 0) >= 25 ? 0.05 : 0);
        const wallHit = strikeWall(s, town.id, [{ owner: 'player', troops: leader, heroSiege: hbR.siege }, ...allies.map((j) => ({ owner: j.owner, troops: j.troops }))], now);
        rallyWallHit = wallHit;
        const wallIntegrity = wallHit ? wallHit.integrity : 1;
        const dp0 = Math.max(1, armyPower(def, 'defense', cityDefenseBonus(town) - wallsDefenseAt(town.buildings.walls ?? 0) * (1 - wallIntegrity) + (landmarkBuffs(s, town.owner).armyDefense + royalBuffsFor(s, town.owner).armyDefense) + landmarkBuffs(s, town.owner).garrisonDefense + territoryDefenseBonus(s, town), 0, town.research, combined, undefined, (town.buildings.barracks ?? 0) >= 25 ? 0.05 : 0));
        const ap = ap0 * (0.92 + rand(s) * 0.16);
        const dpr = dp0 * (0.92 + rand(s) * 0.16);
        win = ap > dpr;
        const ratio = ap / dpr;
        lossFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
        const defFrac = win ? clamp(0.5 * ratio, 0.3, 1) : clamp(0.3 * ratio, 0.05, 0.5);
        const defLoss = splitLosses(def, defFrac);
        const victim = town.owner;
        const townBefore: Troops = { ...town.troops };
        const defenseExtras = defenderExtras(s, town);
        for (const u of UNIT_IDS) {
          const total = defLoss[u] ?? 0, extra = defenseExtras[u] ?? 0, before = def[u] ?? 0;
          const own = extra > 0 && before > 0 ? Math.max(0, total - Math.round(total * Math.min(1, extra / before))) : total;
          const l = Math.min(town.troops[u] ?? 0, own);
          if (l) { town.troops[u] = (town.troops[u] ?? 0) - l; if (!town.troops[u]) delete town.troops[u]; }
        }
        rallyVsLord = true;
        hospitalize(s, victim, troopsDiff(townBefore, town.troops), 'defender', rallyDefWounded);
        lines.push(...applyDefenderLosses(s, town, defLoss, def, now, rallyDefWounded));
        lines.push('Defenders lost: ' + troopList(defLoss) + ' (' + sumTroops(rallyDefWounded) + ' wounded).');
        lines.push('Combined attack power ' + Math.round(ap) + ' vs defense ' + Math.round(dpr) + '.');
        lines.push(...wallHitLines(rallyWallHit));
        rallyDefLossTown = defLoss;
        rd = { battle: 'rally', defName: town.name, ap, dp: dpr, defTroops: { ...def }, defLoss, vsMonster: false, defense: {
          wallsLevel: town.buildings.walls ?? 0, wallsPct: Math.round(wallsDefenseAt(town.buildings.walls ?? 0) * (rallyWallHit ? rallyWallHit.integrity : 1) * 1000) / 10,
          watchtowerLevel: town.buildings.watchtower ?? 0, watchtowerPct: Math.round(watchtowerDefenseBonus(town) * 1000) / 10,
          researchPct: Math.round(researchCityDefenseBonus(town.research) * 1000) / 10,
          landmarkAttackPct: Math.round((landmarkBuffs(s, 'player').armyAttack + royalBuffsFor(s, 'player').armyAttack) * 1000) / 10,
        }, notes: ['Rally power uses the full combat formula, including class counters.', ...tacticalCounterLines(combined, def, true)] };
        title = 'Rally Battle at ' + town.name;
        lines.push(...tacticalCounterLines(combined, def, true));
        if (win) {
          let cap = 0;
          for (const u of UNIT_IDS) cap += (combined[u] ?? 0) * UNITS[u].carry;
          // Warehouse: a fixed amount of each resource is stored safely and cannot be plundered.
          const safe = warehouseProtection(town);
          for (const k of RES_KEYS) { const exposed = Math.max(0, town.resources[k] - safe); const take = Math.floor(Math.min(exposed, town.resources[k] * 0.25, cap / 4)); loot[k] += take; town.resources[k] -= take; }
          if (safe > 0) lines.push(town.name + "'s Warehouse protected up to " + safe.toLocaleString('en-US') + ' of each resource.');
          lines.push('The rally broke the defenders and plundered ' + resList(loot) + '.');
        } else lines.push('The defenders held.');
        if (s.multiplayer) recordPushEvent(s, () => ({ type: 'result', owner: victim, marchId: m.id, attacker: m.owner, attackerWon: win, troops: Object.values(combined).reduce<number>((a, b) => a + (b ?? 0), 0), at: now }));
        onPlayerAggression(s, victim, now);
        if (win) { onCommonEnemy(s, victim); noteChapterEvent(s, 'castleWins'); }
      }
    } else if (info.type === 'gate' || info.type === 'tower' || info.type === 'dock') {
      const f = strongholdById(s, m.targetId)!;
      const sh = f.sh;
      const prevOwner = sh.owner;
      const noun = f.kind === 'gate' ? 'Gate' : f.kind === 'dock' ? 'Dock' : 'Watch-Tower';
      const lock = palaceLockReason(s, sh.id, now);
      if (heldBySameAlliance(s, prevOwner, 'player') || lock) {
        title = 'Rally called off'; lines.push(lock ?? ('The ' + noun + ' is now held by your alliance. Everyone marched home.'));
      } else {
        const d = strongholdDefenders(s, sh, f.kind);
        const ap0 = armyAttackPower(combined, p) * (1 + heroBonus(hero, s).attack + (landmarkBuffs(s, 'player').armyAttack + royalBuffsFor(s, 'player').armyAttack));
        rallyWallHit = strikeWall(s, sh.id, [{ owner: 'player', troops: leader, heroSiege: heroBonus(hero, s).siege }, ...allies.map((j) => ({ owner: j.owner, troops: j.troops }))], now);
        const dp0 = strongholdDefensePower(s, sh, f.kind) * (sh.owner === null && rallyWallHit ? (1 + 0.05 * rallyWallHit.integrity) / 1.05 : 1);
        const ap = ap0 * (0.92 + rand(s) * 0.16);
        const dpr = dp0 * (0.92 + rand(s) * 0.16);
        win = ap > dpr;
        const ratio = ap / dpr;
        lossFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
        lines.push('Combined attack power ' + Math.round(ap) + ' vs garrison ' + Math.round(dpr) + '.');
        lines.push(...wallHitLines(rallyWallHit));
        rd = { battle: 'rally', defName: holderLabelOf(s, prevOwner) + ' at ' + sh.name, ap, dp: dpr, defTroops: { ...d.troops }, defLoss: splitLosses(d.troops, win ? clamp(0.5 * ratio, 0.3, 1) : clamp(0.3 * ratio, 0.05, 0.5)), vsMonster: false, defense: {
          landmarkAttackPct: Math.round((landmarkBuffs(s, 'player').armyAttack + royalBuffsFor(s, 'player').armyAttack) * 1000) / 10,
        }, notes: ['Rally power is resolved without class-counter multipliers.'] };
        title = win ? 'Rally Captured: ' + sh.name : 'Rally Battle at ' + sh.name;
        if (prevOwner !== null && !d.watch) {
          rallyVsLord = true;
          const fallen: Troops = win ? tierCasualties(sh.garrison, UNIT_IDS.reduce((sum, u) => { const g = sh.garrison[u] ?? 0; return sum + g - Math.floor(g * 0.5); }, 0)) : { ...sh.garrison };
          if (rd) hospitalizePooled(s, sh, prevOwner, capTroops(rd.defLoss, fallen), rallyDefWounded);
          lines.push('Defending wounded sent to the Hospital: ' + sumTroops(rallyDefWounded) + '.');
        }
        if (win) {
          if (prevOwner !== null && !d.watch) {
            const dt = townOf(s, prevOwner);
            if (dt) { const back: Troops = retreatSurvivors(sh.garrison, UNIT_IDS.reduce((sum, u) => sum + Math.floor((sh.garrison[u] ?? 0) * 0.5), 0)); if (!returnPooledSurvivors(s, sh, prevOwner, back)) addT(dt.troops, back); }
          }
          const survivors = copyT(leader);
          addT(survivors, leaderRallyLoss(), -1);
          sh.owner = 'player'; attachHoldingToAlliance(s, sh, 'player'); delete sh.pooledContributors; noteHoldingCaptured(s, 'player', sh.id, now); sh.capturedAt = now; sh.regenAt = null; sh.scouted = false; if (s.multiplayer) invalidateHoldingIntel(s, sh.id);
          sh.garrison = survivors;
          leaderStationed = true;
          lines.push('Victory! Your rally captured ' + sh.name + '. Your surviving troops hold it as the garrison.');
          if (f.kind === 'tower') lines.push('Each Palace Watch-Tower held grants your alliance +6% Palace Attack & Defense during the Siege Day.');
          else if (f.kind === 'dock') lines.push('Cross-zone trades routed through this Dock now pay tariff into your Alliance Treasury.');
            else lines.push('Your alliance can now march troops through this gate.');
        } else {
          const defLoss = splitLosses(d.troops, clamp(0.3 * ratio, 0.05, 0.5));
          if (troopCount(sh.garrison) > 0) addT(sh.garrison, defLoss, -1);
          lines.push(sh.name + ' held.');
        }
        if (prevOwner) { onPlayerAggression(s, prevOwner, now); if (win) onCommonEnemy(s, prevOwner); }
      }
    } else {
      const lm = landmarksOf(s).find((l) => l.id === m.targetId)!;
      if (lm.id === GRAND_PALACE_ID) accruePoints(s, now);
      const prevOwner = lm.owner;
      const palaceLocked = palaceLockReason(s, lm.id, now);
      if (palaceLocked) {
        title = 'Rally called off'; lines.push(palaceLocked);
      } else if (prevOwner === 'player' || (prevOwner && isAlly(s, prevOwner))) {
        title = 'Rally called off'; lines.push('The landmark is now held by you or an ally. Everyone marched home.');
      } else {
        const d = landmarkDefenders(lm);
        const towerB = lm.id === GRAND_PALACE_ID ? palaceTowerBonus(s, 'player', now) : 0;
        const towerD = lm.id === GRAND_PALACE_ID && prevOwner ? palaceTowerBonus(s, prevOwner, now) : 0;
        const ap0 = armyAttackPower(combined, p) * (1 + heroBonus(hero, s).attack + (landmarkBuffs(s, 'player').armyAttack + royalBuffsFor(s, 'player').armyAttack) + towerB);
        rallyWallHit = strikeWall(s, lm.id, [{ owner: 'player', troops: leader, heroSiege: heroBonus(hero, s).siege }, ...allies.map((j) => ({ owner: j.owner, troops: j.troops }))], now);
        const dp0 = Math.max(1, armyDefensePower(d.troops, p) * (1 + 0.05 * (rallyWallHit ? rallyWallHit.integrity : 1)) * (1 + towerD));
        const ap = ap0 * (0.92 + rand(s) * 0.16);
        const dpr = dp0 * (0.92 + rand(s) * 0.16);
        win = ap > dpr;
        const ratio = ap / dpr;
        lossFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
        lines.push('Combined attack power ' + Math.round(ap) + ' vs garrison ' + Math.round(dpr) + '.');
        lines.push(...wallHitLines(rallyWallHit));
        rd = { battle: 'rally', defName: ownerNameForLandmark(s, prevOwner) + ' at ' + landmarkDef(lm).name, ap, dp: dpr, defTroops: { ...d.troops }, defLoss: splitLosses(d.troops, win ? clamp(0.5 * ratio, 0.3, 1) : clamp(0.3 * ratio, 0.05, 0.5)), vsMonster: false, defense: {
          landmarkAttackPct: Math.round((landmarkBuffs(s, 'player').armyAttack + royalBuffsFor(s, 'player').armyAttack) * 1000) / 10, landmarkFortPct: 5 * (rallyWallHit ? rallyWallHit.integrity : 1),
        }, notes: ['Landmark garrison (+5% fortification). Rally power is resolved without class-counter multipliers; the matchup below shows the troop compositions.'] };
        const lname = landmarkDef(lm).name;
        title = win ? 'Rally Captured: ' + lname : 'Rally Battle at ' + lname;
        if (prevOwner !== null && !d.watch) {
          rallyVsLord = true;
          const fallen: Troops = win ? tierCasualties(lm.garrison, UNIT_IDS.reduce((sum, u) => { const g = lm.garrison[u] ?? 0; return sum + g - Math.floor(g * 0.5); }, 0)) : { ...lm.garrison };
          if (rd) hospitalize(s, prevOwner, capTroops(rd.defLoss, fallen), 'defender', rallyDefWounded);
          lines.push('Defending wounded sent to the Hospital: ' + sumTroops(rallyDefWounded) + '.');
        }
        if (win) {
          if (prevOwner) {
            const dt = townOf(s, prevOwner);
            if (dt) { const back: Troops = retreatSurvivors(lm.garrison, UNIT_IDS.reduce((sum, u) => sum + Math.floor((lm.garrison[u] ?? 0) * 0.5), 0)); addT(dt.troops, back); }
          }
          const survivors = copyT(leader);
          addT(survivors, leaderRallyLoss(), -1);
          lm.owner = 'player'; attachHoldingToAlliance(s, lm, 'player'); noteHoldingCaptured(s, 'player', lm.id, now); lm.capturedAt = now; lm.regenAt = null; lm.scouted = false; if (s.multiplayer) invalidateHoldingIntel(s, lm.id);
          lm.garrison = survivors;
          leaderStationed = true;
          loot.gold += 200;
          lines.push('Victory! Your rally captured ' + lname + '. Your surviving troops hold it as the garrison.');
          lines.push('Realm-wide buff: ' + landmarkDef(lm).buffText + '.');
        } else {
          const defLoss = splitLosses(d.troops, clamp(0.3 * ratio, 0.05, 0.5));
          if (troopCount(lm.garrison) > 0) addT(lm.garrison, defLoss, -1);
          lines.push(lname + ' held.');
        }
        if (prevOwner) { onPlayerAggression(s, prevOwner, now); if (win) onCommonEnemy(s, prevOwner); }
      }
    }
  }

  // Split losses proportionally among contingents and send survivors home.
  const losses = splitLosses(combined, lossFrac);
  const share = (g: Troops): Troops => {
    const o: Troops = {};
    for (const u of UNIT_IDS) { const n = combined[u] ?? 0; if (n) { const l = Math.min(g[u] ?? 0, Math.round((losses[u] ?? 0) * (g[u] ?? 0) / n)); if (l > 0) o[u] = l; } }
    return o;
  };
  const leaderLoss = share(leader);
  const leaderBack = copyT(leader);
  addT(leaderBack, leaderLoss, -1);
  const allyWounded: Troops[] = allies.map((_, i) => territoryAllyWounded[i]);
  const shownLeaderLoss = territoryCombat ? territoryLeaderLoss : leaderStationed ? leaderRallyLoss() : leaderLoss;
  if (rallyVsLord && !territoryCombat) {
    hospitalize(s, 'player', shownLeaderLoss, 'attacker', rallyAtkWounded);
    allies.forEach((j, i) => {
      hospitalize(s, j.owner, share(j.troops), 'attacker', allyWounded[i]);
      mergeTroops(rallyAtkWounded, allyWounded[i]);
    });
  }
  if (rallyVsLord) {
    const mine = sumTroops(rallyAtkWounded) - allyWounded.reduce((n, w) => n + sumTroops(w), 0);
    lines.push('Your losses: ' + troopList(shownLeaderLoss) + ' (' + mine + ' wounded).');
  } else lines.push('Your losses: ' + troopList(leaderLoss) + '.');
  const total = troopCount(combined);
  const leaderShare = troopCount(leader) / Math.max(1, total);
  const myLoot: Res = zeroRes();
  for (const k of RES_KEYS) myLoot[k] = Math.floor(loot[k] * leaderShare);
  if (win) {
    lines.push('Spoils: ' + resList(loot) + ' — split by contribution.');
    lines.push('Your share (' + Math.round(leaderShare * 100) + '%): ' + resList(myLoot) + '.');
    for (const j of allies) {
      const sh = troopCount(j.troops) / Math.max(1, total);
      const part: Partial<Res> = {};
      for (const k of RES_KEYS) part[k] = Math.floor(loot[k] * sh);
      lines.push(lordName(s, j.owner) + "'s share (" + Math.round(sh * 100) + '%): ' + resList(part) + '.');
      const bt = townOf(s, j.owner);
      if (bt) for (const k of RES_KEYS) bt.resources[k] += part[k] ?? 0;
      if (isAlly(s, j.owner)) adjustTrust(s, j.owner, 3);
    }
  }
  allies.forEach((j, i) => {
    if (rallyVsLord) lines.push(lordName(s, j.owner) + ' lost: ' + troopList(territoryCombat ? territoryAllyLoss[i] : share(j.troops)) + ' (' + sumTroops(allyWounded[i]) + ' wounded).');
    else lines.push(lordName(s, j.owner) + ' lost: ' + troopList(share(j.troops)) + '.');
  });
  lines.push(...contributorLines(s, leader, allies));
  if (territoryCombat || rd) {
    const reportedAttackLoss: Troops = {};
    if (territoryCombat) {
      mergeTroops(reportedAttackLoss, territoryLeaderLoss);
      for (const l of territoryAllyLoss) mergeTroops(reportedAttackLoss, l);
    } else mergeTroops(reportedAttackLoss, losses);
    if (rd) defenseResult(s, { win, ap: rd.ap, dp: rd.dp, atkLoss: reportedAttackLoss, defLoss: rd.defLoss, defTroops: rd.defTroops, wall: rallyWallHit ?? undefined });
    else updateRallyAttackLosses(s, reportedAttackLoss);
  }
  const rallyReport = report(s, kind, title, lines, now, win);
  if (rd) {
    const losses = splitLosses(combined, lossFrac);
    rallyReport.battleDetail = makeBattleDetail({
      battle: rd.battle,
      attacker: { name: 'Your rally' + (allies.length ? ' + ' + allies.length + (allies.length === 1 ? ' allied contingent' : ' allied contingents') : ''), power: rd.ap, troops: combined, losses, wounded: rallyVsLord ? rallyAtkWounded : {} },
      defender: { name: rd.defName, power: rd.dp, troops: rd.defTroops, losses: rd.defLoss, wounded: rallyVsLord ? rallyDefWounded : {} },
      playerSide: 'attacker',
      vsMonster: rd.vsMonster,
      heroes: [heroBattleImpact(s, hero, { side: 'attacker', mode: rd.vsMonster ? 'hunt' : 'attack', troops: leader, enemy: rd.vsMonster ? undefined : rd.defTroops, research: p.research, mine: true })],
      defense: rd.defense,
      notes: [...rd.notes, rallyVsLord ? 'Wounded troops go to the Hospital of the lord who owns them, as far as it has free beds.' : 'Rally casualties are not sent to the Hospital.'],
    });
  }

  if (win) defenseLoot(s, loot);
  m.troops = leaderStationed ? {} : leaderBack;
  m.cargo = myLoot;
  // Castle rallies resolve immediately as a direct battle + plunder; everyone marches home.
  m.allianceRole = undefined;
  goHome(s, m, m.tx, m.ty, now);
  for (const j of allies) {
    const back = copyT(j.troops);
    addT(back, share(j.troops), -1);
    const end = m.targetType === 'gate' && m.path?.length ? m.path[m.path.length - 1] : { x: m.tx, y: m.ty };
    sendTroopsHomeMarch(s, j.owner, { x: end.x, y: end.y }, back, now, 'Rally contingent returning');
  }
  if (r) a.rallies = a.rallies.filter((x) => x.id !== r.id);
}

// ---------- hooks ----------
const hooks: AllianceHooks = {
  beginReturn: () => {},
  defenderExtras,
  applyDefenderLosses,
  embassyDefenseLines,
  validate(s, owner, kind, targetId) {
    if (owner === 'player') {
      if (kind === 'reinforce') {
        const town = townById(s, targetId);
        if (town && town.owner !== 'player') return isAlly(s, town.owner) || canGuardVassal(s, town, 'player') ? null : "You can only reinforce an allied lord's castle or one of your vassal outposts.";
        const lm = landmarksOf(s).find((l) => l.id === targetId);
        if (lm && lm.owner !== 'player') return landmarkHeldByAlly(s, lm) ? null : 'You can only reinforce a landmark you or an ally holds.';
      }
      if (kind === 'attack' || kind === 'siege' || kind === 'scout') {
        const town = townById(s, targetId);
        if (town && isAlly(s, town.owner)) return 'That lord is your ally. Dismiss them from the alliance first.';
      }
      if (kind === 'capture') {
        const lm = landmarksOf(s).find((l) => l.id === targetId);
        if (lm && landmarkHeldByAlly(s, lm)) return 'Your ally holds this landmark.';
      }
      const nap = diplomacyValidatePlayer(s, kind, targetId);
      if (nap) return nap;
      return null;
    }
    if (isAlly(s, owner)) {
      const town = townById(s, targetId);
      if ((kind === 'attack' || kind === 'siege' || kind === 'scout') && town && town.owner === 'player') return 'Allied.';
      const lm = landmarksOf(s).find((l) => l.id === targetId);
      if (kind === 'capture' && lm && lm.owner === 'player') return 'Allied.';
    }
    return null;
  },
  tagMarch(s, owner, m) {
    if (owner !== 'player' || m.kind !== 'reinforce') return;
    const town = m.targetType === 'town' ? townById(s, m.targetId) : undefined;
    const lm = m.targetType === 'landmark' ? landmarksOf(s).find((l) => l.id === m.targetId) : undefined;
    if ((town && isAlly(s, town.owner)) || (lm && landmarkHeldByAlly(s, lm))) m.allianceRole = 'allyHelp';
  },
  allowsBotTarget(s, botId, targetOwner) {
    if (isAlly(s, botId) && targetOwner === 'player') return false;
    return diplomacyAllowsBotTarget(s, botId, targetOwner);
  },
  onArrive(s, m, now) {
    if (m.phase !== 'outbound') return false;
    if (diplomacyOnArrive(s, m, now)) return true;
    if (diplomacyBlocksArrival(s, m, now)) return true;
    if (m.allianceRole === 'rally') { resolveRally(s, m, now); return true; }
    if (m.allianceRole === 'rallyJoin') { arriveRallyJoin(s, m, now); return true; }
    if (m.allianceRole === 'embassy') { arriveEmbassyReinforcement(s, m, now); return true; }
    if (m.allianceRole === 'allyHelp') { arriveAllyHelp(s, m, now); return true; }
    if (isAlly(s, m.owner) && (m.kind === 'attack' || m.kind === 'siege' || m.kind === 'scout' || m.kind === 'capture')) {
      const town = m.targetType === 'town' ? townById(s, m.targetId) : undefined;
      const lm = m.targetType === 'landmark' ? landmarksOf(s).find((l) => l.id === m.targetId) : undefined;
      if ((town && town.owner === 'player') || (lm && lm.owner === 'player')) { goHome(s, m, m.tx, m.ty, now); return true; }
    }
    return false;
  },
  onBattle(s, attacker, defenderTownOwner, now) {
    if (attacker === 'player' && defenderTownOwner && defenderTownOwner !== 'player') {
      onPlayerAggression(s, defenderTownOwner, now);
    }
    if (attacker !== 'player' && defenderTownOwner && isAlly(s, defenderTownOwner) && !isAlly(s, attacker)) {
      const t = townOf(s, defenderTownOwner);
      if (t) pushAlert(s, t.id, 'town', t.x, t.y, 'Alliance Alert: ' + t.name + ' attacked', lordName(s, attacker) + ' attacked your ally ' + t.name + '.', now);
    }
  },
  onPlayerVictory(s, enemy) { onCommonEnemy(s, enemy); },
  onLandmarkAttack(s, attacker, lm, prevOwner, now) {
    recordDiplomaticConflict(s, attacker, prevOwner, now);
    if (attacker === 'player' && prevOwner && prevOwner !== 'player') {
      onPlayerAggression(s, prevOwner, now);
    }
    if (attacker !== 'player' && prevOwner && isAlly(s, prevOwner) && !isAlly(s, attacker)) {
      pushAlert(s, lm.id, 'landmark', lm.x, lm.y, 'Alliance Alert: ' + landmarkDef(lm).name + ' attacked', lordName(s, attacker) + ' attacked ' + landmarkDef(lm).name + ', held by your ally ' + lordName(s, prevOwner) + '.', now);
    }
    if (prevOwner && isAlly(s, prevOwner) && attacker !== 'player' && playerAidAt(s, lm.id).length) adjustTrust(s, prevOwner, 3);
    if (lm.owner !== prevOwner) for (const aid of playerAidAt(s, lm.id)) returnPlayerAid(s, aid, now);
  },
  botRallyTurn(s, botId, now, surprise = false) {
    return diplomacyStartRallyTurn(s, botId, now, surprise);
  },
  botQuickTurn(s, botId, now) {
    const once = () => {
      const a = s.alliance;
      if (a && a.members.includes(botId)) {
        if (a.call && now <= a.call.expiresAt) allyDispatchReinforce(s, botId, now);
        for (const r of a.rallies) if (r.phase === 'prep' && now < r.departsAt) allyJoinRally(s, r, botId, now);
      }
      diplomacyQuickTurn(s, botId, now);
    };
    once();
    const w = scoutWorld(s);
    if (w) {
      const previous = w.bound ?? null;
      for (const id of Object.keys(w.players)) {
        if (id === previous) continue;
        const a = w.players[id].alliance;
        if (!a) continue;
        const key = allianceKeyOf(s, botId);
        const relevant = a.members?.includes(botId)
          || (!!key && (a.coalitions ?? []).some((c) => c.expiresAt > now && c.members.includes(key)));
        if (!relevant) continue;
        switchScoutPerspective(s, id);
        try { once(); } finally { switchScoutPerspective(s, previous); }
      }
    }
  },
  botTurn(s, botId, now) {
    const a = s.alliance;
    if (!a || !a.members.includes(botId)) { diplomacyBotTurn(s, botId, now); return; }
    if (a.call && now <= a.call.expiresAt) allyDispatchReinforce(s, botId, now);
    for (const r of a.rallies) if (r.phase === 'prep' && now < r.departsAt) allyJoinRally(s, r, botId, now);
    diplomacyBotTurn(s, botId, now);
  },
  process(s, now) {
    const a = s.alliance;
    if (!a) return;
    if (a.call && now > a.call.expiresAt) a.call = null;
    for (const g of [...a.embassyGarrison]) if (g.leavesAt <= now) {
      sendGarrisonHome(s, g, now);
      report(s, 'info', 'Allied reinforcements returned home', [lordName(s, g.from) + "'s " + troopList(g.troops) + ' finished their stay at your Embassy and marched home.'], now);
    }
    for (const r of [...a.rallies]) if (r.phase === 'prep' && r.departsAt <= now) departRally(s, r, now);
    diplomacyProcess(s, now);
  },
  nextEvent(s, from, to) {
    let next = to;
    const c = (x: number | null | undefined) => { if (x !== null && x !== undefined && x > from && x < next) next = x; };
    const a = s.alliance;
    if (!a) return next;
    for (const g of a.embassyGarrison) c(g.leavesAt);
    for (const r of a.rallies) if (r.phase === 'prep') c(r.departsAt);
    if (a.call) c(a.call.expiresAt);
    return diplomacyNextEvent(s, from, next);
  },
  heroBusy(s, heroId) {
    return !!s.alliance?.rallies.some((r) => r.phase === 'prep' && r.heroId === heroId);
  },
  landmarkExtraDefenders(s, lm) {
    const out = playerAidTroops(s, lm.id);
    if (s.multiplayer) addT(out, foreignAidTroops(foreignAidAt(s, lm.id)));
    return out;
  },
  landmarkDefenderLosses(s, lm, losses, defendersBefore, wounded = {}) {
    const aids = playerAidAt(s, lm.id);
    if (!aids.length && !(s.multiplayer && foreignAidAt(s, lm.id).length)) return;
    const all = playerAidTroops(s, lm.id);
    for (const aid of aids) {
      const before = { ...aid.troops };
      for (const u of UNIT_IDS) {
        const t = defendersBefore[u] ?? 0;
        const n = t > 0 ? Math.min(aid.troops[u] ?? 0, Math.round((losses[u] ?? 0) * (aid.troops[u] ?? 0) / t)) : 0;
        if (n > 0) { aid.troops[u] = (aid.troops[u] ?? 0) - n; if (!aid.troops[u]) delete aid.troops[u]; }
      }
      hospitalize(s, 'player', troopsDiff(before, aid.troops), 'defender', wounded);
    }
    void all;
    allianceOf(s).playerAid = allianceOf(s).playerAid.filter((x) => troopCount(x.troops) > 0);
    if (s.multiplayer) for (const f of foreignAidAt(s, lm.id)) {
      const before = { ...f.aid.troops };
      for (const u of UNIT_IDS) {
        const t = defendersBefore[u] ?? 0;
        const n = t > 0 ? Math.min(f.aid.troops[u] ?? 0, Math.round((losses[u] ?? 0) * (f.aid.troops[u] ?? 0) / t)) : 0;
        if (n > 0) { f.aid.troops[u] = (f.aid.troops[u] ?? 0) - n; if (!f.aid.troops[u]) delete f.aid.troops[u]; }
      }
      hospitalize(s, f.sender.ownerKey, troopsDiff(before, f.aid.troops), 'defender', wounded);
      f.alliance.playerAid = f.alliance.playerAid.filter((x) => troopCount(x.troops) > 0);
    }
  },
};

joinHumanRallyAfterScout.current = allyJoinRally;
export function installAllianceHooks(beginReturn: AllianceHooks['beginReturn']) {
  hooks.beginReturn = beginReturn;
  allianceHooks.current = hooks;
}

// ---------- UI helpers (public info only) ----------
export interface AllySummary {
  botId: string;
  name: string;
  castleLevel: number;
  trust: number;
  standing: Standing;
  allied: boolean;
  giftReadyIn: number;
  inviteWhy: string | null;
  townId: string;
  x: number;
  y: number;
}

export function diplomacyRoster(s: GameState, now: number): AllySummary[] {
  const a = allianceOf(s);
  return s.bots.map((b) => {
    const t = townOf(s, b.id);
    const d = diploOf(s, b.id);
    return {
      botId: b.id, name: t?.name ?? 'Lord', castleLevel: t?.buildings.castle ?? 1, trust: Math.round(d.trust), standing: standingOf(d.trust),
      allied: a.members.includes(b.id), giftReadyIn: Math.max(0, d.giftReadyAt - now), inviteWhy: inviteBlockReason(s, b.id), townId: t?.id ?? '',
      x: t?.x ?? 0, y: t?.y ?? 0,
    };
  }).filter((x) => !!x.townId && s.towns.some((t) => t.id === x.townId && t.owner === x.botId));
}

export function activeRallies(s: GameState): Rally[] { return s.alliance?.rallies ?? []; }

/** Player-visible text of the alliance system, for secrecy checks. */
export function allianceVisibleText(s: GameState, now: number): string {
  const a = allianceOf(s);
  const parts: string[] = [a.name, a.tag];
  for (const r of diplomacyRoster(s, now)) parts.push(r.name, r.standing, String(r.trust), r.inviteWhy ?? '');
  for (const al of a.alerts) parts.push(al.title, al.text);
  for (const rep of s.reports) parts.push(rep.title, ...rep.lines);
  for (const r of a.rallies) parts.push(...contributorLines(s, r.troops, r.joined));
  return parts.join('\n');
}

export * from './diplomacy';
export { holdForJoiners };

function resolveRally(s: GameState, m: March, now: number): void {
  return withDefenseReports(s, m.targetId, 'player', m.troops, m.rallyAllies, now, true, () => resolveRallyInner(s, m, now));
}
import { withDefenseReports, defenseResult, defenseLoot, updateRallyAttackLosses, hospitalizePooled, returnPooledSurvivors } from './defenseReportHooks';

import { stageBotForRally } from './botTeleport';

import { INVITE_HOOKS } from './botPlanHooks';
const pendingInvite = (s: GameState, bot: string): boolean =>
  !!s.botRelations?.invites?.some((i) => i.bot === bot && i.alliance === relationAllianceOf(s, 'player'));
const queueBotInvite = (...args: Parameters<NonNullable<typeof INVITE_HOOKS.queue>>): void => {
  if (!INVITE_HOOKS.queue) throw new Error('Alliance invitations are not installed.');
  INVITE_HOOKS.queue(...args);
};

import { WAR_HOOKS } from './botPlanHooks';
const relationAllianceOf = (s: GameState, lord: string): string | null => WAR_HOOKS.allianceOf?.(s, lord) ?? null;
const forgetAllianceWars = (s: GameState, key: string, now: number): void => { WAR_HOOKS.forget?.(s, key, now); };
