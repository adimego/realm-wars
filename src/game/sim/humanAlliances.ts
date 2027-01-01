// Public membership of every player-founded Multiplayer alliance, independent of the current viewer or online status.
import type { GameState } from './types';

export interface PublicHumanAlliance {
  id: string;
  name: string;
  tag: string;
  leader: string;
  members: string[];
  generals?: string[];
}

declare module './types' {
  interface GameState {
    /** Multiplayer projection only: public names and members of player-founded alliances. */
    mpAlliances?: PublicHumanAlliance[];
  }
}

interface WorldLike {
  bound?: string | null;
  players: Record<string, { userId: string; ownerKey: string; allianceId: string | null; alliance?: { members?: string[] } }>;
  alliances: { id: string; name: string; tag: string; leaderId: string; members: string[]; generals?: string[] }[];
  state: GameState;
  host?: { alliance?: unknown } | null;
}
const worlds = new WeakMap<GameState, WorldLike>();

export function attachHumanAlliances(w: WorldLike): void { worlds.set(w.state, w); }

/** The Multiplayer world attached to this shared state, if the server attached it. */
export function humanAllianceWorld(s: GameState): WorldLike | undefined { return worlds.get(s); }

export function publicHumanAlliances(w: WorldLike): PublicHumanAlliance[] {
  const out: PublicHumanAlliance[] = [];
  for (const al of w.alliances) {
    const members: string[] = [];
    for (const uid of al.members) {
      const p = w.players[uid];
      if (!p || p.allianceId !== al.id) continue;
      members.push(p.ownerKey);
    }
    for (const uid of al.members) {
      const p = w.players[uid];
      if (!p || p.allianceId !== al.id) continue;
      const a = w.bound === uid ? w.state.alliance : p.alliance;
      for (const m of a?.members ?? []) {
        if (m !== 'player' && !m.startsWith('mp:') && !members.includes(m)) members.push(m);
      }
    }
    const pub: PublicHumanAlliance = { id: al.id, name: al.name, tag: al.tag, leader: w.players[al.leaderId]?.ownerKey ?? members[0] ?? '', members };
    if (al.generals) pub.generals = al.generals.filter((m) => members.includes(m) && m !== pub.leader);
    out.push(pub);
  }
  return out;
}

/** Find the first human alliance containing a lord without building public alliance lists. */
export function humanAllianceContaining(s: GameState, lord: string): string | undefined {
  const w = worlds.get(s);
  if (!w) return (s.mpAlliances ?? []).find((a) => a.members.includes(lord))?.id;
  for (const al of w.alliances) {
    for (const uid of al.members) {
      const p = w.players[uid];
      if (p && p.allianceId === al.id && p.ownerKey === lord) return al.id;
    }
    if (lord !== 'player' && !lord.startsWith('mp:')) {
      for (const uid of al.members) {
        const p = w.players[uid];
        if (!p || p.allianceId !== al.id) continue;
        const a = w.bound === uid ? w.state.alliance : p.alliance;
        if (a?.members?.includes(lord)) return al.id;
      }
    }
  }
  return undefined;
}

/** Alliance of a non-viewer Multiplayer lord. Avoid allocating: called very frequently by the simulation. */
export function humanAllianceKeyOf(s: GameState, owner: string): string | null {
  if (!s.multiplayer) return null;
  const w = worlds.get(s);
  if (w) {
    const human = owner.startsWith('mp:');
    for (const al of w.alliances) {
      for (const uid of al.members) {
        const p = w.players[uid];
        if (!p || p.allianceId !== al.id) continue;
        if (human) {
          if (p.ownerKey === owner) return w.bound === uid || (w.bound && sharedOf(w, w.bound) === al.id) ? 'player' : al.id;
        } else {
          const a = w.bound === uid ? w.state.alliance : p.alliance;
          if (a?.members?.includes(owner)) return w.bound && sharedOf(w, w.bound) === al.id ? 'player' : al.id;
        }
      }
    }
    return null;
  }
  if (s.mpAlliances) {
    for (const al of s.mpAlliances) if (al.members.includes(owner)) return s.mpAllianceId === al.id ? 'player' : al.id;
  }
  return null;
}

function sharedOf(w: WorldLike, uid: string): string | null {
  const p = w.players[uid];
  if (!p?.allianceId) return null;
  const al = w.alliances.find((a) => a.id === p.allianceId);
  return al && al.members.includes(uid) ? al.id : null;
}

export function humanAllianceByKey(s: GameState, key: string | null | undefined): PublicHumanAlliance | undefined {
  if (!s.multiplayer || !key || !key.startsWith('mpa_')) return undefined;
  const w = worlds.get(s);
  if (w) return publicHumanAlliances(w).find((a) => a.id === key);
  return s.mpAlliances?.find((a) => a.id === key);
}

export function allHumanAllianceKeys(s: GameState): string[] {
  if (!s.multiplayer) return [];
  const list = worlds.has(s) ? publicHumanAlliances(worlds.get(s)!) : s.mpAlliances ?? [];
  const w = worlds.get(s);
  const mine = w ? (w.bound ? sharedOf(w, w.bound) : null) : s.mpAllianceId;
  return list.filter((a) => a.id !== mine).map((a) => a.id);
}

/** A lord belongs to a real alliance (not merely holding land as an individual). */
export function isAllianceKey(s: GameState, key: string | null | undefined): boolean {
  if (!key) return false;
  if (key === 'player') return !!s.alliance?.founded;
  if (s.kingdom?.aiAlliances.some((a) => a.id === key)) return true;
  if (!s.multiplayer || !key.startsWith('mpa_')) return false;
  const w = worlds.get(s);
  return w ? w.alliances.some((a) => a.id === key) : !!s.mpAlliances?.some((a) => a.id === key);
}

/** Remove cancelled rally records everywhere, so their contingents cannot be returned twice. */
export function cancelMarchedRally(s: GameState, marchId: string): void {
  const alliances: unknown[] = [s.alliance];
  const w = worlds.get(s);
  if (w) {
    alliances.push(w.host?.alliance);
    for (const p of Object.values(w.players)) alliances.push(p.alliance);
  }
  for (const raw of alliances) {
    if (!raw) continue;
    const a = raw as Record<string, unknown>;
    for (const key of ['rallies', 'alliedRallies', 'counterRallies']) {
      const list = a[key];
      if (!Array.isArray(list)) continue;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i] && list[i].phase === 'marching' && list[i].marchId === marchId) list.splice(i, 1);
      }
    }
  }
}
