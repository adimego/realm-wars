import { describe, it, expect } from 'vitest';
import {
  newGame, tick, playerTown, upgradeBuilding, trainTroops, startMarch, healWounded, startResearch, buildingTimeMs,
  constructLockReason, MIN,
} from '../src/game/sim/engine';
import {
  syncTutorialProgress, advanceTutorial, skipTutorial, restartTutorial, finishTutorial, tutorialNextAvailable,
  nearestResourceNode, nearestTier1Monster, TUTORIAL_STEPS, TUTORIAL_REWARD,
} from '../src/game/sim/tutorial';
import { loadGame, saveGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const fresh = (seed = 7) => newGame(T0, seed);
function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function buildBarracks(s: GameState, t = T0) {
  expect(upgradeBuilding(s, 'player', 'barracks', t)).toBeNull();
  syncTutorialProgress(s, 'city');
  tick(s, t + 6000);
  syncTutorialProgress(s, 'city');
}

describe('starting buildings', () => {
  it('new games start with only the Castle and resource buildings built', () => {
    const p = playerTown(fresh());
    expect(p.buildings).toMatchObject({ castle: 1, farm: 1, lumber: 1, quarry: 1, goldmine: 0, barracks: 0, walls: 0, hospital: 0, herohall: 0, academy: 0 });
  });

  it('bots start fresh at Castle Lv 1 with the same starter city as the player', () => {
    const s = fresh();
    for (const t of s.towns.filter((t) => t.owner !== 'player')) expect(t.buildings).toMatchObject({ castle: 1, farm: 1, lumber: 1, quarry: 1, barracks: 0, walls: 0, hospital: 0, herohall: 0, academy: 0 });
  });

  it('locks construction behind Castle level requirements', () => {
    const s = fresh();
    const p = playerTown(s);
    p.resources = { food: 1e6, wood: 1e6, stone: 1e6, gold: 1e6 };
    expect(constructLockReason(p, 'barracks')).toBeNull();
    expect(constructLockReason(p, 'walls')).toBe('Unlocks at Castle Lv 2');
    expect(upgradeBuilding(s, 'player', 'hospital', T0)).toBe('Unlocks at Castle Lv 3.');
    expect(upgradeBuilding(s, 'player', 'herohall', T0)).toBe('Unlocks at Castle Lv 4.');
    expect(upgradeBuilding(s, 'player', 'academy', T0)).toBe('Unlocks at Castle Lv 3.');
    p.buildings.castle = 3;
    expect(upgradeBuilding(s, 'player', 'hospital', T0)).toBeNull();
    p.buildQueue = [];
    expect(upgradeBuilding(s, 'player', 'academy', T0)).toBeNull();
    p.buildQueue = [];
    expect(upgradeBuilding(s, 'player', 'herohall', T0)).toBe('Unlocks at Castle Lv 4.');
    p.buildings.castle = 4;
    expect(upgradeBuilding(s, 'player', 'herohall', T0)).toBeNull();
    p.buildQueue = [];
    p.buildings.castle = 3;
    expect(upgradeBuilding(s, 'player', 'academy', T0)).toBeNull();
  });

  it('builds the Barracks from level 0 in about 5 seconds', () => {
    const s = fresh();
    expect(buildingTimeMs(s, playerTown(s), 'barracks', 1)).toBe(5000);
    buildBarracks(s);
    expect(playerTown(s).buildings.barracks).toBe(1);
  });

  it('level 0 buildings cannot train, heal or research', () => {
    const s = fresh();
    const p = playerTown(s);
    p.buildings.castle = 5;
    expect(trainTroops(s, 'player', 'militia', 5, T0)).toBe('Build the Barracks first.');
    p.wounded = { militia: 3 };
    expect(healWounded(s, 'player', T0)).toBe('Build the Hospital first.');
    expect(startResearch(s, 'player', 'farming', T0)).toBe('Build the Academy first.');
  });

  it('existing saves keep their building levels', () => {
    const st = memStorage();
    const s = fresh();
    const old = JSON.parse(JSON.stringify(s));
    Object.assign(old.towns[0].buildings, { barracks: 3, walls: 2, hospital: 2, herohall: 1, academy: 4 });
    delete old.tutorial;
    st.setItem(SAVE_KEY, JSON.stringify(old));
    const loaded = loadGame(st, T0 + MIN).state;
    expect(playerTown(loaded).buildings).toMatchObject({ barracks: 3, walls: 2, hospital: 2, herohall: 1, academy: 4 });
  });
});

describe('beginner tutorial', () => {
  it('new games start the tutorial at step 0', () => {
    expect(fresh().tutorial).toMatchObject({ active: true, step: 0, completed: false, rewardClaimed: false });
  });

  it('existing saves without tutorial data load as completed', () => {
    const st = memStorage();
    const old = JSON.parse(JSON.stringify(fresh()));
    delete old.tutorial;
    st.setItem(SAVE_KEY, JSON.stringify(old));
    const loaded = loadGame(st, T0).state;
    expect(loaded.tutorial).toMatchObject({ active: false, step: TUTORIAL_STEPS, completed: true, rewardClaimed: true });
  });

  it('walks through build, train, map, gather and hunt automatically', () => {
    const s = fresh();
    advanceTutorial(s); // Let's Go
    expect(s.tutorial.step).toBe(1);

    // Upgrading a farm does not satisfy the "build the Barracks" step.
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toBeNull();
    syncTutorialProgress(s, 'city');
    expect(s.tutorial.step).toBe(1);
    tick(s, playerTown(s).buildQueue[0].endsAt + 1);

    expect(upgradeBuilding(s, 'player', 'barracks', s.lastTick)).toBeNull();
    syncTutorialProgress(s, 'city');
    expect(s.tutorial.step).toBe(2);
    tick(s, s.lastTick + 6000);
    expect(playerTown(s).buildings.barracks).toBe(1);

    expect(trainTroops(s, 'player', 'militia', 5, s.lastTick)).toBeNull();
    syncTutorialProgress(s, 'city');
    expect(s.tutorial.step).toBe(3);

    syncTutorialProgress(s, 'city');
    expect(s.tutorial.step).toBe(3);
    syncTutorialProgress(s, 'map');
    expect(s.tutorial.step).toBe(4);

    const node = nearestResourceNode(s)!;
    expect(node).toBeTruthy();
    expect(startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: { militia: 10 }, heroId: null }, s.lastTick)).toBeNull();
    syncTutorialProgress(s, 'map');
    expect(s.tutorial.step).toBe(5);

    const mon = nearestTier1Monster(s)!;
    expect(mon.boss).toBe(false);
    expect(startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 10 }, heroId: 'warrior' }, s.lastTick)).toBeNull();
    syncTutorialProgress(s, 'map');
    expect(s.tutorial.step).toBe(6);
  });

  it('grants the starter gift once and replay never grants it twice', () => {
    const s = fresh();
    s.tutorial.step = 6;
    const p = playerTown(s);
    const before = { ...p.resources };
    const sp = s.speedups;
    expect(finishTutorial(s)).toBe(true);
    expect(p.resources.food).toBe(before.food + TUTORIAL_REWARD.food);
    expect(p.resources.gold).toBe(before.gold + TUTORIAL_REWARD.gold);
    expect(s.speedups).toBe(sp + TUTORIAL_REWARD.speedupMin);
    expect(s.tutorial).toMatchObject({ active: false, completed: true, rewardClaimed: true });

    restartTutorial(s);
    expect(s.tutorial).toMatchObject({ active: true, step: 0, completed: false, replay: true, rewardClaimed: true });
    s.tutorial.step = 6;
    const food = p.resources.food;
    expect(finishTutorial(s)).toBe(false);
    expect(p.resources.food).toBe(food);
  });

  it('skip ends the tutorial without a reward', () => {
    const s = fresh();
    skipTutorial(s);
    expect(s.tutorial).toMatchObject({ active: false, completed: true, rewardClaimed: false });
  });

  it('replay offers Next when a build is already running, and progress persists', () => {
    const st = memStorage();
    const s = fresh();
    const p = playerTown(s);
    p.buildings.barracks = 1;
    skipTutorial(s);
    restartTutorial(s);
    advanceTutorial(s);
    expect(s.tutorial.step).toBe(1);
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toBeNull();
    // Queue was started after entering the step, so it advances on its own.
    syncTutorialProgress(s, 'city');
    expect(s.tutorial.step).toBe(2);

    restartTutorial(s);
    advanceTutorial(s);
    // Build queue already running when the step begins: no auto-advance, but Next is offered.
    expect(p.buildQueue.length).toBe(1);
    syncTutorialProgress(s, 'city');
    expect(s.tutorial.step).toBe(1);
    expect(tutorialNextAvailable(s)).toBe(true);

    saveGame(st, s);
    const loaded = loadGame(st, T0).state;
    expect(loaded.tutorial).toMatchObject({ active: true, step: 1, replay: true });
  });
});
