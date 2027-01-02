import { inviteAndAccept } from './helpers/accepted-invite';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { grantAssaultRights } from './assault';
import { inPlayerZone } from './homezone';
import {
  newGame, tick, startMarch, playerTown, townOf, MIN, launchRally, createAlliance, inviteToAlliance, diploOf,
} from '../src/game/sim/engine';
import { castleVisualTier, nextCastleTier, CASTLE_TIERS } from '../src/game/sim/castleTier';
import { hasBattleDetail, casualtyRows, counterSwingText, spreadWounded } from '../src/game/sim/battleDetail';
import { loadGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import {
  isSfxEnabled, setSfxEnabled, toggleSfx, playClick, playCoin, playBuild, playForge, playHorn, playVictory, playDefeat, unlockAudio, SFX_STORAGE_KEY,
} from '../src/ui/sfx';
import type { GameState, Report } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function advanceUntil(s: GameState, done: () => boolean, step = 15_000, max = 3000) {
  let t = s.lastTick;
  for (let i = 0; i < max && !done(); i++) { t += step; tick(s, t); }
  return t;
}

function strongPlayer(s: GameState) {
  const p = playerTown(s);
  p.troops = { militia: 600, spearman: 300, archer: 300, cavalry: 200, ram: 6, catapult: 4 };
  for (const h of s.heroes) { h.unlocked = true; h.level = 8; h.skills = {}; }
  p.buildings.hospital = 6;
  return p;
}

const SECRET_WORDS = /sleep|asleep|personality|wake|groggy|login|schedule|alarm/i;

function detailed(s: GameState, pred: (r: Report) => boolean) {
  const r = s.reports.find((x) => pred(x) && hasBattleDetail(x));
  expect(r, 'expected a detailed report').toBeTruthy();
  return r!;
}

function checkDetailShape(r: Report) {
  const d = r.battleDetail!;
  expect(d.attackerPower).toBeGreaterThanOrEqual(0);
  expect(d.defenderPower).toBeGreaterThan(0);
  expect(d.counters.text.length).toBeGreaterThan(0);
  for (const row of [...d.attackerCasualties, ...d.defenderCasualties]) {
    expect(row.survived + row.wounded + row.lost).toBe(row.sent);
    expect(row.wounded).toBeGreaterThanOrEqual(0);
    expect(row.lost).toBeGreaterThanOrEqual(0);
  }
  const json = JSON.stringify(d) + r.lines.join(' ');
  expect(json).not.toMatch(SECRET_WORDS);
}

describe('structured battle details', () => {
  it('records hunt details with hero skill/gear impact and wounded vs lost', () => {
    const s = newGame(T0, 7);
    strongPlayer(s);
    const h = s.heroes.find((x) => x.id === 'warrior')!;
    h.skills = { vanguard: 5, monsterSlayer: 5, holdTheLine: 3 };
    h.gear = { ...h.gear, weapon: 5, accessory: 5 };
    const mon = s.monsters.find((m) => m.alive && !m.boss)!;
    expect(startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 200, archer: 100 }, heroId: 'warrior' }, T0)).toBeNull();
    advanceUntil(s, () => s.reports.some((r) => r.kind === 'hunt' && r.win !== undefined));
    const r = detailed(s, (x) => x.kind === 'hunt');
    checkDetailShape(r);
    const d = r.battleDetail!;
    expect(d.battle).toBe('hunt');
    expect(d.counters.text).toMatch(/monster/i);
    const hero = d.heroes.find((x) => x.side === 'attacker')!;
    expect(hero.name.length).toBeGreaterThan(0);
    expect(hero.level).toBe(8);
    expect(hero.skillPct).toBeGreaterThan(0);
    expect(hero.gearPct).toBeGreaterThan(0);
    expect(d.attackerCasualties.length).toBeGreaterThan(0);
    const sent = d.attackerCasualties.reduce((a, c) => a + c.sent, 0);
    expect(sent).toBe(300);
    const wounded = d.attackerCasualties.reduce((a, c) => a + c.wounded, 0);
    expect(wounded).toBeGreaterThan(0);
  });

  it('records rival castle attacks with counters, walls, watchtower and casualties', () => {
    const s = newGame(T0, 11);
    strongPlayer(s);
    const bot = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t))!;
    bot.troops = { cavalry: 60 };
    bot.buildings.walls = 3;
    bot.buildings.watchtower = 2;
    expect(startMarch(s, 'player', { kind: 'attack', targetId: bot.id, troops: { militia: 300, spearman: 100 }, heroId: 'warrior' }, T0)).toBeNull();
    advanceUntil(s, () => s.reports.some((r) => r.kind === 'battle' && r.title.startsWith('Battle at')));
    const r = detailed(s, (x) => x.kind === 'battle');
    checkDetailShape(r);
    const d = r.battleDetail!;
    expect(d.battle).toBe('attack');
    expect(d.playerSide).toBe('attacker');
    // Infantry beats Cavalry: attacker should hold the counter advantage.
    expect(d.counters.attackerPct).toBeGreaterThan(10);
    expect(d.counters.tone).toBe('good');
    expect(d.counters.text).toMatch(/Counter Advantage: Infantry beat enemy Cavalry/);
    expect(d.defense.wallsLevel).toBe(3);
    expect(d.defense.wallsPct).toBe(12);
    expect(d.defense.watchtowerLevel).toBe(2);
    expect(d.defense.watchtowerPct).toBe(4);
    expect(d.defenderCasualties.some((c) => c.unit === 'cavalry')).toBe(true);
  });

  it('records a rival attack on the player from the defender perspective', () => {
    const s = newGame(T0, 5);
    const p = playerTown(s);
    p.troops = { cavalry: 80 };
    const bot = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t))!;
    bot.troops = { militia: 300, spearman: 100 };
    expect(startMarch(s, bot.owner, { kind: 'attack', targetId: p.id, troops: { militia: 200, spearman: 50 }, heroId: null }, T0)).toBeNull();
    advanceUntil(s, () => s.reports.some((r) => r.kind === 'battle'));
    const r = detailed(s, (x) => x.kind === 'battle');
    checkDetailShape(r);
    expect(r.battleDetail!.playerSide).toBe('defender');
    expect(r.battleDetail!.counters.tone).toBe('bad');
    expect(r.battleDetail!.counters.text).toMatch(/Counter Disadvantage/);
  });

  it('records legacy siege marches as direct castle battles (no siege or sally reports)', () => {
    const s = newGame(T0, 11);
    strongPlayer(s);
    const bot = s.towns.find((t) => t.owner !== 'player' && t.buildings.castle <= 2 && inPlayerZone(s)(t))!;
    bot.troops = { militia: 5 };
    bot.buildings.walls = 2;
    bot.x = playerTown(s).x + 300; bot.y = playerTown(s).y + 40; // close by, so the attack lands before the rival upgrades its walls
    expect(startMarch(s, 'player', { kind: 'siege', targetId: bot.id, troops: { militia: 300, ram: 4 }, heroId: 'warrior' }, T0)).toBeNull();
    advanceUntil(s, () => s.reports.some((r) => r.title === 'Battle at ' + bot.name));
    const r = detailed(s, (x) => x.title === 'Battle at ' + bot.name);
    checkDetailShape(r);
    expect(r.battleDetail!.battle).toBe('attack');
    expect(r.battleDetail!.defense.wallsPct).toBe(7.3); // 4 rams deal 96 wall damage to Lv 2 Walls (1,080 durability): 8% × 91.1%
    expect(s.sieges.length).toBe(0);

    // A rival attacks the player: also a direct battle, defended by the player.
    const s2 = newGame(T0, 3);
    const p2 = playerTown(s2);
    p2.troops = { militia: 120, spearman: 40 };
    const b2 = s2.towns.find((t) => t.owner !== 'player' && inPlayerZone(s2)(t))!;
    b2.troops = { militia: 200, ram: 6 };
    expect(startMarch(s2, b2.owner, { kind: 'attack', targetId: p2.id, troops: { militia: 200, ram: 6 }, heroId: null }, T0)).toBeNull();
    advanceUntil(s2, () => s2.reports.some((x) => x.title === 'Battle at ' + p2.name), 15_000, 1500);
    const sr = detailed(s2, (x) => x.title === 'Battle at ' + p2.name);
    checkDetailShape(sr);
    expect(sr.battleDetail!.battle).toBe('attack');
    expect(sr.battleDetail!.playerSide).toBe('defender');
    expect(s2.reports.some((x) => /siege|sally|besieg/i.test(x.title))).toBe(false);
  });

  it('records landmark captures with fortification info', () => {
    const s = newGame(T0, 42);
    strongPlayer(s);
    const lm = s.landmarks![0];
    const pt = playerTown(s);
    lm.x = pt.x + 260; lm.y = pt.y + 40;
    grantAssaultRights(s);
    expect(startMarch(s, 'player', { kind: 'capture', targetId: lm.id, troops: { militia: 500, archer: 300 }, heroId: 'warrior' }, T0)).toBeNull();
    advanceUntil(s, () => s.reports.some((r) => /^(Captured|Battle at)/.test(r.title) && r.battleDetail?.battle === 'landmark'));
    const r = detailed(s, (x) => x.battleDetail?.battle === 'landmark');
    checkDetailShape(r);
    expect(r.battleDetail!.defense.landmarkFortPct).toBe(5);
    expect(r.battleDetail!.heroes.some((h) => h.mine)).toBe(true);
  });

  it('records rallies with the combined army', () => {
    const s = newGame(T0, 9);
    strongPlayer(s);
    playerTown(s).buildings.embassy = 3;
    expect(createAlliance(s, undefined, undefined, T0)).toBeNull();
    diploOf(s, 'bot1').trust = 80;
    expect(inviteAndAccept(s, 'bot1', T0)).toBeNull();
    const target = townOf(s, 'bot6')!;
    target.x = playerTown(s).x; target.y = playerTown(s).y;
    target.troops = { militia: 20 };
    expect(launchRally(s, target.id, { militia: 300, archer: 100 }, 'warrior', 2, T0)).toBeNull();
    advanceUntil(s, () => s.reports.some((r) => r.title.startsWith('Rally Battle at')), 15_000, 3000);
    const r = detailed(s, (x) => x.title.startsWith('Rally Battle at'));
    checkDetailShape(r);
    expect(r.battleDetail!.battle).toBe('rally');
    expect(r.battleDetail!.attackerCasualties.reduce((a, c) => a + c.sent, 0)).toBeGreaterThanOrEqual(400);
    void inviteToAlliance;
  });
});

describe('backward compatibility', () => {
  it('loads older reports without battleDetail and keeps them readable', () => {
    const s = newGame(T0, 2);
    s.reports.unshift({ id: 'old1', at: T0 - 1000, kind: 'battle', title: 'Battle at Old Keep', lines: ['Attack power 100 vs defense 80.'], win: true });
    const m = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
    storage.setItem(SAVE_KEY, JSON.stringify(s));
    const loaded = loadGame(storage, T0).state;
    const old = loaded.reports.find((r) => r.id === 'old1')!;
    expect(old).toBeTruthy();
    expect(old.battleDetail).toBeUndefined();
    expect(hasBattleDetail(old)).toBe(false);
    expect(old.lines[0]).toMatch(/Attack power/);
  });

  it('builds casualty rows and counter text consistently', () => {
    const rows = casualtyRows({ militia: 100, archer: 10 }, { militia: 20 }, { militia: 12 });
    expect(rows).toEqual([
      { unit: 'militia', sent: 100, survived: 80, wounded: 12, lost: 8 },
      { unit: 'archer', sent: 10, survived: 10, wounded: 0, lost: 0 },
    ]);
    const w = spreadWounded({ militia: 10, archer: 5 }, 6);
    expect((w.militia ?? 0) + (w.archer ?? 0)).toBe(6);
    expect(counterSwingText({ attackerAdv: 0, defenderAdv: 0, attackerTroops: { militia: 1 }, defenderTroops: { militia: 1 }, playerSide: 'attacker' }).text).toBe('Neutral matchup');
  });
});

describe('castle visual tiers', () => {
  it('maps Castle Lv 1-12 to the four prestige tiers', () => {
    const titles = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((l) => castleVisualTier(l).title);
    expect(titles).toEqual([
      'Outpost Keep', 'Outpost Keep', 'Outpost Keep',
      'Stone Stronghold', 'Stone Stronghold', 'Stone Stronghold',
      'Royal Fortress', 'Royal Fortress', 'Royal Fortress',
      'Imperial Citadel', 'Imperial Citadel', 'Imperial Citadel',
    ]);
    expect([1, 4, 7, 10].map((l) => castleVisualTier(l).crest)).toEqual(['iron', 'silver', 'gold', 'imperial']);
    expect(nextCastleTier(3)!.minLevel).toBe(4);
    expect(nextCastleTier(9)!.title).toBe('Imperial Citadel');
    expect(nextCastleTier(10)).toBeNull();
    expect(CASTLE_TIERS.length).toBe(4);
  });
});

describe('sound effects', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    setSfxEnabled(true);
    store.clear();
    // reset module cache of preference by re-setting through storage read
  });

  it('persists the mute preference and defaults to on', () => {
    expect(SFX_STORAGE_KEY).toBe('realm-wars-sfx-enabled');
    setSfxEnabled(false);
    expect(store.get(SFX_STORAGE_KEY)).toBe('false');
    expect(isSfxEnabled()).toBe(false);
    expect(toggleSfx()).toBe(true);
    expect(store.get(SFX_STORAGE_KEY)).toBe('true');
  });

  it('safely no-ops when Web Audio is unavailable', () => {
    expect((globalThis as { AudioContext?: unknown }).AudioContext).toBeUndefined();
    expect(() => {
      unlockAudio();
      playClick(); playCoin(); playBuild(); playForge(); playHorn(); playVictory(); playDefeat();
    }).not.toThrow();
  });
});
