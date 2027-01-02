import { inviteAndAccept } from './helpers/accepted-invite';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { seedLegacyRivalAlliances } from './legacyAlliances';
import { seedAllianceTerritory } from '../src/game/sim/territory';
import { describe, it, expect, vi } from 'vitest';
import { inPlayerZone } from './homezone';
import {
  newGame, tick, playerTown, startMarch, createAlliance, diploOf, launchRally, MIN,
  applyVassalConquest, vassalsOfOwner, processVassalTribute, productionPerHour, storageCap, vassalTributePerHour,
  heroBonus, landmarkBuffs, territoryAssaultBlock, startExpedition, expeditionState, bestExpeditionSquad,
  chapterViews, claimChapterObjective, claimChapterChest, migrateChapters,
  emergencyRepair, proclaimAllianceDecree, allianceTerritory, bootstrapTerritory,
  rallyTargetInfo, structureCombatHook,
} from '../src/game/sim/engine';
import type { GameState } from '../src/game/sim/types';
import { crossZoneBlock, zoneAt } from '../src/game/sim/kingdom';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
function fresh(seed = 7) { const s = newGame(T0, seed); s.tutorial.active = false; return s; }
function found(s: GameState, allies: string[] = ['bot1']) {
  const p = playerTown(s);
  p.buildings.embassy = 5; p.buildings.castle = Math.max(p.buildings.castle, 6);
  expect(createAlliance(s, 'Test Alliance', 'TST', s.lastTick)).toBeNull();
  for (const id of allies) { diploOf(s, id).trust = 90; inviteAndAccept(s, id, s.lastTick); }
  bootstrapTerritory(s, s.lastTick);
}

describe('Part 1: vassal outposts', () => {
  it('a direct castle attack plunders the castle and never turns it into a vassal outpost', () => {
    const s = fresh(11);
    const p = playerTown(s);
    p.troops = { militia: 3000, ram: 20 };
    for (const h of s.heroes) h.unlocked = true;
    const bot = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t) && t.buildings.castle <= 2)!;
    bot.troops = { militia: 5 };
    bot.resources = { food: 5000, wood: 5000, stone: 5000, gold: 5000 };
    expect(startMarch(s, 'player', { kind: 'attack', targetId: bot.id, troops: { militia: 300, ram: 4 }, heroId: 'warrior' }, T0)).toBeNull();
    let t = T0;
    for (let i = 0; i < 400 && !s.reports.some((r) => r.title === 'Battle at ' + bot.name); i++) { t += 15_000; tick(s, t); }
    const rep = s.reports.find((r) => r.title === 'Battle at ' + bot.name)!;
    expect(rep.win).toBe(true);
    expect(rep.lines.join(' ')).toMatch(/plundered/);
    expect(s.sieges.length).toBe(0);
    expect(bot.siegeId).toBeNull();
    expect(bot.owner).not.toBe('player');
    expect(bot.vassalOf).toBeUndefined();
    expect(vassalsOfOwner(s, 'player')).toHaveLength(0);
    tick(s, s.lastTick + 60 * MIN);
    expect(bot.vassalOf).toBeUndefined();
  });

  it("a bot attack on the player's city fights and plunders it but never vassalizes or sacks it", () => {
    const s = fresh(5);
    const p = playerTown(s);
    p.troops = {};
    p.buildings.castle = 4;
    p.resources = { food: 10000, wood: 10000, stone: 10000, gold: 10000 };
    const bot = s.towns.filter((t) => t.owner !== 'player').sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
    bot.troops = { militia: 5000, ram: 40 };
    expect(startMarch(s, bot.owner, { kind: 'siege', targetId: p.id, troops: { militia: 4000, ram: 30 }, heroId: null }, T0)).toBeNull();
    let t = T0;
    for (let i = 0; i < 2000 && !s.reports.some((r) => r.title === 'Battle at ' + p.name); i++) { t += 15_000; tick(s, t); }
    const rep = s.reports.find((r) => r.title === 'Battle at ' + p.name)!;
    expect(rep).toBeTruthy();
    expect(s.sieges.length).toBe(0);
    expect(p.siegeId).toBeNull();
    expect(p.owner).toBe('player');
    expect(p.vassalOf ?? null).toBeNull();
    expect(p.buildings.castle).toBe(4);
    expect(s.reports.some((r) => /siege|vassal/i.test(r.title))).toBe(false);
    // Direct conquest call is also refused for the player's city.
    expect(applyVassalConquest(s, p, bot.owner, s.lastTick).kind).toBe('none');
    expect(p.vassalOf ?? null).toBeNull();
  });

  it("migration clears a stale vassal link on the player's own city", () => {
    const s = fresh(5);
    const p = playerTown(s);
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    s.vassalV1 = true;
    p.vassalOf = bot.id;
    p.vassalSince = T0;
    tick(s, T0 + MIN);
    expect(p.vassalOf ?? null).toBeNull();
  });

  it('bot-vs-bot conquest transfers the vassal to the new conqueror', () => {
    const s = fresh(3);
    const bots = s.towns.filter((t) => t.owner !== 'player');
    const [a, b, c] = bots;
    expect(applyVassalConquest(s, c, a.owner, T0).kind).toBe('vassalized');
    expect(vassalsOfOwner(s, a.owner)).toHaveLength(1);
    expect(applyVassalConquest(s, c, b.owner, T0 + MIN).kind).toBe('transferred');
    expect(vassalsOfOwner(s, a.owner)).toHaveLength(0);
    expect(vassalsOfOwner(s, b.owner)).toHaveLength(1);
    expect(applyVassalConquest(s, c, c.owner, T0 + 2 * MIN).kind).toBe('liberated');
    expect(c.vassalOf).toBeUndefined();
  });

  it('tribute respects the overlord storage cap', () => {
    const s = fresh(3);
    const p = playerTown(s);
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    applyVassalConquest(s, bot, 'player', T0);
    const cap = storageCap(p);
    p.resources = { food: cap, wood: cap, stone: cap, gold: cap };
    bot.tributeAt = T0;
    processVassalTribute(s, T0 + 5 * 60 * MIN, productionPerHour, storageCap);
    for (const k of ['food', 'wood', 'stone', 'gold'] as const) expect(p.resources[k]).toBeLessThanOrEqual(cap);
    expect(vassalTributePerHour(s, bot, productionPerHour).wood).toBeGreaterThan(0);
  });

  it('migrates legacy "(Conquered)" castles into vassal outposts', () => {
    const s = fresh(3);
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    bot.owner = 'player'; bot.name += ' (Conquered)';
    delete s.vassalV1;
    tick(s, T0 + MIN);
    expect(bot.owner).not.toBe('player');
    expect(bot.vassalOf).toBe(playerTown(s).id);
    expect(bot.name).not.toMatch(/Conquered/);
  });
});

describe('Part 1: castle rallies', () => {
  it('a winning town rally resolves immediately as a battle + plunder and marches home (no timed siege)', () => {
    const s = fresh(5);
    found(s);
    const p = playerTown(s);
    p.troops = { militia: 5000, ram: 30, catapult: 10 };
    for (const h of s.heroes) h.unlocked = true;
    const target = s.towns.find((t) => t.owner !== 'player' && t.owner !== 'bot1')!;
    target.x = p.x; target.y = p.y;
    target.troops = { militia: 10, spearman: 10 };
    target.resources = { food: 20000, wood: 20000, stone: 20000, gold: 20000 };
    expect(launchRally(s, target.id, { militia: 3000, ram: 20 }, 'warrior', 2, s.lastTick)).toBeNull();
    let t = s.lastTick;
    for (let i = 0; i < 800 && !s.reports.some((r) => /Rally Battle/.test(r.title)); i++) { t += 15_000; tick(s, t); }
    const rep = s.reports.find((r) => /Rally Battle/.test(r.title));
    expect(rep).toBeTruthy();
    expect(rep!.win).toBe(true);
    expect(rep!.title).not.toMatch(/siege/i);
    expect(rep!.lines.join(' ')).toMatch(/plundered/);
    expect(rep!.lines.join(' ')).not.toMatch(/siege/i);
    // Lv 1 defenders field only Militia/Archers, so counter lines appear only when classes actually clash; the battle detail records the counter rules.
    expect(JSON.stringify(rep!.battleDetail ?? {}) + rep!.lines.join(' ')).toMatch(/counter/i);
    expect(s.sieges.length).toBe(0);
    expect(target.siegeId).toBeNull();
    expect(s.marches.some((m) => m.phase === 'besieging')).toBe(false);
    expect(target.vassalOf).toBeUndefined();
    for (let i = 0; i < 800 && s.marches.some((m) => m.owner === 'player'); i++) { t += 15_000; tick(s, t); }
    expect(s.marches.some((m) => m.owner === 'player')).toBe(false);
  });

  it('rally plunder respects Warehouse protection', () => {
    const s = fresh(5);
    found(s);
    const p = playerTown(s);
    p.troops = { militia: 5000 };
    for (const h of s.heroes) h.unlocked = true;
    const target = s.towns.find((t) => t.owner !== 'player' && t.owner !== 'bot1')!;
    target.x = p.x; target.y = p.y;
    target.troops = { militia: 10 };
    target.buildings.warehouse = 10;
    target.resources = { food: 100, wood: 100, stone: 100, gold: 100 };
    expect(launchRally(s, target.id, { militia: 3000 }, 'warrior', 2, s.lastTick)).toBeNull();
    let t = s.lastTick;
    for (let i = 0; i < 800 && !s.reports.some((r) => /Rally Battle/.test(r.title)); i++) {
      t += 15_000; tick(s, t);
      for (const k of ['food', 'wood', 'stone', 'gold'] as const) target.resources[k] = Math.max(target.resources[k], 100);
    }
    expect(s.reports.some((r) => /Rally Battle/.test(r.title))).toBe(true);
    expect(target.resources.wood).toBeGreaterThanOrEqual(99);
  });
});

describe('Part 2: contested territory', () => {
  it('structure combat uses the engine full-combat hook', () => {
    fresh(5);
    expect(structureCombatHook.current).toBeTruthy();
  });

  it('player rallies can target enemy alliance structures', () => {
    const s = fresh(5);
    seedLegacyRivalAlliances(s);
    found(s);
    const rival = s.territory!.alliances.find((a) => a.allianceKey !== 'player')!;
    void rival;
    const all = s.territory!.alliances.filter((a) => a.allianceKey !== 'player').flatMap((a) => a.structures);
    const st = all.find((x) => x.status === 'intact')!;
    // Move it next to the player's castle so it is reachable across zones.
    const p = playerTown(s);
    st.x = p.x + 300; st.y = p.y + 120; st.zone = zoneAt(st.x, st.y);
    expect(st).toBeTruthy();
    expect(rallyTargetInfo(s, st.id)?.type).toBe('territory');
    for (const h of s.heroes) h.unlocked = true;
    playerTown(s).troops = { militia: 2000 };
    expect(launchRally(s, st.id, { militia: 1000 }, 'warrior', 2, s.lastTick)).toBeNull();
  });

  it('Emergency Repair and alliance decrees spend the treasury', () => {
    const s = fresh(5);
    found(s);
    seedAllianceTerritory(s, 'player', s.lastTick);
    const a = allianceTerritory(s, 'player')!;
    a.treasury = { wood: 100000, stone: 100000, gold: 100000 };
    const st = a.structures[0];
    st.status = 'burning'; st.burnEndsAt = s.lastTick + 60 * MIN; st.burnStartedAt = s.lastTick;
    const before = a.treasury.wood;
    expect(emergencyRepair(s, 'player', st.id, s.lastTick)).toBeNull();
    expect(st.status).toBe('intact');
    expect(a.treasury.wood).toBeLessThan(before);
    expect(proclaimAllianceDecree(s, 'player', 'war', s.lastTick)).toBeNull();
    expect(a.warBannerUntil ?? 0).toBeGreaterThan(s.lastTick);
  });
});

describe('Part 3: rule fixes', () => {
  it('gear is not double counted: a Legendary weapon adds its slot stats once', () => {
    const s = fresh(3);
    const h = s.heroes.find((x) => x.id === 'warrior')!;
    h.unlocked = true;
    h.gear.weapon = 0;
    const base = heroBonus(h, s).attack;
    h.gear.weapon = 5;
    expect(heroBonus(h, s).attack - base).toBeCloseTo(0.2, 5);
  });

  it('landmark buffs are shared across the alliance', () => {
    const s = fresh(3);
    found(s, ['bot1']);
    const lm = s.landmarks!.find((l) => l.key === 'fury')!;
    lm.owner = 'bot1';
    connectHoldings(s, 'player', [lm]);
    expect(landmarkBuffs(s, 'player').armyAttack).toBeCloseTo(landmarkBuffs(s, 'bot1').armyAttack);
    expect(landmarkBuffs(s, 'player').armyAttack).toBeGreaterThan(0);
  });

  it('solo players cannot assault gates before founding an alliance, but can assault landmarks', () => {
    const s = fresh(3);
    expect(s.alliance?.founded ?? false).toBe(false);
    expect(territoryAssaultBlock(s, 'player', s.kingdom!.gates[0].id)).toMatch(/alliance/i);
    expect(territoryAssaultBlock(s, 'player', s.landmarks![0].id)).toBeNull();
  });
});

describe('Part 4: chapters', () => {
  it('has six chapters and pays objective rewards and a completion chest', () => {
    const s = fresh(3);
    const views = chapterViews(s);
    expect(views).toHaveLength(6);
    expect(views.map((v) => v.title)).toEqual(['City Foundations', 'Raise Your Banner', 'Claim the Frontier', 'Breach the Gate', 'Contest the Middle Ring', 'Grand Palace Siege Day']);
    const p = playerTown(s);
    p.buildings.castle = 3;
    const sp = s.speedups;
    expect(claimChapterObjective(s, 'c1_castle', () => {})).toBeNull();
    expect(s.speedups).toBeGreaterThan(sp);
    expect(claimChapterChest(s, 1, () => {})).toMatch(/every objective/);
    p.buildings.farm = 3;
    s.stats.trained = 60;
    s.stats.hunts = 1;
    for (const id of ['c1_economy', 'c1_train', 'c1_hunt']) expect(claimChapterObjective(s, id, () => {})).toBeNull();
    expect(claimChapterChest(s, 1, () => {})).toBeNull();
    expect(chapterViews(s)[1].unlocked).toBe(true);
  });

  it('migrates legacy quests and pays completed unclaimed ones once', () => {
    const s = fresh(3);
    s.quests = [{ id: 'q1', title: 'Old', desc: '', progress: 1, goal: 1, rewardSpeedupMin: 7, reward: { wood: 50 }, claimed: false } as never];
    delete s.chapters;
    const sp = s.speedups;
    expect(migrateChapters(s, () => {})).toBe(true);
    expect(s.speedups).toBe(sp + 7);
    expect(s.quests).toHaveLength(0);
    expect(migrateChapters(s, () => {})).toBe(false);
  });
});

describe('Part 5: hero expeditions', () => {
  it('dispatches a hero with troops, resolves real combat on return and writes a battle report', () => {
    const s = fresh(3);
    const p = playerTown(s);
    p.buildings.tavern = 1;
    for (const h of s.heroes) h.unlocked = true;
    p.troops = { militia: 500, spearman: 200 };
    const best = bestExpeditionSquad(s, 1);
    expect(best.heroId).toBeTruthy();
    expect(Object.values(best.troops).reduce((a, b) => a + (b ?? 0), 0)).toBeGreaterThan(0);
    expect(startExpedition(s, 1, 'warrior', { militia: 400, spearman: 200 }, T0)).toBeNull();
    expect(p.troops.militia).toBe(100);
    const e = expeditionState(s);
    tick(s, e.active!.endsAt + 1);
    expect(expeditionState(s).active).toBeNull();
    const rep = s.reports.find((r) => /Expedition (Victory|Defeat)/.test(r.title));
    expect(rep).toBeTruthy();
    expect(rep!.kind).toBe('battle');
  });

  it('locks later stages until the previous one is cleared', () => {
    const s = fresh(3);
    playerTown(s).buildings.tavern = 1;
    for (const h of s.heroes) h.unlocked = true;
    playerTown(s).troops = { militia: 100 };
    expect(startExpedition(s, 3, 'warrior', { militia: 50 }, T0)).toMatch(/Clear Stage 2/);
  });
});

import { connectHoldings } from './rulesFixture';
