import { describe, it, expect } from 'vitest';
import { newGame, playerTown, cityDefenseBonus, trainTroops, startResearch, MIN } from '../src/game/sim/engine';
import {
  watchtowerThreatIntel, watchtowerIntelLabel, watchtowerNewIntel, watchtowerNextIntel, watchtowerDefenseBonus,
  roughArmySize, approximateTroopTotal, incomingThreats, getBuildingUpgradeEffects,
  smithyDiscountAt, marketRate, barracksTrainSpeedBonus, academyResearchSpeedBonus, embassyAllySlots,
  type IncomingThreat,
} from '../src/game/sim/city';
import { BUILDINGS } from '../src/game/config/buildings';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const fresh = (seed = 7) => newGame(T0, seed);

const threat: IncomingThreat = {
  id: 'm1', kind: 'attack', arriveAt: T0 + 10 * MIN, attackerName: 'Ironvale',
  troops: { militia: 300, archer: 120, cavalry: 37 }, troopCount: 457, heroName: 'Sir Bram',
};

describe('Watchtower intel progression (max level 25)', () => {
  it('spaces intel milestones across the level range', () => {
    expect(BUILDINGS.watchtower.maxLevel).toBe(25);
    expect(watchtowerIntelLabel(0)).toBe('None');
    expect(watchtowerIntelLabel(1)).toBe('Incoming alerts');
    expect(watchtowerIntelLabel(3)).toBe('Incoming alerts');
    expect(watchtowerIntelLabel(4)).toBe('Incoming alerts');
    expect(watchtowerIntelLabel(5)).toBe('Attacker name');
    expect(watchtowerIntelLabel(10)).toBe('Rough army size');
    expect(watchtowerIntelLabel(15)).toBe('Hero & march type');
    expect(watchtowerIntelLabel(20)).toBe('Unit types');
    expect(watchtowerIntelLabel(21)).toBe('Unit types');
    expect(watchtowerIntelLabel(24)).toBe("Attacker's alliance tag");
    expect(watchtowerIntelLabel(25)).toBe('Exact unit counts');
  });

  it('Lv 1 keeps incoming alerts but hides attacker, size, hero and troops', () => {
    const v = watchtowerThreatIntel(1, threat);
    expect(v.attackerName).toBeNull();
    expect(v.sizeLabel).toBeNull();
    expect(v.heroKnown).toBe(false);
    expect(v.kind).toBeNull();
    expect(v.unitTypes).toBeNull();
    expect(v.exactTroops).toBeNull();
    expect(v.next).toEqual({ level: 5, name: 'Attacker name' });
  });

  it('Lv 3 no longer reveals exact unit counts, hero or attacker', () => {
    const v = watchtowerThreatIntel(3, threat);
    expect(v.exactTroops).toBeNull();
    expect(v.exactTotal).toBeNull();
    expect(v.heroKnown).toBe(false);
    expect(v.attackerName).toBeNull();
    expect(v.unitTypes).toBeNull();
  });

  it('reveals attacker at Lv 5, rough size at Lv 10, hero and march type at Lv 15', () => {
    expect(watchtowerThreatIntel(4, threat).attackerName).toBeNull();
    expect(watchtowerThreatIntel(5, threat).attackerName).toBe('Ironvale');
    expect(watchtowerThreatIntel(9, threat).sizeLabel).toBeNull();
    expect(watchtowerThreatIntel(10, threat).sizeLabel).toBe('Medium force');
    expect(watchtowerThreatIntel(14, threat).heroKnown).toBe(false);
    const v = watchtowerThreatIntel(15, threat);
    expect(v.heroKnown).toBe(true);
    expect(v.kind).toBe('Attack');
    expect(v.unitTypes).toBeNull();
    expect(v.exactTroops).toBeNull();
  });

  it('shows unit types and an approximate total from Lv 20, exact counts only from Lv 25', () => {
    const v = watchtowerThreatIntel(20, threat);
    expect(v.unitTypes).toEqual(['militia', 'archer', 'cavalry']);
    expect(v.approxTotal).toBe(450);
    expect(v.approxTotal).not.toBe(threat.troopCount);
    expect(v.exactTroops).toBeNull();
    expect(watchtowerThreatIntel(24, threat).exactTroops).toBeNull();
    const e = watchtowerThreatIntel(25, threat);
    expect(e.exactTroops).toEqual(threat.troops);
    expect(e.exactTotal).toBe(457);
    expect(e.approxTotal).toBeNull();
    expect(e.next).toBeNull();
  });

  it('classifies rough army sizes and rounds approximate totals', () => {
    expect(roughArmySize(40)).toBe('Small force');
    expect(roughArmySize(300)).toBe('Medium force');
    expect(roughArmySize(900)).toBe('Large force');
    expect(roughArmySize(5000)).toBe('Massive force');
    expect(approximateTroopTotal(1234)).toBe(1200);
    expect(approximateTroopTotal(4321)).toBe(4500);
  });

  it('every level, including middle tiers, raises garrison defense used in combat', () => {
    const s = fresh();
    const p = playerTown(s);
    let prev = cityDefenseBonus(p);
    for (let l = 1; l <= 25; l++) {
      p.buildings.watchtower = l;
      const now = cityDefenseBonus(p);
      expect(now).toBeGreaterThan(prev);
      expect(watchtowerDefenseBonus(p)).toBeCloseTo(0.02 * l + (l >= 21 ? 0.02 : 0) + (l >= 23 ? 0.02 : 0) + (l >= 25 ? 0.04 : 0));
      prev = now;
    }
  });

  it('upgrade previews show defense gains and the next intel unlock', () => {
    const s = fresh();
    const p = playerTown(s);
    const mid = getBuildingUpgradeEffects(s, p, 'watchtower', 5, 6);
    expect(mid.find((e) => e.label === 'Garrison defense')?.delta).toBe('+2%');
    expect(mid.find((e) => e.label === 'Next intel unlock')?.to).toBe('Rough army size at Lv 10');
    const up = getBuildingUpgradeEffects(s, p, 'watchtower', 24, 25);
    expect(up.find((e) => e.label === 'Unlocks intel')?.to).toBe('Exact unit counts');
    expect(watchtowerNewIntel(2, 3)).toEqual([]);
    expect(watchtowerNextIntel(25)).toBeNull();
  });

  it('still lists incoming marches for the Watchtower', () => {
    const s: GameState = fresh();
    expect(incomingThreats(s)).toHaveLength(0);
  });
});

describe('other buildings keep improving past their old caps', () => {
  it('Smithy discount continues past Lv 8 up to 57% at Lv 25', () => {
    expect(smithyDiscountAt(1)).toBeCloseTo(0.05);
    expect(smithyDiscountAt(8)).toBeCloseTo(0.4);
    expect(smithyDiscountAt(9)).toBeCloseTo(0.41);
    expect(smithyDiscountAt(20)).toBeCloseTo(0.52);
    expect(smithyDiscountAt(25)).toBeCloseTo(0.68);
  });

  it('Marketplace rate keeps improving after Lv 11', () => {
    expect(marketRate(1)).toBeCloseTo(0.65);
    expect(marketRate(10)).toBeCloseTo(0.86);
    expect(marketRate(15)).toBeCloseTo(0.92);
    expect(marketRate(20)).toBeCloseTo(0.96);
    for (let l = 2; l <= 25; l++) expect(marketRate(l)).toBeGreaterThanOrEqual(marketRate(l - 1));
    expect(marketRate(25)).toBeCloseTo(0.985);
  });

  it('Embassy ally slots are spaced out, with Lv 1-2 unchanged', () => {
    expect(embassyAllySlots(1)).toBe(1);
    expect(embassyAllySlots(2)).toBe(1);
    expect(embassyAllySlots(5)).toBe(2);
    expect(embassyAllySlots(10)).toBe(3);
    expect(embassyAllySlots(15)).toBe(4);
    const s = fresh();
    const fx = getBuildingUpgradeEffects(s, playerTown(s), 'embassy', 9, 10);
    expect(fx.find((e) => e.label === 'Allied lord slots')).toMatchObject({ from: '2', to: '3' });
  });

  it('Barracks levels speed up training', () => {
    const run = (lvl: number) => {
      const s = fresh();
      const p = playerTown(s);
      p.buildings.barracks = lvl;
      p.resources = { food: 1e6, wood: 1e6, stone: 1e6, gold: 1e6 };
      expect(trainTroops(s, 'player', 'militia', 10, T0)).toBeNull();
      return p.trainQueue[0].endsAt - T0;
    };
    expect(barracksTrainSpeedBonus(20)).toBeCloseTo(0.2);
    expect(run(20)).toBeLessThan(run(10));
    expect(run(10) / run(20)).toBeCloseTo(1.2 / 1.1, 3);
  });

  it('Academy levels speed up research', () => {
    const run = (lvl: number) => {
      const s = fresh();
      const p = playerTown(s);
      p.buildings.academy = lvl;
      p.resources = { food: 1e6, wood: 1e6, stone: 1e6, gold: 1e6 };
      expect(startResearch(s, 'player', 'farming', T0)).toBeNull();
      return p.researchQueue[0].endsAt - T0;
    };
    expect(academyResearchSpeedBonus(20)).toBeCloseTo(0.4);
    expect(run(9) / run(20)).toBeCloseTo(1.4 / 1.18, 3);
  });
});
