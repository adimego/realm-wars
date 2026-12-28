import { describe, it, expect } from 'vitest';
import { newGame, tick, MIN } from '../src/game/sim/engine';
import { zoneAt, zoneById, CANONICAL_GATE_SPECS, paintedGateCenter, tooCloseToGate, GATE_CLEARANCE, footprintNearBlocked, CASTLE_TERRAIN_MARGIN } from '../src/game/sim/kingdom';
import { footprintOnBlocked } from '../src/game/config/world';
import { canRelocateTo } from '../src/game/sim/relocation';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);

function gateDistance(x: number, y: number): number {
  let best = Infinity;
  for (const g of CANONICAL_GATE_SPECS) {
    const p = paintedGateCenter(g);
    best = Math.min(best, Math.hypot(g.x - x, g.y - y), Math.hypot(p.x - x, p.y - y));
  }
  return best;
}

describe('fresh start: everyone begins at Castle Lv 1 in the outer zones, clear of the gates', () => {
  it('starts the player and every bot in an outer zone at Castle Lv 1 across 50 seeds', () => {
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      expect(s.bots.length).toBeGreaterThanOrEqual(120);
      expect(s.bots.length).toBeLessThanOrEqual(160);
      const perZone: Record<number, number> = {};
      for (const t of s.towns) {
        const z = zoneAt(t.x, t.y);
        expect(zoneById(z).ring, 'seed ' + seed + ' ' + t.owner).toBe('outer');
        expect(t.buildings.castle, 'seed ' + seed + ' ' + t.owner).toBe(1);
        if (t.owner !== 'player') {
          expect(t.buildings).toMatchObject({ farm: 1, lumber: 1, quarry: 1, barracks: 0, walls: 0 });
          perZone[z] = (perZone[z] ?? 0) + 1;
        }
      }
      // Every outer zone starts with 15-20 Lv 1 bots.
      const counts = [0, 1, 2, 3, 4, 5, 6, 7].map((z) => perZone[z] ?? 0);
      expect(Math.min(...counts), 'seed ' + seed).toBeGreaterThanOrEqual(15);
      expect(Math.max(...counts), 'seed ' + seed).toBeLessThanOrEqual(20);
      // Bots keep distinct secret schedules so they diverge from Lv 1.
      expect(new Set(s.bots.map((b) => b.personality)).size).toBe(4);
    }
  });

  it('never spawns a town within 340 px of any gate (canonical pass or painted gatehouse) and keeps nodes/monsters 240 px clear', () => {
    for (const seed of SEEDS) {
      const s = newGame(T0, seed);
      for (const t of s.towns) {
        expect(gateDistance(t.x, t.y), 'seed ' + seed + ' ' + t.owner).toBeGreaterThanOrEqual(GATE_CLEARANCE.castle);
        expect(footprintOnBlocked(t.x, t.y, 'castle'), 'seed ' + seed + ' ' + t.owner).toBe(false);
        expect(footprintNearBlocked(t.x, t.y, 'castle', CASTLE_TERRAIN_MARGIN), 'seed ' + seed + ' ' + t.owner + ' hugs terrain').toBe(false);
      }
      for (const e of [...s.nodes, ...s.monsters]) {
        expect(gateDistance(e.x, e.y), 'seed ' + seed + ' ' + e.id).toBeGreaterThanOrEqual(GATE_CLEARANCE.other);
      }
      for (const l of [...(s.landmarks ?? []).filter((l) => l.id !== 'lm_citadel'), ...s.kingdom!.towers]) {
        expect(gateDistance(l.x, l.y), 'seed ' + seed + ' ' + l.id).toBeGreaterThanOrEqual(GATE_CLEARANCE.castle);
      }
    }
  });

  it('starts with no rival alliances and no rival territory structures', () => {
    for (const seed of [1, 7, 22, 42, 50]) {
      const s = newGame(T0, seed);
      tick(s, T0 + MIN);
      expect(s.kingdom!.aiAlliances.length).toBe(0);
      expect((s.territory?.alliances ?? []).flatMap((a) => a.structures)).toHaveLength(0);
      for (const b of s.bots) expect(s.towns.find((t) => t.owner === b.id)!.buildings.castle).toBe(1);
      for (const ai of s.kingdom!.aiAlliances) {
        expect(ai.members.length).toBeGreaterThan(0);
        for (const id of ai.members) {
          const t = s.towns.find((x) => x.owner === id)!;
          expect(zoneById(zoneAt(t.x, t.y)).ring).toBe('outer');
        }
      }
      for (const a of s.territory?.alliances ?? []) {
        for (const st of a.structures) expect(zoneById(zoneAt(st.x, st.y)).ring, st.id).toBe('outer');
      }
    }
  });

  it('refuses to relocate a castle onto a gatehouse', () => {
    const s: GameState = newGame(T0, 3);
    const p = s.towns.find((t) => t.owner === 'player')!;
    const g = CANONICAL_GATE_SPECS.find((x) => x.a === zoneAt(p.x, p.y) || x.b === zoneAt(p.x, p.y))!;
    const c = paintedGateCenter(g);
    expect(tooCloseToGate(c.x, c.y + 120, 'castle')).toBe(true);
    const r = canRelocateTo(s, 'player', c.x, c.y + 120, T0);
    expect(r.ok).toBe(false);
  });
});
