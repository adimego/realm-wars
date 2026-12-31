import { describe, it, expect } from 'vitest';
import { inPlayerZone } from './homezone';
import { newGame, tick, sanitizeMapPlacement, MIN } from '../src/game/sim/engine';
import { loadGame, saveGame, serialize, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import { isWaterAt, footprintInWater, castleSpritesOverlap, footprintOnBlocked, terrainAt, TERRAIN_ROCK, TERRAIN_TREE, minSpacing, spacingBetween, MAP_SPACING, type MapPlaceKind } from '../src/game/config/world';
import type { GameState } from '../src/game/sim/types';
import { relocationCastleBounds, relocationNodeBounds, relocationMonsterBounds, relocationBoundsBlock } from '../src/game/sim/relocationClearance';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const SEEDS = [1, 2, 3, 7, 42, 99, 123, 777, 2026, 31337, 55555, 987654];

interface Ent { id: string; x: number; y: number; kind: MapPlaceKind; res?: boolean; label: string }
function entities(s: GameState): Ent[] {
  return [
    ...s.towns.map((t) => ({ id: t.id, x: t.x, y: t.y, kind: 'castle' as const, label: 'castle ' + t.name })),
    ...s.nodes.filter((n) => n.respawnAt === null).map((n) => ({ id: n.id, x: n.x, y: n.y, kind: 'other' as const, res: true, label: 'node ' + n.id })),
    ...s.monsters.filter((m) => m.alive).map((m) => ({ id: m.id, x: m.x, y: m.y, kind: 'other' as const, res: true, label: 'monster ' + m.id })),
  ];
}

function problems(s: GameState, saved = false): string[] {
  const out: string[] = [];
  const es = entities(s);
  for (const e of es) {
    if (isWaterAt(e.x, e.y)) out.push(e.label + ' anchor in river');
    if (footprintInWater(e.x, e.y, e.kind)) out.push(e.label + ' sprite overlaps river');
    if (footprintOnBlocked(e.x, e.y, e.kind)) out.push(e.label + ' overlaps water, a boulder or trees');
  }
  for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) {
    const d = Math.hypot(es[i].x - es[j].x, es[i].y - es[j].y);
    // Relocation lets castles stand closer than their initial spacing, as long as the sprites do not overlap.
    if (es[i].kind === 'castle' && es[j].kind === 'castle') {
      if (castleSpritesOverlap(es[i].x, es[i].y, es[j].x, es[j].y)) out.push(`${es[i].label} <-> ${es[j].label} sprites overlap (dist ${d.toFixed(1)})`);
      continue;
    }
    // A saved castle may have relocated beside a node or monster without overlapping its sprite or click target.
    if (saved && ((es[i].kind === 'castle' && es[j].res) || (es[j].kind === 'castle' && es[i].res))) {
      const c = es[i].kind === 'castle' ? es[i] : es[j];
      const o = es[i].kind === 'castle' ? es[j] : es[i];
      const t = s.towns.find((x) => x.id === c.id)!;
      const n = o.label.startsWith('node ') ? s.nodes.find((x) => x.id === o.id) : undefined;
      const rb = n ? relocationNodeBounds(n) : relocationMonsterBounds(s.monsters.find((x) => x.id === o.id)!);
      if (relocationBoundsBlock(relocationCastleBounds(s, t), t.x, t.y, rb, o.x, o.y)) out.push(es[i].label + ' <-> ' + es[j].label + ' sprites overlap (dist ' + d.toFixed(1) + ')');
      continue;
    }
    const need = spacingBetween(es[i].kind, es[j].kind, !!es[i].res, !!es[j].res);
    if (d < need - 1e-6) out.push(`${es[i].label} <-> ${es[j].label} dist ${d.toFixed(1)} < ${need}`);
  }
  return out;
}

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

describe('world map placement', () => {
  it('river barriers lie on their seams and open meadow is dry', () => {
    // Painted ocean at the map corner, and open meadow inland.
    expect(isWaterAt(20, 20)).toBe(true);
    expect(isWaterAt(7259, 5448)).toBe(false);
    expect(isWaterAt(9000, 3600)).toBe(false);
  });

  it('keeps every castle, node and monster off the river, boulders and trees, and well spaced across seeds', () => {
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      expect(s.towns.length).toBeGreaterThanOrEqual(121);
      expect(s.towns.length).toBeLessThanOrEqual(161);
      // +50% density: was >= 110 nodes / >= 55 monsters.
      expect(s.nodes.length).toBeGreaterThanOrEqual(165);
      expect(s.monsters.length).toBeGreaterThanOrEqual(82);
      expect(new Set(s.nodes.map((n) => n.kind)).size).toBe(4);
      expect(new Set(s.nodes.map((n) => n.tier)).size).toBe(5);
      expect(new Set(s.monsters.filter((m) => inPlayerZone(s)(m)).map((m) => m.tier)).size).toBe(1);
      expect(s.monsters.some((m) => m.boss)).toBe(true);
      expect(s.towns.length).toBeGreaterThanOrEqual(121);
      expect(s.towns.length).toBeLessThanOrEqual(161);
      expect(problems(s), 'seed ' + seed).toEqual([]);
    }
  });

  it('respawned nodes and monsters stay off the river, boulders and trees and respect spacing', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const s = newGame(T0, seed);
      // deplete / slay everything so it all respawns elsewhere
      for (const n of s.nodes) { n.amount = 0; n.respawnAt = T0 + MIN; }
      for (const m of s.monsters) { m.alive = false; m.respawnAt = T0 + MIN; }
      tick(s, T0 + 2 * MIN);
      expect(s.nodes.every((n) => n.respawnAt === null)).toBe(true);
      expect(s.monsters.every((m) => m.alive)).toBe(true);
      expect(problems(s), 'seed ' + seed).toEqual([]);
      // and again after a long stretch with staggered respawns
      for (let k = 0; k < 6; k++) {
        for (const n of s.nodes.filter((_, i) => i % 3 === k % 3)) { n.respawnAt = s.lastTick + MIN; }
        for (const m of s.monsters.filter((_, i) => i % 2 === k % 2)) { m.alive = false; m.respawnAt = s.lastTick + MIN; }
        tick(s, s.lastTick + 2 * MIN);
        expect(problems(s), 'seed ' + seed + ' round ' + k).toEqual([]);
      }
    }
  });

  it('cleans up an old save with entities in the river and stacked on each other', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const s = newGame(T0, seed);
      // force problems like the pre-fix generator produced
      const river = { x: 1200, y: 1800 };
      s.nodes[0].x = river.x; s.nodes[0].y = river.y;
      s.monsters[0].x = river.x + 10; s.monsters[0].y = river.y + 5;
      s.towns[3].x = 4800; s.towns[3].y = 4500;
      // stack several nodes/monsters on one spot
      for (let i = 1; i < 5; i++) { s.nodes[i].x = 600; s.nodes[i].y = 1300; }
      s.monsters[1].x = 610; s.monsters[1].y = 1310;
      s.monsters[2].x = s.towns[0].x + 30; s.monsters[2].y = s.towns[0].y + 20;
      expect(problems(s).length).toBeGreaterThan(0);
      const st = memStorage();
      saveGame(st, s);
      const loaded = loadGame(st, T0 + MIN).state;
      expect(problems(loaded, true), 'seed ' + seed).toEqual([]);
      // idempotent: loading again moves nothing
      const before = loaded.towns.map((t) => [t.x, t.y]).concat(loaded.nodes.map((n) => [n.x, n.y]), loaded.monsters.map((m) => [m.x, m.y]));
      expect(sanitizeMapPlacement(loaded)).toBe(0);
      const after = loaded.towns.map((t) => [t.x, t.y]).concat(loaded.nodes.map((n) => [n.x, n.y]), loaded.monsters.map((m) => [m.x, m.y]));
      expect(after).toEqual(before);
      expect(st.getItem(SAVE_KEY)).toBeTruthy();
      expect(serialize(loaded).length).toBeGreaterThan(100);
    }
  });

  it('does not move anything in a freshly generated valid map', () => {
    for (const seed of SEEDS) expect(sanitizeMapPlacement(newGame(T0, seed))).toBe(0);
  });

  it('uses the documented spacing thresholds', () => {
    expect(MAP_SPACING).toEqual({ castleCastle: 420, castleOther: 300, otherOther: 185, resourceResource: 152 });
  });
  it('barrier corridors block mountain, forest and wall seams but leave zone interiors open', () => {
    expect(terrainAt(20, 20)).toBeTruthy();   // ocean
    expect(terrainAt(3600, 1490)).toBe(0);    // north Promised Land gate opening
    expect(terrainAt(9000, 3600)).toBe(0);
    expect(terrainAt(3600, 2700)).toBe(0);
  });

  it('moves a grain farm off a boulder, a monster out of the trees and a node out of the river in an old save', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const s = newGame(T0, seed);
      const farm = s.nodes.find((n) => n.kind === 'food') ?? s.nodes[0];
      farm.kind = 'food';
      farm.x = 30; farm.y = 30;
      expect(terrainAt(farm.x, farm.y)).toBeTruthy();
      s.monsters[0].x = 40; s.monsters[0].y = 5360;
      expect(terrainAt(s.monsters[0].x, s.monsters[0].y)).toBeTruthy();
      s.nodes[s.nodes.length - 1].x = 7160; s.nodes[s.nodes.length - 1].y = 40;
      expect(isWaterAt(7160, 40)).toBe(true);
      const st = memStorage();
      saveGame(st, s);
      const loaded = loadGame(st, T0 + MIN).state;
      expect(problems(loaded, true), 'seed ' + seed).toEqual([]);
      const before = loaded.towns.map((t) => [t.x, t.y]).concat(loaded.nodes.map((n) => [n.x, n.y]), loaded.monsters.map((m) => [m.x, m.y]));
      expect(sanitizeMapPlacement(loaded)).toBe(0);
      const after = loaded.towns.map((t) => [t.x, t.y]).concat(loaded.nodes.map((n) => [n.x, n.y]), loaded.monsters.map((m) => [m.x, m.y]));
      expect(after).toEqual(before);
    }
  });

  it('generates a new map quickly', () => {
    newGame(T0, 1);
    const t = performance.now();
    for (const seed of SEEDS) newGame(T0, seed);
    const per = (performance.now() - t) / SEEDS.length;
    expect(per).toBeLessThan(250);
  });

});
