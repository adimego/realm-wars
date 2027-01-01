import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, tickMultiplayerWorld, humanTown,
} from '../src/game/sim/multiplayer';
import { applyDelta, diffValue } from '../src/game/net/stateDelta';
import { stableAllianceOfLord, holdingAllianceOf } from '../src/game/sim/allianceHoldings';
import { publicHumanAlliances } from '../src/game/sim/humanAlliances';

const T0 = new Date(2026, 5, 1, 12).getTime();
const json = (v: unknown) => JSON.parse(JSON.stringify(v));

function world() {
  const w = createMultiplayerWorld(1234, T0);
  joinMultiplayerWorld(w, { userId: 'u1', lordName: 'One', now: T0 });
  joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Two', now: T0 });
  const t = humanTown(w, 'u1')!;
  t.buildings.castle = 8; t.buildings.embassy = 5;
  expect(applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Iron Pact', tag: 'IRP' }).ok).toBe(true);
  expect(applyPlayerCommand(w, 'u2', { type: 'join_alliance', allianceId: w.alliances[0].id }).ok).toBe(true);
  return w;
}

describe('performance optimizations preserve game state', () => {
  it('runs identical worlds deterministically and rebuilds every viewer projection from deltas', () => {
    const w = world();
    const copy = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    const clients: Record<string, unknown> = {};
    for (const id of Object.keys(w.players)) clients[id] = json(projectStateForPlayer(w, id));
    for (let i = 0; i < 3; i++) {
      tickMultiplayerWorld(w, 30);
      tickMultiplayerWorld(copy, 30);
      const before = serializeMultiplayerWorld(w);
      expect(serializeMultiplayerWorld(copy)).toBe(before);
      const bots = w.state.bots;
      const growth = w.state.botGrowth;
      for (const id of Object.keys(w.players)) {
        const view = projectStateForPlayer(w, id);
        expect(view.botGrowth).toBeUndefined();
        expect(view.bots.map((b) => b.id)).toEqual(w.state.bots.map((b) => b.id));
        const current = json(view);
        expect(current).toEqual(json(projectStateForPlayer(copy, id)));
        const d = diffValue(clients[id], current);
        if (d) clients[id] = applyDelta(clients[id], json(d));
        expect(clients[id]).toEqual(current);
      }
      expect(serializeMultiplayerWorld(w)).toBe(before);
      expect(w.state.bots.length).toBe(bots.length);
      expect(w.state.botGrowth).toEqual(growth);
    }
  });

  it('resolves human alliance membership and holdings as the public alliance list does', () => {
    const w = world();
    const bot = w.state.bots[0].id;
    w.players.u1.alliance!.members.push(bot);
    const s = w.state;
    const lords = [...w.state.towns.map((t) => t.owner), 'unknown'];
    for (const al of publicHumanAlliances(w)) {
      for (const m of al.members) {
        const first = publicHumanAlliances(w).find((a) => a.members.includes(m))!;
        expect(stableAllianceOfLord(s, m)).toBe(first.id);
        expect(holdingAllianceOf(s, { owner: m, allianceHolder: al.id })).toBe(al.id);
      }
    }
    for (const lord of lords) {
      expect(typeof stableAllianceOfLord(s, lord)).toBe('string');
    }
    expect(stableAllianceOfLord(s, bot)).toBe(w.alliances[0].id);
    const missing = 'mpa_missing';
    expect(holdingAllianceOf(s, { owner: bot, allianceHolder: missing })).toBe(w.alliances[0].id);
  });

  it('compares unkeyed delta arrays by their serialized values', () => {
    const pairs: [unknown, unknown][] = [
      [[1, 2, 3], [1, 2, 3]],
      [[1, 2], [1, 3]],
      [[1], [1, 2]],
      [[[1, { a: 2 }], null], [[1, { a: 2 }], null]],
      [[{ a: 1 }, 'x'], [{ a: 2 }, 'x']],
      [[null], [NaN]],
      [[NaN], [Infinity]],
      [[undefined], [null]],
      [[{ a: undefined, b: 1 }, 2], [{ b: 1 }, 2]],
      [[{ a: 1, b: 2 }, 0], [{ b: 2, a: 1 }, 0]],
      [[true, '1'], [true, 1]],
    ];
    for (const [a, b] of pairs) {
      const same = JSON.stringify(a) === JSON.stringify(b);
      expect(diffValue(a, b)).toEqual(same ? undefined : { t: 's', v: b });
    }
  });
});
