// Load the engine first, as the app does, to reproduce the circular-import initialization order.
import { newGame, playerTown, startMarch } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { armyOverview } from '../src/game/sim/army';
import { createMultiplayerWorld, joinMultiplayerWorld, projectStateForPlayer } from '../src/game/sim/multiplayer';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

describe('army screen overview', () => {
  it('counts home, marching, wounded and expedition troops for the player', () => {
    const s = newGame(T0, 8);
    s.tutorial.active = false;
    const p = playerTown(s);
    p.troops = { militia: 100, archer: 20 };
    p.wounded = { militia: 7 };
    s.city!.expedition = { cleared: 0, repeatReadyAt: [], active: { stage: 1, heroId: 'warrior', troops: { militia: 5 }, startedAt: T0, endsAt: T0 + 60_000 } };
    const node = s.nodes.find((n) => n.respawnAt === null)!;
    expect(startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: { militia: 10 }, heroId: null }, s.lastTick)).toBeNull();
    const army = armyOverview(s, s.lastTick);
    const militia = army.rows.find((r) => r.unit === 'militia')!;
    expect(militia.home).toBe(90);
    expect(militia.marching).toBe(10);
    expect(militia.wounded).toBe(7);
    expect(militia.expedition).toBe(5);
    expect(militia.total).toBe(112);
    expect(army.marching[0].where.length).toBeGreaterThan(0);
    expect(army.marching[0].eta).toBeGreaterThan(0);
    expect(army.totals.total).toBe(army.rows.reduce((n, r) => n + r.total, 0));
  });

  it('uses only the viewing player troops in Multiplayer', () => {
    const w = createMultiplayerWorld(12, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
    const bob = w.state.towns.find((t) => t.id === w.players.bob.townId)!;
    bob.troops = { militia: 9999 };
    const view = projectStateForPlayer(w, 'alice');
    const army = armyOverview(view, view.lastTick);
    const alice = view.towns.find((t) => t.owner === 'player')!;
    expect(army.rows.find((r) => r.unit === 'militia')?.home ?? 0).toBe(alice.troops.militia ?? 0);
    expect(army.totals.home).toBeLessThan(9999);
  });
});
