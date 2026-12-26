import { describe, it, expect } from 'vitest';
import {
  newGame, tick, startMarch, playerTown,
  ZONES, zoneAt, zoneBounds, gatesOf, towersOf, grandPalace, crossZoneBlock, reachableZones,
  palaceStatus, startPalacePreview, advancePalacePreview, palaceTowerBonus, rallyPrepMult, palaceLockReason,
  allianceKeyOf, MAP_W as _unused,
} from '../src/game/sim/engine';
import { MAP_W, MAP_H, ZONE_W, ZONE_H } from '../src/game/config/world';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { launchRally, allianceOf } from '../src/game/sim/alliances';
import { toPreKingdom } from './prekingdom';

const MIN = 60_000, HOUR = 60 * MIN;
// Friday Dec 25, 2026 12:00 local
const FRI = new Date(2026, 11, 25, 12, 0, 0).getTime();
const SUN = new Date(2026, 11, 27, 0, 0, 0).getTime();

function mem(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

describe('9-zone kingdom grid', () => {
  it('is a 7200x5400 kingdom of nine 2400x1800 zones with the Promised Land in the center', () => {
    expect([MAP_W, MAP_H, ZONE_W, ZONE_H]).toEqual([7200, 5400, 2400, 1800]);
    expect(ZONES).toHaveLength(9);
    expect(ZONES.map((z) => z.name)).toEqual(['Frostmarch', 'Northvale', 'Suncrest', 'Eastwatch', 'Emberfall', 'Southreach', 'Dawnwood', 'Westmere', 'The Promised Land']);
    const c = zoneBounds(8);
    expect([c.x0, c.y0, c.x1, c.y1]).toEqual([2400, 1800, 4800, 3600]);
    expect(zoneAt(3600, 2700)).toBe(8);
    const s = newGame(FRI, 5);
    const p = playerTown(s);
    expect(zoneAt(p.x, p.y)).toBe(5);
    for (const t of s.towns) expect(t.x >= 0 && t.x <= MAP_W && t.y >= 0 && t.y <= MAP_H).toBe(true);
  });

  it('places one regional landmark in each outer zone and the Grand Palace only in the Promised Land', () => {
    for (const seed of [1, 5, 42]) {
      const s = newGame(FRI, seed);
      const lms = s.landmarks ?? [];
      expect(lms).toHaveLength(9);
      const palace = grandPalace(s)!;
      expect(palace).toBeTruthy();
      expect(zoneAt(palace.x, palace.y)).toBe(8);
      const outer = lms.filter((l) => l.id !== palace.id);
      expect(outer).toHaveLength(8);
      expect(outer.map((l) => zoneAt(l.x, l.y)).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(new Set(outer.map((l) => l.key)).size).toBe(8);
      expect(towersOf(s)).toHaveLength(4);
      for (const t of towersOf(s)) expect(zoneAt(t.x, t.y)).toBe(8);
      // rival AI alliances compete across the outer zones
      expect(s.kingdom!.aiAlliances.length).toBeGreaterThanOrEqual(2);
      expect(s.kingdom!.aiAlliances.length).toBeLessThanOrEqual(3);
    }
  });

  it('generates the kingdom quickly', () => {
    newGame(FRI, 1);
    const times: number[] = [];
    for (const seed of [2, 3, 7, 42]) { const a = performance.now(); newGame(FRI, seed); times.push(performance.now() - a); }
    expect(Math.max(...times)).toBeLessThan(50);
  });
});

describe('16 alliance-controlled gates', () => {
  it('has exactly 16 gates, 3 per outer zone (2 outer-border + 1 Promised Land)', () => {
    const s = newGame(FRI, 9);
    const gates = gatesOf(s);
    expect(gates).toHaveLength(16);
    expect(gates.filter((g) => g.kind === 'border')).toHaveLength(8);
    expect(gates.filter((g) => g.kind === 'promised')).toHaveLength(8);
    for (let z = 0; z < 8; z++) {
      const mine = gates.filter((g) => g.a === z || g.b === z);
      expect(mine).toHaveLength(3);
      expect(mine.filter((g) => g.kind === 'border')).toHaveLength(2);
      expect(mine.filter((g) => g.kind === 'promised' && (g.a === 8 || g.b === 8))).toHaveLength(1);
    }
    for (const g of gates) {
      expect(g.owner).toBeNull();
      expect(Object.values(g.garrison).reduce((a, b) => a + (b ?? 0), 0)).toBeGreaterThan(0);
    }
    const sum = (t: Record<string, number | undefined>) => Object.values(t).reduce((a, b) => a + (b ?? 0), 0);
    expect(Math.min(...gates.filter((g) => g.kind === 'promised').map((g) => sum(g.garrison)))).toBeGreaterThan(Math.max(...gates.filter((g) => g.kind === 'border').map((g) => sum(g.garrison))));
  });

  it('blocks cross-zone marches until the alliance controls a connecting gate', () => {
    const s = newGame(FRI, 11);
    const p = playerTown(s);
    p.troops = { militia: 500, spearman: 200 };
    s.heroes.forEach((h) => { h.unlocked = true; });
    // a target in the Promised Land
    const target = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === 8)!;
    expect(target).toBeTruthy();
    const block = crossZoneBlock(s, 'player', target.x, target.y, target.id);
    expect(block).not.toBeNull();
    expect(block!.gateId).toBe('gate_p5');
    const err = startMarch(s, 'player', { kind: 'gather', targetId: target.id, troops: { militia: 20 }, heroId: null }, s.lastTick);
    expect(err).toContain('Southreach Gate of the Promised Land');
    // a neighbouring outer zone needs its border gate
    const west = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === 6)!;
    expect(crossZoneBlock(s, 'player', west.x, west.y, west.id)!.gateId).toBe('gate_b5_6');
    // neutral gates bordering the home zone can always be attacked
    expect(crossZoneBlock(s, 'player', 0, 0, 'gate_p5')).toBeNull();
    expect(crossZoneBlock(s, 'player', 0, 0, 'gate_b5_6')).toBeNull();
    // same-zone targets are never blocked
    const home = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === 5)!;
    expect(crossZoneBlock(s, 'player', home.x, home.y, home.id)).toBeNull();

    // capture the Promised Land gate for the player's alliance
    const pg = gatesOf(s).find((g) => g.id === 'gate_p5')!;
    pg.owner = 'player';
    expect(reachableZones(s, 'player', 5).has(8)).toBe(true);
    expect(crossZoneBlock(s, 'player', target.x, target.y, target.id)).toBeNull();
    expect(startMarch(s, 'player', { kind: 'gather', targetId: target.id, troops: { militia: 20 }, heroId: null }, s.lastTick)).toBeNull();
    // a rival lord does not benefit from the player's gate
    const rival = s.towns.find((t) => t.owner !== 'player' && zoneAt(t.x, t.y) === 5)!;
    expect(crossZoneBlock(s, rival.owner, target.x, target.y, target.id)).not.toBeNull();
    // chain: Dawnwood -> Southreach (border) -> Promised Land
    const bg = gatesOf(s).find((g) => g.id === 'gate_b5_6')!;
    bg.owner = 'player';
    const dw = s.towns.find((t) => zoneAt(t.x, t.y) === 6)!;
    expect(crossZoneBlock(s, dw.owner, target.x, target.y, target.id)).not.toBeNull(); // dw is a rival
  });
});

describe('Sunday 3-phase Grand Palace Siege Day', () => {
  it('is locked Monday through Saturday and runs the three phases on Sunday', () => {
    const s = newGame(FRI, 3);
    expect(palaceStatus(s, FRI).phase).toBe('locked');
    expect(palaceStatus(s, new Date(2026, 11, 26, 23, 59).getTime()).phase).toBe('locked');
    expect(palaceStatus(s, SUN + 1 * HOUR).phase).toBe('vanguard');
    expect(palaceStatus(s, SUN + 7 * HOUR).phase).toBe('siege');
    expect(palaceStatus(s, SUN + 21 * HOUR).phase).toBe('final');
    expect(palaceStatus(s, SUN + 24 * HOUR + MIN).phase).toBe('locked');
    expect(palaceLockReason(s, 'lm_citadel', FRI)).toBeTruthy();
    expect(palaceLockReason(s, 'lm_citadel', SUN + 2 * HOUR)).toBeTruthy(); // shielded during Vanguard
    expect(palaceLockReason(s, 'lm_citadel', SUN + 8 * HOUR)).toBeNull();
    expect(palaceLockReason(s, 'tower_1', SUN + 2 * HOUR)).toBeNull();
    expect(palaceLockReason(s, 'tower_1', FRI)).toBeTruthy();
  });

  it('scores Crown Points, doubles them in the Final Stand, speeds rallies, and awards the Palace with a chest and 6-day lock', () => {
    const s = newGame(FRI, 3);
    const palace = grandPalace(s)!;
    // solo preview drives the same state machine
    expect(startPalacePreview(s, FRI)).toBeNull();
    expect(palaceStatus(s, FRI).phase).toBe('vanguard');
    const tw = towersOf(s);
    tw[0].owner = 'player'; tw[1].owner = 'player';
    expect(palaceTowerBonus(s, 'player', FRI)).toBeCloseTo(0.12, 6);
    expect(advancePalacePreview(s, FRI + MIN)).toBeNull();
    expect(palaceStatus(s, FRI + MIN).phase).toBe('siege');
    palace.owner = 'player'; palace.garrison = { militia: 50 };
    tick(s, FRI + MIN + 10 * MIN);
    const pts1 = s.kingdom!.event.points.player ?? 0;
    expect(pts1).toBeGreaterThan(90);
    expect(pts1).toBeLessThan(110);
    expect(advancePalacePreview(s, FRI + 12 * MIN)).toBeNull();
    const t2 = FRI + 12 * MIN;
    expect(palaceStatus(s, t2).phase).toBe('final');
    expect(rallyPrepMult(s, t2)).toBe(0.5);
    tick(s, t2 + 10 * MIN);
    const pts2 = (s.kingdom!.event.points.player ?? 0) - pts1;
    expect(pts2).toBeGreaterThan(185);
    expect(pts2).toBeLessThan(215);
    const end = t2 + 11 * MIN;
    expect(advancePalacePreview(s, end)).toBeNull();
    const ev = s.kingdom!.event;
    expect(palaceStatus(s, end).phase).toBe('locked');
    expect(ev.winner).toBe('player');
    expect(grandPalace(s)!.owner).toBe('player');
    expect(ev.chest).not.toBeNull();
    expect(ev.chest!.medals).toBeGreaterThan(0);
    expect(palaceLockReason(s, 'lm_citadel', end + HOUR)).toBeTruthy();
    expect(towersOf(s).every((t) => t.owner === null)).toBe(true);
    expect(allianceKeyOf(s, 'player')).toBe('player');
  });

  it('runs the real Sunday schedule and resolves at midnight into Monday', () => {
    const s = newGame(SUN - 2 * HOUR, 4);
    for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 24; }
    tick(s, SUN + 30 * MIN);
    expect(palaceStatus(s, s.lastTick).phase).toBe('vanguard');
    tick(s, SUN + 8 * HOUR);
    const palace = grandPalace(s)!;
    palace.owner = 'player';
    tick(s, SUN + 9 * HOUR);
    expect(s.kingdom!.event.points.player ?? 0).toBeGreaterThan(500);
    tick(s, SUN + 24 * HOUR + 5 * MIN);
    expect(palaceStatus(s, s.lastTick).phase).toBe('locked');
    expect(s.kingdom!.event.winner).toBe('player');
    expect(s.kingdom!.event.chest).not.toBeNull();
  });

  it('lets rallies target gates and applies 50% faster prep in the Final Stand', () => {
    const s = newGame(FRI, 6);
    const p = playerTown(s);
    p.troops = { militia: 300 };
    s.heroes.forEach((h) => { h.unlocked = true; });
    const al = allianceOf(s);
    al.founded = true;
    if (!al.members.length) al.members.push(s.bots[0].id);
    expect(launchRally(s, 'gate_p5', { militia: 50 }, 'warrior', 2, FRI)).toBeNull();
    const r = allianceOf(s).rallies[0];
    expect(r.targetType).toBe('gate');
    expect(r.departsAt - r.startedAt).toBe(2 * MIN);
    r.phase = 'done'; al.rallies = [];
    startPalacePreview(s, FRI);
    advancePalacePreview(s, FRI + MIN);
    advancePalacePreview(s, FRI + 2 * MIN);
    expect(palaceStatus(s, FRI + 2 * MIN).phase).toBe('final');
    expect(launchRally(s, 'gate_p5', { militia: 50 }, 'warrior', 2, FRI + 2 * MIN)).toBeNull();
    const r2 = allianceOf(s).rallies[0];
    expect(r2.departsAt - r2.startedAt).toBe(MIN);
  });
});

describe('save migration and secrecy', () => {
  it('migrates a pre-9-zone save without losing progress', () => {
    const fresh = newGame(FRI, 8);
    const old = toPreKingdom(structuredClone(fresh));
    const p0 = playerTown(old);
    p0.resources.gold = 4321;
    p0.buildings.castle = 7;
    p0.troops = { militia: 77 };
    const heroesBefore = JSON.stringify(old.heroes);
    const st = mem();
    saveGame(st, old);
    const loaded = loadGame(st, FRI + MIN).state;
    expect(loaded.kingdom?.version).toBe(1);
    expect(gatesOf(loaded)).toHaveLength(16);
    expect(loaded.landmarks).toHaveLength(9);
    expect(towersOf(loaded)).toHaveLength(4);
    const p = playerTown(loaded);
    expect(zoneAt(p.x, p.y)).toBe(5);
    expect(p.resources.gold).toBeGreaterThanOrEqual(4321);
    expect(p.buildings.castle).toBe(7);
    expect(p.troops.militia).toBe(77);
    expect(JSON.stringify(loaded.heroes)).toBe(heroesBefore);
    expect(loaded.alliance).toBeTruthy();
    // loading again is stable
    const st2 = mem();
    saveGame(st2, loaded);
    const again = loadGame(st2, FRI + 2 * MIN).state;
    expect(gatesOf(again)).toHaveLength(16);
    expect(again.towns.length).toBe(loaded.towns.length);
  });

  it('never exposes bot schedules, personalities or alarm habits in kingdom data', () => {
    const s = newGame(FRI, 12);
    const json = JSON.stringify({ k: s.kingdom, l: s.landmarks });
    for (const word of ['sleepStart', 'sleepEnd', 'personality', 'wakeOnAlert', 'nextLoginAt', 'groggyWakeAt']) expect(json).not.toContain(word);
  });
});
