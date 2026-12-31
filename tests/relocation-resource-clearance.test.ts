import { describe, it, expect } from 'vitest';
import { newGame, playerTown, zoneAt, canRelocateTo, relocateTown, sanitizeMapPlacement, relocationTerrainReason, tick } from '../src/game/sim/engine';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld, humanTown, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { MAP_W, MAP_H, MAP_SPACING, MONSTERS } from '../src/game/config/world';
import { landmarksOf } from '../src/game/sim/landmarks';
import { gatesOf, towersOf } from '../src/game/sim/kingdom';
import { territoryOwnerAt } from '../src/game/sim/territory';
import {
  relocationCastleBounds, relocationNodeBounds, relocationMonsterBounds, relocationBoundsBlock,
  RELOCATION_RESOURCE_MARGIN as M,
} from '../src/game/sim/relocationClearance';
import { monsterArt, castleTierArt, NODE_ART } from '../src/ui/assets';
import { readFileSync } from 'node:fs';
import type { GameState, Town } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function fixtures(s: GameState) {
  return [...landmarksOf(s), ...gatesOf(s), ...towersOf(s), ...(s.trade?.docks ?? [])];
}

/** An open area away from fixed landmarks, gates and alliance territory. */
function openArea(s: GameState, me: Town = playerTown(s)): { x: number; y: number } {
  const fixed = fixtures(s);
  for (let r = 0; r <= 2400; r += 100) for (let i = 0; i < 24; i++) {
    const x = Math.round(me.x + Math.cos(i / 24 * Math.PI * 2) * r);
    const y = Math.round(me.y + Math.sin(i / 24 * Math.PI * 2) * r);
    if (x < 500 || y < 500 || x > MAP_W - 500 || y > MAP_H - 500) continue;
    if (zoneAt(x, y) !== zoneAt(me.x, me.y)) continue;
    if (!fixed.every((f) => Math.hypot(f.x - x, f.y - y) > 850)) continue;
    let ok = true;
    for (let dx = -240; dx <= 240 && ok; dx += 120) for (let dy = -240; dy <= 320 && ok; dy += 80) {
      if (relocationTerrainReason(x + dx, y + dy) || territoryOwnerAt(s, x + dx, y + dy)) ok = false;
    }
    if (ok) return { x, y };
    if (r === 0) break;
  }
  throw new Error('No open area');
}

let template: GameState | undefined;
function setup(s: GameState, kind: 'node' | 'monster', level = 1, me: Town = playerTown(s)) {
  const c = openArea(s, me);
  s.tutorial.active = false;
  me.buildings.castle = level;
  delete me.lastRelocatedAt;
  // Move other castles out of the way without removing them.
  for (const t of s.towns) if (t !== me && Math.hypot(t.x - c.x, t.y - c.y) < 1400) {
    t.x = MAP_W - 600; t.y = MAP_H - 600 - s.towns.indexOf(t) * 20;
  }
  s.nodes = s.nodes.filter((n) => Math.hypot(n.x - c.x, n.y - c.y) >= 1400);
  s.monsters = s.monsters.filter((m) => Math.hypot(m.x - c.x, m.y - c.y) >= 1400);
  const source = (template ??= newGame(T0, 42));
  const node = { ...source.nodes[0], id: 'clearance-node', x: c.x, y: c.y, kind: 'stone' as const, tier: 3, respawnAt: null, gathererMarchId: null };
  const monster = { ...source.monsters.find((m) => !m.boss)!, id: 'clearance-monster', x: c.x, y: c.y,
    kind: 'stone_golem', name: 'Stone Golem', art: 'monsters/golem.webp', level: 8, tier: 2 as const,
    boss: false, alive: true, respawnAt: null, roamAt: T0 + 1e9 };
  if (kind === 'node') s.nodes.push(node); else s.monsters.push(monster);
  const obj = kind === 'node' ? node : monster;
  const cb = relocationCastleBounds(s, me);
  const rb = kind === 'node' ? relocationNodeBounds(node) : relocationMonsterBounds(monster);
  // Smallest integer centre-to-centre distances in each direction from the resource.
  const left = Math.ceil(cb.halfW + rb.halfW + M);
  const above = Math.ceil(cb.bottom - rb.top + M); // castle above the resource
  const below = Math.ceil(rb.bottom - cb.top + M); // castle below the resource
  const sides = [
    { dx: 1, dy: 0, d: left }, { dx: -1, dy: 0, d: left },
    { dx: 0, dy: -1, d: above }, { dx: 0, dy: 1, d: below },
  ];
  return { me, c, obj, sides };
}

function at(c: { x: number; y: number }, side: { dx: number; dy: number }, d: number) {
  return { x: c.x + side.dx * d, y: c.y + side.dy * d };
}

function webpSize(path: string): { w: number; h: number } {
  const b = readFileSync(new URL('../public/assets/' + path, import.meta.url));
  const kind = b.toString('ascii', 12, 16);
  if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  if (kind === 'VP8L') {
    const v = b.readUInt32LE(21);
    return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 };
  }
  if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  throw new Error('Unknown image ' + path);
}

describe('relocation clearance around resource nodes and monsters', () => {
  it.each(['node', 'monster'] as const)('allows the closest separated Solo move around a %s and rejects overlap', (kind) => {
    for (const level of [1, 8, 25]) {
      const base = newGame(T0, 42);
      const f = setup(base, kind, level);
      for (const side of f.sides) {
        const ok = at(f.c, side, side.d);
        const bad = at(f.c, side, side.d - 1);
        expect(side.d).toBeLessThan(MAP_SPACING.castleOther);
        expect(canRelocateTo(base, 'player', ok.x, ok.y, base.lastTick)).toMatchObject({ ok: true });
        const rejected = canRelocateTo(base, 'player', bad.x, bad.y, base.lastTick);
        expect(rejected.ok).toBe(false);
        if (!rejected.ok) expect(rejected.reason).toContain(kind === 'node' ? 'a resource node' : 'a monster');
        // Rounding must not land the castle inside the blocked area.
        const fractional = at(f.c, side, side.d - 0.6);
        expect(canRelocateTo(base, 'player', fractional.x, fractional.y, base.lastTick).ok).toBe(false);
      }
      expect(canRelocateTo(base, 'player', f.c.x, f.c.y, base.lastTick).ok).toBe(false);
      const p = at(f.c, f.sides[0], f.sides[0].d);
      expect(relocateTown(base, 'player', p.x, p.y, base.lastTick)).toEqual({ ok: true });
      expect([f.me.x, f.me.y]).toEqual([p.x, p.y]);
      sanitizeMapPlacement(base);
      if (level === 8) continue;
      const m = new Map<string, string>();
      const st: StorageLike = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
      saveGame(st, base);
      const loaded = loadGame(st, T0).state;
      const loadedMe = playerTown(loaded);
      const loadedObj = (kind === 'node' ? loaded.nodes : loaded.monsters).find((o) => o.id === f.obj.id)!;
      expect([loadedMe.x, loadedMe.y]).toEqual([p.x, p.y]);
      expect([loadedObj.x, loadedObj.y]).toEqual([f.c.x, f.c.y]);
    }
  });

  it('matches server validation and preserves the closer multiplayer position after restart', () => {
    for (const kind of ['node', 'monster'] as const) {
      const w = createMultiplayerWorld(42, T0);
      joinMultiplayerWorld(w, { userId: 'alice', lordName: 'alice' });
      const serverMe = humanTown(w, 'alice')!;
      const f = setup(w.state, kind, 12, serverMe);
      for (const side of f.sides) {
        const bad = at(f.c, side, side.d - 1);
        const ok = at(f.c, side, side.d);
        const view = projectStateForPlayer(w, 'alice');
        expect(canRelocateTo(view, 'player', bad.x, bad.y, view.lastTick).ok).toBe(false);
        expect(canRelocateTo(view, 'player', ok.x, ok.y, view.lastTick).ok).toBe(true);
        expect(applyPlayerCommand(w, 'alice', { type: 'game_action', action: 'relocate', args: [bad.x, bad.y] } as PlayerCommand).ok).toBe(false);
      }
      const p = at(f.c, f.sides[2], f.sides[2].d);
      expect(applyPlayerCommand(w, 'alice', { type: 'game_action', action: 'relocate', args: [p.x, p.y] } as PlayerCommand)).toMatchObject({ ok: true });
      expect([serverMe.x, serverMe.y]).toEqual([p.x, p.y]);
      const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
      migrateMultiplayerWorld(restored, T0);
      const restoredMe = humanTown(restored, 'alice')!;
      const obj = (kind === 'node' ? restored.state.nodes : restored.state.monsters).find((o) => o.id === f.obj.id)!;
      expect([restoredMe.x, restoredMe.y, obj.x, obj.y]).toEqual([p.x, p.y, f.c.x, f.c.y]);
    }
  });

  it('keeps landmark and gate clearance unchanged', () => {
    const s = newGame(T0, 42);
    const f = setup(s, 'node');
    s.nodes = s.nodes.filter((n) => n.id !== f.obj.id);
    const lm = landmarksOf(s).find((l) => l.id !== 'lm_citadel')!;
    const saved = { x: lm.x, y: lm.y };
    lm.x = f.c.x; lm.y = f.c.y;
    const near = canRelocateTo(s, 'player', f.c.x + 200, f.c.y, s.lastTick);
    expect(near.ok).toBe(false);
    if (!near.ok) expect(near.reason).toContain('a landmark');
    lm.x = saved.x; lm.y = saved.y;
    expect(MAP_SPACING.castleOther).toBe(300);
  });

  it('uses the same rule for bots', () => {
    const s = newGame(T0, 42);
    const f = setup(s, 'monster', 10);
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    s.marches = s.marches.filter((m) => m.owner !== bot.owner);
    bot.x = f.me.x; bot.y = f.me.y;
    f.me.x = MAP_W - 300; f.me.y = 300;
    bot.buildings.castle = 10;
    delete bot.lastRelocatedAt;
    const side = f.sides[0];
    const bad = at(f.c, side, side.d - 1), ok = at(f.c, side, side.d);
    expect(relocateTown(s, bot.owner, bad.x, bad.y, s.lastTick).ok).toBe(false);
    expect(relocateTown(s, bot.owner, ok.x, ok.y, s.lastTick)).toEqual({ ok: true });
  });

  it('respawns depleted nodes and defeated monsters away from a castle that moved onto their spot', () => {
    const s = newGame(T0, 42);
    const f = setup(s, 'node', 25);
    const n = s.nodes.find((x) => x.id === f.obj.id)!;
    const source = (template ??= newGame(T0, 42));
    const m = { ...source.monsters.find((x) => !x.boss)!, id: 'clearance-monster', x: f.c.x, y: f.c.y,
      alive: false, respawnAt: s.lastTick + 1000 };
    s.monsters.push(m);
    n.respawnAt = s.lastTick + 1000;
    n.amount = 0;
    expect(relocateTown(s, 'player', f.c.x, f.c.y, s.lastTick)).toEqual({ ok: true });
    tick(s, s.lastTick + 2000);
    expect(n.respawnAt).toBeNull();
    expect(m.alive).toBe(true);
    for (const o of [n, m]) for (const t of s.towns) {
      expect(Math.hypot(o.x - t.x, o.y - t.y)).toBeGreaterThanOrEqual(MAP_SPACING.castleOther);
    }
  });

  it('moves neighboring resources apart when a nearby castle grows', () => {
    const s = newGame(T0, 42);
    const f = setup(s, 'node', 6);
    const n = s.nodes.find((x) => x.id === f.obj.id)!;
    const side = f.sides[0];
    const p = at(f.c, side, side.d);
    expect(relocateTown(s, 'player', p.x, p.y, s.lastTick)).toEqual({ ok: true });
    f.me.buildQueue = [{ building: 'castle', toLevel: 7, startedAt: s.lastTick, endsAt: s.lastTick + 1000 }];
    tick(s, s.lastTick + 2000);
    expect(f.me.buildings.castle).toBe(7);
    expect([f.me.x, f.me.y]).toEqual([p.x, p.y]);
    expect(relocationBoundsBlock(relocationCastleBounds(s, f.me), f.me.x, f.me.y, relocationNodeBounds(n), n.x, n.y)).toBe(false);
    expect(Math.hypot(n.x - f.c.x, n.y - f.c.y)).toBeLessThan(100);
  });

  it('covers every rendered castle, node and monster sprite and its click target', () => {
    const s = newGame(T0, 42);
    const t = playerTown(s);
    s.landmarks = [];
    for (let level = 1; level <= 25; level++) {
      t.buildings.castle = level;
      const size = webpSize(castleTierArt(level));
      const w = 96 + level * 4, h = w * size.h / size.w;
      const bottom = -0.78 * (h - 6 + 17) + h;
      const b = relocationCastleBounds(s, t);
      expect(b.halfW).toBeGreaterThanOrEqual(w * 0.52);
      expect(b.top).toBeLessThanOrEqual(bottom - h - 4 + 1e-9);
      expect(b.bottom).toBeCloseTo(bottom + 19);
    }
    for (const kind of Object.keys(NODE_ART) as (keyof typeof NODE_ART)[]) for (let tier = 1; tier <= 5; tier++) {
      const size = webpSize(NODE_ART[kind]);
      const w = 62 + tier * 9, h = w * size.h / size.w;
      const bottom = -0.78 * (h + 19) + h;
      const b = relocationNodeBounds({ kind, tier });
      expect(b.top).toBeCloseTo(bottom - h - 6);
      expect(b.bottom).toBeCloseTo(bottom + 26);
      expect(b.halfW).toBeCloseTo(w * 0.55);
    }
    t.buildings.castle = 25;
    const cb = relocationCastleBounds(s, t);
    for (const def of MONSTERS) for (let level = def.minLevel; level <= def.maxLevel; level++) {
      const m = { kind: def.kind, boss: !!def.boss, art: def.art, level };
      const size = webpSize(monsterArt(m));
      const w = m.boss ? 124 : Math.round(44 + level * 4.2), h = w * size.h / size.w;
      const label = m.boss ? 18 : 17;
      const bottom = -0.78 * (h + 1 + label) + h;
      const b = relocationMonsterBounds(m);
      expect(b.top).toBeLessThanOrEqual(bottom - h - 4 + 1e-9);
      expect(b.bottom).toBeGreaterThanOrEqual(bottom + 9 + label - 1e-9);
      // Any position where these bounds overlap is also inside the old 300-unit circle.
      for (let angle = 0; angle < 360; angle += 5) {
        const a = angle * Math.PI / 180;
        const x = Math.cos(a) * 299.9, y = Math.sin(a) * 299.9;
        const overlap = Math.abs(x) < cb.halfW + b.halfW + M && cb.top < y + b.bottom + M && y + b.top < cb.bottom + M;
        expect(overlap).toBe(false);
      }
    }
  });
});
