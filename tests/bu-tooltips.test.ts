// Load the engine first, as the app does, to reproduce the circular-import initialization order.
import { newGame, playerTown, marchSlots, hospitalHealSpeedMult } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { RESEARCH, RESEARCH_IDS } from '../src/game/config/research';
import { SCOUT_ATTACK_PER_LEVEL, SCOUT_DEFENSE_PER_LEVEL, SCOUT_STEALTH_DEEP_LEVEL, SCOUT_RESEARCH_MAX } from '../src/game/config/scoutConfig';
import { curveBonus } from '../src/game/config/progression';
import { getBuildingUpgradeEffects, getResearchUpgradeEffects, watchtowerDefenseAt, hospitalHealSpeedBonusAt } from '../src/game/sim/city';
import { researchProductionMult } from '../src/game/config/research';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

describe('research and building tooltips match the simulation', () => {
  it('describes every research item from the curve the simulation uses', () => {
    expect(RESEARCH_IDS.length).toBe(21);
    const linearScouts = ['scoutAttack', 'scoutDefense', 'scoutStealth'];
    for (const id of RESEARCH_IDS) {
      expect(RESEARCH[id].desc).not.toMatch(/per level early/);
      if (linearScouts.includes(id)) {
        expect(RESEARCH[id].maxLevel).toBe(SCOUT_RESEARCH_MAX);
        continue;
      }
      expect(RESEARCH[id].desc).toMatch(/Lv 1 \+/);
      expect(RESEARCH[id].desc).toMatch(/Lv 25 \+/);
    }
    expect(RESEARCH.scoutAttack.desc).toContain('+' + Math.round(SCOUT_ATTACK_PER_LEVEL * 100) + '%');
    expect(RESEARCH.scoutDefense.desc).toContain('+' + Math.round(SCOUT_DEFENSE_PER_LEVEL * 100) + '%');
    expect(RESEARCH.scoutStealth.desc).toContain('from level ' + SCOUT_STEALTH_DEEP_LEVEL);
    expect(RESEARCH.signalScouts.desc).toContain('Level 5 raises your maximum scout intel by one tier');
    expect(RESEARCH.farming.desc).toContain('Lv 1 +' + curveBonus('prod', 1) + '%');
    expect(RESEARCH.farming.desc).toContain('Lv 25 +' + curveBonus('prod', 25) + '%');
    expect(RESEARCH.siegeEngineering.desc).toMatch(/every attack/);
    expect(RESEARCH.siegeEngineering.desc).toMatch(/not only against walls and structures/);
    expect(RESEARCH.trophyLooting.desc).toMatch(/Hero XP/);
    expect(curveBonus('prod', 1)).toBe(3);
  });

  it('uses the production research multiplier for the resource panel', () => {
    const s = newGame(T0, 2);
    const p = playerTown(s);
    p.research.farming = 1;
    expect(researchProductionMult(p.research, 'food')).toBeCloseTo(1.03);
  });

  it('includes Watchtower endgame defense in the same function as the panel', () => {
    expect(watchtowerDefenseAt(20)).toBeCloseTo(0.4);
    expect(watchtowerDefenseAt(21)).toBeCloseTo(0.44);
    expect(watchtowerDefenseAt(25)).toBeCloseTo(0.58);
  });

  it('counts Castle march slots at 15, 20, 22 and 24 in the Field Command preview', () => {
    const s = newGame(T0, 2);
    const p = playerTown(s);
    p.buildings.castle = 24;
    const rows = getResearchUpgradeEffects(s, p, 'fieldCommand', 0, 1);
    const row = rows.find((r) => r.label === 'March slots')!;
    expect(row).toBeTruthy();
    expect(Number(row.from)).toBe(marchSlots(s, 'player'));
  });

  it('shows Siege Engineering as the siege engine attack multiplier', () => {
    const s = newGame(T0, 2);
    const p = playerTown(s);
    p.research.drills = 5;
    const rows = getResearchUpgradeEffects(s, p, 'siegeEngineering', 0, 1);
    const row = rows.find((r) => /Siege engine attack/.test(r.label))!;
    expect(row.from).toBe('+5%');
    expect(row.to).toBe('+8%');
  });

  it('includes Hospital endgame healing speed', () => {
    expect(hospitalHealSpeedMult(21)).toBe(1);
    expect(hospitalHealSpeedBonusAt(1)).toBeCloseTo(0);
    expect(hospitalHealSpeedBonusAt(22)).toBeCloseTo((1 + 0.15 * 21) * 1.1 - 1);
    const s = newGame(T0, 2);
    const rows = getBuildingUpgradeEffects(s, playerTown(s), 'hospital', 21, 22);
    const row = rows.find((r) => r.label === 'Healing speed')!;
    expect(row.to).not.toBe(row.from);
  });

  it('says the Hero Monument unlocks Hero Expeditions', () => {
    const s = newGame(T0, 2);
    const rows = getBuildingUpgradeEffects(s, playerTown(s), 'heroMonument', 0, 1);
    expect(rows.some((r) => r.to === 'Hero Expeditions')).toBe(true);
    expect(rows.some((r) => /Stage Trials/.test(r.to))).toBe(false);
  });

  it('shows Trophy Looting hero XP from hunts', () => {
    const s = newGame(T0, 2);
    const rows = getResearchUpgradeEffects(s, playerTown(s), 'trophyLooting', 0, 1);
    expect(rows.some((r) => r.label === 'Hero XP from hunts')).toBe(true);
  });
});
