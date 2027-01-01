import { clearAllianceGeneral } from './allianceGenerals';
import { allianceMemberMax } from '../config/alliance';
import { hospitalize } from './wounds';
// Multiplayer: reinforcements that one human lord stations at another human ally's castle live in the sender's
// private alliance record (playerAid). Battles, the host's Embassy view and dismissal must see them no matter which
// lord is currently bound as the engine's 'player'. The sender's record stays the single source of truth.
import type { GameState, Town, Troops, March } from './types';
import type { PlayerAid, EmbassyGarrison, AllianceState } from './allianceTypes';
import type { MultiplayerWorld, HumanPlayerRecord } from './multiplayer';
import { scoutWorld, privateAlliance, humanByOwner, stableOwner } from './multiplayerScout';
import { UNIT_IDS } from '../config/units';
import { pathLength } from './pathing';
import { computeMarchPathForState } from './kingdom';
import { travelMs } from './engine';

export const MP_AID_PREFIX = 'mpaid:';
const HOUR = 3_600_000;

function addT(a: Troops, b: Troops) { for (const u of UNIT_IDS) if (b[u]) a[u] = (a[u] ?? 0) + b[u]!; }
function copyT(t: Troops): Troops { const o: Troops = {}; for (const u of UNIT_IDS) if (t[u]) o[u] = t[u]; return o; }
function countT(t: Troops) { return Object.values(t).reduce((a: number, v) => a + (v ?? 0), 0); }

function isBound(w: MultiplayerWorld, p: HumanPlayerRecord) { return w.bound === p.userId; }

/** Stable id of a target as stored in an unbound record. */
function stableTarget(w: MultiplayerWorld, p: HumanPlayerRecord, targetId: string): string {
  return isBound(w, p) && targetId === 'town_player' ? p.townId : targetId;
}
function stableTownId(w: MultiplayerWorld, town: Town): string {
  const bound = w.bound ? w.players[w.bound] : undefined;
  return bound && town.id === 'town_player' ? bound.townId : town.id;
}

export interface ForeignAid { sender: HumanPlayerRecord; alliance: AllianceState; aid: PlayerAid }

/** Aid stationed at `targetId` by human lords other than the currently bound one. */
export function foreignAidAt(s: GameState, targetId: string, town?: Town): ForeignAid[] {
  const w = scoutWorld(s);
  if (!w) return [];
  const stable = town ? stableTownId(w, town) : targetId;
  const out: ForeignAid[] = [];
  for (const p of Object.values(w.players)) {
    if (isBound(w, p)) continue;
    const a = privateAlliance(w, p);
    for (const aid of a?.playerAid ?? []) if (stableTarget(w, p, aid.targetId) === stable && countT(aid.troops) > 0) out.push({ sender: p, alliance: a!, aid });
  }
  return out;
}

export function foreignAidTroops(list: ForeignAid[]): Troops {
  const out: Troops = {};
  for (const f of list) addT(out, f.aid.troops);
  return out;
}

/** The defending human's own Embassy garrison (bot reinforcements), when that human is not bound. */
export function unboundHostGarrison(s: GameState, town: Town): { host: HumanPlayerRecord; alliance: AllianceState } | null {
  const w = scoutWorld(s);
  if (!w || town.owner === 'player') return null;
  const host = humanByOwner(w, town.owner);
  if (!host || isBound(w, host)) return null;
  const a = privateAlliance(w, host);
  return a && a.embassyGarrison.length ? { host, alliance: a } : null;
}

function portion(g: Troops, losses: Troops, before: Troops): Troops {
  const o: Troops = {};
  for (const u of UNIT_IDS) { const l = losses[u] ?? 0, n = g[u] ?? 0, t = before[u] ?? 0; if (l && n && t) o[u] = Math.min(n, Math.round(l * n / t)); }
  return o;
}
function subtract(t: Troops, lost: Troops) {
  for (const u of UNIT_IDS) if (lost[u]) { t[u] = Math.max(0, (t[u] ?? 0) - lost[u]!); if (!t[u]) delete t[u]; }
}

/** Apply battle losses to foreign aid (and an unbound host's Embassy garrison). Returns troops lost from foreign aid. */
export function applyForeignLosses(s: GameState, town: Town, losses: Troops, defBefore: Troops, wounded?: Troops): Troops {
  const lostTotal: Troops = {};
  for (const f of foreignAidAt(s, town.id, town)) {
    const lost = portion(f.aid.troops, losses, defBefore);
    subtract(f.aid.troops, lost);
    hospitalize(s, f.sender.ownerKey, lost, 'defender', wounded);
    addT(lostTotal, lost);
    f.alliance.playerAid = f.alliance.playerAid.filter((x) => countT(x.troops) > 0);
  }
  const g = unboundHostGarrison(s, town);
  if (g) {
    for (const e of g.alliance.embassyGarrison) {
      const lost = portion(e.troops, losses, defBefore);
      subtract(e.troops, lost);
      hospitalize(s, e.from, lost, 'defender', wounded);
    }
    g.alliance.embassyGarrison = g.alliance.embassyGarrison.filter((e) => countT(e.troops) > 0);
  }
  return lostTotal;
}

function sendHome(s: GameState, ownerKey: string, from: { x: number; y: number }, troops: Troops, now: number, label: string) {
  const home = s.towns.find((t) => t.owner === ownerKey);
  if (!home || countT(troops) === 0) return;
  const path = computeMarchPathForState(s, ownerKey, from.x, from.y, home.x, home.y, undefined, true);
  const len = pathLength(path);
  const ms = travelMs(s, ownerKey, len, troops, undefined, 'reinforce');
  const m: March = {
    id: 'x' + (s.nextId++).toString(36), owner: ownerKey, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
    sx: from.x, sy: from.y, tx: home.x, ty: home.y, path, departAt: now, arriveAt: now + ms,
    troops: copyT(troops), heroId: null, cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label,
  };
  s.marches.push(m);
}

function targetPos(s: GameState, w: MultiplayerWorld, aid: PlayerAid, sender: HumanPlayerRecord): { x: number; y: number } {
  const id = stableTarget(w, sender, aid.targetId);
  const t = s.towns.find((x) => (x.id === id) || (x.id === 'town_player' && w.bound && w.players[w.bound]?.townId === id));
  if (t) return t;
  const lm = (s.landmarks ?? []).find((l) => l.id === id);
  return lm ?? { x: aid && 0, y: 0 };
}

/** Send one foreign aid record home to its sender and drop it from the sender's record. */
function returnForeign(s: GameState, w: MultiplayerWorld, f: ForeignAid, now: number, label: string) {
  const pos = targetPos(s, w, f.aid, f.sender);
  f.alliance.playerAid = f.alliance.playerAid.filter((x) => x !== f.aid);
  sendHome(s, isBound(w, f.sender) ? 'player' : f.sender.ownerKey, pos, f.aid.troops, now, label);
}

/** Host view: foreign human reinforcements stationed at the bound lord's castle, shown as Embassy garrison rows. */
export function foreignGarrisonRows(w: MultiplayerWorld, userId: string, now: number): EmbassyGarrison[] {
  const me = w.players[userId];
  if (!me) return [];
  const rows: EmbassyGarrison[] = [];
  for (const p of Object.values(w.players)) {
    if (p.userId === userId) continue;
    const a = w.bound === p.userId ? w.state.alliance : p.alliance;
    for (const aid of a?.playerAid ?? []) {
      if (aid.targetType !== 'town' || stableTarget(w, p, aid.targetId) !== me.townId || countT(aid.troops) === 0) continue;
      rows.push({ id: MP_AID_PREFIX + p.userId + ':' + aid.id, from: p.ownerKey, troops: copyT(aid.troops), arrivedAt: now, leavesAt: now + 365 * 24 * HOUR });
    }
  }
  return rows;
}

/** Host dismisses foreign human reinforcements (one row, or all when id is null). Returns how many were sent home. */
export function dismissForeignAid(s: GameState, garrisonId: string | null, now: number): number {
  const w = scoutWorld(s);
  if (!w || !w.bound) return 0;
  const me = w.players[w.bound];
  if (!me) return 0;
  if (garrisonId !== null && !garrisonId.startsWith(MP_AID_PREFIX)) return 0;
  let sent = 0;
  for (const p of Object.values(w.players)) {
    if (p.userId === w.bound) continue;
    const a = privateAlliance(w, p);
    for (const aid of [...(a?.playerAid ?? [])]) {
      if (aid.targetType !== 'town' || stableTarget(w, p, aid.targetId) !== me.townId) continue;
      if (garrisonId !== null && garrisonId !== MP_AID_PREFIX + p.userId + ':' + aid.id) continue;
      returnForeign(s, w, { sender: p, alliance: a!, aid }, now, 'Reinforcements sent home');
      sent++;
    }
  }
  return sent;
}

/**
 * Return cross-human reinforcements when alliances break or castles move.
 * `leaver`: a human who just left the shared alliance `allianceId` (or whose alliance ended).
 */
export function returnAidForLeaver(w: MultiplayerWorld, leaverId: string, formerMembers: string[], now: number) {
  const s = w.state;
  const leaver = w.players[leaverId];
  if (!leaver) return;
  const keys = new Set(formerMembers.filter((m) => m !== leaverId).map((m) => w.players[m]?.ownerKey).filter(Boolean) as string[]);
  const townIds = new Set(formerMembers.filter((m) => m !== leaverId).map((m) => w.players[m]?.townId).filter(Boolean) as string[]);
  // Aid the leaver stationed with former allies.
  const la = leaver.alliance;
  for (const aid of [...(la?.playerAid ?? [])]) {
    const allyKey = aid.ally;
    const tid = stableTarget(w, leaver, aid.targetId);
    if (keys.has(allyKey) || townIds.has(tid) || formerMembers.some((m) => w.players[m] && w.players[m].ownerKey === allyKey)) {
      returnForeign(s, w, { sender: leaver, alliance: la!, aid }, now, 'Aid returning');
    }
  }
  // Aid former allies stationed at the leaver's castle.
  for (const m of formerMembers) {
    if (m === leaverId || !w.players[m]) continue;
    const p = w.players[m];
    const a = p.alliance;
    for (const aid of [...(a?.playerAid ?? [])]) {
      if (aid.targetType === 'town' && stableTarget(w, p, aid.targetId) === leaver.townId) returnForeign(s, w, { sender: p, alliance: a!, aid }, now, 'Aid returning');
    }
  }
}

/** A human relocated: reinforcements stationed at their castle, and their own aid elsewhere, march home. */
export function returnAidOnRelocation(s: GameState, now: number) {
  const w = scoutWorld(s);
  if (!w || !w.bound) return;
  const me = w.players[w.bound];
  if (!me) return;
  for (const p of Object.values(w.players)) {
    if (p.userId === w.bound) continue;
    const a = privateAlliance(w, p);
    for (const aid of [...(a?.playerAid ?? [])]) {
      if (aid.targetType === 'town' && stableTarget(w, p, aid.targetId) === me.townId) returnForeign(s, w, { sender: p, alliance: a!, aid }, now, 'Aid returning after relocation');
    }
  }
  const mine = s.alliance;
  for (const aid of [...(mine?.playerAid ?? [])]) {
    const allyHuman = humanByOwner(w, aid.ally) ?? Object.values(w.players).find((p) => p.townId === stableTarget(w, me, aid.targetId));
    if (allyHuman) returnForeign(s, w, { sender: me, alliance: mine!, aid }, now, 'Aid returning after relocation');
  }
  // Bot reinforcements in my Embassy go home too.
  void stableOwner;
}

// ---------- shared alliance membership (humans + AI allies) ----------

function sharedOf(w: MultiplayerWorld, userId: string) {
  const rec = w.players[userId];
  if (!rec?.allianceId) return undefined;
  const al = w.alliances.find((x) => x.id === rec.allianceId);
  return al && al.members.includes(userId) ? al : undefined;
}

function membersOfRecord(w: MultiplayerWorld, p: HumanPlayerRecord): string[] {
  const a = w.bound === p.userId ? w.state.alliance : p.alliance;
  return a?.members ?? [];
}

/** AI lords belonging to a shared alliance: recruited by any human member. */
export function sharedAiAllies(w: MultiplayerWorld, allianceId: string): Set<string> {
  const al = w.alliances.find((x) => x.id === allianceId);
  const out = new Set<string>();
  for (const m of al?.members ?? []) {
    const p = w.players[m];
    if (!p) continue;
    for (const bot of membersOfRecord(w, p)) if (!bot.startsWith('mp:')) out.add(bot);
  }
  return out;
}

/** Humans plus AI allies in a shared alliance. */
export function sharedAllianceSize(w: MultiplayerWorld, allianceId: string): number {
  const al = w.alliances.find((x) => x.id === allianceId);
  if (!al) return 0;
  return al.members.filter((m) => w.players[m]).length + sharedAiAllies(w, allianceId).size;
}

/** Before a bound lord invites an AI lord: refuse when the shared alliance already has 5 lords. */
export function sharedInviteBlock(s: GameState): string | null {
  const w = scoutWorld(s);
  if (!w || !w.bound) return null;
  const al = sharedOf(w, w.bound);
  if (!al) return null;
  return sharedAllianceSize(w, al.id) >= allianceMemberMax(w, al.id) ? 'Your alliance already has ' + allianceMemberMax(w, al.id) + ' lords (players and AI allies combined).' : null;
}

/**
 * Leader dismisses an AI ally recruited by a fellow human member. Runs after the ordinary dismissal failed or
 * succeeded on the bound lord's own record. Returns true when a borrowed AI ally was removed.
 */
export function dismissBorrowedAiAlly(s: GameState, botId: string, now: number): boolean {
  const w = scoutWorld(s);
  if (!w || !w.bound || botId.startsWith('mp:')) return false;
  const al = sharedOf(w, w.bound);
  if (!al) return false;
  let removed = false;
  for (const m of al.members) {
    if (m === w.bound || !w.players[m]) continue;
    const p = w.players[m];
    const a = p.alliance;
    if (!a?.members.includes(botId)) continue;
    a.members = a.members.filter((x) => x !== botId);
    removed = true;
    // Reinforcements that AI lord stationed with the recruiter go home.
    for (const g of [...a.embassyGarrison]) if (g.from === botId) {
      a.embassyGarrison = a.embassyGarrison.filter((x) => x !== g);
      const host = s.towns.find((t) => t.owner === p.ownerKey);
      if (host) sendHome(s, botId, host, g.troops, now, 'Allied reinforcements returning');
    }
  }
  if (removed) clearAllianceGeneral(s, botId);
  if (removed && s.alliance) {
    // Drop it from the bound lord's lent view as well.
    s.alliance.members = s.alliance.members.filter((x) => x !== botId);
    if (w.lent) w.lent = w.lent.filter((x) => x !== botId);
    for (const g of [...s.alliance.embassyGarrison]) if (g.from === botId) {
      s.alliance.embassyGarrison = s.alliance.embassyGarrison.filter((x) => x !== g);
      const host = s.towns.find((t) => t.owner === 'player');
      if (host) sendHome(s, botId, host, g.troops, now, 'Allied reinforcements returning');
    }
  }
  return removed;
}
