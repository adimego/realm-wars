import { describe, it, expect } from 'vitest';
import { pointAlongPath } from '../src/game/sim/pathing';
import { inPlayerZone } from './homezone';
import {
  newGame, tick, playerTown, upgradeBuilding, trainTroops, healWounded, startResearch, startMarch, recallMarch,
  buildingTimeMs, siegeDurationMs, sally, callForAid, unlockHero, craftGear, useSpeedup, botIsAsleep, isSleepHour,
  marchPosition, storageCap, MIN,
} from '../src/game/sim/engine';
import { publicView } from '../src/game/sim/view';
import { loadGame, saveGame, serialize, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import { SIEGE } from '../src/game/config/world';
import type { GameState } from '../src/game/sim/types';

// A fixed daytime start: 2026-06-01 12:00 local
const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function fresh(seed = 42): GameState { return newGame(T0, seed); }

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

describe('simulation tick and economy', () => {
  it('produces resources over time', () => {
    const s = fresh();
    const p = playerTown(s);
    const before = p.resources.food;
    tick(s, T0 + 30 * MIN);
    expect(playerTown(s).resources.food).toBeGreaterThan(before);
    expect(s.lastTick).toBe(T0 + 30 * MIN);
  });

  it('caps production at storage', () => {
    const s = fresh();
    const p = playerTown(s);
    p.resources = { food: 1e9, wood: 1e9, stone: 1e9, gold: 1e9 };
    tick(s, T0 + 60 * MIN);
    expect(playerTown(s).resources.wood).toBe(1e9); // already above cap: not reduced, not grown
    const s2 = fresh();
    playerTown(s2).resources = { food: 0, wood: 0, stone: 0, gold: 0 };
    tick(s2, T0 + 30 * 24 * 60 * MIN > T0 + 3 * 24 * 60 * MIN ? T0 + 3 * 24 * 60 * MIN : T0);
    expect(playerTown(s2).resources.wood).toBeLessThanOrEqual(storageCap(playerTown(s2)));
  }, 60000);

  it('is deterministic for a given seed', () => {
    const a = fresh(7), b = fresh(7);
    tick(a, T0 + 5 * 60 * MIN); tick(b, T0 + 5 * 60 * MIN);
    expect(serialize(a)).toBe(serialize(b));
  });
});

describe('save and offline catch-up', () => {
  it('saves under realm-wars-save-v1 and catches up offline time on load', () => {
    const st = memStorage();
    const s = fresh();
    saveGame(st, s);
    expect(st.getItem(SAVE_KEY)).toBeTruthy();
    expect(SAVE_KEY).toBe('realm-wars-save-v1');
    const foodBefore = playerTown(s).resources.food;
    const loaded = loadGame(st, T0 + 3 * 60 * MIN);
    expect(loaded.fresh).toBe(false);
    expect(loaded.offlineMs).toBe(3 * 60 * MIN);
    expect(playerTown(loaded.state).resources.food).toBeGreaterThan(foodBefore);
    expect(loaded.state.lastTick).toBe(T0 + 3 * 60 * MIN);
  });

  it('offline catch-up matches online ticking', () => {
    const online = fresh(9);
    for (let t = T0; t <= T0 + 120 * MIN; t += MIN) tick(online, t);
    const st = memStorage();
    saveGame(st, fresh(9));
    const offline = loadGame(st, T0 + 120 * MIN).state;
    expect(playerTown(offline).resources.wood).toBeCloseTo(playerTown(online).resources.wood, 6);
    expect(offline.marches.length).toBe(online.marches.length);
  });

  it('creates a fresh game when the save is missing or corrupt', () => {
    const st = memStorage();
    expect(loadGame(st, T0).fresh).toBe(true);
    st.setItem(SAVE_KEY, '{bad json');
    expect(loadGame(st, T0).fresh).toBe(true);
  });
});

describe('building timers and queues', () => {
  it('starts an upgrade with a real timer and completes it when the timer ends', () => {
    const s = fresh();
    const p = playerTown(s);
    const wood = p.resources.wood;
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toBeNull();
    expect(playerTown(s).resources.wood).toBeLessThan(wood);
    const job = playerTown(s).buildQueue[0];
    expect(job.endsAt).toBeGreaterThan(T0);
    expect(upgradeBuilding(s, 'player', 'lumber', T0)).toBeNull(); // 1+1 queue: goes to the Next-up slot
    expect(p.buildNext?.building).toBe('lumber');
    expect(upgradeBuilding(s, 'player', 'quarry', T0)).toMatch(/busy|queue|full/i);
    tick(s, job.endsAt - 1000);
    expect(playerTown(s).buildings.farm).toBe(1);
    tick(s, job.endsAt + 1);
    expect(playerTown(s).buildings.farm).toBe(2);
    expect(playerTown(s).buildings.lumber).toBe(1); // Next-up started the moment the Farm finished
    expect(playerTown(s).buildQueue.length).toBe(1);
  });

  it('finishes upgrades during offline catch-up', () => {
    const st = memStorage();
    const s = fresh();
    upgradeBuilding(s, 'player', 'farm', T0);
    saveGame(st, s);
    const loaded = loadGame(st, T0 + 60 * MIN).state;
    expect(playerTown(loaded).buildings.farm).toBe(2);
  });

  it('enforces castle level requirements and resources', () => {
    const s = fresh();
    const p = playerTown(s);
    p.buildings.farm = 2;
    expect(upgradeBuilding(s, 'player', 'farm', T0)).toMatch(/Castle/);
    p.resources = { food: 0, wood: 0, stone: 0, gold: 0 };
    expect(upgradeBuilding(s, 'player', 'quarry', T0)).toMatch(/resources/);
  });

  it('build times grow with level', () => {
    const s = fresh();
    const p = playerTown(s);
    expect(buildingTimeMs(s, p, 'farm', 5)).toBeGreaterThan(buildingTimeMs(s, p, 'farm', 2));
  });

  it('trains troops after a timer and researches at the academy', () => {
    const s = fresh();
    Object.assign(playerTown(s).buildings, { barracks: 1, academy: 1 }); // built after the tutorial start
    expect(trainTroops(s, 'player', 'militia', 10, T0)).toBeNull();
    const tj = playerTown(s).trainQueue[0];
    tick(s, tj.endsAt + 1);
    expect(playerTown(s).troops.militia).toBe(50);
    expect(startResearch(s, 'player', 'farming', T0 + 1)).toBeNull();
    const rj = playerTown(s).researchQueue[0];
    tick(s, rj.endsAt + 1);
    expect(playerTown(s).research.farming).toBe(1);
  });

  it('speedups shorten queues and cannot go negative', () => {
    const s = fresh();
    upgradeBuilding(s, 'player', 'farm', T0);
    const end = playerTown(s).buildQueue[0].endsAt;
    const have = s.speedups;
    expect(useSpeedup(s, 'build', 1, T0)).toBeNull();
    expect(s.speedups).toBe(have - 1);
    if (playerTown(s).buildQueue.length) expect(playerTown(s).buildQueue[0].endsAt).toBe(end - MIN);
    expect(useSpeedup(s, 'build', 100000, T0)).toMatch(/Not enough/);
  });
});

describe('point-to-point marches and gathering', () => {
  it('sends a gather march that travels, gathers, returns and pays out', () => {
    const s = fresh();
    const node = s.nodes.find((n) => n.tier === 1)!;
    const p = playerTown(s);
    const before = { ...p.resources };
    expect(startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: { militia: 20 }, heroId: null }, T0)).toBeNull();
    expect(playerTown(s).troops.militia).toBe(20);
    const m = s.marches.find((m) => m.owner === 'player')!;
    expect(m.phase).toBe('outbound');
    expect(m.arriveAt).toBeGreaterThan(T0);
    // position interpolates halfway along the march path (straight, or bent where the route goes around terrain)
    const mid = marchPosition(m, (m.departAt + m.arriveAt) / 2);
    const path = m.path && m.path.length >= 2 ? m.path : [{ x: m.sx, y: m.sy }, { x: m.tx, y: m.ty }];
    const half = pointAlongPath(path, 0.5);
    expect(mid.x).toBeCloseTo(half.x, 5);
    expect(mid.y).toBeCloseTo(half.y, 5);
    // run until returned
    let t = T0;
    let sawGathering = false;
    for (let i = 0; i < 600 && s.marches.some((x) => x.owner === 'player'); i++) {
      t += 30_000;
      tick(s, t);
      if (s.marches.some((x) => x.owner === 'player' && x.phase === 'gathering')) sawGathering = true;
    }
    expect(sawGathering).toBe(true);
    expect(s.marches.some((x) => x.owner === 'player')).toBe(false);
    expect(playerTown(s).troops.militia).toBe(40);
    const k = node.kind;
    expect(playerTown(s).resources[k]).toBeGreaterThan(before[k]);
    expect(s.reports.some((r) => r.title === 'Gatherers returned')).toBe(true);
  });

  it('respects march slots', () => {
    const s = fresh();
    const nodes = s.nodes.slice(0, 3);
    expect(startMarch(s, 'player', { kind: 'gather', targetId: nodes[0].id, troops: { militia: 5 }, heroId: null }, T0)).toBeNull();
    expect(startMarch(s, 'player', { kind: 'gather', targetId: nodes[1].id, troops: { militia: 5 }, heroId: null }, T0)).toBeNull();
    expect(startMarch(s, 'player', { kind: 'gather', targetId: nodes[2].id, troops: { militia: 5 }, heroId: null }, T0)).toMatch(/slots/);
  });

  it('can recall a march before it arrives', () => {
    const s = fresh();
    const node = s.nodes[0];
    startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: { militia: 10 }, heroId: null }, T0);
    const m = s.marches.find((x) => x.owner === 'player')!;
    tick(s, T0 + 5000);
    expect(recallMarch(s, 'player', m.id, T0 + 5000)).toBeNull();
    expect(m.phase).toBe('returning');
    tick(s, m.arriveAt + 1);
    expect(playerTown(s).troops.militia).toBe(40);
  });

  it('rejects marches with more troops than available', () => {
    const s = fresh();
    expect(startMarch(s, 'player', { kind: 'gather', targetId: s.nodes[0].id, troops: { militia: 999 }, heroId: null }, T0)).toMatch(/Not enough/);
  });
});

describe('monster hunting, heroes, loot and gear', () => {
  function huntOnce(s: GameState, level: number, troops = 40) {
    const mon = s.monsters.find((m) => m.alive && m.level === level && !m.boss) ?? s.monsters.find((m) => m.alive)!;
    const err = startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: troops }, heroId: 'warrior' }, s.lastTick);
    expect(err).toBeNull();
    let t = s.lastTick;
    for (let i = 0; i < 800 && s.marches.some((x) => x.owner === 'player'); i++) { t += 30_000; tick(s, t); }
    return mon;
  }

  it('requires a hero and hero energy to hunt', () => {
    const s = fresh();
    const mon = s.monsters.find((m) => m.alive)!;
    expect(startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 10 }, heroId: null }, T0)).toMatch(/hero/);
    s.energy = 0;
    expect(startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 10 }, heroId: 'warrior' }, T0)).toMatch(/energy/);
  });

  it('regenerates hero energy over time', () => {
    const s = fresh();
    s.energy = 10;
    tick(s, T0 + 30 * MIN);
    expect(s.energy).toBeGreaterThan(10);
  });

  it('wins a low-level hunt, grants XP, materials and a report', () => {
    const s = fresh(3);
    s.bots = []; // keep rival bots from slaying the target or attacking mid-hunt
    let mon = huntOnce(s, 1, 40);
    for (let k = 0; k < 3 && s.stats.hunts === 0; k++) { playerTown(s).troops.militia = 40; mon = huntOnce(s, 1, 40); }
    if (mon.alive) { /* retry with a bigger army on an unlucky roll */ }
    expect(s.stats.hunts).toBeGreaterThanOrEqual(1);
    const hero = s.heroes.find((h) => h.id === 'warrior')!;
    expect(hero.xp + (hero.level - 1) * 1000).toBeGreaterThan(0);
    expect(s.materials).toBeGreaterThan(0);
    expect(s.stats.hunts).toBe(1);
    const rep = s.reports.find((r) => r.kind === 'hunt')!;
    expect(rep.win).toBe(true);
  });

  it('unlocks heroes with medals earned from hunting', () => {
    const s = fresh();
    expect(unlockHero(s, 'ranger')).toMatch(/medals/);
    s.medals = 3;
    expect(unlockHero(s, 'ranger')).toBeNull();
    expect(s.heroes.find((h) => h.id === 'ranger')!.unlocked).toBe(true);
    expect(s.medals).toBe(0);
  });

  it('crafts gear from monster materials', () => {
    const s = fresh();
    expect(craftGear(s, 'warrior', 'weapon')).toMatch(/materials/);
    s.materials = 10;
    playerTown(s).resources.gold = 1000;
    expect(craftGear(s, 'warrior', 'weapon')).toBeNull();
    expect(s.heroes[0].gear.weapon).toBe(1);
    expect(s.materials).toBe(6);
  });
});

describe('hospital wounding', () => {
  it('wounded troops go to the hospital and can be healed', () => {
    const s = fresh(5);
    // fight a strong monster so there are losses
    const mon = s.monsters.find((m) => m.alive && m.level >= 4) ?? s.monsters.find((m) => m.boss)!;
    playerTown(s).troops = { militia: 30 };
    startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 30 }, heroId: 'warrior' }, T0);
    let t = T0;
    for (let i = 0; i < 800 && s.marches.some((x) => x.owner === 'player'); i++) { t += 30_000; tick(s, t); }
    const p = playerTown(s);
    const wounded = Object.values(p.wounded).reduce((a, b) => a + (b ?? 0), 0);
    const home = Object.values(p.troops).reduce((a, b) => a + (b ?? 0), 0);
    expect(home + wounded).toBeLessThanOrEqual(30);
    if (wounded > 0) {
      p.resources = { food: 1e5, wood: 1e5, stone: 1e5, gold: 1e5 };
      expect(healWounded(s, 'player', t)).toBeNull();
      const hj = playerTown(s).healQueue[0];
      tick(s, hj.endsAt + 1);
      const after = Object.values(playerTown(s).troops).reduce((a, b) => a + (b ?? 0), 0);
      expect(after).toBe(home + wounded);
    } else {
      // ensure the wounded mechanic works directly
      p.wounded = { militia: 5 };
      p.buildings.hospital = 1;
      p.resources = { food: 1e5, wood: 1e5, stone: 1e5, gold: 1e5 };
      expect(healWounded(s, 'player', t)).toBeNull();
      tick(s, playerTown(s).healQueue[0].endsAt + 1);
      expect(playerTown(s).troops.militia).toBe(home + 5);
    }
  });
});

describe('sieges', () => {
  function strongArmy(s: GameState) {
    playerTown(s).troops = { militia: 400, spearman: 200, ram: 4, catapult: 3 };
  }

  it('requires siege weight and population', () => {
    const s = fresh();
    const bot = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t))!;
    expect(startMarch(s, 'player', { kind: 'siege', targetId: bot.id, troops: { militia: 20 }, heroId: null }, T0)).toMatch(/siege weight/);
    expect(startMarch(s, 'player', { kind: 'siege', targetId: bot.id, troops: { ram: 0, militia: 5, catapult: 2 }, heroId: null }, T0)).toMatch(/Not enough|population/);
  });

  it('sieges last at least 20 real minutes at Standard speed', () => {
    const s = fresh();
    for (const t of s.towns) {
      expect(siegeDurationMs(s, t)).toBeGreaterThanOrEqual(20 * MIN);
      expect(siegeDurationMs(s, t)).toBeLessThanOrEqual((SIEGE.capGameMinutes / s.speed) * MIN);
    }
    const big = s.towns[1];
    big.buildings.castle = 25; big.buildings.walls = 25;
    expect(siegeDurationMs(s, big)).toBeGreaterThanOrEqual(8 * 60 * MIN);
  });

  it('starts a siege on arrival, and conquers when it completes', () => {
    const s = fresh(11);
    strongArmy(s);
    const bot = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t) && t.buildings.castle <= 2)!;
    bot.troops = { militia: 5 };
    expect(startMarch(s, 'player', { kind: 'siege', targetId: bot.id, troops: { militia: 300, ram: 4 }, heroId: 'warrior' }, T0)).toBeNull();
    let t = T0;
    for (let i = 0; i < 400 && s.sieges.length === 0 && s.marches.some((m) => m.owner === 'player'); i++) { t += 15_000; tick(s, t); }
    expect(s.sieges.length).toBe(1);
    const siege = s.sieges[0];
    expect(siege.endsAt - siege.startedAt).toBeGreaterThanOrEqual(20 * MIN);
    expect(bot.siegeId).toBe(siege.id);
    // not conquered before the end
    tick(s, siege.endsAt - 1000);
    expect(bot.owner).not.toBe('player');
    tick(s, siege.endsAt + 1);
    expect(bot.owner).not.toBe('player');
    expect(bot.vassalOf).toBe(playerTown(s).id);
    expect(s.sieges.length).toBe(0);
  });

  it('defender sally can break a siege', () => {
    const s = fresh(12);
    const p = playerTown(s);
    p.troops = { militia: 200 };
    const bot = s.bots[0];
    const bt = s.towns.find((t) => t.owner === bot.id)!;
    bt.troops = { militia: 300, ram: 6 };
    // bot sieges the player directly via startMarch
    expect(startMarch(s, bot.id, { kind: 'siege', targetId: p.id, troops: { militia: 150, ram: 6 }, heroId: null }, T0)).toBeNull();
    let t = T0;
    for (let i = 0; i < 600 && s.sieges.length === 0; i++) { t += 15_000; tick(s, t); }
    expect(s.sieges.length).toBe(1);
    expect(sally(s, 'player', t)).toBeNull();
    expect(s.sieges.length).toBe(0);
    expect(playerTown(s).siegeId).toBeNull();
  });

  it('calling for aid alerts other bots without revealing anything', () => {
    const s = fresh(13);
    const p = playerTown(s);
    const bot = s.bots[0];
    const bt = s.towns.find((t) => t.owner === bot.id)!;
    bt.troops = { militia: 300, ram: 6 };
    startMarch(s, bot.id, { kind: 'siege', targetId: p.id, troops: { militia: 150, ram: 6 }, heroId: null }, T0);
    let t = T0;
    for (let i = 0; i < 600 && s.sieges.length === 0; i++) { t += 15_000; tick(s, t); }
    expect(callForAid(s, 'player', t)).toBeNull();
    const view = JSON.stringify(publicView(s));
    expect(view).not.toMatch(/personality|sleepStart|wakeOnAlert/);
  });
});

describe('secret human-like bot behavior', () => {
  it('creates 7 bot rivals with the four personalities and hidden habits', () => {
    const s = fresh();
    expect(s.bots.length).toBeGreaterThanOrEqual(120);
    expect(s.bots.length).toBeLessThanOrEqual(160);
    const ps = new Set(s.bots.map((b) => b.personality));
    for (const p of ['steward', 'raider', 'castellan', 'claimant']) expect(ps.has(p as never)).toBe(true);
    for (const b of s.bots) {
      expect(b.wakeOnAlert).toBeGreaterThanOrEqual(0.02);
      expect(b.wakeOnAlert).toBeLessThanOrEqual(0.98);
    }
  });

  it('bots sleep during their real-world night hours', () => {
    const s = fresh();
    const b = s.bots[0];
    // find a time inside the bot's sleep window
    let asleepTime = 0;
    for (let h = 0; h < 24 * 4; h++) {
      const t = new Date(2026, 5, 2, 0, 0).getTime() + h * 15 * MIN;
      if (isSleepHour(b, t)) { asleepTime = t; break; }
    }
    expect(asleepTime).toBeGreaterThan(0);
    b.groggyWakeAt = null;
    expect(botIsAsleep(b, asleepTime)).toBe(true);
    b.groggyWakeAt = asleepTime - 1;
    expect(botIsAsleep(b, asleepTime)).toBe(false);
  });

  it('sleeping bots do not act, awake bots do', () => {
    const s = fresh(21);
    // put every bot to sleep for the whole window by setting sleep window to all day
    for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 23.99; b.groggyWakeAt = null; b.pendingAlerts = []; }
    const snapshot = JSON.stringify(s.towns.filter((t) => t.owner !== 'player').map((t) => [t.buildings, t.trainQueue, t.troops]));
    const marchesBefore = s.marches.filter((m) => m.owner !== 'player').length;
    tick(s, T0 + 3 * 60 * MIN);
    const after = JSON.stringify(s.towns.filter((t) => t.owner !== 'player').map((t) => [t.buildings, t.trainQueue, t.troops]));
    expect(after).toBe(snapshot);
    expect(s.marches.filter((m) => m.owner !== 'player').length).toBe(marchesBefore);

    const s2 = fresh(21);
    for (const b of s2.bots) { b.sleepStart = 5; b.sleepEnd = 5.01; } // never asleep
    tick(s2, T0 + 3 * 60 * MIN);
    const acted = s2.bots.some((b) => b.lastActionAt > T0);
    expect(acted).toBe(true);
  });

  it('some sleeping bots wake groggily for siege alerts, after a delay', () => {
    let woke = 0, slept = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = fresh(seed);
      const bot = s.bots[1];
      const bt = s.towns.find((t) => t.owner === bot.id)!;
      // make the target bot asleep at T0? use night time
      const night = new Date(2026, 5, 2, 3, 0).getTime();
      for (const b of s.bots) { b.sleepStart = 1; b.sleepEnd = 6; b.groggyWakeAt = null; }
      bt.troops = { militia: 2 };
      s.lastTick = night;
      playerTown(s).troops = { militia: 400, ram: 5 };
      tick(s, night);
      startMarch(s, 'player', { kind: 'siege', targetId: bt.id, troops: { militia: 300, ram: 5 }, heroId: 'warrior' }, night);
      let t = night;
      for (let i = 0; i < 600 && s.sieges.length === 0 && s.marches.some((m) => m.owner === 'player'); i++) { t += 15_000; tick(s, t); }
      if (s.sieges.length === 0) continue;
      if (bot.groggyWakeAt !== null) {
        woke++;
        const delay = bot.groggyWakeAt - s.sieges[0].startedAt;
        expect(delay).toBeGreaterThanOrEqual(4 * MIN - 1);
        expect(delay).toBeLessThanOrEqual(22 * MIN + 1);
      } else slept++;
    }
    expect(woke + slept).toBeGreaterThan(0);
    expect(woke).toBeGreaterThan(0);
    expect(slept).toBeGreaterThan(0);
  });

  it('never exposes bot personalities, schedules or alert habits in the public view', () => {
    const s = fresh();
    tick(s, T0 + 60 * MIN);
    const view = JSON.stringify(publicView(s));
    for (const secret of ['personality', 'sleepStart', 'sleepEnd', 'wakeOnAlert', 'nextLoginAt', 'groggyWakeAt', 'steward', 'raider', 'castellan', 'claimant', '"bots"']) {
      expect(view).not.toContain(secret);
    }
    for (const b of s.bots) expect(view).not.toContain(b.id + '"');
  });
});
