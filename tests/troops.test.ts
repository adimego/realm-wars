import { describe, it, expect } from 'vitest';
import { inPlayerZone } from './homezone';
import { newGame, tick, playerTown, trainTroops, startMarch, armyCounterAdvantage, tacticalCounterLines, MIN } from '../src/game/sim/engine';
import { unitUnlocked, unitLockText, getBuildingUpgradeEffects } from '../src/game/sim/city';
import { UNITS, UNIT_IDS, unitsOfClass, type UnitClass } from '../src/game/config/units';
import { researchUnitAttackMult, researchUnitDefenseMult } from '../src/game/config/research';
import { loadGame, saveGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const fresh = (seed = 7) => newGame(T0, seed);
function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function rich(s: GameState) {
  const p = playerTown(s);
  p.resources = { food: 1e7, wood: 1e7, stone: 1e7, gold: 1e7 };
  return p;
}

describe('T1-T4 troop ladder', () => {
  it('has 20 units, 4 classes x 5 tiers, with escalating tier power', () => {
    expect(UNIT_IDS).toHaveLength(20);
    for (const id of ['militia', 'spearman', 'archer', 'cavalry', 'ram', 'catapult']) expect(UNIT_IDS).toContain(id);
    for (const cls of ['infantry', 'archer', 'cavalry', 'siege'] as UnitClass[]) {
      const list = unitsOfClass(cls);
      expect(list).toHaveLength(5);
      expect(list.map((u) => UNITS[u].tier)).toEqual([1, 2, 3, 4, 5]);
      for (let i = 1; i < list.length; i++) {
        const a = UNITS[list[i - 1]], b = UNITS[list[i]];
        expect(b.attack + b.defense).toBeGreaterThan(a.attack + a.defense);
        expect(b.minutes).toBeGreaterThan(a.minutes);
      }
    }
    for (const u of UNIT_IDS) {
      const d = UNITS[u];
      expect(d.attack).toBeGreaterThan(0);
      expect(d.defense).toBeGreaterThan(0);
      expect(d.trainedIn).toBe(d.unitClass === 'siege' ? 'siegeWorkshop' : 'barracks');
    }
    expect(UNITS.trebuchet.siege).toBe(4);
    expect(UNITS.siegeCart.siege).toBe(1);
    expect(UNITS.scoutRider.speed).toBeGreaterThan(UNITS.cavalry.speed);
  });

  it('blocks locked units by building level and Academy research, and unlocks once met', () => {
    const s = fresh();
    const p = rich(s);
    p.buildings.barracks = 10;
    p.buildings.siegeWorkshop = 1;
    // Halberdier: Barracks 10 but needs Infantry Tactics Lv 5.
    expect(unitUnlocked(p, 'halberdier')).toBe(false);
    expect(unitLockText('halberdier', p)).toBe('Requires Infantry Tactics Lv 5');
    expect(trainTroops(s, 'player', 'halberdier', 1, T0)).toBe('Requires Infantry Tactics Lv 5.');
    p.research.drills = 5;
    expect(unitUnlocked(p, 'halberdier')).toBe(true);
    expect(trainTroops(s, 'player', 'halberdier', 2, T0)).toBeNull();
    p.trainQueue = [];
    // Royal Guard needs Barracks 15 and Infantry Tactics 10: both reasons listed.
    expect(unitLockText('royalGuard', p)).toBe('Requires Barracks Lv 15 · Infantry Tactics Lv 10');
    // Crossbowman needs Fletching Lv 1.
    p.buildings.barracks = 5;
    expect(trainTroops(s, 'player', 'crossbowman', 1, T0)).toBe('Requires Fletching Lv 1.');
    p.research.fletching = 1;
    expect(trainTroops(s, 'player', 'crossbowman', 1, T0)).toBeNull();
    p.trainQueue = [];
    // Cavalry trains at Barracks Lv 5 with no Horsemanship.
    expect(trainTroops(s, 'player', 'cavalry', 1, T0)).toBeNull();
    p.trainQueue = [];
    // Light Rider at Barracks Lv 1.
    p.buildings.barracks = 1;
    expect(trainTroops(s, 'player', 'scoutRider', 1, T0)).toBeNull();
    p.trainQueue = [];
    // Siege Cart: Siege Workshop Lv 1 only.
    expect(trainTroops(s, 'player', 'siegeCart', 1, T0)).toBeNull();
    p.trainQueue = [];
    p.buildings.siegeWorkshop = 0;
    expect(unitLockText('siegeCart', p)).toBe('Requires Siege Workshop Lv 1');
    // Grand Trebuchet: Siege Workshop Lv 15 + Siege Engineering Lv 10.
    p.buildings.barracks = 15;
    p.buildings.siegeWorkshop = 14;
    expect(unitLockText('trebuchet', p)).toBe('Requires Siege Workshop Lv 15 · Siege Engineering Lv 10');
    p.buildings.siegeWorkshop = 15;
    expect(trainTroops(s, 'player', 'trebuchet', 1, T0)).toBe('Requires Siege Engineering Lv 10.');
    p.research.siegeEngineering = 10;
    expect(trainTroops(s, 'player', 'trebuchet', 1, T0)).toBeNull();
  });

  it('applies Academy class bonuses to T3/T4 units via unitClass', () => {
    const r = { drills: 5, fletching: 5, horsemanship: 5, siegeEngineering: 5, armor: 5 };
    expect(researchUnitAttackMult(r, 'royalGuard')).toBeCloseTo(1.1);
    expect(researchUnitDefenseMult(r, 'halberdier')).toBeCloseTo(1.05 * 1.1);
    expect(researchUnitAttackMult(r, 'marksman')).toBeCloseTo(1.05 * 1.15);
    expect(researchUnitAttackMult(r, 'longbowman')).toBeCloseTo(1.05 * 1.15);
    expect(researchUnitAttackMult(r, 'paladin')).toBeCloseTo(1.05 * 1.15);
    expect(researchUnitAttackMult(r, 'scoutRider')).toBeCloseTo(1.05 * 1.15);
    expect(researchUnitAttackMult(r, 'trebuchet')).toBeCloseTo(1.05 * 1.15);
    expect(researchUnitAttackMult(r, 'siegeCart')).toBeCloseTo(1.05 * 1.15);
    expect(researchUnitDefenseMult(r, 'knight')).toBeCloseTo(1.05);
  });

  it('counter triangle: Infantry > Cavalry > Archers > Infantry', () => {
    expect(armyCounterAdvantage({ militia: 100 }, { cavalry: 100 })).toBeCloseTo(0.2);
    expect(armyCounterAdvantage({ cavalry: 100 }, { archer: 100 })).toBeCloseTo(0.2);
    expect(armyCounterAdvantage({ archer: 100 }, { militia: 100 })).toBeCloseTo(0.2);
    expect(armyCounterAdvantage({ royalGuard: 50 }, { paladin: 50 })).toBeCloseTo(0.2);
    expect(armyCounterAdvantage({ knight: 50 }, { marksman: 50 })).toBeCloseTo(0.2);
    expect(armyCounterAdvantage({ cavalry: 100 }, { militia: 100 })).toBe(0);
    expect(armyCounterAdvantage({ ram: 10 }, { cavalry: 100 })).toBe(0);
    // Mixed enemy: half archers gives cavalry half the bonus.
    expect(armyCounterAdvantage({ cavalry: 100 }, { archer: 50, militia: 50 })).toBeCloseTo(0.1);
    expect(tacticalCounterLines({ scoutRider: 10 }, { longbowman: 10 }, true)).toEqual(['Tactical counter: your Cavalry gained +20% vs enemy Archers.']);
    expect(tacticalCounterLines({ scoutRider: 10 }, { longbowman: 10 }, false)).toEqual(['Tactical counter: enemy Cavalry gained +20% vs your Archers.']);
  });

  it('counter advantage decides close battles and shows in the battle report', () => {
    // Equal raw stats: 100 cavalry (atk 24) vs 150 archers defending (def 8 -> 1200 vs 2400)... use mirrored armies instead.
    let cavWins = 0, infWins = 0;
    for (let seed = 1; seed <= 12; seed++) {
      for (const [atk, def, tally] of [[{ cavalry: 100 }, { archer: 150 }], [{ militia: 300 }, { cavalry: 100 }]] as const) {
        const s = fresh(seed);
        const p = rich(s);
        p.troops = { ...atk };
        const bot = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t))!;
        bot.troops = { ...def };
        bot.buildings.walls = 0;
        expect(startMarch(s, 'player', { kind: 'attack', targetId: bot.id, troops: { ...atk }, heroId: null }, T0)).toBeNull();
        const m = s.marches.find((x) => x.owner === 'player')!;
        tick(s, m.arriveAt + 1);
        const rep = s.reports.find((r) => r.title.startsWith('Battle at'));
        expect(rep).toBeTruthy();
        if (rep!.lines.some((l) => l.includes('Tactical counter: your'))) {
          if ('cavalry' in atk) cavWins++; else infWins++;
        }
      }
    }
    expect(cavWins).toBe(12);
    expect(infWins).toBe(12);
  });

  it('lists newly unlocked troops in Barracks and Siege Workshop upgrade previews', () => {
    const s = fresh();
    const p = playerTown(s);
    const b6 = getBuildingUpgradeEffects(s, p, 'barracks', 9, 10).find((e) => e.label === 'New troops unlocked');
    expect(b6?.to).toContain('Halberdier');
    const b2 = getBuildingUpgradeEffects(s, p, 'barracks', 0, 1).find((e) => e.label === 'New troops unlocked');
    expect(b2?.to).toContain('Light Rider');
    expect(b2?.to).toContain('Archer');
    const w1 = getBuildingUpgradeEffects(s, p, 'siegeWorkshop', 0, 1).find((e) => e.label === 'New siege engine unlocked');
    expect(w1?.to).toContain('Siege Cart');
    expect(w1?.to).not.toContain('Battering Ram');
    const w7 = getBuildingUpgradeEffects(s, p, 'siegeWorkshop', 14, 15).find((e) => e.label === 'New siege engine unlocked');
    expect(w7?.to).toContain('Grand Trebuchet');
  });

  it('loads existing saves that only have the old 6 unit keys', () => {
    const s = fresh();
    const p = playerTown(s);
    p.troops = { militia: 40, spearman: 10, archer: 5, cavalry: 3, ram: 2, catapult: 1 };
    p.wounded = { militia: 2 };
    const store = memStorage();
    saveGame(store, s);
    const raw = JSON.parse(store.getItem(SAVE_KEY)!);
    const pt = raw.towns.find((t: { owner: string }) => t.owner === 'player');
    expect(Object.keys(pt.troops)).toHaveLength(6);
    const loaded = loadGame(store, T0 + MIN).state;
    const lp = playerTown(loaded);
    expect(lp.troops.militia).toBe(40);
    expect(lp.troops.ram).toBe(2);
    for (const u of ['halberdier', 'royalGuard', 'crossbowman', 'marksman', 'scoutRider', 'paladin', 'siegeCart', 'trebuchet'] as const) {
      expect(lp.troops[u] ?? 0).toBe(0);
      expect(lp.wounded[u] ?? 0).toBe(0);
    }
    lp.buildings.barracks = 15;
    lp.research.drills = 10;
    lp.resources = { food: 1e6, wood: 1e6, stone: 1e6, gold: 1e6 };
    expect(trainTroops(loaded, 'player', 'royalGuard', 1, loaded.lastTick)).toBeNull();
  });
});
