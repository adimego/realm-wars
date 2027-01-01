import type { GameState } from './types';
import type { AiAlliance } from './kingdom';
import { humanAllianceWorld, publicHumanAlliances } from './humanAlliances';
import { lordPower } from './power';

/** Maximum number of Generals an alliance may have at once, in both Solo and Multiplayer. */
export const ALLIANCE_GENERAL_CAP = 2;
const HOUR = 3_600_000;
export type AllianceRank = 'Leader' | 'General' | 'Member';

interface RankContext {
  leader: string | null;
  members: string[];
  generals: string[];
  save: (generals: string[]) => void;
}

function localId(s: GameState, id: string): string {
  const w = humanAllianceWorld(s);
  const bound = w?.bound ? w.players[w.bound] : undefined;
  return bound && bound.ownerKey === id ? 'player' : id;
}
function stableId(s: GameState, id: string): string {
  const w = humanAllianceWorld(s);
  const bound = w?.bound ? w.players[w.bound] : undefined;
  return bound && id === 'player' ? bound.ownerKey : id;
}

function aiLeader(s: GameState, ai: AiAlliance): string | null {
  if (ai.founder && ai.members.includes(ai.founder)) return ai.founder;
  const towns = ai.members.map((id) => s.towns.find((t) => t.owner === id)).filter((t) => !!t);
  towns.sort((a, b) => b.buildings.castle - a.buildings.castle || a.name.localeCompare(b.name));
  return towns[0]?.owner ?? ai.members[0] ?? null;
}

function context(s: GameState, key: string | null | undefined): RankContext | null {
  if (!key) return null;
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai) {
    const leader = aiLeader(s, ai);
    return {
      leader, members: ai.members,
      generals: (ai.generals ?? []).filter((id) => id !== leader && ai.members.includes(id)),
      save: (g) => { ai.generals = g; },
    };
  }
  if (s.multiplayer) {
    const w = humanAllianceWorld(s);
    if (w) {
      const bound = w.bound ? w.players[w.bound] : undefined;
      const id = key === 'player' ? bound?.allianceId : key;
      const al = id ? w.alliances.find((a) => a.id === id) : undefined;
      if (al) {
        const pub = publicHumanAlliances(w).find((a) => a.id === al.id)!;
        const leader = localId(s, pub.leader);
        const members = pub.members.map((m) => localId(s, m));
        return {
          leader, members,
          generals: (al.generals ?? []).map((m) => localId(s, m)).filter((m) => m !== leader && members.includes(m)),
          save: (g) => { al.generals = g.map((m) => stableId(s, m)); },
        };
      }
    } else {
      const id = key === 'player' ? s.mpAllianceId : key;
      const al = (s.mpAlliances ?? []).find((a) => a.id === id);
      if (al) {
        const members = al.members.filter((m) => s.towns.some((t) => t.owner === m));
        // Projected alliances already map the viewer to 'player'.
        if (key === 'player') {
          const leader = s.mpIsAllianceLeader === false ? al.leader : 'player';
          return { leader, members: ['player', ...(s.alliance?.members ?? [])], generals: [...(al.generals ?? [])], save: (g) => { al.generals = g; } };
        }
        return { leader: al.leader, members, generals: (al.generals ?? []).filter((m) => al.members.includes(m)), save: (g) => { al.generals = g; } };
      }
    }
  }
  if (key === 'player' && s.alliance?.founded) {
    const a = s.alliance;
    return {
      leader: 'player', members: ['player', ...a.members],
      generals: (a.generals ?? []).filter((m) => m !== 'player' && a.members.includes(m)),
      save: (g) => { a.generals = g; },
    };
  }
  return null;
}

/** Alliance key as seen by the current lord. */
function keyOf(s: GameState, owner: string): string | null {
  if (owner === 'player') return s.alliance?.founded || humanAllianceWorld(s)?.players[humanAllianceWorld(s)?.bound ?? '']?.allianceId ? 'player' : null;
  const ownShared = s.multiplayer ? context(s, 'player') : null;
  if (ownShared?.members.includes(owner)) return 'player';
  if (s.alliance?.founded && s.alliance.members.includes(owner)) return 'player';
  const ai = s.kingdom?.aiAlliances.find((a) => a.members.includes(owner));
  if (ai) return ai.id;
  if (s.multiplayer) {
    const w = humanAllianceWorld(s);
    const list = w ? publicHumanAlliances(w) : s.mpAlliances ?? [];
    const al = list.find((a) => a.members.some((m) => localId(s, m) === owner));
    if (al) return al.id;
  }
  return null;
}

export function allianceGenerals(s: GameState, key: string | null | undefined): string[] {
  return context(s, key)?.generals ?? [];
}

export function allianceRank(s: GameState, owner: string, key: string | null | undefined = keyOf(s, owner)): AllianceRank {
  const c = context(s, key);
  if (!c) return 'Member';
  if (c.leader === owner) return 'Leader';
  return c.generals.includes(owner) ? 'General' : 'Member';
}

export function setAllianceGeneral(s: GameState, actor: string, member: string, promote: boolean): string | null {
  if (typeof member !== 'string' || typeof promote !== 'boolean') return 'Invalid alliance rank change.';
  const c = context(s, keyOf(s, actor));
  if (!c) return 'You are not in an alliance.';
  if (c.leader !== actor) return 'Only the alliance leader can promote or demote Generals.';
  if (member === c.leader) return 'The alliance leader cannot be made a General.';
  if (!c.members.includes(member)) return 'That lord is not in your alliance.';
  const current = c.generals.includes(member);
  if (promote) {
    if (current) return 'That lord is already a General.';
    if (c.generals.length >= ALLIANCE_GENERAL_CAP) return 'An alliance can have at most ' + ALLIANCE_GENERAL_CAP + ' Generals. Demote a General first.';
    c.save([...c.generals, member]);
  } else {
    if (!current) return 'That lord is not a General.';
    c.save(c.generals.filter((m) => m !== member));
  }
  return null;
}

/** Human members of a shared Multiplayer alliance need the leader or General rank to build. */
export function allianceBuildBlock(s: GameState, actor: string): string | null {
  if (!s.multiplayer) return null;
  const w = humanAllianceWorld(s);
  const human = actor === 'player' || actor.startsWith('mp:');
  if (!human) return null;
  const key = keyOf(s, actor);
  if (!key) return null;
  let shared = key.startsWith('mpa_');
  if (key === 'player') {
    const bound = w?.bound ? w.players[w.bound] : undefined;
    shared = w ? !!bound?.allianceId : !!s.mpAllianceId;
  }
  if (!shared) return null;
  const rank = allianceRank(s, actor, key);
  return rank === 'Leader' || rank === 'General' ? null : 'Only the alliance leader or a General can construct alliance buildings.';
}

export function canManageAllianceDevelopment(s: GameState, actor = 'player'): boolean {
  if (!s.multiplayer) return true;
  const rank = allianceRank(s, actor);
  if (rank === 'Leader' || rank === 'General') return true;
  return allianceBuildBlock(s, actor) === null;
}

/** Remove a rank when a member leaves, so rejoining does not restore it. */
export function clearAllianceGeneral(s: GameState, member: string): void {
  if (s.alliance?.generals) {
    s.alliance.generals = s.alliance.generals.filter((m) => m !== member);
  }
  const w = humanAllianceWorld(s);
  if (!w) return;
  const stable = stableId(s, member);
  const bound = w.bound ? w.players[w.bound] : undefined;
  for (const al of w.alliances) {
    if (al.generals && (al.id === bound?.allianceId || !bound)) al.generals = al.generals.filter((m) => m !== stable);
  }
}

function roll(id: string, now: number, salt: number): number {
  let h = 2166136261 ^ salt;
  const text = id + ':' + Math.floor(now);
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Computer-led alliances consider promoting one active, strong member after a delay. */
export function processBotGenerals(s: GameState, now: number, awake: (s: GameState, id: string, now: number) => boolean): void {
  for (const al of s.multiplayer ? humanAllianceWorld(s)?.alliances ?? [] : []) {
    if (!al.generals?.length) continue;
    const pub = publicHumanAlliances(humanAllianceWorld(s)!).find((a) => a.id === al.id);
    const members = new Set((pub?.members ?? []).map((m) => stableId(s, m)));
    const leader = pub ? stableId(s, pub.leader) : '';
    const keep = al.generals.filter((m) => m !== leader && members.has(m));
    if (keep.length !== al.generals.length) al.generals = keep;
  }
  if (!s.multiplayer && s.alliance?.generals) {
    const a = s.alliance;
    const keep = a.founded ? a.generals!.filter((m) => a.members.includes(m)) : [];
    if (keep.length !== a.generals!.length) a.generals = keep;
  }
  for (const ai of s.kingdom?.aiAlliances ?? []) {
    const leader = aiLeader(s, ai);
    if (ai.generals) {
      const keep = ai.generals.filter((m) => m !== leader && ai.members.includes(m));
      if (keep.length !== ai.generals.length) ai.generals = keep;
    }
    if (!ai.generalSince) ai.generalSince = {};
    for (const m of Object.keys(ai.generalSince)) if (!ai.members.includes(m)) delete ai.generalSince[m];
    for (const m of ai.members) if (ai.generalSince[m] === undefined) ai.generalSince[m] = now;

    if (ai.nextGeneralAt === undefined) {
      ai.nextGeneralAt = now + (2 + roll(ai.id, now, 1) * 4) * HOUR;
      continue;
    }
    if (now < ai.nextGeneralAt) continue;
    if (!leader || !awake(s, leader, now)) continue;
    ai.nextGeneralAt = now + (3 + roll(ai.id, now, 2) * 5) * HOUR;
    if (ai.members.length < 3 || (ai.generals?.length ?? 0) >= ALLIANCE_GENERAL_CAP) continue;
    if (roll(ai.id, now, 3) >= 0.6) continue;

    const candidates = ai.members.filter((m) => {
      if (m === leader || ai.generals?.includes(m)) return false;
      if (now - (ai.generalSince![m] ?? now) < HOUR) return false;
      if (!s.towns.some((t) => t.owner === m)) return false;
      const b = s.bots.find((x) => x.id === m);
      if (!b) return false;
      const marching = s.marches.some((x) => x.owner === m);
      return marching || awake(s, m, now) || (b.lastActionAt > 0 && now - b.lastActionAt <= 6 * HOUR);
    }).map((m) => ({ id: m, power: lordPower(s, m) })).sort((a, b) => b.power - a.power || a.id.localeCompare(b.id));
    if (!candidates.length) continue;
    // Usually choose the strongest active lord, occasionally the next strongest.
    const r = roll(ai.id, now, 4);
    const varied = (ai.generals?.length ?? 0) > 0 && r >= 0.75;
    const pick = candidates[candidates.length > 1 && varied ? 1 : 0];
    ai.generals = [...(ai.generals ?? []), pick.id];
  }
}

/** When an existing leader is replaced by a General, the new leader no longer occupies a General slot. */
export function allianceDevelopmentActor(s: GameState, key: string, fallback: string | undefined): string | undefined {
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (!ai?.generals?.length) return fallback;
  const leader = aiLeader(s, ai);
  const generals = ai.generals.filter((m) => m !== leader && ai.members.includes(m) && s.bots.some((b) => b.id === m));
  if (!generals.length) return fallback;
  const actors = leader && s.bots.some((b) => b.id === leader) ? [leader, ...generals] : generals;
  return actors[Math.floor(roll(ai.id, s.lastTick, 5) * actors.length)] ?? fallback;
}
