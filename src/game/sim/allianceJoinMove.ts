import type { GameState, Town } from './types';
import { humanAllianceWorld } from './humanAlliances';

const MIN = 60_000;
/** The welcome move expires 24 hours after joining. */
export const JOIN_MOVE_WINDOW_MS = 24 * 60 * MIN;
/** A lord can receive one welcome move every 3 days, whichever alliance they join. */
export const JOIN_MOVE_COOLDOWN_MS = 3 * 24 * 60 * MIN;

export interface AllianceJoinMove {
  alliance: string;
  grantedAt: number;
  expiresAt: number;
  available: boolean;
}

declare module './types' {
  interface Town {
    allianceJoinMove?: AllianceJoinMove;
  }
}

/** Stable identity of the alliance a lord currently belongs to. */
export function joinMoveAlliance(s: GameState, owner: string): string | null {
  if (!s.multiplayer) {
    if (s.alliance?.founded && (owner === 'player' || s.alliance.members.includes(owner))) return 'alliance:solo';
    const ai = s.kingdom?.aiAlliances.find((a) => a.members.includes(owner));
    return ai ? 'alliance:' + ai.id : null;
  }
  const w = humanAllianceWorld(s);
  if (w) {
    const id = owner === 'player' ? (w.bound ? w.players[w.bound]?.ownerKey : null) : owner;
    if (!id) return null;
    for (const al of w.alliances) {
      for (const uid of al.members) {
        const p = w.players[uid];
        if (!p || p.allianceId !== al.id) continue;
        if (p.ownerKey === id) return 'alliance:' + al.id;
        const a = w.bound === uid ? w.state.alliance : p.alliance;
        if (a?.members?.includes(id)) return 'alliance:' + al.id;
      }
    }
  } else {
    if (owner === 'player') return s.mpAllianceId ? 'alliance:' + s.mpAllianceId : null;
    for (const al of s.mpAlliances ?? []) if (al.members.includes(owner)) return 'alliance:' + al.id;
    if (s.mpAllianceId && s.alliance?.founded && s.alliance.members.includes(owner)) return 'alliance:' + s.mpAllianceId;
  }
  const ai = s.kingdom?.aiAlliances.find((a) => a.members.includes(owner));
  return ai ? 'alliance:' + ai.id : null;
}

export function cancelJoinMove(s: GameState, owner: string): void {
  const t = s.towns.find((x) => x.owner === owner);
  if (t?.allianceJoinMove) t.allianceJoinMove.available = false;
}

/** Called only when a lord successfully joins an existing alliance. */
export function grantJoinMove(s: GameState, owner: string, now: number): boolean {
  const t: Town | undefined = s.towns.find((x) => x.owner === owner);
  const alliance = joinMoveAlliance(s, owner);
  if (!t || !alliance) return false;
  const prev = t.allianceJoinMove;
  if (prev && now < prev.grantedAt + JOIN_MOVE_COOLDOWN_MS) {
    prev.available = false;
    return false;
  }
  t.allianceJoinMove = { alliance, grantedAt: now, expiresAt: now + JOIN_MOVE_WINDOW_MS, available: true };
  return true;
}

export function activeJoinMove(s: GameState, owner: string, now: number): AllianceJoinMove | null {
  const t = s.towns.find((x) => x.owner === owner);
  const m = t?.allianceJoinMove;
  if (!m || !m.available || now >= m.expiresAt) return null;
  return joinMoveAlliance(s, owner) === m.alliance ? m : null;
}

export function joinMoveTimeLeft(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / MIN));
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (mins === 1440) return '24h';
  if (d > 0) return d + 'd' + (h ? ' ' + h + 'h' : '');
  if (h > 0) return h + 'h' + (m ? ' ' + m + 'm' : '');
  return m + 'm';
}

/** Leaving or changing alliances ends an unused welcome move; the cooldown remains. */
export function reconcileJoinMoves(s: GameState, now = s.lastTick): void {
  for (const t of s.towns) {
    const m = t.allianceJoinMove;
    if (!m) continue;
    if (now >= m.grantedAt + JOIN_MOVE_COOLDOWN_MS) { delete t.allianceJoinMove; continue; }
    if (m.available && (now >= m.expiresAt || joinMoveAlliance(s, t.owner) !== m.alliance)) m.available = false;
  }
}
