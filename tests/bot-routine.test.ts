
import { describe, it, expect } from 'vitest';
import { newGame, playerTown, townOf, tick, botIsAsleep, upgradeBuilding, trainTroops } from '../src/game/sim/engine';
import { createMultiplayerWorld, joinMultiplayerWorld, migrateMultiplayerWorld, projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, tickMultiplayerWorld } from '../src/game/sim/multiplayer';
import { powerTotals } from '../src/game/sim/power';
import { loadGame, saveGame } from '../src/game/save/save';
import {
  botRoutineStatus, migrateBotRoutines, personaFor, PERSONA_ACTIVITY, workBreakCheck,
  chooseBotSession, setHumanPresence, humanAbsence, targetPresenceAllowed, botPace,
  humanMedian, routineAllowsAttack, recordRoutineAttack, routineAllowsGrowth,
} from '../src/game/sim/botRoutine';
import type { GameState } from '../src/game/sim/types';

const MIN = 60_000, HOUR = 60 * MIN;
const T0 = Date.parse('2026-06-01T18:00:00-04:00'); // Monday evening, Eastern time

function solo(): GameState {
  const s = newGame(T0, 5);
  s.tutorial.active = false;
  return s;
}
function storage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}
function strip(s: GameState) {
  for (const b of s.bots) delete b.routine;
  delete s.botRoutineV1;
  delete s.botHumanPresence;
}

describe('hidden daily routines', () => {
  it('assigns stable mixed personas and varied schedules', () => {
    const s = solo();
    const counts = { casual: 0, regular: 0, dedicated: 0 };
    for (const b of s.bots) {
      const r = b.routine!;
      counts[r.persona]++;
      expect(r.persona).toBe(personaFor(s.seed, b.id));
      expect(r.sleepHours).toBeGreaterThanOrEqual(7);
      expect(r.sleepHours).toBeLessThanOrEqual(8);
      expect(r.workHours).toBeGreaterThanOrEqual(8);
      expect(r.workHours).toBeLessThanOrEqual(9);
    }
    const n = s.bots.length;
    expect(Math.abs(counts.casual / n - 0.6)).toBeLessThan(0.03);
    expect(Math.abs(counts.regular / n - 0.3)).toBeLessThan(0.03);
    expect(Math.abs(counts.dedicated / n - 0.1)).toBeLessThan(0.03);
    expect(new Set(s.bots.map((b) => b.routine!.sleepStart)).size).toBeGreaterThan(10);
    expect(PERSONA_ACTIVITY.casual.interval[0]).toBeGreaterThan(PERSONA_ACTIVITY.regular.interval[0]);
    expect(PERSONA_ACTIVITY.regular.interval[0]).toBeGreaterThan(PERSONA_ACTIVITY.dedicated.interval[0]);
  });

  it('sleeps at night, works on weekdays and occasionally takes a whole day off', () => {
    const s = solo();
    let offline = 0, breaks = 0, weekendFree = 0;
    for (const b of s.bots) {
      const r = b.routine!;
      const monday = (h: number) => new Date(2026, 5, 1, 0, 0).getTime() + h * HOUR;
      const saturday = (h: number) => new Date(2026, 5, 6, 0, 0).getTime() + h * HOUR;
      expect(botRoutineStatus(b, monday(1))).toBe('sleep');
      expect(['work', 'offline']).toContain(botRoutineStatus(b, monday(r.workStart + 1)));
      expect(botRoutineStatus(b, saturday(r.workStart + 1))).not.toBe('work');
      if (botRoutineStatus(b, saturday(15.8)) === 'free') weekendFree++;
      for (let d = 0; d < 28; d++) {
        const day = new Date(2026, 5, 1 + d).getTime();
        const at = (h: number) => {
          const x = new Date(day);
          x.setHours(0, Math.round(h * 60), 0, 0);
          return x.getTime();
        };
        if (botRoutineStatus(b, at(18)) === 'offline') {
          offline++;
          expect(botRoutineStatus(b, at(12))).toBe('offline');
          expect(botIsAsleep(b, at(18))).toBe(true);
        }
        if (workBreakCheck(b, at(r.workStart + 4.3))) breaks++;
      }
    }
    expect(offline).toBeGreaterThan(0);
    expect(offline).toBeLessThan(s.bots.length * 28 * 0.2);
    expect(breaks).toBeGreaterThan(0);
    expect(weekendFree).toBeGreaterThan(0);
  });

  it('mixes idle, collecting, short and full sessions without constant attacks', () => {
    const s = solo();
    const b = s.bots.find((x) => x.routine!.persona === 'casual')!;
    const sessions = new Set<string>();
    let attacks = 0;
    for (let i = 0; i < 200; i++) {
      const now = T0 + i * 24 * HOUR;
      sessions.add(chooseBotSession(s, b, now));
      if ((b.routine!.attackUntil ?? 0) >= now) attacks++;
    }
    expect([...sessions].sort()).toEqual(['full', 'idle', 'short', 'social']);
    expect(attacks).toBeGreaterThan(0);
    expect(attacks).toBeLessThan(160);
  });

  it('migrates existing Solo and Multiplayer worlds once without resetting progress', () => {
    const s = solo();
    const expected = s.bots.map((b) => ({ ...b.routine! }));
    const bt = townOf(s, s.bots[0].id)!;
    bt.buildings.castle = 7;
    strip(s);
    const before = JSON.stringify(s.towns);
    expect(migrateBotRoutines(s)).toBe(s.bots.length);
    expect(JSON.stringify(s.towns)).toBe(before);
    expect(s.bots.map((b) => b.routine)).toEqual(expected);
    expect(migrateBotRoutines(s)).toBe(0);

    const w = createMultiplayerWorld(5, T0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'One', now: T0 });
    joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Two', now: T0 });
    strip(w.state);
    const positions = w.state.towns.map((t) => [t.id, t.x, t.y, t.buildings.castle]);
    migrateMultiplayerWorld(w, T0);
    expect(w.state.bots.every((b) => !!b.routine)).toBe(true);
    expect(w.state.towns.map((t) => [t.id, t.x, t.y, t.buildings.castle])).toEqual(positions);

    const a = w.players.u1.ownerKey, b = w.players.u2.ownerKey;
    setHumanPresence(w.state, a, T0, true);
    setHumanPresence(w.state, b, T0, false);
    tickMultiplayerWorld(w, 60);
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(restored, restored.state.lastTick);
    expect(restored.state.botHumanPresence?.find((p) => p.owner === a)?.online).toBe(true);
    expect(restored.state.botHumanPresence?.find((p) => p.owner === b)?.online).toBe(false);
    expect(restored.state.bots.map((x) => x.routine?.persona)).toEqual(w.state.bots.map((x) => x.routine?.persona));

    for (const viewer of ['u1', 'u2']) {
      const view = JSON.stringify(projectStateForPlayer(w, viewer));
      expect(view).not.toContain('botHumanPresence');
      expect(view).not.toContain('botRoutineV1');
      expect(view).not.toContain('"routine"');
    }
  });

  it('rarely, but not never, selects a human who has been away for six hours', () => {
    const s = solo();
    const p = playerTown(s);
    const other = townOf(s, s.bots[1].id)!;
    setHumanPresence(s, 'player', T0, false);
    expect(humanAbsence(s, 'player', T0 + 6 * HOUR - 1)).toBe(1);
    expect(humanAbsence(s, 'player', T0 + 6 * HOUR)).toBe(2);

    let away = 0, recent = 0;
    for (const b of s.bots) {
      if (targetPresenceAllowed(s, b, p.id, T0 + 7 * HOUR)) away++;
      if (targetPresenceAllowed(s, b, p.id, T0 + HOUR)) recent++;
      expect(targetPresenceAllowed(s, b, other.id, T0 + 7 * HOUR)).toBe(true);
    }
    expect(away).toBeLessThan(s.bots.length * 0.15);
    expect(away).toBeLessThan(recent);

    let later = 0;
    for (let i = 0; i < 30; i++) for (const b of s.bots) {
      if (targetPresenceAllowed(s, b, p.id, T0 + 8 * HOUR + i * 2 * HOUR)) later++;
    }
    expect(later).toBeGreaterThan(0);

    setHumanPresence(s, 'player', T0 + 7 * HOUR, true);
    expect(s.bots.every((b) => targetPresenceAllowed(s, b, p.id, T0 + 7 * HOUR))).toBe(true);
  });

  it('treats Solo offline catch-up as time away and marks the owner online after loading', () => {
    const s = solo();
    for (const b of s.bots) b.nextLoginAt = T0 + 100 * HOUR;
    const st = storage();
    setHumanPresence(s, 'player', T0, false);
    saveGame(st, s);
    const loaded = loadGame(st, T0 + 8 * HOUR).state;
    const p = loaded.botHumanPresence!.find((x) => x.owner === 'player')!;
    expect(p.online).toBe(true);
    expect(p.seenAt).toBe(loaded.lastTick);
  });

  it('limits repeated attacks without restricting human marches', () => {
    const s = solo();
    const b = s.bots.find((x) => botRoutineStatus(x, T0) === 'free')!;
    const target = townOf(s, s.bots.find((x) => x.id !== b.id)!.id)!;
    expect(routineAllowsAttack(s, b.id, target.id, T0)).toBe(false);
    b.routine!.attackUntil = T0 + 45 * MIN;
    expect(routineAllowsAttack(s, b.id, target.id, T0)).toBe(true);
    recordRoutineAttack(s, b.id, T0);
    if ((b.routine!.sessionAttacks ?? 0) > 0) {
      expect(routineAllowsAttack(s, b.id, target.id, T0)).toBe(true);
      recordRoutineAttack(s, b.id, T0);
    }
    expect(routineAllowsAttack(s, b.id, target.id, T0)).toBe(false);
    expect(routineAllowsAttack(s, 'player', target.id, T0)).toBe(true);
  });

  it('moderately slows bots well ahead of the human median and never takes progress away', () => {
    const s = solo();
    const b = s.bots[0];
    const t = townOf(s, b.id)!;
    const p = playerTown(s);
    t.resources = { food: 1e7, wood: 1e7, stone: 1e7, gold: 1e7 };
    p.buildings.castle = 8;
    t.buildings.castle = 9;
    p.troops = { militia: 1000, archer: 0 };
    t.troops = { militia: 1000, archer: 0 };
    s.lastTick += 1;
    const before = powerTotals(s);
    expect(before.get(b.id)! / humanMedian(s)!.power).toBeLessThan(3);
    expect(botPace(s, b.id)).toEqual({ power: false, castle: false });
    t.troops = { militia: 3500, archer: 0 };
    const high = 3500;
    s.lastTick += 1;
    expect(powerTotals(s).get(b.id)! / humanMedian(s)!.power).toBeGreaterThan(3);
    expect(botPace(s, b.id)).toEqual({ power: true, castle: false });

    let allowed = 0;
    for (let i = 0; i < 100; i++) {
      s.lastTick += MIN;
      if (routineAllowsGrowth(s, b.id)) allowed++;
      else {
        expect(upgradeBuilding(s, b.id, 'farm', s.lastTick)).not.toBeNull();
        expect(trainTroops(s, b.id, 'militia', 5, s.lastTick)).not.toBeNull();
        }
    }
    expect(allowed).toBeGreaterThan(40);
    expect(allowed).toBeLessThan(85);
    expect(t.buildings.castle).toBe(9);
    expect(t.troops.militia).toBe(high);

    t.troops = { militia: 10, archer: 0 };
    t.buildings.castle = 12;
    s.lastTick += 1;
    expect(botPace(s, b.id)).toEqual({ power: false, castle: false });
    t.buildings.castle = 13;
    s.lastTick += 1;
    expect(botPace(s, b.id)).toEqual({ power: false, castle: true });
    expect(routineAllowsGrowth(s, 'player', true)).toBe(true);

    const w = createMultiplayerWorld(8, T0);
    for (const id of ['u1', 'u2', 'u3']) joinMultiplayerWorld(w, { userId: id, lordName: id, now: T0 });
    [3, 5, 12].forEach((level, i) => {
      w.state.towns.find((x) => x.id === w.players['u' + (i + 1)].townId)!.buildings.castle = level;
    });
    expect(humanMedian(w.state)!.castle).toBe(5);
  });

  it('runs daily sessions in both modes', () => {
    const s = solo();
    tick(s, T0 + 2 * HOUR);
    expect(s.bots.some((b) => (b.routine!.visits ?? 0) > 0)).toBe(true);
    const w = createMultiplayerWorld(5, T0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'One', now: T0 });
    tickMultiplayerWorld(w, 2 * 3600);
    expect(w.state.bots.some((b) => (b.routine!.visits ?? 0) > 0)).toBe(true);
  }, 60_000);
});
