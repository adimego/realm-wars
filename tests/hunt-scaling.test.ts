import { toPreKingdom } from './prekingdom';
import { inPlayerZone } from './homezone';
import { describe, it, expect } from 'vitest';
import { newGame, tick, startMarch, playerTown, pickNextMonsterLevel, monsterLevelWeights, ensureProgressiveApexBosses, MIN } from '../src/game/sim/engine';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { MONSTER_BY_KIND } from '../src/game/config/world';
import type { GameState, HuntProgress, Monster } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}

function progressOf(levels: number[]): HuntProgress {
  const p: HuntProgress = { totalKills: 0, killsByLevel: {}, highestDefeatedLevel: 0 };
  for (const l of levels) { p.totalKills++; p.killsByLevel[l] = (p.killsByLevel[l] ?? 0) + 1; p.highestDefeatedLevel = Math.max(p.highestDefeatedLevel, l); }
  return p;
}

/** Plenty of easy monsters so the safety floor does not kick in. */
function easyMap(): Monster[] {
  return [1, 1, 1, 2].map((level, i) => ({ id: 'e' + i, kind: 'goblin_chieftain', name: 'Goblin Chieftain', art: '', level, boss: false, x: 0, y: 0, power: 1, alive: true, respawnAt: null }));
}

function distribution(p: HuntProgress, existing: Monster[] = easyMap(), n = 4000): Record<number, number> {
  const rng = lcg(12345);
  const counts: Record<number, number> = {};
  for (let i = 0; i < n; i++) { const l = pickNextMonsterLevel(p, existing, rng); counts[l] = (counts[l] ?? 0) + 1; }
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(counts)) out[Number(k)] = v / n;
  return out;
}

const mean = (d: Record<number, number>) => Object.entries(d).reduce((a, [k, v]) => a + Number(k) * v, 0);

const homeZoneOf = (s: GameState) => inPlayerZone(s);

function hunt(s: GameState, mon: Monster) {
  const pt = playerTown(s);
  mon.x = pt.x + 240; mon.y = pt.y + 60; // hunt inside the player's zone (gates guard the others)
  playerTown(s).troops = { militia: 40000, archer: 40000 };
  s.energy = 100;
  const err = startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 40000, archer: 40000 }, heroId: 'warrior' }, s.lastTick);
  expect(err).toBeNull();
  const kills = s.huntProgress?.totalKills ?? 0;
  let t = s.lastTick;
  for (let i = 0; i < 2000 && s.marches.some((x) => x.owner === 'player'); i++) { t += 30_000; tick(s, t); }
  expect(s.huntProgress!.totalKills, 'hunt of ' + mon.name + ' Lv ' + mon.level).toBe(kills + 1);
}

describe('monster levels scale with hunting progress', () => {
  it('fresh map is mostly Lv 1 with some Lv 2 and only the Tier 1 Apex Boss', () => {
    for (const seed of [1, 5, 42, 777]) {
      const s = newGame(T0, seed);
      const levels = s.monsters.filter((m) => !m.boss && homeZoneOf(s)(m)).map((m) => m.level);
      expect(levels.filter((l) => l === 1).length).toBeGreaterThan(levels.length / 2);
      expect(Math.max(...levels)).toBeLessThanOrEqual(2);
      expect(s.monsters.some((m) => m.level >= 6 && homeZoneOf(s)(m))).toBe(false);
      expect(s.monsters.filter((m) => m.boss && homeZoneOf(s)(m)).map((m) => m.name)).toEqual(['Skarr the Skyfang']);
    }
    const d = distribution(progressOf([]));
    expect(d[1]).toBeCloseTo(0.7, 1);
    expect(d[2]).toBeCloseTo(0.3, 1);
    expect(Object.keys(d).map(Number).every((l) => l <= 2)).toBe(true);
  });

  it('hunting Lv 1 monsters shifts respawns to Lv 2, then Lv 3, Lv 4 and on into Tiers 2 and 3', () => {
    const d0 = distribution(progressOf([]));
    const d1 = distribution(progressOf([1]));
    const d2 = distribution(progressOf([1, 1]));
    const d3 = distribution(progressOf([1, 1, 1]));
    // first Lv 1 kill starts shifting weight toward Lv 2
    expect(d1[2] ?? 0).toBeGreaterThan(d0[2] ?? 0);
    // 2-3 Lv 1 kills: Lv 2 is dominant (or Lv 3 takes over) and Lv 3 is introduced
    expect((d2[2] ?? 0)).toBeGreaterThan(d2[1] ?? 0);
    expect(d2[3] ?? 0).toBeGreaterThan(0.1);
    expect(d3[3] ?? 0).toBeGreaterThan(d3[2] ?? 0);

    const means = [0, 1, 2, 3, 5, 7, 9, 12, 15, 18, 22].map((k) => mean(distribution(progressOf(Array(k).fill(1)))));
    for (let i = 1; i < means.length; i++) expect(means[i]).toBeGreaterThanOrEqual(means[i - 1] - 1e-9);
    expect(means[means.length - 1]).toBeGreaterThan(means[0] + 6);

    const late = distribution(progressOf(Array(12).fill(1)));
    expect(Object.keys(late).map(Number).some((l) => l >= 6 && l <= 9)).toBe(true);
    const end = distribution(progressOf(Array(22).fill(1)));
    expect(Object.keys(end).map(Number).some((l) => l >= 11)).toBe(true);

    // never a boss level, always a roster level with a matching species
    for (const k of [0, 3, 8, 14, 30]) {
      for (const l of Object.keys(distribution(progressOf(Array(k).fill(1)))).map(Number)) {
        expect([5, 10, 15]).not.toContain(l);
        expect(l).toBeGreaterThanOrEqual(1);
        expect(l).toBeLessThanOrEqual(14);
      }
    }
    // weights sum to 1 and are deterministic
    const w = monsterLevelWeights(progressOf([1, 2]));
    expect(w.reduce((a, b) => a + b.weight, 0)).toBeCloseTo(1, 6);
  });

  it('beating a higher-level monster pulls the frontier up to that band', () => {
    const farm = mean(distribution(progressOf([1, 1])));
    const high = mean(distribution(progressOf([1, 4])));
    expect(high).toBeGreaterThan(farm);
  });

  it('safety floor keeps approachable monsters when the map runs short of them', () => {
    const p = progressOf(Array(14).fill(1)); // frontier well into Tier 2, but highest defeated is Lv 1
    const hardMap: Monster[] = [7, 8, 9].map((level, i) => ({ id: 'h' + i, kind: 'orc_warlord', name: '', art: '', level, boss: false, x: 0, y: 0, power: 1, alive: true, respawnAt: null }));
    const d = distribution(p, hardMap);
    expect(Object.keys(d).map(Number)).toEqual([1]);
    const ok = distribution(p, easyMap());
    expect(mean(ok)).toBeGreaterThan(4);
  });

  it('records only the player\'s hunt victories in huntProgress', () => {
    const s = newGame(T0, 42);
    s.bots = [];
    const mon = s.monsters.find((m) => !m.boss && m.level === 1)!;
    hunt(s, mon);
    expect(s.huntProgress).toEqual({ totalKills: 1, killsByLevel: { 1: 1 }, highestDefeatedLevel: 1 });
  });

  it('rival bot kills do not inflate the player\'s huntProgress', () => {
    const s = newGame(T0, 7);
    const bot = s.bots[0];
    const bt = s.towns.find((t) => t.owner === bot.id)!;
    bt.troops = { militia: 60000, archer: 60000 };
    const mon = s.monsters.filter((m) => !m.boss).sort((a, b) => Math.hypot(a.x - bt.x, a.y - bt.y) - Math.hypot(b.x - bt.x, b.y - bt.y))[0];
    const before = JSON.stringify(s.huntProgress);
    expect(startMarch(s, bot.id, { kind: 'hunt', targetId: mon.id, troops: { militia: 60000 }, heroId: null }, s.lastTick)).toBeNull();
    let t = s.lastTick;
    for (let i = 0; i < 3000 && mon.alive; i++) { t += 30_000; tick(s, t); }
    expect(mon.alive).toBe(false);
    expect(JSON.stringify(s.huntProgress)).toBe(before);
    expect(s.huntProgress!.totalKills).toBe(0);
    expect(s.monsters.some((m) => m.kind === 'apex_ironback')).toBe(false);
  });

  it('Tier 2 and Tier 3 Apex Bosses enter the realm once the player reaches their thresholds, with a notice', () => {
    const s = newGame(T0, 3);
    s.bots = [];
    expect(s.monsters.some((m) => m.kind === 'apex_ironback')).toBe(false);
    // Lv 4 victory unlocks Kragor
    const base = s.monsters.find((m) => !m.boss)!;
    s.monsters.push({ ...base, id: 'lv4', kind: 'gryphon', name: 'Suncrest Gryphon', art: MONSTER_BY_KIND.gryphon.art, level: 4, tier: 1, alive: true, respawnAt: null });
    hunt(s, s.monsters.find((m) => m.id === 'lv4')!);
    expect(s.huntProgress!.highestDefeatedLevel).toBe(4);
    const kragor = s.monsters.find((m) => m.kind === 'apex_ironback');
    expect(kragor?.level).toBe(10);
    expect(s.monsters.some((m) => m.kind === 'apex_cinderlord')).toBe(false);
    expect(s.reports.some((r) => r.title.includes('Kragor the Ironback') && r.title.includes('entered'))).toBe(true);

    // Kragor respawns at Lv 10
    kragor!.alive = false; kragor!.respawnAt = s.lastTick + MIN;
    tick(s, s.lastTick + 2 * MIN);
    expect(kragor!.alive).toBe(true);
    expect(kragor!.level).toBe(10);

    s.monsters.push({ ...base, id: 'lv9', kind: 'stone_golem', name: 'Stone Golem', art: MONSTER_BY_KIND.stone_golem.art, level: 9, tier: 2, alive: true, respawnAt: null });
    hunt(s, s.monsters.find((m) => m.id === 'lv9')!);
    const ignis = s.monsters.find((m) => m.kind === 'apex_cinderlord');
    expect(ignis?.level).toBe(15);
    expect(s.reports.some((r) => r.title.includes('Ignis the Cinderlord'))).toBe(true);
    // idempotent
    expect(ensureProgressiveApexBosses(s, s.lastTick)).toBe(0);
    expect(s.monsters.filter((m) => m.boss).length).toBe(3);
  });

  it('defeating Skarr the Skyfang brings Kragor, and Kragor brings Ignis', () => {
    const s = newGame(T0, 9);
    s.bots = [];
    hunt(s, s.monsters.find((m) => m.kind === 'apex_skyfang')!);
    expect(s.monsters.some((m) => m.kind === 'apex_ironback')).toBe(true);
    hunt(s, s.monsters.find((m) => m.kind === 'apex_ironback')!);
    expect(s.monsters.some((m) => m.kind === 'apex_cinderlord')).toBe(true);
  });

  it('respawned regular monsters climb in level as the player hunts', () => {
    const s = newGame(T0, 11);
    s.bots = [];
    const avgLevel = () => { const r = s.monsters.filter((m) => !m.boss); return r.reduce((a, m) => a + m.level, 0) / r.length; };
    const cycle = () => {
      for (const m of s.monsters) if (!m.boss) { m.alive = false; m.respawnAt = s.lastTick + MIN; }
      tick(s, s.lastTick + 2 * MIN);
    };
    cycle();
    const early = avgLevel();
    expect(early).toBeLessThan(2.2);
    for (let k = 0; k < 12; k++) {
      const target = s.monsters.find((m) => !m.boss && m.alive)!;
      hunt(s, target);
    }
    expect(s.huntProgress!.totalKills).toBe(12);
    cycle();
    expect(avgLevel()).toBeGreaterThan(early + 2);
    for (const m of s.monsters) {
      const def = MONSTER_BY_KIND[m.kind];
      expect(m.name).toBe(def.name);
      expect(m.level).toBeGreaterThanOrEqual(def.minLevel);
      expect(m.level).toBeLessThanOrEqual(def.maxLevel);
    }
  });

  it('migrates saves without huntProgress and keeps their existing monsters and bosses', () => {
    const s = toPreKingdom(newGame(T0, 21));
    // simulate a save from before this change: full three-tier map, no huntProgress, some past hunts
    const base = s.monsters[0];
    const extra: [string, number, boolean][] = [['dire_lion', 6, false], ['stone_golem', 9, false], ['apex_ironback', 10, true], ['emerald_wyvern', 11, false], ['crimson_dragon', 14, false], ['apex_cinderlord', 15, true]];
    for (const [kind, level, boss] of extra) {
      const def = MONSTER_BY_KIND[kind];
      s.monsters.push({ ...base, id: 'old_' + kind, kind, name: def.name, art: def.art, level, boss, tier: def.tier, alive: true, respawnAt: null, x: 200 + extra.length * 10, y: 300 });
    }
    delete s.huntProgress;
    s.stats.hunts = 6;
    const before = s.monsters.map((m) => m.id + ':' + m.kind + ':' + m.level).sort();
    const st = memStorage();
    saveGame(st, s);
    const loaded = loadGame(st, T0 + MIN).state;
    expect(loaded.huntProgress).toBeTruthy();
    expect(loaded.huntProgress!.totalKills).toBe(6);
    expect(loaded.huntProgress!.highestDefeatedLevel).toBeGreaterThanOrEqual(1);
    const ids = new Set(before.map((x) => x.split(':')[0]));
    const after = loaded.monsters.filter((m) => ids.has(m.id)).map((m) => m.id + ':' + m.kind + ':' + m.level).sort();
    expect(after).toEqual(before);
    // idempotent
    const again = loadGame(st, T0 + 2 * MIN).state;
    expect(again.huntProgress).toEqual(loaded.huntProgress);
  });

  it('reloading a fresh game does not add Tier 2/3 monsters or bosses', () => {
    const s = newGame(T0, 33);
    const st = memStorage();
    saveGame(st, s);
    const loaded = loadGame(st, T0 + MIN).state;
    expect(loaded.monsters.length).toBe(s.monsters.length);
    expect(loaded.monsters.filter(homeZoneOf(loaded)).every((m) => m.tier === 1)).toBe(true);
    expect(loaded.huntProgress).toEqual({ totalKills: 0, killsByLevel: {}, highestDefeatedLevel: 0 });
  });
});
