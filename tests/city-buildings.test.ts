// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { parseGameAction, runGameAction } from '../src/game/sim/gameAction';
import { describe, it, expect, vi } from 'vitest';
import { inPlayerZone } from './homezone';
import { newGame, tick, playerTown, upgradeBuilding, trainTroops, startMarch, craftGear, MIN } from '../src/game/sim/engine';
import {
  migrateCityBuildings, getBuildingUpgradeEffects, formatUpgradeEffect, tradeResources, marketRate, marketReceive,
  claimBounty, bountyRewards, gearCosts, warehouseProtection, incomingThreats, runHeroTrial, heroTrialPower,
  unitUnlocked, TRIAL_DAILY_MS,
} from '../src/game/sim/city';
import { BUILDING_IDS, BUILDINGS, NEW_CITY_BUILDINGS } from '../src/game/config/buildings';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const fresh = (seed = 11) => newGame(T0, seed);
function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function rich(s: GameState) {
  const p = playerTown(s);
  p.resources = { food: 1e6, wood: 1e6, stone: 1e6, gold: 1e6 };
  return p;
}

describe('18 city buildings', () => {
  it('all 18 buildings exist in config with art', () => {
    expect(BUILDING_IDS).toHaveLength(18);
    for (const id of NEW_CITY_BUILDINGS) expect(BUILDINGS[id].art).toBe(`city/${id}.webp`);
  });

  it('new games start with only the Castle and resource buildings built', () => {
    const p = playerTown(fresh());
    for (const id of BUILDING_IDS) {
      const startBuilt = ['castle', 'farm', 'lumber', 'quarry'].includes(id);
      expect(p.buildings[id], id).toBe(startBuilt ? 1 : 0);
    }
    expect(BUILDING_IDS.filter((id) => p.buildings[id] === 0)).toHaveLength(14);
  });

  it('existing saves get the 8 new buildings at level 0 and keep old levels', () => {
    const s = fresh();
    const p = playerTown(s);
    Object.assign(p.buildings, { barracks: 3, walls: 2, hospital: 2, herohall: 1, academy: 4, castle: 5 });
    for (const t of s.towns) for (const b of NEW_CITY_BUILDINGS) delete (t.buildings as Record<string, number>)[b];
    delete s.city;
    const store = memStorage();
    saveGame(store, s);
    const loaded = loadGame(store, T0 + 1000).state;
    const lp = playerTown(loaded);
    expect(lp.buildings).toMatchObject({ castle: 5, barracks: 3, walls: 2, hospital: 2, herohall: 1, academy: 4 });
    for (const b of NEW_CITY_BUILDINGS) expect(lp.buildings[b], b).toBe(0);
    for (const t of loaded.towns) for (const b of NEW_CITY_BUILDINGS) expect(typeof t.buildings[b]).toBe('number');
    expect(loaded.city?.trialsCleared).toBe(0);
  });

  it('new buildings unlock at the right Castle level', () => {
    const s = fresh();
    const p = rich(s);
    expect(upgradeBuilding(s, 'player', 'warehouse', T0)).toBeNull();
    p.buildQueue = [];
    expect(upgradeBuilding(s, 'player', 'marketplace', T0)).toMatch(/Castle Lv 5/);
    expect(upgradeBuilding(s, 'player', 'embassy', T0)).toMatch(/Castle Lv 5/);
    p.buildings.castle = 5;
    expect(upgradeBuilding(s, 'player', 'embassy', T0)).toBeNull();
  });
});

describe('upgrade effect previews', () => {
  it('returns non-empty from → to lines for all 18 buildings (0→1 and 1→2)', () => {
    const s = fresh();
    const p = playerTown(s);
    for (const id of BUILDING_IDS) {
      for (const [a, b] of [[0, 1], [1, 2]]) {
        const fx = getBuildingUpgradeEffects(s, p, id, a, b);
        expect(fx.length, `${id} ${a}->${b}`).toBeGreaterThan(0);
        for (const e of fx) {
          expect(e.from.length).toBeGreaterThan(0);
          expect(e.to.length).toBeGreaterThan(0);
          expect(formatUpgradeEffect(e)).toContain('→');
        }
      }
    }
  });

  it('resource production preview matches the live production rate', () => {
    const s = fresh();
    const p = playerTown(s);
    p.buildings.lumber = 5;
    const fx = getBuildingUpgradeEffects(s, p, 'lumber', 5, 6);
    expect(fx[0].label).toBe('Wood production');
    const PROD = [120, 145, 175, 210, 250, 300, 355];
    const expectRate = (lvl: number) => PROD[lvl - 1].toLocaleString('en-US') + '/h';
    expect(fx[0].from).toBe(expectRate(5));
    expect(fx[0].to).toBe(expectRate(6));
  });

  it('castle preview lists unlocks and new building previews show their stats', () => {
    const s = fresh();
    const p = playerTown(s);
    const c = getBuildingUpgradeEffects(s, p, 'castle', 4, 5).map(formatUpgradeEffect).join(' | ');
    expect(c).toContain('Marketplace');
    expect(c).toContain('Embassy');
    expect(c).toContain('Max building level: 5 → 6');
    expect(getBuildingUpgradeEffects(s, p, 'warehouse', 0, 1).map(formatUpgradeEffect)).toContain('Protected per resource: 0 → 80 (+80)');
    const market = getBuildingUpgradeEffects(s, p, 'marketplace', 1, 2).map(formatUpgradeEffect);
    expect(market).toContain('Market tax (burned): 15% → 14.5%');
    expect(market).toContain('Max per trade: 500 → 650 (+150)');
    expect(market).toContain('Daily trade volume: 3,200 → 4,400 (+1,200)');
    expect(market.some((x) => x.startsWith('Open listings: 3 → 3'))).toBe(true);
    expect(getBuildingUpgradeEffects(s, p, 'smithy', 0, 1).map(formatUpgradeEffect)).toContain('Gear forge discount: +0% → +5% (+5%)');
  });
});

describe('new building mechanics', () => {
  function raid(warehouse: number) {
    const s = fresh(3);
    const p = playerTown(s);
    p.buildings.warehouse = warehouse;
    p.resources = { food: 100, wood: 100, stone: 100, gold: 100 };
    p.troops = {};
    const bot = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t))!;
    bot.troops = { militia: 500 };
    s.createdAt = T0 - 10 * 60 * MIN;
    expect(startMarch(s, bot.owner, { kind: 'attack', targetId: p.id, troops: { militia: 400 }, heroId: null }, T0)).toBeNull();
    const m = s.marches.find((x) => x.owner === bot.owner && x.kind === 'attack')!;
    // freeze production so only plunder changes stores
    for (const t of s.towns) t.buildings.farm = t.buildings.lumber = t.buildings.quarry = t.buildings.goldmine = 0;
    tick(s, m.arriveAt + 1);
    return { s, p };
  }

  it('Warehouse protects resources from raids', () => {
    const none = raid(0);
    const prot = raid(1);
    expect(warehouseProtection(playerTown(prot.s))).toBe(80);
    const lostNone = 100 - none.p.resources.food;
    const lostProt = 100 - prot.p.resources.food;
    expect(lostNone).toBeGreaterThan(0);
    expect(lostProt).toBeLessThan(lostNone);
    for (const k of ['food', 'wood', 'stone', 'gold'] as const) expect(prot.p.resources[k]).toBeGreaterThanOrEqual(80 - 1);
  });

  it('Marketplace exchanges resources at 50% at every level', () => {
    const s = fresh();
    const p = rich(s);
    expect(tradeResources(s, 'food', 'wood')).toMatch(/Marketplace/);
    p.buildings.marketplace = 1;
    expect(marketRate(1)).toBeCloseTo(0.5);
    expect(marketRate(10)).toBeCloseTo(0.5);
    expect(marketRate(15)).toBeCloseTo(0.5);
    expect(marketRate(20)).toBeCloseTo(0.5);
    expect(marketRate(25)).toBeCloseTo(0.5);
    const wood = p.resources.wood;
    expect(tradeResources(s, 'food', 'wood')).toBeNull();
    expect(p.resources.wood - wood).toBe(marketReceive(1));
    expect(marketReceive(1)).toBe(30);
    p.buildings.marketplace = 2;
    expect(marketReceive(2)).toBe(30);
    expect(tradeResources(s, 'gold', 'gold')).toMatch(/different/);
  });

  it('Smithy discounts gear upgrades', () => {
    const s = fresh();
    const p = rich(s);
    s.materials = 1000;
    const hero = s.heroes.find((h) => h.unlocked)!;
    hero.gear.weapon = 2; // upgrading to tier 3 costs 20 materials / 350 gold before discounts
    const base = gearCosts(s, 3);
    p.buildings.smithy = 10;
    const disc = gearCosts(s, 3);
    expect(disc.materials).toBeLessThan(base.materials);
    expect(disc.gold).toBeLessThan(base.gold);
    const m0 = s.materials, g0 = p.resources.gold;
    expect(craftGear(s, hero.id, 'weapon')).toBeNull();
    expect(m0 - s.materials).toBe(disc.materials);
    expect(g0 - p.resources.gold).toBe(disc.gold);
  });

  it('Tavern bounties grant rewards and go on cooldown', () => {
    const s = fresh();
    const p = rich(s);
    expect(claimBounty(s, 1, 'warrior', T0)).toMatch(/Tavern/);
    p.buildings.tavern = 2;
    const hero = s.heroes.find((h) => h.id === 'warrior')!;
    const xp0 = hero.xp, med0 = s.medals;
    const r = bountyRewards(2, 1);
    expect(claimBounty(s, 1, 'warrior', T0)).toBeNull();
    expect(hero.xp + (hero.level > 1 ? 1e9 : 0)).toBeGreaterThanOrEqual(xp0 + r.xp - 1e9);
    expect(s.medals).toBe(med0 + r.medals);
    expect(claimBounty(s, 1, 'warrior', T0 + MIN)).toMatch(/not ready/);
    expect(claimBounty(s, 1, 'warrior', T0 + 31 * MIN)).toBeNull();
  });

  it('ignores retired Embassy actions without changing active timers', () => {
    const s = fresh();
    const p = rich(s);
    p.buildings.embassy = 3;
    p.buildings.castle = 8;
    expect(upgradeBuilding(s, 'player', 'castle', T0)).toBeNull();
    const end = p.buildQueue[0].endsAt;
    const parsed = parseGameAction({ type: 'game_action', action: 'embassy_aid', args: ['build'] });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(runGameAction(s, parsed.command, T0, { userId: 'legacy', isLeader: true, inSharedAlliance: false })).toBeNull();
    expect(p.buildQueue[0].endsAt).toBe(end);
  });

  it('Watchtower reports incoming enemy marches', () => {
    const s = fresh();
    const p = playerTown(s);
    const bot = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t))!;
    bot.troops = { militia: 100 };
    expect(incomingThreats(s)).toHaveLength(0);
    expect(startMarch(s, bot.owner, { kind: 'attack', targetId: p.id, troops: { militia: 50 }, heroId: null }, T0)).toBeNull();
    const th = incomingThreats(s);
    expect(th).toHaveLength(1);
    expect(th[0].kind).toBe('attack');
    expect(th[0].troopCount).toBe(50);
    expect(th[0].attackerName).toBe(bot.name);
  });

  it('Siege Workshop trains siege units', () => {
    const s = fresh();
    const p = rich(s);
    expect(trainTroops(s, 'player', 'ram', 1, T0)).toMatch(/Barracks/);
    p.buildings.siegeWorkshop = 5;
    expect(unitUnlocked(p, 'ram')).toBe(true);
    expect(unitUnlocked(p, 'catapult')).toBe(false);
    expect(trainTroops(s, 'player', 'ram', 2, T0)).toBeNull();
    const fast = p.trainQueue[0].endsAt - T0;
    p.trainQueue = [];
    p.buildings.siegeWorkshop = 10;
    p.research.siegeEngineering = 5;
    expect(trainTroops(s, 'player', 'catapult', 1, T0)).toBeNull();
    p.trainQueue = [];
    p.buildings.siegeWorkshop = 0;
    p.buildings.barracks = 5;
    expect(trainTroops(s, 'player', 'ram', 2, T0)).toBeNull();
    expect(p.trainQueue[0].endsAt - T0).toBeGreaterThan(fast);
  });

  it('Hero Monument runs Hero Stage Trials and grants rewards', () => {
    const s = fresh();
    const p = playerTown(s);
    expect(runHeroTrial(s, 1, T0).error).toMatch(/Monument/);
    p.buildings.heroMonument = 1;
    expect(runHeroTrial(s, 2, T0).error).toMatch(/Stage 1/);
    const med0 = s.medals, mat0 = s.materials;
    expect(heroTrialPower(s)).toBeGreaterThan(0);
    const r = runHeroTrial(s, 1, T0);
    expect(r.error).toBeNull();
    expect(r.result?.win).toBe(true);
    expect(s.medals).toBeGreaterThan(med0);
    expect(s.materials).toBeGreaterThan(mat0);
    expect(s.city?.trialsCleared).toBe(1);
    expect(runHeroTrial(s, 1, T0 + MIN).error).toMatch(/daily/);
    expect(runHeroTrial(s, 1, T0 + TRIAL_DAILY_MS + 1).error).toBeNull();
  });
});

void migrateCityBuildings;
