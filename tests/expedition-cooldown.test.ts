// Load the engine first, as the app does, to reproduce the circular-import initialization order.
import { newGame, playerTown, tick } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { EXPEDITION_REPEAT_COOLDOWN_MS, expeditionState, startExpedition } from '../src/game/sim/expeditions';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, tickMultiplayerWorld,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld, humanTown,
} from '../src/game/sim/multiplayer';
import { loadGame, SAVE_KEY, serialize } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const MIN = 60_000;

function solo(): GameState {
  const s = newGame(T0, 3);
  s.tutorial.active = false;
  playerTown(s).buildings.tavern = 1;
  playerTown(s).buildings.hospital = 10;
  playerTown(s).troops = { militia: 3000 };
  return s;
}
function load(s: GameState, now: number): GameState {
  const data = new Map([[SAVE_KEY, serialize(s)]]);
  return loadGame({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } }, now).state;
}

describe('expedition repeat cooldown', () => {
  it('enforces 30 minutes in Solo after a real victory', () => {
    expect(EXPEDITION_REPEAT_COOLDOWN_MS).toBe(30 * MIN);
    const s = solo();
    expect(startExpedition(s, 1, 'warrior', { militia: 600 }, T0)).toBeNull();
    const end = expeditionState(s).active!.endsAt;
    tick(s, end);
    expect(expeditionState(s).cleared).toBe(1);
    expect(expeditionState(s).repeatReadyAt[0]).toBe(end + 30 * MIN);
    expect(startExpedition(s, 1, 'warrior', { militia: 600 }, end + 30 * MIN - 1)).toBe('This stage can be repeated later.');
    expect(startExpedition(s, 1, 'warrior', { militia: 600 }, end + 30 * MIN)).toBeNull();
  });

  it('repairs invalid Solo save entries and preserves valid ones', () => {
    const s = solo();
    expect(startExpedition(s, 1, 'warrior', { militia: 600 }, T0)).toBeNull();
    const end = expeditionState(s).active!.endsAt;
    tick(s, end);
    const e = expeditionState(s);
    e.cleared = 3;
    e.repeatReadyAt[0] = NaN;
    e.repeatReadyAt[1] = null as unknown as number;
    e.repeatReadyAt[2] = end + 10 * MIN;
    expect(JSON.parse(serialize(s)).city.expedition.repeatReadyAt[0]).toBeNull();

    const loaded = load(s, end + MIN);
    expect(expeditionState(loaded).repeatReadyAt.slice(0, 4)).toEqual([end + 30 * MIN, 0, end + 10 * MIN, 0]);
    expect(startExpedition(loaded, 1, 'warrior', { militia: 600 }, end + MIN)).toBe('This stage can be repeated later.');
    expect(startExpedition(loaded, 2, 'warrior', { militia: 600 }, end + MIN)).toBeNull();

    expeditionState(s).repeatReadyAt[0] = null as unknown as number;
    expect(expeditionState(s).repeatReadyAt[0]).toBe(end + 30 * MIN);
  });

  it('enforces 30 minutes and repairs each multiplayer player’s saved cooldowns', () => {
    const w = createMultiplayerWorld(42, T0);
    for (const id of ['alice', 'bob']) {
      joinMultiplayerWorld(w, { userId: id });
      const t = humanTown(w, id)!;
      t.buildings.tavern = 1;
      t.troops = { militia: 3000 };
      expect(applyPlayerCommand(w, id, { type: 'start_expedition', stage: 1, heroId: 'warrior', troops: { militia: 600 } })).toEqual({ ok: true });
    }
    tickMultiplayerWorld(w, 120);
    const end = T0 + 2 * MIN;
    for (const id of ['alice', 'bob']) {
      expect(w.players[id].city!.expedition!.repeatReadyAt[0]).toBe(end + 30 * MIN);
    }

    w.players.bob.city!.expedition!.repeatReadyAt[0] = NaN;
    w.players.alice.city!.expedition!.cleared = 2;
    w.players.alice.city!.expedition!.repeatReadyAt[1] = null as unknown as number;
    w.players.alice.city!.expedition!.repeatReadyAt[0] = end + 5 * MIN;

    const loaded = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(loaded, end);
    expect(loaded.players.bob.city!.expedition!.repeatReadyAt[0]).toBe(end + 30 * MIN);
    expect(loaded.players.alice.city!.expedition!.repeatReadyAt.slice(0, 2)).toEqual([end + 5 * MIN, 0]);
    const repeat = { type: 'start_expedition', stage: 1, heroId: 'warrior', troops: { militia: 600 } } as const;
    expect(applyPlayerCommand(loaded, 'bob', { ...repeat, troops: { ...repeat.troops } })).toEqual({ ok: false, error: 'This stage can be repeated later.' });
    tickMultiplayerWorld(loaded, 30 * 60);
    expect(applyPlayerCommand(loaded, 'bob', { ...repeat, troops: { ...repeat.troops } })).toEqual({ ok: true });
  }, 60_000);
});
