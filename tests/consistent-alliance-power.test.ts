import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newGame, playerTown, townOf } from '../src/game/sim/engine';
import { createAlliance, allianceOf } from '../src/game/sim/alliances';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, humanTown, type MultiplayerWorld } from '../src/game/sim/multiplayer';
import { allianceProfile, playerProfile } from '../src/game/sim/profiles';
import { lordPower, powerTotals, unitPower } from '../src/game/sim/power';
import { refreshRankings, rankingsForPlayer } from '../src/game/sim/rankings';
import { ProfileOverlay } from '../src/ui/Profiles';
import { fmt } from '../src/ui/format';
import type { GameState, March } from '../src/game/sim/types';
import { seedLegacyRivalAlliances } from './legacyAlliances';

const T0 = new Date(2026, 5, 1, 12).getTime();

function sendTroops(s: GameState, owner: string) {
  const home = townOf(s, owner)!;
  const target = s.towns.find((t) => t.owner !== owner)!;
  home.troops = { militia: 400 };
  s.marches.push({
    id: 'power-test-' + (s.nextId++), owner, kind: 'gather', phase: 'outbound',
    fromTownId: home.id, targetId: target.id, targetType: 'town',
    sx: home.x, sy: home.y, tx: target.x, ty: target.y,
    departAt: s.lastTick, arriveAt: s.lastTick + 3600000,
    troops: {}, cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, heroId: null, label: '',
  } as unknown as March);
  const m = s.marches[s.marches.length - 1];
  const before = lordPower(s, owner);
  home.troops.militia! -= 250;
  m.troops = { militia: 250 };
  expect(lordPower(s, owner)).toBe(before);
}

function check(view: GameState, key: string, expected: Map<string, number>, stable: (id: string) => string = (id) => id) {
  const p = allianceProfile(view, key, view.lastTick)!;
  expect(p).not.toBeNull();
  expect(p.members.length).toBeGreaterThan(0);
  for (const m of p.members) {
    const actual = expected.get(stable(m.owner));
    expect(actual, m.owner).toBeDefined();
    expect(m.power, m.owner).toBe(actual);
    expect(playerProfile(view, m.owner, view.lastTick)!.power).toBe(actual);
    expect(lordPower(view, m.owner)).toBe(actual);
  }
  expect(p.totalPower).toBe(p.members.reduce((n, m) => n + expected.get(stable(m.owner))!, 0));
}

describe('consistent alliance power', () => {
  it('shows the same full power in Solo for own and rival alliances, profiles and Rankings', () => {
    const s = newGame(T0, 42);
    s.tutorial.active = false;
    s.reports = [];
    playerTown(s).buildings.embassy = 4;
    expect(createAlliance(s, 'Test Pact', 'TST', T0)).toBeNull();
    const own = s.bots[s.bots.length - 1].id;
    allianceOf(s).members.push(own);
    seedLegacyRivalAlliances(s, false);
    const rival = s.kingdom!.aiAlliances[0];
    for (const id of ['player', own, ...rival.members]) sendTroops(s, id);

    const expected = powerTotals(s);
    check(s, 'player', expected);
    check(s, rival.id, expected);
    s.rankings = undefined;
    refreshRankings(s, s.lastTick);
    for (const id of ['player', own, ...rival.members]) {
      expect(s.rankings!.snapshot!.lords.find((l) => l.id === id)!.power).toBe(expected.get(id));
    }
    expect(s.rankings!.snapshot!.alliances.find((a) => a.id === rival.id)!.power).toBe(allianceProfile(s, rival.id, s.lastTick)!.totalPower);

    const march = s.marches.find((m) => m.owner === rival.members[0])!;
    const before = allianceProfile(s, rival.id, s.lastTick)!.members.find((m) => m.owner === rival.members[0])!.power;
    march.troops = { ...march.troops, militia: 350 };
    const after = allianceProfile(s, rival.id, s.lastTick)!.members.find((m) => m.owner === rival.members[0])!.power;
    expect(after - before).toBe(Math.round(100 * unitPower('militia')));
  });

  it('sends full aggregate power to every Multiplayer viewer while keeping rival troops private', () => {
    const w: MultiplayerWorld = createMultiplayerWorld(42, T0);
    for (const id of ['alice', 'ally', 'bob', 'rival']) joinMultiplayerWorld(w, { userId: id, lordName: id });
    for (const id of Object.keys(w.players)) humanTown(w, id)!.buildings.embassy = 4;
    expect(applyPlayerCommand(w, 'alice', { type: 'create_alliance', name: 'First', tag: 'FST' })).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'ally', { type: 'join_alliance', allianceId: w.players.alice.allianceId })).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'bob', { type: 'create_alliance', name: 'Emerald Wardens', tag: 'EMW' })).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'rival', { type: 'join_alliance', allianceId: w.players.bob.allianceId })).toEqual({ ok: true });
    seedLegacyRivalAlliances(w.state, false);
    const ai = w.state.kingdom!.aiAlliances[0];
    for (const id of [...Object.values(w.players).map((p) => p.ownerKey), ...ai.members]) sendTroops(w.state, id);
    const expected = powerTotals(w.state);
    w.rankings = undefined;
    refreshRankings(w.state, w.state.lastTick);

    for (const viewer of ['alice', 'bob']) {
      const view = projectStateForPlayer(w, viewer);
      const stable = (id: string) => id === 'player' ? w.players[viewer].ownerKey : id;
      const other = viewer === 'alice' ? 'bob' : 'alice';
      check(view, 'player', expected, stable);
      check(view, w.players[other].allianceId!, expected, stable);
      check(view, ai.id, expected, stable);
      const rival = view.towns.find((t) => t.owner === w.players[other].ownerKey)!;
      expect(rival.troops).toEqual({});
      expect(rival.resources).toEqual({ food: 0, wood: 0, stone: 0, gold: 0 });

      const rankings = rankingsForPlayer(w, viewer)!;
      for (const id of Object.keys(w.players)) {
        const owner = w.players[id].ownerKey;
        const entry = (rankings as any).snapshot?.lords?.find((l: any) => l.id === owner)
          ?? (rankings as any).lords?.find((l: any) => l.id === owner);
        if (entry) expect(entry.power).toBe(expected.get(owner));
        expect(w.rankings!.snapshot!.lords.find((l) => l.id === owner)!.power).toBe(expected.get(owner));
      }
      const key = w.players[other].allianceId!;
      const html = renderToStaticMarkup(createElement(ProfileOverlay, {
        s: view, now: view.lastTick, stack: [{ kind: 'alliance', key }],
        act: () => null, focusMap: () => {}, reinforce: () => {},
        nav: { open: () => {} }, push: () => {},
      } as any));
      for (const m of allianceProfile(view, key, view.lastTick)!.members) {
        expect(html).toContain('Power ' + fmt(expected.get(stable(m.owner))!));
      }
    }
  });
});
