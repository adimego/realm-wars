// SECRET bot alliance invitation decisions. Players only see whether an invitation was accepted.
import type { BotMind, GameState } from './types';
import type { AllianceState } from './allianceTypes';
import {
  relationOf,
  relationAlliances, relationAllianceOf, stableLordId, botMemory, inviteGrudge, alliancePower,
  forgetAllianceWars, realAlliance, type BotInvite, type RelationAlliance,
} from './allianceWars';
import { botInactive, routineHash } from './botRoutine';
import { scoutWorld, switchScoutPerspective, privateAlliance } from './multiplayerScout';
import { sharedInviteBlock } from './mpReinforce';
import { aiAllianceCapacity } from './aiAlliances';
import { powerTotals } from './power';
import { grantJoinMove, cancelJoinMove } from './allianceJoinMove';
import { embassyAllySlots } from './city';
import { deliverPersonalReport } from './defenseReports';
import { allHoldings } from './allianceHoldings';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export type InviteRole = 'leader' | 'member' | 'unaligned';
export const inviteTrace: { current: null | ((e: { now: number; bot: string; alliance: string; role: InviteRole; hostile: boolean; accepted: boolean; relation?: string }) => void) } = { current: null };

const unit = (s: string) => routineHash(s) / 4294967296;

function local(s: GameState, id: string): string {
  const w = scoutWorld(s);
  const p = w?.bound ? w.players[w.bound] : undefined;
  return p && p.ownerKey === id ? 'player' : id;
}

export function noteMembership(s: GameState, bot: string, now: number, initial = false): void {
  const mem = botMemory(s);
  const list = mem.membership ??= [];
  const alliance = relationAllianceOf(s, bot);
  const m = list.find((x) => x.bot === bot);
  if (!m) {
    const ai = alliance ? s.kingdom?.aiAlliances.find((a) => a.id === alliance) : undefined;
    const tenure = (1 + unit(s.seed + ':tenure:' + bot) * 6) * DAY;
    const joined = s.towns.find((t) => t.owner === bot)?.allianceJoinMove;
    let since = Math.max(s.createdAt, now - tenure);
    if (ai?.foundedAt) since = Math.max(since, Math.min(now, ai.foundedAt));
    if (joined?.grantedAt && joined.grantedAt <= now) since = joined.grantedAt;
    list.push({ bot, alliance, since: initial ? since : now, changes: !initial && alliance ? [now] : [] });
    return;
  }
  if (m.alliance !== alliance) {
    m.alliance = alliance;
    m.since = now;
    m.changes = [...m.changes.filter((t) => now - t < 3 * DAY), now];
  }
}

export function queueBotInvite(s: GameState, bot: string, alliance: string, inviter: string, now: number, source: BotInvite['source']): void {
  const mem = botMemory(s);
  const invites = mem.invites ??= [];
  if (invites.some((i) => i.bot === bot && i.alliance === alliance)) return;
  noteMembership(s, bot, now, true);
  invites.push({ id: 'invite_' + bot + '_' + alliance + '_' + now.toString(36), bot, alliance, inviter: stableLordId(s, inviter), at: now, source });
}

function active(s: GameState, id: string, now: number): boolean {
  const b = s.bots.find((x) => x.id === id);
  if (b) {
    if (botInactive(b, now)) return false;
    return b.lastActionAt <= 0 || now - b.lastActionAt <= 2 * DAY;
  }
  const stable = stableLordId(s, id);
  const p = s.botHumanPresence?.find((x) => x.owner === stable);
  if (p) return p.online || now - p.seenAt <= 2 * DAY;
  // Solo players do not publish a presence record; an invitation itself shows recent activity.
  return !s.multiplayer || s.towns.some((t) => stableLordId(s, t.owner) === stable);
}

function activity(s: GameState, a: RelationAlliance, now: number, except?: string): number {
  const members = a.members.filter((m) => m !== except);
  if (!members.length) return 0;
  return members.filter((m) => active(s, m, now)).length / members.length;
}

function territoryDistance(s: GameState, b: BotMind, a: RelationAlliance): number {
  const home = s.towns.find((t) => t.owner === b.id);
  if (!home) return Infinity;
  let best = Infinity;
  const consider = (x: number, y: number) => { best = Math.min(best, Math.hypot(home.x - x, home.y - y)); };
  let found = false;
  for (const t of s.territory?.alliances ?? []) {
    const w = scoutWorld(s);
    const bound = w?.bound ? w.players[w.bound] : undefined;
    const key = t.allianceKey === 'player' && s.multiplayer ? bound?.allianceId : t.allianceKey;
    if (key !== a.key) continue;
    for (const st of t.structures) if (st.status !== 'ruined') { consider(st.x, st.y); found = true; }
  }
  for (const raw of allHoldings(s)) {
    const h = raw as typeof raw & { x?: number; y?: number };
    if (h.owner && h.allianceHolder === a.key && typeof h.x === 'number' && typeof h.y === 'number') {
      consider(h.x, h.y); found = true;
    }
  }
  if (!found) {
    for (const t of s.towns) {
      if (t.owner === b.id) continue;
      if (a.members.includes(t.owner) || a.members.includes(stableLordId(s, t.owner))) consider(t.x, t.y);
    }
  }
  return best;
}

export interface InviteDecision { role: InviteRole; hostile: boolean; chance: number; accepted: boolean }

export function decideBotInvite(s: GameState, b: BotMind, inv: BotInvite, now: number): InviteDecision {
  const all = relationAlliances(s);
  const dest = all.find((a) => a.key === inv.alliance);
  const mineKey = relationAllianceOf(s, b.id);
  const mine = mineKey ? all.find((a) => a.key === mineKey) : undefined;
  const role: InviteRole = !mine ? 'unaligned' : mine.leader === b.id ? 'leader' : 'member';
  const hostile = inviteGrudge(s, b.id, inv.alliance, now) >= 0.4;
  if (!dest || mineKey === inv.alliance || hostile) return { role, hostile, chance: 0, accepted: false };

  noteMembership(s, b.id, now, true);
  const m = s.botRelations!.membership!.find((x) => x.bot === b.id)!;
  const powers = powerTotals(s);
  const distance = territoryDistance(s, b, dest);
  const near = Number.isFinite(distance) ? Math.max(0, 1 - distance / 4500) : 0;
  const destActivity = activity(s, dest, now);
  const persona = b.routine?.tactician ? 'tactician' : b.routine?.persona ?? 'regular';
  const recent = m.changes.filter((t) => now - t <= 3 * DAY).length;
  const elapsed = Math.max(0, now - m.since) / DAY;
  let chance: number;

  if (!mine) {
    chance = 0.28 + 0.32 * near + 0.32 * destActivity;
    if (destActivity < 0.5) chance -= 0.2;
    if (distance > 4500) chance -= 0.15;
    chance -= Math.min(0.2, recent * 0.07);
    if (persona === 'dedicated') chance += 0.04;
  } else {
    const ownPower = Math.max(1, alliancePower(s, mine, powers));
    const destPower = Math.max(1, alliancePower(s, dest, powers));
    const strength = Math.max(-1, Math.min(1, Math.log2(destPower / ownPower) / 2));
    const ownActivity = activity(s, mine, now, b.id);
    const personaLoyalty = persona === 'dedicated' ? 0.18 : persona === 'regular' ? 0.11 : persona === 'tactician' ? 0.08 : 0.04;
    const loyalty = personaLoyalty + Math.min(0.25, elapsed * 0.035) + (mine.generals.includes(b.id) ? 0.1 : 0);
    chance = 0.36 + 0.22 * strength + 0.30 * (destActivity - ownActivity) + 0.25 * (near - 0.5) - loyalty;
    if (elapsed < 1) chance *= 0.25;
    chance -= Math.min(0.3, recent * 0.12);
    if (destActivity === 0) chance *= 0.1;
    const nearby = distance <= 2500;
    const clearlyStronger = destPower >= ownPower * 1.3;
    const clearlyMoreActive = destActivity >= 0.6 && destActivity - ownActivity >= 0.2;
    const attractive = nearby && destActivity > 0 && (clearlyStronger || clearlyMoreActive);
    if (role === 'member') {
      if (attractive) {
        chance = 0.13 + (persona === 'casual' ? 0.015 : persona === 'dedicated' ? -0.015 : persona === 'tactician' ? 0.005 : 0);
        if (elapsed >= 7 || recent > 0) chance -= 0.01;
        chance = Math.max(0.10, Math.min(0.15, chance));
      } else {
        chance = Math.max(0.01, Math.min(0.04, 0.02 + 0.02 * near));
        if (elapsed < 1 || recent > 0) chance *= 0.5;
        if (destActivity === 0) chance *= 0.1;
      }
    } else {
      const others = mine.members.filter((x) => x !== b.id);
      const activeOthers = others.filter((x) => active(s, x, now)).length;
      const dying = others.length > 0 && activeOthers / others.length <= 0.4;
      const tiny = mine.members.length <= 2;
      if (tiny || dying) chance = attractive ? 0.08 : 0.06;
      else chance = attractive ? 0.05 : 0.03;
    }
  }
  chance = Math.max(0, Math.min(0.95, chance));
  const accepted = unit((b.routine?.key ?? b.id) + ':' + inv.id + ':decision') < chance;
  return { role, hostile, chance, accepted };
}

function humanLeaverCleanup(s: GameState, bot: string, a: AllianceState): void {
  if (!a.members.includes(bot)) return;
  a.members = a.members.filter((m) => m !== bot);
  if (a.generals) a.generals = a.generals.filter((m) => m !== bot);
  const home = s.towns.find((t) => t.owner === bot);
  if (!home) return;
  for (const g of [...(a.embassyGarrison ?? [])]) {
    if (g.from !== bot) continue;
    for (const [u, n] of Object.entries(g.troops)) {
      const k = u as keyof typeof home.troops;
      home.troops[k] = (home.troops[k] ?? 0) + (n ?? 0);
    }
    a.embassyGarrison = a.embassyGarrison.filter((x) => x !== g);
  }
}

function leaveCurrent(s: GameState, b: BotMind, now: number): void {
  const key = relationAllianceOf(s, b.id);
  if (!key) return;
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  const home = s.towns.find((t) => t.owner === b.id);
  cancelJoinMove(s, b.id);
  if (ai) {
    const info = relationAlliances(s).find((a) => a.key === key)!;
    const rest = ai.members.filter((m) => m !== b.id);
    if (info.leader === b.id && rest.length) {
      const candidates = [...rest].sort((x, y) =>
        Number(active(s, y, now)) - Number(active(s, x, now)) ||
        Number(info.generals.includes(y)) - Number(info.generals.includes(x)) ||
        (s.towns.find((t) => t.owner === y)?.buildings.castle ?? 0) - (s.towns.find((t) => t.owner === x)?.buildings.castle ?? 0) ||
        x.localeCompare(y));
      ai.founder = candidates[0];
      if (ai.generals) ai.generals = ai.generals.filter((m) => m !== ai.founder);
    }
    for (const t of s.territory?.alliances ?? []) {
      if (t.allianceKey !== ai.id) continue;
      for (const st of t.structures) {
        const g = st.garrisonBy?.find((x) => x.owner === b.id);
        if (!g || !home) continue;
        for (const [u, n] of Object.entries(g.troops)) {
          const k = u as keyof typeof home.troops;
          const back = Math.min(n ?? 0, st.garrison[k] ?? 0);
          st.garrison[k] = (st.garrison[k] ?? 0) - back;
          home.troops[k] = (home.troops[k] ?? 0) + back;
        }
        st.garrisonBy = st.garrisonBy.filter((x) => x !== g);
      }
    }
    ai.members = rest;
    if (ai.generals) ai.generals = ai.generals.filter((m) => m !== b.id);
    if (!rest.length && s.kingdom) {
      // The last lord left: release its area without touching any other lord's town.
      const ts = s.territory?.alliances.find((t) => t.allianceKey === ai.id);
      if (!ts || !ts.structures.length) {
        for (const h of allHoldings(s)) if (h.allianceHolder === ai.id) h.allianceHolder = h.owner;
        forgetAllianceWars(s, ai.id, now);
        s.kingdom.aiAlliances = s.kingdom.aiAlliances.filter((a) => a !== ai);
        if (s.territory) s.territory.alliances = s.territory.alliances.filter((t) => t.allianceKey !== ai.id);
      }
    }
    return;
  }

  const w = scoutWorld(s);
  if (w) {
    const al = w.alliances.find((a) => a.id === key);
    if (!al) return;
    for (const uid of al.members) {
      const p = w.players[uid];
      const a = p ? privateAlliance(w, p) : undefined;
      if (a) humanLeaverCleanup(s, b.id, a);
    }
    if (al.generals) al.generals = al.generals.filter((m) => m !== b.id);
  } else if (s.alliance) humanLeaverCleanup(s, b.id, s.alliance);
}

function joinDestination(s: GameState, b: BotMind, inv: BotInvite, now: number): boolean {
  if (!realAlliance(s, inv.alliance)) return false;
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === inv.alliance);
  if (ai) {
    if (!ai.members.length || ai.members.length >= aiAllianceCapacity(s, ai)) return false;
    leaveCurrent(s, b, now);
    // Leaving could not have removed the destination.
    ai.members.push(b.id);
    grantJoinMove(s, b.id, now);
    for (const h of allHoldings(s)) if (h.owner === b.id && (!h.allianceHolder || h.allianceHolder === b.id)) h.allianceHolder = ai.id;
    const p = s.kingdom?.aiPolitics?.social;
    if (p) delete p.invites[b.id];
    return true;
  }

  const w = scoutWorld(s);
  if (s.multiplayer && !w) return false;
  if (w) {
    const al = w.alliances.find((a) => a.id === inv.alliance);
    if (!al) return false;
    const inviter = Object.values(w.players).find((p) => p.ownerKey === inv.inviter && p.allianceId === al.id);
    const host = inviter ?? w.players[al.leaderId];
    if (!host) return false;
    const previous = w.bound ?? null;
    if (previous !== host.userId) switchScoutPerspective(s, host.userId);
    try {
      return addToHuman(s, b, now);
    } finally {
      if (previous !== host.userId) switchScoutPerspective(s, previous);
    }
  }
  return addToHuman(s, b, now);
}

function addToHuman(s: GameState, b: BotMind, now: number): boolean {
  const a = s.alliance;
  const t = s.towns.find((x) => x.owner === 'player');
  if (!a?.founded || !t) return false;
  const slots = embassyAllySlots(t.buildings.embassy ?? 0, s);
  if (a.members.filter((m) => m !== 'player').length >= slots) return false;
  if (s.multiplayer && sharedInviteBlock(s)) return false;
  leaveCurrent(s, b, now);
  s.alliance!.members.push(b.id);
  grantJoinMove(s, b.id, now);
  return true;
}

function notify(s: GameState, b: BotMind, inv: BotInvite, accepted: boolean, now: number): void {
  // Joining an alliance is visible in its roster; only the inviter hears about a declined invitation.
  if (inv.source !== 'human' || accepted) return;
  const name = s.towns.find((t) => t.owner === b.id)?.name ?? 'The lord';
  deliverPersonalReport(s, local(s, inv.inviter), {
    at: now, kind: 'info',
    title: name + ' declined your invitation',
    lines: [name + ' declined your invitation.'],
  });
}

/** Called at the start of each actual bot login. */
export function botInviteLogin(s: GameState, b: BotMind, now: number, acceptExistingFixture = false): void {
  if (!s.kingdom || botInactive(b, now)) return;
  noteMembership(s, b.id, now, true);
  const invites = s.botRelations?.invites;
  if (!invites?.length) return;
  const mine = invites.filter((i) => i.bot === b.id && (now > i.at || acceptExistingFixture));
  for (const inv of mine) {
    const index = s.botRelations!.invites!.indexOf(inv);
    if (index < 0) continue;
    s.botRelations!.invites!.splice(index, 1);
    const decision = decideBotInvite(s, b, inv, now);
    const previousRelation = relationOf(s, relationAllianceOf(s, b.id), inv.alliance, now);
    const accepted = (decision.accepted || acceptExistingFixture) && joinDestination(s, b, inv, now);
    if (accepted) noteMembership(s, b.id, now);
    notify(s, b, inv, accepted, now);
    inviteTrace.current?.({ now, bot: b.id, alliance: inv.alliance, role: decision.role, hostile: decision.hostile, accepted, relation: previousRelation });
  }
  // Very old unanswered invitations expire after a long absence.
  s.botRelations!.invites = s.botRelations!.invites!.filter((i) => now - i.at < 30 * DAY);
}

export function pendingInvite(s: GameState, bot: string): boolean {
  const key = relationAllianceOf(s, 'player');
  return !!key && !!s.botRelations?.invites?.some((i) => i.bot === bot && i.alliance === key);
}

export const lordIsActive = active;
export const allianceActivity = activity;
export function requesterDistance(s: GameState, lord: string, a: RelationAlliance): number {
  const b = s.bots.find((x) => x.id === lord);
  return b ? territoryDistance(s, b, a) : Infinity;
}
export function joinDestinationForRequest(s: GameState, b: BotMind, alliance: string, actor: string, now: number): boolean {
  const ok = joinDestination(s, b, { id: 'request', bot: b.id, alliance, inviter: stableLordId(s, actor), at: now, source: 'human' }, now);
  if (ok) noteMembership(s, b.id, now);
  return ok;
}
