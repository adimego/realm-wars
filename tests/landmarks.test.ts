let quadHits = 0;
import { describe, it, expect } from 'vitest';
import {
  newGame, tick, startMarch, playerTown, recallLandmarkGarrison, scoutLandmark, landmarkBuffs, landmarkDefenders,
  buildingTimeMs, gatherDurationMs, marchSpeed, estimateLandmarkCapture, MIN,
} from '../src/game/sim/engine';
import { loadGame, saveGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import { incomingThreats, gearCosts } from '../src/game/sim/city';
import { trainTroops, startResearch } from '../src/game/sim/engine';
import { zoneAt, zoneDistance, footprintOnBlocked, ZONE_NODE_TIERS, ZONE_MONSTER_LEVELS, zonesForMonsterLevel } from '../src/game/config/world';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const SEEDS = [1, 2, 3, 7, 42, 99, 123, 777];

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function advanceUntil(s: GameState, done: () => boolean, step = 15_000, max = 2000) {
  let t = s.lastTick;
  for (let i = 0; i < max && !done(); i++) { t += step; tick(s, t); }
  return t;
}

function strongPlayer(s: GameState) {
  const p = playerTown(s);
  p.troops = { militia: 800, spearman: 300, archer: 400 };
  for (const h of s.heroes) h.unlocked = true;
  p.buildings.hospital = 5;
  return p;
}

describe('kingdom zones', () => {
  it('splits the map into Frontier Rim, Heartland and Royal Core by elliptical distance from the centre', () => {
    expect(zoneDistance(1200, 900)).toBe(0);
    expect(zoneAt(1200, 900)).toBe(3);
    expect(zoneAt(1200 + 1200 * 0.2, 900)).toBe(3);
    expect(zoneAt(1200, 900 + 900 * 0.5)).toBe(2);
    expect(zoneAt(1200 + 1200 * 0.5, 900)).toBe(2);
    expect(zoneAt(1200 + 1200 * 0.9, 900)).toBe(1);
    expect(zoneAt(100, 100)).toBe(1);
    // elliptical: the same pixel offset counts more vertically on the 4:3 map
    expect(zoneDistance(1200, 900 + 450)).toBeCloseTo(zoneDistance(1200 + 600, 900), 9);
  });

  it('defines zone level ranges: Frontier 1-2 nodes / 1-3 monsters, Heartland 2-4 / 3-7, Core 4-5 / 6-12+', () => {
    expect(ZONE_NODE_TIERS).toEqual({ 1: [1, 2], 2: [2, 4], 3: [4, 5] });
    expect(ZONE_MONSTER_LEVELS[1]).toEqual([1, 3]);
    expect(ZONE_MONSTER_LEVELS[2]).toEqual([3, 7]);
    expect(ZONE_MONSTER_LEVELS[3][0]).toBe(6);
    expect(zonesForMonsterLevel(1)).toEqual([1]);
    expect(zonesForMonsterLevel(5, true)).toEqual([2]);
    expect(zonesForMonsterLevel(12)).toEqual([3]);
  });

  it('generates resource nodes whose tiers follow their zone', () => {
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      for (const n of s.nodes) {
        const [lo, hi] = ZONE_NODE_TIERS[zoneAt(n.x, n.y)];
        expect(n.tier, `seed ${seed} node at ${n.x},${n.y}`).toBeGreaterThanOrEqual(lo);
        expect(n.tier).toBeLessThanOrEqual(hi);
      }
    }
  });

  it('starts early monsters on the Frontier Rim (Lv 1-2) with the Lv 5 Apex in the Heartland', () => {
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      for (const m of s.monsters) {
        if (m.boss) expect(zoneAt(m.x, m.y)).toBe(2);
        else { expect(zoneAt(m.x, m.y)).toBe(1); expect(m.level).toBeLessThanOrEqual(2); }
      }
    }
  });

  it('keeps respawned nodes and monsters inside the level range of their zone', () => {
    const s = newGame(T0, 5);
    // veteran hunter so higher monster levels appear
    s.huntProgress = { totalKills: 30, killsByLevel: { 9: 3 }, highestDefeatedLevel: 9 };
    let t = s.lastTick;
    for (const n of s.nodes) { n.amount = 0; n.respawnAt = t + MIN; }
    for (const m of s.monsters) { m.alive = false; m.respawnAt = t + MIN; }
    t += 2 * MIN;
    tick(s, t);
    for (const n of s.nodes) {
      const [lo, hi] = ZONE_NODE_TIERS[zoneAt(n.x, n.y)];
      expect(n.tier).toBeGreaterThanOrEqual(lo);
      expect(n.tier).toBeLessThanOrEqual(hi);
    }
    for (const m of s.monsters.filter((m) => m.alive && !m.boss)) {
      expect(zonesForMonsterLevel(m.level, m.boss), `${m.name} Lv ${m.level} in zone ${zoneAt(m.x, m.y)}`).toContain(zoneAt(m.x, m.y));
    }
    // roaming keeps monsters in zones suited to their level
    for (let i = 0; i < 6; i++) { t += 31 * MIN; tick(s, t); }
    for (const m of s.monsters.filter((m) => m.alive && !m.boss)) {
      expect(zonesForMonsterLevel(m.level, m.boss)).toContain(zoneAt(m.x, m.y));
    }
  });
});

describe('landmark generation', () => {
  it('places all 7 landmarks on open ground in their zones and quadrants', () => {
    quadHits = 0;
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      const lms = s.landmarks!;
      expect(lms.map((l) => l.key).sort()).toEqual(['citadel', 'forge', 'fury', 'harvest', 'iron', 'valor', 'wisdom']);
      for (const l of lms) {
        expect(footprintOnBlocked(l.x, l.y, 'other'), `${seed} ${l.key}`).toBe(false);
        expect(l.owner).toBeNull();
        const shrine = ['harvest', 'forge', 'valor', 'wisdom'].includes(l.key);
        expect(zoneAt(l.x, l.y)).toBe(shrine ? 2 : 3);
      }
      const L = Object.fromEntries(lms.map((l) => [l.key, l]));
      // One shrine per quadrant whenever that quadrant's Heartland has open, spaced ground.
      const quad = [L.harvest.x < 1200 && L.harvest.y < 900, L.forge.x >= 1200 && L.forge.y < 900, L.valor.x < 1200 && L.valor.y >= 900, L.wisdom.x >= 1200 && L.wisdom.y >= 900];
      quadHits += quad.filter(Boolean).length;
      expect(L.iron.x < 1200).toBe(true);
      expect(L.fury.x >= 1200).toBe(true);
    }
    expect(quadHits).toBeGreaterThanOrEqual(SEEDS.length * 4 * 0.7);
    // neutral garrisons scale Shrine < Sanctum < Citadel
    const s0 = newGame(T0, 1);
    const cnt = (k: string) => Object.values(s0.landmarks!.find((l) => l.key === k)!.garrison).reduce((a, b) => a + (b ?? 0), 0);
    expect(cnt('harvest')).toBeLessThan(cnt('iron'));
    expect(cnt('iron')).toBeLessThan(cnt('citadel'));
  });

  it('migrates older saves by adding the 7 landmarks without overlapping towns, nodes, monsters or terrain', () => {
    const st = memStorage();
    const s = newGame(T0, 11);
    delete s.landmarks;
    saveGame(st, s);
    const loaded = loadGame(st, T0 + MIN).state;
    expect(loaded.landmarks).toHaveLength(7);
    for (const l of loaded.landmarks!) {
      expect(footprintOnBlocked(l.x, l.y, 'other')).toBe(false);
      for (const t of loaded.towns) expect(Math.hypot(t.x - l.x, t.y - l.y)).toBeGreaterThanOrEqual(210 * 0.6 - 1e-6);
      for (const n of loaded.nodes) if (n.respawnAt === null) expect(Math.hypot(n.x - l.x, n.y - l.y)).toBeGreaterThanOrEqual(125 * 0.6 - 1e-6);
    }
    // idempotent: reloading keeps the same landmarks
    const before = JSON.stringify(loaded.landmarks);
    saveGame(st, loaded);
    const again = loadGame(st, T0 + 2 * MIN).state;
    expect(JSON.stringify(again.landmarks!.map((l) => [l.id, l.x, l.y]))).toBe(JSON.stringify(JSON.parse(before).map((l: { id: string; x: number; y: number }) => [l.id, l.x, l.y])));
    expect(st.getItem(SAVE_KEY)).toBeTruthy();
  });
});

describe('capture, garrison and ownership', () => {
  it('captures a neutral landmark, stations survivors, returns the hero, and supports reinforce and recall', () => {
    const s = newGame(T0, 3);
    const p = strongPlayer(s);
    const lm = s.landmarks!.find((l) => l.key === 'harvest')!;
    expect(startMarch(s, 'player', { kind: 'capture', targetId: lm.id, troops: { militia: 400, archer: 250 }, heroId: 'warrior' }, s.lastTick)).toBeNull();
    advanceUntil(s, () => !s.marches.some((m) => m.kind === 'capture' && m.phase === 'outbound'));
    expect(lm.owner).toBe('player');
    const stationed = Object.values(lm.garrison).reduce((a, b) => a + (b ?? 0), 0);
    expect(stationed).toBeGreaterThan(0);
    const rep = s.reports.find((r) => r.title.startsWith('Captured:'))!;
    expect(rep).toBeTruthy();
    expect(rep.lines.join(' ')).not.toMatch(/luck/i);
    const back = s.marches.find((m) => m.owner === 'player' && m.phase === 'returning' && m.targetType === 'landmark')!;
    expect(back.heroId).toBe('warrior');
    expect(back.arriveAt - back.departAt).toBeGreaterThan(1000);
    advanceUntil(s, () => !s.marches.some((m) => m.owner === 'player'));

    // reinforce
    const before = lm.garrison.militia ?? 0;
    expect(startMarch(s, 'player', { kind: 'reinforce', targetId: lm.id, troops: { militia: 20 }, heroId: null }, s.lastTick)).toBeNull();
    advanceUntil(s, () => !s.marches.some((m) => m.owner === 'player'));
    expect(lm.garrison.militia).toBe(before + 20);

    // cannot capture own landmark
    expect(startMarch(s, 'player', { kind: 'capture', targetId: lm.id, troops: { militia: 5 }, heroId: null }, s.lastTick)).toMatch(/already hold/);

    // recall: troops come home, ownership stays with a local watch
    const homeBefore = p.troops.militia ?? 0;
    const garrison = lm.garrison.militia ?? 0;
    expect(recallLandmarkGarrison(s, 'player', lm.id, s.lastTick)).toBeNull();
    advanceUntil(s, () => !s.marches.some((m) => m.owner === 'player'));
    expect(p.troops.militia).toBe(homeBefore + garrison + (lm.garrison.archer ?? 0) * 0);
    expect(lm.owner).toBe('player');
    expect(landmarkDefenders(lm).watch).toBe(true);
  });

  it('a losing attack reduces the neutral garrison, which then slowly regenerates', () => {
    const s = newGame(T0, 3);
    strongPlayer(s);
    const lm = s.landmarks!.find((l) => l.key === 'citadel')!;
    const before = Object.values(lm.garrison).reduce((a, b) => a + (b ?? 0), 0);
    expect(startMarch(s, 'player', { kind: 'capture', targetId: lm.id, troops: { militia: 30 }, heroId: null }, s.lastTick)).toBeNull();
    advanceUntil(s, () => !s.marches.some((m) => m.kind === 'capture' && m.phase === 'outbound'));
    expect(lm.owner).toBeNull();
    const after = Object.values(lm.garrison).reduce((a, b) => a + (b ?? 0), 0);
    expect(after).toBeLessThan(before);
    expect(s.reports.some((r) => r.title.startsWith('Battle at'))).toBe(true);
    tick(s, s.lastTick + 45 * MIN);
    const regen = Object.values(lm.garrison).reduce((a, b) => a + (b ?? 0), 0);
    expect(regen).toBeGreaterThan(after);
    expect(regen).toBeLessThanOrEqual(before);
  });

  it('estimates capture odds from the combat math without luck copy', () => {
    const s = newGame(T0, 3);
    strongPlayer(s);
    const lm = s.landmarks!.find((l) => l.key === 'harvest')!;
    const strong = estimateLandmarkCapture(s, lm, { militia: 600, archer: 300 }, 'warrior');
    const weak = estimateLandmarkCapture(s, lm, { militia: 5 }, null);
    expect(strong.winChance).toBeGreaterThan(90);
    expect(weak.winChance).toBeLessThan(10);
    expect(estimateLandmarkCapture(s, lm, {}, null).label).toMatch(/Select troops/);
    for (const e of [strong, weak]) expect(e.label + e.tip).not.toMatch(/luck/i);
  });

  it('transfers ownership when a rival takes a player-held landmark', () => {
    const s = newGame(T0, 3);
    strongPlayer(s);
    const lm = s.landmarks!.find((l) => l.key === 'valor')!;
    lm.owner = 'player';
    lm.garrison = { militia: 5 };
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    bot.troops = { militia: 600, archer: 300 };
    expect(startMarch(s, bot.owner, { kind: 'capture', targetId: lm.id, troops: { militia: 500, archer: 250 }, heroId: null }, s.lastTick)).toBeNull();
    advanceUntil(s, () => !s.marches.some((m) => m.kind === 'capture' && m.phase === 'outbound'));
    expect(lm.owner).toBe(bot.owner);
    expect(s.reports.some((r) => r.kind === 'battle' && r.title.includes('Shrine of Valor'))).toBe(true);
  });
});

describe('realm-wide landmark buffs', () => {
  it('applies held-landmark bonuses to gathering, construction, training, research, marching, production and forging', () => {
    const s = newGame(T0, 3);
    const p = playerTown(s);
    p.buildings.barracks = 3; p.buildings.academy = 3;
    const node = s.nodes[0];
    const base = {
      build: buildingTimeMs(s, p, 'farm', 3),
      gather: gatherDurationMs(s, 'player', node, { militia: 50 }, null),
      march: marchSpeed(s, 'player', { militia: 10 }, undefined),
      gold: gearCosts(s, 2).gold,
    };
    const hold = (key: string) => { s.landmarks!.find((l) => l.key === key)!.owner = 'player'; };
    hold('harvest'); hold('forge'); hold('valor'); hold('wisdom'); hold('citadel');
    const b = landmarkBuffs(s, 'player');
    expect(b.gather).toBeCloseTo(0.12);
    expect(b.production).toBeCloseTo(0.27);
    expect(b.build).toBeCloseTo(0.10);
    expect(b.train).toBeCloseTo(0.10);
    expect(b.research).toBeCloseTo(0.12);
    expect(b.march).toBeCloseTo(0.10);
    expect(buildingTimeMs(s, p, 'farm', 3)).toBeCloseTo(base.build / 1.10, 5);
    expect(gatherDurationMs(s, 'player', node, { militia: 50 }, null)).toBeCloseTo(base.gather / 1.12, 5);
    expect(marchSpeed(s, 'player', { militia: 10 }, undefined)).toBeCloseTo(base.march * 1.10, 5);
    expect(gearCosts(s, 2).gold).toBeLessThan(base.gold);

    // training and research durations
    const s2 = newGame(T0, 3);
    const p2 = playerTown(s2);
    p2.buildings.barracks = 3; p2.buildings.academy = 3;
    p2.resources = { food: 1e6, wood: 1e6, stone: 1e6, gold: 1e6 };
    const snap = structuredClone(s2);
    void snap;
    trainTroops(s2, 'player', 'militia', 10, s2.lastTick);
    startResearch(s2, 'player', 'farming', s2.lastTick);
    const trainDur = p2.trainQueue[0].endsAt - p2.trainQueue[0].startedAt;
    const resDur = p2.researchQueue[0].endsAt - p2.researchQueue[0].startedAt;
    const s3 = structuredClone(s2);
    s3.landmarks!.find((l) => l.key === 'valor')!.owner = 'player';
    s3.landmarks!.find((l) => l.key === 'wisdom')!.owner = 'player';
    const p3 = playerTown(s3);
    p3.trainQueue = []; p3.researchQueue = [];
    trainTroops(s3, 'player', 'militia', 10, s3.lastTick);
    startResearch(s3, 'player', 'farming', s3.lastTick);
    expect(p3.trainQueue[0].endsAt - p3.trainQueue[0].startedAt).toBeCloseTo(trainDur / 1.10, 2);
    expect(p3.researchQueue[0].endsAt - p3.researchQueue[0].startedAt).toBeCloseTo(resDur / 1.12, 2);

    // production: compare resource gain over an hour with and without Harvest
    const a = newGame(T0, 3); const c = newGame(T0, 3);
    c.landmarks!.find((l) => l.key === 'harvest')!.owner = 'player';
    for (const g of [a, c]) { const t = playerTown(g); t.resources = { food: 0, wood: 0, stone: 0, gold: 0 }; t.troops = {}; }
    tick(a, T0 + 30 * MIN); tick(c, T0 + 30 * MIN);
    expect(playerTown(c).resources.food).toBeGreaterThan(playerTown(a).resources.food * 1.1);
  });

  it('gives rival bots the buffs of landmarks they hold', () => {
    const s = newGame(T0, 3);
    const bot = s.bots[0].id;
    s.landmarks!.find((l) => l.key === 'fury')!.owner = bot;
    expect(landmarkBuffs(s, bot).armyAttack).toBeCloseTo(0.10);
    expect(landmarkBuffs(s, 'player').armyAttack).toBe(0);
  });
});

describe('rival bot landmark activity', () => {
  it('lets awake bots contest landmarks, alerts the Watchtower and writes a battle report when they attack a player-held landmark', () => {
    let captured = 0, attackedPlayer = 0;
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      strongPlayer(s);
      // bots are strong and awake at noon
      for (const t of s.towns) if (t.owner !== 'player') t.troops = { militia: 900, spearman: 300, archer: 400 };
      for (const b of s.bots) { b.sleepStart = 2; b.sleepEnd = 3; }
      const held = s.landmarks!.find((l) => l.key === 'citadel')!;
      held.owner = 'player'; held.garrison = { militia: 3 };
      let sawThreat = false;
      let t = s.lastTick;
      for (let i = 0; i < 24 * 12; i++) {
        t += 5 * MIN;
        tick(s, t);
        if (incomingThreats(s).some((x) => x.landmarkId === held.id)) sawThreat = true;
      }
      if (s.landmarks!.some((l) => l.owner && l.owner !== 'player')) captured++;
      if (sawThreat || s.reports.some((r) => r.kind === 'battle' && r.title.includes('Sovereign Citadel'))) attackedPlayer++;
    }
    expect(captured).toBeGreaterThan(0);
    expect(attackedPlayer).toBeGreaterThan(0);
  });

  it('never sends bots after landmarks while they sleep', () => {
    const s = newGame(T0, 4);
    for (const t of s.towns) if (t.owner !== 'player') t.troops = { militia: 900, spearman: 300, archer: 400 };
    // everyone asleep all day
    for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 24; b.groggyWakeAt = null; }
    let t = s.lastTick;
    for (let i = 0; i < 24 * 6; i++) { t += 10 * MIN; tick(s, t); }
    expect(s.marches.some((m) => m.targetType === 'landmark')).toBe(false);
    expect(s.landmarks!.every((l) => l.owner === null)).toBe(true);
  });

  it('keeps bot schedules and personalities out of landmark data and reports', () => {
    const s = newGame(T0, 3);
    const text = JSON.stringify(s.landmarks) + JSON.stringify(s.reports);
    expect(text).not.toMatch(/sleepStart|sleepEnd|personality|wakeOnAlert|nextLoginAt/);
    const lm = s.landmarks![0];
    lm.owner = s.bots[0].id;
    scoutLandmark(s, lm.id);
    expect(lm.scouted).toBe(true);
  });
});
