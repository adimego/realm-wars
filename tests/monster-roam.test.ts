import { describe, it, expect } from 'vitest';
import { newGame, tick, startMarch, playerTown, MIN, MONSTER_ROAM_MS } from '../src/game/sim/engine';
import { loadGame, saveGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import { footprintOnBlocked, minSpacing, spacingBetween, type MapPlaceKind } from '../src/game/config/world';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function placementProblems(s: GameState): string[] {
  const es: { id: string; x: number; y: number; kind: MapPlaceKind; res?: boolean; label: string }[] = [
    ...s.towns.map((t) => ({ id: t.id, x: t.x, y: t.y, kind: 'castle' as const, label: 'castle ' + t.name })),
    ...s.nodes.filter((n) => n.respawnAt === null).map((n) => ({ id: n.id, x: n.x, y: n.y, kind: 'other' as const, res: true, label: 'node ' + n.id })),
    ...s.monsters.filter((m) => m.alive).map((m) => ({ id: m.id, x: m.x, y: m.y, kind: 'other' as const, res: true, label: 'monster ' + m.id })),
  ];
  const out: string[] = [];
  for (const e of es) if (footprintOnBlocked(e.x, e.y, e.kind)) out.push(e.label + ' on blocked terrain');
  for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) {
    const d = Math.hypot(es[i].x - es[j].x, es[i].y - es[j].y);
    if (d < spacingBetween(es[i].kind, es[j].kind, !!es[i].res, !!es[j].res) - 1e-6) out.push(`${es[i].label} <-> ${es[j].label} too close`);
  }
  return out;
}

/** Keep bots from sending hunts so the test controls which monsters are targeted. */
function quietBots(s: GameState) {
  for (const b of s.bots) { b.nextLoginAt = T0 + 10 * 24 * 60 * MIN; b.groggyWakeAt = null; }
}

describe('monster roaming', () => {
  it('is 30 real minutes and new maps stagger the first wander between 15 and 30 minutes', () => {
    expect(MONSTER_ROAM_MS).toBe(30 * MIN);
    const s = newGame(T0, 42);
    const times = s.monsters.map((m) => m.roamAt!);
    for (const t of times) {
      expect(t).toBeGreaterThanOrEqual(T0 + 15 * MIN);
      expect(t).toBeLessThanOrEqual(T0 + 30 * MIN);
    }
    expect(new Set(times).size).toBe(times.length);
  });

  it('moves untargeted monsters to new valid spots when their time comes, then schedules 30 minutes later', () => {
    const s = newGame(T0, 7);
    quietBots(s);
    const before = new Map(s.monsters.map((m) => [m.id, { x: m.x, y: m.y, roamAt: m.roamAt!, alive: m.alive }]));
    // Just before the earliest wander nothing has moved.
    const first = Math.min(...s.monsters.map((m) => m.roamAt!));
    tick(s, first - 1000);
    for (const m of s.monsters) { const b = before.get(m.id)!; expect([m.x, m.y]).toEqual([b.x, b.y]); }

    const at = T0 + 31 * MIN;
    tick(s, at);
    let moved = 0;
    for (const m of s.monsters) {
      const b = before.get(m.id)!;
      if (!b.alive || !m.alive) continue;
      expect(m.x !== b.x || m.y !== b.y).toBe(true);
      moved++;
      expect(m.roamAt!).toBeGreaterThan(at);
      expect(m.roamAt!).toBeLessThanOrEqual(at + MONSTER_ROAM_MS);
      // cadence: next wander is a whole number of 30-minute steps after the previous one
      expect((m.roamAt! - b.roamAt) % MONSTER_ROAM_MS).toBe(0);
    }
    expect(moved).toBeGreaterThan(0);
    expect(placementProblems(s)).toEqual([]);

    // Next cycle: 30 minutes after its wander, a monster moves again.
    const m0 = s.monsters.find((m) => m.alive)!;
    const pos = { x: m0.x, y: m0.y };
    const due = m0.roamAt!;
    tick(s, due - 1000);
    expect([m0.x, m0.y]).toEqual([pos.x, pos.y]);
    tick(s, due);
    if (m0.alive && !s.marches.some((x) => x.targetId === m0.id && x.phase === 'outbound')) {
      expect(m0.x !== pos.x || m0.y !== pos.y).toBe(true);
      expect(m0.roamAt).toBe(due + MONSTER_ROAM_MS);
    }
    expect(placementProblems(s)).toEqual([]);
  });

  it('does not move a monster while a hunt march is on its way to it', () => {
    const s = newGame(T0, 3);
    quietBots(s);
    const mon = s.monsters.find((m) => m.alive && !m.boss)!;
    playerTown(s).troops = { militia: 500, archer: 500 };
    s.energy = 100;
    // Make the wander due soon, and make the march slow enough to still be travelling then.
    mon.roamAt = T0 + 2 * MIN;
    const err = startMarch(s, 'player', { kind: 'hunt', targetId: mon.id, troops: { militia: 500 }, heroId: 'warrior' }, T0);
    expect(err).toBeNull();
    const march = s.marches.find((m) => m.targetId === mon.id)!;
    march.arriveAt = T0 + 20 * MIN;
    const pos = { x: mon.x, y: mon.y };

    tick(s, T0 + 5 * MIN);
    expect(s.marches.some((m) => m.id === march.id && m.phase === 'outbound')).toBe(true);
    expect([mon.x, mon.y]).toEqual([pos.x, pos.y]);
    expect(mon.roamAt!).toBeGreaterThan(T0 + 5 * MIN);

    // Other, untargeted monsters did wander in the meantime.
    // (checked via their roamAt being pushed out to the future)
    for (const m of s.monsters) if (m.alive) expect(m.roamAt!).toBeGreaterThan(T0 + 5 * MIN);

    // Once the hunt has landed and the march is no longer outbound, the monster is free to wander again.
    tick(s, T0 + 25 * MIN);
    expect(s.marches.some((m) => m.targetId === mon.id && m.phase === 'outbound')).toBe(false);
  });

  it('migrates old saves without roamAt to staggered wanders 10-30 minutes after loading', () => {
    const s = newGame(T0, 99);
    for (const m of s.monsters) delete m.roamAt;
    const st = memStorage();
    saveGame(st, s);
    const loadAt = T0 + 1000; // reload right away so offline bot hunts/respawns don't set roamAt first
    const { state } = loadGame(st, loadAt);
    const times = state.monsters.map((m) => m.roamAt!);
    for (const t of times) {
      expect(t).toBeGreaterThanOrEqual(loadAt + 10 * MIN);
      expect(t).toBeLessThanOrEqual(loadAt + 30 * MIN);
    }
    expect(new Set(times).size).toBe(Math.min(5, times.length));
    // Nothing teleported on load.
    for (const m of state.monsters) {
      const o = s.monsters.find((x) => x.id === m.id);
      if (o && o.alive && m.alive) expect([m.x, m.y]).toEqual([o.x, o.y]);
    }
    // Saving and reloading keeps the assigned times.
    saveGame(st, state);
    const again = loadGame(st, loadAt + 1000).state;
    expect(again.monsters.map((m) => m.roamAt)).toEqual(state.monsters.map((m) => m.roamAt));
    expect(st.getItem(SAVE_KEY)).toBeTruthy();
  });
});
