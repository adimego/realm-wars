// Multiplayer helpers that connect shared human alliances inside the engine.
import type { GameState, March, Troops } from './types';
import type { HeroId } from '../config/heroes';
import type { AlliedRally } from './allianceTypes';
import { scoutWorld, switchScoutPerspective, humanByOwner, sameMpAlliance, privateAlliance, stableOwner } from './multiplayerScout';
import type { MultiplayerWorld } from './multiplayer';
import { UNIT_IDS } from '../config/units';
import { rallyRoom, rallyJoinCapacityError, splitEmbassyTroops } from './embassy';

function copyT(t: Troops): Troops { const o: Troops = {}; for (const u of UNIT_IDS) if (t[u]) o[u] = t[u]; return o; }
function addT(a: Troops, b: Troops) { for (const u of UNIT_IDS) if (b[u]) a[u] = (a[u] ?? 0) + b[u]!; }

/** Find the human ally (other than the bound lord) whose own rally has this id. */
export function humanRallyLeader(s: GameState, rallyId: string): string | null {
  const w = scoutWorld(s);
  if (!w || !w.bound) return null;
  const me = w.players[w.bound];
  for (const p of Object.values(w.players)) {
    if (p.userId === w.bound || !sameMpAlliance(w, me, p)) continue;
    const a = privateAlliance(w, p);
    if (a?.rallies?.some((r) => r.id === rallyId)) return p.userId;
  }
  return null;
}

/**
 * A human ally's contingent reached a rally led by another human. The rally lives in the leader's private alliance,
 * so it is updated from the leader's perspective. Returns true when handled.
 */
export function arriveHumanAllyRallyJoin(s: GameState, m: March, now: number): boolean {
  const w = scoutWorld(s);
  if (!w || !m.rallyId) return false;
  const leaderId = humanRallyLeader(s, m.rallyId);
  if (!leaderId) return false;
  const joiner = stableOwner(w, m.owner);
  const previous = w.bound ?? null;
  s.marches = s.marches.filter((x) => x.id !== m.id);
  switchScoutPerspective(s, leaderId);
  try {
    const r = s.alliance?.rallies.find((x) => x.id === m.rallyId);
    const p = s.towns.find((t) => t.owner === 'player');
    if (r && r.phase === 'prep' && p) {
      const [accepted, overflow] = splitEmbassyTroops(m.troops, rallyRoom(s, r, 'player', false));
      if (Object.values(overflow).some((n) => (n ?? 0) > 0)) {
        sendBack(s, joiner, p, overflow, now);
        if (!Object.values(accepted).some((n) => (n ?? 0) > 0)) {
          if (m.heroId) {
            const back = s.marches[s.marches.length - 1];
            if (back) back.heroId = m.heroId;
          }
          return true;
        }
      }
      const ex = r.joined.find((j) => j.owner === joiner);
      if (ex) addT(ex.troops, accepted);
      else r.joined.push({ owner: joiner, troops: copyT(accepted), heroId: m.heroId });
      const name = s.towns.find((t) => t.owner === joiner)?.name ?? 'An ally';
      s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: name + ' joined your rally', lines: ['Your ally ' + name + ' joined the rally gathering at your castle.'] });
    } else {
      sendBack(s, joiner, p ?? { x: m.tx, y: m.ty }, m.troops, now);
    }
  } finally {
    switchScoutPerspective(s, previous);
  }
  return true;
}

function sendBack(s: GameState, owner: string, from: { x: number; y: number }, troops: Troops, now: number) {
  const home = s.towns.find((t) => t.owner === owner);
  if (!home) return;
  s.marches.push({
    id: 'x' + (s.nextId++).toString(36), owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
    sx: from.x, sy: from.y, tx: home.x, ty: home.y, departAt: now, arriveAt: now + 60_000, troops: copyT(troops), heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: 'Rally contingent returning',
  });
}

export type { MultiplayerWorld };
export { humanByOwner };

/** Join a rally led by a human ally: march a contingent to the leader's castle as a rally joiner. */
export function joinHumanAllyRally(s: GameState, rallyId: string, leaderId: string, troops: Troops, heroId: HeroId | null, now: number, start: (s: GameState, targetId: string, troops: Troops, heroId: HeroId | null, now: number) => string | null, heroBusy: (s: GameState, heroId: HeroId) => boolean): string | null {
  const w = scoutWorld(s);
  const leader = w?.players[leaderId];
  if (!w || !leader) return 'That rally is no longer gathering.';
  const r = privateAlliance(w, leader)?.rallies?.find((x) => x.id === rallyId);
  if (!r || r.phase !== 'prep' || now >= r.departsAt) return 'That rally has already departed.';
  const me = w.bound ? w.players[w.bound] : undefined;
  if (r.joined.some((j) => j.owner === 'player' || (me && j.owner === me.ownerKey))) return 'You already joined this rally.';
  if (s.marches.some((m) => m.owner === 'player' && m.phase === 'outbound' && (m.allianceRole === 'rallyJoin' || m.allianceRole === 'alliedRallyJoin') && m.rallyId === rallyId)) return 'Your contingent is already marching to this rally.';
  const lt = s.towns.find((t) => t.owner === leader.ownerKey);
  if (!lt) return 'That rally is no longer gathering.';
  let total = 0;
  const home = s.towns.find((t) => t.owner === 'player')!;
  for (const [u, n] of Object.entries(troops)) {
    if (!(UNIT_IDS as readonly string[]).includes(u) || typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return 'Troop counts must be whole numbers.';
    if (n > (home.troops[u as keyof Troops] ?? 0)) return 'Not enough troops in your castle garrison.';
    total += n;
  }
  if (total <= 0) return 'Choose at least one troop.';
  const full = rallyJoinCapacityError(s, r, leader.ownerKey, troops);
  if (full) return full;
  if (heroId && heroBusy(s, heroId)) return 'That hero is already marching.';
  const previous = new Set(s.marches.map((m) => m.id));
  const err = start(s, lt.id, troops, heroId, now);
  if (err) return err;
  const m = s.marches.find((x) => !previous.has(x.id) && x.owner === 'player' && x.kind === 'reinforce');
  if (m) { m.allianceRole = 'rallyJoin'; m.rallyId = rallyId; m.label = 'Joining Allied Rally'; }
  s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: 'Joining Allied Rally', lines: ['Your contingent is marching to ' + lt.name + "'s castle to join the rally."] });
  return null;
}

/** Projection: rallies led by human allies appear as allied rallies the viewer can join. */
export function humanAllyRalliesFor(w: MultiplayerWorld, userId: string): AlliedRally[] {
  const me = w.players[userId];
  const al = me?.allianceId ? w.alliances.find((x) => x.id === me.allianceId) : undefined;
  if (!al || !al.members.includes(userId)) return [];
  const out: AlliedRally[] = [];
  for (const m of al.members) {
    if (m === userId || !w.players[m]) continue;
    const p = w.players[m];
    const rallies = (w.bound === m ? w.state.alliance : p.alliance)?.rallies ?? [];
    for (const r of rallies) {
      out.push({
        id: r.id, leaderId: p.ownerKey, targetId: r.targetId, targetType: r.targetType, startedAt: r.startedAt, departsAt: r.departsAt,
        troops: copyT(r.troops), heroId: r.heroId, joined: r.joined.map((j) => ({ ...j, owner: j.owner === me.ownerKey ? 'player' : j.owner, troops: copyT(j.troops) })),
        handled: [], phase: r.phase, marchId: null,
      });
    }
    // Bot-led rallies belong to the whole alliance, whichever human's private data stores them.
    const map = (v: string) => v === 'player' ? p.ownerKey
      : v === me.ownerKey ? 'player'
      : v === 'town_player' ? p.townId
      : v === me.townId ? 'town_player' : v;
    for (const r of (w.bound === m ? w.state.alliance : p.alliance)?.alliedRallies ?? []) {
      if (out.some((x) => x.id === r.id)) continue;
      out.push({
        id: r.id, leaderId: map(r.leaderId), targetId: map(r.targetId), targetType: r.targetType,
        startedAt: r.startedAt, departsAt: r.departsAt, troops: copyT(r.troops), heroId: r.heroId,
        joined: r.joined.map((j) => ({ ...j, owner: map(j.owner), troops: copyT(j.troops) })),
        handled: [], phase: r.phase, marchId: r.marchId,
      });
    }
  }
  return out;
}

/** The allied human whose private data stores a bot-led rally. */
export function sharedBotRallyHolder(s: GameState, rallyId: string): string | null {
  const w = scoutWorld(s);
  if (!w || !w.bound) return null;
  const me = w.players[w.bound];
  for (const p of Object.values(w.players)) {
    if (p.userId === w.bound || !sameMpAlliance(w, me, p)) continue;
    if (privateAlliance(w, p)?.alliedRallies?.some((r) => r.id === rallyId)) return p.userId;
  }
  return null;
}

/** Locate the canonical record when a contingent arrives, including when its owner has left the alliance. */
export function storedAlliedRallyHolder(s: GameState, rallyId: string): string | null {
  const shared = sharedBotRallyHolder(s, rallyId);
  if (shared) return shared;
  const w = scoutWorld(s);
  if (!w) return null;
  for (const p of Object.values(w.players)) {
    if (p.userId !== w.bound && privateAlliance(w, p)?.alliedRallies?.some((r) => r.id === rallyId)) return p.userId;
  }
  return null;
}
