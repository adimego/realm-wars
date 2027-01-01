import { describe, it, expect } from 'vitest';
import { newGame, tick, townOf } from '../src/game/sim/engine';
import { createMultiplayerWorld, joinMultiplayerWorld, migrateMultiplayerWorld, projectStateForPlayer } from '../src/game/sim/multiplayer';
import {
  botRoutineStatus, migrateBotRoutines, routineRallyTimeAllowed, withRoutineRally, isSurpriseHour,
  isSurpriseRally, requestRoutineQuickLogin, beginQuickSession, routineAllowsAttack,
} from '../src/game/sim/botRoutine';
import { diplomacyStartRallyTurn, ensureDiplomacy, diplomacyProcess } from '../src/game/sim/diplomacy';
import { GRAND_PALACE_ID, allianceKeyOf } from '../src/game/sim/kingdom';
import { giveAlliance } from './rulesFixture';

const MIN = 60_000, HOUR = 60 * MIN;
const at = (h: number, day = 2) => Date.parse('2026-06-01T00:00:00-04:00') + (day - 1) * 24 * HOUR + h * HOUR;

function eastern(h: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(h));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return (get('hour') % 24) + get('minute') / 60;
}

describe('hidden tactician lords', () => {
  it('assigns a stable minority weighted toward dedicated lords', () => {
    let total = 0, tacticians = 0;
    const by = { casual: [0, 0], regular: [0, 0], dedicated: [0, 0] };
    for (let seed = 1; seed <= 5; seed++) {
      const s = newGame(at(12), seed);
      const again = newGame(at(12), seed);
      expect(s.bots.map((b) => b.routine!.tactician)).toEqual(again.bots.map((b) => b.routine!.tactician));
      for (const b of s.bots) {
        total++;
        by[b.routine!.persona][1]++;
        if (b.routine!.tactician) { tacticians++; by[b.routine!.persona][0]++; }
      }
    }
    expect(tacticians / total).toBeGreaterThanOrEqual(0.1);
    expect(tacticians / total).toBeLessThanOrEqual(0.15);
    expect(by.dedicated[0] / by.dedicated[1]).toBeGreaterThan(by.regular[0] / by.regular[1]);
    expect(by.regular[0] / by.regular[1]).toBeGreaterThan(by.casual[0] / by.casual[1]);
  });

  it('migrates existing Solo and Multiplayer routines and schedules irregular surprise checks', () => {
    const s = newGame(at(12), 5);
    const w = createMultiplayerWorld(5, at(12));
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'One', now: at(12) });
    for (const state of [s, w.state]) {
      const expected = state.bots.map((b) => b.routine!.tactician);
      for (const b of state.bots) {
        const r = b.routine!;
        b.nextLoginAt = Math.min(r.mainAt ?? Infinity, r.quickAt ?? Infinity);
        delete r.tactician; delete r.surpriseAt; delete r.surprises;
      }
      const before = state.bots.map((b) => [b.routine!.persona, b.routine!.timeOffset, b.routine!.sleepStart, b.routine!.mainAt]);
      const towns = JSON.stringify(state.towns);
      if (state === s) migrateBotRoutines(s); else migrateMultiplayerWorld(w, at(12));
      expect(JSON.stringify(state.towns)).toBe(towns);
      expect(state.bots.map((b) => b.routine!.tactician)).toEqual(expected);
      expect(state.bots.map((b) => [b.routine!.persona, b.routine!.timeOffset, b.routine!.sleepStart, b.routine!.mainAt])).toEqual(before);
      for (const b of state.bots) {
        const r = b.routine!;
        r.timeZone = 'America/New_York';
        if (r.tactician) {
          expect(r.surpriseAt).toBeGreaterThan(state.lastTick);
          expect(b.nextLoginAt).toBeLessThanOrEqual(r.surpriseAt!);
        } else expect(r.surpriseAt).toBeUndefined();
      }
      expect(migrateBotRoutines(state)).toBe(0);
    }
    const view = JSON.stringify(projectStateForPlayer(w, 'u1'));
    expect(view).not.toContain('tactician');
    expect(view).not.toContain('surpriseAt');
    expect(view).not.toContain('botRallyTimes');
  });

  it('only lets tacticians surprise in the morning, at lunch or late at night', () => {
    const w = createMultiplayerWorld(5, at(12));
    const s = w.state;
    const b = s.bots.find((x) => x.routine!.tactician)!;
    const other = s.bots.find((x) => !x.routine!.tactician)!;
    b.routine!.timeOffset = 0;
    other.routine!.timeOffset = 0;
    const allowed = (id: string, h: number) => {
      const bot = s.bots.find((x) => x.id === id)!;
      return withRoutineRally(bot, 'surprise', () => routineRallyTimeAllowed(s, id, at(h), [id]));
    };
    for (const h of [5.5, 6.5, 12, 13, 22.5, 23.5, 0.5, 1.25]) expect(allowed(b.id, h)).toBe(true);
    for (const h of [2, 3, 4, 4.9, 9, 15, 19]) expect(allowed(b.id, h)).toBe(false);
    expect(allowed(other.id, 12)).toBe(false);
    for (let i = 0; i < 12; i++) {
      const bot = s.bots.find((x) => x.routine!.tactician)!;
      bot.routine!.timeOffset = 0;
      delete bot.routine!.surpriseAt;
      migrateBotRoutines(s);
      expect(isSurpriseHour(eastern(bot.routine!.surpriseAt!))).toBe(true);
    }
  });

  it('starts a lunchtime surprise rally and lets working allies join during a short break', () => {
    const now = at(12);
    const s = newGame(now, 11);
    s.tutorial.active = false;
    s.lastTick = now;
    s.marches = [];
    const a = ensureDiplomacy(s);
    a.members = [];
    const leader = s.bots.find((b) => b.routine!.tactician)!;
    const attackers = [leader, ...s.bots.filter((b) => b.id !== leader.id).slice(0, 6)];
    const defender = s.bots.find((b) => !attackers.includes(b))!;
    for (const ai of s.kingdom!.aiAlliances) ai.members = ai.members.filter((m) => !attackers.some((b) => b.id === m) && m !== defender.id);
    s.kingdom!.aiAlliances.push({ id: 'ai_surprise', name: 'Surprise League', tag: 'SUR', members: attackers.map((b) => b.id), organic: true });
    const against = giveAlliance(s, defender.id);
    const lm = s.landmarks.find((l) => l.id !== GRAND_PALACE_ID)!;
    lm.owner = defender.id;
    for (const [i, b] of attackers.entries()) {
      const t = townOf(s, b.id)!;
      t.x = lm.x + 10 + i; t.y = lm.y;
      t.troops = { militia: 2000 };
      t.buildings.castle = 15; t.buildings.embassy = 10;
      Object.assign(b.routine!, { timeZone: 'America/New_York', timeOffset: 0, job: 'full-time', workStart: 8, workHours: 9 });
      delete b.routine!.weekdayOff;
      b.routine!.mainAt = now + 8 * HOUR;
      b.routine!.quickAt = now + 6 * HOUR;
      delete b.routine!.surpriseAt;
      b.routine!.tactician = b === leader;
      b.nextLoginAt = b.routine!.quickAt;
      delete b.routine!.lastAllianceResponse;
    }
    leader.routine!.surpriseAt = now;
    leader.nextLoginAt = now;
    a.coalitions = [{
      id: 'coalition-surprise', againstKey: allianceKeyOf(s, defender.id) ?? against, members: ['ai_surprise'],
      formedAt: now - HOUR, expiresAt: now + 4 * HOUR, targetId: lm.id, targetName: lm.name, reason: 'test',
    } as typeof a.coalitions extends (infer C)[] | undefined ? C : never];

    // Other lords must not wake or migrate before the planned check.
    for (const b of s.bots) {
      if (attackers.includes(b)) continue;
      delete b.routine!.surpriseAt;
      b.routine!.tactician = false;
      b.routine!.mainAt = now + 8 * HOUR;
      b.routine!.quickAt = now + 7 * HOUR;
      b.nextLoginAt = b.routine!.quickAt;
    }
    const buildings = JSON.stringify(townOf(s, leader.id)!.buildings);
    tick(s, now + MIN);
    const rally = s.alliance!.counterRallies!.find((r) => r.leaderId === leader.id);
    expect(rally).toBeDefined();
    expect(isSurpriseRally(s, rally!.id)).toBe(true);
    expect(s.botRallyTimes?.surprise).toBe(1);
    expect(JSON.stringify(townOf(s, leader.id)!.buildings)).toBe(buildings);

    for (const b of attackers.slice(1)) {
      if (b.routine!.lastAllianceResponse !== undefined) expect(botRoutineStatus(b, now)).not.toBe('sleep');
    }
    tick(s, now + 3 * MIN);
    const joined = s.marches.filter((m) => m.rallyId === rally!.id && m.owner !== leader.id).map((m) => m.owner);
    for (const j of rally!.joined) if (!joined.includes(j.owner)) joined.push(j.owner);
    expect(joined.length).toBeGreaterThan(0);

    diplomacyProcess(s, rally!.departsAt + 1000);
    expect(s.marches.some((m) => m.owner === leader.id && m.rallyId === rally!.id) || rally!.phase === 'marching').toBe(true);
    expect(s.marches.some((m) => m.owner === leader.id && m.allianceRole === 'counterRally') || rally!.marchId !== null).toBe(true);
  }, 60_000);

  it('does not wake sleeping allies or allow ordinary attacks from a surprise check-in outside it', () => {
    const w = createMultiplayerWorld(5, at(12));
    const s = w.state;
    const b = s.bots.find((x) => x.routine!.tactician)!;
    b.routine!.timeOffset = 0;
    expect(requestRoutineQuickLogin(b, at(3), true)).toBe(false);
    expect(routineAllowsAttack(s, b.id, townOf(s, s.bots.find((x) => x.id !== b.id)!.id)!.id, at(12))).toBe(false);
    const lunch = at(12);
    Object.assign(b.routine!, { job: 'full-time', workStart: 8, workHours: 9 });
    delete b.routine!.weekdayOff;
    if (botRoutineStatus(b, lunch) === 'work') {
      delete b.routine!.lastAllianceResponse;
      b.routine!.mainAt = lunch + 4 * HOUR;
      b.routine!.quickAt = lunch + 3 * HOUR;
      delete b.routine!.surpriseAt;
      b.nextLoginAt = b.routine!.quickAt;
      let response = 0;
      for (let i = 0; i < 10 && !response; i++) if (requestRoutineQuickLogin(b, lunch + i * 1000, true)) response = b.nextLoginAt;
      expect(response).toBeGreaterThan(0);
      expect(beginQuickSession(b, response)).toBe(true);
      expect(b.routine!.session).toBe('quick');
      expect(b.routine!.sessionMinutes).toBeGreaterThanOrEqual(2);
      expect(b.routine!.sessionMinutes).toBeLessThanOrEqual(3);
    }
    const non = s.bots.find((x) => !x.routine!.tactician)!;
    expect(diplomacyStartRallyTurn(s, non.id, at(12), true)).toBe(false);
  });
});
