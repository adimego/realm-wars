import { describe, it, expect } from 'vitest';
import { newGame, tick, playerTown, townOf, recallMarch } from '../src/game/sim/engine';
import { allianceOf, cancelRally, leaveAlliance } from '../src/game/sim/alliances';
import { gatesOf, GRAND_PALACE_ID } from '../src/game/sim/kingdom';
import { territoryState, previewStructure } from '../src/game/sim/territory';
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

function makeStructure(s: GameState, key: string, at: Spot, kind: 'fortress' | 'watchpost') {
  const ts = territoryState(s);
  let a = ts.alliances.find((x) => x.allianceKey === key);
  if (!a) { a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: T0, breaches: [] }; ts.alliances.push(a); }
  const st = previewStructure(key, kind, at.x + 40, at.y);
  st.id = 'alert-structure-' + kind + '-' + key;
  st.status = 'intact';
  a.structures.push(st);
  return st;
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

describe('Solo alliance alerts', () => {
  it('announces an allied rally, updates it on departure and clears it when the rally lands', () => {
    const { s, a, ally, enemyTown } = solo();
    const r = rally(s, enemyTown);
    a.alliedRallies = [{ ...r, leaderId: ally }];
    const before = JSON.stringify(s.reports);
    const alerts = warAlerts(s);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ type: 'rally', phase: 'prep', rallyId: r.id, joinable: true, deadline: r.departsAt });
    expect(alerts[0].text).toContain(townOf(s, ally)!.name);
    expect(alerts[0].text).toContain(enemyTown.name);

    march(s, 'player', townOf(s, ally)!, 'reinforce', 'town', { allianceRole: 'alliedRallyJoin', rallyId: r.id });
    expect(warAlerts(s)[0].joinable).toBe(false);

    const m = march(s, ally, enemyTown, 'attack', 'town', { allianceRole: 'alliedRally', rallyId: r.id });
    a.alliedRallies[0].phase = 'marching';
    a.alliedRallies[0].marchId = m.id;
    expect(warAlerts(s)).toEqual([expect.objectContaining({ id: alerts[0].id, phase: 'marching', deadline: m.arriveAt })]);
    m.phase = 'returning';
    expect(warAlerts(s)).toEqual([]);
    expect(JSON.stringify(s.reports)).toBe(before);
  });

  it('clears a cancelled rally and returns nothing outside an alliance', () => {
    const { s, a, enemyTown, allyTown, enemy } = solo();
    const r = rally(s, enemyTown);
    a.rallies.push(r);
    expect(warAlerts(s)).toHaveLength(1);
    expect(cancelRally(s, r.id, s.lastTick)).toBeNull();
    expect(warAlerts(s)).toEqual([]);
    march(s, enemy, allyTown);
    expect(warAlerts(s)).toHaveLength(1);
    leaveAlliance(s, s.lastTick);
    expect(warAlerts(s)).toEqual([]);
  });

  it('warns once for attacks on allied castles and ignores friendly, scouting and returning marches', () => {
    const { s, ally, enemy, allyTown, enemyTown } = solo();
    const m = march(s, enemy, allyTown);
    s.marches.push(m);
    march(s, enemy, allyTown, 'scout');
    march(s, ally, playerTown(s), 'reinforce');
    march(s, ally, allyTown, 'attack');
    march(s, enemy, enemyTown, 'attack');
    march(s, enemy, allyTown, 'attack', 'town', { phase: 'returning' });
    const alerts = warAlerts(s);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].type).toBe('castle');
    expect(alerts[0].text).toContain(enemyTown.name);
    expect(alerts[0].text).toContain(allyTown.name);
    expect(alerts[0].deadline).toBe(m.arriveAt);
    s.marches = s.marches.filter((x) => x !== m);
    s.marches.push(m);
    expect(recallMarch(s, enemy, m.id, s.lastTick)).toBeNull();
    expect(warAlerts(s)).toEqual([]);
  });

  it('covers Fortress, Watchposts, held Shrines, Docks and gates, but not neutral or rival holdings', () => {
    const { s, ally, enemy, allyTown } = solo();
    const fort = makeStructure(s, 'player', playerTown(s), 'fortress');
    const post = makeStructure(s, 'player', playerTown(s), 'watchpost');
    const shrine = s.landmarks!.find((l) => l.id !== GRAND_PALACE_ID)!;
    const dock = s.trade!.docks[0];
    const gate = gatesOf(s)[0];
    shrine.owner = ally; dock.owner = 'player'; gate.owner = ally;
    march(s, enemy, fort, 'attack', 'territory');
    march(s, enemy, post, 'attack', 'territory');
    march(s, enemy, shrine, 'capture', 'landmark');
    march(s, enemy, dock, 'capture', 'dock', { allianceRole: 'counterRally', rallyId: 'enemy-rally' });
    march(s, enemy, gate, 'capture', 'gate');
    const alerts = warAlerts(s);
    expect(alerts.map((x) => x.targetId).sort()).toEqual([fort.id, post.id, shrine.id, dock.id, gate.id].sort());
    expect(alerts.every((x) => x.type === 'structure')).toBe(true);
    expect(alerts.find((x) => x.targetId === dock.id)!.text).toContain('leading a rally');
    shrine.owner = null; dock.owner = enemy;
    expect(warAlerts(s).map((x) => x.targetId).sort()).toEqual([fort.id, post.id, gate.id].sort());
    for (const m of s.marches) m.phase = 'returning';
    expect(warAlerts(s)).toEqual([]);
  });

  it('reveals only what the viewer’s Watchtower reveals for an attack on their own castle', () => {
    const { s, enemy, allyTown, enemyTown } = solo();
    march(s, enemy, allyTown, 'attack', 'town', { allianceRole: 'rally', rallyId: 'secret-rally', troops: { militia: 4321 } });
    playerTown(s).buildings.watchtower = 4;
    const low = JSON.stringify(warAlerts(s));
    expect(low).not.toContain(enemyTown.name);
    expect(low).not.toContain('leading a rally');
    expect(low).not.toContain('4321');
    expect(low).toContain('An unknown attacker');
    playerTown(s).buildings.watchtower = 5;
    expect(warAlerts(s)[0].text).toContain(enemyTown.name);
    expect(warAlerts(s)[0].text).not.toContain('leading a rally');
    playerTown(s).buildings.watchtower = 15;
    expect(warAlerts(s)[0].text).toContain('leading a rally');
  });

  it('clears the incoming alert when the attack lands and keeps the existing battle report', () => {
    const { s, ally, enemy } = solo();
    const shrine = s.landmarks!.find((l) => l.id !== GRAND_PALACE_ID)!;
    shrine.owner = ally; shrine.garrison = { militia: 300 }; shrine.capturedAt = s.lastTick;
    const home = townOf(s, enemy)!;
    home.x = shrine.x + 20; home.y = shrine.y;
    march(s, enemy, shrine, 'capture', 'landmark', { arriveAt: s.lastTick + 1000 });
    expect(warAlerts(s)).toHaveLength(1);
    tick(s, s.lastTick + 2000);
    expect(warAlerts(s).filter((x) => x.targetId === shrine.id)).toEqual([]);
    expect(s.reports.filter((r) => r.kind === 'battle' && r.title.startsWith('Defense of ')).length).toBeLessThanOrEqual(1);
  });
});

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

describe('Multiplayer alliance alerts', () => {
  it('delivers a human leader’s rally to every alliance member and no outsiders', () => {
    const { w } = multiplayer();
    const r = rally(w.state, humanTown(w, 'enemy')!);
    w.players.leader.alliance!.rallies.push(r);
    for (const id of ['leader', 'member', 'third']) {
      const v = projectStateForPlayer(w, id);
      expect(warAlerts(v), id).toEqual([expect.objectContaining({ type: 'rally', rallyId: r.id, canOpenRally: true, joinable: id !== 'leader' })]);
    }
    expect(warAlerts(projectStateForPlayer(w, 'enemy'))).toEqual([expect.objectContaining({ id: 'war:incoming-rally:' + r.id, type: 'castle', rallyId: r.id, joinable: false })]);
    w.players.leader.alliance!.rallies[0].joined.push({ owner: w.players.member.ownerKey, troops: { militia: 5 }, heroId: null });
    const joinedView = warAlerts(projectStateForPlayer(w, 'member'))[0];
    expect(joinedView.joinable).toBe(false);
    expect(joinedView.text).toContain('You joined this rally.');
    w.players.leader.alliance!.rallies[0].joined = [];
    expect(applyPlayerCommand(w, 'leader', { type: 'game_action', action: 'cancel_rally', args: [r.id] } as never).ok).toBe(true);
    for (const id of ['leader', 'member', 'third']) expect(warAlerts(projectStateForPlayer(w, id)), id).toEqual([]);
    expect(serializeMultiplayerWorld(w)).not.toContain('mpWarAlerts');
  });

  it('delivers rallies led by allied AI lords stored with another member', () => {
    const { w } = multiplayer();
    const s = w.state;
    const bot = s.bots[0].id;
    for (const ai of s.kingdom!.aiAlliances) ai.members = ai.members.filter((m) => m !== bot);
    w.players.member.alliance!.members.push(bot);
    const r = rally(s, humanTown(w, 'enemy')!);
    w.players.member.alliance!.alliedRallies = [{ ...r, leaderId: bot }];
    for (const id of ['leader', 'member', 'third']) {
      const alerts = warAlerts(projectStateForPlayer(w, id));
      expect(alerts, id).toHaveLength(1);
      expect(alerts[0].text).toContain(townOf(s, bot)!.name);
    }
  });

  it('warns all members about incoming castles and structures using each viewer’s own Watchtower', () => {
    const { w, al } = multiplayer();
    const s = w.state;
    const enemy = w.players.enemy.ownerKey;
    const member = w.players.member;
    humanTown(w, 'third')!.buildings.watchtower = 1;
    const m1 = march(s, enemy, humanTown(w, 'member')!);
    const fort = makeStructure(s, al.id, humanTown(w, 'leader')!, 'fortress');
    const gate = gatesOf(s)[0];
    gate.owner = member.ownerKey; gate.garrison = { militia: 100 }; gate.capturedAt = s.lastTick;
    const bot = s.bots[0].id;
    for (const ai of s.kingdom!.aiAlliances) ai.members = ai.members.filter((m) => m !== bot);
    march(s, bot, fort, 'attack', 'territory');
    march(s, enemy, gate, 'capture', 'gate', { allianceRole: 'rally', rallyId: 'enemy-gate-rally' });

    for (const id of ['leader', 'member', 'third']) {
      const alerts = warAlerts(projectStateForPlayer(w, id));
      expect(alerts, id).toHaveLength(3);
      expect(alerts.filter((a) => a.type === 'castle')).toHaveLength(1);
      expect(alerts.filter((a) => a.type === 'structure')).toHaveLength(2);
    }
    expect(warAlerts(projectStateForPlayer(w, 'member')).find((a) => a.type === 'castle')).toMatchObject({ targetId: 'town_player', title: 'Your castle is under attack' });
    expect(JSON.stringify(warAlerts(projectStateForPlayer(w, 'leader')))).toContain('Enemy');
    expect(JSON.stringify(warAlerts(projectStateForPlayer(w, 'third')))).not.toContain('Enemy is');
    expect(warAlerts(projectStateForPlayer(w, 'third')).every((a) => a.text.startsWith('An unknown attacker'))).toBe(true);

    const enemyAlerts = warAlerts(projectStateForPlayer(w, 'enemy'));
    expect(enemyAlerts.some((a) => a.type !== 'rally')).toBe(false);

    m1.arriveAt = s.lastTick + 1000;
    tickMultiplayerWorld(w, 2);
    for (const id of ['leader', 'member', 'third']) {
      expect(warAlerts(projectStateForPlayer(w, id)).some((a) => a.id === 'war:march:' + m1.id), id).toBe(false);
    }
    expect(applyPlayerCommand(w, 'third', { type: 'leave_alliance' })).toEqual({ ok: true });
    expect(warAlerts(projectStateForPlayer(w, 'third'))).toEqual([]);
  });
});
