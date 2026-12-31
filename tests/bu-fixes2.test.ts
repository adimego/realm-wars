
import { describe, it, expect } from 'vitest';
import {
  newGame, tick, playerTown, trainTroops, startResearch, upgradeBuilding, cancelQueueJob,
  projectedBuilding, projectedResearch, buildingCost, researchCost, buildQueueLockReason,
  researchQueueLockReason,
} from '../src/game/sim/engine';
import { unitUnlocked, unitLockText, unitResearchText } from '../src/game/sim/city';
import { UNITS, UNIT_IDS } from '../src/game/config/units';
import { BUILDINGS, BUILDING_IDS } from '../src/game/config/buildings';
import { RESEARCH, type ResearchId } from '../src/game/config/research';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, humanTown, projectStateForPlayer,
} from '../src/game/sim/multiplayer';
import type { Res, Town } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const KEYS: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];
const high = UNIT_IDS.filter((u) => UNITS[u].tier >= 3);

function solo() {
  const s = newGame(T0, 7);
  s.bots = [];
  const p = playerTown(s);
  for (const b of BUILDING_IDS) p.buildings[b] = 25;
  p.resources = { food: 1e8, wood: 1e8, stone: 1e8, gold: 1e8 };
  p.research = {};
  return { s, p };
}
function mp() {
  const w = createMultiplayerWorld(42, T0);
  joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
  const p = humanTown(w, 'alice')!;
  for (const b of BUILDING_IDS) p.buildings[b] = 25;
  p.resources = { food: 1e8, wood: 1e8, stone: 1e8, gold: 1e8 };
  p.research = {};
  return { w, p };
}
function spent(before: Res, t: Town): Res {
  return Object.fromEntries(KEYS.map((k) => [k, before[k] - t.resources[k]])) as unknown as Res;
}
const total = (c: Res) => KEYS.reduce((n, k) => n + c[k], 0);

describe('troop tier research gating', () => {
  it('defines completed Academy research for every T3+ unit', () => {
    expect(high).toHaveLength(12);
    for (const u of high) {
      const req = UNITS[u].prereqResearch;
      expect(req, u).toBeDefined();
      expect(req!.level, u).toBe((UNITS[u].tier - 1) * 5 - 5);
    }
  });

  it.each(high)('%s stays locked in Solo until research completes, including queued training', (u) => {
    const { s, p } = solo();
    const req = UNITS[u].prereqResearch!;
    p.troops[u] = 3;
    for (const [id] of Object.entries(RESEARCH)) p.research[id as ResearchId] = 25;
    p.research[req.id] = req.level - 1;
    expect(startResearch(s, 'player', req.id, T0)).toBeNull();
    const before = { ...p.resources };
    expect(unitUnlocked(p, u)).toBe(false);
    expect(unitLockText(u, p)).toContain(unitResearchText(u)!);
    expect(trainTroops(s, 'player', u, 1, T0)).toContain(unitResearchText(u)!);
    expect(p.resources).toEqual(before);

    expect(trainTroops(s, 'player', 'militia', 1, T0)).toBeNull();
    const queuedBefore = { ...p.resources };
    expect(trainTroops(s, 'player', u, 1, T0)).toContain(unitResearchText(u)!);
    expect(p.trainNext ?? null).toBeNull();
    expect(p.resources).toEqual(queuedBefore);
    p.trainQueue = [];

    // A legacy unlock does not bypass research.
    p.grandfatheredUnits = [u];
    expect(unitUnlocked(p, u)).toBe(false);
    expect(unitLockText(u, p)).toContain(unitResearchText(u)!);
    delete p.grandfatheredUnits;

    tick(s, p.researchQueue[0].endsAt);
    expect(p.research[req.id]).toBe(req.level);
    expect(unitUnlocked(p, u)).toBe(true);
    expect(p.troops[u]).toBe(3);
    expect(trainTroops(s, 'player', u, 1, s.lastTick)).toBeNull();
  });

  it('still requires the training building level after research is complete', () => {
    const { s, p } = solo();
    for (const u of high) {
      const d = UNITS[u];
      p.research[d.prereqResearch!.id] = d.prereqResearch!.level;
      p.buildings.barracks = 1;
      p.buildings.siegeWorkshop = 1;
      expect(unitUnlocked(p, u), u).toBe(false);
      expect(trainTroops(s, 'player', u, 1, T0), u).not.toBeNull();
    }
  });

  it('rejects locked T3+ training commands on the Multiplayer server', () => {
    const { w, p } = mp();
    for (const u of high) {
      const req = UNITS[u].prereqResearch!;
      for (const id of Object.keys(RESEARCH) as ResearchId[]) p.research[id] = 25;
      p.research[req.id] = req.level - 1;
      const t = humanTown(w, 'alice')!;
      t.researchQueue = [{ research: req.id, toLevel: req.level, startedAt: T0, endsAt: T0 + 60_000 }];
      t.trainQueue = [];
      t.trainNext = null;
      const before = { ...t.resources };
      expect(applyPlayerCommand(w, 'alice', { type: 'train_troops', unit: u, count: 1 }).ok, u).toBe(false);
      humanTown(w, 'alice')!.trainQueue = [{ unit: 'militia', count: 1, startedAt: T0, endsAt: T0 + 60_000 }];
      expect(applyPlayerCommand(w, 'alice', { type: 'train_troops', unit: u, count: 1 }).ok, u).toBe(false);
      expect(humanTown(w, 'alice')!.resources).toEqual(before);

      const unlocked = humanTown(w, 'alice')!;
      unlocked.trainQueue = [];
      unlocked.researchQueue = [];
      unlocked.research[req.id] = req.level;
      expect(applyPlayerCommand(w, 'alice', { type: 'train_troops', unit: u, count: 1 }), u).toEqual({ ok: true });
    }
    expect(applyPlayerCommand(w, 'alice', { type: 'train_troops', unit: 'toString' as never, count: 1 }).ok).toBe(false);
  });

  it('cancels and refunds an older saved queued batch that starts before research completes', () => {
    const { s, p } = solo();
    const paid = { food: 80, wood: 40, stone: 8, gold: 28 };
    p.trainQueue = [{ unit: 'militia', count: 1, startedAt: T0, endsAt: T0 + 1000 }];
    p.trainNext = { unit: 'knight', count: 1, paid };
    p.troops.knight = 4;
    tick(s, T0 + 1000);
    expect(p.trainQueue.some((j) => j.unit === 'knight')).toBe(false);
    expect(p.trainNext ?? null).toBeNull();
    expect(p.troops.knight).toBe(4);
    expect(s.reports.some((r) => r.title === 'Queued training cancelled')).toBe(true);
  });
});

describe('queued upgrade costs and requirements', () => {
  it('charges each successive building and research level and completes both', () => {
    const { s, p } = solo();
    p.buildings.barracks = 5;
    p.research.farming = 2;

    let before = { ...p.resources };
    expect(upgradeBuilding(s, 'player', 'barracks', T0)).toBeNull();
    expect(spent(before, p)).toEqual(buildingCost('barracks', 6));
    expect(projectedBuilding(p, 'barracks')).toBe(6);
    before = { ...p.resources };
    expect(upgradeBuilding(s, 'player', 'barracks', T0)).toBeNull();
    expect(spent(before, p)).toEqual(buildingCost('barracks', 7));
    expect(p.buildNext!.toLevel).toBe(7);
    expect(total(p.buildNext!.paid!)).toBeGreaterThan(total(p.buildQueue[0].paid!));
    expect(projectedBuilding(p, 'barracks')).toBe(7);

    before = { ...p.resources };
    expect(startResearch(s, 'player', 'farming', T0)).toBeNull();
    expect(spent(before, p)).toEqual(researchCost('farming', 3, p));
    before = { ...p.resources };
    expect(startResearch(s, 'player', 'farming', T0)).toBeNull();
    expect(spent(before, p)).toEqual(researchCost('farming', 4, p));
    expect(p.researchNext!.toLevel).toBe(4);
    expect(total(p.researchNext!.paid!)).toBeGreaterThan(total(p.researchQueue[0].paid!));
    expect(projectedResearch(p, 'farming')).toBe(4);

    expect(cancelQueueJob(s, 'build', 1, T0)).toBeNull();
    expect(projectedBuilding(p, 'barracks')).toBe(6);
    expect(upgradeBuilding(s, 'player', 'barracks', T0)).toBeNull();

    tick(s, p.buildQueue[0].endsAt);
    expect(p.buildings.barracks).toBe(6);
    expect(p.buildQueue[0].toLevel).toBe(7);
    tick(s, p.buildQueue[0].endsAt);
    expect(p.buildings.barracks).toBe(7);
    expect(p.research.farming).toBe(4);
  });

  it('uses effective levels for maximum levels and prerequisites', () => {
    const { s, p } = solo();
    p.buildings.barracks = BUILDINGS.barracks.maxLevel - 1;
    expect(upgradeBuilding(s, 'player', 'barracks', T0)).toBeNull();
    expect(buildQueueLockReason(p, 'barracks', true)).toBe('Already at max level');
    let before = { ...p.resources };
    expect(upgradeBuilding(s, 'player', 'barracks', T0)).toContain('max level');
    expect(p.resources).toEqual(before);

    p.buildQueue = [];
    p.buildings.castle = 5;
    p.buildings.barracks = 5;
    expect(upgradeBuilding(s, 'player', 'barracks', T0)).toBeNull(); // to 6
    expect(upgradeBuilding(s, 'player', 'barracks', T0)).toBe('Upgrade the Castle first.');
    p.buildQueue = [];
    expect(upgradeBuilding(s, 'player', 'castle', T0)).toBeNull(); // castle to 6
    expect(p.buildNext ?? null).toBeNull();
    p.buildings.barracks = 6;
    expect(upgradeBuilding(s, 'player', 'barracks', T0)).toBeNull(); // projected castle 6 allows 7

    p.research.farming = RESEARCH.farming.maxLevel - 1;
    expect(startResearch(s, 'player', 'farming', T0)).toBeNull();
    before = { ...p.resources };
    expect(startResearch(s, 'player', 'farming', T0)).toContain('max level');
    expect(p.resources).toEqual(before);

    p.researchQueue = [];
    p.buildings.academy = 3;
    p.research.farming = 2;
    expect(startResearch(s, 'player', 'farming', T0)).toBeNull();
    expect(researchQueueLockReason(p, 'farming')).toBe('Requires Academy Lv 4');
    expect(startResearch(s, 'player', 'farming', T0)).toBe('Requires Academy Lv 4.');

    // A different queued item does not change this item's next level.
    p.buildQueue = []; p.buildNext = null;
p.buildings.lumber = 3;
    p.buildings.farm = 3;
    expect(upgradeBuilding(s, 'player', 'lumber', T0)).toBeNull();
    before = { ...p.resources };
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toBeNull();
    expect(p.buildNext!.toLevel).toBe(4);
    expect(spent(before, p)).toEqual(buildingCost('farm', 4));
  });

  it('charges the same successive costs on the Multiplayer server', () => {
    const { w } = mp();
    const town = () => humanTown(w, 'alice')!;
    town().buildings.barracks = 5;
    town().research.farming = 2;

    for (const level of [6, 7]) {
      const before = { ...town().resources };
      expect(applyPlayerCommand(w, 'alice', { type: 'upgrade_building', building: 'barracks' })).toEqual({ ok: true });
      expect(spent(before, town())).toEqual(buildingCost('barracks', level));
    }
    for (const level of [3, 4]) {
      const before = { ...town().resources };
      const cost = researchCost('farming', level, town());
      expect(applyPlayerCommand(w, 'alice', { type: 'start_research', research: 'farming' })).toEqual({ ok: true });
      expect(spent(before, town())).toEqual(cost);
    }
    const view = projectStateForPlayer(w, 'alice');
    expect(projectedBuilding(playerTown(view), 'barracks')).toBe(7);
    expect(projectedResearch(playerTown(view), 'farming')).toBe(4);

    town().buildQueue = []; town().buildNext = null;
    town().researchQueue = []; town().researchNext = null;
    town().buildings.barracks = 24;
    town().research.farming = 24;
    expect(applyPlayerCommand(w, 'alice', { type: 'upgrade_building', building: 'barracks' })).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'alice', { type: 'upgrade_building', building: 'barracks' }).ok).toBe(false);
    expect(applyPlayerCommand(w, 'alice', { type: 'start_research', research: 'farming' })).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'alice', { type: 'start_research', research: 'farming' }).ok).toBe(false);
  });
});
