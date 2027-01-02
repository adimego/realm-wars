import { describe, it, expect } from 'vitest';
import { newGame, tick, playerTown, townOf } from '../src/game/sim/engine';
import { allianceOf } from '../src/game/sim/alliances';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, humanTown,
  projectStateForPlayer, serializeMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { warAlerts } from '../src/game/sim/allianceWarAlerts';
import type { GameState, March } from '../src/game/sim/types';
import type { Rally } from '../src/game/sim/allianceTypes';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
type Spot = { id: string; x: number; y: number };

function march(s: GameState, owner: string, target: Spot, kind: March['kind'] = 'attack', targetType: March['targetType'] = 'town', extra: Partial<March> = {}): March {
  const home = townOf(s, owner)!;
  const m: March = {
    id: 'alert-' + s.nextId++, owner, kind, phase: 'outbound', fromTownId: home.id, targetId: target.id, targetType,
    sx: home.x, sy: home.y, tx: target.x, ty: target.y, departAt: s.lastTick, arriveAt: s.lastTick + 60_000,
    troops: { militia: 20 }, heroId: null, cargo: { food: 0, wood: 0, stone: 0, gold: 0 },
    gatherStartAt: null, gatherDoneAt: null, label: '', ...extra,
  };
  s.marches.push(m);
  return m;
}

function rally(s: GameState, target: Spot, targetType: Rally['targetType'] = 'town'): Rally {
  return {
    id: 'rally-' + s.nextId++, targetId: target.id, targetType, prepMin: 2, startedAt: s.lastTick,
    departsAt: s.lastTick + 120_000, troops: { militia: 20 }, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null,
  };
}

function solo() {
  const s = newGame(T0, 11);
  s.tutorial.active = false;
  s.marches = [];
  s.reports = [];
  const a = allianceOf(s);
  a.founded = true; a.name = 'Band'; a.tag = 'BND';
  const lords = s.towns.filter((t) => t.owner !== 'player').map((t) => t.owner);
  const ally = lords[0], enemy = lords[1];
  for (const ai of s.kingdom!.aiAlliances) ai.members = ai.members.filter((m) => m !== ally && m !== enemy);
  a.members = [ally];
  playerTown(s).buildings.watchtower = 15;
  return { s, a, ally, enemy, allyTown: townOf(s, ally)!, enemyTown: townOf(s, enemy)! };
}

import { markWarAlertsRead, pruneSoloWarAlertsRead, unreadWarAlerts, unreadAllianceAlertCount, legacyAlertId, isWarAlertRead } from '../src/game/sim/allianceWarAlerts';
import { deserializeMultiplayerWorld } from '../src/game/sim/multiplayer';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { PushDetector, subscribePush } from '../src/game/sim/pushNotifications';
import { createECDH, randomBytes } from 'node:crypto';
import { validatePlayerCommand } from '../server/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WarAlertBanner, WarAlertCards, WarAlertContext } from '../src/ui/AllianceWarAlerts';
function multiplayer() {
  const w = createMultiplayerWorld(42, T0);
  const ids = ['leader', 'member', 'third', 'enemy'];
  for (const id of ids) {
    joinMultiplayerWorld(w, { userId: id, lordName: id[0].toUpperCase() + id.slice(1) });
    const t = humanTown(w, id)!;
    t.buildings.castle = 5; t.buildings.embassy = 3; t.buildings.watchtower = 15;
    w.players[id].tutorial.active = false;
  }
  expect(applyPlayerCommand(w, 'leader', { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
  const al = w.alliances.find((a) => a.id === w.players.leader.allianceId)!;
  for (const id of ['member', 'third']) expect(applyPlayerCommand(w, id, { type: 'join_alliance', allianceId: al.id })).toEqual({ ok: true });
  expect(applyPlayerCommand(w, 'enemy', { type: 'create_alliance', name: 'Rivals', tag: 'RIV' })).toEqual({ ok: true });
  w.state.marches = [];
  return { w, al };
}



function subscribe(w: ReturnType<typeof multiplayer>['w'], id: string) {
  const e = createECDH('prime256v1');
  e.generateKeys();
  expect(subscribePush(w, id, {
    endpoint: 'https://fcm.googleapis.com/send/' + id,
    keys: { p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  }, T0)).toBeNull();
}


import { allianceReadIds, rallyBadgeId, allianceTabAlertIds, visibleAllianceRallies, visibleAllianceAlerts } from '../src/game/sim/allianceWarAlerts';
import { multiplayerWarAlerts, multiplayerAllianceReadIds } from '../src/game/sim/pushAllianceView';
import { allianceRallyList, allianceRalliesBadge, allianceDiplomacyBadge, allianceAttentionCount, allianceResearchBadge, RalliesTab } from '../src/ui/AllianceScreen';
import { pruneMultiplayerWarAlertsRead } from '../src/game/sim/multiplayer';
import { bootstrapTerritory, INCOME_GATE, treasuryIncomePerHour, processTerritory } from '../src/game/sim/territory';
import { AllianceHoldingsCard } from '../src/ui/AllianceHoldings';
import type { CounterRally } from '../src/game/sim/allianceTypes';

function long(s: GameState, target: Spot) {
  const r = rally(s, target);
  r.departsAt = s.lastTick + 3_600_000;
  return r;
}
function counter(s: GameState, leader: string, target: Spot): CounterRally {
  return { ...long(s, target), leaderId: leader, coalitionId: 'test' };
}

describe('Rally visibility and viewed Alliance badges', () => {
  it('hides unrelated rallies in Solo and clears viewed badges permanently', () => {
    const { s, a, ally, enemy, allyTown, enemyTown } = solo();
    playerTown(s).buildings.castle = 10;
    playerTown(s).buildings.embassy = 3;
    const own = { ...long(s, enemyTown), leaderId: ally };
    const incoming = counter(s, enemy, allyTown);
    const unrelated = counter(s, enemy, enemyTown);
    const stale = { ...long(s, allyTown), leaderId: enemy };
    a.rallies = [];
    a.alliedRallies = [own];
    a.counterRallies = [incoming, unrelated];
    const foreignAlly = { ...stale, id: 'foreign-ally', targetId: enemyTown.id, leaderId: s.towns.filter(t => t.owner !== 'player')[3].owner };
    a.alliedRallies.push(foreignAlly);
    a.alerts = [
      { id: 'unrelated-alert', at: s.lastTick, targetId: enemyTown.id, targetType: 'town', x: 1, y: 1, title: 'Counter-rally spotted', text: 'Other alliances' },
      { id: 'incoming-alert', at: s.lastTick, targetId: allyTown.id, targetType: 'town', x: 1, y: 1, title: 'Counter-rally spotted', text: 'Your alliance' },
    ];
    a.pactProposals = [{ id: 'pact1', otherKey: enemy, direction: 'incoming', createdAt: s.lastTick, expiresAt: s.lastTick + 3_600_000, renew: false, message: 'Peace' }];

    expect(allianceRallyList(s, s.lastTick).map(r => r.id)).toEqual([own.id, incoming.id]);
    expect(warAlerts(s).some(x => x.targetId === enemyTown.id && x.type !== 'rally')).toBe(false);
    expect(warAlerts(s).map(x => x.id)).toContain('war:incoming-rally:' + incoming.id);
    expect(visibleAllianceAlerts(s).map(x => x.id)).toEqual(['incoming-alert']);
    const html = renderToStaticMarkup(createElement(RalliesTab, {
      s, now: s.lastTick, act: () => null, focusMap: () => {}, sub: 'rallies', setSub: () => {},
      focusRallyId: null, goCity: () => {}, browseTargets: () => {},
    } as never));
    expect(html).toContain('data-rally-card="' + own.id + '"');
    expect(html).toContain('data-rally-card="' + incoming.id + '"');
    expect(html).not.toContain('data-rally-card="' + unrelated.id + '"');
    expect(html).not.toContain('data-rally-card="foreign-ally"');

    expect(allianceRalliesBadge(s, s.lastTick)).toBe(2);
    expect(allianceDiplomacyBadge(s)).toBe(1);
    markWarAlertsRead(s, [...allianceReadIds(s), rallyBadgeId(unrelated.id)]);
    expect(allianceAttentionCount(s, s.lastTick)).toBe(0);
    expect(s.warAlertsRead).not.toContain(rallyBadgeId(unrelated.id));
    const data = new Map<string, string>();
    const storage: StorageLike = { getItem: k => data.get(k) ?? null, setItem: (k,v) => { data.set(k,v); }, removeItem: k => { data.delete(k); } };
    saveGame(storage, s);
    const loaded = loadGame(storage, s.lastTick).state;
    expect(allianceAttentionCount(loaded, loaded.lastTick)).toBe(0);
    expect(allianceRallyList(loaded, loaded.lastTick)).toHaveLength(2);
    loaded.alliance!.alliedRallies!.push({ ...long(loaded, enemyTown), leaderId: ally });
    expect(allianceRalliesBadge(loaded, loaded.lastTick)).toBe(1);
    loaded.alliance!.alliedRallies = [];
    loaded.alliance!.counterRallies = [];
    loaded.alliance!.pactProposals = [];
    pruneSoloWarAlertsRead(loaded);
    expect((loaded.warAlertsRead ?? []).filter(id => id.startsWith('tab:'))).toEqual([]);
  });

  it('filters Multiplayer alerts and pushes and saves each player’s tab reads', () => {
    let { w, al } = multiplayer();
    for (const id of ['leader', 'member', 'third', 'enemy']) subscribe(w, id);
    const allies = long(w.state, humanTown(w, 'enemy')!);
    w.players.leader.alliance!.rallies.push(allies);
    const others = [w.state.towns.find(t => t.owner.startsWith('bot'))!];
    const unrelated = long(w.state, others[0]);
    w.players.enemy.alliance!.rallies.push(unrelated);
    const enemyCounter = counter(w.state, w.players.enemy.ownerKey, others[0]);
    w.players.member.alliance!.counterRallies = [enemyCounter];

    let member = projectStateForPlayer(w, 'member');
    expect(allianceRallyList(member, member.lastTick).map(r => r.id)).toEqual([allies.id]);
    expect(multiplayerWarAlerts(w, 'member').map(a => a.rallyId)).not.toContain(unrelated.id);

    const incoming = long(w.state, humanTown(w, 'member')!);
    w.players.enemy.alliance!.rallies.push(incoming);
    member = projectStateForPlayer(w, 'member');
    expect(visibleAllianceRallies(member).incoming.map(r => r.id)).toEqual([incoming.id]);
    expect(member.towns.find(t => t.id === member.alliance!.counterRallies!.find(r => r.id === incoming.id)!.targetId)?.owner).toBe('player');

    al.chat.push({ id: 'chat-test', userId: 'leader', lordName: 'Leader', text: 'Hello', at: w.state.lastTick });
    bootstrapTerritory(w.state, w.state.lastTick);
    const territory = w.state.territory!.alliances.find(t => t.allianceKey === al.id)!;
    territory.activeResearch = { id: 'treasury_income', targetLevel: 1, startedAt: w.state.lastTick, endsAt: w.state.lastTick + 3_600_000, startedBy: w.players.leader.ownerKey, startedByName: 'Leader' };
    member = projectStateForPlayer(w, 'member');
    expect(new Set(multiplayerAllianceReadIds(w, 'member'))).toEqual(new Set(allianceReadIds(member)));
    expect(allianceRalliesBadge(member, member.lastTick)).toBe(2);
    expect(allianceResearchBadge(member)).toBe(1);

    expect(applyPlayerCommand(w, 'third', { type: 'mark_war_alerts_read', alertIds: [rallyBadgeId(unrelated.id)] })).toEqual({ ok: true });
    expect(w.players.third.warAlertsRead ?? []).not.toContain(rallyBadgeId(unrelated.id));

    const d = new PushDetector(w);
    try {
      const pushes = d.collect(T0, () => false);
      const bodies = pushes.filter(p => p.userId === 'member').map(p => p.payload.tag);
      expect(bodies).toContain('realm-wars-war:rally:' + allies.id);
      expect(bodies).toContain('realm-wars-war:incoming-rally:' + incoming.id);
      expect(bodies).not.toContain('realm-wars-war:rally:' + unrelated.id);
      expect(bodies).not.toContain('realm-wars-war:incoming-rally:' + enemyCounter.id);
    } finally { d.stop(); }

    const tabs = allianceTabAlertIds(projectStateForPlayer(w, 'member'));
    expect(tabs).toContain('tab:chat:' + al.id + ':chat-test');
    expect(applyPlayerCommand(w, 'member', { type: 'mark_war_alerts_read', alertIds: tabs })).toEqual({ ok: true });
    applyPlayerCommand(w, 'leader', { type: 'mark_reports_seen', reportIds: [] });
    w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    member = projectStateForPlayer(w, 'member');
    expect(allianceRalliesBadge(member, member.lastTick)).toBe(0);
    expect(allianceResearchBadge(member)).toBe(0);
    expect(member.warAlertsRead).toContain('tab:chat:' + al.id + ':chat-test');
    expect(allianceRalliesBadge(projectStateForPlayer(w, 'third'), w.state.lastTick)).toBe(2);

    w.players.enemy.alliance!.rallies = [];
    pruneMultiplayerWarAlertsRead(w);
    expect(w.players.member.warAlertsRead).not.toContain(rallyBadgeId(incoming.id));
    expect(w.players.member.warAlertsRead).toContain(rallyBadgeId(allies.id));

    applyPlayerCommand(w, 'member', { type: 'leave_alliance' });
    pruneMultiplayerWarAlertsRead(w);
    expect(w.players.member.warAlertsRead ?? []).not.toContain(rallyBadgeId(allies.id));
  });
});

describe('Held gate income', () => {
  it.each([false, true])('always pays the alliance Treasury without connected structures (Multiplayer: %s)', (mpMode) => {
    let s: GameState;
    let view: () => GameState;
    let key: string;
    let owner: string;
    if (mpMode) {
      const { w, al } = multiplayer();
      s = w.state; key = al.id; owner = w.players.leader.ownerKey;
      view = () => projectStateForPlayer(w, 'leader');
    } else {
      s = solo().s; key = 'player'; owner = 'player';
      view = () => s;
    }
    processTerritory(s, s.lastTick);
    const a = s.territory!.alliances.find(t => t.allianceKey === key)!;
    a.structures = [];
    for (const g of s.kingdom!.gates) { g.owner = null; g.allianceHolder = null; }
    const base = treasuryIncomePerHour(s, key);
    const g = s.kingdom!.gates[0];
    g.owner = owner; g.allianceHolder = key;
    const income = treasuryIncomePerHour(s, key);
    expect(income).toEqual({ wood: base.wood + INCOME_GATE.wood, stone: base.stone + INCOME_GATE.stone, gold: base.gold + INCOME_GATE.gold });
    const before = { ...a.treasury };
    processTerritory(s, s.lastTick + 60_000);
    expect(a.treasury.gold - before.gold).toBeCloseTo(INCOME_GATE.gold / 60);
    expect(a.treasury.gold).toBeGreaterThan(before.gold);
    const html = renderToStaticMarkup(createElement(AllianceHoldingsCard, { s: view(), focusMap: () => {} }));
    expect(html).toContain(g.name);
    expect(html).toContain('Alliance income:');
    expect(html).not.toContain('no gate income');
    const dock = s.trade!.docks[0];
    dock.owner = owner; dock.allianceHolder = key;
    dock.tariffPct = 7;
    dock.tariffTotal = { wood: 120, stone: 80, gold: 35 };
    const dockHtml = renderToStaticMarkup(createElement(AllianceHoldingsCard, { s: view(), focusMap: () => {} }));
    expect(dockHtml).toContain(dock.name);
    expect(dockHtml).toContain('7% tariff');
    expect(dockHtml).toContain('Tariffs collected: 120 wood · 80 stone · 35 gold');
    g.owner = null; g.allianceHolder = null;
    dock.owner = null; dock.allianceHolder = null;
    expect(treasuryIncomePerHour(s, key)).toEqual(base);
  });
});
