import { describe, expect, it } from 'vitest';
import * as E from '../src/game/sim/engine';
import { BUILDINGS } from '../src/game/config/buildings';
import {
  expeditionBlockReason, startExpedition, expeditionSlotsAt, expeditionDurationMultAt, expeditionTierTavernReq,
  expeditionState, activeExpeditions, EXPEDITIONS,
} from '../src/game/sim/expeditions';
import {
  startHeroTraining, recallHeroTraining, trainingSlotsAt, trainingXpPerHourAt, trainingXpPerHour, heroTraining,
  heroHallXpBonusAt, legacyMonumentXpBonusAt, heroXpBonus, settleTraining,
} from '../src/game/sim/heroTraining';
import { runHeroTrial, trialMonumentReq, trialStagesAt, migrateCityBuildings, getBuildingUpgradeEffects, TRIALS } from '../src/game/sim/city';
import { heroXpForLevel } from '../src/game/config/heroes';
import { loadGame, serialize, SAVE_KEY } from '../src/game/save/save';
import { humanTown, createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld } from '../src/game/sim/multiplayer';
import { getBuildingChart } from '../src/ui/buildingCharts';

const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;
const busy = (s: E.GameState, id: never) => E.heroBusy(s, 'player', id);

function fresh() {
  const s = E.newGame(T0, 77);
  const p = E.playerTown(s);
  p.buildings.castle = 20;
  p.buildings.tavern = 1;
  p.buildings.herohall = 1;
  p.buildings.heroMonument = 1;
  for (const h of s.heroes) h.unlocked = true;
  p.troops.militia = 5000;
  migrateCityBuildings(s);
  return { s, p };
}

describe('hero building roles', () => {
  it('unlocks expeditions only from the Tavern', () => {
    const { s, p } = fresh();
    p.buildings.tavern = 0;
    p.buildings.heroMonument = 10;
    expect(expeditionBlockReason(s)).toMatch(/Tavern/);
    expect(startExpedition(s, 1, 'warrior', { militia: 50 }, T0)).toMatch(/Tavern/);
    p.buildings.tavern = 1;
    expect(expeditionBlockReason(s)).toBeNull();
    expect(BUILDINGS.heroMonument.desc).not.toMatch(/expedition/i);
  });

  it('adds expedition slots, shortens durations and gates rarer tiers by Tavern level', () => {
    expect([1, 5, 9, 10, 15, 19, 20, 25].map(expeditionSlotsAt)).toEqual([1, 1, 1, 2, 2, 2, 3, 3]);
    expect(expeditionDurationMultAt(1)).toBe(1);
    for (let l = 2; l <= 25; l++) expect(expeditionDurationMultAt(l)).toBeLessThan(expeditionDurationMultAt(l - 1));
    expect(expeditionDurationMultAt(25)).toBeCloseTo(0.76, 10);
    expect(expeditionTierTavernReq(14)).toBe(1);
    expect(expeditionTierTavernReq(15)).toBe(10);
    expect(expeditionTierTavernReq(17)).toBe(15);
    expect(expeditionTierTavernReq(19)).toBe(20);

    const { s, p } = fresh();
    const e = expeditionState(s);
    e.cleared = 14;
    p.buildings.tavern = 9;
    expect(startExpedition(s, 15, 'warrior', { militia: 50 }, T0)).toMatch(/Tavern Lv 10/);
    expect(startExpedition(s, 1, 'warrior', { militia: 50 }, T0)).toBeNull();
    expect(startExpedition(s, 2, 'wizard', { militia: 50 }, T0)).toMatch(/already underway/);
    const a = activeExpeditions(e)[0];
    expect(a.endsAt - a.startedAt).toBe(Math.round(EXPEDITIONS[0].minutes * 60000 * expeditionDurationMultAt(9)));

    p.buildings.tavern = 10;
    expect(startExpedition(s, 2, 'wizard', { militia: 50 }, T0)).toBeNull();
    expect(activeExpeditions(e)).toHaveLength(2);
    expect(E.heroBusy(s, 'player', 'wizard')).toBe(true);
    expect(startExpedition(s, 3, 'paladin', { militia: 50 }, T0)).toMatch(/slots/);
  });

  it('resolves concurrent expeditions independently', () => {
    const { s, p } = fresh();
    p.buildings.tavern = 20;
    const e = expeditionState(s);
    e.cleared = 5;
    expect(startExpedition(s, 1, 'warrior', { militia: 400 }, T0)).toBeNull();
    expect(startExpedition(s, 2, 'wizard', { militia: 400 }, T0)).toBeNull();
    expect(startExpedition(s, 3, 'paladin', { militia: 400 }, T0)).toBeNull();
    expect(activeExpeditions(e)).toHaveLength(3);
    const ends = activeExpeditions(e).map((x) => x.endsAt);
    E.tick(s, Math.max(...ends) + 1000);
    expect(activeExpeditions(expeditionState(s))).toHaveLength(0);
    expect(s.reports.filter((r) => /^Expedition (Victory|Defeat)/.test(r.title))).toHaveLength(3);
  });

  it('accrues training XP continuously, limits slots, locks heroes and recalls instantly', () => {
    expect([1, 5, 9, 10, 15, 19, 20, 25].map(trainingSlotsAt)).toEqual([1, 1, 1, 2, 2, 2, 3, 3]);
    for (let l = 2; l <= 25; l++) expect(trainingXpPerHourAt(l)).toBeGreaterThan(trainingXpPerHourAt(l - 1));
    expect(trainingXpPerHourAt(25)).toBeGreaterThan(trainingXpPerHourAt(1) * 5);

    const { s, p } = fresh();
    p.buildings.herohall = 5;
    const hero = s.heroes.find((h) => h.id === 'warrior')!;
    hero.level = 5; hero.xp = 0;
    expect(startHeroTraining(s, 'warrior', T0, (st, id) => E.heroBusy(st, 'player', id))).toBeNull();
    expect(heroTraining(s, 'warrior')).toBe(true);
    expect(E.heroBusy(s, 'player', 'warrior')).toBe(true);
    expect(startExpedition(s, 1, 'warrior', { militia: 20 }, T0)).toMatch(/busy/);
    expect(startHeroTraining(s, 'wizard', T0, (st, id) => E.heroBusy(st, 'player', id))).toMatch(/slots/);

    const rate = trainingXpPerHour(s);
    E.tick(s, T0 + HOUR / 2);
    expect(hero.xp).toBeCloseTo(rate / 2, 5);
    E.tick(s, T0 + HOUR);
    expect(hero.xp).toBeCloseTo(rate, 5);

    expect(recallHeroTraining(s, 'warrior', T0 + HOUR + HOUR / 4)).toBeNull();
    expect(heroTraining(s, 'warrior')).toBe(false);
    expect(E.heroBusy(s, 'player', 'warrior')).toBe(false);
    expect(hero.xp).toBeCloseTo(rate * 1.25, 5);
    E.tick(s, T0 + 3 * HOUR);
    expect(hero.xp).toBeCloseTo(rate * 1.25, 5);
    expect(recallHeroTraining(s, 'warrior', T0 + 3 * HOUR)).toMatch(/not training/);
  });

  it('does not let training push a hero past the level cap', () => {
    const { s } = fresh();
    const hero = s.heroes.find((h) => h.id === 'warrior')!;
    hero.level = 59; hero.xp = heroXpForLevel(59) - 1;
    expect(startHeroTraining(s, 'warrior', T0, () => false)).toBeNull();
    settleTraining(s, T0 + 1000 * HOUR);
    expect(hero.level).toBe(60);
    expect(hero.xp).toBe(0);
  });

  it('moves the passive XP bonus to the Hero Hall without lowering an existing bonus', () => {
    const { s, p } = fresh();
    p.buildings.heroMonument = 25;
    p.buildings.herohall = 5;
    delete s.city!.heroXpBonusFloor;
    migrateCityBuildings(s);
    const old = legacyMonumentXpBonusAt(25);
    expect(s.city!.heroXpBonusFloor).toBeCloseTo(old, 10);
    expect(heroXpBonus(s)).toBeCloseTo(old, 10);
    expect(heroHallXpBonusAt(25)).toBeGreaterThanOrEqual(old);
    p.buildings.heroMonument = 0;
    expect(heroXpBonus(s)).toBeCloseTo(old, 10);
  });

  it('gates Monument trial stages 6-10 by Monument level and keeps earlier clears', () => {
    expect([1, 4, 5, 10, 15, 20, 25].map(trialStagesAt)).toEqual([5, 5, 6, 7, 8, 9, 10]);
    expect(TRIALS).toHaveLength(10);
    expect(trialMonumentReq(6)).toBe(5);
    const { s, p } = fresh();
    s.city!.trialsCleared = 5;
    p.buildings.heroMonument = 4;
    expect(runHeroTrial(s, 6, T0).error).toMatch(/Monument Lv 5/);
    expect(s.city!.trialsCleared).toBe(5);
    p.buildings.heroMonument = 5;
    for (const h of s.heroes) h.level = 60;
    const r = runHeroTrial(s, 6, T0);
    expect(r.error).toBeNull();
  });

  it('keeps in-progress expeditions, cleared trials and hero XP when migrating old saves', () => {
    const { s, p } = fresh();
    const e = expeditionState(s);
    e.cleared = 3;
    e.active = { stage: 4, heroId: 'warrior', troops: { militia: 30 }, startedAt: T0, endsAt: T0 + 5 * 60000 };
    delete e.actives;
    e.repeatReadyAt = e.repeatReadyAt.slice(0, 14);
    s.city!.trialsCleared = 4;
    s.city!.trialDailyAt = [T0, 0, 0, 0, 0];
    const xp = s.heroes.map((h) => [h.level, h.xp]);
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
    storage.setItem(SAVE_KEY, serialize(s));
    const loaded = loadGame(storage as unknown as Storage, T0 + 1000).state;
    const le = loaded.city!.expedition!;
    expect(activeExpeditions(le)).toHaveLength(1);
    expect(activeExpeditions(le)[0]).toMatchObject({ stage: 4, heroId: 'warrior', endsAt: T0 + 5 * 60000 });
    expect(le.cleared).toBe(3);
    expect(le.repeatReadyAt).toHaveLength(20);
    expect(loaded.city!.trialsCleared).toBe(4);
    expect(loaded.city!.trialDailyAt).toHaveLength(10);
    expect(loaded.city!.trialDailyAt[0]).toBe(T0);
    expect(loaded.heroes.map((h) => [h.level, h.xp])).toEqual(xp);
    void p;
  });

  it('validates training and recall on the multiplayer server', () => {
    const w = createMultiplayerWorld(5, T0);
    joinMultiplayerWorld(w, { userId: 'ann', lordName: 'Ann', now: T0 });
    const st = projectStateForPlayer(w, 'ann');
    humanTown(w, 'ann')!.buildings.herohall = 1;
    const hero = st.heroes.find((h) => h.unlocked)?.id ?? st.heroes[0].id;
    st.heroes.find((h) => h.id === hero)!.unlocked = true;
    // write back by commanding
    const bad = applyPlayerCommand(w, 'ann', { type: 'game_action', action: 'train_hero', args: ['nobody'] } as never);
    expect(bad.ok).toBe(false);
    const ok = applyPlayerCommand(w, 'ann', { type: 'game_action', action: 'train_hero', args: [hero] } as never);
    expect(ok.ok).toBe(true);
    expect(heroTraining(projectStateForPlayer(w, 'ann'), hero)).toBe(true);
    const again = applyPlayerCommand(w, 'ann', { type: 'game_action', action: 'train_hero', args: [hero] } as never);
    expect(again.ok).toBe(false);
    const rec = applyPlayerCommand(w, 'ann', { type: 'game_action', action: 'recall_hero_training', args: [hero] } as never);
    expect(rec.ok).toBe(true);
    expect(heroTraining(projectStateForPlayer(w, 'ann'), hero)).toBe(false);
    const migrated = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(migrated, T0);
    expect(projectStateForPlayer(migrated, 'ann').heroes.length).toBeGreaterThan(0);
  });

  it('shows the new effects in upgrade charts', () => {
    const { s, p } = fresh();
    const hall = getBuildingChart(s, p, 'herohall');
    expect(hall.columns).toEqual(expect.arrayContaining(['Training slots', 'Training XP per hour', 'Hero XP bonus']));
    expect(hall.rows[24].values['Training slots']).toBe(String(trainingSlotsAt(25)));
    const tav = getBuildingChart(s, p, 'tavern');
    expect(tav.columns).toEqual(expect.arrayContaining(['Expedition slots', 'Expedition duration']));
    const mon = getBuildingChart(s, p, 'heroMonument');
    expect(mon.columns).toContain('Trial stages available');
    expect(mon.columns).not.toContain('Hero XP aura');
    const rows = getBuildingUpgradeEffects(s, p, 'heroMonument', 0, 1);
    expect(rows.some((r) => r.to === 'Hero Expeditions')).toBe(false);
  });
});
void busy;
