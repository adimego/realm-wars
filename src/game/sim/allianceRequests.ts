import type { BotMind, GameState } from './types';
import {
  relationAlliances, relationAllianceOf, stableLordId, isRelationOfficer, realAlliance, inviteGrudge,
  type RelationAlliance,
} from './allianceWars';
import {
  joinDestinationForRequest, requesterDistance, lordIsActive, allianceActivity,
} from './botInvites';
import { botInactive, routineHash, routineIsSleeping, routineDate } from './botRoutine';
import { scoutWorld, privateAlliance } from './multiplayerScout';
import { aiAllianceCapacity } from './aiAlliances';
import { allianceMemberMax } from '../config/alliance';
import { sharedAllianceSize } from './mpReinforce';
import { powerTotals } from './power';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const JOIN_REQUEST_MS = DAY;

export interface AllianceJoinRequest {
  id: string; lord: string; alliance: string; at: number; expiresAt: number;
}
export interface AllianceJoinRequests {
  seq: number;
  pending: AllianceJoinRequest[];
  declined: { lord: string; alliance: string; at: number; status: 'declined' }[];
  /** SECRET timing memory for computer opponents. */
  sent?: Record<string, number>;
  previous?: Record<string, { alliance: string; at: number }>;
}
declare module './types' {
  interface GameState { allianceJoinRequests?: AllianceJoinRequests; }
}
export const joinRequestTrace: { current: null | ((e: { now: number; event: 'sent' | 'approved' | 'declined' | 'removed' | 'expired'; lord: string; alliance: string }) => void) } = { current: null };
const unit = (s: string) => routineHash(s) / 4294967296;
const store = (s: GameState): AllianceJoinRequests => s.allianceJoinRequests ??= { seq: 0, pending: [], declined: [] };

export function openAllianceSlots(s: GameState, key: string): number {
  if (!realAlliance(s, key)) return 0;
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai) return ai.members.length ? Math.max(0, aiAllianceCapacity(s, ai) - ai.members.length) : 0;
  const w = scoutWorld(s);
  if (w) {
    const al = w.alliances.find((a) => a.id === key);
    if (!al) return 0;
    const max = allianceMemberMax(w, al.id);
    const shared = sharedAllianceSize(w, al.id);
    return joinRequestHost(s, key) ? Math.max(0, max - shared) : 0;
  }
  if (s.multiplayer) {
    const a = relationAlliances(s).find((x) => x.key === key);
    return a ? Math.max(0, allianceMemberMax(s, key) - a.members.length) : 0;
  }
  const a = s.alliance;
  const t = s.towns.find((x) => x.owner === 'player');
  if (key !== 'player' || !a?.founded || !t || !(t.buildings.embassy ?? 0)) return 0;
  return Math.max(0, allianceMemberMax(s, 'player') - 1 - a.members.filter((m) => m !== 'player').length);
}

/** A human member who can receive an approved lord through the ordinary alliance joining path. */
function joinRequestHost(s: GameState, key: string, actor?: string): string | null {
  const w = scoutWorld(s);
  const al = w?.alliances.find((a) => a.id === key);
  if (!w || !al) return null;
  const first = actor ? Object.values(w.players).find((p) => p.ownerKey === stableLordId(s, actor) && p.allianceId === key) : undefined;
  const ids = [first?.userId, al.leaderId, ...al.members];
  for (const uid of ids) {
    if (!uid || !al.members.includes(uid)) continue;
    const host = w.players[uid];
    if (!host || host.allianceId !== key) continue;
    const a = privateAlliance(w, host);
    const t = s.towns.find((x) => x.id === host.townId);
    if (!a?.founded || !t || !(t.buildings.embassy ?? 0)) continue;
    const members = new Set(a.members);
    if (w.bound !== uid) {
      for (const m of al.members) {
        if (m === uid || !w.players[m]) continue;
        members.add(w.players[m].ownerKey);
        for (const bot of privateAlliance(w, w.players[m])?.members ?? []) if (!bot.startsWith('mp:')) members.add(bot);
      }
    }
    members.delete('player');
    if (members.size < allianceMemberMax(w, key) - 1) return host.ownerKey;
  }
  return null;
}

function valid(s: GameState, r: AllianceJoinRequest, now: number): boolean {
  return now < r.expiresAt && realAlliance(s, r.alliance)
    && s.towns.some((t) => stableLordId(s, t.owner) === r.lord)
    && !relationAllianceOf(s, r.lord);
}

export function cleanJoinRequests(s: GameState, now = s.lastTick): void {
  const d = s.allianceJoinRequests;
  if (!d) return;
  if (d.pending.length) {
    const keep: AllianceJoinRequest[] = [];
    for (const r of d.pending) {
      if (valid(s, r, now)) keep.push(r);
      else joinRequestTrace.current?.({ now, event: now >= r.expiresAt ? 'expired' : 'removed', lord: r.lord, alliance: r.alliance });
    }
    if (keep.length !== d.pending.length) d.pending = keep;
  }
  if (d.declined.some((x) => now - x.at >= 7 * DAY)) d.declined = d.declined.filter((x) => now - x.at < 7 * DAY);
}

export function sendJoinRequest(s: GameState, lord: string, alliance: string, now = s.lastTick): string | null {
  cleanJoinRequests(s, now);
  const id = stableLordId(s, lord);
  if (!s.towns.some((t) => stableLordId(s, t.owner) === id)) return 'Lord not found.';
  if (relationAllianceOf(s, id)) return 'You are already in an alliance.';
  if (!realAlliance(s, alliance)) return 'Alliance not found.';
  if (!s.bots.some((b) => b.id === id)) return 'You cannot request to join this alliance.';
  if (s.allianceJoinRequests?.pending.some((r) => r.lord === id)) return 'You already have a pending join request.';
  if (openAllianceSlots(s, alliance) <= 0) return 'This alliance has no open member slots.';
  const d = store(s);
  d.pending.push({ id: 'join_' + (++d.seq).toString(36), lord: id, alliance, at: now, expiresAt: now + JOIN_REQUEST_MS });
  joinRequestTrace.current?.({ now, event: 'sent', lord: id, alliance });
  return null;
}

export function visibleJoinRequests(s: GameState, now = s.lastTick): AllianceJoinRequest[] {
  const d = s.allianceJoinRequests;
  if (!d) return [];
  const mine = relationAllianceOf(s, 'player');
  if (!mine || !isRelationOfficer(s, 'player')) return [];
  return d.pending.filter((r) => r.alliance === mine && valid(s, r, now));
}

export function respondJoinRequest(s: GameState, actor: string, requestId: string, approve: boolean, now = s.lastTick): string | null {
  cleanJoinRequests(s, now);
  const mine = relationAllianceOf(s, actor);
  if (!mine || !isRelationOfficer(s, actor)) return 'Only the alliance leader or a General can answer join requests.';
  const d = s.allianceJoinRequests;
  const r = d?.pending.find((x) => x.id === requestId && x.alliance === mine);
  if (!d || !r) return null; // Expired, already answered, or the lord joined another alliance.
  if (approve) {
    if (openAllianceSlots(s, mine) <= 0) return 'Your alliance has no open member slots.';
    d.pending = d.pending.filter((x) => x.id !== r.id);
    const b = s.bots.find((x) => x.id === r.lord);
    const host = scoutWorld(s) && !s.kingdom?.aiAlliances.some((a) => a.id === mine) ? joinRequestHost(s, mine, actor) : actor;
    if (!b || !host || !joinDestinationForRequest(s, b, mine, host, now)) { d.pending.push(r); return 'This lord could not join. Check the alliance member limit.'; }
    joinRequestTrace.current?.({ now, event: 'approved', lord: r.lord, alliance: mine });
  } else {
    d.declined = d.declined.filter((x) => !(x.lord === r.lord && x.alliance === mine));
    d.declined.push({ lord: r.lord, alliance: mine, at: now, status: 'declined' });
    joinRequestTrace.current?.({ now, event: 'declined', lord: r.lord, alliance: mine });
  }
  d.pending = d.pending.filter((x) => x.id !== r.id);
  if (approve) cleanJoinRequests(s, now);
  return null;
}

export function projectJoinRequests(source: GameState, view: GameState): void {
  const d = source.allianceJoinRequests;
  if (!d) { delete view.allianceJoinRequests; return; }
  const mine = relationAllianceOf(source, 'player');
  const me = stableLordId(source, 'player');
  const officer = !!mine && isRelationOfficer(source, 'player');
  view.allianceJoinRequests = {
    seq: 0,
    pending: d.pending.filter((r) => valid(source, r, source.lastTick) && ((officer && r.alliance === mine) || r.lord === me)).map((r) => ({ ...r })),
    declined: d.declined.filter((r) => r.lord === me && source.lastTick - r.at < 2 * DAY).map((r) => ({ ...r })),
  };
}

function incidentsBy(s: GameState, lord: string, alliance: string, now: number): number {
  let n = 0;
  for (const c of s.diplomaticConflicts ?? []) {
    if (c.sundaySiege || now - c.at > 7 * DAY) continue;
    if (stableLordId(s, c.attacker) === lord && relationAllianceOf(s, c.defender) === alliance) n++;
  }
  for (const r of s.allianceWars?.relations ?? []) {
    if (!r.sides.includes(alliance)) continue;
    for (const i of r.incidents) if (now - i.at <= 7 * DAY && stableLordId(s, i.attacker) === lord) n++;
  }
  return n;
}

/** SECRET decision, using power, activity, proximity and incident history. */
export function joinRequestApprovalChance(s: GameState, r: AllianceJoinRequest, now = s.lastTick): number {
  const a = relationAlliances(s).find((x) => x.key === r.alliance);
  if (!a) return 0;
  const powers = powerTotals(s);
  const town = s.towns.find((t) => stableLordId(s, t.owner) === r.lord);
  const power = powers.get(r.lord) ?? (town ? powers.get(town.owner) : undefined) ?? 0;
  const others = a.members.map((m) => powers.get(m) ?? powers.get(m === stableLordId(s, 'player') ? 'player' : m) ?? 0);
  const average = others.length ? others.reduce((x, y) => x + y, 0) / others.length : 0;
  const ratio = power / Math.max(1, average);
  const distance = requesterDistance(s, r.lord, a);
  const near = Number.isFinite(distance) ? Math.max(0, 1 - distance / 4500) : 0;
  const incidents = incidentsBy(s, r.lord, a.key, now);
  const p = 0.30 + Math.max(-0.12, Math.min(0.25, (ratio - 0.5) * 0.25))
    + (lordIsActive(s, r.lord, now) ? 0.20 : -0.30) + 0.25 * near - 0.35 * incidents;
  return Math.max(0.02, Math.min(0.95, p));
}

/** Called on each actual login. Officers answer requests received before this login first. */
export function botJoinRequestLogin(s: GameState, b: BotMind, now: number): void {
  if (!s.kingdom || botInactive(b, now)) return;
  cleanJoinRequests(s, now);
  const mine = relationAllianceOf(s, b.id);
  if (mine) {
    const d = s.allianceJoinRequests;
    if (!d?.pending.length || !isRelationOfficer(s, b.id, mine)) return;
    for (const r of [...d.pending]) {
      if (r.alliance !== mine || r.at >= now) continue;
      cleanJoinRequests(s, now);
      if (!d.pending.some((x) => x.id === r.id)) continue;
      const chance = joinRequestApprovalChance(s, r, now);
      const approve = openAllianceSlots(s, mine) > 0 && unit(s.seed + ':join-answer:' + r.id + ':' + r.lord + ':' + r.at) < chance;
      const err = respondJoinRequest(s, b.id, r.id, approve, now);
      if (err) respondJoinRequest(s, b.id, r.id, false, now);
    }
    return;
  }
  if (!b.routine || now - s.createdAt < 2 * HOUR) return;
  if (s.allianceJoinRequests?.pending.some((r) => r.lord === b.id)) return;
  const d = s.allianceJoinRequests;
  const last = d?.sent?.[b.id];
  if (last !== undefined && now - last < (2 + unit(b.id + ':join-wait:' + last)) * DAY) return;
  const hour = routineDate(b.routine, now).getHours();
  if (routineIsSleeping(b.routine, now) || hour < 8 || hour >= 23) return;
  const persona = b.routine.persona;
  const odds = persona === 'casual' ? 0.03 : persona === 'regular' ? 0.05 : 0.07;
  const key = b.routine.key + ':join-request:' + now;
  if (unit(key) >= odds) return;

  const candidates: { a: RelationAlliance; weight: number }[] = [];
  let powers: Map<string, number> | null = null;
  for (const a of relationAlliances(s)) {
    if (openAllianceSlots(s, a.key) <= 0) continue;
    // Avoid piling unanswered requests onto one alliance.
    if ((d?.pending.filter((r) => r.alliance === a.key).length ?? 0) >= 2) continue;
    const previous = d?.previous?.[b.id];
    if (previous && previous.alliance === a.key && now - previous.at < 3 * DAY) continue;
    if (d?.declined.some((x) => x.lord === b.id && x.alliance === a.key && now - x.at < 3 * DAY)) continue;
    if (inviteGrudge(s, b.id, a.key, now) >= 0.4) continue;
    const incidents = incidentsBy(s, b.id, a.key, now);
    const distance = requesterDistance(s, b.id, a);
    if (distance > 4500) continue;
    const act = allianceActivity(s, a, now);
    if (act <= 0) continue;
    powers ??= powerTotals(s);
    const near = Math.max(0, 1 - distance / 4500);
    const size = a.members.reduce((n, m) => n + (powers!.get(m) ?? 0), 0);
    const own = powers.get(b.id) ?? 0;
    const weight = (0.15 + near) * (0.3 + act) * (size >= own ? 1.15 : 0.9) * (incidents ? 0.3 : 1);
    candidates.push({ a, weight });
  }
  if (!candidates.length) return;
  let pick = unit(key + ':target') * candidates.reduce((n, c) => n + c.weight, 0);
  let chosen = candidates[candidates.length - 1].a;
  for (const c of candidates) { pick -= c.weight; if (pick < 0) { chosen = c.a; break; } }
  if (sendJoinRequest(s, b.id, chosen.key, now) === null) {
    const data = store(s);
    (data.sent ??= {})[b.id] = now;
    (data.previous ??= {})[b.id] = { alliance: chosen.key, at: now };
  }
}


import { JOIN_REQUEST_HOOKS } from './botPlanHooks';
JOIN_REQUEST_HOOKS.joined = (s, owner) => {
  const d = s.allianceJoinRequests;
  if (!d) return;
  const id = stableLordId(s, owner);
  for (const r of d.pending) if (r.lord === id) joinRequestTrace.current?.({ now: s.lastTick, event: 'removed', lord: r.lord, alliance: r.alliance });
  d.pending = d.pending.filter((r) => r.lord !== id);
};
