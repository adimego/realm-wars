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



const ids = (s: GameState) => unreadWarAlerts(s).map((a) => a.id);

describe('Solo alliance alert read state', () => {
  it('marks an alert read, keeps the active entry, and still shows new alerts', () => {
    const { s, ally, enemy, allyTown, enemyTown, a } = solo();
    a.alerts = [];
    march(s, enemy, allyTown, 'attack', 'town', { arriveAt: s.lastTick + 3_600_000 });
    const r = rally(s, enemyTown);
    a.alliedRallies = [{ ...r, leaderId: ally }];
    const first = warAlerts(s).find((x) => x.type === 'castle')!;
    const rallyId = 'war:rally:' + r.id;
    expect(unreadAllianceAlertCount(s)).toBe(2);

    expect(markWarAlertsRead(s, [first.id, 'war:march:unknown'])).toBe(true);
    expect(s.warAlertsRead).toEqual([first.id]);
    expect(warAlerts(s).map((x) => x.id)).toContain(first.id);
    expect(ids(s)).toEqual([rallyId]);
    expect(unreadAllianceAlertCount(s)).toBe(1);
    expect(markWarAlertsRead(s, [first.id])).toBe(false);

    // Departing is a normal phase change of the same rally.
    expect(markWarAlertsRead(s, [rallyId])).toBe(true);
    const rm = march(s, ally, enemyTown, 'attack', 'town', { allianceRole: 'alliedRally', rallyId: r.id, arriveAt: s.lastTick + 3_600_000 });
    a.alliedRallies[0].phase = 'marching';
    a.alliedRallies[0].marchId = rm.id;
    tick(s, s.lastTick + 1000);
    expect(warAlerts(s).find((x) => x.id === rallyId)?.phase).toBe('marching');
    expect(unreadAllianceAlertCount(s)).toBe(0);

    const second = march(s, enemy, allyTown, 'attack', 'town', { arriveAt: s.lastTick + 3_600_000 });
    expect(ids(s)).toEqual(['war:march:' + second.id]);
    expect(unreadAllianceAlertCount(s)).toBe(1);
  });

  it('persists read state in the Solo save and prunes it when alerts end', () => {
    const { s, enemy, allyTown } = solo();
    s.alliance!.alerts = [];
    const m1 = march(s, enemy, allyTown, 'attack', 'town', { arriveAt: s.lastTick + 3_600_000 });
    // Start this attack near the player so the loaded march does not cross a closed gate.
    const m2 = march(s, enemy, playerTown(s), 'attack', 'town', {
      sx: playerTown(s).x + 100, sy: playerTown(s).y, arriveAt: s.lastTick + 1000,
    });
    markWarAlertsRead(s, ids(s));
    const data = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } };
    saveGame(storage, s);
    const loaded = loadGame(storage, s.lastTick).state;
    expect(new Set(loaded.warAlertsRead)).toEqual(new Set(['war:march:' + m1.id, 'war:march:' + m2.id]));
    expect(ids(loaded)).toEqual([]);

    tick(loaded, loaded.lastTick + 2000);
    expect(loaded.warAlertsRead).toEqual(['war:march:' + m1.id]);
    const remaining = loaded.marches.find((m) => m.id === m1.id)!;
    remaining.phase = 'returning';
    saveGame(storage, loaded);
    expect(loaded.warAlertsRead).toBeUndefined();
    expect(loadGame(storage, loaded.lastTick).state.warAlertsRead).toBeUndefined();
  });

  it('tracks older stored alliance notices and prunes them when dismissed', () => {
    const { s } = solo();
    s.alliance!.alerts = [{ id: 'old-1', at: s.lastTick, targetId: 'x', targetType: 'town', x: 1, y: 1, title: 'Alliance Alert', text: 'Attacked' }];
    expect(unreadAllianceAlertCount(s)).toBe(1);
    markWarAlertsRead(s, [legacyAlertId('old-1')]);
    expect(unreadAllianceAlertCount(s)).toBe(0);
    expect(s.alliance!.alerts).toHaveLength(1);
    s.alliance!.alerts = [];
    pruneSoloWarAlertsRead(s);
    expect(s.warAlertsRead).toBeUndefined();
  });

  it('renders read entries without highlighting them as unread', () => {
    const { s, enemy, allyTown } = solo();
    march(s, enemy, allyTown);
    march(s, enemy, playerTown(s));
    const [one, two] = warAlerts(s);
    markWarAlertsRead(s, [one.id]);
    const nav = { openRally: () => {}, focusMap: () => {}, openReports: () => {}, state: s, markRead: () => {} };
    const html = renderToStaticMarkup(createElement(WarAlertContext.Provider, { value: nav },
      createElement(WarAlertCards, { alerts: warAlerts(s), now: s.lastTick }),
      createElement(WarAlertBanner, { s, now: s.lastTick, scope: 'test' })));
    const card = (id: string) => html.split('<div className="').find((part) => part.includes('data-war-alert="' + id + '"')) ?? '';
    expect(card(one.id)).toContain('war-read');
    expect(card(one.id)).toContain('Read');
    expect(card(two.id)).toContain('war-unread');
  });
});



function subscribe(w: ReturnType<typeof multiplayer>['w'], id: string) {
  const e = createECDH('prime256v1');
  e.generateKeys();
  expect(subscribePush(w, id, {
    endpoint: 'https://fcm.googleapis.com/send/' + id,
    keys: { p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  }, T0)).toBeNull();
}

describe('Multiplayer alliance alert read state', () => {
  it('stores read state privately per player through serialization and reconnection', () => {
    let { w } = multiplayer();
    const r = rally(w.state, humanTown(w, 'enemy')!);
    r.departsAt = w.state.lastTick + 3_600_000;
    w.players.leader.alliance!.rallies.push(r);
    const m = march(w.state, w.players.enemy.ownerKey, humanTown(w, 'member')!, 'attack', 'town', { arriveAt: w.state.lastTick + 3_600_000 });
    const rallyId = 'war:rally:' + r.id;
    const marchId = 'war:march:' + m.id;

    const command = { type: 'mark_war_alerts_read' as const, alertIds: [rallyId, marchId] };
    expect(validatePlayerCommand(command)).toEqual({ ok: true, command });
    expect(validatePlayerCommand({ type: 'mark_war_alerts_read', alertIds: [42] }).ok).toBe(false);
    expect(applyPlayerCommand(w, 'member', { type: 'mark_war_alerts_read', alertIds: [42] } as never).ok).toBe(false);
    expect(applyPlayerCommand(w, 'member', command)).toEqual({ ok: true });
    // An outsider cannot mark or learn about another alliance's alerts.
    expect(applyPlayerCommand(w, 'enemy', command)).toEqual({ ok: true });
    expect(w.players.enemy.warAlertsRead).toBeUndefined();

    w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    const member = projectStateForPlayer(w, 'member');
    expect(new Set(member.warAlertsRead)).toEqual(new Set([rallyId, marchId]));
    expect(warAlerts(member)).toHaveLength(2);
    expect(unreadAllianceAlertCount(member)).toBe(0);

    const third = projectStateForPlayer(w, 'third');
    expect(third.warAlertsRead).toBeUndefined();
    expect(unreadAllianceAlertCount(third)).toBe(2);

    const next = march(w.state, w.players.enemy.ownerKey, humanTown(w, 'leader')!, 'attack', 'town', { arriveAt: w.state.lastTick + 3_600_000 });
    expect(ids(projectStateForPlayer(w, 'member'))).toEqual(['war:march:' + next.id]);

    expect(applyPlayerCommand(w, 'leader', { type: 'game_action', action: 'cancel_rally', args: [r.id] } as never).ok).toBe(true);
    expect(w.players.member.warAlertsRead).toEqual([marchId]);

    w.state.marches.find((x) => x.id === m.id)!.arriveAt = w.state.lastTick + 1000;
    tickMultiplayerWorld(w, 2);
    expect(w.players.member.warAlertsRead).toBeUndefined();
    expect(isWarAlertRead(projectStateForPlayer(w, 'member'), marchId)).toBe(false);
  });

  it('prunes read state when a player leaves the alliance', () => {
    const { w } = multiplayer();
    const m = march(w.state, w.players.enemy.ownerKey, humanTown(w, 'member')!, 'attack', 'town', { arriveAt: w.state.lastTick + 3_600_000 });
    applyPlayerCommand(w, 'third', { type: 'mark_war_alerts_read', alertIds: ['war:march:' + m.id] });
    expect(w.players.third.warAlertsRead).toHaveLength(1);
    expect(applyPlayerCommand(w, 'third', { type: 'leave_alliance' })).toEqual({ ok: true });
    expect(w.players.third.warAlertsRead).toBeUndefined();
  });

  it('suppresses unsent pushes for read alerts while sending other alerts', () => {
    const { w } = multiplayer();
    subscribe(w, 'member');
    subscribe(w, 'third');
    const d = new PushDetector(w);
    try {
      const own = march(w.state, w.players.enemy.ownerKey, humanTown(w, 'member')!, 'attack', 'town', { arriveAt: w.state.lastTick + 3_600_000 });
      const ally = march(w.state, w.players.enemy.ownerKey, humanTown(w, 'leader')!, 'attack', 'town', { arriveAt: w.state.lastTick + 3_600_000 });
      applyPlayerCommand(w, 'member', { type: 'mark_war_alerts_read', alertIds: ['war:march:' + own.id] });
      const first = d.collect(T0, () => false);
      expect(first.filter((n) => n.userId === 'member').map((n) => n.payload.tag)).toEqual(['realm-wars-war:march:' + ally.id]);
      expect(first.filter((n) => n.userId === 'third')).toHaveLength(2);
      expect(d.collect(T0 + 1000, () => false)).toEqual([]);

      // Fill the rate limit, queue more alerts, then read one before it is delivered.
      const queued: March[] = [];
      for (let i = 0; i < 4; i++) queued.push(march(w.state, w.players.enemy.ownerKey, humanTown(w, 'leader')!, 'attack', 'town', { arriveAt: w.state.lastTick + 3_600_000 }));
      d.collect(T0 + 2000, () => false);
      const pending = [...(w.push?.third.alliance?.pending ?? [])];
      expect(pending.length).toBeGreaterThan(0);
      const readId = pending[0];
      applyPlayerCommand(w, 'third', { type: 'mark_war_alerts_read', alertIds: [readId] });
      expect(w.push!.third.alliance!.pending).not.toContain(readId);
      const later = d.collect(T0 + 120_000, () => false).filter((n) => n.userId === 'third');
      expect(later.length).toBeGreaterThan(0);
      expect(later.map((n) => n.payload.tag)).not.toContain('realm-wars-' + readId);
    } finally { d.stop(); }
  });
});
