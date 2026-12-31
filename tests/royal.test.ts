import { describe, it, expect } from 'vitest';
import {
  newGame, playerTown, grandPalace, tick,
  assignRoyalTitle, revokeRoyalTitle, activateRoyalDecree, royalBuffsFor, royalTitleOf, syncRoyal,
  activeRoyalDecree, decreeCooldownLeft, hallOfMonarchs, gameHoursMs, royalTitleCandidates, botConsiderRoyal,
  migrateAlliances, productionPerHour, buildingTimeMs, travelMs, trainTroops, healWounded, startResearch,
} from '../src/game/sim/engine';
import { loadGame, saveGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const MIN = 60_000;
const HOUR = 60 * MIN;
const FRI = new Date(2026, 11, 25, 12, 0, 0).getTime();

function mem(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function game(monarch: string | null = 'player'): GameState {
  const s = newGame(FRI);
  grandPalace(s)!.owner = monarch;
  syncRoyal(s, FRI);
  return s;
}
const allyOf = (s: GameState) => { const id = s.bots[0].id; migrateAlliances(s); s.alliance!.members = [id]; return id; };
const rivalOf = (s: GameState) => s.bots.map((b) => b.id).find((id) => !(s.alliance?.members ?? []).includes(id))!;

describe('royal titles', () => {
  it('only the reigning monarch can grant or revoke titles', () => {
    const s = game('player');
    const rival = rivalOf(s);
    expect(assignRoyalTitle(s, rival, 'duke', rival, FRI)).toMatch(/Monarch/);
    expect(assignRoyalTitle(s, 'player', 'duke', 'player', FRI)).toBeNull();
    expect(royalTitleOf(s, 'player')).toBe('duke');
    expect(revokeRoyalTitle(s, rival, 'duke', FRI)).toMatch(/Monarch/);
    expect(revokeRoyalTitle(s, 'player', 'duke', FRI)).toBeNull();
    expect(royalTitleOf(s, 'player')).toBeNull();
    const v = game(null);
    expect(assignRoyalTitle(v, 'player', 'duke', 'player', FRI)).toMatch(/vacant/);
  });

  it('titles go only to the monarch or allied lords', () => {
    const s = game('player');
    expect(assignRoyalTitle(s, 'player', 'marshal', rivalOf(s), FRI)).toMatch(/allied/);
    const ally = allyOf(s);
    expect(royalTitleCandidates(s, 'player')).toContain(ally);
    expect(assignRoyalTitle(s, 'player', 'marshal', ally, FRI)).toBeNull();
    expect(royalTitleOf(s, ally)).toBe('marshal');
  });

  it('each title has one holder and each lord holds at most one title', () => {
    const s = game('player');
    const ally = allyOf(s);
    assignRoyalTitle(s, 'player', 'duke', 'player', FRI);
    assignRoyalTitle(s, 'player', 'architect', ally, FRI);
    // reassigning the duke title to the ally moves the ally off architect
    expect(assignRoyalTitle(s, 'player', 'duke', ally, FRI)).toBeNull();
    expect(royalTitleOf(s, ally)).toBe('duke');
    expect(royalTitleOf(s, 'player')).toBeNull();
    expect(s.kingdom!.royal!.titles.architect).toBeUndefined();
    // granting the player a second title moves them off the first
    assignRoyalTitle(s, 'player', 'warden', 'player', FRI);
    assignRoyalTitle(s, 'player', 'marshal', 'player', FRI);
    expect(royalTitleOf(s, 'player')).toBe('marshal');
    expect(s.kingdom!.royal!.titles.warden).toBeUndefined();
  });

  it('titles clear and a new reign is logged when the Grand Palace changes hands', () => {
    const s = game('player');
    assignRoyalTitle(s, 'player', 'duke', 'player', FRI);
    const before = hallOfMonarchs(s).length;
    expect(before).toBe(1);
    const rival = rivalOf(s);
    grandPalace(s)!.owner = rival;
    tick(s, FRI + 1000);
    expect(royalTitleOf(s, 'player')).toBeNull();
    const hall = hallOfMonarchs(s);
    expect(hall.length).toBe(before + 1);
    expect(hall[0].monarch).toBe(rival);
    expect(hall[0].reignNumber).toBe(2);
    expect(hall[0].name).toBe(s.towns.find((t) => t.owner === rival)!.name);
    // the old monarch can no longer use powers
    expect(activateRoyalDecree(s, 'player', 'harvest', FRI + 2000)).toMatch(/Monarch/);
  });

  it('caps the Hall of Monarchs at 20 reigns', () => {
    const s = game('player');
    const ids = ['player', ...s.bots.map((b) => b.id)];
    for (let i = 0; i < 30; i++) { grandPalace(s)!.owner = ids[i % ids.length] === grandPalace(s)!.owner ? ids[(i + 1) % ids.length] : ids[i % ids.length]; syncRoyal(s, FRI + i * 1000); }
    expect(s.kingdom!.royal!.reigns.length).toBe(20);
    expect(hallOfMonarchs(s)[0].reignNumber).toBe(s.kingdom!.royal!.reignCount);
  });
});

describe('royal decrees', () => {
  it('only the monarch can proclaim, lasts 4 game hours with a 12 game-hour cooldown', () => {
    const s = game('player');
    expect(activateRoyalDecree(s, rivalOf(s), 'harvest', FRI)).toMatch(/Monarch/);
    expect(activateRoyalDecree(s, 'player', 'harvest', FRI)).toBeNull();
    expect(activeRoyalDecree(s, FRI)!.id).toBe('harvest');
    expect(activateRoyalDecree(s, 'player', 'builders', FRI + MIN)).toMatch(/already/);
    const dur = gameHoursMs(s, 4), cd = gameHoursMs(s, 12);
    expect(dur).toBe(12 * MIN);
    expect(cd).toBe(36 * MIN);
    expect(activeRoyalDecree(s, FRI + dur - 1)).not.toBeNull();
    expect(activeRoyalDecree(s, FRI + dur)).toBeNull();
    expect(activateRoyalDecree(s, 'player', 'builders', FRI + dur + MIN)).toMatch(/cooldown/);
    expect(decreeCooldownLeft(s, FRI + cd)).toBe(0);
    expect(activateRoyalDecree(s, 'player', 'builders', FRI + cd)).toBeNull();
  });

  it('a decree applies to the Monarch and their alliance, not to rivals', () => {
    const s = game('player');
    activateRoyalDecree(s, 'player', 'harvest', FRI);
    expect(royalBuffsFor(s, 'player', FRI).production).toBeGreaterThan(0);
    expect(royalBuffsFor(s, rivalOf(s), FRI).production).toBe(0);
    expect(royalBuffsFor(s, rivalOf(s), FRI + gameHoursMs(s, 4)).production).toBe(0);
  });
});

describe('royal buffs wired into the simulation', () => {
  it('combines title and decree buffs', () => {
    const s = game('player');
    assignRoyalTitle(s, 'player', 'duke', 'player', FRI);
    activateRoyalDecree(s, 'player', 'harvest', FRI);
    const b = royalBuffsFor(s, 'player', FRI);
    expect(b.production).toBeCloseTo(0.5);
    expect(b.gather).toBeCloseTo(0.5);
  });

  it('speeds up construction, research, training, healing and marches', () => {
    const s = game('player');
    connectHoldings(s, giveAlliance(s), [grandPalace(s)!]);
    const p = playerTown(s);
    p.buildings.castle = 6; p.buildings.academy = 3; p.buildings.barracks = 3; p.buildings.hospital = 2;
    p.resources = { food: 1e6, wood: 1e6, stone: 1e6, gold: 1e6 };
    const base = {
      build: buildingTimeMs(s, p, 'farm', 3),
      march: travelMs(s, 'player', 600, { militia: 10 }, undefined),
    };
    assignRoyalTitle(s, 'player', 'architect', 'player', FRI);
    grandPalace(s)!.owner = 'player'; syncRoyal(s, FRI);
    assignRoyalTitle(s, 'player', 'architect', 'player', FRI);
    expect(buildingTimeMs(s, p, 'farm', 3)).toBeCloseTo(base.build * 1.15 / 1.35, 3);
    expect(startResearch(s, 'player', 'farming', FRI)).toBeNull();
    const rArch = p.researchQueue[0].endsAt - p.researchQueue[0].startedAt;
    p.researchQueue = [];
    revokeRoyalTitle(s, 'player', 'architect', FRI);
    expect(startResearch(s, 'player', 'farming', FRI)).toBeNull();
    const rBase = p.researchQueue[0].endsAt - p.researchQueue[0].startedAt;
    expect(rArch).toBeCloseTo(rBase * 1.15 / 1.35, 3);
    p.researchQueue = [];

    assignRoyalTitle(s, 'player', 'marshal', 'player', FRI);
    expect(trainTroops(s, 'player', 'militia', 10, FRI)).toBeNull();
    const tM = p.trainQueue[0].endsAt - p.trainQueue[0].startedAt;
    p.trainQueue = [];
    revokeRoyalTitle(s, 'player', 'marshal', FRI);
    trainTroops(s, 'player', 'militia', 10, FRI);
    const tB = p.trainQueue[0].endsAt - p.trainQueue[0].startedAt;
    expect(tM).toBeCloseTo(tB * 1.15 / 1.30, 3);

    assignRoyalTitle(s, 'player', 'warden', 'player', FRI);
    expect(travelMs(s, 'player', 600, { militia: 10 }, undefined)).toBeLessThan(base.march);
    p.wounded = { militia: 20 };
    expect(healWounded(s, 'player', FRI)).toBeNull();
    const hW = p.healQueue[0].endsAt - p.healQueue[0].startedAt;
    p.healQueue = [];
    revokeRoyalTitle(s, 'player', 'warden', FRI);
    p.wounded = { militia: 20 };
    healWounded(s, 'player', FRI);
    const hB = p.healQueue[0].endsAt - p.healQueue[0].startedAt;
    expect(hW).toBeCloseTo(hB / 1.15, 0);
  });

  it('boosts resource production in the tick', () => {
    const run = (titled: boolean) => {
      const s = game('player');
      connectHoldings(s, giveAlliance(s), [grandPalace(s)!]);
      const p = playerTown(s);
      p.buildings.farm = 3;
      p.buildings.lumber = 3;
      p.resources.wood = 0;
      if (titled) assignRoyalTitle(s, 'player', 'duke', 'player', FRI);
      const before = p.resources.wood;
      tick(s, FRI + 2 * MIN);
      return { got: p.resources.wood - before, rate: productionPerHour(p, 'wood') };
    };
    const a = run(false), b = run(true);
    expect(a.got).toBeGreaterThan(0);
    expect(b.got / a.got).toBeCloseTo(1.35 / 1.2, 3);
  });

  it('marshal grants combat attack and defense', () => {
    const s = game('player');
    assignRoyalTitle(s, 'player', 'marshal', 'player', FRI);
    const b = royalBuffsFor(s, 'player', FRI);
    expect(b.armyAttack).toBeCloseTo(0.12);
    expect(b.armyDefense).toBeCloseTo(0.12);
  });
});

describe('AI monarch and saves', () => {
  it('an AI monarch grants titles only to itself or allies and may proclaim a decree', () => {
    const s = game(null);
    const bot = rivalOf(s);
    grandPalace(s)!.owner = bot; syncRoyal(s, FRI);
    botConsiderRoyal(s, 'player', FRI, () => 0.1);
    expect(Object.keys(s.kingdom!.royal!.titles).length).toBe(0);
    botConsiderRoyal(s, bot, FRI, () => 0.1);
    const holders = Object.values(s.kingdom!.royal!.titles);
    for (const h of holders) expect(royalTitleCandidates(s, bot)).toContain(h);
    expect(holders.length).toBeGreaterThan(0);
    expect(activeRoyalDecree(s, FRI)).not.toBeNull();
  });

  it('migrates old saves without royal state and keeps existing progress', () => {
    const st = mem();
    const s = newGame(FRI);
    grandPalace(s)!.owner = 'player';
    delete s.kingdom!.royal;
    const food = playerTown(s).resources.food;
    saveGame(st, s);
    const loaded = loadGame(st, FRI + MIN).state;
    expect(st.getItem(SAVE_KEY)).toBeTruthy();
    expect(loaded.kingdom!.royal).toBeTruthy();
    expect(loaded.kingdom!.royal!.reigns.length).toBe(1);
    expect(loaded.kingdom!.royal!.reigns[0].monarch).toBe('player');
    expect(playerTown(loaded).resources.food).toBeGreaterThanOrEqual(food);
    // loading again does not add duplicate reigns
    saveGame(st, loaded);
    const again = loadGame(st, FRI + 2 * MIN).state;
    expect(again.kingdom!.royal!.reigns.length).toBe(1);
  });
});

import { giveAlliance, connectHoldings } from './rulesFixture';
