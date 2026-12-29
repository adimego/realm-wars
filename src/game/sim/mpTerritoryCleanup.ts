import type { MultiplayerWorld } from './multiplayer';
import type { AllianceState } from './allianceTypes';
import type { March, Troops } from './types';
import type { TerritoryStructure, Treasury } from './territory';
import { pointAlongPath } from './pathing';

/**
 * One-time cleanup: human multiplayer alliances choose where to build their Fortress.
 * Remove structures granted automatically by the old bootstrap, without affecting AI alliances.
 */
export function cleanupAutoSeededTerritory(w: MultiplayerWorld): number {
  const s = w.state;
  const ts = s.territory;
  if (!ts || ts.autoSeedCleanupV1) {
    if (ts) ts.autoSeedCleanupV1 = true;
    return 0;
  }
  ts.autoSeedCleanupV1 = true;
  const now = s.lastTick;
  const aiKeys = new Set((s.kingdom?.aiAlliances ?? []).map((a) => a.id));
  const humanKeys = new Set<string>([
    ...w.alliances.map((a) => a.id),
    ...Object.values(w.players).map((p) => p.ownerKey),
  ]);
  const isHuman = (key: string) => !aiKeys.has(key) && (humanKeys.has(key) || key.startsWith('mpa_') || key.startsWith('mp:'));
  const removed = new Map<string, TerritoryStructure>();

  const homeOf = (owner: string) =>
    s.towns.find((t) => t.owner === owner) ??
    (owner === 'player' || owner === 'mp:__host__' ? w.hostTown ?? undefined : undefined);
  const hasTroops = (t: Troops | undefined) => !!t && Object.values(t).some((n) => (n ?? 0) > 0);
  const add = (to: Troops, from: Troops) => {
    for (const [k, n] of Object.entries(from) as [keyof Troops, number][]) if (n) to[k] = (to[k] ?? 0) + n;
  };
  const newId = (p: string) => p + (s.nextId++).toString(36);
  const sendBack = (owner: string, from: { x: number; y: number }, troops: Troops, label: string, heroId: March['heroId'] = null) => {
    if (!hasTroops(troops) && !heroId) return;
    const home = homeOf(owner);
    if (!home) throw new Error('Cannot return troops during territory cleanup: unknown lord ' + owner);
    s.marches.push({
      id: newId('x'), owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id,
      targetId: home.id, targetType: 'town', sx: from.x, sy: from.y, tx: home.x, ty: home.y,
      departAt: now, arriveAt: now + 2 * 60_000, troops: { ...troops }, heroId,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label,
    });
  };
  const position = (m: March) => {
    const f = Math.max(0, Math.min(1, (now - m.departAt) / Math.max(1, m.arriveAt - m.departAt)));
    if (m.path && m.path.length >= 2) {
      const p = pointAlongPath(m.path, f);
      return { x: p.x, y: p.y };
    }
    return { x: m.sx + (m.tx - m.sx) * f, y: m.sy + (m.ty - m.sy) * f };
  };
  const turnBack = (m: March) => {
    if (m.phase === 'returning') return;
    const home = s.towns.find((t) => t.id === m.fromTownId) ?? homeOf(m.owner);
    if (!home) throw new Error('Cannot redirect march during territory cleanup: ' + m.id);
    const p = position(m);
    for (const j of m.rallyAllies ?? []) sendBack(j.owner, p, j.troops, 'Rally contingent returning');
    delete m.rallyAllies;
    delete m.allianceRole;
    delete m.rallyId;
    const elapsed = Math.max(0, Math.min(now, m.arriveAt) - m.departAt);
    m.phase = 'returning';
    m.fromTownId = home.id;
    m.targetId = home.id;
    m.targetType = 'town';
    m.sx = p.x; m.sy = p.y; m.tx = home.x; m.ty = home.y;
    delete m.path;
    m.departAt = now;
    m.arriveAt = now + Math.max(1000, elapsed);
    m.label = 'Returning home';
  };

  for (const a of ts.alliances) {
    if (!isHuman(a.allianceKey)) continue;
    const fort = a.structures.find((st) => st.kind === 'fortress');
    if (!fort) continue;
    const al = w.alliances.find((x) => x.id === a.allianceKey);
    const instant = (st: TerritoryStructure) => st.buildStartedAt === st.placedAt && st.buildEndsAt === st.placedAt;
    const seededPost = (st: TerritoryStructure) =>
      st.kind === 'watchpost' && st.placedAt === fort.placedAt && instant(st) && !st.linkedGateId && st.footholdUntil === null;
    // A manually placed Fortress always starts with a construction period.
    const rebuiltSeed = fort.buildStartedAt > fort.placedAt &&
      (al?.createdAt === fort.placedAt || a.structures.some(seededPost));
    if (!(instant(fort) || rebuiltSeed)) continue;

    a.treasury ??= { wood: 0, stone: 0, gold: 0 };
    const refund: Treasury = { wood: 0, stone: 0, gold: 0 };
    for (const st of a.structures) {
      removed.set(st.id, st);
      // The original seeded Watchpost records a cost for burn refunds, but was never paid for.
      if (st.kind === 'watchpost' && !seededPost(st) && st.cost) {
        refund.wood += st.cost.wood ?? 0;
        refund.stone += st.cost.stone ?? 0;
        refund.gold += st.cost.gold ?? 0;
      }
      const accounted: Troops = {};
      for (const g of st.garrisonBy ?? []) {
        sendBack(g.owner, st, g.troops, 'Garrison returning');
        add(accounted, g.troops);
      }
      const extra: Troops = {};
      for (const [k, n] of Object.entries(st.garrison ?? {}) as [keyof Troops, number][]) {
        const rest = (n ?? 0) - (accounted[k] ?? 0);
        if (rest > 0) extra[k] = rest;
      }
      if (hasTroops(extra)) {
        const leader = al ? w.players[al.leaderId]?.ownerKey : undefined;
        const owner = leader ?? Object.values(w.players).find((p) => p.ownerKey === a.allianceKey)?.ownerKey ?? st.allianceKey;
        sendBack(owner, st, extra, 'Garrison returning');
      }
      st.garrison = {};
      st.garrisonBy = [];
    }
    a.treasury.wood += refund.wood;
    a.treasury.stone += refund.stone;
    a.treasury.gold += refund.gold;
    a.structures = [];
    a.breaches = [];

    for (const member of al?.members ?? []) {
      const p = w.players[member];
      if (!p) continue;
      p.reports ??= [];
      p.reports.unshift({
        id: newId('r'), at: now, kind: 'info', title: 'Choose where to build your Alliance Fortress',
        lines: [
          'The automatically placed alliance territory was removed. The alliance leader can place a free Fortress from Alliance → Territory & Treasury.',
          'All troops stationed there are returning home.' +
            (refund.wood || refund.stone || refund.gold
              ? ' Refunded to the Alliance Treasury: ' + refund.wood + ' wood · ' + refund.stone + ' stone · ' + refund.gold + ' gold.'
              : ''),
        ],
      });
    }
  }

  if (!removed.size) return 0;

  const states = new Set<AllianceState>();
  for (const a of [w.host?.alliance, s.alliance, ...Object.values(w.players).map((p) => p.alliance)]) if (a) states.add(a);
  const cancelled = new Set<string>();
  for (const a of states) {
    const cancelPrep = (r: { id: string; troops: Troops; joined: { owner: string; troops: Troops; heroId: March['heroId'] }[]; phase: string }, leaderOwner: string) => {
      if (cancelled.has(r.id)) return;
      cancelled.add(r.id);
      const leader = homeOf(leaderOwner);
      if (!leader) throw new Error('Cannot return rally troops during territory cleanup: ' + leaderOwner);
      add(leader.troops, r.troops);
      for (const j of r.joined) sendBack(j.owner, leader, j.troops, 'Rally contingent returning', j.heroId);
    };
    for (const r of a.rallies ?? []) {
      if (!removed.has(r.targetId)) continue;
      if (r.phase === 'prep') {
        const owner = Object.values(w.players).find((p) => p.alliance === a)?.ownerKey ?? w.hostTown?.owner ?? 'player';
        if (r.heroId) {
          const leader = homeOf(owner);
          if (leader) {
            sendBack(owner, leader, r.troops, 'Rally returning', r.heroId);
            for (const j of r.joined) sendBack(j.owner, leader, j.troops, 'Rally contingent returning', j.heroId);
            cancelled.add(r.id);
          }
        } else cancelPrep(r, owner);
      } else cancelled.add(r.id);
    }
    a.rallies = (a.rallies ?? []).filter((r) => !removed.has(r.targetId));
    for (const field of ['alliedRallies', 'counterRallies'] as const) {
      const list = a[field];
      if (!list) continue;
      for (const r of list) {
        if (!removed.has(r.targetId)) continue;
        if (r.phase === 'prep') cancelPrep(r, r.leaderId);
        else cancelled.add(r.id);
      }
      if (field === 'alliedRallies') a.alliedRallies = a.alliedRallies!.filter((r) => !removed.has(r.targetId));
      else a.counterRallies = a.counterRallies!.filter((r) => !removed.has(r.targetId));
    }
  }

  for (const m of [...s.marches]) {
    if (m.phase === 'returning') continue;
    if ((m.targetType === 'territory' && removed.has(m.targetId)) || (m.rallyId && cancelled.has(m.rallyId))) turnBack(m);
  }
  return removed.size;
}
