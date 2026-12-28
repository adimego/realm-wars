import { describe, it, expect } from 'vitest';
import { newGame } from '../src/game/sim/engine';
import { createMultiplayerWorld, migrateMultiplayerWorld } from '../src/game/sim/multiplayer';
import { zoneAt, topUpMapResources, gatesOf, towersOf } from '../src/game/sim/kingdom';
import { landmarksOf } from '../src/game/sim/landmarks';
import { saveGame, loadGame, type StorageLike } from '../src/game/save/save';
import { MAP_SPACING } from '../src/game/config/world';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const SEEDS = [1, 2, 3, 7, 42, 99, 123, 777, 2026, 31337];

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function byZone(arr: { x: number; y: number }[]): Record<number, number> {
  const z: Record<number, number> = {};
  for (const o of arr) { const k = zoneAt(o.x, o.y); z[k] = (z[k] ?? 0) + 1; }
  return z;
}
/** Thin a fresh (1.5x) map back to roughly the old density: drop every third node / regular monster in each zone. */
function thinToOldDensity(s: GameState) {
  const cn: Record<number, number> = {}, cm: Record<number, number> = {};
  s.nodes = s.nodes.filter((n) => { const z = zoneAt(n.x, n.y); cn[z] = (cn[z] ?? 0) + 1; return cn[z] % 3 !== 0; });
  s.monsters = s.monsters.filter((m) => { if (m.boss) return true; const z = zoneAt(m.x, m.y); cm[z] = (cm[z] ?? 0) + 1; return cm[z] % 3 !== 0; });
}
function clearanceProblems(s: GameState): string[] {
  const out: string[] = [];
  const res = [...s.nodes.filter((n) => n.respawnAt === null), ...s.monsters.filter((m) => m.alive)];
  const fixtures = [...landmarksOf(s), ...gatesOf(s), ...towersOf(s), ...(s.territory?.alliances ?? []).flatMap((a) => a.structures ?? [])];
  for (let i = 0; i < res.length; i++) {
    for (let j = i + 1; j < res.length; j++) if (Math.hypot(res[i].x - res[j].x, res[i].y - res[j].y) < MAP_SPACING.resourceResource - 1e-6) out.push('resource pair too close');
    for (const t of s.towns) if (Math.hypot(res[i].x - t.x, res[i].y - t.y) < MAP_SPACING.castleOther - 1e-6) out.push('resource too close to castle');
    for (const f of fixtures) if (Math.hypot(res[i].x - f.x, res[i].y - f.y) < MAP_SPACING.otherOther - 1e-6) out.push('resource too close to fixture');
  }
  return out;
}

describe('+50% map density', () => {
  it('spawns about 50% more nodes and monsters than the old 122 / 61', () => {
    let nodes = 0, mons = 0;
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      nodes += s.nodes.length; mons += s.monsters.length;
      expect(s.monsters.filter((m) => m.boss).length).toBe(1);
      expect(clearanceProblems(s), 'seed ' + seed).toEqual([]);
    }
    const avgNodes = nodes / SEEDS.length, avgMons = mons / SEEDS.length;
    expect(avgNodes).toBeGreaterThanOrEqual(122 * 1.45);
    expect(avgNodes).toBeLessThanOrEqual(122 * 1.55);
    expect(avgMons).toBeGreaterThanOrEqual(61 * 1.45);
    expect(avgMons).toBeLessThanOrEqual(61 * 1.55);
  });

  it('keeps the old castle / fixture clearances and only tightens node/monster spacing',
    () => {
      expect(MAP_SPACING.castleCastle).toBe(420);
      expect(MAP_SPACING.castleOther).toBe(300);
      expect(MAP_SPACING.otherOther).toBe(185);
      expect(MAP_SPACING.resourceResource).toBe(152);
    });

  it('tops up an older multiplayer world to the new per-zone targets in every zone, without moving anything', () => {
    for (const seed of [1, 42, 777]) {
      const w = createMultiplayerWorld(seed, T0);
      thinToOldDensity(w.state);
      const beforeNodes = w.state.nodes.map((n) => [n.id, n.x, n.y, n.amount, n.gathererMarchId]);
      const beforeMons = w.state.monsters.map((m) => [m.id, m.x, m.y, m.alive]);
      const beforeTowns = w.state.towns.map((t) => [t.id, t.x, t.y]);
      const oldN = byZone(w.state.nodes), oldM = byZone(w.state.monsters);
      const r = migrateMultiplayerWorld(w, T0);
      expect(r.addedNodes).toBeGreaterThan(50);
      expect(r.addedMonsters).toBeGreaterThan(20);
      const newN = byZone(w.state.nodes), newM = byZone(w.state.monsters);
      for (const z of Object.keys(oldN)) {
        expect(newN[+z], 'nodes zone ' + z).toBeGreaterThanOrEqual(Math.floor(oldN[+z] * 1.4));
        expect(newM[+z] ?? 0, 'monsters zone ' + z).toBeGreaterThanOrEqual(Math.floor((oldM[+z] ?? 0) * 1.25));
      }
      expect(w.state.nodes.slice(0, beforeNodes.length).map((n) => [n.id, n.x, n.y, n.amount, n.gathererMarchId])).toEqual(beforeNodes);
      expect(w.state.monsters.slice(0, beforeMons.length).map((m) => [m.id, m.x, m.y, m.alive])).toEqual(beforeMons);
      expect(w.state.towns.map((t) => [t.id, t.x, t.y])).toEqual(beforeTowns);
      expect(clearanceProblems(w.state), 'seed ' + seed).toEqual([]);
      const again = migrateMultiplayerWorld(w, T0);
      expect(again).toEqual({ addedNodes: 0, addedMonsters: 0 });
    }
  });

  it('tops up an older solo save on load, per zone, and is idempotent', () => {
    const s = newGame(T0, 42);
    thinToOldDensity(s);
    const oldN = byZone(s.nodes);
    const st = memStorage();
    saveGame(st, s);
    const l = loadGame(st, T0).state;
    const newN = byZone(l.nodes);
    for (const z of Object.keys(oldN)) expect(newN[+z], 'zone ' + z).toBeGreaterThanOrEqual(Math.floor(oldN[+z] * 1.4));
    expect(l.nodes.length).toBeGreaterThanOrEqual(175);
    expect(clearanceProblems(l)).toEqual([]);
    const n = l.nodes.length, m = l.monsters.length;
    expect(topUpMapResources(l, T0)).toEqual({ addedNodes: 0, addedMonsters: 0 });
    saveGame(st, l);
    const l2 = loadGame(st, T0).state;
    expect(l2.nodes.length).toBe(n);
    expect(l2.monsters.length).toBe(m);
  });
});
