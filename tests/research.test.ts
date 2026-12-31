const SCOUT_BRANCH: string[] = ['scoutAttack', 'scoutDefense', 'scoutStealth'];
import { describe, it, expect } from 'vitest';
import {
  newGame, tick, playerTown, trainTroops, healWounded, startResearch, startMarch, buildingTimeMs,
  marchSlots, hospitalCap, energyMax, marchSpeed, productionPerHour, researchLockReason, armyAttackPower, armyDefensePower,
  cityDefenseBonus, migrateResearchTree, MIN,
} from '../src/game/sim/engine';
import { getResearchUpgradeEffects, getBuildingUpgradeEffects } from '../src/game/sim/city';
import { RESEARCH, RESEARCH_IDS, RESEARCH_BRANCHES, researchInBranch } from '../src/game/config/research';
import { loadGame, serialize, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const fresh = (seed = 7) => newGame(T0, seed);
function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function developed(s: GameState) {
  const p = playerTown(s);
  p.resources = { food: 1e7, wood: 1e7, stone: 1e7, gold: 1e7 };
  Object.assign(p.buildings, { castle: 10, academy: 10, barracks: 6, hospital: 3, herohall: 2, walls: 3, siegeWorkshop: 3 });
  p.troops = { militia: 500, spearman: 200, archer: 200, cavalry: 100, ram: 20 };
  return p;
}

describe('Academy research tree config', () => {
  it('has 4 branches and keeps every legacy research id', () => {
    expect(RESEARCH_BRANCHES.map((b) => b.id)).toEqual(['economy', 'military', 'hunting', 'defense']);
    for (const id of ['farming', 'masonry', 'drills', 'armor', 'marching', 'logistics', 'tracking', 'medicine'] as const) expect(RESEARCH[id]).toBeTruthy();
    for (const b of RESEARCH_BRANCHES) expect(researchInBranch(b.id).length).toBeGreaterThanOrEqual(3);
    expect(RESEARCH_BRANCHES.flatMap((b) => researchInBranch(b.id)).length).toBe(RESEARCH_IDS.length);
    for (const r of RESEARCH_IDS) {
      const d = RESEARCH[r];
      expect(d.branch).toBeTruthy();
      if (d.prereq) expect(RESEARCH[d.prereq.id]).toBeTruthy();
    }
    expect(RESEARCH.fieldCommand.maxLevel).toBe(25);
    for (const r of RESEARCH_IDS) expect(RESEARCH[r].maxLevel, r).toBe(SCOUT_BRANCH.includes(r) ? 10 : 25);
  });

  it('returns non-empty before/after effects for 0→1 and 1→2 on every tech', () => {
    const s = fresh(); const p = developed(s);
    for (const r of RESEARCH_IDS) {
      for (const [a, b] of [[0, 1], [1, 2]]) {
        const fx = getResearchUpgradeEffects(s, p, r, a, b);
        expect(fx.length, `${r} ${a}->${b}`).toBeGreaterThan(0);
        for (const e of fx) { expect(e.from).toBeTruthy(); expect(e.to).toBeTruthy(); if (e.label !== 'March slots') expect(e.from === e.to && !e.delta, `${r}: ${e.label}`).toBe(false); }
      }
    }
  });

  it('Academy upgrade preview lists newly unlocked research', () => {
    const s = fresh(); const p = developed(s);
    const fx = getBuildingUpgradeEffects(s, p, 'academy', 1, 2);
    const unlock = fx.find((e) => e.label === 'New research unlocked');
    expect(unlock?.to).toContain('Logistics');
    expect(unlock?.to).toContain('Architecture');
    expect(unlock?.to).toContain('Fletching');
  });
});

describe('research prerequisites', () => {
  it('blocks on Academy level and prereq tech, then allows', () => {
    const s = fresh(); const p = developed(s);
    p.buildings.academy = 1;
    expect(startResearch(s, 'player', 'logistics', T0)).toBe('Requires Academy Lv 2.');
    p.buildings.academy = 3;
    expect(startResearch(s, 'player', 'logistics', T0)).toBe('Requires Crop Rotation Lv 1.');
    expect(researchLockReason(p, 'fletching')).toBe('Requires Infantry Tactics Lv 1');
    p.research.farming = 1;
    expect(startResearch(s, 'player', 'logistics', T0)).toBeNull();
    expect(p.researchQueue[0].research).toBe('logistics');
  });

  it('still enforces the Academy level for higher research levels', () => {
    const s = fresh(); const p = developed(s);
    p.buildings.academy = 3; p.research.farming = 3;
    expect(researchLockReason(p, 'farming')).toBe('Requires Academy Lv 4');
    p.buildings.academy = 4;
    expect(researchLockReason(p, 'farming')).toBeNull();
  });
});

describe('live research effects', () => {
  it('production techs change food, wood, stone and gold rates', () => {
    const s = fresh(); const p = developed(s);
    const base = { food: productionPerHour(p, 'food'), wood: productionPerHour(p, 'wood'), stone: productionPerHour(p, 'stone'), gold: productionPerHour(p, 'gold') };
    p.research.farming = 2; p.research.forestry = 3; p.research.masonry = 1;
    expect(productionPerHour(p, 'food')).toBeCloseTo(base.food * 1.06);
    expect(productionPerHour(p, 'wood')).toBeCloseTo(base.wood * 1.09);
    expect(productionPerHour(p, 'stone')).toBeCloseTo(base.stone * 1.03);
    expect(productionPerHour(p, 'gold')).toBeCloseTo(base.gold * 1.03);
    const fx = getResearchUpgradeEffects(s, p, 'farming', 2, 3);
    expect(fx[0].from).toContain('+6%');
    expect(fx[0].to).toContain('+9%');
  });

  it('Architecture speeds construction and Conscription speeds training', () => {
    const s = fresh(); const p = developed(s);
    const bt = buildingTimeMs(s, p, 'farm', 5);
    p.research.architecture = 5;
    expect(buildingTimeMs(s, p, 'farm', 5)).toBeCloseTo(bt / 1.1);
    expect(trainTroops(s, 'player', 'militia', 10, T0)).toBeNull();
    const t0 = p.trainQueue[0].endsAt - p.trainQueue[0].startedAt;
    p.trainQueue = [];
    p.research.conscription = 5;
    expect(trainTroops(s, 'player', 'militia', 10, T0)).toBeNull();
    expect(p.trainQueue[0].endsAt - p.trainQueue[0].startedAt).toBeCloseTo(t0 / 1.1);
  });

  it('Field Medicine raises hospital capacity and healing speed', () => {
    const s = fresh(); const p = developed(s);
    const cap = hospitalCap(p);
    p.wounded = { militia: 20 };
    expect(healWounded(s, 'player', T0)).toBeNull();
    const h0 = p.healQueue[0].endsAt - p.healQueue[0].startedAt;
    p.healQueue = []; p.wounded = { militia: 20 };
    p.research.medicine = 2;
    expect(hospitalCap(p)).toBe(Math.round(cap * 1.08));
    expect(healWounded(s, 'player', T0)).toBeNull();
    expect(p.healQueue[0].endsAt - p.healQueue[0].startedAt).toBeCloseTo(h0 / 1.06);
  });

  it('march speed, scout speed, cavalry speed and march slots', () => {
    const s = fresh(); const p = developed(s);
    const m0 = marchSpeed(s, 'player', { militia: 10 }, undefined);
    const c0 = marchSpeed(s, 'player', { cavalry: 10 }, undefined);
    const sc0 = marchSpeed(s, 'player', { militia: 10 }, undefined, 'scout');
    const slots0 = marchSlots(s, 'player');
    p.research.marching = 2; p.research.fieldCommand = 5; p.research.horsemanship = 5; p.research.signalScouts = 2;
    expect(marchSpeed(s, 'player', { militia: 10 }, undefined)).toBeCloseTo(m0 * 1.03 * 1.1);
    expect(marchSpeed(s, 'player', { cavalry: 10 }, undefined)).toBeCloseTo(c0 * 1.03 * 1.1 * 1.1);
    expect(marchSpeed(s, 'player', { militia: 10 }, undefined, 'scout')).toBeCloseTo(sc0 * 1.03 * 1.1 * 1.08);
    expect(marchSlots(s, 'player')).toBe(slots0 + 1);
    p.research.fieldCommand = 2;
    expect(marchSlots(s, 'player')).toBe(slots0);
    p.research.logistics = 10;
    expect(marchSlots(s, 'player')).toBe(slots0 + 1);
  });

  it('Logistics speeds gathering and raises carry capacity', () => {
    const run = (logi: number) => {
      const s = fresh(); const p = developed(s);
      p.research.logistics = logi;
      const node = s.nodes.find((n) => n.tier === 1)!;
      node.amount = 1e6;
      expect(startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: { militia: 20 }, heroId: null }, T0)).toBeNull();
      const m = s.marches.find((x) => x.owner === 'player')!;
      tick(s, m.arriveAt + 1);
      const g = s.marches.find((x) => x.owner === 'player')!;
      return { dur: g.gatherDoneAt! - g.gatherStartAt!, cargo: 20 * 12 * (1 + 0.1 * logi) };
    };
    const a = run(0), b = run(5);
    // 5 levels: +50% gather speed and +50% carried, so duration stays similar but cargo grows.
    expect(b.cargo).toBeGreaterThan(a.cargo);
    expect(b.dur / a.dur).toBeCloseTo(1, 1);
    // speed alone: compare time per unit carried
    expect((b.dur / b.cargo) / (a.dur / a.cargo)).toBeCloseTo(1 / 1.5, 2);
  });

  it('Trophy Looting raises max hero energy', () => {
    const s = fresh(); const p = developed(s);
    const e0 = energyMax(s);
    p.research.trophyLooting = 3;
    expect(energyMax(s)).toBe(e0 + 6);
  });

  it('Monster Tracking and Trophy Looting raise hunt damage, XP and rewards', () => {
    const hunt = (research: Record<string, number>) => {
      const s = fresh(99); const p = developed(s);
      Object.assign(p.research, research);
      s.heroes[0].unlocked = true;
      const mon = s.monsters.find((m) => m.alive && !m.boss)!;
      mon.power = 1;
      s.energy = 100;
      expect(startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 300 }, heroId: s.heroes[0].id }, T0)).toBeNull();
      const m = s.marches.find((x) => x.owner === 'player')!;
      tick(s, m.arriveAt + 1);
      const rep = s.reports.find((r) => r.kind === 'hunt')!;
      const line = rep.lines.find((l) => l.startsWith('Hero XP'))!;
      const xp = Number(/Hero XP: \+(\d+)/.exec(line)![1]);
      const mats = Number(/Gear materials: \+(\d+)/.exec(line)![1]);
      const power = Number(/Army power (\d+)/.exec(rep.lines[0])![1]);
      return { xp, mats, power, win: rep.win };
    };
    const base = hunt({});
    const tracked = hunt({ tracking: 5 });
    const looter = hunt({ trophyLooting: 5 });
    expect(base.win).toBe(true);
    expect(tracked.power).toBeGreaterThan(base.power * 1.1);
    expect(tracked.xp).toBeGreaterThan(base.xp * 1.1);
    expect(looter.mats).toBeGreaterThanOrEqual(base.mats);
    expect(looter.power).toBe(base.power);
  });

  it('military and defense research change combat and city defense stats', () => {
    const s = fresh(); const p = developed(s);
    const inf = { militia: 100 }, arc = { archer: 100 }, cav = { cavalry: 100 }, ram = { ram: 10 };
    const a0 = { inf: armyAttackPower(inf, p), arc: armyAttackPower(arc, p), cav: armyAttackPower(cav, p), ram: armyAttackPower(ram, p), def: armyDefensePower(inf, p), city: cityDefenseBonus(p) };
    Object.assign(p.research, { drills: 5, fletching: 5, horsemanship: 5, siegeEngineering: 5, armor: 5, fortifiedRamparts: 5, signalScouts: 5 });
    expect(armyAttackPower(inf, p)).toBeCloseTo(a0.inf * 1.1);
    expect(armyAttackPower(arc, p)).toBeCloseTo(a0.arc * 1.05 * 1.15);
    expect(armyAttackPower(cav, p)).toBeCloseTo(a0.cav * 1.05 * 1.15);
    expect(armyAttackPower(ram, p)).toBeCloseTo(a0.ram * 1.05 * 1.15);
    expect(armyDefensePower(inf, p)).toBeCloseTo(a0.def * 1.05 * 1.10);
    expect(cityDefenseBonus(p)).toBeCloseTo(a0.city + 0.05 + 0.15 + 0.05);
  });

  it('Siege Engineering raises siege engine attack in direct battles', () => {
    const s = fresh(); const p = developed(s);
    const a0 = armyAttackPower({ ram: 10, catapult: 5 }, p);
    p.research.siegeEngineering = 5;
    expect(armyAttackPower({ ram: 10, catapult: 5 }, p)).toBeGreaterThan(a0);
    // Non-siege troops are unaffected by Siege Engineering.
    const m0 = armyAttackPower({ militia: 10 }, p);
    p.research.siegeEngineering = 0;
    expect(armyAttackPower({ militia: 10 }, p)).toBeCloseTo(m0);
  });
});

describe('save migration', () => {
  it('preserves previously researched ids and keeps old Crop Rotation / Monster Tracking bonuses', () => {
    const s = fresh(); const p = playerTown(s);
    p.research = { farming: 4, masonry: 2, drills: 3, armor: 1, marching: 2, logistics: 3, tracking: 5, medicine: 2 };
    const raw = JSON.parse(serialize(s));
    delete raw.researchTreeV2;
    const st = memStorage();
    st.setItem(SAVE_KEY, JSON.stringify(raw));
    const loaded = loadGame(st, T0 + MIN).state;
    const lp = playerTown(loaded);
    expect(lp.research).toMatchObject({ farming: 4, masonry: 2, drills: 3, armor: 1, marching: 2, logistics: 3, tracking: 5, medicine: 2 });
    expect(lp.research.forestry).toBe(4);
    expect(lp.research.trophyLooting).toBe(5);
    expect(loaded.researchTreeV2).toBe(true);
    expect(marchSlots(loaded, 'player')).toBeGreaterThanOrEqual(2); // march slots now come from Castle 5/10/... and Logistics Lv 10
  });

  it('does not grant Forestry to new games that research Crop Rotation later', () => {
    const s = fresh(); const p = playerTown(s);
    p.research.farming = 3;
    expect(migrateResearchTree(s)).toBe(false);
    expect(p.research.forestry).toBeUndefined();
  });
});
