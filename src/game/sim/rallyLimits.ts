import type { GameState } from './types';
import type { AllianceState } from './allianceTypes';
import type { MultiplayerWorld } from './multiplayer';

let scoutWorld: (s: GameState) => MultiplayerWorld | undefined = () => undefined;
export function setRallyWorldLookup(lookup: typeof scoutWorld): void { scoutWorld = lookup; }
const stableOwner = (w: MultiplayerWorld, owner: string) =>
  owner === 'player' && w.bound && w.players[w.bound] ? w.players[w.bound].ownerKey : owner;

/** Whether this lord leads a rally that is gathering or still on its way to the target. Joining another lord's rally does not count. */
export function leadsActiveRally(s: GameState, owner: string): boolean {
  const w = scoutWorld(s);
  const key = w ? stableOwner(w, owner) : owner;
  const same = (id: string) => (w ? stableOwner(w, id) : id) === key;
  const ongoing = (id: string | null) => !!id && s.marches.some((m) => m.id === id && m.phase !== 'returning');

  for (const m of s.marches) {
    if (m.phase === 'returning' || !same(m.owner)) continue;
    if (m.allianceRole === 'rally' || m.allianceRole === 'alliedRally' || m.allianceRole === 'counterRally') return true;
    // Territory armies become rallies when another member joins; these have no separate rally record.
    if (!m.allianceRole && m.targetType === 'territory' && m.kind === 'attack' && (m.label === 'Rally' || !!m.rallyAllies?.length)) return true;
  }
  for (const siege of s.sieges ?? []) {
    if (siege.rallyAllies && same(siege.attacker)) return true;
  }

  const recordsActive = (a: AllianceState | null | undefined, ownHuman: boolean, norm: (id: string) => string): boolean => {
    if (!a) return false;
    if (ownHuman) for (const r of a.rallies ?? []) {
      if (r.phase === 'prep' || (r.phase === 'marching' && ongoing(r.marchId))) return true;
    }
    for (const r of [...(a.alliedRallies ?? []), ...(a.counterRallies ?? [])]) {
      if (norm(r.leaderId) !== key) continue;
      if (r.phase === 'prep' || (r.phase === 'marching' && ongoing(r.marchId))) return true;
    }
    return false;
  };

  if (w) {
    const seen = new Set<AllianceState>();
    for (const p of Object.values(w.players)) {
      const bound = w.bound === p.userId;
      const a = bound ? s.alliance : p.alliance;
      if (!a) continue;
      seen.add(a);
      const norm = (id: string) => id === 'player' && bound ? p.ownerKey : id;
      if (recordsActive(a, p.ownerKey === key, norm)) return true;
    }
    if (!w.bound && s.alliance && !seen.has(s.alliance)) {
      if (recordsActive(s.alliance, owner === 'player', (id) => id)) return true;
    }
    return false;
  }
  return recordsActive(s.alliance, owner === 'player', (id) => id);
}

export function rallyLimitReason(s: GameState, owner: string): string | null {
  if (!leadsActiveRally(s, owner)) return null;
  return owner === 'player'
    ? 'You are already leading a rally. You can lead only one active rally at a time; wait until it attacks or cancel it while it is gathering.'
    : 'This lord is already leading a rally. Each lord can lead only one active rally at a time.';
}
