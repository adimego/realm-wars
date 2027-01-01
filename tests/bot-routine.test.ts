
import { describe, it, expect } from 'vitest';
import { newGame, playerTown, townOf, tick, botIsAsleep, upgradeBuilding, trainTroops } from '../src/game/sim/engine';
import { createMultiplayerWorld, joinMultiplayerWorld, migrateMultiplayerWorld, projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, tickMultiplayerWorld } from '../src/game/sim/multiplayer';
import { powerTotals } from '../src/game/sim/power';
import { loadGame, saveGame } from '../src/game/save/save';
import {
  botRoutineStatus, migrateBotRoutines, personaFor, PERSONA_ACTIVITY, workBreakCheck,
  chooseBotSession, setHumanPresence, humanAbsence, targetPresenceAllowed, botPace,
  humanMedian, routineAllowsAttack, recordRoutineAttack, routineAllowsGrowth,
  isUSHoliday, routineDayOff, routineIsSleeping, beginQuickSession, requestRoutineQuickLogin,
  routineQuickDue, routineCanHelpAlliance, withRoutineQuickAction, allianceRoutineOffset,
  allianceRallyEvening, routineRallyTimeAllowed, recordRoutineRallyTime, finishRoutineLogin, nextRoutineLogin,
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
      expect(r.workHours).toBeGreaterThanOrEqual(r.job === 'part-time' ? 4 : r.job === 'flexible' ? 6 : 8);
      expect(r.workHours).toBeLessThanOrEqual(r.job === 'part-time' ? 6 : 9);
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
      r.timeZone = 'America/New_York';
      const atDay = (d: number) => (h: number) => Date.parse('2026-06-01T00:00:00-04:00') + d * 24 * HOUR + (h - (r.timeOffset ?? 0)) * HOUR;
      const monday = atDay(0), saturday = atDay(5);
      expect(botRoutineStatus(b, monday(1))).toBe('sleep');
      if (r.weekdayOff === 1) expect(botRoutineStatus(b, monday(r.workStart + 1))).not.toBe('work');
      else expect(['work', 'offline']).toContain(botRoutineStatus(b, monday(r.workStart + 1)));
      if (r.weekdayOff !== undefined) expect(['work', 'offline']).toContain(botRoutineStatus(b, saturday(r.workStart + 1)));
      else expect(botRoutineStatus(b, saturday(r.workStart + 1))).not.toBe('work');
      if (botRoutineStatus(b, saturday(15.8)) === 'free') weekendFree++;
      for (let d = 0; d < 28; d++) {
        const at = atDay(d);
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

  it('mixes jobs, Saturday workers and holidays', () => {
    const s = solo();
    const n = s.bots.length;
    const part = s.bots.filter((b) => b.routine!.job !== 'full-time').length;
    expect(part / n).toBeCloseTo(0.2, 1);
    const sat = s.bots.filter((b) => b.routine!.weekdayOff !== undefined);
    expect(sat.length / n).toBeGreaterThanOrEqual(0.3);
    expect(sat.length / n).toBeLessThanOrEqual(0.35);
    for (const b of s.bots) {
      const r = b.routine!;
      r.timeZone = 'America/New_York';
      expect(r.lunchStart).toBeGreaterThanOrEqual(11.5);
      expect(r.lunchStart! + 0.5).toBeLessThanOrEqual(13.5);
      for (let d = 0; d < 7; d++) {
        const now = Date.parse('2026-06-01T12:00:00-04:00') + d * 24 * HOUR - r.timeOffset! * HOUR;
        const day = (d + 1) % 7;
        const expected = day === 0 || (r.weekdayOff !== undefined ? day === r.weekdayOff : day === 6);
        expect(routineDayOff(r, now)).toBe(expected);
      }
    }
    const federal = [
      '2026-01-01', '2026-01-19', '2026-02-16', '2026-05-25', '2026-06-19', '2026-07-03',
      '2026-07-04', '2026-09-07', '2026-10-12', '2026-11-11', '2026-11-26',
      '2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01',
    ];
    const r = s.bots[0].routine!;
    for (const date of federal) {
      const [y, m, d] = date.split('-').map(Number);
      expect(isUSHoliday(y, m - 1, d)).toBe(true);
      expect(routineDayOff(r, Date.parse(date + 'T12:00:00-05:00'))).toBe(true);
    }
    expect(isUSHoliday(2026, 5, 2)).toBe(false);
  });

  it('shifts sleep, work, weekends and holidays into each assigned time zone', () => {
    const w = createMultiplayerWorld(5, T0);
    const s = w.state;
    const n = s.bots.length;
    const share = (test: (offset: number) => boolean) => s.bots.filter((b) => test(b.routine!.timeOffset!)).length / n;
    expect(Math.abs(share((o) => o !== 0) - 0.2)).toBeLessThan(0.03);
    expect(Math.abs(share((o) => o === -1) - 0.08)).toBeLessThan(0.025);
    expect(Math.abs(share((o) => o === -3) - 0.07)).toBeLessThan(0.025);
    expect(Math.abs(share((o) => o === 5 || o === 6) - 0.05)).toBeLessThan(0.025);
    for (const offset of [0, -1, -3, 5, 6]) {
      const b = s.bots.find((x) => x.routine!.timeOffset === offset)!;
      expect(b).toBeDefined();
      const r = b.routine!;
      const base = structuredClone(b);
      base.routine!.timeOffset = 0;
      const shift = offset * HOUR;
      for (const start of ['2026-06-05T00:00:00-04:00', '2026-06-18T00:00:00-04:00', '2026-12-23T00:00:00-05:00']) {
        for (let h = 0; h < 72; h += 1) {
          const local = Date.parse(start) + h * HOUR;
          expect(botRoutineStatus(b, local - shift)).toBe(botRoutineStatus(base, local));
          expect(routineIsSleeping(r, local - shift)).toBe(routineIsSleeping(base.routine!, local));
          expect(routineDayOff(r, local - shift)).toBe(routineDayOff(base.routine!, local));
          expect(workBreakCheck(b, local - shift)).toBe(workBreakCheck(base, local));
        }
      }
      expect(routineDayOff(r, Date.parse('2026-06-05T23:30:00-04:00') - shift)).toBe(routineDayOff(base.routine!, Date.parse('2026-06-05T23:30:00-04:00')));
      expect(routineDayOff(r, Date.parse('2026-06-06T00:10:00-04:00') - shift)).toBe(r.weekdayOff === undefined);
      expect(routineDayOff(r, Date.parse('2026-06-19T00:10:00-04:00') - shift)).toBe(true);
    }
  });

  it('upgrades previous routines deterministically in Solo and Multiplayer', () => {
    const first = solo();
    const w = createMultiplayerWorld(5, T0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'One', now: T0 });
    for (const s of [first, w.state]) {
      const fields = ['scheduleVersion', 'timeOffset', 'job', 'weekdayOff', 'lunchStart', 'mainAt', 'quickAt', 'quickResponse'] as const;
      const fresh = s.bots.map((b) => ({ ...b.routine! }));
      for (const [i, b] of s.bots.entries()) {
        const r = b.routine! as unknown as Record<string, unknown>;
        for (const f of fields) delete r[f];
        r.workStart = 8;
        r.workHours = 8.5;
        r.visits = i + 3;
        r.attackCount = 2;
        b.nextLoginAt = T0 + 90 * MIN;
      }
      const before = s.bots.map((b) => ({ persona: b.routine!.persona, sleepStart: b.routine!.sleepStart, sleepHours: b.routine!.sleepHours, visits: b.routine!.visits }));
      const towns = JSON.stringify(s.towns);
      if (s === first) migrateBotRoutines(s);
      else migrateMultiplayerWorld(w, T0);
      expect(JSON.stringify(s.towns)).toBe(towns);
      s.bots.forEach((b, i) => {
        const r = b.routine!;
        expect(r.scheduleVersion).toBe(2);
        expect({ persona: r.persona, sleepStart: r.sleepStart, sleepHours: r.sleepHours, visits: r.visits }).toEqual(before[i]);
        expect(r.attackCount).toBe(2);
        for (const f of ['timeOffset', 'job', 'weekdayOff', 'lunchStart'] as const) expect(r[f]).toEqual(fresh[i][f]);
        expect(r.mainAt).toBe(T0 + 90 * MIN);
        expect(b.nextLoginAt).toBeLessThanOrEqual(T0 + 90 * MIN);
      });
      const saved = JSON.stringify(s.bots.map((b) => b.routine));
      expect(migrateBotRoutines(s)).toBe(0);
      expect(JSON.stringify(s.bots.map((b) => b.routine))).toBe(saved);
    }
    w.state.botRallyTimes = { evening: 3, other: 1 };
    expect(JSON.stringify(projectStateForPlayer(w, 'u1'))).not.toContain('botRallyTimes');
  });

  it('uses short check-ins during work, busy time and alliance activity', () => {
    const s = solo();
    const b = s.bots[0];
    const r = b.routine!;
    r.timeZone = 'America/New_York';
    r.timeOffset = 0;
    r.job = 'full-time';
    delete r.weekdayOff;
    r.workStart = 8; r.workHours = 9;
    let work = 0;
    for (let d = 0; d < 5; d++) {
      const t = Date.parse('2026-06-01T08:30:00-04:00') + d * 24 * HOUR;
      if (botRoutineStatus(b, t) === 'work') { work = t; break; }
    }
    expect(work).toBeGreaterThan(0);
    r.mainAt = T0 + 24 * HOUR;
    const lunch = work + (r.lunchStart! - 8.5 + 0.1) * HOUR;
    r.quickAt = work;
    b.nextLoginAt = work;
    expect(routineQuickDue(s, b, work)).toBe(true);
    expect(beginQuickSession(b, work)).toBe(true);
    expect(r.session).toBe('quick');
    expect(r.sessionMinutes).toBeGreaterThanOrEqual(2);
    expect(r.sessionMinutes).toBeLessThanOrEqual(3);
    expect(r.mainAt).toBe(T0 + 24 * HOUR);

    const other = townOf(s, s.bots[1].id)!;
    const free = work + (18 - 8.5) * HOUR;
    r.attackUntil = free + 3 * HOUR;
    withRoutineQuickAction(b, () => {
      expect(routineCanHelpAlliance(b, work)).toBe(true);
      expect(routineAllowsAttack(s, b.id, other.id, free)).toBe(false);
      expect(routineAllowsGrowth(s, b.id)).toBe(false);
    });
    expect(routineCanHelpAlliance(b, work)).toBe(false);

    const busy = free;
    let busyAt = 0;
    for (let m = 0; m < 180; m += 5) if (botRoutineStatus(b, busy + m * MIN) === 'busy') { busyAt = busy + m * MIN; break; }
    expect(busyAt).toBeGreaterThan(0);
    r.mainAt = busyAt + 5 * HOUR;
    expect(beginQuickSession(b, busyAt)).toBe(true);
    expect(beginQuickSession(b, work - 7 * HOUR)).toBe(false);

    let responded = 0;
    for (let i = 0; i < 20; i++) {
      r.mainAt = lunch + 5 * HOUR;
      r.quickAt = lunch + 4 * HOUR;
      b.nextLoginAt = r.quickAt;
      delete r.lastAllianceResponse;
      const now = lunch + i * MIN;
      if (requestRoutineQuickLogin(b, now)) {
        responded++;
        expect(b.nextLoginAt).toBeGreaterThan(now);
        expect(b.nextLoginAt - now).toBeLessThanOrEqual(MIN);
        expect(routineQuickDue(s, b, b.nextLoginAt)).toBe(true);
        expect(beginQuickSession(b, b.nextLoginAt)).toBe(true);
      }
    }
    expect(responded).toBeGreaterThan(0);
    expect(requestRoutineQuickLogin(b, work - 7 * HOUR)).toBe(false);
  });

  it('checks in more often during work and on days off, especially for dedicated lords', () => {
    const s = solo();
    const counts: Record<string, number> = {};
    for (const persona of ['casual', 'regular', 'dedicated'] as const) {
      const b = structuredClone(s.bots[0]);
      const r = b.routine!;
      Object.assign(r, { persona, timeZone: 'America/New_York', timeOffset: 0, job: 'full-time', workStart: 8, workHours: 9 });
      delete r.weekdayOff;
      let work = 0, lunch = 0;
      for (let week = 0; week < 30; week++) for (let d = 0; d < 5; d++) {
        const midnight = Date.parse('2026-09-07T00:00:00-04:00') + (week * 7 + d + 1) * 24 * HOUR;
        for (const h of [10.1, r.lunchStart! + 0.1, 15.35]) {
          delete r.lastWorkCheck;
          if (workBreakCheck(b, midnight + h * HOUR)) {
            work++;
            if (h === r.lunchStart! + 0.1) lunch++;
          }
        }
      }
      expect(lunch).toBeGreaterThan(0);
      counts[persona] = work;
    }
    expect(counts.casual).toBeLessThan(counts.regular);
    expect(counts.regular).toBeLessThan(counts.dedicated);

    const samples: Record<string, number> = { weekday: 0, weekend: 0, holiday: 0, dayOff: 0 };
    for (const original of s.bots) {
      const b = structuredClone(original);
      const r = b.routine!;
      r.timeZone = 'America/New_York'; r.timeOffset = 0;
      r.session = 'full'; r.followUp = false; r.job = 'full-time';
      delete r.weekdayOff;
      // Free time before a full-time working day.
      const hour = 7.5 * HOUR;
      const day = (date: string) => Date.parse(date + 'T00:00:00-04:00') + hour;
      for (const [name, date] of [['weekday', '2026-06-02'], ['weekend', '2026-06-06'], ['holiday', '2026-06-19'], ['dayOff', '2026-06-02']]) {
        const now = day(date);
        if (name === 'dayOff') r.weekdayOff = 2;
        const next = nextRoutineLogin(b, now);
        samples[name] += next - now;
      }
    }
    expect(samples.weekend).toBeLessThan(samples.weekday);
    expect(samples.holiday).toBeLessThan(samples.weekday);
    expect(samples.dayOff).toBeLessThan(samples.weekend);
    const b = s.bots[0];
    const now = Date.parse('2026-06-02T19:00:00-04:00');
    delete b.routine!.surpriseAt;
    b.routine!.quickAt = now + 10 * MIN;
    expect(finishRoutineLogin(b, now, now + 50 * MIN)).toBe(now + 10 * MIN);
    expect(b.routine!.mainAt).toBe(now + 50 * MIN);
  });

  it('starts most alliance rallies during the alliance local evening', () => {
    const w = createMultiplayerWorld(5, T0);
    const s = w.state;
    const pacific = s.bots.filter((b) => b.routine!.timeOffset === -3);
    const leader = pacific[0];
    const members = pacific.slice(1, 4).map((b) => b.id);
    expect(allianceRoutineOffset(s, leader.id, members)).toBe(-3);
    const eastern = s.bots.filter((b) => b.routine!.timeOffset === 0).slice(0, 5).map((b) => b.id);
    expect(allianceRoutineOffset(s, leader.id, eastern)).toBe(0);

    const at = (h: number) => Date.parse('2026-06-02T00:00:00-04:00') + (h + 3) * HOUR;
    expect(allianceRallyEvening(s, leader.id, at(17.99), -3)).toBe(false);
    expect(allianceRallyEvening(s, leader.id, at(18), -3)).toBe(true);
    expect(allianceRallyEvening(s, leader.id, at(21.99), -3)).toBe(true);
    expect(allianceRallyEvening(s, leader.id, at(22), -3)).toBe(false);
    for (let i = 0; i < 400; i++) {
      for (const h of [9, 13, 18, 20]) {
        const now = at(h) + i * 24 * HOUR;
        leader.routine!.sessionAt = now;
        if (routineRallyTimeAllowed(s, leader.id, now, members)) recordRoutineRallyTime(s, leader.id, now, members);
      }
    }
    const c = s.botRallyTimes!;
    expect(c.other).toBeGreaterThan(0);
    expect(c.evening / (c.evening + c.other)).toBeGreaterThanOrEqual(0.7);
    expect(c.other / (c.evening + c.other)).toBeLessThanOrEqual(0.15);
    expect(routineRallyTimeAllowed(s, 'player', at(9), members)).toBe(true);
  });
});
