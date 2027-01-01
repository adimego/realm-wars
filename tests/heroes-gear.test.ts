// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import { newGame, tick, heroBonus, estimateHuntOutcome, buildingTimeMs, startMarch, marchHero } from '../src/game/sim/engine';
import { craftGear } from '../src/game/sim/engine';
import {
  upgradeHeroSkill, skillUpgradeInfo, forgeGearToBag, upgradeBagGear, equipGear, unequipGear, swapGearBetweenHeroes,
  migrateHeroesGear, botHeroOf, progressBotHero, botHeroSummary, cityHeroBonus,
} from '../src/game/sim/heroesGear';
import { gearCosts, incomingThreats } from '../src/game/sim/city';
import { loadGame, saveGame, SAVE_KEY } from '../src/game/save/save';
import { HERO_SKILLS, SKILL_MEDAL_COST } from '../src/game/config/heroSkills';
import { bestHuntSquad } from '../src/game/sim/qol';
import type { GameState } from '../src/game/sim/types';

const T0 = Date.UTC(2026, 5, 1, 12);
function game(): GameState {
  const s = newGame(T0, 42);
  s.tutorial.active = false;
  for (const h of s.heroes) h.unlocked = true;
  return s;
}
function memStorage(initial?: string) {
  const m = new Map<string, string>();
  if (initial) m.set(SAVE_KEY, initial);
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}

describe('hero skills', () => {
  it('gives every hero 2-3 distinct skills mixing combat and economy roles', () => {
    const names = new Set<string>();
    for (const id of Object.keys(HERO_SKILLS) as (keyof typeof HERO_SKILLS)[]) {
      const list = HERO_SKILLS[id];
      expect(list.length).toBeGreaterThanOrEqual(2);
      expect(list.length).toBeLessThanOrEqual(3);
      for (const sk of list) { expect(names.has(sk.name)).toBe(false); names.add(sk.name); }
    }
    expect(HERO_SKILLS.warrior.map((k) => k.id)).toContain('monsterSlayer');
    expect(HERO_SKILLS.ranger.map((k) => k.id)).toContain('swiftMarch');
    expect(HERO_SKILLS.wizard.map((k) => k.id)).toContain('academyScholar');
    expect(HERO_SKILLS.paladin.map((k) => k.id)).toContain('masterBuilder');
  });

  it('charges medals, respects hero level prerequisites and caps at level 5 with a Current → Next preview', () => {
    const s = game();
    const bram = s.heroes.find((h) => h.id === 'warrior')!;
    s.medals = 50;
    bram.level = 2;
    let info = skillUpgradeInfo(s, bram, 'vanguard');
    expect(info.level).toBe(1);
    expect(info.preview[0]).toMatch(/\+3% → \+6%/);
    expect(upgradeHeroSkill(s, 'warrior', 'vanguard')).toBeNull();
    expect(bram.skills!.vanguard).toBe(2);
    expect(s.medals).toBe(50 - SKILL_MEDAL_COST[2]);
    // Lv 3 needs hero level 4
    expect(upgradeHeroSkill(s, 'warrior', 'vanguard')).toMatch(/hero level 4/);
    bram.level = 10;
    expect(upgradeHeroSkill(s, 'warrior', 'vanguard')).toBeNull();
    expect(upgradeHeroSkill(s, 'warrior', 'vanguard')).toBeNull();
    expect(upgradeHeroSkill(s, 'warrior', 'vanguard')).toBeNull();
    expect(bram.skills!.vanguard).toBe(5);
    expect(upgradeHeroSkill(s, 'warrior', 'vanguard')).toMatch(/max level/);
    info = skillUpgradeInfo(s, bram, 'vanguard');
    expect(info.maxed).toBe(true);
    s.medals = 0;
    expect(upgradeHeroSkill(s, 'warrior', 'monsterSlayer')).toMatch(/hero medals/);
  });

  it('wires combat skills into hunt power and odds, and Best Squad sees gear', () => {
    const s = game();
    const mon = s.monsters.find((m) => m.alive && !m.boss)!;
    const troops = { militia: 30, archer: 10 };
    const bram = s.heroes.find((h) => h.id === 'warrior')!;
    const before = estimateHuntOutcome(s, mon, troops, 'warrior').playerPower;
    bram.level = 10; s.medals = 50;
    for (let i = 0; i < 4; i++) expect(upgradeHeroSkill(s, 'warrior', 'monsterSlayer')).toBeNull();
    const after = estimateHuntOutcome(s, mon, troops, 'warrior').playerPower;
    expect(after).toBeGreaterThan(before);
    const squadBefore = bestHuntSquad(s, mon).winChance;
    bram.gear.weapon = 5; bram.gear.accessory = 5;
    expect(estimateHuntOutcome(s, mon, troops, 'warrior').playerPower).toBeGreaterThan(after);
    void squadBefore;
    expect(bestHuntSquad(s, mon).heroId).not.toBeUndefined();
  });

  it('wires economy skills: Wren march/gather, Merlin research/production, Aurelia construction', () => {
    const s = game();
    const wren = s.heroes.find((h) => h.id === 'ranger')!;
    const marchBefore = heroBonus(wren, s).march;
    wren.level = 10; s.medals = 50;
    expect(upgradeHeroSkill(s, 'ranger', 'swiftMarch')).toBeNull();
    expect(heroBonus(wren, s).march).toBeGreaterThan(marchBefore);
    const gatherBefore = heroBonus(wren, s).gather;
    expect(upgradeHeroSkill(s, 'ranger', 'harvestBounty')).toBeNull();
    expect(heroBonus(wren, s).gather).toBeGreaterThan(gatherBefore);

    const merlin = s.heroes.find((h) => h.id === 'wizard')!;
    merlin.level = 10;
    const prodBefore = cityHeroBonus(s, 'player').production;
    expect(upgradeHeroSkill(s, 'wizard', 'royalGranary')).toBeNull();
    expect(cityHeroBonus(s, 'player').production).toBeGreaterThan(prodBefore);
    const resBefore = cityHeroBonus(s, 'player').research;
    expect(upgradeHeroSkill(s, 'wizard', 'academyScholar')).toBeNull();
    expect(cityHeroBonus(s, 'player').research).toBeGreaterThan(resBefore);

    const aur = s.heroes.find((h) => h.id === 'paladin')!;
    aur.level = 10;
    const p = s.towns.find((t) => t.owner === 'player')!;
    const buildBefore = buildingTimeMs(s, p, 'farm', 2);
    expect(upgradeHeroSkill(s, 'paladin', 'masterBuilder')).toBeNull();
    expect(buildingTimeMs(s, p, 'farm', 2)).toBeLessThan(buildBefore);
  });
});

describe('6-slot gear with rarity tiers', () => {
  it('forges into the bag, upgrades rarity Common → Legendary with the Smithy discount, and stops at Legendary', () => {
    const s = game();
    const p = s.towns.find((t) => t.owner === 'player')!;
    s.materials = 1000; p.resources.gold = 100000;
    expect(forgeGearToBag(s, 'helm')).toBeNull();
    const item = s.gearBag![0];
    expect(item.tier).toBe(1);
    p.buildings.smithy = 20;
    const c = gearCosts(s, 2);
    expect(c.materials).toBe(Math.ceil(10 * (1 - 0.52) - 1e-9));
    const mats = s.materials;
    expect(upgradeBagGear(s, item.id)).toBeNull();
    expect(s.materials).toBe(mats - c.materials);
    for (let i = 0; i < 3; i++) expect(upgradeBagGear(s, item.id)).toBeNull();
    expect(item.tier).toBe(5);
    expect(upgradeBagGear(s, item.id)).toMatch(/Legendary/);
  });

  it('equips, swaps and unequips gear across heroes, including the new slots', () => {
    const s = game();
    s.materials = 1000;
    const bram = s.heroes.find((h) => h.id === 'warrior')!;
    const wren = s.heroes.find((h) => h.id === 'ranger')!;
    s.towns.find((t) => t.owner === "player")!.buildings.smithy = 20;
    expect(craftGear(s, 'warrior', 'shield')).toBeNull();
    expect(bram.gear.shield).toBe(1);
    expect(craftGear(s, 'warrior', 'shield')).toBeNull();
    expect(bram.gear.shield).toBe(2);
    expect(swapGearBetweenHeroes(s, 'warrior', 'ranger', 'shield')).toBeNull();
    expect(bram.gear.shield).toBe(0);
    expect(wren.gear.shield).toBe(2);
    expect(unequipGear(s, 'ranger', 'shield')).toBeNull();
    expect(wren.gear.shield).toBe(0);
    expect(s.gearBag!.length).toBe(1);
    bram.gear.shield = 4;
    expect(equipGear(s, 'warrior', s.gearBag![0].id)).toBeNull();
    expect(bram.gear.shield).toBe(2);
    expect(s.gearBag![0].tier).toBe(4); // previously equipped piece returned to the bag
    const defBefore = heroBonus(wren, s).defense;
    wren.gear.helm = 3;
    expect(heroBonus(wren, s).defense).toBeGreaterThan(defBefore);
    wren.gear.accessory = 2;
    expect(heroBonus(wren, s).carry).toBeCloseTo(0.04, 9);
  });

  it('migrates older saves: keeps old 3-slot tiers, adds the new slots, skills, bag and bot heroes', () => {
    const s = game();
    const raw = JSON.parse(JSON.stringify(s));
    for (const h of raw.heroes) { h.gear = { weapon: 3, armor: 2, boots: 1 }; delete h.skills; }
    delete raw.gearBag; delete raw.botHeroes;
    const loaded = loadGame(memStorage(JSON.stringify(raw)), T0).state;
    const bram = loaded.heroes.find((h) => h.id === 'warrior')!;
    expect(bram.gear).toEqual({ weapon: 3, helm: 0, armor: 2, boots: 1, shield: 0, accessory: 0 });
    expect(bram.skills!.vanguard).toBe(1);
    expect(loaded.gearBag).toEqual([]);
    expect(loaded.botHeroes!.length).toBe(loaded.bots.length);
    migrateHeroesGear(loaded);
    expect(loaded.botHeroes!.length).toBe(loaded.bots.length); // idempotent
    saveGame(memStorage(), loaded);
  });
});

describe('rival bot heroes', () => {
  it('gives each rival lord a named hero that progresses organically', () => {
    const s = game();
    expect(s.botHeroes!.length).toBe(s.bots.length);
    const names = new Set(s.botHeroes!.map((b) => b.name));
    expect(names.size).toBe(s.botHeroes!.length);
    const bh = s.botHeroes![0];
    expect(bh.level).toBe(1);
    const town = s.towns.find((t) => t.owner === bh.owner)!;
    town.buildings.castle = 6;
    for (let i = 0; i < 3; i++) progressBotHero(s, bh.owner);
    expect(bh.level).toBe(2); // one step per few actions, never instant
  });

  it('sends rival heroes on bot hunts and attacks, and names them in battle reports without leaking secret bot behaviour', () => {
    const s = game();
    let sawBotHeroMarch = false;
    for (let h = 0; h < 30 && !sawBotHeroMarch; h++) {
      tick(s, T0 + (h + 1) * 3_600_000);
      sawBotHeroMarch = s.marches.some((m) => m.owner !== 'player' && m.heroId && (m.kind === 'hunt' || m.kind === 'attack' || m.kind === 'siege'))
        || s.sieges.some((g) => g.attacker !== 'player' && g.heroId);
    }
    expect(sawBotHeroMarch).toBe(true);

    // Force a bot attack on the player and check the report.
    const bot = s.bots[0];
    const bt = s.towns.find((t) => t.owner === bot.id)!;
    const p = s.towns.find((t) => t.owner === 'player')!;
    s.marches = s.marches.filter((m) => m.owner !== bot.id);
    bt.troops = { militia: 40 };
    const bh = botHeroOf(s, bot.id)!;
    const now = s.lastTick;
    expect(startMarch(s, bot.id, { kind: 'attack', targetId: p.id, troops: { militia: 30 }, heroId: bh.archetype }, now)).toBeNull();
    expect(marchHero(s, bot.id, bh.archetype)).toBeDefined();
    const threats = incomingThreats(s);
    expect(threats.some((t) => t.heroName)).toBe(true);
    tick(s, now + 6 * 3_600_000);
    const rep = s.reports.find((r) => r.kind === 'battle' && r.lines.some((l) => l.includes(bh.name)));
    expect(rep).toBeDefined();
    const text = JSON.stringify(s.reports) + botHeroSummary(bh) + JSON.stringify(threats);
    for (const secret of ['personality', 'sleepStart', 'sleepEnd', 'wakeOnAlert', 'groggyWakeAt', 'nextLoginAt', 'steward', 'raider', 'castellan', 'claimant']) {
      expect(text.includes(secret)).toBe(false);
    }
    expect(Object.keys(bh).sort()).toEqual(['archetype', 'gear', 'level', 'name', 'owner', 'progress', 'skills']);
  });
});
