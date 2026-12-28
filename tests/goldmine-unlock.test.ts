import { describe, it, expect } from 'vitest';
import {
  newGame, tick, playerTown, upgradeBuilding, constructLockReason, constructCastleReq,
  buildQueueLockReason, CONSTRUCT,
} from '../src/game/sim/engine';
import { UNLOCK_CASTLE } from '../src/game/config/progression';
import { getBuildingUpgradeEffects } from '../src/game/sim/city';
import { BUILDING_IDS } from '../src/game/config/buildings';
import { loadGame, serialize, SAVE_KEY, type StorageLike } from '../src/game/save/save';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

describe('Gold Mine unlock', () => {
  it('is locked at Castle Lv 1-2 and buildable from Castle Lv 3', () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const s = newGame(T0, 5);
      s.tutorial.active = false;
      const p = playerTown(s);
      p.buildings.castle = level;
      p.resources = { food: 1000, wood: 1000, stone: 1000, gold: 0 };
      if (level < 3) {
        expect(constructLockReason(p, 'goldmine')).toBe('Unlocks at Castle Lv 3');
        expect(upgradeBuilding(s, 'player', 'goldmine', T0)).toBe('Unlocks at Castle Lv 3.');
      } else {
        expect(constructLockReason(p, 'goldmine')).toBeNull();
        expect(upgradeBuilding(s, 'player', 'goldmine', T0)).toBeNull();
        const job = p.buildQueue[0];
        expect(job.endsAt - job.startedAt).toBe(30000);
        tick(s, job.endsAt + 1);
        expect(p.buildings.goldmine).toBe(1);
      }
    }
    expect(CONSTRUCT.goldmine).toEqual({ castle: 3, seconds: 30, cost: { food: 100, wood: 110, stone: 80, gold: 0 } });
  });

  it('keeps all unlock schedules and the castle upgrade preview consistent', () => {
    const s = newGame(T0, 5);
    const p = playerTown(s);
    for (const id of BUILDING_IDS) {
      if (UNLOCK_CASTLE[id] !== undefined) expect(constructCastleReq(id)).toBe(UNLOCK_CASTLE[id]);
    }
    const preview = (from: number) => JSON.stringify(getBuildingUpgradeEffects(s, p, 'castle', from, from + 1));
    expect(preview(2)).toContain('Gold Mine');
    expect(preview(5)).not.toContain('Gold Mine');
    expect(constructCastleReq('smithy')).toBe(6);
  });

  it('lets existing saved cities and bots at Castle Lv 3 build it without migration', () => {
    const s = newGame(T0, 5);
    const p = playerTown(s);
    p.buildings.castle = 3;
    p.resources = { food: 1000, wood: 1000, stone: 1000, gold: 0 };
    const m = new Map<string, string>([[SAVE_KEY, serialize(s)]]);
    const st: StorageLike = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
    const loaded = loadGame(st, T0).state;
    expect(playerTown(loaded).buildings.castle).toBe(3);
    expect(upgradeBuilding(loaded, 'player', 'goldmine', T0)).toBeNull();

    const bot = loaded.towns.find((t) => t.owner !== 'player')!;
    bot.buildings.goldmine = 0;
    bot.buildQueue = [];
    bot.buildNext = null;
    bot.buildings.castle = 2;
    expect(buildQueueLockReason(bot, 'goldmine', false)).toBe('Unlocks at Castle Lv 3');
    bot.buildings.castle = 3;
    expect(buildQueueLockReason(bot, 'goldmine', false)).toBeNull();
  });
});
