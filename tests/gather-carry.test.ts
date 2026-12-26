import { describe, it, expect } from 'vitest';
import {
  newGame, tick, playerTown, startMarch, computeGatherCarryCapacity, gatherYield, selectTroopsForCarry,
  carryCapacity, unitCarry, gatherDurationMs, MIN,
} from '../src/game/sim/engine';
import { researchCarryMult } from '../src/game/config/research';
import { UNITS, UNIT_IDS } from '../src/game/config/units';
import type { GameState, Troops } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const fresh = (seed = 7): GameState => newGame(T0, seed);

describe('gather carry capacity', () => {
  it('sums each troop carry stat with no Logistics', () => {
    const troops: Troops = { militia: 100, cavalry: 10, archer: 5 };
    const base = 100 * UNITS.militia.carry + 10 * UNITS.cavalry.carry + 5 * UNITS.archer.carry;
    expect(computeGatherCarryCapacity({}, troops)).toBe(base);
    expect(computeGatherCarryCapacity(undefined, troops)).toBe(base);
    expect(computeGatherCarryCapacity({}, {})).toBe(0);
  });

  it('applies the Logistics carry curve (smaller early, bigger later)', () => {
    const troops: Troops = { militia: 50, spearman: 20 };
    const base = carryCapacity(troops);
    expect(computeGatherCarryCapacity({ logistics: 1 }, troops)).toBeCloseTo(base * 1.03, 9);
    expect(computeGatherCarryCapacity({ logistics: 4 }, troops)).toBeCloseTo(base * 1.12, 9);
    expect(unitCarry('cavalry', { logistics: 2 })).toBeCloseTo(UNITS.cavalry.carry * 1.06, 9);
  });

  it('yield is floor(min(capacity, remaining))', () => {
    expect(gatherYield(3200, 5000)).toBe(3200);
    expect(gatherYield(6100, 5000)).toBe(5000);
    expect(gatherYield(13.2, 5000)).toBe(13);
    expect(gatherYield(0, 5000)).toBe(0);
  });

  it('matches what the simulation actually brings home, with and without Logistics', () => {
    for (const logistics of [0, 3]) {
      const s = fresh(11 + logistics);
      const p = playerTown(s);
      p.research = { ...p.research, logistics };
      p.troops = { militia: 80, cavalry: 15 };
      // Keep rival towns from marching on the node, so only carry capacity decides the haul.
      s.bots = [];
      const node = s.nodes.find((n) => n.respawnAt === null && !n.gathererMarchId)!;
      node.amount = 5000;
      const send: Troops = { militia: 60, cavalry: 5 };
      const expectedCap = computeGatherCarryCapacity(p.research, send);
      expect(startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: send, heroId: null }, T0)).toBeNull();
      const m = s.marches.find((x) => x.owner === 'player' && x.kind === 'gather')!;
      // travel out, gather, travel back
      let now = T0;
      for (let i = 0; i < 400 && s.marches.includes(m); i++) { now += 30_000; tick(s, now); }
      expect(s.marches.includes(m)).toBe(false);
      expect(m.cargo[node.kind]).toBe(gatherYield(expectedCap, 5000));
      expect(m.cargo[node.kind]).toBe(Math.floor(Math.min(expectedCap, 5000)));
    }
  });

  it('gather duration helper matches the march schedule', () => {
    const s = fresh(5);
    const p = playerTown(s);
    p.troops = { militia: 40 };
    const node = s.nodes.find((n) => n.respawnAt === null && !n.gathererMarchId)!;
    const send: Troops = { militia: 40 };
    const predicted = gatherDurationMs(s, 'player', node, send, null);
    expect(startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: send, heroId: null }, T0)).toBeNull();
    const m = s.marches.find((x) => x.owner === 'player' && x.kind === 'gather')!;
    let now = T0;
    while (m.phase !== 'gathering' && now < T0 + 6 * 60 * MIN) { now += 1000; tick(s, now); }
    expect(m.phase).toBe('gathering');
    expect(Math.abs((m.gatherDoneAt! - m.gatherStartAt!) - predicted)).toBeLessThanOrEqual(1000);
  });
});

describe('Fill Node troop selection', () => {
  const avail: Troops = { militia: 120, spearman: 40, archer: 60, cavalry: 25, ram: 3 };

  it('covers the node with the best haulers and no more than one extra troop of overshoot', () => {
    const target = 200;
    const pick = selectTroopsForCarry(avail, target, 1);
    const cap = carryCapacity(pick);
    expect(cap).toBeGreaterThanOrEqual(target);
    // cavalry (20) are the best haulers here, so all 25 go first
    expect(pick.cavalry).toBe(25);
    expect(pick.archer ?? 0).toBe(0);
    expect(pick.ram ?? 0).toBe(0);
    for (const u of UNIT_IDS) expect(pick[u] ?? 0).toBeLessThanOrEqual(avail[u] ?? 0);
    // removing one troop of the lowest-carry type picked would drop below the target
    const picked = UNIT_IDS.filter((u) => (pick[u] ?? 0) > 0);
    const lowest = picked.sort((a, b) => UNITS[a].carry - UNITS[b].carry)[0];
    expect(cap - UNITS[lowest].carry).toBeLessThan(target);
  });

  it('accounts for the Logistics carry bonus', () => {
    const mult = researchCarryMult({ logistics: 5 });
    const pick = selectTroopsForCarry(avail, 200, mult);
    expect(carryCapacity(pick) * mult).toBeGreaterThanOrEqual(200);
    const plain = selectTroopsForCarry(avail, 200, 1);
    expect(UNIT_IDS.reduce((a, u) => a + (pick[u] ?? 0), 0)).toBeLessThan(UNIT_IDS.reduce((a, u) => a + (plain[u] ?? 0), 0));
  });

  it('sends the whole army when it cannot cover the node', () => {
    const small: Troops = { militia: 10, archer: 4 };
    expect(selectTroopsForCarry(small, 100000, 1)).toEqual(small);
  });

  it('selects nothing for an empty node or an empty army', () => {
    expect(selectTroopsForCarry(avail, 0, 1)).toEqual({});
    expect(selectTroopsForCarry({}, 3000, 1)).toEqual({});
  });

  it('covers exactly when possible', () => {
    // 10 cavalry carry exactly 30
    expect(selectTroopsForCarry({ cavalry: 30, militia: 50 }, 30, 1)).toEqual({ cavalry: 10 });
  });
});
