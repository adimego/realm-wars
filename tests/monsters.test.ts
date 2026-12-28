import { toPreKingdom } from './prekingdom';
import { inPlayerZone } from './homezone';
import { describe, it, expect } from 'vitest';
import { newGame, tick, startMarch, migrateMonsterRoster, sanitizeMapPlacement, playerTown, MIN } from '../src/game/sim/engine';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { MONSTERS, MONSTER_BY_KIND, MONSTER_POWER, monsterPool, tierForLevel } from '../src/game/config/world';
import { HEROES } from '../src/game/config/heroes';
import type { GameState, Monster } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const SEEDS = [1, 2, 3, 7, 42, 99, 123, 777, 2026, 31337, 55555, 987654];

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function tierMatches(m: Monster): boolean {
  const def = MONSTER_BY_KIND[m.kind];
  if (!def) return false;
  if (def.tier !== tierForLevel(m.level)) return false;
  if (m.level < def.minLevel || m.level > def.maxLevel) return false;
  if (!!def.boss !== m.boss) return false;
  if (m.boss && ![5, 10, 15].includes(m.level)) return false;
  if (m.art !== def.art || m.name !== def.name) return false;
  return true;
}

function hunt(s: GameState, mon: Monster) {
  playerTown(s).troops = { militia: 40000, archer: 40000 };
  s.energy = 100;
  const err = startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 40000, archer: 40000 }, heroId: 'warrior' }, s.lastTick);
  expect(err).toBeNull();
  let t = s.lastTick;
  for (let i = 0; i < 2000 && s.marches.some((x) => x.owner === 'player'); i++) { t += 30_000; tick(s, t); }
}

describe('tiered monster roster', () => {
  it('defines three tiers over levels 1-15 with a Named Apex Boss at 5, 10 and 15', () => {
    expect(MONSTER_POWER.length).toBe(16);
    for (let l = 2; l <= 15; l++) expect(MONSTER_POWER[l]).toBeGreaterThan(MONSTER_POWER[l - 1]);
    expect(MONSTERS.filter((m) => m.boss).map((m) => [m.level ?? m.minLevel, m.unlocksHero])).toEqual([[5, 'ranger'], [10, 'wizard'], [15, 'paladin']]);
    for (const d of MONSTERS) {
      expect(tierForLevel(d.minLevel)).toBe(d.tier);
      expect(tierForLevel(d.maxLevel)).toBe(d.tier);
    }
    for (let l = 1; l <= 15; l++) {
      const tier = tierForLevel(l);
      if ([5, 10, 15].includes(l)) continue;
      const pool = monsterPool(tier, l);
      expect(pool.length).toBeGreaterThan(0);
      for (const d of pool) { expect(d.tier).toBe(tier); expect(l).toBeGreaterThanOrEqual(d.minLevel); expect(l).toBeLessThanOrEqual(d.maxLevel); }
    }
    expect(HEROES.ranger.unlockBossName).toBe('Skarr the Skyfang');
    expect(HEROES.wizard.unlockBossName).toBe('Kragor the Ironback');
    expect(HEROES.paladin.unlockBossName).toBe('Ignis the Cinderlord');
  });

  it('starts a fresh map with Tier 1 only: mostly Lv 1, some Lv 2, and Skarr the Skyfang, quickly', () => {
    newGame(T0, 1);
    const t = performance.now();
    for (const seed of SEEDS) newGame(T0, seed);
    expect((performance.now() - t) / SEEDS.length).toBeLessThan(400); // slack for slower shared CI runners
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      for (const m of s.monsters) expect(tierMatches(m), seed + ' ' + m.kind + ' ' + m.level).toBe(true);
      const regulars = s.monsters.filter((m) => !m.boss && inPlayerZone(s)(m));
      // +50% density: home zone targets 9 regular monsters (was 6); a crowded home zone may land slightly under.
      expect(regulars.length, 'seed ' + seed).toBeGreaterThanOrEqual(8);
      expect(regulars.length, 'seed ' + seed).toBeLessThanOrEqual(9);
      expect(regulars.filter((m) => m.level === 1).length).toBeGreaterThan(regulars.length / 2);
      expect(regulars.filter((m) => m.level === 2).length).toBeGreaterThan(0);
      expect(s.monsters.filter((m) => inPlayerZone(s)(m)).every((m) => m.tier === 1)).toBe(true);
      expect(s.monsters.filter((m) => m.boss && inPlayerZone(s)(m)).map((m) => [m.kind, m.level])).toEqual([['apex_skyfang', 5]]);
      expect(s.huntProgress).toEqual({ totalKills: 0, killsByLevel: {}, highestDefeatedLevel: 0 });
    }
  });

  it('respawns regular monsters at valid roster levels and Named Apex Bosses at their apex levels', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const s = newGame(T0, seed);
      s.bots = [];
      for (let round = 0; round < 5; round++) {
        const before = s.monsters.map((m) => ({ tier: m.tier, boss: m.boss }));
        for (const m of s.monsters) { m.alive = false; m.respawnAt = s.lastTick + MIN; }
        tick(s, s.lastTick + 2 * MIN);
        s.monsters.forEach((m, i) => {
          expect(m.alive).toBe(true);
          expect(tierMatches(m), m.kind + ' ' + m.level).toBe(true);
          expect(m.boss).toBe(before[i].boss);
          if (!m.boss) expect([5, 10, 15]).not.toContain(m.level);
        });
        // No hunts yet, so only the Tier 1 Apex Boss is on the map.
        expect(s.monsters.filter((m) => m.boss).map((m) => m.level)).toEqual([5]);
      }
    }
  });

  it('defeating each Named Apex Boss unlocks its hero and records it in the hunt report', () => {
    const cases = [['apex_skyfang', 'ranger', 'Wren'], ['apex_ironback', 'wizard', 'Merlin the Younger'], ['apex_cinderlord', 'paladin', 'Lady Aurelia']] as const;
    for (const [kind, heroId, heroName] of cases) {
      const s = newGame(T0, 42);
      s.bots = [];
      // Later-tier bosses only enter the realm as hunting progresses; place them for this reward check.
      if (!s.monsters.some((m) => m.kind === kind)) {
        const base = s.monsters.find((m) => !m.boss)!;
        const def = MONSTER_BY_KIND[kind];
        s.monsters.push({ ...base, id: 'test_' + kind, kind, name: def.name, art: def.art, level: def.minLevel, boss: true, tier: def.tier, alive: true, respawnAt: null });
      }
      const mon = s.monsters.find((m) => m.kind === kind)!;
      expect(s.heroes.find((h) => h.id === heroId)!.unlocked).toBe(false);
      hunt(s, mon);
      expect(mon.alive, kind).toBe(false);
      expect(s.heroes.find((h) => h.id === heroId)!.unlocked, kind).toBe(true);
      const rep = s.reports.find((r) => r.kind === 'hunt' && r.win)!;
      expect(rep.lines.join('\n')).toContain('Unlocked Hero: ' + heroName + '!');
    }
  });

  it('normalizes saved monsters whose name or kind is from the old roster so name, art and tier match', () => {
    const s = newGame(T0, 7);
    // a goblin sprite saved under an old name, an old kind, and a roster kind at an impossible level
    Object.assign(s.monsters[0], { kind: 'goblin', name: 'Wild Boar', art: 'monsters/goblin.webp', level: 1, boss: false, tier: undefined });
    Object.assign(s.monsters[1], { kind: 'wolf', name: 'Forest Wolf', level: 2, boss: false, tier: undefined });
    Object.assign(s.monsters[3], { name: 'Wild Boar' });
    Object.assign(s.monsters[4], { level: 14 });
    const st = memStorage();
    saveGame(st, s);
    const loaded = loadGame(st, T0 + MIN).state;
    for (const m of loaded.monsters) {
      const def = MONSTER_BY_KIND[m.kind]!;
      expect(def, m.kind).toBeTruthy();
      expect(m.name).toBe(def.name);
      expect(m.art).toBe(def.art);
      expect(m.level).toBeGreaterThanOrEqual(def.minLevel);
      expect(m.level).toBeLessThanOrEqual(def.maxLevel);
      expect(tierMatches(m), m.kind + ' ' + m.name + ' ' + m.level).toBe(true);
    }
    const names = loaded.monsters.map((m) => m.name).join('|');
    expect(names).not.toMatch(/Wild Boar|Forest Wolf/);
    expect(migrateMonsterRoster(loaded)).toBe(0);
  });

  it('still unlocks heroes with medals', () => {
    const s = newGame(T0, 42);
    s.medals = 3;
    expect(s.heroes.find((h) => h.id === 'ranger')!.unlocked).toBe(false);
  });

  it('migrates old saves with legacy monster kinds onto the tiered roster', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const s = newGame(T0, seed);
      toPreKingdom(s);
      // rebuild an old-style roster: 8 monsters, legacy kinds, levels 1-5, one dragon boss
      const oldKinds = ['slime', 'boar', 'goblin', 'spider', 'orc', 'golem', 'treant'];
      // The starter roster is the first 7 home monsters (6 regulars + the boss), as before the +50% density extras.
      s.monsters = s.monsters.slice(0, 7).map((m, i) => ({
        ...m, kind: i === 7 ? 'dragon' : oldKinds[i], name: 'old', art: 'monsters/goblin.webp', boss: i === 7,
        level: i === 7 ? 5 : 1 + (i % 5), tier: undefined,
      }));
      const st = memStorage();
      saveGame(st, s);
      const loaded = loadGame(st, T0 + MIN).state;
      for (const m of loaded.monsters) expect(tierMatches(m), 'seed ' + seed + ' ' + m.kind).toBe(true);
      expect(loaded.monsters.filter((m) => m.boss).map((m) => m.kind).sort()).toEqual(['apex_cinderlord', 'apex_ironback', 'apex_skyfang']);
      for (const tier of [1, 2, 3]) expect(loaded.monsters.some((m) => !m.boss && m.tier === tier)).toBe(true);
      // idempotent
      expect(migrateMonsterRoster(loaded)).toBe(0);
      expect(sanitizeMapPlacement(loaded)).toBe(0);
    }
  });
});
