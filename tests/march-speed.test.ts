import { describe, it, expect } from 'vitest';
import { newGame, playerTown, marchSpeed, travelMs, startMarch, BASE_MARCH_SPEED_FACTOR, MIN } from '../src/game/sim/engine';
import { BOT_STRUCTURE_MARCH_SPEED } from '../src/game/sim/territory';
import { SCOUT_SPEED_MULT } from '../src/game/sim/scout';
import { UNITS } from '../src/game/config/units';
import type { MarchKind, Troops } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

describe('march speed balance (+15%)', () => {
  it('raises the global base march factor from 1.75 to 1.75 x 1.15', () => {
    expect(BASE_MARCH_SPEED_FACTOR).toBeCloseTo(2.0125, 10);
    expect(BASE_MARCH_SPEED_FACTOR / 1.75).toBeCloseTo(1.15, 10);
  });

  it('makes every troop type and march kind 15% faster than the old 1.75 factor', () => {
    const s = newGame(T0, 7);
    const squads: Troops[] = [{ militia: 10 }, { cavalry: 10 }, { ram: 2, militia: 5 }, { archer: 4 }];
    const kinds: (MarchKind | undefined)[] = [undefined, 'attack', 'scout', 'gather', 'hunt', 'reinforce', 'capture'];
    for (const troops of squads) for (const kind of kinds) {
      let slowest = Infinity;
      for (const [u, n] of Object.entries(troops)) if ((n ?? 0) > 0) slowest = Math.min(slowest, UNITS[u as keyof typeof UNITS].speed);
      const old = slowest * 1.75 * (kind === 'scout' ? SCOUT_SPEED_MULT : 1) * (s.speed / 20);
      expect(marchSpeed(s, 'player', troops, undefined, kind)).toBeCloseTo(old * 1.15, 6);
    }
  });

  it('cuts travel time to about 87% (a former 10-minute trip now takes ~8.7 minutes)', () => {
    const s = newGame(T0, 7);
    const troops: Troops = { militia: 10 };
    const speed = marchSpeed(s, 'player', troops, undefined);
    const d = (10 * speed) / 1.15; // distance that used to take exactly 10 real minutes
    const t = travelMs(s, 'player', d, troops, undefined);
    expect(t).toBeCloseTo((10 / 1.15) * MIN, 3);
  });

  it('applies the new speed to real outbound marches', () => {
    const s = newGame(T0, 7);
    const p = playerTown(s);
    p.troops.militia = 50;
    const nodes = s.nodes.slice().sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    let node = nodes[0];
    for (const n of nodes) {
      if (startMarch(s, 'player', { kind: 'gather', targetId: n.id, troops: { militia: 10 }, heroId: null }, T0) === null) { node = n; break; }
    }
    const m = s.marches.find((x) => x.owner === 'player')!;
    expect(m).toBeDefined();
    void node;
    const len = m.path && m.path.length >= 2
      ? m.path.slice(1).reduce((acc, pt, i) => acc + Math.hypot(pt.x - m.path![i].x, pt.y - m.path![i].y), 0)
      : Math.hypot(m.tx - m.sx, m.ty - m.sy);
    const actual = m.arriveAt - m.departAt;
    const pure = travelMs(s, 'player', len, m.troops, undefined, m.kind);
    const territory = actual / pure;
    expect(territory).toBeGreaterThan(0.8);
    expect(territory).toBeLessThanOrEqual(1.000001);
    const oldTime = Math.max(8_000, (len / (marchSpeed(s, 'player', m.troops, undefined, m.kind) / 1.15)) * MIN);
    expect(pure).toBeCloseTo(oldTime / 1.15, 3);
  });

  it('speeds up bot marches to alliance structures by 15% too', () => {
    expect(BOT_STRUCTURE_MARCH_SPEED).toBeCloseTo(90 * 1.15, 10);
  });
});
