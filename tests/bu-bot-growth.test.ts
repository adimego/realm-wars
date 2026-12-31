import { newGame, tick, storageCap, rand } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { botGrowthOf, botGrowthTurn, driveFor } from '../src/game/sim/botGrowth';
import { createMultiplayerWorld, joinMultiplayerWorld, projectStateForPlayer, tickMultiplayerWorld } from '../src/game/sim/multiplayer';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 10, 0, 0).getTime();
const MIN = 60_000;
const hooks = (s: GameState) => ({ dist: (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by), rand: () => rand(s) });

function setup(drive: 'ambitious' | 'steady' | 'casual') {
  const s = newGame(T0, 5);
  const b = s.bots[0];
  const t = s.towns.find((x) => x.owner === b.id)!;
  botGrowthOf(s, b.id).drive = drive;
  t.buildings.castle = 4;
  t.buildings.farm = 3; t.buildings.lumber = 3; t.buildings.quarry = 3;
  t.buildings.academy = 3; t.buildings.barracks = 2; t.buildings.warehouse = 3;
  return { s, b, t };
}
function fill(t: ReturnType<typeof setup>['t']) {
  const cap = storageCap(t) * 0.7;
  t.resources = { food: cap, wood: cap, stone: cap, gold: cap };
}

describe('hidden bot drive', () => {
  it('splits bots into ambitious, steady and casual groups', () => {
    const n = { ambitious: 0, steady: 0, casual: 0 };
    const total = 5000;
    for (let i = 1; i <= total; i++) n[driveFor(1234, 'bot' + i)]++;
    expect(n.ambitious / total).toBeGreaterThanOrEqual(0.25);
    expect(n.ambitious / total).toBeLessThanOrEqual(0.30);
    expect(n.steady / total).toBeGreaterThanOrEqual(0.40);
    expect(n.steady / total).toBeLessThanOrEqual(0.50);
    expect(n.casual / total).toBeGreaterThan(0.2);
    expect(n.casual / total).toBeLessThan(0.35);
  });

  it('keeps each trait stable across saves and grants existing bots nothing retroactively', () => {
    const s = newGame(T0, 5);
    tick(s, T0 + 30 * MIN);
    const before = s.bots.map((b) => botGrowthOf(s, b.id).drive);
    const loaded = JSON.parse(JSON.stringify(s)) as GameState;
    tick(loaded, loaded.lastTick + 30 * MIN);
    expect(loaded.bots.map((b) => botGrowthOf(loaded, b.id).drive)).toEqual(before);
    expect(before).toEqual(s.bots.map((b) => driveFor(s.seed, b.id)));

    const x = setup('ambitious');
    x.t.resources = { food: 0, wood: 0, stone: 0, gold: 0 };
    x.t.troops = {};
    botGrowthTurn(x.s, x.b, T0, hooks(x.s));
    expect(x.t.resources).toEqual({ food: 0, wood: 0, stone: 0, gold: 0 });
    expect(botGrowthOf(x.s, x.b.id).claimed).toContain('c1_castle');
    expect(botGrowthOf(x.s, x.b.id).speedups).toBe(0);
  });

  it('keeps ambitious build and research queues busy while awake', () => {
    let build = 0, research = 0, turns = 0;
    for (let i = 0; i < 20; i++) {
      const { s, b, t } = setup('ambitious');
      s.rngState = 100 + i * 17;
      fill(t);
      botGrowthTurn(s, b, T0, hooks(s));
      turns++;
      if (t.buildQueue.length) build++;
      if (t.researchQueue.length) research++;
    }
    expect(build / turns).toBeGreaterThanOrEqual(0.9);
    expect(research / turns).toBeGreaterThanOrEqual(0.9);
  });

  it('prioritizes the Castle and leaves casual development to the old behaviour', () => {
    const a = setup('ambitious');
    a.t.resources = { food: 800, wood: 800, stone: 800, gold: 800 };
    let started = '';
    for (let i = 0; i < 5 && !started; i++) {
      botGrowthTurn(a.s, a.b, T0, hooks(a.s));
      started = a.t.buildQueue[0]?.building ?? '';
    }
    expect(started).toBe('castle');
    const c = setup('casual');
    fill(c.t);
    expect(botGrowthTurn(c.s, c.b, T0, hooks(c.s))).toBe(false);
    expect(c.t.buildQueue).toHaveLength(0);
  });

  it('does nothing for any drive tier while the bot is asleep', () => {
    const s = newGame(T0, 5);
    const bots = s.bots.filter((_, i) => i < 3);
    bots.forEach((b, i) => { botGrowthOf(s, b.id).drive = (['ambitious', 'steady', 'casual'] as const)[i]; });
    for (const b of s.bots) { b.sleepStart = 9; b.sleepEnd = 15; b.nextLoginAt = T0; b.groggyWakeAt = null; }
    const snapshot = () => s.bots.map((b) => {
      const t = s.towns.find((x) => x.owner === b.id)!;
      return JSON.stringify({ last: b.lastActionAt, build: t.buildQueue, research: t.researchQueue, train: t.trainQueue, growth: s.botGrowth![b.id] });
    });
    const before = snapshot();
    tick(s, T0 + 4 * 60 * MIN);
    expect(snapshot()).toEqual(before);
  });

  it('never completes an upgrade instantly, even with speedups', () => {
    const { s, b, t } = setup('ambitious');
    botGrowthTurn(s, b, T0, hooks(s));
    fill(t);
    botGrowthOf(s, b.id).speedups = 500;
    const castle = t.buildings.castle;
    for (let i = 0; i < 5; i++) botGrowthTurn(s, b, T0, hooks(s));
    expect(t.buildings.castle).toBe(castle);
    expect(t.buildQueue.length).toBeGreaterThan(0);
    for (const j of [...t.buildQueue, ...t.researchQueue, ...t.trainQueue]) expect(j.endsAt).toBeGreaterThan(T0);
    const first = { ...t.buildQueue[0] };
    tick(s, T0 + 1);
    expect((t.buildings[first.building] ?? 0)).toBe(first.toLevel - 1);
  });

  it('strips drive and development data from multiplayer client views', () => {
    const w = createMultiplayerWorld(7, T0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Human', now: T0 });
    tickMultiplayerWorld(w, 40 * 60);
    expect(Object.keys(w.state.botGrowth ?? {}).length).toBeGreaterThan(0);
    const view = projectStateForPlayer(w, 'u1');
    expect(view.botGrowth).toBeUndefined();
    expect(JSON.stringify(view)).not.toContain('"botGrowth"');
  });
});
