// Lightweight, read-only view of the server world used to produce the same redacted alerts for push notifications.
import type { MultiplayerWorld, HumanPlayerRecord } from './multiplayer';
import type { GameState } from './types';
import { deriveWarAlerts, type WarAlert, type ExtraAllianceRallies } from './allianceWarAlerts';

export function multiplayerWarAlerts(w: MultiplayerWorld, userId: string): WarAlert[] {
  const p = w.players[userId];
  if (!p) return [];
  const s = w.state;
  const shared = p.allianceId ? w.alliances.find((a) => a.id === p.allianceId && a.members.includes(userId)) : undefined;
  const priv = (q: HumanPlayerRecord) => w.bound === q.userId ? s.alliance : q.alliance;
  const own = priv(p);
  if (!own || (!own.founded && !shared)) return [];

  const mapper = (source: HumanPlayerRecord | undefined) => (value: string): string => {
    let v = value;
    if (source) {
      if (v === 'player') v = source.ownerKey;
      else if (v === 'town_player') v = source.townId;
    }
    return v === p.ownerKey ? 'player' : v === p.townId ? 'town_player' : v;
  };
  const bound = w.bound ? w.players[w.bound] : undefined;
  const sharedMap = mapper(bound);
  const ownMap = mapper(w.bound === userId ? p : undefined);

  const members = new Set<string>();
  for (const m of own.members ?? []) members.add(ownMap(m));
  const extra: ExtraAllianceRallies[] = [];
  const territoryKeys = new Set<string>([p.ownerKey]);
  if (shared) {
    territoryKeys.add(shared.id);
    for (const uid of shared.members) {
      if (uid === userId) continue;
      const q = w.players[uid];
      if (!q || q.allianceId !== shared.id) continue;
      members.add(q.ownerKey);
      territoryKeys.add(q.ownerKey);
      const a = priv(q);
      if (!a) continue;
      const map = mapper(w.bound === uid ? q : undefined);
      for (const m of a.members ?? []) {
        const id = map(m);
        if (!id.startsWith('mp:')) members.add(id);
      }
      extra.push({ leader: q.ownerKey, rallies: a.rallies, alliedRallies: a.alliedRallies, id: map });
    }
  }
  members.delete('player');

  const hold = <T extends { owner: string | null }>(x: T): T => x.owner ? { ...x, owner: sharedMap(x.owner) } : x;
  const rallyMap = <R extends { targetId: string; joined: { owner: string }[] }>(r: R): R => ({
    ...r, targetId: ownMap(r.targetId), joined: r.joined.map((j) => ({ ...j, owner: ownMap(j.owner) })),
  });
  const view = {
    multiplayer: true,
    lastTick: s.lastTick,
    mpAllianceId: shared?.id ?? null,
    alliance: {
      ...own, founded: true, members: [...members],
      rallies: (own.rallies ?? []).map(rallyMap),
      alliedRallies: [
        ...(own.alliedRallies ?? []).map((r) => ({ ...rallyMap(r), leaderId: ownMap(r.leaderId) })),
        // Match the projection: every rally of the shared alliance can be opened and joined.
        ...extra.flatMap((e) => [
          ...(e.rallies ?? []).map((r) => ({
            ...r, targetId: e.id(r.targetId), leaderId: e.leader!,
            joined: r.joined.map((j) => ({ ...j, owner: e.id(j.owner) })),
          })),
          ...(e.alliedRallies ?? []).map((r) => ({
            ...r, targetId: e.id(r.targetId), leaderId: e.id(r.leaderId),
            joined: r.joined.map((j) => ({ ...j, owner: e.id(j.owner) })),
          })),
        ]),
      ],
    },
    towns: s.towns.map((t) => ({ ...t, id: sharedMap(t.id), owner: sharedMap(t.owner) })),
    marches: s.marches.map((m) => ({ ...m, owner: sharedMap(m.owner), targetId: sharedMap(m.targetId) })),
    territory: s.territory ? {
      ...s.territory,
      alliances: s.territory.alliances.map((t) => {
        let key = t.allianceKey;
        if (bound && key === 'player') key = shared && bound.allianceId === shared.id && shared.members.includes(bound.userId) ? shared.id : bound.ownerKey;
        return territoryKeys.has(key) ? { ...t, allianceKey: 'player' } : { ...t, allianceKey: key };
      }),
    } : undefined,
    landmarks: (s.landmarks ?? []).map(hold),
    kingdom: s.kingdom ? { ...s.kingdom, gates: s.kingdom.gates.map(hold), towers: (s.kingdom.towers ?? []).map(hold) } : undefined,
    trade: s.trade ? { ...s.trade, docks: (s.trade.docks ?? []).map(hold) } : undefined,
    monsters: s.monsters,
  } as unknown as GameState;
  return deriveWarAlerts(view, extra);
}
