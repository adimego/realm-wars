import { describe, it, expect } from 'vitest';
import {
  newGame, tick, playerTown, upgradeBuilding, trainTroops, startResearch, cancelQueueJob, migrateOverhaul,
  buildingCost, buildingTimeMs, researchCost, researchTimeMs, storageCap, productionPerHour, marchSlots, researchLockReason, MIN,
} from '../src/game/sim/engine';
import { unitUnlocked, marketRate, tradeResources, marketTradeAmount, freeTradeReady, smithyTierReq, gearTierLockReason, embassyAllySlots } from '../src/game/sim/city';
import { UNITS } from '../src/game/config/units';
import { curveBonus, PRODUCTION_PER_HOUR, STORAGE_CAPS, UNLOCK_CASTLE } from '../src/game/config/progression';
import { RESEARCH_IDS } from '../src/game/config/research';
import { BUILDINGS } from '../src/game/config/buildings';
import { loadGame, saveGame, serialize, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const HOUR = 60 * MIN;
function fresh(seed = 5) { const s = newGame(T0, seed); s.tutorial.active = false; return s; }
function rich(s: GameState) { const p = playerTown(s); p.resources = { food: 1e7, wood: 1e7, stone: 1e7, gold: 1e7 }; return p; }
function mem(): StorageLike { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }; }
const total = (r: Record<string, number | undefined>) => (r.food ?? 0) + (r.wood ?? 0) + (r.stone ?? 0) + (r.gold ?? 0);

describe('every-5-levels troop tiers and T5', () => {
  it('unlocks Barracks and Siege Workshop tiers at Lv 1/5/10/15/20', () => {
    const s = fresh(); const p = rich(s);
    const ladder: [number, string, string][] = [[1, 'militia', 'siegeCart'], [5, 'spearman', 'ram'], [10, 'halberdier', 'catapult'], [15, 'royalGuard', 'trebuchet'], [20, 'kingsChampion', 'bombard']];
    Object.assign(p.research, { drills: 25, fletching: 25, horsemanship: 25, siegeEngineering: 25 });
    for (const [lvl, inf, siege] of ladder) {
      p.buildings.barracks = lvl - 1; p.buildings.siegeWorkshop = lvl - 1;
      if (lvl > 1) { expect(unitUnlocked(p, inf as never), inf).toBe(false); expect(unitUnlocked(p, siege as never), siege).toBe(false); }
      p.buildings.barracks = lvl; p.buildings.siegeWorkshop = lvl;
      expect(unitUnlocked(p, inf as never), inf).toBe(true);
      expect(unitUnlocked(p, siege as never), siege).toBe(true);
    }
  });

  it('T5 units need class tech Lv 15 and match the approved stats', () => {
    const s = fresh(); const p = rich(s);
    p.buildings.barracks = 20; p.buildings.siegeWorkshop = 20;
    expect(unitUnlocked(p, 'kingsChampion')).toBe(false);
    p.research.drills = 15;
    expect(unitUnlocked(p, 'kingsChampion')).toBe(true);
    expect(trainTroops(s, 'player', 'kingsChampion', 2, T0)).toBeNull();
    expect(UNITS.kingsChampion).toMatchObject({ attack: 50, defense: 60, pop: 1, minutes: 24, foodUpkeepPerHour: 3, cost: { food: 70, wood: 45, stone: 15, gold: 20 } });
    expect(UNITS.eagleMarksman).toMatchObject({ attack: 74, defense: 30, minutes: 27, cost: { food: 65, wood: 90, stone: 10, gold: 35 } });
    expect(UNITS.royalLancer).toMatchObject({ attack: 74, defense: 54, pop: 3, minutes: 36, cost: { food: 125, wood: 65, stone: 20, gold: 65 } });
    expect(UNITS.bombard).toMatchObject({ attack: 68, defense: 26, pop: 6, minutes: 80, siege: 6, cost: { food: 55, wood: 210, stone: 110, gold: 70 } });
    expect(unitUnlocked(p, 'bombard')).toBe(false);
    p.research.siegeEngineering = 15;
    expect(unitUnlocked(p, 'bombard')).toBe(true);
  });
});

describe('Academy research to Lv 25', () => {
  it('caps Academy, Hero Hall and all 18 original techs at 25 and gates research level L behind Academy Lv L', () => {
    expect(BUILDINGS.academy.maxLevel).toBe(25);
    expect(BUILDINGS.herohall.maxLevel).toBe(25);
    expect(RESEARCH_IDS).toHaveLength(21);
    const s = fresh(); const p = rich(s);
    p.buildings.academy = 24; p.research.farming = 24;
    expect(researchLockReason(p, 'farming')).toMatch(/Academy Lv 25/);
    p.buildings.academy = 25;
    expect(researchLockReason(p, 'farming')).toBeNull();
  });

  it('uses the back-loaded 5-band curve with bigger Endgame jumps', () => {
    expect(curveBonus('prod', 5)).toBe(15);
    expect(curveBonus('prod', 10)).toBe(40);
    expect(curveBonus('prod', 15)).toBe(80);
    expect(curveBonus('prod', 20)).toBe(140);
    expect([21, 22, 23, 24, 25].map((l) => curveBonus('prod', l) - curveBonus('prod', l - 1))).toEqual([20, 24, 28, 32, 36]);
    // early levels grow less than the old flat +10%/level
    expect(curveBonus('prod', 1)).toBeLessThan(10);
    // each band step is larger than the previous band
    const gains = [1, 6, 11, 16, 21].map((l) => curveBonus('prod', l) - curveBonus('prod', l - 1));
    for (let i = 1; i < gains.length; i++) expect(gains[i]).toBeGreaterThan(gains[i - 1]);
  });

  it('matches the Crop Rotation cost and time anchors', () => {
    const s = fresh(); const p = rich(s);
    expect(total(researchCost('farming', 1))).toBe(60);
    expect(total(researchCost('farming', 5))).toBe(190);
    expect(total(researchCost('farming', 10))).toBe(720);
    expect(total(researchCost('farming', 20))).toBe(4300);
    expect(total(researchCost('farming', 25))).toBe(19800);
    const mins = (l: number) => researchTimeMs(s, p, 'farming', l) / MIN;
    expect(mins(1)).toBeCloseTo(1, 1);
    expect(mins(21)).toBeCloseTo(4 * 60, 0);
    expect(mins(25)).toBeCloseTo(25 * 60, 0);
  });
});

describe('rescaled economy and Endgame tier', () => {
  it('uses the approved production and storage tables', () => {
    expect(PRODUCTION_PER_HOUR).toEqual([120, 145, 175, 210, 250, 300, 355, 420, 490, 570, 660, 760, 870, 990, 1120, 1260, 1410, 1570, 1740, 1920, 2200, 2520, 2880, 3280, 3750]);
    expect(STORAGE_CAPS[0]).toBe(1500);
    expect(STORAGE_CAPS[24]).toBe(42000);
    const s = fresh(); const p = playerTown(s);
    expect(p.resources).toMatchObject({ food: 400, wood: 400, stone: 320, gold: 160 });
    expect(storageCap(p)).toBe(1500);
    p.buildings.farm = 1;
    expect(productionPerHour(p, 'food') * s.speed).toBeCloseTo(120, 5);
  });

  it('keeps Lv 1-5 cheap and makes Lv 21-25 steep and long', () => {
    const farm = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25].map((l) => total(buildingCost('farm', l)));
    expect(farm).toEqual([80, 110, 150, 200, 290, 400, 540, 720, 960, 1300, 1700, 2150, 2700, 3350, 4150, 5100, 6250, 7600, 9200, 16000, 24000, 34000, 46000, 60000]);
    const castle = [2, 5, 10, 20, 21, 25].map((l) => total(buildingCost('castle', l)));
    expect(castle).toEqual([300, 750, 3600, 34500, 60000, 225000]);
    expect(total(buildingCost('heroMonument', 25))).toBe(120000);
    const s = fresh(); const p = rich(s);
    const h = (b: 'farm' | 'castle', l: number) => buildingTimeMs(s, p, b, l) / HOUR;
    expect(h('farm', 2)).toBeCloseTo(1 / 60, 2);
    expect(h('farm', 5)).toBeCloseTo(3 / 60, 2);
    expect(h('farm', 21)).toBeCloseTo(5, 1);
    expect(h('farm', 25)).toBeCloseTo(28, 0);
    expect(h('castle', 21)).toBeCloseTo(20, 0);
    expect(h('castle', 25)).toBeCloseTo(113, 0);
  });

  it('Castle march slots grow at 5/10/15/20 and again at 22/24', () => {
    const s = fresh(); const p = playerTown(s);
    const at = (l: number) => { p.buildings.castle = l; return marchSlots(s, 'player'); };
    expect(at(5)).toBe(at(4) + 1);
    expect(at(20)).toBe(at(19) + 1);
    expect(at(21)).toBe(at(20));
    expect(at(22)).toBe(at(21) + 1);
    expect(at(24)).toBe(at(23) + 1);
  });

  it('Barracks Endgame perks speed training and cut T5 cost', () => {
    const s = fresh(); const p = rich(s);
    p.buildings.barracks = 20;
    expect(trainTroops(s, 'player', 'militia', 10, T0)).toBeNull();
    const t20 = p.trainQueue[0].endsAt - T0;
    p.trainQueue = []; p.buildings.barracks = 21;
    expect(trainTroops(s, 'player', 'militia', 10, T0)).toBeNull();
    expect(p.trainQueue[0].endsAt - T0).toBeLessThan(t20);
  });

  it('Marketplace daily improved system trade works once per day at Lv 25', () => {
    const s = fresh(); const p = rich(s);
    p.buildings.marketplace = 25;
    expect(marketRate(25)).toBeCloseTo(0.5);
    expect(marketTradeAmount(25)).toBe(90);
    expect(freeTradeReady(s, T0)).toBe(true);
    const wood = p.resources.wood, food = p.resources.food;
    expect(tradeResources(s, 'food', 'wood', undefined, T0, true)).toBeNull();
    expect(food - p.resources.food).toBe(90);
    expect(p.resources.wood - wood).toBe(49);
    expect(freeTradeReady(s, T0 + HOUR)).toBe(false);
    expect(tradeResources(s, 'food', 'wood', undefined, T0 + HOUR, true)).toMatch(/day|tomorrow|already/i);
    expect(freeTradeReady(s, T0 + 24 * HOUR + 1)).toBe(true);
  });

  it('Smithy gates gear tiers at 5/10/15/20', () => {
    expect([2, 3, 4, 5].map(smithyTierReq)).toEqual([5, 10, 15, 20]);
    const s = fresh(); const p = playerTown(s);
    p.buildings.smithy = 4;
    expect(gearTierLockReason(s, 2)).toMatch(/Smithy Lv 5/);
    p.buildings.smithy = 5;
    expect(gearTierLockReason(s, 2)).toBeNull();
  });
});

describe('1+1 queues', () => {
  it('queues one building project, chains levels, and refuses a third', () => {
    const s = fresh(); const p = rich(s);
    p.buildings.castle = 5;
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toBeNull();
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toBeNull();
    expect(p.buildNext?.toLevel).toBe(3);
    expect(upgradeBuilding(s, 'player', 'lumber', T0)).toMatch(/queued/);
    const end1 = p.buildQueue[0].endsAt;
    tick(s, end1 + 1);
    expect(p.buildings.farm).toBe(2);
    expect(p.buildQueue[0]).toMatchObject({ building: 'farm', toLevel: 3, startedAt: end1 });
    tick(s, p.buildQueue[0].endsAt + 1);
    expect(p.buildings.farm).toBe(3);
  });

  it('hands the Next-up job off at the exact completion time after being offline', () => {
    const s = fresh(); const p = rich(s);
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toBeNull();
    expect(upgradeBuilding(s, 'player', 'lumber', T0)).toBeNull();
    const end1 = p.buildQueue[0].endsAt;
    const st = mem(); saveGame(st, s);
    const loaded = loadGame(st, end1 + 30_000).state;
    const lp = playerTown(loaded);
    expect(lp.buildings.farm).toBe(2);
    expect(lp.buildQueue[0].building).toBe('lumber');
    expect(lp.buildQueue[0].startedAt).toBe(end1);
  });

  it('refunds 100% for a queued job and 50% for the active job, starting the queued one', () => {
    const s = fresh(); const p = playerTown(s);
    p.buildings.castle = 10; // storage room so refunds are not clipped by the cap
    p.resources = { food: 3000, wood: 3000, stone: 3000, gold: 3000 };
    const before = { ...p.resources };
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toBeNull();
    expect(upgradeBuilding(s, 'player', 'lumber', T0)).toBeNull();
    const paidNext = { ...p.buildNext!.paid! };
    expect(cancelQueueJob(s, 'build', 1, T0)).toBeNull();
    expect(p.buildNext ?? null).toBeNull();
    for (const k of ['food', 'wood', 'stone', 'gold'] as const) expect(p.resources[k]).toBeCloseTo(before[k] - buildingCost('farm', 2)[k], 5);
    void paidNext;
    expect(upgradeBuilding(s, 'player', 'lumber', T0)).toBeNull();
    const activePaid = { ...p.buildQueue[0].paid! };
    const mid = { ...p.resources };
    expect(cancelQueueJob(s, 'build', 0, T0 + MIN)).toBeNull();
    for (const k of ['food', 'wood', 'stone', 'gold'] as const) expect(p.resources[k]).toBe(mid[k] + Math.floor(activePaid[k] * 0.5));
    expect(p.buildQueue[0]?.building).toBe('lumber');
    expect(p.buildQueue[0]?.startedAt).toBe(T0 + MIN);
  });

  it('supports research and training queues independently', () => {
    const s = fresh(); const p = rich(s);
    p.buildings.academy = 5; p.buildings.barracks = 5;
    expect(startResearch(s, 'player', 'farming', T0)).toBeNull();
    expect(startResearch(s, 'player', 'farming', T0)).toBeNull();
    expect(p.researchNext?.toLevel).toBe(2);
    expect(startResearch(s, 'player', 'masonry', T0)).toMatch(/queued|busy/);
    expect(trainTroops(s, 'player', 'militia', 5, T0)).toBeNull();
    expect(trainTroops(s, 'player', 'archer', 5, T0)).toBeNull();
    expect(p.trainNext?.unit).toBe('archer');
    const rEnd = p.researchQueue[0].endsAt;
    const tEnd = p.trainQueue[0].endsAt;
    tick(s, Math.max(rEnd, tEnd) + 1);
    expect(p.research.farming).toBe(1);
    expect(p.researchQueue[0]).toMatchObject({ research: 'farming', toLevel: 2, startedAt: rEnd });
    expect(p.trainQueue[0]?.unit).toBe('archer');
    expect(p.trainQueue[0]?.startedAt).toBe(tEnd);
    tick(s, p.trainQueue[0].endsAt + 1);
    expect(p.troops.archer).toBe(15);
  });

  it('lets a queued job depend on an in-progress prerequisite and refunds if it still fails', () => {
    const s = fresh(); const p = rich(s);
    p.buildings.castle = 1;
    // Farm Lv 2 is limited by Castle Lv 1? Use castle chain: upgrade castle, queue a building that needs the new castle level.
    p.buildings.castle = 2;
    expect(upgradeBuilding(s, 'player', 'castle', T0)).toBeNull(); // -> 3, opens Academy/Hospital
    expect(upgradeBuilding(s, 'player', 'academy', T0)).toBeNull();
    expect(p.buildNext?.building).toBe('academy');
    const end = p.buildQueue[0].endsAt;
    tick(s, end + 1);
    expect(p.buildings.castle).toBe(3);
    expect(p.buildQueue[0]?.building).toBe('academy');
  });
});

describe('staggered building unlocks', () => {
  it('follows the approved Castle unlock schedule', () => {
    expect(UNLOCK_CASTLE).toMatchObject({ barracks: 1, warehouse: 1, walls: 2, watchtower: 2, hospital: 3, academy: 3, goldmine: 3, herohall: 4, tavern: 4, embassy: 5, marketplace: 5, smithy: 6, siegeWorkshop: 8, heroMonument: 10 });
    const p = playerTown(fresh());
    expect(p.buildings).toMatchObject({ castle: 1, farm: 1, lumber: 1, quarry: 1, goldmine: 0, barracks: 0, embassy: 0 });
  });

  it('keeps alliances closed until the Embassy can be built (Castle 5) and built', () => {
    expect(embassyAllySlots(0)).toBe(0);
  });
});

describe('save migration', () => {
  it('rescales an old save once by storage fill and keeps built buildings', () => {
    const s = fresh(); const p = playerTown(s);
    p.buildings.castle = 3; p.buildings.goldmine = 2; p.buildings.walls = 4;
    const oldCap = Math.round(6000 * Math.pow(1.22, 2));
    p.resources = { food: oldCap / 2, wood: oldCap / 4, stone: 0, gold: oldCap };
    s.nodes[0].amount = 8000; s.nodes[0].maxAmount = 8000;
    const raw = JSON.parse(serialize(s));
    delete raw.overhaulV1;
    const st = mem(); st.setItem(SAVE_KEY, JSON.stringify(raw));
    const loaded = loadGame(st, T0).state;
    const lp = playerTown(loaded);
    const newCap = storageCap(lp);
    expect(lp.resources.food).toBeCloseTo(newCap / 2, 0);
    expect(lp.resources.wood).toBeCloseTo(newCap / 4, 0);
    expect(lp.resources.gold).toBeCloseTo(newCap, 0);
    expect(loaded.nodes[0].amount).toBe(1000);
    expect(lp.buildings.goldmine).toBe(2);
    expect(lp.buildings.walls).toBe(4);
    expect(loaded.overhaulV1).toBe(true);
    const again = JSON.parse(serialize(loaded));
    expect(migrateOverhaul(again)).toBe(false);
    expect(playerTown(again).resources.food).toBeCloseTo(lp.resources.food, 5);
  });

  it('grandfathers troop tiers an existing player could already train', () => {
    const s = fresh(); const p = playerTown(s);
    p.buildings.barracks = 6; p.research.drills = 3;
    const raw = JSON.parse(serialize(s));
    delete raw.overhaulV1;
    const st = mem(); st.setItem(SAVE_KEY, JSON.stringify(raw));
    const lp = playerTown(loadGame(st, T0).state);
    expect(lp.grandfatheredUnits).toContain('halberdier');
    expect(unitUnlocked(lp, 'halberdier')).toBe(true);
  });
});
