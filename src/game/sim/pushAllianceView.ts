import { WATCH_INTEL_LEVELS } from './city';
// Lightweight, read-only view of the server world used to produce the same redacted alerts for push notifications.
import type { MultiplayerWorld, HumanPlayerRecord } from './multiplayer';
import type { GameState } from './types';
import {
  activeAllianceAlertIds, allianceTabAlertIds, deriveWarAlerts, visibleAllianceAlerts, visibleAllianceRallies,
  type WarAlert, type ExtraAllianceRallies,
} from './allianceWarAlerts';
import type { AlliedRally } from './allianceTypes';

function multiplayerAllianceView(w: MultiplayerWorld, userId: string): { view: GameState; extra: ExtraAllianceRallies[] } | null {
  const p = w.players[userId];
  if (!p) return null;
  const s = w.state;
  const shared = p.allianceId ? w.alliances.find((a) => a.id === p.allianceId && a.members.includes(userId)) : undefined;
  const priv = (q: HumanPlayerRecord) => w.bound === q.userId ? s.alliance : q.alliance;
  const own = priv(p);
  if (!own || (!own.founded && !shared)) return null;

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

  // Include only enemy preparation rallies that actually target this alliance.
  const foreign: AlliedRally[] = [];
  for (const q of Object.values(w.players)) {
    const a = priv(q);
    if (!a) continue;
    const map = mapper(w.bound === q.userId ? q : undefined);
    const convert = (r: { id: string; targetId: string; targetType: AlliedRally['targetType']; startedAt: number; departsAt: number; troops: AlliedRally['troops']; joined?: AlliedRally['joined']; phase: 'prep' | 'marching'; marchId: string | null }, leader: string): AlliedRally => {
      const troops: AlliedRally['troops'] = { ...r.troops };
      for (const j of r.joined ?? []) for (const [k, v] of Object.entries(j.troops)) {
        const unit = k as keyof AlliedRally['troops'];
        troops[unit] = (troops[unit] ?? 0) + (v ?? 0);
      }
      return {
      id: r.id, leaderId: leader, targetId: map(r.targetId), targetType: r.targetType,
      startedAt: r.startedAt, departsAt: r.departsAt, troops, heroId: null,
      joined: [], handled: [], phase: r.phase, marchId: r.marchId,
      };
    };
    for (const r of a.rallies ?? []) if (q.userId !== userId && !members.has(q.ownerKey)) foreign.push(convert(r, q.ownerKey));
    for (const r of [...(a.alliedRallies ?? []), ...(a.counterRallies ?? [])]) {
      const leader = map(r.leaderId);
      if (leader !== 'player' && !members.has(leader)) foreign.push(convert(r, leader));
    }
  }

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
  const incoming = visibleAllianceRallies({ ...view, alliance: { ...view.alliance, alliedRallies: [], counterRallies: foreign.map((r) => ({ ...r, coalitionId: '' })) } } as GameState).incoming;
  const counters: AlliedRally[] = [];
  for (const r of own.counterRallies ?? []) {
    const c = { ...rallyMap(r), leaderId: ownMap(r.leaderId) };
    counters.push(c);
  }
  for (const r of incoming) if (!counters.some((c) => c.id === r.id)) counters.push(r);
  (view.alliance as any).counterRallies = counters;
  view.mpAllianceChatBadgeIds = (shared?.chat ?? []).map((c) => 'tab:chat:' + shared!.id + ':' + c.id);
  return { view, extra };
}

export function multiplayerWarAlerts(w: MultiplayerWorld, userId: string): WarAlert[] {
  const x = multiplayerAllianceView(w, userId);
  return x ? deriveWarAlerts(x.view, x.extra) : [];
}

export function multiplayerAllianceReadIds(w: MultiplayerWorld, userId: string): string[] {
  const x = multiplayerAllianceView(w, userId);
  const p = w.players[userId];
  const stored = p ? (w.bound === userId ? w.state.alliance : p.alliance) : undefined;
  if (!x) return activeAllianceAlertIds([], stored?.alerts);
  return activeAllianceAlertIds(deriveWarAlerts(x.view, x.extra), visibleAllianceAlerts(x.view, stored?.alerts), allianceTabAlertIds(x.view));
}

export function multiplayerIncomingRallies(w: MultiplayerWorld, userId: string): AlliedRally[] {
  const x = multiplayerAllianceView(w, userId);
  if (!x) return [];
  const own = new Set((w.players[userId] && (w.bound === userId ? w.state.alliance : w.players[userId].alliance)?.counterRallies || []).map((r) => r.id));
  return visibleAllianceRallies(x.view).incoming.filter((r) => !own.has(r.id)).map((r) => {
    // Other lords' private troop composition stays hidden; only the approaching rally's size is shown.
    const troops: AlliedRally['troops'] = {};
    const level = x.view.towns.find((t) => t.owner === 'player')?.buildings.watchtower ?? 0;
    if (level >= WATCH_INTEL_LEVELS.size) {
      const entries = Object.entries(r.troops) as [keyof AlliedRally['troops'], number][];
      if (entries.length) troops[entries[0][0]] = entries.reduce((n, [, v]) => n + (v ?? 0), 0);
    }
    return { ...r, troops };
  });
}
