import { describe, it, expect } from 'vitest';
import { newGame, tick, townOf, validateMarch, startMarch } from '../src/game/sim/engine';
import {
  createMultiplayerWorld, joinMultiplayerWorld, migrateMultiplayerWorld, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, tickMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import {
  allianceLeaderIds, botInactive, botRoutineStatus, migrateBotRoutines, updateBotLife,
  requestRoutineQuickLogin,
} from '../src/game/sim/botRoutine';
import {
  socialSnapshot, activeRevenge, botSocialVisit, botRevengeAttack,
} from '../src/game/sim/botSocialPlans';
import { setHumanPresence } from '../src/game/sim/botRoutine';
import { stageBotForRally, teleportWeight, botTeleportLogin } from '../src/game/sim/botTeleport';
import type { GameState, March } from '../src/game/sim/types';

const HOUR = 3600_000, DAY = 24 * HOUR;
const SAT = Date.parse('2026-06-06T14:00:00Z');

function world(mode: 'solo' | 'multiplayer', at = SAT) {
  if (mode === 'solo') {
    const s = newGame(at, 5);
    s.tutorial.active = false;
    return { s, w: null };
  }
  const w = createMultiplayerWorld(5, at);
  joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
  return { s: w.state, w };
}
function age(s: GameState) { s.createdAt = s.lastTick - 3 * DAY; }
function free(s: GameState, id: string) {
  const b = s.bots.find((x) => x.id === id)!;
  const r = b.routine!;
  delete r.inactiveFrom; delete r.inactiveUntil; delete r.inactiveExtended;
  r.siegePlan = { event: s.lastTick, attend: true, windows: [{ from: s.lastTick - HOUR, until: s.lastTick + HOUR }], logins: [] };
  // Do not let the preparation itself run during these tests.
  r.siegePlan.attend = false;
  return b;
}
function wakeAll(s: GameState) {
  for (const b of s.bots) {
    delete b.routine!.inactiveFrom;
    delete b.routine!.inactiveUntil;
    b.routine!.siegePlan = { event: s.lastTick, attend: true, windows: [{ from: s.lastTick - HOUR, until: s.lastTick + 2 * HOUR }], logins: [], preparedAt: s.lastTick, staged: true };
  }
}

function attack(s: GameState, attacker: string, defender: string, troops = 100): March {
  const from = townOf(s, attacker)!, to = townOf(s, defender)!;
  return {
    id: 'test-attack-' + (++s.nextId), owner: attacker, kind: 'attack', phase: 'outbound', fromTownId: from.id,
    targetId: to.id, targetType: 'town', sx: from.x, sy: from.y, tx: to.x, ty: to.y,
    departAt: s.lastTick, arriveAt: s.lastTick + 2000, troops: { militia: troops }, heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '',
  };
}

describe.each(['solo', 'multiplayer'] as const)('%s hidden bot plans', (mode) => {
  it('migrates inactivity deterministically without changing towns or silencing leaders', () => {
    const { s, w } = world(mode);
    age(s);
    for (const b of s.bots) {
      const r = b.routine!;
      delete r.lifeVersion; delete r.inactiveFrom; delete r.inactiveUntil; delete r.inactiveCycle;
      delete r.inactiveExtended; delete r.inactiveReturnedAt;
    }
    const copy = structuredClone(s);
    const towns = JSON.stringify(s.towns);
    if (w) migrateMultiplayerWorld(w, s.lastTick); else migrateBotRoutines(s);
    if (!w) migrateBotRoutines(copy);
    else updateBotLife(copy, copy.lastTick, true);
    if (!w) expect(JSON.stringify(s.towns)).toBe(towns);
    const inactive = s.bots.filter((b) => botInactive(b, s.lastTick));
    expect(inactive.length / s.bots.length).toBeGreaterThanOrEqual(0.05);
    expect(inactive.length / s.bots.length).toBeLessThanOrEqual(0.08);
    const leaders = allianceLeaderIds(s);
    for (const b of inactive) {
      expect(leaders.has(b.id)).toBe(false);
      expect(botRoutineStatus(b, s.lastTick)).toBe('offline');
    }
    if (!w) expect(copy.bots.map((b) => b.routine?.inactiveUntil)).toEqual(s.bots.map((b) => b.routine?.inactiveUntil));
    const snapshot = s.bots.map((b) => [b.routine?.inactiveFrom, b.routine?.inactiveUntil]);
    if (w) migrateMultiplayerWorld(w, s.lastTick); else migrateBotRoutines(s);
    expect(s.bots.map((b) => [b.routine?.inactiveFrom, b.routine?.inactiveUntil])).toEqual(snapshot);

    if (w) {
      const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
      expect(restored.state.bots.map((b) => b.routine?.inactiveUntil)).toEqual(s.bots.map((b) => b.routine?.inactiveUntil));
      const view = JSON.stringify(projectStateForPlayer(w, 'alice'));
      for (const secret of ['inactiveUntil', 'siegePlan', 'moveMemory', '"grudge"', 'lifeVersion']) expect(view).not.toContain(secret);
    }
  });

  it('keeps inactive towns intact and inactive lords out of marches and rallies, then brings them back', () => {
    const { s, w } = world(mode);
    age(s);
    updateBotLife(s, s.lastTick, true);
    const b = s.bots.find((x) => botInactive(x, s.lastTick))!;
    const t = townOf(s, b.id)!;
    const before = { x: t.x, y: t.y, castle: t.buildings.castle, id: t.id };
    const lastAction = b.lastActionAt;
    b.nextLoginAt = s.lastTick + 1000;
    t.troops = { militia: 200 };
    const target = s.towns.find((x) => x.owner !== b.id)!;
    const req = { kind: 'attack' as const, targetId: target.id, troops: { militia: 20 }, heroId: null };
    expect(validateMarch(s, b.id, req)).not.toBeNull();
    expect(startMarch(s, b.id, { ...req, kind: 'reinforce' }, s.lastTick)).not.toBeNull();
    expect(requestRoutineQuickLogin(b, s.lastTick)).toBe(false);
    const other = s.towns.find((x) => x.owner.startsWith('bot') && x.owner !== b.id)!;
    expect(stageBotForRally(s, b.id, { id: 'r', targetId: other.id, startedAt: s.lastTick, departsAt: s.lastTick + HOUR, joined: [] }, other.owner, { militia: 20 }, s.lastTick)).toBe(true);
    botTeleportLogin(s, b, s.lastTick, 'full');
    if (w) tickMultiplayerWorld(w, 600); else tick(s, s.lastTick + 600_000);
    expect(b.lastActionAt).toBe(lastAction);
    expect({ x: t.x, y: t.y, castle: t.buildings.castle, id: t.id }).toEqual(before);
    expect(s.bots).toContain(b);

    const until = b.routine!.inactiveUntil!;
    // Returning leaders wake immediately; ordinary lords return when their break ends.
    b.routine!.inactiveUntil = s.lastTick;
    updateBotLife(s, s.lastTick, true);
    expect(until).toBeGreaterThan(s.lastTick);
    expect(botInactive(b, s.lastTick)).toBe(false);
    expect(b.routine!.inactiveReturnedAt).toBe(s.lastTick);
    expect(s.towns).toContain(t);
  });

  it('plans a mix of short and long breaks and schedules most lords for Sunday', () => {
    const { s } = world(mode);
    age(s);
    for (const b of s.bots) { delete b.routine!.lifeVersion; }
    updateBotLife(s, s.lastTick, true);
    const planned = s.bots.filter((b) => b.routine?.siegePlan?.attend);
    expect(planned.length).toBeGreaterThan(s.bots.length * 0.5);
    const rate = (p: string) => {
      const list = s.bots.filter((b) => b.routine?.persona === p);
      return list.filter((b) => b.routine?.siegePlan?.attend).length / Math.max(1, list.length);
    };
    expect(rate('casual')).toBeLessThan(rate('dedicated'));
    for (const b of planned) {
      const p = b.routine!.siegePlan!;
      expect(p.windows.length).toBeGreaterThan(0);
      for (const win of p.windows) {
        expect(new Date(win.from).getDay()).toBe(0);
        expect(win.until).toBeGreaterThan(win.from);
      }
    }

    // Advance only the inactivity controller across several weeks.
    const seen = new Map<string, number>();
    let returned = 0;
    const start = s.lastTick;
    for (let t = start; t <= start + 23 * DAY; t += 6 * HOUR) {
      updateBotLife(s, t, true);
      const n = s.bots.filter((b) => botInactive(b, t)).length;
      expect(n / s.bots.length).toBeLessThanOrEqual(0.08);
      for (const b of s.bots) {
        if (botInactive(b, t)) {
          const key = b.id + ':' + b.routine!.inactiveCycle;
          seen.set(key, b.routine!.inactiveUntil! - b.routine!.inactiveFrom!);
        }
      }
    }
    for (const b of s.bots) if (b.routine?.inactiveReturnedAt !== undefined) returned++;
    expect(returned).toBeGreaterThan(0);
    expect([...seen.values()].every((d) => d > 0 && d <= 21 * DAY)).toBe(true);
  });

  it('heals and prepares for the Sunday Siege', () => {
    const { s } = world(mode);
    age(s);
    wakeAll(s);
    const b = s.bots[0];
    const t = townOf(s, b.id)!;
    s.marches = s.marches.filter((m) => m.owner !== b.id);
    const sunday = new Date(SAT);
    sunday.setDate(sunday.getDate() + ((7 - sunday.getDay()) % 7 || 7));
    sunday.setHours(0, 0, 0, 0);
    b.routine!.siegePlan = {
      event: sunday.getTime() < s.lastTick ? s.lastTick : sunday.getTime(),
      attend: true,
      windows: [{ from: s.lastTick + 30 * 60_000, until: s.lastTick + 2 * HOUR }],
      logins: [],
    };
    t.buildings.hospital = Math.max(1, t.buildings.hospital ?? 0);
    t.wounded = { militia: 8 };
    t.healQueue = [];
    t.resources = { food: 5000, wood: 5000, stone: 5000, gold: 5000 };
    botSocialVisit(s, b, s.lastTick);
    expect(t.wounded).toEqual({});
    expect(t.healQueue.length).toBe(1);
  });

  it('records persona-based revenge and retaliates whether the human is away or online', () => {
    const { s, w } = world(mode);
    age(s);
    wakeAll(s);
    s.marches = [];
    const human = w ? w.players.alice.ownerKey : 'player';
    const dedicated = s.bots.find((b) => b.routine!.persona === 'dedicated')!;
    dedicated.routine!.tactician = false;
    const counts: Record<string, string[]> = { casual: [], regular: [], dedicated: [] };
    for (const persona of Object.keys(counts) as ('casual' | 'regular' | 'dedicated')[]) {
      for (let i = 0; i < 40; i++) {
        const b = s.bots[(i + 1) % s.bots.length];
        const victimTown = townOf(s, b.id)!;
        victimTown.troops = { militia: 100 };
        const saved = b.routine!.persona, savedT = b.routine!.tactician;
        b.routine!.persona = persona; b.routine!.tactician = false;
        delete b.routine!.grudge;
        const m = attack(s, human, b.id, 100);
        socialSnapshot(s, m, s.lastTick + i)?.();
        counts[persona].push(b.routine!.grudge?.response ?? 'none');
        b.routine!.persona = saved; b.routine!.tactician = savedT;
      }
    }
    const fights = (p: string) => counts[p].filter((x) => x === 'counter' || x === 'rally').length;
    expect(fights('casual')).toBeLessThan(fights('regular'));
    expect(fights('regular')).toBeLessThan(fights('dedicated'));

    delete dedicated.routine!.grudge;
    socialSnapshot(s, attack(s, human, dedicated.id, 100), s.lastTick)?.();
    const g = dedicated.routine!.grudge!;
    g.response = 'counter'; g.rare = false; g.readyAt = s.lastTick;
    setHumanPresence(s, human, s.lastTick - 7 * HOUR, false);
    expect(activeRevenge(s, dedicated, s.lastTick)).toBe(g);
    expect(g.deferred).toBeFalsy();
    g.deferred = true;
    expect(activeRevenge(s, dedicated, s.lastTick)).toBe(g);
    setHumanPresence(s, human, s.lastTick, true);
    expect(activeRevenge(s, dedicated, s.lastTick)).toBe(g);
  });

  it('makes casual lords the least willing to relocate', () => {
    const { s } = world(mode);
    const bot = (p: string) => s.bots.find((b) => b.routine!.persona === p)!;
    const casual = free(s, bot('casual').id), regular = free(s, bot('regular').id), dedicated = free(s, bot('dedicated').id);
    casual.routine!.tactician = false; regular.routine!.tactician = false; dedicated.routine!.tactician = false;
    expect(teleportWeight(casual)).toBeLessThan(teleportWeight(regular));
    expect(teleportWeight(regular)).toBeLessThan(teleportWeight(dedicated));
  });
});
