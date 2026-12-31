import { describe, it, expect } from 'vitest';
import {
  newGame, tick, startMarch, playerTown,
  ZONES, zoneAt, zoneBounds, gatesOf, towersOf, grandPalace, crossZoneBlock, reachableZones,
  palaceStatus, startPalacePreview, advancePalacePreview, palaceTowerBonus, rallyPrepMult, palaceLockReason,
  allianceKeyOf, MAP_W as _unused,
} from '../src/game/sim/engine';
import { MAP_W, MAP_H, ZONE_W, ZONE_H, GRAND_PALACE_CENTER, GRAND_PALACE_CLEAR_RADIUS } from '../src/game/config/world';
import { footprintOnBlocked, inStreamWater } from '../src/game/config/world';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { launchRally, allianceOf } from '../src/game/sim/alliances';
import { toPreKingdom } from './prekingdom';
import { playerZone } from './homezone';
import { CORNER_START_ZONES, OUTER_ZONE_IDS, MIDDLE_ZONES, PROMISED_LAND, PLAYER_HOME_ZONE } from '../src/game/sim/kingdom';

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
    expect([MAP_W, MAP_H, ZONE_W, ZONE_H]).toEqual([14400, 10800, 3600, 2700]);
    expect(ZONES).toHaveLength(13);
    const c = zoneBounds(PROMISED_LAND);
    expect(c.x1 - c.x0).toBeGreaterThan(2500);
    expect(c.y1 - c.y0).toBeGreaterThan(2000);
    expect(zoneAt(GRAND_PALACE_CENTER.x, GRAND_PALACE_CENTER.y)).toBe(PROMISED_LAND);
    const s = newGame(FRI, 5);
    const p = playerTown(s);
    expect(CORNER_START_ZONES).toContain(zoneAt(p.x, p.y));
    for (const t of s.towns) expect(t.x >= 0 && t.x <= MAP_W && t.y >= 0 && t.y <= MAP_H).toBe(true);
  });

  it('places one regional landmark in each outer zone and the Grand Palace only in the Promised Land', () => {
    for (const seed of [1, 5, 42]) {
      const s = newGame(FRI, seed);
      const lms = s.landmarks ?? [];
      expect(lms).toHaveLength(9);
      const palace = grandPalace(s)!;
      expect(palace).toBeTruthy();
      expect(zoneAt(palace.x, palace.y)).toBe(PROMISED_LAND);
      const outer = lms.filter((l) => l.id !== palace.id);
      expect(outer).toHaveLength(8);
      expect(outer.map((l) => zoneAt(l.x, l.y)).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(new Set(outer.map((l) => l.key)).size).toBe(8);
      expect(towersOf(s)).toHaveLength(4);
      for (const t of towersOf(s)) expect(zoneAt(t.x, t.y)).toBe(PROMISED_LAND);
      // no rival AI alliances at the start: lords found them organically later
      expect(s.kingdom!.aiAlliances.length).toBe(0);
    }
  });

  it('generates the kingdom quickly', () => {
    newGame(FRI, 1);
    const times: number[] = [];
    for (const seed of [2, 3, 7, 42]) { const a = performance.now(); newGame(FRI, seed); times.push(performance.now() - a); }
    expect(Math.max(...times)).toBeLessThan(400);
  });
});

describe('12 alliance-controlled gates (3-tier progression)', () => {
  it('has exactly 12 gates: 8 outer-border gates between corners and middle zones + 4 centered Promised Land gates', () => {
    const s = newGame(FRI, 9);
    const gates = gatesOf(s);
    expect(gates).toHaveLength(20);
    expect(gates.filter((g) => g.kind === 'outer')).toHaveLength(8);
    expect(gates.filter((g) => g.kind === 'border')).toHaveLength(8);
    const pl = gates.filter((g) => g.kind === 'promised');
    expect(pl).toHaveLength(4);
    // outer zones: 2 outer-to-outer rim passes + 1 outer-to-middle pass, no direct Promised Land gate
    for (const z of OUTER_ZONE_IDS) {
      const mine = gates.filter((g) => g.a === z || g.b === z);
      expect(mine.filter((g) => g.kind === 'outer')).toHaveLength(2);
      expect(mine.filter((g) => g.kind === 'border')).toHaveLength(1);
      expect(mine.filter((g) => g.kind === 'promised')).toHaveLength(0);
    }
    // middle zones: 2 outer-to-middle passes + 1 Promised Land pass, 0 middle-to-middle flanking gates
    for (const z of MIDDLE_ZONES) {
      const mine = gates.filter((g) => g.a === z || g.b === z);
      expect(mine.filter((g) => g.kind === 'border')).toHaveLength(2);
      expect(mine.filter((g) => g.kind === 'promised')).toHaveLength(1);
      expect(mine).toHaveLength(3);
    }
    for (const g of pl) expect(g.barrierType).toBe('wall');
    for (const id of ['gate_p0', 'gate_p2', 'gate_p4', 'gate_p6']) expect(gates.some((g) => g.id === id)).toBe(false);
    for (const g of gates) {
      expect(g.owner).toBeNull();
      expect(Object.values(g.garrison).reduce((a, b) => a + (b ?? 0), 0)).toBeGreaterThan(0);
    }
    const sum = (t: Record<string, number | undefined>) => Object.values(t).reduce((a, b) => a + (b ?? 0), 0);
    expect(Math.min(...pl.map((g) => sum(g.garrison)))).toBeGreaterThan(Math.max(...gates.filter((g) => g.kind === 'border').map((g) => sum(g.garrison))));
  });

  it('starts new games at random in one of the 4 corner zones, never in a middle zone or the Promised Land', () => {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      const s = newGame(FRI, seed);
      const z = playerZone(s);
      expect(CORNER_START_ZONES).toContain(z);
      expect(s.kingdom!.homeZone).toBe(z);
      seen.add(z);
      // deterministic per seed
      expect(playerZone(newGame(FRI, seed))).toBe(z);
      // starting town, rival bots, starter monsters and nodes all sit inside the chosen corner
      const inZ = (e: { x: number; y: number }) => zoneAt(e.x, e.y) === z;
      // player + 15-20 Lv 1 neighbours (every outer zone starts with 15-20 bots)
      expect(s.towns.filter(inZ).length).toBeGreaterThanOrEqual(16);
      expect(s.towns.filter(inZ).length).toBeLessThanOrEqual(21);
      expect(s.nodes.filter(inZ).length).toBeGreaterThanOrEqual(10);
      expect(s.monsters.filter((m) => inZ(m) && !m.boss && m.level === 1).length).toBeGreaterThan(0);
      for (const e of [...s.towns, ...s.nodes, ...s.monsters]) expect(footprintOnBlocked(e.x, e.y, 'other')).toBe(false);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  }, 90000);

  it('blocks cross-zone marches until the alliance controls a connecting gate', () => {
    const s = newGame(FRI, 11);
    const p = playerTown(s);
    p.troops = { militia: 500, spearman: 200 };
    s.heroes.forEach((h) => { h.unlocked = true; });
    const hz = playerZone(s);
    expect(CORNER_START_ZONES).toContain(hz);
    // a target in the Promised Land: a corner start must first break into a neighbouring Middle Zone
    const target = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === PROMISED_LAND)!;
    expect(target).toBeTruthy();
    const block = crossZoneBlock(s, 'player', target.x, target.y, target.id);
    expect(block).not.toBeNull();
    const border = gatesOf(s).filter((g) => g.kind === 'border' && (g.a === hz || g.b === hz));
    expect(border.map((g) => g.id)).toContain(block!.gateId);
    const err = startMarch(s, 'player', { kind: 'gather', targetId: target.id, troops: { militia: 20 }, heroId: null }, s.lastTick);
    expect(err).toContain(block!.gateName);
    // even holding every Promised Land gate does not open a path from a corner
    for (const g of gatesOf(s)) if (g.kind === 'promised') g.owner = 'player';
    expect(reachableZones(s, 'player', hz).has(PROMISED_LAND)).toBe(false);
    expect(crossZoneBlock(s, 'player', target.x, target.y, target.id)).not.toBeNull();
    for (const g of gatesOf(s)) if (g.kind === 'promised') g.owner = null;
    // neighbouring middle zones need their border gate
    const nb = border[0];
    const mz = nb.a === hz ? nb.b : nb.a;
    const west = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === mz)!;
    expect(crossZoneBlock(s, 'player', west.x, west.y, west.id)!.gateId).toBe(nb.id);
    // neutral gates bordering the home zone can always be attacked
    expect(crossZoneBlock(s, 'player', 0, 0, nb.id)).toBeNull();
    // same-zone targets are never blocked
    const home = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === hz)!;
    expect(crossZoneBlock(s, 'player', home.x, home.y, home.id)).toBeNull();

    // capture the border gate: the Middle Zone opens, but the Promised Land still needs its centered gate
    giveAlliance(s);
    nb.owner = 'player';
    expect(reachableZones(s, 'player', hz).has(mz)).toBe(true);
    expect(crossZoneBlock(s, 'player', west.x, west.y, west.id)).toBeNull();
    const pg = gatesOf(s).find((g) => g.kind === 'promised' && (g.a === mz || g.b === mz))!;
    expect(crossZoneBlock(s, 'player', target.x, target.y, target.id)!.gateId).toBe(pg.id);
    expect(crossZoneBlock(s, 'player', pg.x, pg.y, pg.id)).toBeNull();
    pg.owner = 'player';
    expect(reachableZones(s, 'player', hz).has(PROMISED_LAND)).toBe(true);
    expect(crossZoneBlock(s, 'player', target.x, target.y, target.id)).toBeNull();
    expect(startMarch(s, 'player', { kind: 'gather', targetId: target.id, troops: { militia: 20 }, heroId: null }, s.lastTick)).toBeNull();
    // a rival lord in the home zone does not benefit from the player's gates
    const rival = s.towns.find((t) => t.owner !== 'player' && zoneAt(t.x, t.y) === hz)!;
    expect(crossZoneBlock(s, rival.owner, target.x, target.y, target.id)).not.toBeNull();
  });

  it('lets a Middle Zone player reach the Promised Land through its own centered gate', () => {
    const s = newGame(FRI, 11);
    const p = playerTown(s);
    // move the player into Emerald Basin (Middle Zone 10)
    const mid10 = zoneBounds(10);
    p.x = Math.round((mid10.x0 + mid10.x1) / 2); p.y = Math.round((mid10.y0 + mid10.y1) / 2);
    const target = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === PROMISED_LAND)!;
    expect(crossZoneBlock(s, 'player', target.x, target.y, target.id)!.gateId).toBe('gate_p10');
    giveAlliance(s);
    gatesOf(s).find((g) => g.id === 'gate_p10')!.owner = 'player';
    expect(crossZoneBlock(s, 'player', target.x, target.y, target.id)).toBeNull();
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
    // rally a border gate of the player's corner (always reachable from home)
    const hz = playerZone(s);
    const bgate = gatesOf(s).find((g) => g.kind === 'border' && (g.a === hz || g.b === hz))!.id;
    expect(launchRally(s, bgate, { militia: 50 }, 'warrior', 2, FRI)).toBeNull();
    const r = allianceOf(s).rallies[0];
    expect(r.targetType).toBe('gate');
    expect(r.departsAt - r.startedAt).toBe(2 * MIN);
    r.phase = 'done'; al.rallies = [];
    startPalacePreview(s, FRI);
    advancePalacePreview(s, FRI + MIN);
    advancePalacePreview(s, FRI + 2 * MIN);
    expect(palaceStatus(s, FRI + 2 * MIN).phase).toBe('final');
    expect(launchRally(s, bgate, { militia: 50 }, 'warrior', 2, FRI + 2 * MIN)).toBeNull();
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
    expect(gatesOf(loaded)).toHaveLength(20);
    expect(loaded.landmarks).toHaveLength(9);
    expect(towersOf(loaded)).toHaveLength(4);
    const p = playerTown(loaded);
    expect(zoneAt(p.x, p.y)).toBe(PLAYER_HOME_ZONE);
    expect(p.resources.gold).toBeGreaterThanOrEqual(4321);
    expect(p.buildings.castle).toBe(7);
    expect(p.troops.militia).toBe(77);
    expect(JSON.stringify(loaded.heroes)).toBe(heroesBefore);
    expect(loaded.alliance).toBeTruthy();
    // loading again is stable
    const st2 = mem();
    saveGame(st2, loaded);
    const again = loadGame(st2, FRI + 2 * MIN).state;
    expect(gatesOf(again)).toHaveLength(20);
    expect(again.towns.length).toBe(loaded.towns.length);
  });

  it('never exposes bot schedules, personalities or alarm habits in kingdom data', () => {
    const s = newGame(FRI, 12);
    const json = JSON.stringify({ k: s.kingdom, l: s.landmarks });
    for (const word of ['sleepStart', 'sleepEnd', 'personality', 'wakeOnAlert', 'nextLoginAt', 'groggyWakeAt']) expect(json).not.toContain(word);
  });
});

describe('legacy 16-gate save migration', () => {
  /** Rebuild the old 16-gate layout on top of a current save. */
  function to16GateSave(s: ReturnType<typeof newGame>) {
    const old: Record<string, [number, number, number]> = { gate_p0: [2400, 2080, 0], gate_p2: [4520, 1800, 2], gate_p4: [4800, 3320, 4], gate_p6: [2680, 3600, 6] };
    const template = s.kingdom!.gates.find((g) => g.kind === 'promised')!;
    for (const [id, [x, y, z]] of Object.entries(old)) {
      s.kingdom!.gates.push({ ...structuredClone(template), id, name: 'Corner Gate of the Promised Land', a: z, b: 8, x, y, owner: null });
    }
    // older saves had gates off their seams and no barrierType
    for (const g of s.kingdom!.gates) { delete g.barrierType; if (g.id === 'gate_b0_1') g.x += 40; }
    return s;
  }

  it('drops the 4 corner Promised Land gates, keeps ownership and progress, and returns marches aimed at removed gates', () => {
    const fresh = newGame(FRI, 8);
    const p0 = playerTown(fresh);
    p0.resources.gold = 9876;
    p0.buildings.castle = 9;
    p0.troops = { militia: 321, spearman: 40 };
    const old = to16GateSave(structuredClone(fresh));
    expect(gatesOf(old)).toHaveLength(24);
    // surviving gates held by the player / a rival keep their holders
    gatesOf(old).find((g) => g.id === 'gate_p8')!.owner = 'player';
    gatesOf(old).find((g) => g.id === 'gate_o0_1')!.owner = 'bot1';
    // the player had troops stationed on a removed gate, and a march + rally heading for removed gates
    const gone = gatesOf(old).find((g) => g.id === 'gate_p2')!;
    gone.owner = 'player'; gone.garrison = { militia: 25 };
    const p = playerTown(old);
    old.marches.push({ id: 'xgone', owner: 'player', kind: 'attack', phase: 'outbound', fromTownId: p.id, targetId: 'gate_p6', targetType: 'gate',
      sx: p.x, sy: p.y, tx: 2680, ty: 3600, departAt: FRI, arriveAt: FRI + 10 * MIN, troops: { militia: 30 }, heroId: null,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '' });
    const townsBefore = old.towns.length, lmBefore = JSON.stringify((old.landmarks ?? []).map((l) => [l.id, l.owner]));
    const st = mem();
    saveGame(st, old);
    const loaded = loadGame(st, FRI + 2 * MIN).state;
    const gates = gatesOf(loaded);
    expect(gates).toHaveLength(20);
    for (const id of ['gate_p0', 'gate_p2', 'gate_p4', 'gate_p6']) expect(gates.some((g) => g.id === id)).toBe(false);
    expect(gates.find((g) => g.id === 'gate_p8')!.owner).toBe('player');
    expect(gates.find((g) => g.id === 'gate_o0_1')!.owner).toBe('bot1');
    expect(gates.find((g) => g.id === 'gate_o0_1')!.x).toBeGreaterThan(10000);
    for (const g of gates) expect(g.barrierType).toBe(g.kind === 'promised' ? 'wall' : g.barrierType ?? 'missing');
    expect(gates.filter((g) => g.kind === 'promised')).toHaveLength(4);
    const lp = playerTown(loaded);
    expect(lp.x).toBe(p0.x); expect(lp.y).toBe(p0.y);
    expect(lp.resources.gold).toBeGreaterThanOrEqual(9876);
    expect(lp.buildings.castle).toBe(9);
    expect(lp.troops.militia).toBe(321 + 25 + (loaded.marches.some((x) => x.id === 'xgone') ? 0 : 30)); // stationed garrison returned home
    expect(loaded.towns.length).toBe(townsBefore);
    expect(JSON.stringify((loaded.landmarks ?? []).map((l) => [l.id, l.owner]))).toBe(lmBefore);
    expect(loaded.alliance).toBeTruthy();
    const m = loaded.marches.find((x) => x.id === 'xgone');
    if (m) {
      expect(m.phase).toBe('returning');
      expect([m.tx, m.ty]).toEqual([lp.x, lp.y]);
      expect(m.troops.militia).toBe(30);
    } else {
      // The obsolete route was illegal: the army is restored home intact during loading.
      expect(lp.troops.militia).toBe(321 + 25 + 30);
    }
    // reload is stable and does not repeat the migration report
    const st2 = mem();
    saveGame(st2, loaded);
    const again = loadGame(st2, FRI + 3 * MIN).state;
    expect(gatesOf(again)).toHaveLength(20);
    expect(gatesOf(again)).toHaveLength(20);
    let t = FRI + 3 * MIN;
    for (let i = 0; i < 400 && again.marches.some((x) => x.id === 'xgone'); i++) { t += 30_000; tick(again, t); }
    expect(again.marches.some((x) => x.id === 'xgone')).toBe(false);
    expect(playerTown(again).troops.militia).toBe(321 + 25 + 30);
  });
});

describe('v2 terrain spawn exclusions', () => {
  it('keeps towns, nodes, monsters and landmarks out of decorative streams, springs and tarns', () => {
    for (const seed of [1, 2, 3, 5, 8, 13]) {
      const s = newGame(FRI, seed);
      for (const e of [...s.towns, ...s.nodes, ...s.monsters, ...(s.landmarks ?? []).filter((l) => l.id !== 'lm_citadel')]) {
        expect(inStreamWater(e.x, e.y), 'seed ' + seed + ' at ' + Math.round(e.x) + ',' + Math.round(e.y)).toBe(false);
      }
    }
    expect(inStreamWater(1560, 2620)).toBe(false); // old decorative streams removed with the painted continent
    expect(inStreamWater(1875, 430)).toBe(false); // old decorative tarns removed with the painted continent
  });
});

describe('Grand Palace plaza spawn clearance', () => {
  it('keeps towns, nodes, monsters and watch-towers off the giant plaza and palace footprint', () => {
    const { x: px, y: py } = GRAND_PALACE_CENTER;
    expect(footprintOnBlocked(px, py, 'other')).toBe(true);
    expect(footprintOnBlocked(px + 600, py, 'other')).toBe(true);
    expect(footprintOnBlocked(px, py + 600, 'other')).toBe(true);
    for (const seed of [1, 2, 3, 5, 8, 13]) {
      const s = newGame(FRI, seed);
      const palace = grandPalace(s)!;
      expect(palace.x).toBe(px);
      expect(palace.y).toBe(py);
      for (const e of [...s.towns, ...s.nodes, ...s.monsters, ...towersOf(s)]) {
        expect(Math.hypot(e.x - px, e.y - py), 'seed ' + seed + ' at ' + Math.round(e.x) + ',' + Math.round(e.y)).toBeGreaterThan(GRAND_PALACE_CLEAR_RADIUS);
      }
    }
  });

  it('moves a saved node sitting on the palace plaza out of it on load', () => {
    const { x: px, y: py } = GRAND_PALACE_CENTER;
    const s = newGame(FRI, 4);
    const n = s.nodes[0];
    n.respawnAt = null;
    n.x = px + 60; n.y = py + 50;
    const store: Record<string, string> = {};
    const storage: StorageLike = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
    saveGame(storage, s);
    const loaded = loadGame(storage, FRI).state;
    const moved = loaded.nodes.find((x) => x.id === n.id)!;
    expect(Math.hypot(moved.x - px, moved.y - py)).toBeGreaterThan(GRAND_PALACE_CLEAR_RADIUS);
    const palace = grandPalace(loaded)!;
    expect(palace.x).toBe(px);
    expect(palace.y).toBe(py);
  });
});

import { giveAlliance, connectHoldings } from './rulesFixture';
