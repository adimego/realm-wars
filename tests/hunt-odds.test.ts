import { describe, it, expect } from 'vitest';
import {
  newGame, tick, playerTown, startMarch, estimateHuntOutcome, huntBasePower, huntWinProbability,
  HUNT_ROLL_MIN, HUNT_ROLL_SPAN, heroBonus,
} from '../src/game/sim/engine';
import type { GameState, Monster, Troops } from '../src/game/sim/types';
import type { HeroId } from '../src/game/config/heroes';
import { UNITS } from '../src/game/config/units';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function setup(seed: number, opts: { tracking?: number; drills?: number; monument?: number; heroLevel?: number } = {}): GameState {
  const s = newGame(T0, seed);
  const p = playerTown(s);
  p.troops = { militia: 300, spearman: 100, archer: 150, cavalry: 60 };
  p.research = { ...(p.research ?? {}), tracking: opts.tracking ?? 0, drills: opts.drills ?? 0 };
  p.buildings.heroMonument = opts.monument ?? 0;
  for (const h of s.heroes) { h.unlocked = true; h.level = opts.heroLevel ?? 1; }
  s.energy = 100;
  return s;
}

function monster(s: GameState): Monster {
  return s.monsters.find((m) => m.alive && !m.boss) ?? s.monsters[0];
}

/** Run one hunt to resolution on a cloned state and report whether it was a victory. */
function simulate(base: GameState, mon: Monster, troops: Troops, heroId: HeroId | null, seed: number): boolean {
  const s: GameState = structuredClone(base);
  s.rngState = seed;
  const m = s.monsters.find((x) => x.id === mon.id)!;
  m.alive = true;
  const before = s.reports.length;
  if (heroId) {
    const err = startMarch(s, 'player', { kind: 'hunt', targetId: m.id, troops, heroId }, s.lastTick);
    expect(err).toBeNull();
  } else {
    // Player hunts must have a hero, so borrow a hero to launch, then strip it so the fight resolves with no hero.
    const err = startMarch(s, 'player', { kind: 'hunt', targetId: m.id, troops, heroId: 'warrior' }, s.lastTick);
    expect(err).toBeNull();
    const march = s.marches.find((x) => x.owner === 'player' && x.kind === 'hunt')!;
    march.heroId = null;
  }
  let t = s.lastTick;
  for (let i = 0; i < 3000 && s.marches.some((x) => x.owner === 'player' && x.kind === 'hunt' && x.phase === 'outbound'); i++) {
    const hunt = s.marches.find((x) => x.owner === 'player' && x.kind === 'hunt' && x.phase === 'outbound')!;
    t = Math.max(t + 15_000, hunt.arriveAt);
    tick(s, t);
  }
  const rep = s.reports.slice(before).find((r) => /^(Victory|Defeat): /.test(r.title)) ?? s.reports.find((r) => /^(Victory|Defeat): /.test(r.title));
  expect(rep, 'hunt report').toBeTruthy();
  return rep!.title.startsWith('Victory');
}

function empirical(base: GameState, mon: Monster, troops: Troops, heroId: HeroId | null, n = 600): number {
  let wins = 0;
  for (let i = 0; i < n; i++) if (simulate(base, mon, troops, heroId, 1000 + i * 7919)) wins++;
  return wins / n;
}

/** Scale a monster's power so the expected ratio lands where we want. */
function tuneMonster(s: GameState, troops: Troops, heroId: HeroId | null, ratio: number): Monster {
  const mon = monster(s);
  mon.power = Math.round(huntBasePower(s, 'player', troops, heroId) / ratio);
  return mon;
}

describe('hunt win probability math', () => {
  it('is 100% when even the worst roll beats the monster, 0% when even the best roll falls short', () => {
    expect(huntWinProbability(100, 91)).toBe(1); // 100 * 0.92 = 92 > 91
    expect(huntWinProbability(100, 92)).toBeCloseTo(1, 9); // tie at the worst roll loses, probability ~0
    expect(huntWinProbability(100, 108)).toBe(0); // 100 * 1.08 = 108, strict >
    expect(huntWinProbability(100, 200)).toBe(0);
    expect(huntWinProbability(0, 50)).toBe(0);
  });
  it('is linear across the ±8% roll band', () => {
    expect(huntWinProbability(100, 100)).toBeCloseTo((HUNT_ROLL_MIN + HUNT_ROLL_SPAN - 1) / HUNT_ROLL_SPAN, 9);
    expect(huntWinProbability(100, 100)).toBeCloseTo(0.5, 9);
    expect(huntWinProbability(100, 96)).toBeCloseTo(0.75, 9);
    expect(huntWinProbability(100, 104)).toBeCloseTo(0.25, 9);
  });
});

describe('estimateHuntOutcome', () => {
  const troops: Troops = { militia: 40, archer: 20 };

  it('includes hero attack + hunt bonuses, levels, Monument aura and Monster Tracking', () => {
    const s = setup(3);
    const mon = monster(s);
    const none = estimateHuntOutcome(s, mon, troops, null);
    const bram = estimateHuntOutcome(s, mon, troops, 'warrior');
    const hb = heroBonus(s.heroes.find((h) => h.id === 'warrior'), s);
    // Sir Bram's Vanguard skill also boosts infantry attack, so compare against the class-weighted expectation.
    const inf = 40 * UNITS.militia.attack * (1 + (hb.classAttack.infantry ?? 0));
    const arc = 20 * UNITS.archer.attack * (1 + (hb.classAttack.archer ?? 0));
    const basePow = 40 * UNITS.militia.attack + 20 * UNITS.archer.attack;
    expect(hb.classAttack.infantry ?? 0).toBeGreaterThan(0);
    expect(bram.playerPower / none.playerPower).toBeCloseTo(((inf + arc) / basePow) * (1 + hb.attack + hb.hunt), 9);
    expect(bram.heroPowerAdded).toBeCloseTo(bram.playerPower - none.playerPower, 9);
    expect(bram.heroName).toBe('Sir Bram');
    expect(none.heroName).toBeNull();

    const s2 = setup(3, { tracking: 3, monument: 5, heroLevel: 10 });
    const b2 = estimateHuntOutcome(s2, monster(s2), troops, 'warrior');
    const n2 = estimateHuntOutcome(s2, monster(s2), troops, null);
    expect(n2.playerPower / none.playerPower).toBeCloseTo(1.09, 9);
    const hb2 = heroBonus(s2.heroes.find((h) => h.id === 'warrior'), s2);
    const inf2 = 40 * UNITS.militia.attack * (1 + (hb2.classAttack.infantry ?? 0));
    const arc2 = 20 * UNITS.archer.attack * (1 + (hb2.classAttack.archer ?? 0));
    expect(b2.playerPower / n2.playerPower).toBeCloseTo(((inf2 + arc2) / basePow) * (1 + hb2.attack + hb2.hunt), 9);
    expect(b2.playerPower).toBeGreaterThan(bram.playerPower);
  });

  it('labels no-troop and no-hero selections as neutral', () => {
    const s = setup(4);
    const mon = monster(s);
    const empty = estimateHuntOutcome(s, mon, {}, 'warrior');
    expect(empty.noTroops).toBe(true);
    expect(empty.tone).toBe('neutral');
    expect(empty.winChance).toBe(0);
    expect(estimateHuntOutcome(s, mon, troops, null).tone).toBe('neutral');
  });

  const cases: { name: string; ratio: number; hero: HeroId | null; opts?: Parameters<typeof setup>[1] }[] = [
    { name: 'weak army', ratio: 0.8, hero: 'warrior' },
    { name: 'borderline army', ratio: 1.0, hero: 'warrior' },
    { name: 'slightly favoured army', ratio: 1.04, hero: 'ranger' },
    { name: 'strong army', ratio: 1.3, hero: 'warrior' },
    { name: 'borderline, no hero', ratio: 0.97, hero: null },
    { name: 'borderline with Monster Tracking + Monument', ratio: 1.02, hero: 'warrior', opts: { tracking: 4, drills: 2, monument: 6, heroLevel: 8 } },
  ];
  for (const c of cases) {
    it(`matches simulated hunt outcomes: ${c.name}`, () => {
      const s = setup(9, c.opts);
      const mon = tuneMonster(s, troops, c.hero, c.ratio);
      const est = estimateHuntOutcome(s, mon, troops, c.hero);
      expect(est.ratio).toBeCloseTo(est.playerPower / est.monsterPower, 9);
      const emp = empirical(s, mon, troops, c.hero);
      expect(Math.abs(emp - est.winChance / 100), `${c.name}: simulated ${emp}, estimated ${est.winChance}%`).toBeLessThan(0.07);
    }, 90000);
  }

  it('reports guaranteed and impossible hunts exactly', () => {
    const s = setup(5);
    const strong = tuneMonster(s, troops, 'warrior', 1.2);
    const e1 = estimateHuntOutcome(s, strong, troops, 'warrior');
    expect(e1.winChance).toBe(100);
    expect(e1.label).toBe('Guaranteed Victory (100%)');
    expect(e1.tone).toBe('good');
    expect(empirical(s, strong, troops, 'warrior', 150)).toBe(1);
    const weak = tuneMonster(s, troops, 'warrior', 0.85);
    const e2 = estimateHuntOutcome(s, weak, troops, 'warrior');
    expect(e2.winChance).toBe(0);
    expect(e2.label).toBe('Defeat (0%)');
    expect(e2.tone).toBe('danger');
    expect(empirical(s, weak, troops, 'warrior', 150)).toBe(0);
  });

  it('does not mutate state or consume randomness', () => {
    const s = setup(6);
    const snap = JSON.stringify(s);
    estimateHuntOutcome(s, monster(s), troops, 'warrior');
    expect(JSON.stringify(s)).toBe(snap);
  });
});
