import { describe, it, expect } from 'vitest';
import { footprintOnBlocked, footprintHitsBarrier, footprintInWater, MAP_FOOTPRINT, MAP_GROUND_FOOTPRINT } from '../src/game/config/world';
import { maskBlockedAt } from '../src/game/config/zoneMask';
import { footprintNearBlocked, CASTLE_TERRAIN_MARGIN } from '../src/game/sim/kingdom';
import { diffValue, applyDelta, type Delta } from '../src/game/net/stateDelta';

/** The original point-by-point footprint scan. */
function sampled(x: number, y: number, f: { halfW: number; up: number; down: number }): boolean {
  for (let yy = y - f.up; yy <= y + f.down + 0.1; yy += 8) {
    for (let xx = x - f.halfW; xx <= x + f.halfW + 0.1; xx += 8) if (maskBlockedAt(xx, yy)) return true;
  }
  for (const yy of [y - f.up, y + f.down]) for (let xx = x - f.halfW; xx <= x + f.halfW + 0.1; xx += 8) if (maskBlockedAt(xx, yy)) return true;
  for (const xx of [x - f.halfW, x + f.halfW]) for (let yy = y - f.up; yy <= y + f.down + 0.1; yy += 8) if (maskBlockedAt(xx, yy)) return true;
  return false;
}

describe('terrain footprint checks', () => {
  it('match the original point-by-point scan everywhere, including map edges', () => {
    let seed = 987654321;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let blocked = 0, checked = 0;
    for (let i = 0; i < 40000; i++) {
      const x = i % 3 === 0 ? rnd() * 800 - 400 : i % 3 === 1 ? 14000 + rnd() * 800 : rnd() * 14400;
      const y = i % 4 === 0 ? rnd() * 800 - 400 : i % 4 === 1 ? 10400 + rnd() * 800 : rnd() * 10800;
      for (const f of [MAP_FOOTPRINT.castle, MAP_FOOTPRINT.other, MAP_GROUND_FOOTPRINT.castle, MAP_GROUND_FOOTPRINT.other]) {
        const want = sampled(x, y, f);
        expect(footprintHitsBarrier(x, y, f)).toBe(want);
        if (want) blocked++;
        checked++;
      }
    }
    expect(blocked).toBeGreaterThan(1000);
    expect(checked).toBe(160000);
  });

  it('footprintOnBlocked and footprintInWater agree with scans of the mask', () => {
    let seed = 42;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 20000; i++) {
      const x = rnd() * 15000 - 300, y = rnd() * 11400 - 300;
      for (const kind of ['castle', 'other'] as const) {
        const onBlocked = footprintOnBlocked(x, y, kind);
        const inWater = footprintInWater(x, y, kind);
        const scan = sampled(x, y, MAP_FOOTPRINT[kind]) || sampled(x, y, MAP_GROUND_FOOTPRINT[kind]);
        if (scan) { expect(onBlocked).toBe(true); expect(inWater).toBe(true); }
        if (!onBlocked) expect(scan).toBe(false);
        void footprintNearBlocked(x, y, kind, CASTLE_TERRAIN_MARGIN);
      }
    }
  });
});

describe('multiplayer state deltas', () => {
  it('rebuild the next message exactly, including arrays keyed by id, removals and reordering', () => {
    const a = {
      state: { lastTick: 1, towns: [{ id: 'a', gold: 1, q: [1, 2] }, { id: 'b', gold: 2 }], marches: [{ id: 'm1', x: 1 }], opt: { x: 1 } },
      onlineCount: 2, rankings: { rows: [{ id: 'r1', p: 1 }] },
    };
    const b = {
      state: { lastTick: 2, towns: [{ id: 'b', gold: 3 }, { id: 'a', gold: 1, q: [1, 3] }, { id: 'c', gold: 0 }], marches: [], extra: true },
      onlineCount: 3, rankings: { rows: [{ id: 'r1', p: 1 }] },
    };
    const d = diffValue(a, b) as Delta;
    expect(JSON.stringify(applyDelta(a, d))).toBe(JSON.stringify(b));
    expect(diffValue(a, JSON.parse(JSON.stringify(a)))).toBeUndefined();
    const c = { list: [1, 2, 3], s: 'x', n: null };
    const e = { list: [1, 2], s: 'y' };
    expect(JSON.stringify(applyDelta(c, diffValue(c, e) as Delta))).toBe(JSON.stringify(e));
  });
});
