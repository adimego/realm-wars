import { describe, it, expect } from 'vitest';
import { newGame, playerTown, estimateHuntOutcome, energyMax, MIN } from '../src/game/sim/engine';
import { claimableQuestCount, bestHuntSquad, bestAttackSquad, findNearestNode, findNearestMonster, energyTiming } from '../src/game/sim/qol';
import { ENERGY } from '../src/game/config/world';
import { UNIT_IDS } from '../src/game/config/units';
import type { GameState, Troops } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const count = (t: Troops) => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0);

function setup(): GameState {
  const s = newGame(T0, 7);
  const p = playerTown(s);
  p.troops = { militia: 300, spearman: 100, archer: 150, cavalry: 60 };
  for (const h of s.heroes) h.unlocked = true;
  return s;
}

describe('QoL pack', () => {
  it('counts only completed, unclaimed quests', () => {
    expect(claimableQuestCount([])).toBe(0);
    expect(claimableQuestCount([
      { claimed: false, progress: 3, goal: 3 },
      { claimed: true, progress: 3, goal: 3 },
      { claimed: false, progress: 1, goal: 3 },
      { claimed: false, progress: 5, goal: 5 },
    ])).toBe(2);
  });

  it('Best Squad hunt picks a free hero and just enough troops for a >=95% win', () => {
    const s = setup();
    const mon = s.monsters.find((m) => m.alive && !m.boss)!;
    const b = bestHuntSquad(s, mon);
    expect(b.heroId).not.toBeNull();
    const p = playerTown(s);
    for (const u of UNIT_IDS) expect(b.troops[u] ?? 0).toBeLessThanOrEqual(p.troops[u] ?? 0);
    const est = estimateHuntOutcome(s, mon, b.troops, b.heroId);
    expect(est.winChance).toBeGreaterThanOrEqual(95);
    expect(b.confident).toBe(true);
    // removing one troop drops below the target (no unnecessary troops)
    const u = UNIT_IDS.find((x) => (b.troops[x] ?? 0) > 0)!;
    if (count(b.troops) > 1) {
      const less = { ...b.troops, [u]: (b.troops[u] ?? 0) - 1 };
      expect(estimateHuntOutcome(s, mon, less, b.heroId).winChance).toBeLessThan(95);
    }
    expect(count(b.troops)).toBeLessThan(count(p.troops));
  });

  it('Best Squad hunt sends the full army when a confident win is impossible, and skips busy heroes', () => {
    const s = setup();
    const p = playerTown(s);
    p.troops = { militia: 2 };
    const mon = s.monsters.find((m) => m.alive)!;
    mon.power = 1e6;
    const b = bestHuntSquad(s, mon);
    expect(b.troops).toEqual({ militia: 2 });
    expect(b.confident).toBe(false);
    const chosen = b.heroId!;
    s.marches.push({ id: 'mx', owner: 'player', kind: 'hunt', phase: 'outbound', fromTownId: p.id, targetId: mon.id, targetType: 'monster', sx: 0, sy: 0, tx: 0, ty: 0, departAt: T0, arriveAt: T0 + MIN, troops: {}, heroId: chosen, cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '' });
    expect(bestHuntSquad(s, mon).heroId).not.toBe(chosen);
  });

  it('Best Squad attack picks a free hero and all troops', () => {
    const s = setup();
    const b = bestAttackSquad(s);
    expect(b.heroId).not.toBeNull();
    expect(b.troops).toEqual(playerTown(s).troops);
  });

  it('finds the nearest unoccupied matching node and nearest matching monster', () => {
    const s = setup();
    const p = playerTown(s);
    const d = (o: { x: number; y: number }) => Math.hypot(o.x - p.x, o.y - p.y);
    const live = s.nodes.filter((n) => n.respawnAt === null && !n.gathererMarchId && n.amount > 0);
    const anyNode = findNearestNode(s)!;
    expect(d(anyNode)).toBeCloseTo(Math.min(...live.map(d)), 6);
    const kinds = [...new Set(live.map((n) => n.kind))];
    for (const k of kinds) {
      const n = findNearestNode(s, { kind: k })!;
      expect(n.kind).toBe(k);
      expect(d(n)).toBeCloseTo(Math.min(...live.filter((x) => x.kind === k).map(d)), 6);
    }
    // occupied nearest node is skipped
    anyNode.gathererMarchId = 'busy';
    expect(findNearestNode(s)!.id).not.toBe(anyNode.id);
    anyNode.gathererMarchId = null;

    const alive = s.monsters.filter((m) => m.alive);
    const m = findNearestMonster(s)!;
    expect(d(m)).toBeCloseTo(Math.min(...alive.map(d)), 6);
    const lvl = alive[0].level;
    const ml = findNearestMonster(s, { level: lvl })!;
    expect(ml.level).toBe(lvl);
    expect(findNearestMonster(s, { level: 999 })).toBeNull();
  });

  it('computes energy time to next point and to full', () => {
    const s = setup();
    const max = energyMax(s);
    const per = ENERGY.regenRealMinutes * MIN;
    s.energy = max;
    expect(energyTiming(s, max).msToFull).toBe(0);
    s.energy = max - 2.5;
    const e = energyTiming(s, max);
    expect(e.msToNext).toBeCloseTo(0.5 * per, 3);
    expect(e.msToFull).toBeCloseTo(2.5 * per, 3);
    s.energy = max - 3;
    expect(energyTiming(s, max).msToNext).toBeCloseTo(per, 3);
  });
});
