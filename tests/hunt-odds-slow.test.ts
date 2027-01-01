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

describe('estimateHuntOutcome',
 () => {
  const troops: Troops = { militia: 40, archer: 20 };
  const cases: { name: string; ratio: number; hero: HeroId | null; opts?: Parameters<typeof setup>[1] }[] = [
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
    }, 180000);
  }

})
