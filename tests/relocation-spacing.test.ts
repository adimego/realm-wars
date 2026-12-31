import { describe, it, expect } from 'vitest';
import {
  newGame, playerTown, zoneAt, canRelocateTo, relocateTown, sanitizeMapPlacement,
  relocationTerrainReason, relocationCooldownLeft, relocationCooldownMs,
} from '../src/game/sim/engine';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld, humanTown,
  type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { MAP_SPACING, RELOCATION_CASTLE_SPACING as D } from '../src/game/config/world';
import { landmarksOf } from '../src/game/sim/landmarks';
import { gatesOf, towersOf } from '../src/game/sim/kingdom';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
type P = { x: number; y: number };
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

function ring(c: P, distance: number): P[] {
  const out: P[] = [];
  for (let i = 0; i < 72; i++) {
    const a = i / 72 * Math.PI * 2;
    out.push({ x: Math.round(c.x + Math.cos(a) * distance), y: Math.round(c.y + Math.sin(a) * distance) });
  }
  return out;
}

function clearOthers(s: GameState, p: P, anchor: P | null, me: P): boolean {
  if (relocationTerrainReason(p.x, p.y)) return false;
  if (s.towns.some((t) => t !== anchor && t !== me && dist(t, p) < D)) return false;
  const others = [...s.nodes.filter((n) => n.respawnAt === null), ...s.monsters.filter((m) => m.alive),
    ...landmarksOf(s), ...gatesOf(s), ...towersOf(s)];
  return others.every((o) => dist(o, p) >= MAP_SPACING.castleOther);
}

/** A destination previously rejected only because another castle was within 420 px. */
function closeSpot(s: GameState, owner = 'player') {
  const me = s.towns.find((t) => t.owner === owner)!;
  const now = s.lastTick;
  for (const anchor of s.towns) {
    if (anchor === me || zoneAt(anchor.x, anchor.y) !== zoneAt(me.x, me.y)) continue;
    for (const distance of [231, 250, 300, 350, 380, 400]) for (const p of ring(anchor, distance)) {
      if (dist(anchor, p) < D || dist(anchor, p) >= MAP_SPACING.castleCastle) continue;
      if (zoneAt(p.x, p.y) !== zoneAt(me.x, me.y) || dist(me, p) < 420) continue;
      if (canRelocateTo(s, owner, p.x, p.y, now).ok) return { anchor, p };
    }
  }
  throw new Error('No closer relocation spot found');
}

function checkBoundary(s: GameState, owner: string, anchor: P) {
  const me = s.towns.find((t) => t.owner === owner)!;
  const invalid = [{ x: anchor.x + 40, y: anchor.y }, { x: anchor.x - 40, y: anchor.y }, { x: anchor.x, y: anchor.y + 40 }, { x: anchor.x, y: anchor.y - 40 }]
    .find((p) => clearOthers(s, p, anchor, me) && zoneAt(p.x, p.y) === zoneAt(me.x, me.y) && dist(me, p) >= 40);
  expect(invalid).toBeDefined();
  const result = canRelocateTo(s, owner, invalid!.x, invalid!.y, s.lastTick);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.reason).toMatch(/another castle/);
}

function positions(s: GameState) {
  return s.towns.map((t) => [t.id, t.x, t.y]);
}

describe('reduced castle spacing for relocation', () => {
  it('keeps new worlds at the original spacing and allows castles to avoid visual overlap', () => {
    expect(D).toBe(230);
    expect(MAP_SPACING.castleCastle).toBe(420);
    // Widest and tallest castle at the maximum level (25).
    expect(D).toBeGreaterThan(96 + 25 * 4);
    expect(D).toBeGreaterThan((96 + 25 * 4) * 512 / 474);
    const s = newGame(T0, 42);
    for (let i = 0; i < s.towns.length; i++) for (let j = i + 1; j < s.towns.length; j++) {
      expect(dist(s.towns[i], s.towns[j])).toBeGreaterThanOrEqual(420);
    }
  });

  it('allows a closer Solo relocation and preserves it across saving and loading', () => {
    const s = newGame(T0, 42);
    const { anchor, p } = closeSpot(s);
    checkBoundary(s, 'player', anchor);
    const me = playerTown(s);
    const resources = { ...me.resources };
    expect(relocateTown(s, 'player', p.x, p.y, s.lastTick)).toEqual({ ok: true });
    expect([me.x, me.y]).toEqual([p.x, p.y]);
    expect(me.resources).toEqual(resources);
    expect(relocationCooldownLeft(s, 'player', s.lastTick)).toBeGreaterThan(0);
    expect(relocationCooldownLeft(s, 'player', s.lastTick)).toBe(relocationCooldownMs(s));
    const before = positions(s);
    expect(sanitizeMapPlacement(s)).toBe(0);
    expect(positions(s)).toEqual(before);
    const m = new Map<string, string>();
    const st: StorageLike = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
    saveGame(st, s);
    const loaded = loadGame(st, T0).state;
    expect(positions(loaded)).toEqual(before);
  });

  it('uses the same relocation spacing for AI castles and still separates overlapping castles', () => {
    const s = newGame(T0, 42);
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    s.marches = s.marches.filter((m) => m.owner !== bot.owner);
    const { anchor, p } = closeSpot(s, bot.owner);
    expect(relocateTown(s, bot.owner, p.x, p.y, s.lastTick)).toEqual({ ok: true });
    expect(sanitizeMapPlacement(s)).toBe(0);
    expect(dist(bot, anchor)).toBeLessThan(420);

    bot.x = anchor.x + 20; bot.y = anchor.y;
    sanitizeMapPlacement(s);
    expect(dist(bot, anchor)).toBeGreaterThanOrEqual(D);
  });

  it('allows a closer move beside the player’s own current castle', () => {
    const s = newGame(T0, 42);
    const { p } = closeSpot(s);
    const me = playerTown(s);
    me.x = p.x; me.y = p.y;
    const near = ring(p, 60).find((q) => !relocationTerrainReason(q.x, q.y) &&
      zoneAt(q.x, q.y) === zoneAt(p.x, p.y) &&
      s.towns.every((t) => t === me || dist(t, q) >= D) &&
      clearOthers(s, q, null, me));
    // Find any valid nearby point, including ones near the neighbouring castle.
    const nearby = near ?? [60, 80, 100].flatMap((r) => ring(p, r)).find((q) => canRelocateTo(s, 'player', q.x, q.y, s.lastTick).ok);
    expect(nearby).toBeDefined();
    expect(relocateTown(s, 'player', nearby!.x, nearby!.y, s.lastTick)).toEqual({ ok: true });
  });

  it('matches the multiplayer preview to the server and preserves positions after restart', () => {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'bob' });
    const view = projectStateForPlayer(w, 'alice');
    const { anchor, p } = closeSpot(view);
    checkBoundary(view, 'player', anchor);
    const bad = { x: anchor.x + 20, y: anchor.y };
    expect(applyPlayerCommand(w, 'alice', { type: 'game_action', action: 'relocate', args: [bad.x, bad.y] } as PlayerCommand).ok).toBe(false);
    expect(applyPlayerCommand(w, 'alice', { type: 'game_action', action: 'relocate', args: [p.x, p.y] } as PlayerCommand)).toMatchObject({ ok: true });
    const before = positions(w.state);
    expect([humanTown(w, 'alice')!.x, humanTown(w, 'alice')!.y]).toEqual([p.x, p.y]);

    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(restored, T0);
    expect(positions(restored.state)).toEqual(before);
    migrateMultiplayerWorld(restored, T0);
    expect(positions(restored.state)).toEqual(before);
  });

  it('does not let the hidden multiplayer host block a spot or move visible castles on restart', () => {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'alice' });
    const host = w.hostTown!;
    const me = humanTown(w, 'alice')!;
    // Use a previously valid closer location, placing the invisible host right at that destination.
    const view = projectStateForPlayer(w, 'alice');
    const { p } = closeSpot(view);
    host.x = p.x; host.y = p.y;
    expect(projectStateForPlayer(w, 'alice').towns.some((t) => t.x === host.x && t.y === host.y)).toBe(false);
    expect(canRelocateTo(projectStateForPlayer(w, 'alice'), 'player', p.x, p.y, w.state.lastTick).ok).toBe(true);
    expect(applyPlayerCommand(w, 'alice', { type: 'game_action', action: 'relocate', args: [p.x, p.y] } as PlayerCommand)).toMatchObject({ ok: true });
    expect([me.x, me.y]).toEqual([p.x, p.y]);
    const before = positions(w.state);
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(restored, T0);
    expect(positions(restored.state)).toEqual(before);

    // Even if the hidden host is processed first, visible castles stay where they are.
    restored.state.towns.unshift(restored.hostTown!);
    sanitizeMapPlacement(restored.state, restored.hostTown!);
    restored.state.towns = restored.state.towns.filter((t) => t !== restored.hostTown);
    expect(positions(restored.state)).toEqual(before);
  });
});
