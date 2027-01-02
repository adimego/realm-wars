import type { BotMind as SocialBot } from './types';
import { botInactive } from './botRoutine';
import { revengeTargets, belongsToRevenge, finishRevenge, activeRevenge, siegeRallyTarget } from './botSocialPlans';
import { NAP_HOOKS as socialNapHooks } from './botPlanHooks';
import { routineAllowsAttack, recordRoutineAttack, botRoutineStatus, targetPresenceAllowed, targetAbsence, routineNow, routineCanHelpAlliance, requestRoutineQuickLogin, routineRallyTimeAllowed, recordRoutineRallyTime, allianceRoutineOffset, allianceRallyEvening, routineRallyMode, withRoutineRally, markSurpriseRally, isSurpriseRally, routineHash } from './botRoutine';
import { battleCasualties, CASUALTY_ORDER_TEXT } from './tierCasualties';
import { UNITS } from '../config/units';
import { leadsActiveRally, rallyLimitReason } from './rallyLimits';
import { sortReports } from './reports';
import { holdingAllianceKey, holdsForLord, palaceStatus } from './kingdom';
import { attachHoldingToAlliance } from './allianceHoldings';
import { noteBotProgress } from './botGrowth';
import { strikeWall, wallHitLines, type WallHit } from './wallDurability';
import { territoryAssaultBlock, embassyRallyMarchMult } from './territory';
import { rallyRoom, rallyJoinCapacityError, splitEmbassyTroops } from './embassy';
import { hospitalize, troopsDiff, sumTroops } from './wounds';
import { powerTotals } from './power';
// Deeper AI Alliance Diplomacy: Non-Aggression Pacts, allied joint rallies, rival Defense Coalitions
// and counter-rallies, plus the Embassy Diplomacy feed.
// Pure TypeScript. Bot sleep schedules and personalities are consulted only to decide WHEN a lord acts;
// nothing here writes them into feed entries, reports, alerts or UI text.
import { invalidateHoldingIntel } from './intelInvalidation';
import { recordPushEvent } from './pushShared';
import type { GameState, March, Troops, Town } from './types';
import type {
  Rally, AllianceState, NapPact, NapProposal, DiplomacyFeedEntry, AlliedRally, DefenseCoalition, CounterRally, RallyTargetType, RallyJoin,
} from './allianceTypes';
import type { HeroId } from '../config/heroes';
import { UNIT_IDS } from '../config/units';
import {
  allianceOf, isAlly, embassyLevel, diploOf, standingOf, rallyTargetInfo, validateExactTroops,
} from './alliances';
import {
  allianceKeyOf, allianceNameOf, gatesOf, strongholdById, strongholdDefenders, strongholdDefensePower,
  crossZoneBlock, computeMarchPathForState, palaceLockReason, zoneAt, GRAND_PALACE_ID,
} from './kingdom';
import { pathLength } from './pathing';
import { landmarksOf, landmarkDef, landmarkDefenders } from './landmarks';
import { gameHoursMs } from './royal';
import {
  rand, playerTown, townOf, townById, troopCount, startMarch, validateMarch, travelMs, marchHero, heroBonus, heroBusy, botIsAsleep,
  armyAttackPower, armyDefensePower, zeroRes, landmarkBuffs, allianceHooks,
} from './engine';
import { holdForJoiners } from './alliances';
import { royalBuffsFor } from './royal';
import { humanByOwner, privateAlliance, sameMpAlliance, scoutWorld, stableOwner, switchScoutPerspective } from './multiplayerScout';
import { sharedBotRallyHolder, storedAlliedRallyHolder, humanRallyLeader, joinHumanAllyRally } from './mpAlliance';
import {
  diplomaticConflictHooks,
  botCastleRallyFree, botIntel, botJoinCastleRally, botRallyDeparture, botRallyHooks, botRallyMargin,
  expectedRallyHelp, mergeBotTroops, mindOf, prepareBotCastleRally, recordBotCastleBattle, sendBotScout, trimBotRally,
  BOT_INTEL_FRESH_MS, botCanScout, botRallyRatio,
} from './botTactics';

const MIN = 60_000;
export const NAP_DURATION_GAME_HOURS = 24;
export const NAP_PROPOSAL_GAME_HOURS = 8;
export const NAP_BREAK_COOLDOWN_GAME_HOURS = 8;
export const NAP_BREAK_TRUST_PENALTY = 15;
export const COALITION_GAME_HOURS = 12;
export const DIPLOMACY_FEED_CAP = 25;
export const ALLIED_RALLY_PREP_MIN = 6;
export const COUNTER_RALLY_PREP_MIN = 5;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const uid = (s: GameState, p: string) => p + (s.nextId++).toString(36);
const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
const lordName = (s: GameState, owner: string) => (owner === 'player' ? 'You' : townOf(s, owner)?.name ?? 'A lord');

function copyT(t: Troops): Troops { const o: Troops = {}; for (const u of UNIT_IDS) if ((t[u] ?? 0) > 0) o[u] = t[u]; return o; }
function addT(a: Troops, b: Troops, sign = 1) {
  for (const u of UNIT_IDS) { const v = (a[u] ?? 0) + sign * (b[u] ?? 0); if (v > 0) a[u] = v; else delete a[u]; }
}
function splitLosses(t: Troops, frac: number): Troops {
  return battleCasualties(t, frac);
}
function report(s: GameState, title: string, lines: string[], at: number, win?: boolean) {
  s.reports.unshift({ id: uid(s, 'r'), at, kind: 'info', title, lines: lines.filter((l) => l !== ''), win });
  if (s.reports.length > 80) { sortReports(s.reports); s.reports.length = 80; }
}

// ---------- state ----------
export function ensureDiplomacy(s: GameState): AllianceState {
  const a = allianceOf(s);
  if (!Array.isArray(a.pacts)) a.pacts = [];
  if (!Array.isArray(a.pactProposals)) a.pactProposals = [];
  if (!a.napCooldowns || typeof a.napCooldowns !== 'object') a.napCooldowns = {};
  if (!Array.isArray(a.diplomacyFeed)) a.diplomacyFeed = [];
  if (!Array.isArray(a.alliedRallies)) a.alliedRallies = [];
  if (!Array.isArray(a.coalitions)) a.coalitions = [];
  if (!Array.isArray(a.counterRallies)) a.counterRallies = [];
  return a;
}

/** Old saves: add the diplomacy fields (empty) without touching anything else. */
export function migrateDiplomacy(s: GameState): boolean {
  const a = s.alliance;
  const before = a ? ['pacts', 'pactProposals', 'napCooldowns', 'diplomacyFeed', 'alliedRallies', 'coalitions', 'counterRallies'].every((k) => (a as unknown as Record<string, unknown>)[k] !== undefined) : false;
  const st = ensureDiplomacy(s);
  const keys = new Set(rivalAllianceKeys(s));
  st.pacts = st.pacts!.filter((p) => p && typeof p.otherKey === 'string' && typeof p.expiresAt === 'number');
  st.pactProposals = st.pactProposals!.filter((p) => p && typeof p.otherKey === 'string');
  for (const r of [...st.alliedRallies!, ...st.counterRallies!]) { if (!Array.isArray(r.joined)) r.joined = []; if (!Array.isArray(r.handled)) r.handled = []; }
  void keys;
  return !before;
}

export function pushFeed(s: GameState, kind: DiplomacyFeedEntry['kind'], text: string, now: number) {
  const a = ensureDiplomacy(s);
  a.diplomacyFeed!.unshift({ id: uid(s, 'd'), at: now, kind, text });
  if (a.diplomacyFeed!.length > DIPLOMACY_FEED_CAP) a.diplomacyFeed!.length = DIPLOMACY_FEED_CAP;
}
export function diplomacyFeed(s: GameState): DiplomacyFeedEntry[] { return s.alliance?.diplomacyFeed ?? []; }

// ---------- alliance keys ----------
/** Rival alliance keys: every AI alliance with at least one non-allied member, plus lone non-allied lords. */
export function rivalAllianceKeys(s: GameState): string[] {
  const out: string[] = [];
  for (const b of s.bots) {
    if (isAlly(s, b.id)) continue;
    if (!townOf(s, b.id)) continue;
    const k = allianceKeyOf(s, b.id);
    if (k && k !== 'player' && !out.includes(k)) out.push(k);
  }
  return out;
}
export function membersOfAllianceKey(s: GameState, key: string): string[] {
  if (key === 'player') return ['player', ...(s.alliance?.members ?? [])];
  return s.bots.filter((b) => !isAlly(s, b.id) && allianceKeyOf(s, b.id) === key && !!townOf(s, b.id)).map((b) => b.id);
}
export function rivalAllianceName(s: GameState, key: string): string {
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai) return '[' + ai.tag + '] ' + ai.name;
  return townOf(s, key)?.name ?? 'A rival lord';
}

function avgTrust(s: GameState, key: string): number {
  const m = membersOfAllianceKey(s, key);
  if (!m.length) return 40;
  return m.reduce((x, id) => x + diploOf(s, id).trust, 0) / m.length;
}
function powerOf(s: GameState, ids: string[]): number {
  let p = 0;
  const powers = powerTotals(s);
  for (const id of ids) p += powers.get(id) ?? 0;
  return p;
}
// ---------- NAP queries ----------
export function activePactWith(s: GameState, key: string, now = s.lastTick): NapPact | undefined {
  return s.alliance?.pacts?.find((p) => p.otherKey === key && p.expiresAt > now);
}
/** True when two lords belong to different sides that share an active Non-Aggression Pact. */
export function napProtects(s: GameState, a: string | null | undefined, b: string | null | undefined, now = s.lastTick): boolean {
  if (!a || !b) return false;
  const w = s.multiplayer ? scoutWorld(s) : undefined;
  if (w) {
    // A pact holds for every human, whichever human is bound while the bot acts.
    for (const h of Object.values(w.players)) {
      if (h.userId === w.bound) continue;
      const ha = privateAlliance(w, h);
      if (!ha?.pacts?.length) continue;
      const own = new Set([h.ownerKey, ...ha.members.map((m) => stableOwner(w, m))]);
      const sa = stableOwner(w, a), sb = stableOwner(w, b);
      const other = own.has(sa) && !own.has(sb) ? sb : own.has(sb) && !own.has(sa) ? sa : null;
      if (other) {
        const k = intrinsicKey(s, other);
        if (ha.pacts.some((p) => p.expiresAt > now && (p.otherKey === k || p.otherKey === other))) return true;
      }
    }
  }
  if (!s.alliance?.pacts?.length) return false;
  const ka = allianceKeyOf(s, a), kb = allianceKeyOf(s, b);
  if (!ka || !kb || ka === kb) return false;
  if (ka === 'player') return !!activePactWith(s, kb, now);
  if (kb === 'player') return !!activePactWith(s, ka, now);
  return false;
}

/** Owner of whatever a march/rally targets (null for neutral or monsters). */
export function targetOwnerOf(s: GameState, targetId: string): string | null {
  const t = townById(s, targetId);
  if (t) return t.owner;
  const lm = landmarksOf(s).find((l) => l.id === targetId);
  if (lm) return lm.owner;
  const sh = strongholdById(s, targetId);
  if (sh) return sh.sh.owner;
  return null;
}
function targetNameOf(s: GameState, targetId: string): string {
  const t = townById(s, targetId);
  if (t) return t.name;
  const lm = landmarksOf(s).find((l) => l.id === targetId);
  if (lm) return landmarkDef(lm).name;
  const sh = strongholdById(s, targetId);
  if (sh) return sh.sh.name;
  return 'the target';
}

/** Player-facing block when an action would violate a NAP. */
export function playerNapBlock(s: GameState, targetId: string, now = s.lastTick): string | null {
  const owner = targetOwnerOf(s, targetId);
  if (!owner || !napProtects(s, 'player', owner, now)) return null;
  const key = allianceKeyOf(s, owner)!;
  return 'A Non-Aggression Pact with ' + rivalAllianceName(s, key) + ' protects ' + targetNameOf(s, targetId) + '. Break the pact in the Embassy before attacking.';
}

// ---------- NAP commands ----------
function napDuration(s: GameState) { return gameHoursMs(s, NAP_DURATION_GAME_HOURS); }

function signPact(s: GameState, key: string, by: 'player' | 'ai', now: number) {
  const a = ensureDiplomacy(s);
  const ex = a.pacts!.find((p) => p.otherKey === key);
  if (ex) { ex.expiresAt = now + napDuration(s); ex.startedAt = now; }
  else a.pacts!.push({ id: uid(s, 'n'), otherKey: key, startedAt: now, expiresAt: now + napDuration(s), by });
  a.pactProposals = a.pactProposals!.filter((p) => p.otherKey !== key);
  const name = rivalAllianceName(s, key);
  pushFeed(s, 'pact', (ex ? 'Non-Aggression Pact renewed with ' : 'Non-Aggression Pact signed with ') + name + ' for 24 game hours. Neither side will attack the other.', now);
  report(s, ex ? 'Pact renewed: ' + name : 'Non-Aggression Pact: ' + name, ['Neither side will attack or raid the other while the pact holds (24 game hours, renewable).'], now);
  recallHostileMarches(s, key, now);
}

/** Marches already on the road between pact partners turn back rather than break the treaty. */
function recallHostileMarches(s: GameState, key: string, now: number) {
  for (const m of s.marches) {
    if (m.phase !== 'outbound') continue;
    if (!['attack', 'siege', 'capture'].includes(m.kind)) continue;
    const owner = targetOwnerOf(s, m.targetId);
    if (!owner) continue;
    if (allianceKeyOf(s, m.owner) === allianceKeyOf(s, owner)) continue;
    if (!napProtects(s, m.owner, owner, now)) continue;
    if (allianceKeyOf(s, key) !== allianceKeyOf(s, m.owner) && allianceKeyOf(s, key) !== allianceKeyOf(s, owner)) continue;
    const f = clamp((now - m.departAt) / Math.max(1, m.arriveAt - m.departAt), 0, 1);
    allianceHooks.current?.beginReturn(s, m, m.sx + (m.tx - m.sx) * f, m.sy + (m.ty - m.sy) * f, now);
  }
}

/** Would the rival alliance accept a pact offered by the player? Based on standing and relative power. */
export function rivalAcceptsNap(s: GameState, key: string): { accept: boolean; message: string } {
  const name = rivalAllianceName(s, key);
  const trust = avgTrust(s, key);
  const mine = powerOf(s, membersOfAllianceKey(s, 'player'));
  const theirs = Math.max(1, powerOf(s, membersOfAllianceKey(s, key)));
  const ratio = mine / theirs;
  const coalitionAgainstUs = (s.alliance?.coalitions ?? []).some((c) => c.againstKey === 'player' && c.members.includes(key) && c.expiresAt > s.lastTick);
  if (coalitionAgainstUs && trust < 60) return { accept: false, message: name + ' declines: "Our banners stand with the coalition against your advance. No pact today."' };
  if (trust < 30 && ratio < 1.5) return { accept: false, message: name + ' declines: "We do not sign with those we do not trust. Earn our regard first."' };
  if (trust < 40 && ratio < 0.8) return { accept: false, message: name + ' declines: "Your realm is not yet worth our seal."' };
  if (trust >= 60) return { accept: true, message: name + ' accepts: "Friends keep their swords sheathed. Let the pact stand."' };
  if (ratio >= 1.5) return { accept: true, message: name + ' accepts: "A strong neighbour makes a wise partner. We agree."' };
  return { accept: true, message: name + ' accepts: "Peace serves us both. The pact is sealed."' };
}

export function proposeNap(s: GameState, actorId: string, targetAllianceId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const a = ensureDiplomacy(s);
  if (actorId !== 'player') return 'Only your realm can send this proposal.';
  if (embassyLevel(s) < 1) return 'Construct the Embassy to conduct diplomacy.';
  if (!rivalAllianceKeys(s).includes(targetAllianceId)) return 'That alliance is not a rival you can treat with.';
  const cd = a.napCooldowns![targetAllianceId] ?? 0;
  if (cd > now) return 'Envoys from ' + rivalAllianceName(s, targetAllianceId) + ' refuse to meet after the broken pact. Try again later.';
  if (a.pactProposals!.some((p) => p.otherKey === targetAllianceId)) return 'A proposal with ' + rivalAllianceName(s, targetAllianceId) + ' is already pending.';
  const renew = !!activePactWith(s, targetAllianceId, now);
  const prop: NapProposal = {
    id: uid(s, 'p'), otherKey: targetAllianceId, direction: 'outgoing', createdAt: now,
    expiresAt: now + gameHoursMs(s, NAP_PROPOSAL_GAME_HOURS), renew,
    message: renew ? 'You offered to renew the Non-Aggression Pact.' : 'You offered a Non-Aggression Pact.',
  };
  a.pactProposals!.push(prop);
  pushFeed(s, 'proposal', 'You sent ' + (renew ? 'a pact renewal' : 'a Non-Aggression Pact proposal') + ' to ' + rivalAllianceName(s, targetAllianceId) + '.', now);
  // The rival court answers once one of its lords next holds audience (on their own turn).
  return null;
}

function answerOutgoing(s: GameState, botId: string, now: number) {
  const a = ensureDiplomacy(s);
  const key = allianceKeyOf(s, botId);
  if (!key) return;
  const prop = a.pactProposals!.find((p) => p.direction === 'outgoing' && p.otherKey === key);
  if (!prop || now - prop.createdAt < 20_000) return;
  a.pactProposals = a.pactProposals!.filter((p) => p.id !== prop.id);
  const res = rivalAcceptsNap(s, key);
  if (res.accept) signPact(s, key, 'player', now);
  else pushFeed(s, 'proposal', res.message, now);
  report(s, res.accept ? 'Pact proposal accepted' : 'Pact proposal declined', [res.message], now);
}

// ---------- bot-initiated offers ----------
const HOUR = 60 * MIN;
export const MAX_PENDING_BOT_OFFERS = 2;
export const BOT_OFFER_MIN_GAP_MS = 3 * HOUR;
export const BOT_OFFER_SPREAD_MS = 2 * HOUR;
export const BOT_OFFER_EXPIRY_MS = 2 * HOUR;
export const BOT_OFFER_DECLINE_MS = 24 * HOUR;
export const BOT_OFFER_REPEAT_MS = 12 * HOUR;
export const BOT_OFFER_RANGE = 2600;
const CONFLICT_MEMORY_MS = 4 * HOUR;

type OfferReason = NonNullable<NapProposal['reason']>;
interface OfferChoice { key: string; reason: OfferReason; text: string; score: number; }

function intrinsicKey(s: GameState, id: string): string {
  return s.kingdom?.aiAlliances.find((a) => a.members.includes(id))?.id ?? id;
}
/** The alliance key plus every lord in it, so a group can never ask through another member. */
function offerIdentities(s: GameState, key: string): string[] {
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai) return [key, ...ai.members];
  const current = s.kingdom?.aiAlliances.find((a) => a.members.includes(key));
  return current ? [key, current.id, ...current.members] : [key];
}
function overlaps(s: GameState, a: string, b: string): boolean {
  if (a === b) return true;
  const ids = new Set(offerIdentities(s, a));
  return offerIdentities(s, b).some((id) => ids.has(id));
}
function setOfferCooldown(s: GameState, key: string, until: number) {
  const st = ensureDiplomacy(s).botOffers;
  if (!st) return;
  for (const id of offerIdentities(s, key)) st.cooldowns[id] = Math.max(st.cooldowns[id] ?? 0, until);
}
function offerCooling(s: GameState, a: AllianceState, key: string, now: number): boolean {
  const cd = a.botOffers?.cooldowns;
  if (!cd) return false;
  return offerIdentities(s, key).some((id) => (cd[id] ?? 0) > now);
}

export function recordDiplomaticConflict(s: GameState, attacker: string | null | undefined, defender: string | null | undefined, now: number) {
  if (!attacker || !defender || attacker === defender) return;
  const list = (s.diplomaticConflicts ?? []).filter((c) =>
    now - c.at < CONFLICT_MEMORY_MS && !(c.attacker === attacker && c.defender === defender));
  const phase = s.kingdom ? palaceStatus(s, now).phase : 'locked';
  if (phase === 'siege' || phase === 'final') list.push({ attacker, defender, at: now, sundaySiege: true });
  else list.push({ attacker, defender, at: now });
  if (list.length > 80) list.splice(0, list.length - 80);
  s.diplomaticConflicts = list;
}

interface Conflict { attacker: string; defender: string; }

function currentConflicts(s: GameState, now: number): Conflict[] {
  const out: Conflict[] = (s.diplomaticConflicts ?? []).filter((c) => now - c.at < CONFLICT_MEMORY_MS);
  for (const m of s.marches) {
    if (m.phase !== 'outbound' && m.phase !== 'besieging') continue;
    if (m.kind !== 'attack' && m.kind !== 'siege' && m.kind !== 'capture') continue;
    if (m.allianceRole === 'rallyJoin' || m.allianceRole === 'alliedRallyJoin') continue;
    const target = targetOwnerOf(s, m.targetId);
    if (target && target !== m.owner) out.push({ attacker: m.owner, defender: target });
  }
  for (const b of s.bots) {
    const r = b.war?.revenge;
    if (!r || r.until <= now) continue;
    const t = townById(s, r.targetId);
    if (t?.owner && t.owner !== b.id) out.push({ attacker: t.owner, defender: b.id });
  }
  return out;
}

/** Does this rival have a genuine reason to propose peace to the currently bound human? */
function evaluateOffer(s: GameState, key: string, now: number, conflicts: Conflict[], forMigration = false): OfferChoice | null {
  const a = ensureDiplomacy(s);
  const me = townOf(s, 'player');
  if (!me || (me.buildings.embassy ?? 0) < 1) return null;
  if (!key || key === 'player') return null;
  const members = membersOfAllianceKey(s, key);
  if (!members.length) return null;
  const mine = new Set(['player', ...a.members]);
  const theirs = new Set<string>(members);
  if (members.some((id) => mine.has(id))) return null;
  if (a.pacts!.some((p) => p.expiresAt > now && overlaps(s, p.otherKey, key))) return null;
  if ((a.napCooldowns![key] ?? 0) > now) return null;
  if ((a.coalitions ?? []).some((c) => c.againstKey === 'player' && c.members.includes(key) && c.expiresAt > now)) return null;
  if (!forMigration) {
    if (a.pactProposals!.some((p) => overlaps(s, p.otherKey, key))) return null;
    if (offerCooling(s, a, key, now)) return null;
  }

  let nearest = Infinity;
  let nearestTown: Town | undefined;
  for (const id of members) {
    const t = townOf(s, id);
    if (!t) continue;
    const d = dist(t.x, t.y, me.x, me.y);
    if (d < nearest) { nearest = d; nearestTown = t; }
  }
  if (!nearestTown || nearest > BOT_OFFER_RANGE) return null;
  const trusts = members.map((id) => a.diplo.find((d) => d.botId === id)?.trust ?? 40);
  const trust = trusts.reduce((x, y) => x + y, 0) / trusts.length;
  if (trust < 40 || trusts.some((t) => t < 30)) return null;

  const myEnemies = new Set<string>();
  const theirEnemies = new Set<string>();
  let pressed = false;
  let presser: string | null = null;
  for (const c of conflicts) {
    const ca = c.attacker, cb = c.defender;
    if ((mine.has(ca) && theirs.has(cb)) || (theirs.has(ca) && mine.has(cb))) return null;
    if (mine.has(ca)) myEnemies.add(cb);
    else if (mine.has(cb)) myEnemies.add(ca);
    if (theirs.has(ca)) theirEnemies.add(cb);
    else if (theirs.has(cb)) theirEnemies.add(ca);
    if (theirs.has(cb) && !theirs.has(ca) && !mine.has(ca)) { pressed = true; presser = ca; }
  }
  const enemyKey = (id: string) => allianceKeyOf(s, id);
  const myEnemyKeys = new Set([...myEnemies].map(enemyKey));
  let shared: string | null = null;
  for (const e of theirEnemies) {
    if (mine.has(e) || theirs.has(e)) continue;
    if (myEnemies.has(e) || (enemyKey(e) !== null && myEnemyKeys.has(enemyKey(e)))) { shared = e; break; }
  }

  // Humans in the same alliance are one party: another member should not receive the same approach.
  const w = scoutWorld(s);
  if (w && w.bound && w.players[w.bound]) {
    const self = w.players[w.bound];
    for (const other of Object.values(w.players)) {
      if (!sameMpAlliance(w, self, other)) continue;
      const oa = privateAlliance(w, other);
      if (!oa) continue;
      if ((oa.pacts ?? []).some((p) => p.expiresAt > now && overlaps(s, p.otherKey, key))) return null;
      if ((oa.pactProposals ?? []).some((p) => p.expiresAt > now && overlaps(s, p.otherKey, key))) {
        if (!forMigration) return null;
      }
      if (!forMigration && offerCooling(s, oa, key, now)) return null;
    }
  }

  const army = (ids: Iterable<string>) => {
    return Math.max(1, powerOf(s, [...new Set(ids)]));
  };
  const ratio = army(theirs) / army(mine);
  // Much weaker lords, and overwhelmingly stronger ones, do not make useful partners.
  if (ratio < 0.5 && !(pressed && ratio >= 0.3 && trust >= 40)) return null;
  if (ratio > 3.5 && !(trust >= 60 && ratio <= 5)) return null;

  const closeness = 15 * (1 - nearest / BOT_OFFER_RANGE);
  const balance = 10 * (1 - Math.min(1, Math.abs(Math.log(ratio)) / 1.5));
  const ai = s.kingdom?.aiAlliances.find((x) => x.id === key);
  const voice = ai && members.length > 1 ? ' We speak for all our banners.' : '';
  const make = (reason: OfferReason, text: string, score: number): OfferChoice =>
    ({ key, reason, text: text + voice, score: score + closeness + balance + (trust - 40) / 4 });

  if (shared) return make('shared_enemy', allianceNameOf(s, allianceKeyOf(s, shared)) + ' threatens us both. Let us keep peace between our banners.', 100);
  if (pressed && ratio <= 1.25) {
    const who = presser ? allianceNameOf(s, allianceKeyOf(s, presser)) : 'our enemies';
    return make('protection', 'Our lands are under pressure from ' + who + '. We seek a pact with a strong neighbour.', 85);
  }
  if (trust >= 60) return make('good_relations', 'Our realms have kept good relations. Let us seal that friendship with a pact.', 65);
  if (ratio >= 0.6 && ratio <= 2) return make('neighbors', 'We are neighbouring realms of similar strength. A pact would keep both our borders secure.', 45);
  return null;
}

function offerMessage(s: GameState, c: OfferChoice): string {
  return rivalAllianceName(s, c.key) + ' sends envoys: "' + c.text + '"';
}

const BOT_OFFER_FEED = (text: string) =>
  / sends envoys: "/.test(text) || /^The pact offer from .* lapsed without an answer\.$/.test(text);

/** One-time cleanup of saves made before bot offers were limited. Player-initiated proposals are untouched. */
export function ensureBotOffers(s: GameState, now = s.lastTick): boolean {
  if (!s.alliance) return false;
  if (s.alliance.botOffers && typeof s.alliance.botOffers.nextAt === 'number' &&
      s.alliance.botOffers.cooldowns && typeof s.alliance.botOffers.cooldowns === 'object') return false;
  const a = ensureDiplomacy(s);
  a.botOffers = { nextAt: 0, cooldowns: {} };
  const incoming = a.pactProposals!.filter((p) => p.direction === 'incoming');
  const hadOffers = incoming.length > 0 || a.diplomacyFeed!.some((f) => f.kind === 'proposal' && BOT_OFFER_FEED(f.text)) ||
    (s.reports ?? []).some((r) => r.title.startsWith('Pact offered by '));
  const kept = new Map<string, OfferChoice>();
  if (incoming.length) {
    const conflicts = currentConflicts(s, now);
    const scored: { p: NapProposal; c: OfferChoice }[] = [];
    for (const p of incoming) {
      if (p.expiresAt <= now) continue;
      if (a.pactProposals!.some((x) => x.direction === 'outgoing' && overlaps(s, x.otherKey, p.otherKey))) continue;
      const c = evaluateOffer(s, p.otherKey, now, conflicts, true);
      if (c) scored.push({ p, c });
    }
    scored.sort((x, y) => y.c.score - x.c.score || y.p.createdAt - x.p.createdAt);
    const seen: string[] = [];
    for (const { p, c } of scored) {
      if (kept.size >= MAX_PENDING_BOT_OFFERS) break;
      if (seen.some((k) => overlaps(s, k, p.otherKey))) continue;
      seen.push(p.otherKey);
      kept.set(p.id, c);
    }
  }
  a.pactProposals = a.pactProposals!.filter((p) => p.direction !== 'incoming' || kept.has(p.id));
  for (const p of incoming) {
    setOfferCooldown(s, p.otherKey, now + BOT_OFFER_REPEAT_MS);
    const c = kept.get(p.id);
    if (c) {
      p.message = offerMessage(s, c);
      p.reason = c.reason;
      p.expiresAt = now + BOT_OFFER_EXPIRY_MS;
    }
  }
  if (hadOffers) {
    a.botOffers.nextAt = now + BOT_OFFER_MIN_GAP_MS;
    const retained = a.pactProposals.filter((p) => p.direction === 'incoming');
    const retainedNames = new Map(retained.map((p) => ['Pact offered by ' + rivalAllianceName(s, p.otherKey), p]));
    if (Array.isArray(s.reports)) {
      const seenTitles = new Set<string>();
      s.reports = s.reports.filter((r) => {
        if (!r.title.startsWith('Pact offered by ')) return true;
        const p = retainedNames.get(r.title);
        if (!p || seenTitles.has(r.title)) return false;
        seenTitles.add(r.title);
        r.lines = [p.message, 'Answer from the Embassy.'];
        return true;
      });
    }
    const retainedFeed = new Map<string, string>();
    for (const p of retained) {
      retainedFeed.set(rivalAllianceName(s, p.otherKey) + ' sends envoys: "', p.message);
    }
    const seenFeed = new Set<string>();
    a.diplomacyFeed = a.diplomacyFeed!.filter((f) => {
      if (f.kind !== 'proposal' || !BOT_OFFER_FEED(f.text)) return true;
      for (const [prefix, message] of retainedFeed) {
        if (f.text.startsWith(prefix) && !seenFeed.has(prefix)) {
          seenFeed.add(prefix);
          f.text = message;
          return true;
        }
      }
      return false;
    });
  }
  return true;
}

function offerWindowOpen(a: AllianceState | undefined, now: number): boolean {
  if (!a) return true;
  if (a.botOffers && now < a.botOffers.nextAt) return false;
  let pending = 0;
  for (const p of a.pactProposals ?? []) if (p.direction === 'incoming' && p.expiresAt > now) pending++;
  return pending < MAX_PENDING_BOT_OFFERS;
}

/** The acting lord speaks for its whole alliance. Offers happen only on that lord's normal visit. */
function aiOfferNap(s: GameState, botId: string, now: number) {
  if (!townOf(s, 'player') || embassyLevel(s) < 1) return;
  const a = ensureDiplomacy(s);
  ensureBotOffers(s, now);
  if (isAlly(s, botId) || !offerWindowOpen(a, now)) return;
  const key = allianceKeyOf(s, botId);
  if (!key || key === 'player') return;
  const me = playerTown(s);
  if (!membersOfAllianceKey(s, key).some((id) => {
    const t = townOf(s, id);
    return !!t && dist(t.x, t.y, me.x, me.y) <= BOT_OFFER_RANGE;
  })) return;
  const conflicts = currentConflicts(s, now);
  const choice = evaluateOffer(s, key, now, conflicts);
  if (!choice) return;

  // Prefer the strongest strategic reasons; after a while any suitable nearby lord may send an envoy.
  const st = a.botOffers!;
  if (choice.reason === 'neighbors' || choice.reason === 'good_relations') {
    const waitingLong = now >= (st.nextAt || s.createdAt) + HOUR;
    if (!waitingLong) {
      const nearby = new Set<string>();
      for (const b of s.bots) {
        const t = townOf(s, b.id);
        if (!t || isAlly(s, b.id) || dist(t.x, t.y, me.x, me.y) > BOT_OFFER_RANGE) continue;
        const k = allianceKeyOf(s, b.id);
        if (k && k !== key && k !== 'player') nearby.add(k);
      }
      let better = 0;
      for (const k of nearby) {
        const other = evaluateOffer(s, k, now, conflicts);
        if (other && other.score > choice.score + 20) better++;
        if (better >= 2) return;
      }
    }
  }

  for (const id of Object.keys(st.cooldowns)) if (st.cooldowns[id] <= now) delete st.cooldowns[id];
  const name = rivalAllianceName(s, key);
  const msg = offerMessage(s, choice);
  a.pactProposals!.push({
    id: uid(s, 'p'), otherKey: key, direction: 'incoming', createdAt: now,
    expiresAt: now + BOT_OFFER_EXPIRY_MS, renew: false, message: msg, reason: choice.reason,
  });
  st.nextAt = now + BOT_OFFER_MIN_GAP_MS + rand(s) * BOT_OFFER_SPREAD_MS;
  setOfferCooldown(s, key, now + BOT_OFFER_REPEAT_MS);
  pushFeed(s, 'proposal', msg, now);
  report(s, 'Pact offered by ' + name, [msg, 'Answer from the Embassy.'], now);
}

/** Every human is considered in the same bot visit; expensive perspective switches happen only when needed. */
function diplomacyForAllHumans(s: GameState, botId: string, now: number) {
  if (!isAlly(s, botId)) {
    answerOutgoing(s, botId, now);
    aiOfferNap(s, botId, now);
  }
  const w = scoutWorld(s);
  if (!w) return;
  const previous = w.bound ?? null;
  const key = intrinsicKey(s, botId);
  const group = offerIdentities(s, key);
  for (const id of Object.keys(w.players)) {
    if (id === previous) continue;
    const p = w.players[id];
    const t = s.towns.find((x) => x.id === (w.bound && w.players[w.bound]?.townId === p.townId ? 'town_player' : p.townId));
    if (!t) continue;
    const a = p.alliance;
    if (a?.members.includes(botId)) continue;
    const outgoing = !!a?.pactProposals?.some((x) => x.direction === 'outgoing' && (x.otherKey === key || x.otherKey === botId) && now - x.createdAt >= 20_000);
    const nearby = offerWindowOpen(a, now) && (t.buildings.embassy ?? 0) >= 1 && group.some((member) => {
      const bt = townOf(s, member);
      return !!bt && dist(bt.x, bt.y, t.x, t.y) <= BOT_OFFER_RANGE;
    });
    if (!outgoing && !nearby) continue;
    // Avoid switching merely to evaluate a rival that is cooling down.
    if (!outgoing && a && offerCooling(s, a, key, now)) continue;
    switchScoutPerspective(s, id);
    try {
      if (!isAlly(s, botId)) {
        if (outgoing) answerOutgoing(s, botId, now);
        if (nearby) aiOfferNap(s, botId, now);
      }
    } finally { switchScoutPerspective(s, previous); }
  }
}

export function respondNapProposal(s: GameState, proposalId: string, accept: boolean, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const a = ensureDiplomacy(s);
  const p = a.pactProposals!.find((x) => x.id === proposalId);
  if (!p) return 'That proposal is no longer open.';
  if (p.direction !== 'incoming') return 'You cannot answer your own proposal.';
  a.pactProposals = a.pactProposals!.filter((x) => x.id !== p.id);
  // An answer to an offer from an old save still trims the rest of that save's backlog.
  if (!a.botOffers) {
    ensureBotOffers(s, now);
    a.botOffers!.nextAt = Math.max(a.botOffers!.nextAt, now + BOT_OFFER_MIN_GAP_MS);
  }
  const name = rivalAllianceName(s, p.otherKey);
  if (p.expiresAt <= now) {
    setOfferCooldown(s, p.otherKey, now + BOT_OFFER_REPEAT_MS);
    return 'That proposal is no longer open.';
  }
  if (accept) signPact(s, p.otherKey, 'ai', now);
  else {
    setOfferCooldown(s, p.otherKey, now + BOT_OFFER_DECLINE_MS);
    pushFeed(s, 'proposal', 'You declined the Non-Aggression Pact offered by ' + name + '.', now);
    for (const id of membersOfAllianceKey(s, p.otherKey)) { const d = diploOf(s, id); d.trust = clamp(d.trust - 2, 0, 100); }
  }
  return null;
}

export function withdrawNapProposal(s: GameState, proposalId: string, now: number): string | null {
  const a = ensureDiplomacy(s);
  const p = a.pactProposals!.find((x) => x.id === proposalId && x.direction === 'outgoing');
  if (!p) return 'That proposal is no longer open.';
  a.pactProposals = a.pactProposals!.filter((x) => x.id !== p.id);
  pushFeed(s, 'proposal', 'You withdrew your pact proposal to ' + rivalAllianceName(s, p.otherKey) + '.', now);
  return null;
}

export function breakNap(s: GameState, actorId: string, pactId: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const a = ensureDiplomacy(s);
  const p = a.pacts!.find((x) => x.id === pactId);
  if (!p) return 'That pact is no longer active.';
  a.pacts = a.pacts!.filter((x) => x.id !== p.id);
  const name = rivalAllianceName(s, p.otherKey);
  if (actorId === 'player') {
    for (const id of membersOfAllianceKey(s, p.otherKey)) { const d = diploOf(s, id); d.trust = clamp(d.trust - NAP_BREAK_TRUST_PENALTY, 0, 100); }
    a.napCooldowns![p.otherKey] = now + gameHoursMs(s, NAP_BREAK_COOLDOWN_GAME_HOURS);
    pushFeed(s, 'pact', 'You broke the Non-Aggression Pact with ' + name + '. Their trust in you fell, and they will not treat with you for a while.', now);
    report(s, 'Pact broken: ' + name, ['You broke the Non-Aggression Pact. Trust with ' + name + ' fell by ' + NAP_BREAK_TRUST_PENALTY + '.'], now);
  } else {
    pushFeed(s, 'pact', name + ' broke the Non-Aggression Pact with your alliance.', now);
  }
  return null;
}

// ---------- joint rallies: allied bots lead, player joins ----------
function spare(t: Town, share: number): Troops {
  const out: Troops = {};
  const total = troopCount(t.troops);
  const avail = Math.max(0, total - Math.min(total, 15));
  if (avail <= 0) return out;
  const want = Math.min(avail, Math.max(1, Math.floor(total * share)));
  for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * (want / total)); if (c > 0) out[u] = c; }
  return out;
}
function busyMarches(s: GameState, owner: string) {
  return s.marches.filter((m) => m.owner === owner && m.phase !== 'returning').length + s.sieges.filter((g) => g.attacker === owner).length;
}

export function alliedRallyTargetInfo(s: GameState, targetId: string, leaderId: string): { type: RallyTargetType; name: string; x: number; y: number; ok: boolean } | null {
  const info = rallyTargetInfo(s, targetId);
  if (!info) return null;
  const owner = targetOwnerOf(s, targetId);
  if (owner && (allianceKeyOf(s, owner) === 'player')) return { ...info, ok: false };
  if (owner && napProtects(s, leaderId, owner)) return { ...info, ok: false };
  return { type: info.type, name: info.name, x: info.x, y: info.y, ok: info.ok || info.type !== 'monster' };
}

function pickAlliedRallyTarget(s: GameState, leaderId: string): { id: string } | null {
  const lt = townOf(s, leaderId)!;
  const cands: { id: string; score: number }[] = [];
  for (const g of gatesOf(s)) {
    if (holdsForLord(s, g, leaderId)) continue;
    if (territoryAssaultBlock(s, leaderId, g.id)) continue;
    if (g.owner && napProtects(s, leaderId, g.owner)) continue;
    if (crossZoneBlock(s, leaderId, g.x, g.y, g.id)) continue;
    cands.push({ id: g.id, score: 3 + (g.owner === null ? 0.5 : 0) - dist(lt.x, lt.y, g.x, g.y) / 3000 });
  }
  for (const lm of landmarksOf(s)) {
    if (lm.owner && holdingAllianceKey(s, lm) === 'player') continue;
    if (lm.owner && napProtects(s, leaderId, lm.owner)) continue;
    if (palaceLockReason(s, lm.id, s.lastTick)) continue;
    if (crossZoneBlock(s, leaderId, lm.x, lm.y, lm.id)) continue;
    cands.push({ id: lm.id, score: (lm.id === GRAND_PALACE_ID ? 4 : 2) - dist(lt.x, lt.y, lm.x, lm.y) / 3000 });
  }
  for (const t of s.towns) {
    if (t.owner === leaderId || allianceKeyOf(s, t.owner) === 'player' || t.siegeId) continue;
    if (napProtects(s, leaderId, t.owner)) continue;
    if (allianceKeyOf(s, t.owner) === allianceKeyOf(s, leaderId)) continue;
    if (dist(lt.x, lt.y, t.x, t.y) > 2200) continue;
    cands.push({ id: t.id, score: 1.2 - dist(lt.x, lt.y, t.x, t.y) / 3000 });
  }
  const leader = mindOf(s, leaderId);
  if (leader?.routine) for (const c of cands) c.score -= targetAbsence(s, c.id, routineNow(s)) * 10;
  if (leader?.routine) {
    const allowed = cands.filter((c) => routineAllowsAttack(s, leaderId, c.id, routineNow(s)));
    cands.splice(0, cands.length, ...allowed);
  }
  cands.sort((a, b) => b.score - a.score);
  const b = mindOf(s, leaderId);
  if (!b) return cands[0] ?? null;
  const now = s.lastTick;
  for (const c of cands) {
    const t = townById(s, c.id);
    if (!t) return { id: c.id };
    if (!botCastleRallyFree(s, leaderId, t, now)) continue;
    const i = botIntel(s, b, t, now);
    if (i && now - i.at <= BOT_INTEL_FRESH_MS) {
      const combined = mergeBotTroops(spare(lt, 0.5), expectedRallyHelp(s, leaderId, s.alliance?.members ?? [], now));
      if ((botRallyRatio(s, leaderId, t, combined, now) ?? 0) >= botRallyMargin(s, leaderId)) return { id: c.id };
      continue;
    }
    if (botCanScout(s, t, now) && !b.war?.pending) return { id: c.id };
  }
  return null;
}

/** Start an allied rally led by an allied bot (used by the AI and by tests). */
export function startAlliedRally(s: GameState, leaderId: string, targetId: string | null, now: number): string | null {
  const a = ensureDiplomacy(s);
  if (!isAlly(s, leaderId)) return 'Only allied lords lead allied rallies.';
  const limit = rallyLimitReason(s, leaderId);
  if (limit) return limit;
  if (a.alliedRallies!.some((r) => r.phase === 'prep')) return 'An allied rally is already gathering.';
  const lt = townOf(s, leaderId);
  if (!lt) return 'Leader not found.';
  let tid = targetId ?? null;
  const planning = mindOf(s, leaderId);
  if (planning?.routine && botInactive(planning, now)) return 'The rally leader is unavailable.';
  if (!tid && planning?.routine) {
    if (planning.routine.grudge?.response === 'rally') tid = rallyRevengeChoice(s, planning, now);
    if (!tid) tid = siegeRallyTarget(s, planning, now).find((id) => !!alliedRallyTargetInfo(s, id, leaderId)?.ok) ?? null;
  }
  if (!tid && planning?.routine) tid = warRallyTargets(s, planning, now).find((id) => !!alliedRallyTargetInfo(s, id, leaderId)?.ok) ?? null;
  tid ??= pickAlliedRallyTarget(s, leaderId)?.id ?? null;
  if (!tid) return 'No suitable target.';
  const info = alliedRallyTargetInfo(s, tid, leaderId);
  if (!info || !info.ok) return 'Invalid target.';
  if (!routineAllowsAttack(s, leaderId, tid, now)) return 'The rally leader is unavailable.';
  if (!routineRallyTimeAllowed(s, leaderId, now, a.members)) return 'Waiting for the alliance evening.';
  const send = spare(lt, 0.5);
  if (troopCount(send) < 10) return 'Not enough troops.';
  const castle = townById(s, tid);
  if (castle && mindOf(s, leaderId)) {
    const b = mindOf(s, leaderId)!;
    if (botIsAsleep(b, now) && routineRallyMode(b) !== 'surprise') return 'The rally leader is unavailable.';
    const partners = a.members.filter((id) => id !== leaderId);
    if (targetId === null) {
      const why = prepareBotCastleRally(s, leaderId, castle, send, partners, now, 'rally');
      if (why) return why;
    } else {
      if (!botCastleRallyFree(s, leaderId, castle, now)) return 'Target is unavailable.';
      const i = botIntel(s, b, castle, now);
      if (i) {
        const why = prepareBotCastleRally(s, leaderId, castle, send, partners, now, 'raid-none' as never);
        if (why && i.at >= now - BOT_INTEL_FRESH_MS) return why;
      }
      if (!i || now - i.at > BOT_INTEL_FRESH_MS) {
        if (!sendBotScout(s, b, castle, now, 'rally') && !i) return 'No scouting information.';
      }
    }
  }
  addT(lt.troops, send, -1);
  recordRoutineRallyTime(s, leaderId, now, a.members);
  const r: AlliedRally = {
    id: uid(s, 'q'), leaderId, targetId: tid, targetType: info.type, startedAt: now,
    departsAt: now + ALLIED_RALLY_PREP_MIN * MIN, troops: send, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null,
  };
  a.alliedRallies!.push(r);
  markSurpriseRally(s, leaderId, r.id);
  if (planning?.routine && planning.routine.grudge && belongsToRevenge(s, planning, tid, now)) finishRevenge(s, planning, now, 'started-rally', tid);
  const surprise = isSurpriseRally(s, r.id);
  for (const id of new Set(a.members)) {
    if (id === leaderId) continue;
    const member = s.bots.find((x) => x.id === id);
    if (member?.routine) requestRoutineQuickLogin(member, now, surprise);
  }
  recordRoutineAttack(s, leaderId, now);
  if (leaderId.startsWith('bot')) noteBotProgress(s, leaderId, 'rallies');
  const text = lordName(s, leaderId) + ' called an Allied Rally against ' + info.name + '. Open Alliance → Rallies to join before it departs.';
  pushFeed(s, 'rally', text, now);
  a.alerts.unshift({ id: uid(s, 'a'), at: now, targetId: tid, targetType: info.type === 'landmark' ? 'landmark' : 'town', x: info.x, y: info.y, title: 'Allied Rally: ' + info.name, text });
  if (a.alerts.length > 12) a.alerts.length = 12;
  report(s, 'Allied Rally called: ' + info.name, [text], now);
  return null;
}

function allyMaybeStartRally(s: GameState, botId: string, now: number) {
  const a = ensureDiplomacy(s);
  if (!a.founded || !isAlly(s, botId) || leadsActiveRally(s, botId)) return;
  if (a.alliedRallies!.some((r) => r.phase === 'prep')) return;
  if ((a.alliedRallyNextAt ?? 0) > now) return;
  if (a.rallies.some((r) => r.phase === 'prep')) return;
  const leader = mindOf(s, botId);
  if (leader?.routine && !routineRallyTimeAllowed(s, botId, now, a.members)) return;
  const evening = !!leader?.routine && allianceRallyEvening(s, botId, now, allianceRoutineOffset(s, botId, a.members));
  if (rand(s) > (evening ? 0.85 : 0.18)) return;
  const err = evening && leader
    ? withRoutineRally(leader, 'rally', () => startAlliedRally(s, botId, null, now))
    : startAlliedRally(s, botId, null, now);
  a.alliedRallyNextAt = now + (err ? (evening ? 5 : 10) : (evening ? 20 : 45)) * MIN;
}

function joinBotAfterScout(s: GameState, botId: string, rallyId: string, now: number) {
  if (botInactive(mindOf(s, botId), now)) return;
  const w = scoutWorld(s);
  const tryHere = (): boolean => {
    const a = s.alliance;
    if (!a) return false;
    const existing = [...(a.alliedRallies ?? []), ...(a.counterRallies ?? []), ...a.rallies].find((r) => r.id === rallyId);
    if (existing && (existing.joined.some((j) => j.owner === botId) || s.marches.some((m) => m.owner === botId && m.rallyId === rallyId && m.phase === 'outbound'))) return true;
    const allied = a.alliedRallies?.find((r) => r.id === rallyId && r.phase === 'prep' && now < r.departsAt);
    if (allied) { allied.handled = allied.handled.filter((id) => id !== botId); allyJoinAlliedRally(s, allied, botId, now); return true; }
    const counter = a.counterRallies?.find((r) => r.id === rallyId && r.phase === 'prep' && now < r.departsAt);
    if (counter) {
      const bt = townOf(s, botId), lt = townOf(s, counter.leaderId);
      const [send] = splitEmbassyTroops(bt ? spare(bt, 0.4) : {}, rallyRoom(s, counter, counter.leaderId));
      if (bt && lt && troopCount(send) >= 3 && botJoinCastleRally(s, botId, counter.id, counter.targetId, counter.leaderId, mergeBotTroops(counter.troops, ...counter.joined.map((j) => j.troops)), send, now)
        && validateMarch(s, botId, { kind: 'attack', targetId: lt.id, troops: send, heroId: null }) === null
        && startMarch(s, botId, { kind: 'attack', targetId: lt.id, troops: send, heroId: null }, now) === null) {
        const m = [...s.marches].reverse().find((x) => x.owner === botId && x.targetId === lt.id && x.phase === 'outbound' && !x.allianceRole);
        if (m) { m.allianceRole = 'counterJoin'; m.rallyId = counter.id; m.kind = 'reinforce'; }
      }
      return true;
    }
    const human = a.rallies.find((r) => r.id === rallyId && r.phase === 'prep' && now < r.departsAt);
    if (human) { human.handled = human.handled.filter((id) => id !== botId); joinHumanRallyAfterScout.current?.(s, human, botId, now); return true; }
    return false;
  };
  if (tryHere() || !w) return;
  const previous = w.bound ?? null;
  for (const p of Object.values(w.players)) {
    if (p.userId === previous) continue;
    const a = p.alliance;
    if (!a) continue;
    const has = [...(a.alliedRallies ?? []), ...(a.counterRallies ?? []), ...(a.rallies ?? [])].some((r) => r.id === rallyId && r.phase === 'prep');
    if (!has) continue;
    switchScoutPerspective(s, p.userId);
    try { tryHere(); } finally { switchScoutPerspective(s, previous); }
    return;
  }
}

export const joinHumanRallyAfterScout: { current: null | ((s: GameState, r: Rally, botId: string, now: number) => void) } = { current: null };

function allyJoinAlliedRally(s: GameState, r: AlliedRally, botId: string, now: number) {
  if (botId === r.leaderId || r.handled.includes(botId) || !isAlly(s, botId)) return;
  const inactiveJoiner = mindOf(s, botId);
  if (botInactive(inactiveJoiner, now)) return;
  const joining = mindOf(s, botId);
  if (joining?.routine && (!routineCanHelpAlliance(joining, now) || !targetPresenceAllowed(s, joining, r.targetId, now))) return;
  const bt = townOf(s, botId);
  const lt = townOf(s, r.leaderId);
  if (!bt || !lt) return;
  r.handled.push(botId);
  const [send] = splitEmbassyTroops(spare(bt, 0.4), rallyRoom(s, r, r.leaderId));
  if (troopCount(send) < 3) return;
  if (!botJoinCastleRally(s, botId, r.id, r.targetId, r.leaderId, mergeBotTroops(r.troops, ...r.joined.map((j) => j.troops)), send, now)) return;
  if (!stageBotForRally(s, botId, r, r.leaderId, send, now)) return;
  if (startMarch(s, botId, { kind: 'reinforce', targetId: lt.id, troops: send, heroId: null }, now) !== null) return;
  const m = [...s.marches].reverse().find((x) => x.owner === botId && x.kind === 'reinforce' && x.targetId === lt.id && x.phase === 'outbound' && !x.allianceRole);
  if (m) {
    m.allianceRole = 'alliedRallyJoin'; m.rallyId = r.id;
    if (joining?.routine?.grudge?.response === 'rally' && belongsToRevenge(s, joining, r.targetId, now)) finishRevenge(s, joining, now, 'joined-rally', r.targetId);
  }
}

export function joinAlliedRally(s: GameState, rallyId: string, troops: Troops, heroId: HeroId | null, now: number): string | null {
  now = Math.max(now, s.lastTick);
  if (humanRallyLeader(s, rallyId)) {
    return joinHumanAllyRally(s, rallyId, humanRallyLeader(s, rallyId)!, troops, heroId, now,
      (st, targetId, sent, hero, t) => startMarch(st, 'player', { kind: 'reinforce', targetId, troops: sent, heroId: hero }, t),
      (st, h) => heroBusy(st, 'player', h));
  }
  const a = ensureDiplomacy(s);
  let r = a.alliedRallies!.find((x) => x.id === rallyId);
  const w = scoutWorld(s);
  if (!r && w) {
    const holder = sharedBotRallyHolder(s, rallyId);
    const stored = holder ? privateAlliance(w, w.players[holder])?.alliedRallies?.find((x) => x.id === rallyId) : undefined;
    if (stored) r = stored;
  }
  if (!r) return 'That rally is no longer gathering.';
  if (r.phase !== 'prep' || now >= r.departsAt) return 'That rally has already departed.';
  if (!isAlly(s, r.leaderId)) return 'That lord is no longer your ally.';
  const me = w?.bound ? w.players[w.bound] : undefined;
  if (r.joined.some((j) => j.owner === 'player' || (me && j.owner === me.ownerKey))) return 'You already joined this rally.';
  const lt = townOf(s, r.leaderId);
  if (!lt) return 'The rally leader is no longer available.';
  if (s.marches.some((m) => m.owner === 'player' && m.phase === 'outbound' && (m.allianceRole === 'alliedRallyJoin' || m.allianceRole === 'rallyJoin') && m.rallyId === r!.id)) return 'Your contingent is already marching to this rally.';
  if (troopCount(playerTown(s).troops) <= 0) return 'No troops at home.';
  const bad = validateExactTroops(troops, playerTown(s).troops);
  if (bad) return bad;
  const full = rallyJoinCapacityError(s, r, r.leaderId, troops);
  if (full) return full;
  const committed: Troops = {};
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) committed[u] = troops[u]!;
  if (heroId && heroBusy(s, 'player', heroId)) return 'That hero is already marching.';
  const previousMarches = new Set(s.marches.map((x) => x.id));
  const err = startMarch(s, 'player', { kind: 'reinforce', targetId: lt.id, troops: committed, heroId }, now);
  if (err) return err;
  const m = s.marches.find((x) => !previousMarches.has(x.id) && x.owner === 'player' && x.kind === 'reinforce');
  if (m) { m.allianceRole = 'alliedRallyJoin'; m.rallyId = r.id; m.label = 'Joining Allied Rally'; }
  report(s, 'Joining Allied Rally', ['Your contingent is marching to ' + lordName(s, r.leaderId) + "'s castle to join the rally."], now);
  return null;
}

function sendHome(s: GameState, owner: string, from: { x: number; y: number }, troops: Troops, now: number, label: string) {
  const home = townOf(s, owner);
  if (!home || troopCount(troops) === 0) return;
  s.marches.push({
    id: uid(s, 'x'), owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
    sx: from.x, sy: from.y, tx: home.x, ty: home.y, path: computeMarchPathForState(s, owner, from.x, from.y, home.x, home.y, undefined, true), departAt: now,
    arriveAt: now + travelMs(s, owner, pathLength(computeMarchPathForState(s, owner, from.x, from.y, home.x, home.y, undefined, true)), troops, undefined),
    troops: copyT(troops), heroId: null, cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null, label,
  });
}

function arriveJoin(s: GameState, m: March, now: number) {
  const w = scoutWorld(s);
  if (w && m.rallyId && m.allianceRole === 'alliedRallyJoin' && !(s.alliance?.alliedRallies ?? []).some((x) => x.id === m.rallyId)) {
    const holder = storedAlliedRallyHolder(s, m.rallyId);
    if (holder) {
      const previous = w.bound ?? null;
      const marchId = m.id;
      const joiner = humanByOwner(w, m.owner);
      const allowed = !joiner || holder === joiner.userId || sameMpAlliance(w, joiner, w.players[holder]);
      switchScoutPerspective(s, holder);
      try {
        const moved = s.marches.find((x) => x.id === marchId)!;
        if (!allowed) {
          s.marches = s.marches.filter((x) => x.id !== marchId);
          sendHome(s, moved.owner, { x: moved.tx, y: moved.ty }, moved.troops, now, 'Rally contingent returning');
        } else arriveJoin(s, moved, now);
      } finally {
        switchScoutPerspective(s, previous);
      }
      return;
    }
  }
  const a = ensureDiplomacy(s);
  s.marches = s.marches.filter((x) => x.id !== m.id);
  const list: (AlliedRally | CounterRally)[] = m.allianceRole === 'counterJoin' ? a.counterRallies! : a.alliedRallies!;
  const r = list.find((x) => x.id === m.rallyId);
  const lt = townOf(s, r?.leaderId ?? '');
  const at = lt ?? { x: m.tx, y: m.ty };
  const okAlly = m.allianceRole === 'counterJoin' ? true : (m.owner === 'player' || isAlly(s, m.owner));
  if (!r || r.phase !== 'prep' || !okAlly || (m.owner === 'player' && !isAlly(s, r.leaderId))) {
    sendHome(s, m.owner, at, m.troops, now, 'Rally contingent returning');
    if (m.owner === 'player') report(s, 'Allied Rally missed', ['The rally had already departed or ended. Your contingent is marching home.'], now);
    return;
  }
  const [accepted, overflow] = splitEmbassyTroops(m.troops, rallyRoom(s, r, r.leaderId, false));
  if (troopCount(overflow) > 0) {
    sendHome(s, m.owner, at, overflow, now, 'Rally contingent returning');
    if (m.owner === 'player') report(s, 'Rally capacity reached', ['The rally was full, so ' + troopCount(overflow) + ' of your troops are returning home.'], now);
    if (troopCount(accepted) === 0) {
      const back = s.marches[s.marches.length - 1];
      if (m.heroId && back && back.owner === m.owner && back.phase === 'returning') back.heroId = m.heroId;
      return;
    }
  }
  const ex = r.joined.find((j) => j.owner === m.owner);
  if (ex) { addT(ex.troops, accepted); if (m.heroId) ex.heroId = m.heroId; }
  else r.joined.push({ owner: m.owner, troops: copyT(accepted), heroId: m.heroId });
  if (m.allianceRole === 'alliedRallyJoin') {
    if (m.owner === 'player') {
      pushFeed(s, 'rally', 'You joined ' + lordName(s, r.leaderId) + "'s Allied Rally.", now);
      report(s, 'You joined the Allied Rally', ['Your contingent reached ' + lordName(s, r.leaderId) + "'s castle and joined the rally."], now);
    } else report(s, lordName(s, m.owner) + ' joined the Allied Rally', [lordName(s, m.owner) + ' reinforced ' + lordName(s, r.leaderId) + "'s rally."], now);
  }
}

function turnBackJoiners(s: GameState, role: March['allianceRole'], rallyId: string, now: number) {
  for (const m of s.marches) if (m.allianceRole === role && m.rallyId === rallyId && m.phase === 'outbound') {
    const f = clamp((now - m.departAt) / Math.max(1, m.arriveAt - m.departAt), 0, 1);
    allianceHooks.current?.beginReturn(s, m, m.sx + (m.tx - m.sx) * f, m.sy + (m.ty - m.sy) * f, now);
  }
}

interface FightOutcome { win: boolean; title: string; lines: string[]; captured: boolean; calledOff: boolean }

/** Resolve a bot-led combined rally against its target. Leader survivors garrison a captured holding. */
function fightCombined(s: GameState, leaderId: string, targetId: string, leader: Troops, joined: RallyJoin[], heroId: HeroId | null, now: number, label: string, marchId?: string): FightOutcome & { leaderBack: Troops; joinerBack: RallyJoin[] } {
  const combined = copyT(leader);
  for (const j of joined) addT(combined, j.troops);
  const lt = townOf(s, leaderId)!;
  const lines: string[] = [];
  let win = false, lossFrac = 0, captured = false, calledOff = false;
  let vsLord = false;
  let wallHit: WallHit | null = null;
  const defWounded: Troops = {};
  const hero = marchHero(s, leaderId, heroId);
  const atkBonus = 1 + heroBonus(hero, s).attack + landmarkBuffs(s, leaderId).armyAttack + royalBuffsFor(s, leaderId).armyAttack;
  const town = townById(s, targetId);
  const shf = strongholdById(s, targetId);
  const lm = landmarksOf(s).find((l) => l.id === targetId);
  let title = label;
  let reportedHolding: { ap: number; dp: number; defTroops: Troops; defLoss: Troops } | null = null;
  let holdingBefore: Troops = {};
  let rallyTownDefense: { ap: number; dp: number; defLoss: Troops; defTroops: Troops } | null = null;
  const owner = targetOwnerOf(s, targetId);
  if (owner && (allianceKeyOf(s, owner) === allianceKeyOf(s, leaderId) || napProtects(s, leaderId, owner))) {
    calledOff = true;
    lines.push('The target is no longer hostile. Everyone marched home.');
  } else if (town) {
    if (town.owner === leaderId) { calledOff = true; lines.push('The target is gone.'); }
    else {
      const def = { ...town.troops };
      const ap = armyAttackPower(combined, lt) * atkBonus * (0.92 + rand(s) * 0.16);
      wallHit = strikeWall(s, town.id, [{ owner: leaderId, troops: leader, heroSiege: heroBonus(hero, s).siege }, ...joined.map((j) => ({ owner: j.owner, troops: j.troops }))], now);
      const dp = Math.max(1, armyDefensePower(def, town)) * (0.92 + rand(s) * 0.16);
      win = ap > dp;
      const ratio = ap / dp;
      lossFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
      const defLoss = splitLosses(def, win ? clamp(0.5 * ratio, 0.3, 1) : clamp(0.3 * ratio, 0.05, 0.5));
      const beforeDef = { ...town.troops };
      addT(town.troops, defLoss, -1);
      vsLord = true;
      hospitalize(s, town.owner, troopsDiff(beforeDef, town.troops), 'defender', defWounded);
      rallyTownDefense = { ap, dp, defLoss, defTroops: def };
      lines.push(lordName(s, leaderId) + "'s rally struck " + town.name + '. Combined power ' + Math.round(ap) + ' vs defense ' + Math.round(dp) + '.');
      lines.push(win ? 'The rally broke the defenders.' : 'The defenders held.');
      lines.push(...wallHitLines(wallHit));
      title = label + (win ? ' Victory: ' : ' Defeat: ') + town.name;
      if (s.multiplayer) recordPushEvent(s, () => ({ type: 'result', owner: town.owner, marchId: marchId ?? ('rally:' + now + ':' + town.id), attacker: leaderId, attackerWon: win, troops: Object.values(combined).reduce<number>((a, b) => a + (b ?? 0), 0), at: now }));
    }
  } else if (shf) {
    const { sh, kind } = shf;
    const d = strongholdDefenders(s, sh, kind);
    holdingBefore = copyT(d.troops);
    const ap = armyAttackPower(combined, lt) * atkBonus * (0.92 + rand(s) * 0.16);
    wallHit = strikeWall(s, sh.id, [{ owner: leaderId, troops: leader, heroSiege: heroBonus(hero, s).siege }, ...joined.map((j) => ({ owner: j.owner, troops: j.troops }))], now);
    const dp = strongholdDefensePower(s, sh, kind) * (sh.owner === null && wallHit ? (1 + 0.05 * wallHit.integrity) / 1.05 : 1) * (0.92 + rand(s) * 0.16);
    win = ap > dp;
    const ratio = ap / dp;
    lossFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
    lines.push(lordName(s, leaderId) + "'s rally attacked " + sh.name + '. Combined power ' + Math.round(ap) + ' vs garrison ' + Math.round(dp) + '.');
    lines.push(...wallHitLines(wallHit));
    if (win) {
      if (sh.owner !== null && !d.watch) {
        vsLord = true;
        hospitalizePooled(s, sh, sh.owner, { ...sh.garrison }, defWounded);
      }
      sh.owner = leaderId; attachHoldingToAlliance(s, sh, leaderId);
      delete sh.pooledContributors; sh.capturedAt = now; sh.regenAt = null; sh.scouted = false; if (s.multiplayer) invalidateHoldingIntel(s, sh.id);
      sh.garrison = {};
      captured = true;
      lines.push('Victory! ' + lordName(s, leaderId) + "'s rally captured " + sh.name + '.');
    } else {
      const beforeDef = { ...sh.garrison };
      addT(sh.garrison, splitLosses(d.troops, clamp(0.3 * ratio, 0.05, 0.5)), -1);
      if (sh.owner !== null && !d.watch) {
        vsLord = true;
        hospitalizePooled(s, sh, sh.owner, troopsDiff(beforeDef, sh.garrison), defWounded);
      }
      lines.push(sh.name + ' held.');
    }
    reportedHolding = { ap, dp, defTroops: copyT(holdingBefore), defLoss: troopsDiff(holdingBefore, sh.garrison) };
    if (win) reportedHolding.defLoss = splitLosses(d.troops, clamp(0.5 * ratio, 0.3, 1));
    title = label + (win ? ' Captured: ' : ' Repelled: ') + sh.name;
  } else if (lm) {
    const lock = palaceLockReason(s, lm.id, now);
    if (lock) { calledOff = true; lines.push(lock); }
    else {
      const d = landmarkDefenders(lm);
      holdingBefore = copyT(d.troops);
      const ap = armyAttackPower(combined, lt) * atkBonus * (0.92 + rand(s) * 0.16);
      wallHit = strikeWall(s, lm.id, [{ owner: leaderId, troops: leader, heroSiege: heroBonus(hero, s).siege }, ...joined.map((j) => ({ owner: j.owner, troops: j.troops }))], now);
      const dp = Math.max(1, armyDefensePower(d.troops, lt) * (1 + 0.05 * (wallHit ? wallHit.integrity : 1))) * (0.92 + rand(s) * 0.16);
      win = ap > dp;
      const ratio = ap / dp;
      lossFrac = win ? clamp(0.35 / Math.max(0.2, ratio), 0.03, 0.6) : clamp(0.45 + 0.2 / Math.max(0.2, ratio), 0.45, 0.9);
      const name = landmarkDef(lm).name;
      lines.push(lordName(s, leaderId) + "'s rally attacked " + name + '. Combined power ' + Math.round(ap) + ' vs garrison ' + Math.round(dp) + '.');
      lines.push(...wallHitLines(wallHit));
      if (win) {
        if (lm.owner !== null && !d.watch) {
          vsLord = true;
          hospitalize(s, lm.owner, { ...lm.garrison }, 'defender', defWounded);
        }
        lm.owner = leaderId; attachHoldingToAlliance(s, lm, leaderId); lm.capturedAt = now; lm.regenAt = null; lm.scouted = false; if (s.multiplayer) invalidateHoldingIntel(s, lm.id);
        lm.garrison = {};
        captured = true;
        lines.push('Victory! ' + lordName(s, leaderId) + "'s rally captured " + name + '.');
      } else {
        const beforeDef = { ...lm.garrison };
        addT(lm.garrison, splitLosses(d.troops, clamp(0.3 * ratio, 0.05, 0.5)), -1);
        if (lm.owner !== null && !d.watch) {
          vsLord = true;
          hospitalize(s, lm.owner, troopsDiff(beforeDef, lm.garrison), 'defender', defWounded);
        }
        lines.push(name + ' held.');
      }
      reportedHolding = { ap, dp, defTroops: copyT(holdingBefore), defLoss: troopsDiff(holdingBefore, lm.garrison) };
      if (win) reportedHolding.defLoss = splitLosses(d.troops, clamp(0.5 * ratio, 0.3, 1));
      title = label + (win ? ' Captured: ' : ' Repelled: ') + name;
    }
  } else { calledOff = true; lines.push('The target was gone.'); }

  const losses = calledOff ? {} : splitLosses(combined, lossFrac);
  const share = (g: Troops): Troops => {
    const o: Troops = {};
    for (const u of UNIT_IDS) { const n = combined[u] ?? 0; if (n) { const l = Math.min(g[u] ?? 0, Math.round((losses[u] ?? 0) * (g[u] ?? 0) / n)); if (l > 0) o[u] = l; } }
    return o;
  };
  const leaderBack = copyT(leader);
  addT(leaderBack, share(leader), -1);
  const joinerBack = joined.map((j) => { const b = copyT(j.troops); addT(b, share(j.troops), -1); return { owner: j.owner, troops: b, heroId: j.heroId }; });
  if (captured) {
    const sh = strongholdById(s, targetId);
    const lmk = landmarksOf(s).find((l) => l.id === targetId);
    if (sh) sh.sh.garrison = copyT(leaderBack);
    if (lmk) lmk.garrison = copyT(leaderBack);
  }
  const pj = joined.find((j) => j.owner === 'player');
  if (vsLord) {
    const lw = hospitalize(s, leaderId, share(leader), 'attacker').wounded;
    lines.push(lordName(s, leaderId) + ' sent ' + lw + ' wounded to the Hospital.');
    for (const j of joined) {
      const w = hospitalize(s, j.owner, share(j.troops), 'attacker').wounded;
      lines.push((j.owner === 'player' ? 'You' : lordName(s, j.owner)) + ' sent ' + w + ' wounded to the Hospital.');
    }
    lines.push('Defending wounded sent to the Hospital: ' + sumTroops(defWounded) + '.');
  }
  if (pj) lines.push('Your losses: ' + (troopCount(share(pj.troops)) ? UNIT_IDS.filter((u) => share(pj.troops)[u]).map((u) => share(pj.troops)[u] + ' ' + UNITS[u].name).join(', ') : 'none') + '.');
  if (joined.length) lines.push('Rally members: ' + lordName(s, leaderId) + ' (leader), ' + joined.map((j) => lordName(s, j.owner)).join(', ') + '.');
  const facts = rallyTownDefense ?? reportedHolding;
  if (!calledOff && facts) {
    defenseResult(s, { win, ap: facts.ap, dp: facts.dp, atkLoss: losses, defLoss: facts.defLoss, defTroops: facts.defTroops, wall: wallHit ?? undefined });
    defenseLegacyTitle(s, title);
  }
  if (!calledOff) lines.push(CASUALTY_ORDER_TEXT);
  return { win, title, lines, captured, calledOff, leaderBack: captured ? {} : leaderBack, joinerBack };
}

function departBotRally(s: GameState, r: AlliedRally | CounterRally, now: number, role: 'alliedRally' | 'counterRally', joinRole: 'alliedRallyJoin' | 'counterJoin') {
  if (holdForJoiners(s, r, joinRole, now)) return;
  const lt = townOf(s, r.leaderId);
  const leader = mindOf(s, r.leaderId);
  const surprise = isSurpriseRally(s, r.id) && !!leader?.routine?.tactician;
  if (leader?.routine && ((!surprise && botRoutineStatus(leader, now) !== 'free') || !targetPresenceAllowed(s, leader, r.targetId, now))) {
    turnBackJoiners(s, joinRole, r.id, now);
    if (lt) {
      addT(lt.troops, r.troops, 1);
      for (const j of r.joined) sendHome(s, j.owner, lt, j.troops, now, 'Rally contingent returning');
    }
    r.phase = 'marching'; r.marchId = null; r.troops = {}; r.joined = [];
    return;
  }
  if (lt && townById(s, r.targetId) && mindOf(s, r.leaderId)) {
    const joinedTroops = mergeBotTroops({}, ...r.joined.map((j) => j.troops));
      const decide = () => botRallyDeparture(s, r.leaderId, r.id, r.targetId, mergeBotTroops(r.troops, joinedTroops), r.heroId, now);
      const decision = surprise && leader ? withRoutineRally(leader, 'surprise', decide) : decide();
    if (decision.waitUntil !== undefined) { r.departsAt = Math.max(now + 1000, decision.waitUntil); return; }
    if (decision.cancel) {
      turnBackJoiners(s, joinRole, r.id, now);
      addT(lt.troops, r.troops);
      for (const j of r.joined) sendHome(s, j.owner, lt, j.troops, now, 'Rally contingent returning');
      r.phase = 'marching'; r.marchId = null; r.troops = {}; r.joined = [];
      if (role === 'alliedRally') pushFeed(s, 'rally', lordName(s, r.leaderId) + ' called off an Allied Rally. Everyone returned home.', now);
      return;
    }
    const back = trimBotRally(s, r.leaderId, r.targetId, r.troops, joinedTroops, r.heroId, now);
    addT(r.troops, back, -1);
    addT(lt.troops, back);
  }
  turnBackJoiners(s, joinRole, r.id, now);
  if (!lt) { r.phase = 'marching'; return; }
  const info = rallyTargetInfo(s, r.targetId);
  const destination = info ?? null;
  const blocked = destination ? (crossZoneBlock(s, r.leaderId, destination.x, destination.y, r.targetId)?.message ?? territoryAssaultBlock(s, r.leaderId, r.targetId)) : null;
  if (blocked) {
    addT(lt.troops, r.troops);
    for (const j of r.joined) sendHome(s, j.owner, lt, j.troops, now, 'Rally contingent returning');
    r.phase = 'marching'; r.marchId = null; r.troops = {}; r.joined = [];
    return;
  }
  const combined = copyT(r.troops);
  for (const j of r.joined) addT(combined, j.troops);
  const isTown = !!townById(s, r.targetId);
  const m: March = {
    id: uid(s, 'x'), owner: r.leaderId, kind: isTown ? 'attack' : 'capture', phase: 'outbound', fromTownId: lt.id, targetId: r.targetId,
    targetType: info?.type === 'landmark' ? 'landmark' : info?.type === 'gate' || info?.type === 'tower' || info?.type === 'dock' ? info.type : 'town',
    sx: lt.x, sy: lt.y, tx: info?.x ?? lt.x, ty: info?.y ?? lt.y, path: computeMarchPathForState(s, r.leaderId, lt.x, lt.y, info?.x ?? lt.x, info?.y ?? lt.y, r.targetId, false), departAt: now,
    arriveAt: now + travelMs(s, r.leaderId, pathLength(computeMarchPathForState(s, r.leaderId, lt.x, lt.y, info?.x ?? lt.x, info?.y ?? lt.y, r.targetId, false)), combined, marchHero(s, r.leaderId, r.heroId), 'capture') / embassyRallyMarchMult(s, r.leaderId, lt.x, lt.y, info?.x ?? lt.x, info?.y ?? lt.y),
    troops: copyT(r.troops), heroId: r.heroId, cargo: zeroRes(), gatherStartAt: null, gatherDoneAt: null,
    label: role === 'alliedRally' ? 'Allied Rally' : 'Counter-Rally', allianceRole: role, rallyId: r.id,
    rallyAllies: r.joined.map((j) => ({ owner: j.owner, troops: copyT(j.troops) })),
  };
  if (!info) {
    addT(lt.troops, r.troops);
    for (const j of r.joined) sendHome(s, j.owner, lt, j.troops, now, 'Rally contingent returning');
    r.phase = 'marching'; r.marchId = null;
    return;
  }
  s.marches.push(m);
  r.phase = 'marching';
  r.marchId = m.id;
  if (role === 'alliedRally') pushFeed(s, 'rally', lordName(s, r.leaderId) + "'s Allied Rally departed for " + info.name + ' with ' + troopCount(combined) + ' troops.', now);
  else pushFeed(s, 'counter', 'Counter-rally by ' + allianceNameOf(s, allianceKeyOf(s, r.leaderId)) + ' departed for ' + info.name + '.', now);
}

function resolveBotRallyInner(s: GameState, m: March, now: number) {
  const a = ensureDiplomacy(s);
  const counter = m.allianceRole === 'counterRally';
  const joined: RallyJoin[] = (m.rallyAllies ?? []).map((j) => ({ owner: j.owner, troops: copyT(j.troops), heroId: null }));
  const res = fightCombined(s, m.owner, m.targetId, copyT(m.troops), joined, m.heroId, now, counter ? 'Counter-Rally' : 'Allied Rally', m.id);
  const castle = townById(s, m.targetId);
  if (castle && !res.calledOff) {
    const sent = troopCount(m.troops);
    recordBotCastleBattle(s, m.owner, castle, res.win, (sent - troopCount(res.leaderBack)) / Math.max(1, sent), now);
    for (const j of joined) {
      const back = res.joinerBack.find((x) => x.owner === j.owner);
      if (mindOf(s, j.owner)) recordBotCastleBattle(s, j.owner, castle, res.win, 1 - troopCount(back?.troops ?? {}) / Math.max(1, troopCount(j.troops)), now);
    }
  }
  const playerInvolved = joined.some((j) => j.owner === 'player') || allianceKeyOf(s, targetOwnerOf(s, m.targetId)) === 'player' || !counter;
  if (playerInvolved) report(s, res.title, res.lines, now, counter ? !res.win : res.win);
  if (counter) pushFeed(s, 'counter', res.title + '.', now);
  else pushFeed(s, 'rally', res.title + '.', now);
  const end = m.targetType === 'gate' && m.path?.length ? m.path[m.path.length - 1] : { x: m.tx, y: m.ty };
  const pos = { x: end.x, y: end.y };
  m.troops = res.leaderBack;
  m.allianceRole = undefined;
  allianceHooks.current?.beginReturn(s, m, m.tx, m.ty, now);
  for (const j of res.joinerBack) sendHome(s, j.owner, pos, j.troops, now, 'Rally contingent returning');
  if (counter) a.counterRallies = a.counterRallies!.filter((x) => x.id !== m.rallyId);
  else a.alliedRallies = a.alliedRallies!.filter((x) => x.id !== m.rallyId);
  if (res.captured) noteHoldingCaptured(s, m.owner, m.targetId, now);
}

// ---------- rival coalitions & counter-rallies ----------
function coalitionMembersAgainst(s: GameState, againstKey: string): string[] {
  const keys = new Set<string>();
  for (const ai of s.kingdom?.aiAlliances ?? []) if (ai.id !== againstKey && ai.members.some((m) => !isAlly(s, m))) keys.add(ai.id);
  if (againstKey !== 'player') {
    // Lone rival lords not in the surging alliance may join too.
    for (const k of rivalAllianceKeys(s)) if (k !== againstKey) keys.add(k);
  }
  // Alliances bound by a NAP with the surging side stay out.
  return [...keys].filter((k) => !(againstKey === 'player' && activePactWith(s, k)));
}

export function activeCoalitionAgainst(s: GameState, key: string, now = s.lastTick): DefenseCoalition | undefined {
  return s.alliance?.coalitions?.find((c) => c.againstKey === key && c.expiresAt > now);
}

/** Unrelated bot-to-bot coalition news is limited so it does not crowd out the human's own diplomacy. */
const COALITION_FEED_GAP_MS = 2 * 60 * MIN;
function coalitionFeedRecent(s: GameState, kind: 'formed' | 'dissolved', now: number): boolean {
  return (s.alliance?.diplomacyFeed ?? []).some((f) => f.kind === 'coalition' && now - f.at < COALITION_FEED_GAP_MS &&
    (kind === 'formed' ? f.text.includes('formed a Defense Coalition') : f.text.endsWith('dissolved.')));
}
function coalitionConcernsHuman(s: GameState, key: string): boolean {
  if (key === 'player') return true;
  const w = scoutWorld(s);
  if (w) {
    const me = w.bound ? w.players[w.bound] : undefined;
    const other = humanByOwner(w, key);
    if (other && (other === me || sameMpAlliance(w, me, other))) return true;
  }
  return false;
}

/** Called whenever a gate, watch-tower or landmark changes hands. */
export function noteHoldingCaptured(s: GameState, attacker: string, targetId: string, now: number) {
  if (!s.kingdom) return;
  const a = ensureDiplomacy(s);
  const key = allianceKeyOf(s, attacker);
  if (!key) return;
  const gate = gatesOf(s).find((g) => g.id === targetId);
  const lm = landmarksOf(s).find((l) => l.id === targetId);
  let reason = '';
  let name = '';
  if (gate) {
    name = gate.name;
    reason = gate.kind === 'promised' ? 'seized a Promised Land gate' : 'opened a Middle Zone gate';
  } else if (lm && (lm.id === GRAND_PALACE_ID || zoneAt(lm.x, lm.y) === 8)) {
    name = landmarkDef(lm).name;
    reason = 'pushed toward the Grand Palace';
  } else return;
  const members = coalitionMembersAgainst(s, key);
  if (members.length < 1) return;
  const existing = a.coalitions!.find((c) => c.againstKey === key && c.expiresAt > now);
  const who = key === 'player' ? 'Your alliance' : allianceNameOf(s, key);
  if (existing) {
    existing.expiresAt = now + gameHoursMs(s, COALITION_GAME_HOURS);
    existing.targetId = targetId; existing.targetName = name;
    for (const m of members) if (!existing.members.includes(m)) existing.members.push(m);
    return;
  }
  a.coalitions!.push({ id: uid(s, 'c'), againstKey: key, members, formedAt: now, expiresAt: now + gameHoursMs(s, COALITION_GAME_HOURS), targetId, targetName: name, reason });
  const shown = members.slice(0, 4).map((k) => rivalAllianceName(s, k)).join(', ');
  const names = members.length > 4 ? shown + ' and ' + (members.length - 4) + ' others' : shown;
  const relevant = coalitionConcernsHuman(s, key);
  if (relevant || !coalitionFeedRecent(s, 'formed', now)) {
    pushFeed(s, 'coalition', who + ' ' + reason + ' (' + name + '). Rival alliances formed a Defense Coalition: ' + names + '.', now);
    const target = townById(s, targetId) ?? landmarksOf(s).find((l) => l.id === targetId) ?? strongholdById(s, targetId)?.sh;
    const me = townOf(s, 'player');
    const nearby = !!target && !!me && dist(target.x, target.y, me.x, me.y) <= BOT_OFFER_RANGE;
    if (relevant || nearby) report(s, 'Defense Coalition formed', [who + ' ' + reason + ' (' + name + ').', 'Rival alliances (' + names + ') are banding together and may launch counter-rallies.'], now);
  }
}

function coalitionSideKey(s: GameState, owner: string | null | undefined): string | null {
  return owner ? allianceKeyOf(s, owner) : null;
}

/** Coalition partners cooperate: they do not attack each other while the coalition stands. */
export function coalitionPartners(s: GameState, a: string | null | undefined, b: string | null | undefined, now = s.lastTick): boolean {
  if (!a || !b || !s.alliance?.coalitions?.length) return false;
  const ka = allianceKeyOf(s, a), kb = allianceKeyOf(s, b);
  if (!ka || !kb || ka === kb) return false;
  return s.alliance.coalitions.some((c) => c.expiresAt > now && c.members.includes(ka) && c.members.includes(kb));
}

function counterTargetFor(s: GameState, c: DefenseCoalition, leaderId: string): string | null {
  const held = (owner: string | null) => owner !== null && allianceKeyOf(s, owner) === c.againstKey;
  const opts: { id: string; x: number; y: number }[] = [];
  const t0 = strongholdById(s, c.targetId);
  if (t0 && held(t0.sh.owner)) opts.push({ id: t0.sh.id, x: t0.sh.x, y: t0.sh.y });
  const l0 = landmarksOf(s).find((l) => l.id === c.targetId);
  if (l0 && held(l0.owner)) opts.push({ id: l0.id, x: l0.x, y: l0.y });
  for (const g of gatesOf(s)) if (held(g.owner)) opts.push({ id: g.id, x: g.x, y: g.y });
  for (const lm of landmarksOf(s)) if (held(lm.owner) && !palaceLockReason(s, lm.id, s.lastTick)) opts.push({ id: lm.id, x: lm.x, y: lm.y });
  const lt = townOf(s, leaderId)!;
  const ok = opts.filter((o) => !crossZoneBlock(s, leaderId, o.x, o.y, o.id) && !s.alliance?.counterRallies?.some((r) => r.targetId === o.id && r.phase === 'prep'));
  ok.sort((a, b) => dist(lt.x, lt.y, a.x, a.y) - dist(lt.x, lt.y, b.x, b.y));
  return ok[0]?.id ?? null;
}

export function startCounterRally(s: GameState, c: DefenseCoalition, leaderId: string, now: number, chosenTarget?: string): string | null {
  const limit = rallyLimitReason(s, leaderId);
  if (limit) return limit;
  const a = ensureDiplomacy(s);
  const lt = townOf(s, leaderId);
  if (!lt) return 'Leader not found.';
  const mind = mindOf(s, leaderId);
  let tid: string | null = chosenTarget ?? null;
  if (!tid && mind?.routine) {
    const revenge = revengeTargets(s, mind, now).find((t) => {
      const target = townById(s, t.id);
      if (target) {
        const i = botIntel(s, mind, target, now);
        return !!i && now - i.at <= BOT_INTEL_FRESH_MS && botCastleRallyFree(s, leaderId, target, now);
      }
      if (t.kind === 'territory') return false;
      return allianceKeyOf(s, t.owner) === c.againstKey && routineAllowsAttack(s, leaderId, t.id, now);
    });
    if (revenge && (mind.routine.grudge?.response === 'rally')) tid = revenge.id;
    if (!tid) tid = siegeRallyTarget(s, mind, now).find((id) => {
      const o = targetOwnerOf(s, id);
      return !!o && allianceKeyOf(s, o) === c.againstKey;
    }) ?? null;
  }
  if (!tid && mind?.routine) tid = warRallyTargets(s, mind, now, c.againstKey)[0] ?? null;
  tid ??= counterTargetFor(s, c, leaderId);
  if (!tid) return 'No target.';
  if (!routineAllowsAttack(s, leaderId, tid, now)) return 'The rally leader is unavailable.';
  const counterMembers = c.members.flatMap((k) => membersOfAllianceKey(s, k));
  if (!routineRallyTimeAllowed(s, leaderId, now, counterMembers)) return 'Waiting for the alliance evening.';
  const send = spare(lt, 0.55);
  if (troopCount(send) < 10) return 'Not enough troops.';
  const castle = townById(s, tid);
  if (castle && mindOf(s, leaderId)) {
    const leader = mindOf(s, leaderId)!;
    if (!botIntel(s, leader, castle, now)) {
      if (!botCastleRallyFree(s, leaderId, castle, now)) return 'Target is unavailable.';
      if (!sendBotScout(s, leader, castle, now, 'rally')) return 'No scouting information.';
    }
  }
  if (castle && mindOf(s, leaderId) && botIntel(s, mindOf(s, leaderId)!, castle, now)) {
    const partners = c.members.flatMap((k) => membersOfAllianceKey(s, k));
    const why = prepareBotCastleRally(s, leaderId, castle, send, partners, now, null);
    if (why) return why;
  }
  const info = rallyTargetInfo(s, tid);
  addT(lt.troops, send, -1);
  const r: CounterRally = {
    id: uid(s, 'k'), coalitionId: c.id, leaderId, targetId: tid, targetType: info?.type ?? 'gate', startedAt: now,
    departsAt: now + COUNTER_RALLY_PREP_MIN * MIN, troops: send, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null,
  };
  a.counterRallies!.push(r);
  markSurpriseRally(s, leaderId, r.id);
  if (mind?.routine && mind.routine.grudge && belongsToRevenge(s, mind, tid, now)) finishRevenge(s, mind, now, 'started-rally', tid);
  recordRoutineRallyTime(s, leaderId, now, counterMembers);
  const surprise = isSurpriseRally(s, r.id);
  let called = 0;
  const members = [...new Set(counterMembers)];
  // Call a limited group of awake or working allies, varying which members hear first.
  const first = members.length ? Math.floor(unitForRally(r.id + ':' + now) * members.length) : 0;
  for (let i = 0; i < members.length && called < (surprise ? 10 : 6); i++) {
    const id = members[(first + i) % members.length];
    if (id === leaderId) continue;
    const member = mindOf(s, id);
    if (!member?.routine || !targetPresenceAllowed(s, member, tid, now)) continue;
    if (requestRoutineQuickLogin(member, now, surprise)) called++;
  }
  recordRoutineAttack(s, leaderId, now);
  const text = 'Counter-rally spotted: ' + allianceNameOf(s, allianceKeyOf(s, leaderId)) + ' is gathering against ' + (info?.name ?? 'a holding') + ' held by ' + (c.againstKey === 'player' ? 'your alliance' : allianceNameOf(s, c.againstKey)) + '.';
  pushFeed(s, 'counter', text, now);
  if (c.againstKey === 'player' && info) {
    a.alerts.unshift({ id: uid(s, 'a'), at: now, targetId: tid, targetType: info.type === 'landmark' ? 'landmark' : 'town', x: info.x, y: info.y, title: 'Counter-rally spotted', text });
    if (a.alerts.length > 12) a.alerts.length = 12;
  }
  return null;
}

function coalitionBotTurn(s: GameState, botId: string, now: number) {
  diplomacyTeamHelp(s, botId, now);
  const a = ensureDiplomacy(s);
  const key = allianceKeyOf(s, botId);
  if (!key || key === 'player') return;
  for (const c of a.coalitions!) {
    if (c.expiresAt <= now || !c.members.includes(key)) continue;
    // Join an existing counter-rally of the coalition.
    const open = a.counterRallies!.find((r) => r.phase === 'prep' && r.coalitionId === c.id && r.leaderId !== botId && !r.handled.includes(botId) && now < r.departsAt);
    if (open) {
      open.handled.push(botId);
      const bt = townOf(s, botId), lt = townOf(s, open.leaderId);
      const [send] = splitEmbassyTroops(bt ? spare(bt, 0.4) : {}, rallyRoom(s, open, open.leaderId));
      if (bt && lt && troopCount(send) >= 3 && !botJoinCastleRally(s, botId, open.id, open.targetId, open.leaderId, mergeBotTroops(open.troops, ...open.joined.map((j) => j.troops)), send, now)) continue;
      if (bt && lt && troopCount(send) >= 3 && validateMarch(s, botId, { kind: 'attack', targetId: lt.id, troops: send, heroId: null }) === null
        && startMarch(s, botId, { kind: 'attack', targetId: lt.id, troops: send, heroId: null }, now) === null) {
        const m = [...s.marches].reverse().find((x) => x.owner === botId && x.targetId === lt.id && x.phase === 'outbound' && !x.allianceRole);
        if (m) { m.allianceRole = 'counterJoin'; m.rallyId = open.id; m.kind = 'reinforce'; }
      }
      continue;
    }
    if ((a.counterNextAt ?? 0) > now) continue;
    if (a.counterRallies!.some((r) => r.coalitionId === c.id && r.phase === 'prep')) continue;
    if (leadsActiveRally(s, botId)) continue;
    const members = c.members.flatMap((k) => membersOfAllianceKey(s, k));
    if (!routineRallyTimeAllowed(s, botId, now, members)) continue;
    // A bot with no reachable target must not put the whole coalition on cooldown.
    if (!counterTargetFor(s, c, botId)) continue;
    const leader = mindOf(s, botId);
    const evening = !!leader?.routine && allianceRallyEvening(s, botId, now, allianceRoutineOffset(s, botId, members));
    if (rand(s) > (evening ? 0.9 : 0.25)) continue;
    const err = evening && leader && routineRallyMode(leader) !== 'surprise'
      ? withRoutineRally(leader, 'rally', () => startCounterRally(s, c, botId, now))
      : startCounterRally(s, c, botId, now);
    a.counterNextAt = now + (err ? (evening ? 3 : 8) : (evening ? 12 : 30)) * MIN;
  }
}

// ---------- hooks used by alliances.ts ----------
export function diplomacyValidatePlayer(s: GameState, kind: string, targetId: string): string | null {
  if (kind !== 'attack' && kind !== 'siege' && kind !== 'capture') return null;
  return playerNapBlock(s, targetId);
}

export function diplomacyAllowsBotTarget(s: GameState, botId: string, targetOwner: string | null): boolean {
  if (!targetOwner) return true;
  if (napProtects(s, botId, targetOwner)) return false;
  if (coalitionPartners(s, botId, targetOwner)) return false;
  return true;
}

/** Arrival guard: a hostile march that would break a pact turns back. */
export function diplomacyBlocksArrival(s: GameState, m: March, now: number): boolean {
  if (m.phase !== 'outbound') return false;
  if (!['attack', 'siege', 'capture'].includes(m.kind)) return false;
  if (m.allianceRole === 'alliedRally' || m.allianceRole === 'counterRally') return false;
  const owner = targetOwnerOf(s, m.targetId);
  if (!owner || allianceKeyOf(s, owner) === allianceKeyOf(s, m.owner)) return false;
  if (!napProtects(s, m.owner, owner, now) && !(m.owner !== 'player' && coalitionPartners(s, m.owner, owner, now))) return false;
  allianceHooks.current?.beginReturn(s, m, m.tx, m.ty, now);
  return true;
}

export function diplomacyOnArrive(s: GameState, m: March, now: number): boolean {
  if (m.phase !== 'outbound') return false;
  if (m.allianceRole === 'alliedRallyJoin' || m.allianceRole === 'counterJoin') { arriveJoin(s, m, now); return true; }
  if (m.allianceRole === 'alliedRally' || m.allianceRole === 'counterRally') { resolveBotRally(s, m, now); return true; }
  return false;
}

/** Join existing alliance rallies without starting a new rally or diplomatic action. */
export function diplomacyQuickTurn(s: GameState, botId: string, now: number): void {
  const b = s.bots.find((x) => x.id === botId);
  if (!b || !routineCanHelpAlliance(b, now)) return;
  joinTeamCounterRallies(s, botId, now);
  const a = ensureDiplomacy(s);
  if (isAlly(s, botId)) {
    for (const r of a.alliedRallies ?? []) if (r.phase === 'prep' && now < r.departsAt) allyJoinAlliedRally(s, r, botId, now);
    return;
  }
  const key = allianceKeyOf(s, botId);
  if (!key || key === 'player') return;
  for (const c of a.coalitions ?? []) {
    if (c.expiresAt <= now || !c.members.includes(key)) continue;
    const open = (a.counterRallies ?? []).find((r) => r.phase === 'prep' && r.coalitionId === c.id
      && r.leaderId !== botId && !r.handled.includes(botId) && now < r.departsAt);
    if (open && targetPresenceAllowed(s, b, open.targetId, now)) joinBotAfterScout(s, botId, open.id, now);
  }
}

function unitForRally(text: string): number {
  return routineHash(text) / 4294967296;
}

/** Consider starting a rally during a shorter visit, or lead a planned surprise rally. */
export function diplomacyStartRallyTurn(s: GameState, botId: string, now: number, surprise = false): boolean {
  const b = mindOf(s, botId);
  if (!b?.routine || botInactive(b, now)) return false;
  if (surprise ? !b.routine.tactician : botRoutineStatus(b, now) !== 'free') return false;
  const started = () => [...(s.alliance?.alliedRallies ?? []), ...(s.alliance?.counterRallies ?? [])];
  const once = (): boolean => {
    const a = s.alliance;
    if (!a || leadsActiveRally(s, botId)) return false;
    if (surprise) {
      return withRoutineRally(b, 'surprise', () => {
        if (isAlly(s, botId)) {
          if (!a.founded || (a.alliedRallies ?? []).some((r) => r.phase === 'prep') || a.rallies.some((r) => r.phase === 'prep')) return false;
          if (startAlliedRally(s, botId, null, now) !== null) return false;
          a.alliedRallyNextAt = now + 45 * MIN;
          return true;
        }
        const key = allianceKeyOf(s, botId);
        if (!key || key === 'player') return false;
        for (const c of a.coalitions ?? []) {
          if (c.expiresAt <= now || !c.members.includes(key)) continue;
          if ((a.counterRallies ?? []).some((r) => r.coalitionId === c.id && r.phase === 'prep')) continue;
          if (startCounterRally(s, c, botId, now) === null) {
            a.counterNextAt = now + 12 * MIN;
            return true;
          }
        }
        return false;
      });
    }
    const before = new Set(started().map((r) => r.id));
    if (isAlly(s, botId)) allyMaybeStartRally(s, botId, now);
    else {
      const key = allianceKeyOf(s, botId);
      if (!key || key === 'player' || (a.counterNextAt ?? 0) > now) return false;
      for (const c of a.coalitions ?? []) {
        if (c.expiresAt <= now || !c.members.includes(key)) continue;
        if ((a.counterRallies ?? []).some((r) => r.coalitionId === c.id && r.phase === 'prep')) continue;
        const members = c.members.flatMap((k) => membersOfAllianceKey(s, k));
        if (!routineRallyTimeAllowed(s, botId, now, members)) continue;
        const evening = allianceRallyEvening(s, botId, now, allianceRoutineOffset(s, botId, members));
        if (unitForRally(b.routine!.key + ':' + now + ':short-rally') > (evening ? 0.85 : 0.2)) continue;
        if (!counterTargetFor(s, c, botId)) continue;
        const err = evening
          ? withRoutineRally(b, 'rally', () => startCounterRally(s, c, botId, now))
          : startCounterRally(s, c, botId, now);
        a.counterNextAt = now + (err ? (evening ? 3 : 8) : (evening ? 12 : 30)) * MIN;
        if (!err) return true;
      }
    }
    return started().some((r) => !before.has(r.id) && r.leaderId === botId);
  };
  if (once()) return true;
  const w = scoutWorld(s);
  if (!w) return false;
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
    try { if (once()) return true; }
    finally { switchScoutPerspective(s, previous); }
  }
  return false;
}

export function diplomacyBotTurn(s: GameState, botId: string, now: number) {
  const b = s.bots.find((x) => x.id === botId);
  if (!b || botIsAsleep(b, now)) return;
  ensureDiplomacy(s);
  ensureBotOffers(s, now);
  diplomacyForAllHumans(s, botId, now);
  if (isAlly(s, botId)) {
    const a = s.alliance!;
    for (const r of a.alliedRallies ?? []) if (r.phase === 'prep' && now < r.departsAt) allyJoinAlliedRally(s, r, botId, now);
    allyMaybeStartRally(s, botId, now);
    return;
  }
  coalitionBotTurn(s, botId, now);
}

export function diplomacyProcess(s: GameState, now: number) {
  if (!s.alliance) return;
  const a = ensureDiplomacy(s);
  ensureBotOffers(s, now);
  for (const p of [...a.pacts!]) if (p.expiresAt <= now) {
    a.pacts = a.pacts!.filter((x) => x.id !== p.id);
    pushFeed(s, 'pact', 'The Non-Aggression Pact with ' + rivalAllianceName(s, p.otherKey) + ' expired.', now);
  }
  for (const p of [...a.pactProposals!]) if (p.expiresAt <= now) {
    a.pactProposals = a.pactProposals!.filter((x) => x.id !== p.id);
    if (p.direction === 'incoming') setOfferCooldown(s, p.otherKey, now + BOT_OFFER_REPEAT_MS);
    pushFeed(s, 'proposal', (p.direction === 'incoming' ? 'The pact offer from ' : 'Your pact proposal to ') + rivalAllianceName(s, p.otherKey) + ' lapsed without an answer.', now);
  }
  // Incoming offers become obsolete when the sender joins the human's alliance or changes sides.
  if (a.pactProposals!.some((p) => p.direction === 'incoming')) {
    a.pactProposals = a.pactProposals!.filter((p) => p.direction !== 'incoming' ||
      (membersOfAllianceKey(s, p.otherKey).length > 0 && !activePactWith(s, p.otherKey, now)));
  }
  for (const c of [...a.coalitions!]) if (c.expiresAt <= now) {
    a.coalitions = a.coalitions!.filter((x) => x.id !== c.id);
    if (coalitionConcernsHuman(s, c.againstKey) || !coalitionFeedRecent(s, 'dissolved', now)) {
      pushFeed(s, 'coalition', 'The Defense Coalition against ' + (c.againstKey === 'player' ? 'your alliance' : allianceNameOf(s, c.againstKey)) + ' dissolved.', now);
    }
  }
  for (const r of [...a.alliedRallies!]) {
    if (r.phase === 'prep' && r.departsAt <= now) departBotRally(s, r, now, 'alliedRally', 'alliedRallyJoin');
    if (r.phase === 'marching' && (!r.marchId || !s.marches.some((m) => m.id === r.marchId))) {
      // Leader's march vanished: return any joined contingents.
      const lt = townOf(s, r.leaderId);
      if (lt) for (const j of r.joined) sendHome(s, j.owner, lt, j.troops, now, 'Rally contingent returning');
      a.alliedRallies = a.alliedRallies!.filter((x) => x.id !== r.id);
    }
    if (r.phase === 'prep' && !isAlly(s, r.leaderId)) {
      const lt = townOf(s, r.leaderId);
      if (lt) { addT(lt.troops, r.troops); for (const j of r.joined) sendHome(s, j.owner, lt, j.troops, now, 'Rally contingent returning'); }
      turnBackJoiners(s, 'alliedRallyJoin', r.id, now);
      a.alliedRallies = a.alliedRallies!.filter((x) => x.id !== r.id);
    }
  }
  for (const r of [...a.counterRallies!]) {
    if (r.phase === 'prep' && r.departsAt <= now) departBotRally(s, r, now, 'counterRally', 'counterJoin');
    else if (r.phase === 'marching' && (!r.marchId || !s.marches.some((m) => m.id === r.marchId))) a.counterRallies = a.counterRallies!.filter((x) => x.id !== r.id);
  }
}

export function diplomacyNextEvent(s: GameState, from: number, to: number): number {
  let next = to;
  const c = (x: number | null | undefined) => { if (x !== null && x !== undefined && x > from && x < next) next = x; };
  const a = s.alliance;
  if (!a) return next;
  for (const p of a.pacts ?? []) c(p.expiresAt);
  for (const p of a.pactProposals ?? []) c(p.expiresAt);
  for (const k of a.coalitions ?? []) c(k.expiresAt);
  for (const r of a.alliedRallies ?? []) if (r.phase === 'prep') c(r.departsAt);
  for (const r of a.counterRallies ?? []) if (r.phase === 'prep') c(r.departsAt);
  return next;
}

// ---------- UI helpers (public info only) ----------
export interface RivalAllianceRow {
  key: string;
  name: string;
  members: string[];
  trust: number;
  standing: string;
  pact: NapPact | null;
  outgoing: NapProposal | null;
  incoming: NapProposal | null;
  cooldownUntil: number;
  inCoalitionAgainstYou: boolean;
}

export function rivalAllianceRows(s: GameState, now: number): RivalAllianceRow[] {
  const a = ensureDiplomacy(s);
  return rivalAllianceKeys(s).map((key) => {
    const trust = Math.round(avgTrust(s, key));
    return {
      key, name: rivalAllianceName(s, key), members: membersOfAllianceKey(s, key), trust, standing: standingOf(trust),
      pact: activePactWith(s, key, now) ?? null,
      outgoing: a.pactProposals!.find((p) => p.otherKey === key && p.direction === 'outgoing') ?? null,
      incoming: a.pactProposals!.find((p) => p.otherKey === key && p.direction === 'incoming') ?? null,
      cooldownUntil: a.napCooldowns![key] ?? 0,
      inCoalitionAgainstYou: (a.coalitions ?? []).some((c) => c.againstKey === 'player' && c.members.includes(key) && c.expiresAt > now),
    };
  });
}

export function diplomacyVisibleText(s: GameState, now: number): string {
  const a = ensureDiplomacy(s);
  const parts: string[] = [];
  for (const f of a.diplomacyFeed!) parts.push(f.text);
  for (const p of a.pactProposals!) parts.push(p.message);
  for (const r of rivalAllianceRows(s, now)) parts.push(r.name, r.standing);
  for (const c of a.coalitions ?? []) parts.push(c.reason, c.targetName);
  return parts.join('\n');
}

export function activeAlliedRallies(s: GameState): AlliedRally[] { return s.alliance?.alliedRallies ?? []; }
export function activeCoalitions(s: GameState, now: number): DefenseCoalition[] { return (s.alliance?.coalitions ?? []).filter((c) => c.expiresAt > now); }
export function activeCounterRallies(s: GameState): CounterRally[] { return s.alliance?.counterRallies ?? []; }
export function alliedRallyCombined(r: AlliedRally | CounterRally): Troops {
  const out = copyT(r.troops);
  for (const j of r.joined) addT(out, j.troops);
  return out;
}
void coalitionSideKey;
void busyMarches;

botRallyHooks.current = {
  lead(s, botId, initialTargetId, now) {
    if (botInactive(mindOf(s, botId), routineNow(s))) return;
    let targetId = initialTargetId;
    const attempt = () => {
    const a = s.alliance;
    if (!a || !isAlly(s, botId)) return;
    if ((a.alliedRallies ?? []).some((r) => r.phase === 'prep')) return;
    const b = mindOf(s, botId);
    const t = townById(s, targetId);
    const lt = townOf(s, botId);
    if (!b || !t || !lt) return;
    const i = botIntel(s, b, t, now);
    if (!i) return;
    if (troopCount(spare(lt, 0.5)) < 10) return;
    if (prepareBotCastleRally(s, botId, t, spare(lt, 0.5), a.members, now, null) !== null) return;
    if (startAlliedRally(s, botId, targetId, now) === null) a.alliedRallyNextAt = now + 45 * MIN;
    };
    const a0 = s.alliance;
    if (a0 && isAlly(s, botId)) { attempt(); return; }
    const w = scoutWorld(s);
    if (!w) return;
    const previous = w.bound ?? null;
    const owner = Object.values(w.players).find((p) => p.userId !== previous && p.alliance?.members.includes(botId));
    if (!owner) return;
    const stableTarget = townById(s, targetId);
    if (!stableTarget) return;
    // Convert the target id across the perspective change.
    const currentBound = previous ? w.players[previous] : undefined;
    const stableId = currentBound && targetId === 'town_player' ? currentBound.townId : targetId;
    switchScoutPerspective(s, owner.userId);
    try {
      const t = s.towns.find((x) => x.id === stableId || (x.id === 'town_player' && w.players[owner.userId].townId === stableId));
      targetId = t?.id ?? targetId;
      attempt();
    } finally { switchScoutPerspective(s, previous); }
  },
  join(s, botId, rallyId, now) {
    joinBotAfterScout(s, botId, rallyId, now);
  },
};

diplomaticConflictHooks.record = recordDiplomaticConflict;

import { withDefenseReports, defenseResult, defenseLegacyTitle, hospitalizePooled } from './defenseReportHooks';

function resolveBotRally(s: GameState, m: March, now: number): void {
  return withDefenseReports(s, m.targetId, m.owner, m.troops, m.rallyAllies, now, true, () => resolveBotRallyInner(s, m, now));
}

import { stageBotForRally } from './botTeleport';


function rallyRevengeChoice(s: GameState, b: SocialBot, now: number): string | null {
  for (const t of revengeTargets(s, b, now)) {
    if (t.kind === 'territory') continue;
    if (!routineAllowsAttack(s, b.id, t.id, now)) continue;
    const castle = townById(s, t.id);
    if (castle) {
      if (!botCastleRallyFree(s, b.id, castle, now)) continue;
      const i = botIntel(s, b, castle, now);
      if (!i || now - i.at > BOT_INTEL_FRESH_MS) {
        if (!b.war?.pending) sendBotScout(s, b, castle, now, 'rally');
        continue;
      }
      const home = townOf(s, b.id)!;
      if (prepareBotCastleRally(s, b.id, castle, spare(home, 0.5), membersOfAllianceKey(s, allianceKeyOf(s, b.id) ?? b.id), now, null) !== null) continue;
    }
    return t.id;
  }
  return null;
}

function joinAllianceCounter(s: GameState, b: SocialBot, r: CounterRally, now: number): boolean {
  if (r.phase !== 'prep' || now >= r.departsAt || r.leaderId === b.id || r.handled.includes(b.id)) return false;
  if (botInactive(b, now) || !routineCanHelpAlliance(b, now) || !targetPresenceAllowed(s, b, r.targetId, now)) return false;
  if (r.joined.some((j) => j.owner === b.id) || s.marches.some((m) => m.owner === b.id && m.rallyId === r.id)) return false;
  const bt = townOf(s, b.id), lt = townOf(s, r.leaderId);
  if (!bt || !lt) return false;
  r.handled.push(b.id);
  const [send] = splitEmbassyTroops(spare(bt, 0.4), rallyRoom(s, r, r.leaderId));
  if (troopCount(send) < 3) return false;
  if (!botJoinCastleRally(s, b.id, r.id, r.targetId, r.leaderId, mergeBotTroops(r.troops, ...r.joined.map((j) => j.troops)), send, now)) return false;
  if (!stageBotForRally(s, b.id, r, r.leaderId, send, now)) return false;
  const req = { kind: 'attack' as const, targetId: lt.id, troops: send, heroId: null };
  if (validateMarch(s, b.id, req) !== null || startMarch(s, b.id, req, now) !== null) return false;
  const m = [...s.marches].reverse().find((x) => x.owner === b.id && x.targetId === lt.id && x.phase === 'outbound' && !x.allianceRole);
  if (!m) return false;
  m.allianceRole = 'counterJoin'; m.rallyId = r.id; m.kind = 'reinforce';
  if (b.routine?.grudge?.response === 'rally' && belongsToRevenge(s, b, r.targetId, now)) finishRevenge(s, b, now, 'joined-rally', r.targetId);
  return true;
}

/** Members of a bot-led alliance answer a counter-rally called by one of their own. */
function joinTeamCounterRallies(s: GameState, botId: string, now: number): void {
  const b = mindOf(s, botId);
  if (!b?.routine || botInactive(b, now)) return;
  const key = allianceKeyOf(s, botId);
  if (!key || !s.kingdom?.aiAlliances.some((a) => a.id === key)) return;
  for (const r of s.alliance?.counterRallies ?? []) {
    if (r.coalitionId === 'a:' + key) joinAllianceCounter(s, b, r, now);
  }
}

export function diplomacyRevengeRally(s: GameState, b: SocialBot, now: number, joinOnly: boolean): boolean {
  const g = activeRevenge(s, b, now);
  if (!g || g.response !== 'rally') return false;
  const once = (): boolean => {
    const targets = new Set(revengeTargets(s, b, now).map((t) => t.id));
    if (!targets.size) return false;
    const a = s.alliance;
    const key = allianceKeyOf(s, b.id);
    if (!key) return false;
    if (a && isAlly(s, b.id)) {
      if (!a.founded) return false;
      for (const r of a.alliedRallies ?? []) if (r.phase === 'prep' && now < r.departsAt && targets.has(r.targetId)) {
        allyJoinAlliedRally(s, r, b.id, now);
        if (b.routine?.grudge?.response === 'ignore') return true;
      }
      for (const r of a.rallies ?? []) if (r.phase === 'prep' && now < r.departsAt && targets.has(r.targetId)) {
        joinHumanRallyAfterScout.current?.(s, r, b.id, now);
        if (s.marches.some((m) => m.owner === b.id && m.rallyId === r.id) || r.joined.some((j) => j.owner === b.id)) {
          if (b.routine?.grudge?.response === 'rally') finishRevenge(s, b, now, 'joined-rally', r.targetId);
          return true;
        }
      }
      if (joinOnly || leadsActiveRally(s, b.id)) return false;
      if ((a.alliedRallies ?? []).some((r) => r.phase === 'prep') || a.rallies.some((r) => r.phase === 'prep')) return false;
      return withRoutineRally(b, 'rally', () => {
        if (!routineRallyTimeAllowed(s, b.id, now, a.members)) return false;
        const tid = rallyRevengeChoice(s, b, now);
        if (!tid || !alliedRallyTargetInfo(s, tid, b.id)?.ok) return false;
        if (startAlliedRally(s, b.id, tid, now) !== null) return false;
        a.alliedRallyNextAt = now + 45 * MIN;
        return true;
      });
    }
    const ai = s.kingdom?.aiAlliances.find((x) => x.id === key);
    if (!ai) return false;
    for (const r of a?.counterRallies ?? []) {
      if (r.phase !== 'prep' || !targets.has(r.targetId)) continue;
      const c = a?.coalitions?.find((x) => x.id === r.coalitionId && x.expiresAt > now && x.members.includes(key));
      if (c || r.coalitionId === 'a:' + key) {
        if (joinAllianceCounter(s, b, r, now)) return true;
      }
    }
    if (joinOnly || leadsActiveRally(s, b.id)) return false;
    const attacker = s.towns.find((t) => {
      const w = scoutWorld(s);
      return (w ? stableOwner(w, t.owner) : t.owner) === g.attacker;
    });
    const against = allianceKeyOf(s, attacker?.owner);
    if (!against || against === key) return false;
    if ((a?.counterRallies ?? []).some((r) => r.phase === 'prep' && allianceKeyOf(s, r.leaderId) === key)) return false;
    return withRoutineRally(b, 'rally', () => {
      if (!routineRallyTimeAllowed(s, b.id, now, ai.members)) return false;
      const tid = rallyRevengeChoice(s, b, now);
      if (!tid) return false;
      const existing = a?.coalitions?.find((c) => c.expiresAt > now && c.againstKey === against && c.members.includes(key));
      const c: DefenseCoalition = existing ?? {
        id: 'a:' + key, againstKey: against, members: [key], formedAt: now, expiresAt: g.until,
        targetId: tid, targetName: '', reason: '',
      };
      if (startCounterRally(s, c, b.id, now, tid) !== null) return false;
      ensureDiplomacy(s).counterNextAt = now + 30 * 60_000;
      return true;
    });
  };
  if (once()) return true;
  const w = scoutWorld(s);
  if (!w) return false;
  const previous = w.bound ?? null;
  for (const id of Object.keys(w.players)) {
    if (id === previous) continue;
    const a = w.players[id].alliance;
    const key = allianceKeyOf(s, b.id);
    if (!a) continue;
    const relevant = a.members?.includes(b.id) || (a.counterRallies ?? []).some((r) =>
      r.phase === 'prep' && (r.coalitionId === 'a:' + key || allianceKeyOf(s, r.leaderId) === key));
    if (!relevant) continue;
    switchScoutPerspective(s, id);
    try { if (b.routine?.grudge?.response === 'rally' && once()) return true; }
    finally { switchScoutPerspective(s, previous); }
  }
  return false;
}

function diplomacyTeamHelp(s: GameState, botId: string, now: number): void {
  joinTeamCounterRallies(s, botId, now);
  const w = scoutWorld(s);
  if (!w) return;
  const b = mindOf(s, botId);
  if (!b) return;
  const key = allianceKeyOf(s, botId);
  const previous = w.bound ?? null;
  for (const id of Object.keys(w.players)) {
    if (id === previous) continue;
    if (!(w.players[id].alliance?.counterRallies ?? []).some((r) => r.phase === 'prep' && r.coalitionId === 'a:' + key)) continue;
    switchScoutPerspective(s, id);
    try { joinTeamCounterRallies(s, botId, now); }
    finally { switchScoutPerspective(s, previous); }
  }
}

socialNapHooks.current = (s, botId, owner) => diplomacyAllowsBotTarget(s, botId, owner);

import { warRallyTargets } from './botSocialPlans';
