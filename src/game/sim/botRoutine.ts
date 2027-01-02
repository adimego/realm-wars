// Current event time; GameState.lastTick is only advanced at the end of a whole tick.
// SECRET bot behavior. Never expose these personas, schedules or presence data to players.
import type { BotMind, GameState } from './types';
import { humanAllianceWorld } from './humanAlliances';
import { powerTotals } from './power';
import { WAR_HOOKS } from './botPlanHooks';

const MIN = 60_000;
const HOUR = 60 * MIN;
export const AWAY_AFTER_MS = 6 * HOUR;

export type BotPersona = 'casual' | 'regular' | 'dedicated';
export type BotSession = 'idle' | 'social' | 'short' | 'full' | 'break' | 'quick';
export type BotRoutineStatus = 'sleep' | 'offline' | 'work' | 'busy' | 'free';

export interface BotRoutine {
  version: 1;
  persona: BotPersona;
  key: string;
  timeZone?: 'America/New_York';
  sleepStart: number;
  sleepHours: number;
  workStart: number;
  workHours: number;
  session?: BotSession;
  sessionAt?: number;
  attackUntil?: number;
  lastAttackAt?: number;
  attackCount?: number;
  lastWorkCheck?: string;
  visits?: number;
  followUp?: boolean;
  sessionAttacks?: number;
  attackDay?: string;
  dailyAttacks?: number;
  scheduleVersion?: 2;
  /** Hours ahead of the world's usual clock. */
  timeOffset?: number;
  job?: 'full-time' | 'part-time' | 'flexible';
  /** Weekday off for lords who work on Saturday (1 = Monday ... 5 = Friday). */
  weekdayOff?: number;
  lunchStart?: number;
  sessionMinutes?: number;
  mainAt?: number;
  quickAt?: number;
  quickResponse?: boolean;
  lastAllianceResponse?: number;
  /** Hidden: occasionally leads surprise alliance rallies at irregular hours. */
  tactician?: boolean;
  inactiveFrom?: number;
  inactiveUntil?: number;
  inactiveCycle?: number;
  inactiveExtended?: boolean;
  inactiveReturnedAt?: number;
  lifeVersion?: 1;
  siegePlan?: {
    event: number;
    attend: boolean;
    windows: { from: number; until: number }[];
    logins: number[];
    preparedAt?: number;
    staged?: boolean;
    version?: 2;
    committedAt?: number;
  };
  grudge?: {
    attacker: string;
    attackerAlliance: string | null;
    at: number;
    readyAt: number;
    until: number;
    size: number;
    response: 'ignore' | 'help' | 'counter' | 'rally';
    helped?: boolean;
    deferred?: boolean;
    rare?: boolean;
  };
  surpriseAt?: number;
  surprises?: number;
}

declare module './types' {
  interface BotMind { routine?: BotRoutine; }
  interface GameState {
    botRoutineV1?: boolean;
    botHumanPresence?: { owner: string; seenAt: number; online: boolean }[];
    botRallyTimes?: { evening: number; other: number; surprise?: number; surpriseIds?: string[]; recent?: number[] };
  }
}

export function routineHash(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}
const unit = (text: string) => routineHash(text) / 4294967296;

const groups = new Map<string, BotPersona[]>();
export function personaFor(seed: number, id: string): BotPersona {
  const m = /^bot(\d+)$/.exec(id);
  if (!m) {
    const x = unit(seed + ':' + id + ':persona');
    return x < 0.6 ? 'casual' : x < 0.9 ? 'regular' : 'dedicated';
  }
  const n = Math.max(0, Number(m[1]) - 1);
  const block = Math.floor(n / 10);
  const key = seed + ':' + block;
  let list = groups.get(key);
  if (!list) {
    list = ['casual', 'regular', 'casual', 'dedicated', 'casual', 'regular', 'casual', 'casual', 'regular', 'casual'];
    // Rotate within each group; keep the partial first group mixed.
    const offset = routineHash(key) % 10;
    list = list.map((_, i) => list![ (i + offset) % 10 ]);
    for (let i = 0; i < 10; i += 2) {
      if (unit(key + ':' + i) < 0.5) [list[i], list[i + 1]] = [list[i + 1], list[i]];
    }
    if (groups.size > 500) groups.clear();
    groups.set(key, list);
  }
  return list[n % 10];
}

export const PERSONA_ACTIVITY: Record<BotPersona, {
  interval: [number, number]; idle: number; social: number; short: number;
  attack: number; attackGap: number; offline: number; workCheck: number;
}> = {
  casual:    { interval: [60, 115],  idle: 0.12, social: 0.20, short: 0.30, attack: 0.75, attackGap: 1.5 * HOUR, offline: 0.12, workCheck: 0.20 },
  regular:   { interval: [40, 80],   idle: 0.08, social: 0.15, short: 0.27, attack: 0.85, attackGap: 1 * HOUR, offline: 0.07, workCheck: 0.30 },
  dedicated: { interval: [25, 50],   idle: 0.05, social: 0.10, short: 0.25, attack: 0.90, attackGap: 0.5 * HOUR, offline: 0.03, workCheck: 0.40 },
};

export function assignBotRoutine(s: GameState, b: BotMind): void {
  if (b.routine) return;
  const key = s.seed + ':' + b.id;
  const r = (name: string) => unit(key + ':' + name);
  const persona = personaFor(s.seed, b.id);
  const sleepHours = 7 + r('sleep-hours');
  const sleepStart = 21.75 + r('sleep-start') * 1.25;
  const workStart = 8 + r('work-start');
  const workHours = 8 + r('work-hours');
  b.routine = { version: 1, persona, key, sleepStart, sleepHours, workStart, workHours };
  migrateRoutineSchedule(s, b);
  assignTactician(b);
  if (s.multiplayer) b.routine.timeZone = 'America/New_York';
  b.sleepStart = sleepStart;
  b.sleepEnd = (sleepStart + sleepHours) % 24;
  b.groggyWakeAt = null;
  const g = s.botGrowth?.[b.id];
  if (g) {
    g.followUp = false; g.session = 0;
  }
}

const scheduleGroups = new Map<string, number[]>();
/** Deterministic position within a small group, independent for each schedule trait. */
function scheduleSlot(s: GameState, b: BotMind, size: number, salt: string): number {
  const m = /^bot(\d+)$/.exec(b.id);
  if (!m) return routineHash(s.seed + ':' + b.id + ':' + salt) % size;
  const n = Math.max(0, Number(m[1]) - 1);
  const key = s.seed + ':' + Math.floor(n / size) + ':' + salt;
  let order = scheduleGroups.get(key);
  if (!order) {
    order = Array.from({ length: size }, (_, i) => i);
    for (let i = size - 1; i > 0; i--) {
      const j = routineHash(key + ':' + i) % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    if (scheduleGroups.size > 2000) scheduleGroups.clear();
    scheduleGroups.set(key, order);
  }
  return order[n % size];
}

/** Upgrade an existing routine once, retaining its persona, sleep and activity history. */
export function migrateRoutineSchedule(s: GameState, b: BotMind): boolean {
  const r = b.routine;
  if (!r || r.scheduleVersion === 2) return false;
  const roll = (name: string) => unit(r.key + ':schedule-v2:' + name);
  const job = scheduleSlot(s, b, 10, 'job');
  r.scheduleVersion = 2;
  r.job = job === 0 ? 'part-time' : job === 1 ? 'flexible' : 'full-time';
  if (r.job === 'part-time') {
    r.workHours = 4 + roll('hours') * 2;
    const shift = roll('shift');
    r.workStart = shift < 0.4 ? 8 + roll('start') : shift < 0.75 ? 10.5 + roll('start') : 14.5 + roll('start');
  } else if (r.job === 'flexible') {
    r.workStart = 8 + roll('start') * 2.5;
    r.workHours = 6 + roll('hours') * 2;
  }
  if (scheduleSlot(s, b, 3, 'saturday') === 0) r.weekdayOff = 1 + Math.floor(roll('day-off') * 5);
  else delete r.weekdayOff;
  r.lunchStart = 11.5 + roll('lunch') * 1.5;
  // Roughly 8% Central, 7% Pacific and 5% European; the rest use the world's usual clock.
  const zone = scheduleSlot(s, b, 100, 'time-zone');
  r.timeOffset = (zone < 8 ? -1 : zone < 15 ? -3 : zone < 20 ? (roll('europe') < 0.5 ? 5 : 6) : 0) as BotRoutine['timeOffset'];
  // Keep the next existing login; quick check-ins are scheduled separately.
  r.mainAt = b.nextLoginAt;
  r.quickAt = undefined;
  r.quickResponse = false;
  return true;
}

/** Adds hidden routines without changing castles, resources, troops or alliances. */
export function migrateBotRoutines(s: GameState): number {
  let n = 0;
  for (const b of s.bots ?? []) {
    if (!b.routine) { assignBotRoutine(s, b); n++; }
    else {
      if (migrateRoutineSchedule(s, b)) n++;
      if (s.multiplayer && !b.routine.timeZone) b.routine.timeZone = 'America/New_York';
    }
    if (b.routine) {
      if (b.routine.tactician === undefined) { assignTactician(b); n++; }
      initializeQuickLogin(b, s.lastTick);
      if (b.routine.tactician && b.routine.surpriseAt === undefined) scheduleSurprise(s, b, s.lastTick);
    }
  }
  s.botRoutineV1 = true;
  updateBotLife(s, s.lastTick);
  const w = s.multiplayer ? humanAllianceWorld(s) : undefined;
  const present = (s.botHumanPresence ??= []);
  if (w) {
    for (const p of Object.values(w.players)) {
      const owner = w.bound === p.userId ? 'player' : p.ownerKey;
      if (!present.some((x) => x.owner === owner || x.owner === p.ownerKey)) present.push({ owner, seenAt: s.lastTick, online: false });
    }
  } else if (!s.multiplayer && !present.some((x) => x.owner === 'player')) {
    present.push({ owner: 'player', seenAt: s.lastTick, online: true });
  }
  return n;
}

interface RoutineDate {
  getFullYear(): number; getMonth(): number; getDate(): number;
  getHours(): number; getMinutes(): number; getDay(): number;
}
let eastern: Intl.DateTimeFormat | undefined;
const zoneCache = new Map<number, RoutineDate>();
/** Solo uses the player's own clock. The shared realm uses Eastern time unless the host has its own configured clock. */
const shiftedCache = new Map<string, RoutineDate>();
function shiftClock(d: RoutineDate, offset: number): RoutineDate {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + offset, d.getMinutes()));
  const y = x.getUTCFullYear(), mo = x.getUTCMonth(), da = x.getUTCDate();
  const h = x.getUTCHours(), mi = x.getUTCMinutes(), day = x.getUTCDay();
  return {
    getFullYear: () => y, getMonth: () => mo, getDate: () => da,
    getHours: () => h, getMinutes: () => mi, getDay: () => day,
  };
}
export function routineDate(r: Pick<BotRoutine, 'timeZone' | 'timeOffset'>, ms: number): RoutineDate {
  if (r.timeOffset) {
    const key = Math.floor(ms / MIN) + ':' + r.timeOffset + ':' + (r.timeZone ?? '');
    const cached = shiftedCache.get(key);
    if (cached) return cached;
    const value = shiftClock(baseRoutineDate(r, ms), r.timeOffset);
    if (shiftedCache.size >= 1024) shiftedCache.clear();
    shiftedCache.set(key, value);
    return value;
  }
  return baseRoutineDate(r, ms);
}
function baseRoutineDate(r: Pick<BotRoutine, 'timeZone'>, ms: number): RoutineDate {
  if (!r.timeZone) return new Date(ms);
  const minute = Math.floor(ms / MIN);
  const cached = zoneCache.get(minute);
  if (cached) return cached;
  eastern ??= new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short',
  });
  const parts: Record<string, string> = {};
  for (const p of eastern.formatToParts(new Date(ms))) parts[p.type] = p.value;
  const year = Number(parts.year), month = Number(parts.month) - 1, date = Number(parts.day);
  const hour = Number(parts.hour) % 24, min = Number(parts.minute);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  const value: RoutineDate = {
    getFullYear: () => year, getMonth: () => month, getDate: () => date,
    getHours: () => hour, getMinutes: () => min, getDay: () => day,
  };
  if (zoneCache.size >= 256) zoneCache.clear();
  zoneCache.set(minute, value);
  return value;
}

function dayKey(d: RoutineDate): string {
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}
const holidays = new Map<number, Set<string>>();
function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
}
function holidaysFor(year: number): Set<string> {
  let set = holidays.get(year);
  if (set) return set;
  set = new Set<string>();
  holidays.set(year, set);
  const add = (month: number, date: number) => {
    const d = new Date(Date.UTC(year, month, date));
    set!.add((d.getUTCMonth() + 1) + '-' + d.getUTCDate());
  };
  for (const [month, date] of [[0, 1], [5, 19], [6, 4], [10, 11], [11, 25]]) {
    if (month === 5 && year < 2021) continue;
    add(month, date);
    const weekday = new Date(Date.UTC(year, month, date)).getUTCDay();
    if (weekday === 6) add(month, date - 1);
    if (weekday === 0 && !(month === 11 && date === 31)) add(month, date + 1);
  }
  // Observed federal holiday when next New Year's Day falls on Saturday.
  if (new Date(Date.UTC(year + 1, 0, 1)).getUTCDay() === 6) add(11, 31);
  add(0, nthWeekday(year, 0, 1, 3));
  add(1, nthWeekday(year, 1, 1, 3));
  const mayLast = new Date(Date.UTC(year, 4, 31));
  add(4, 31 - ((mayLast.getUTCDay() + 6) % 7));
  add(8, nthWeekday(year, 8, 1, 1));
  add(9, nthWeekday(year, 9, 1, 2));
  add(10, nthWeekday(year, 10, 4, 4));
  add(11, 24);
  add(11, 31);
  if (holidays.size > 20) holidays.delete(holidays.keys().next().value!);
  return set;
}

/** US federal holidays (including observed weekdays), Christmas Eve and New Year's Eve. */
export function isUSHoliday(year: number, month: number, date: number): boolean {
  return holidaysFor(year).has((month + 1) + '-' + date);
}
export function routineDayOff(r: BotRoutine, ms: number): boolean {
  return dayOff(r, routineDate(r, ms));
}
function dayOff(r: BotRoutine, d: RoutineDate): boolean {
  const day = d.getDay();
  if (isUSHoliday(d.getFullYear(), d.getMonth(), d.getDate())) return true;
  if (day === 0) return true;
  if (r.weekdayOff !== undefined) return day === r.weekdayOff;
  return day === 6;
}

function nightStart(r: BotRoutine, weekday: number): number {
  // Friday and Saturday nights start an hour later.
  return r.sleepStart + (weekday === 5 || weekday === 6 ? 1 : 0);
}

export function routineIsSleeping(r: BotRoutine, ms: number): boolean {
  const d = routineDate(r, ms);
  const h = d.getHours() + d.getMinutes() / 60;
  const day = d.getDay();
  const today = nightStart(r, day);
  if (h >= today && h < today + r.sleepHours) return true;
  const previous = nightStart(r, (day + 6) % 7);
  return h + 24 >= previous && h + 24 < previous + r.sleepHours;
}

export function botInactive(b: BotMind | undefined, ms: number): boolean {
  const r = b?.routine;
  return !!r && r.inactiveUntil !== undefined && ms < r.inactiveUntil && ms >= (r.inactiveFrom ?? -Infinity);
}

export function siegeAttending(b: BotMind, ms: number): boolean {
  const p = b.routine?.siegePlan;
  if (!p || !p.attend) return false;
  for (const w of p.windows) if (ms >= w.from && ms < w.until) return true;
  return false;
}

function siegeStagingTime(b: BotMind, ms: number): boolean {
  const p = b.routine?.siegePlan;
  if (!p?.attend) return false;
  for (const t of p.logins) {
    if (ms >= t && ms < t + 10 * MIN && p.windows.some((w) => t < w.from && t >= w.from - 75 * MIN)) return true;
  }
  return false;
}

export function botRoutineStatus(b: BotMind, ms: number): BotRoutineStatus {
  const r = b.routine;
  if (!r) return 'free';
  if (r.inactiveUntil !== undefined && ms < r.inactiveUntil && ms >= (r.inactiveFrom ?? -Infinity)) return 'offline';
  if (r.siegePlan?.attend && (siegeAttending(b, ms) || siegeStagingTime(b, ms))) return 'free';
  const d = routineDate(r, ms);
  const h = d.getHours() + d.getMinutes() / 60;
  if (routineIsSleeping(r, ms)) return 'sleep';
  const key = r.key + ':' + dayKey(d);
  if (unit(key + ':offline') < PERSONA_ACTIVITY[r.persona].offline) return 'offline';
  const weekend = dayOff(r, d);
  if (!weekend && h >= r.workStart && h < r.workStart + r.workHours) {
    // Flexible lords can split their working day with a free period in the afternoon.
    const flexibleGap = r.job === 'flexible' && h >= r.workStart + r.workHours * 0.55
      && h < r.workStart + r.workHours * 0.55 + 1.25;
    if (!flexibleGap) return 'work';
  }

  // Free time is not all spent playing: meals, errands and other plans take some of it.
  const busyA = weekend ? 10.5 + unit(key + ':busy-a') * 5 : 18 + unit(key + ':busy-a') * 2;
  const lengthA = r.persona === 'casual' ? 1.5 : r.persona === 'regular' ? 1 : 0.75;
  if (h >= busyA && h < busyA + lengthA) return 'busy';
  if (weekend) {
    const busyB = 17 + unit(r.key + ':weekend-b') * 3;
    if (h >= busyB && h < busyB + (r.persona === 'dedicated' ? 0.75 : 1.5)) return 'busy';
  }
  return 'free';
}

/** Lunch and shorter breaks during work, scaled by persona. */
export function workBreakCheck(b: BotMind, ms: number): string | null {
  const r = b.routine;
  if (!r || botRoutineStatus(b, ms) !== 'work') return null;
  const d = routineDate(r, ms);
  const h = d.getHours() + d.getMinutes() / 60;
  const day = dayKey(d);
  const lunch = r.lunchStart ?? 12;
  const breaks = [r.workStart + 2, lunch, r.workStart + r.workHours - 1.75];
  const chances = r.persona === 'dedicated' ? [0.5, 0.85, 0.5]
    : r.persona === 'regular' ? [0.35, 0.65, 0.35] : [0.25, 0.45, 0.25];
  for (let i = 0; i < breaks.length; i++) {
    const id = day + ':' + i;
    if (r.lastWorkCheck === id) continue;
    const chance = Math.min(0.95, chances[i] * (r.job === 'flexible' ? 1.15 : 1));
    if (h >= breaks[i] && h < breaks[i] + (i === 1 ? 0.5 : 0.4) &&
        unit(r.key + ':' + id + ':work-check') < chance) return id;
  }
  return null;
}

export function routineRoll(b: BotMind, now: number, salt: string): number {
  const r = b.routine;
  return unit((r?.key ?? b.id) + ':' + now + ':' + (r?.visits ?? 0) + ':' + salt);
}

export function nextRoutineLogin(b: BotMind, now: number): number {
  const r = b.routine!;
  const a = PERSONA_ACTIVITY[r.persona];
  if (r.followUp) return now + (8 + routineRoll(b, now, 'follow') * 10) * MIN;
  const d = routineDate(r, now);
  const weekend = dayOff(r, d);
  let minutes = a.interval[0] + (a.interval[1] - a.interval[0]) * routineRoll(b, now, 'interval');
  // Previous weekends used 0.8; shorten intervals by about 17% for a modest increase in visits.
  if (weekend) minutes *= d.getDay() === r.weekdayOff && !isUSHoliday(d.getFullYear(), d.getMonth(), d.getDate()) ? 0.64 : 0.67;
  if (r.session === 'short') minutes *= 1.15;

  // Check occasionally while unavailable so the next free period is not missed by hours.
  const end = now + minutes * MIN;
  let candidate = end;
  // Look ahead for a scheduled work-break check-in.
  for (let t = now + 15 * MIN; t < end; t += 15 * MIN) {
    if (workBreakCheck(b, t)) { candidate = t; break; }
  }
  if (botRoutineStatus(b, candidate) !== 'free' && !workBreakCheck(b, candidate)) {
    // Come back shortly after waking or finishing work, while still allowing rare work breaks.
    for (let t = candidate + 20 * MIN; t <= candidate + 48 * HOUR; t += 20 * MIN) {
      if (workBreakCheck(b, t)) return t;
      if (botRoutineStatus(b, t) === 'free') return t + Math.floor(routineRoll(b, now, 'return') * 20) * MIN;
    }
  }
  return candidate;
}

function earliestLogin(r: BotRoutine): number {
  return Math.min(r.mainAt ?? Infinity, r.quickAt ?? Infinity, r.surpriseAt ?? Infinity);
}
function syncRoutineLogin(b: BotMind): void {
  const r = b.routine!;
  const expected = earliestLogin(r);
  if (r.mainAt === undefined || b.nextLoginAt !== expected) r.mainAt = b.nextLoginAt;
}

function scheduleQuick(b: BotMind, now: number): number {
  const r = b.routine!;
  const base = r.persona === 'dedicated' ? [100, 170] : r.persona === 'regular' ? [160, 250] : [230, 350];
  let minutes = base[0] + (base[1] - base[0]) * unit(r.key + ':' + now + ':' + (r.visits ?? 0) + ':quick-interval');
  const d = routineDate(r, now);
  if (dayOff(r, d)) minutes *= d.getDay() === r.weekdayOff ? 0.78 : 0.81;
  if (r.job === 'flexible' && botRoutineStatus(b, now) === 'work') minutes *= 0.8;
  // Ordinary quick visits share five-minute boundaries to avoid extra simulation steps.
  // Responses to alliance rallies still arrive within a minute.
  return Math.ceil((now + Math.round(minutes * MIN)) / (5 * MIN)) * 5 * MIN;
}

function initializeQuickLogin(b: BotMind, now: number): void {
  const r = b.routine!;
  syncRoutineLogin(b);
  if (r.quickAt === undefined) {
    const seed = Math.max(now, 0);
    r.quickAt = scheduleQuick(b, seed + Math.floor(unit(r.key + ':quick-initial') * 30) * MIN);
  }
  b.nextLoginAt = earliestLogin(r);
}

/** Returns true when this login should be a quick check-in rather than a regular session. */
export function routineQuickDue(s: GameState, b: BotMind, now: number): boolean {
  const r = b.routine!;
  if (r.scheduleVersion !== 2) {
    migrateRoutineSchedule(s, b);
    initializeQuickLogin(b, now);
  }
  syncRoutineLogin(b);
  if (r.quickAt === undefined) initializeQuickLogin(b, now);
  return r.quickAt !== undefined && now >= r.quickAt && now < (r.mainAt ?? Infinity);
}

/** Schedule a brief response to alliance activity, never during sleep or a full day offline. */
export function requestRoutineQuickLogin(b: BotMind, now: number, surprise = false): boolean {
  const r = b.routine;
  if (!r) return false;
  const status = botRoutineStatus(b, now);
  if (status === 'sleep' || status === 'offline') return false;
  if (r.scheduleVersion !== 2) return false;
  const chance = surprise ? (r.persona === 'dedicated' ? 0.95 : r.persona === 'regular' ? 0.8 : 0.6)
    : (r.persona === 'dedicated' ? 0.8 : r.persona === 'regular' ? 0.6 : 0.4);
  const cooldown = surprise ? 10 * MIN : (r.persona === 'dedicated' ? 30 : r.persona === 'regular' ? 60 : 90) * MIN;
  if (r.lastAllianceResponse !== undefined && now - r.lastAllianceResponse < cooldown) return false;
  if (unit(r.key + ':' + now + ':alliance-response') >= chance) return false;
  syncRoutineLogin(b);
  r.lastAllianceResponse = now;
  // Human rallies can depart after two minutes, so answer within about a minute.
  const at = now + Math.round((0.4 + unit(r.key + ':' + now + ':response-delay') * 0.6) * MIN);
  if ((r.mainAt ?? Infinity) <= at) return false;
  r.quickAt = Math.min(r.quickAt ?? Infinity, at);
  r.quickResponse = true;
  b.nextLoginAt = earliestLogin(r);
  return true;
}

/** Decide whether a due quick check-in happens; some free-time check-ins are skipped. */
export function beginQuickSession(b: BotMind, now: number): boolean {
  const r = b.routine!;
  const status = botRoutineStatus(b, now);
  const response = !!r.quickResponse;
  r.quickResponse = false;
  r.quickAt = scheduleQuick(b, now);
  b.nextLoginAt = earliestLogin(r);
  if (status === 'sleep' || status === 'offline') return false;
  if (status === 'free' && !response && unit(r.key + ':' + now + ':free-quick') >= 0.45) return false;
  r.visits = (r.visits ?? 0) + 1;
  r.sessionAt = now;
  r.session = 'quick';
  r.sessionMinutes = 2 + unit(r.key + ':' + now + ':quick-duration');
  return true;
}

/** Store the next regular login and retain the independent quick check-in. */
export function finishRoutineLogin(b: BotMind, now: number, next: number): number {
  const r = b.routine!;
  if (r.scheduleVersion !== 2) return next;
  const planned = r.siegePlan?.logins.find((t) => t > now);
  if (planned !== undefined && planned < next && !botInactive(b, planned)) next = planned;
  r.mainAt = next;
  if (r.quickAt === undefined || r.quickAt <= now) {
    r.quickAt = scheduleQuick(b, now);
    r.quickResponse = false;
  }
  return earliestLogin(r);
}

const quickActions = new WeakSet<BotMind>();
export function routineQuickActive(b: BotMind | undefined): boolean {
  return !!b && quickActions.has(b);
}
export function withRoutineQuickAction(b: BotMind, action: () => void): void {
  quickActions.add(b);
  try { action(); } finally { quickActions.delete(b); }
}
export function routineCanHelpAlliance(b: BotMind, now: number): boolean {
  const status = botRoutineStatus(b, now);
  return status === 'free' || (quickActions.has(b) && (status === 'work' || status === 'busy'));
}

function assignTactician(b: BotMind): void {
  const r = b.routine!;
  const chance = r.persona === 'dedicated' ? 0.6 : r.persona === 'regular' ? 0.16 : 0.04;
  r.tactician = unit(r.key + ':tactician-v1') < chance;
}

const rallyActions = new WeakMap<BotMind, 'rally' | 'surprise'>();
export function routineRallyMode(b: BotMind | undefined): 'rally' | 'surprise' | undefined {
  return b ? rallyActions.get(b) : undefined;
}
export function withRoutineRally<T>(b: BotMind, mode: 'rally' | 'surprise', action: () => T): T {
  const previous = rallyActions.get(b);
  const wasQuick = quickActions.has(b);
  rallyActions.set(b, mode);
  try { return action(); }
  finally {
    if (previous) rallyActions.set(b, previous); else rallyActions.delete(b);
    if (wasQuick) quickActions.add(b); else quickActions.delete(b);
  }
}

function humanTargetIsAway(s: GameState, targetId: string, now: number): boolean {
  return targetAbsence(s, targetId, now) === 2;
}

function clockHour(d: RoutineDate): number {
  return d.getHours() + d.getMinutes() / 60;
}
function deepNight(h: number): boolean {
  return h >= 1.75 && h < 5;
}
export function isSurpriseHour(h: number): boolean {
  return (h >= 5 && h < 8) || (h >= 11.5 && h < 13.75) || h >= 22 || (h >= 0 && h < 1.75);
}

function scheduleSurprise(s: GameState, b: BotMind, now: number): void {
  const r = b.routine!;
  syncRoutineLogin(b);
  const n = (r.surprises ?? 0) + 1;
  r.surprises = n;
  const roll = (salt: string) => unit(r.key + ':surprise:' + n + ':' + salt);
  let members: string[] = [];
  if (s.alliance?.members.includes(b.id)) members = s.alliance.members;
  else {
    const ai = s.kingdom?.aiAlliances.find((a) => a.members.includes(b.id));
    if (ai) members = ai.members;
    else if (s.multiplayer) {
      const w = humanAllianceWorld(s);
      for (const p of Object.values(w?.players ?? {})) {
        if (p.alliance?.members?.includes(b.id)) { members = p.alliance.members ?? []; break; }
      }
    }
  }
  const offset = allianceRoutineOffset(s, b.id, members);
  const after = now + Math.round((3 + roll('gap') * 11) * HOUR);
  const kind = roll('window');
  const x = roll('minute');
  const target = kind < 0.34 ? 5.1 + x * 2.6
    : kind < 0.67 ? 11.5 + x * 2
    : kind < 0.9 ? 22.1 + x * 1.7 : 0.1 + x * 1.4;
  const d = routineDate({ timeZone: r.timeZone, timeOffset: offset }, after);
  const h = clockHour(d);
  let delta = target - h;
  if (delta < 0) delta += 24;
  r.surpriseAt = after + Math.max(1, Math.round(delta * 60)) * MIN;
  b.nextLoginAt = earliestLogin(r);
}

export function routineSurpriseDue(b: BotMind, now: number): boolean {
  const at = b.routine?.surpriseAt;
  return at !== undefined && now >= at;
}

/** Take the planned surprise check-in and plan a different irregular time for the next one. */
export function takeSurpriseCheckIn(s: GameState, b: BotMind, now: number): boolean {
  const r = b.routine!;
  syncRoutineLogin(b);
  const planned = r.surpriseAt ?? now;
  scheduleSurprise(s, b, now);
  if (now - planned > 30 * MIN) return false;
  const c = s.botRallyTimes;
  if (c) {
    const surprise = c.surprise ?? 0;
    const total = c.evening + c.other + surprise;
    if (surprise > 0 && (surprise + 1) / (total + 1) > 0.2) return false;
  }
  return true;
}

export function isSurpriseRally(s: GameState, id: string): boolean {
  return !!s.botRallyTimes?.surpriseIds?.includes(id);
}

export function markSurpriseRally(s: GameState, leaderId: string, id: string): void {
  const b = s.bots.find((x) => x.id === leaderId);
  if (!b || rallyActions.get(b) !== 'surprise') return;
  const c = (s.botRallyTimes ??= { evening: 0, other: 0 });
  c.surpriseIds = [...(c.surpriseIds ?? []).slice(-39), id];
}

/** Clock offset shared by the largest group of an alliance's members. Human members use the world's clock. */
export function allianceRoutineOffset(s: GameState, leaderId: string, members: string[]): number {
  const counts = new Map<number, number>();
  const ids = new Set([leaderId, ...members]);
  const bots = new Map(s.bots.map((b) => [b.id, b]));
  for (const id of ids) {
    const offset = bots.get(id)?.routine?.timeOffset ?? 0;
    counts.set(offset, (counts.get(offset) ?? 0) + 1);
  }
  const leader = bots.get(leaderId)?.routine?.timeOffset ?? 0;
  let best = leader;
  for (const [offset, n] of counts) {
    if (n > (counts.get(best) ?? 0)) best = offset;
  }
  return best;
}

export function allianceRallyEvening(s: GameState, leaderId: string, now: number, offset: number): boolean {
  const b = s.bots.find((x) => x.id === leaderId);
  const d = routineDate({ timeZone: b?.routine?.timeZone, timeOffset: offset as BotRoutine['timeOffset'] }, now);
  const h = d.getHours() + d.getMinutes() / 60;
  return h >= 18 && h < 22;
}

/** Prefer the alliance's evening peak for bot-led alliance rallies. */
/** Keep the weekly number of bot-led alliance rallies near the approved pace. */
function routineRallyPaceAllowed(s: GameState, leaderId: string, now: number): boolean {
  const recent = s.botRallyTimes?.recent ?? [];
  let day = 0, three = 0;
  for (const t of recent) {
    if (now - t < 24 * HOUR) day++;
    if (now - t < 72 * HOUR) three++;
  }
  const b = s.bots.find((x) => x.id === leaderId)!;
  const roll = unit(b.routine!.key + ':' + (b.routine!.sessionAt ?? now) + ':' + Math.floor(now / (10 * MIN)) + ':rally-pace');
  let chance = 1;
  if (rallyActions.get(b) === 'surprise') return day < 12 && three < 31;
  if (day >= 12 || three >= 30) return false;
  if (day >= 10 || three >= 27) chance = 0.5;
  else if (day >= 9 || three >= 24) chance = 0.8;
  return roll < chance;
}

export function routineRallyTimeAllowed(s: GameState, leaderId: string, now: number, members: string[]): boolean {
  const b = s.bots.find((x) => x.id === leaderId);
  if (!b?.routine) return true;
  if (!routineRallyPaceAllowed(s, leaderId, now)) return false;
  const offset = allianceRoutineOffset(s, leaderId, members);
  const c = s.botRallyTimes ?? { evening: 0, other: 0 };
  if (allianceRallyEvening(s, leaderId, now, offset) && rallyActions.get(b) !== 'surprise') return true;
  if (rallyActions.get(b) === 'surprise') {
    if (!b.routine.tactician) return false;
    for (const t of [now, now + 10 * MIN]) {
      const h = clockHour(routineDate({ timeZone: b.routine.timeZone, timeOffset: offset }, t));
      const world = clockHour(routineDate({ timeZone: b.routine.timeZone }, t));
      if (!isSurpriseHour(h) || deepNight(h) || deepNight(world)) return false;
    }
    return true;
  }
  const local = clockHour(routineDate({ timeZone: b.routine.timeZone, timeOffset: offset }, now));
  if (local >= 2 && local < 5) return false;
  const evening = c.evening + 3, total = c.evening + c.other + (c.surprise ?? 0) + 4;
  const share = evening / total;
  // Keep evenings dominant while leaving room for surprise rallies and a few other times.
  const otherShare = (c.other + 1) / total;
  if (c.other >= 3 && otherShare >= 0.12) return false;
  // Stable throughout one session, including a scout returning later.
  const allowance = share >= 0.72 ? 0.3 : share >= 0.64 ? 0.12 : 0.04;
  return unit(b.routine.key + ':' + (b.routine.sessionAt ?? now) + ':rally-time') < allowance;
}

export function recordRoutineRallyTime(s: GameState, leaderId: string, now: number, members: string[]): void {
  const b = s.bots.find((x) => x.id === leaderId);
  if (!b?.routine) return;
  const c = (s.botRallyTimes ??= { evening: 0, other: 0 });
  c.recent = [...(c.recent ?? []).filter((t) => now - t < 72 * HOUR), now];
  const offset = allianceRoutineOffset(s, leaderId, members);
  if (rallyActions.get(b) === 'surprise') c.surprise = (c.surprise ?? 0) + 1;
  else if (allianceRallyEvening(s, leaderId, now, offset)) c.evening++; else c.other++;
  // Gradually forget older rallies so changing alliances are reflected.
  if (c.evening + c.other + (c.surprise ?? 0) > 80) {
    c.evening = Math.round(c.evening / 2);
    c.other = Math.round(c.other / 2);
    if (c.surprise !== undefined) c.surprise = Math.round(c.surprise / 2);
  }
}

const clocks = new WeakMap<GameState, number>();
export function routineNow(s: GameState): number {
  const c = clocks.get(s);
  return c === undefined ? s.lastTick : Math.max(c, s.lastTick);
}
export function withRoutineTime<T>(s: GameState, now: number, fn: () => T): T {
  const had = clocks.has(s);
  const prev = clocks.get(s) ?? 0;
  clocks.set(s, now);
  try { return fn(); }
  finally {
    if (had) clocks.set(s, prev);
    else clocks.delete(s);
  }
}

export interface HumanMedian { power: number; castle: number; }
const medians = new WeakMap<GameState, { at: number; humans: number; value: HumanMedian | null }>();

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const m = Math.floor(values.length / 2);
  return values.length % 2 ? values[m] : (values[m - 1] + values[m]) / 2;
}

export function humanOwners(s: GameState): string[] {
  if (!s.multiplayer) return s.towns.some((t) => t.owner === 'player') ? ['player'] : [];
  const w = humanAllianceWorld(s);
  if (!w) return [];
  return Object.values(w.players).map((p) => w.bound === p.userId ? 'player' : p.ownerKey);
}

export function humanMedian(s: GameState): HumanMedian | null {
  const cached = medians.get(s);
  // Binding changes owner names but not the set of human lords.
  const now = routineNow(s);
  const humans = humanOwners(s).length;
  if (cached && cached.at === now && cached.humans === humans) return cached.value;
  const owners = humanOwners(s);
  let value: HumanMedian | null = null;
  if (owners.length) {
    const totals = powerTotals(s);
    const powers: number[] = [], castles: number[] = [];
    for (const owner of owners) {
      const t = s.towns.find((x) => x.owner === owner);
      if (!t) continue;
      powers.push(totals.get(owner) ?? 0);
      castles.push(t.buildings.castle ?? 1);
    }
    if (powers.length) value = { power: median(powers), castle: median(castles) };
  }
  medians.set(s, { at: now, humans, value });
  return value;
}

export function botPace(s: GameState, id: string): { power: boolean; castle: boolean } {
  const m = humanMedian(s);
  if (!m) return { power: false, castle: false };
  const t = s.towns.find((x) => x.owner === id);
  if (!t) return { power: false, castle: false };
  // Reuse the same cached median, but read the bot's current power only when it can act.
  const power = powerSnapshot(s).get(id) ?? 0;
  return {
    power: m.power > 0 && power >= Math.max(m.power * 3, m.power + 900),
    castle: m.castle > 0 && (t.buildings.castle ?? 1) >= Math.max(m.castle * 1.5, m.castle + 5),
  };
}

const snapshots = new WeakMap<GameState, { at: number; value: Map<string, number> }>();
function powerSnapshot(s: GameState): Map<string, number> {
  const c = snapshots.get(s);
  if (c && c.at === routineNow(s)) return c.value;
  const value = powerTotals(s);
  snapshots.set(s, { at: routineNow(s), value });
  return value;
}

export function setHumanPresence(s: GameState, owner: string, at: number, online: boolean): void {
  const list = (s.botHumanPresence ??= []);
  const p = list.find((x) => x.owner === owner);
  if (p) { p.seenAt = at; p.online = online; }
  else list.push({ owner, seenAt: at, online });
}

/** 0 = preferred or neutral, 1 = recently offline human, 2 = human away for at least six hours. */
export function humanAbsence(s: GameState, owner: string | null | undefined, now: number): 0 | 1 | 2 {
  if (!owner || !s.botHumanPresence) return 0;
  const p = s.botHumanPresence.find((x) => x.owner === owner);
  if (!p || p.online) return 0;
  const away = now - p.seenAt;
  if (away >= AWAY_AFTER_MS) return 2;
  return away > 0 ? 1 : 0;
}

export function targetAbsence(s: GameState, targetId: string, now: number): 0 | 1 | 2 {
  if (!s.botHumanPresence?.length) return 0;
  const town = s.towns.find((t) => t.id === targetId);
  if (town) return humanAbsence(s, town.owner, now);

  let alliance: string | null = null;
  for (const a of s.territory?.alliances ?? []) {
    if (a.structures.some((st) => st.id === targetId)) { alliance = a.allianceKey; break; }
  }
  if (alliance === null) {
    const g = s.kingdom?.gates?.find((x) => x.id === targetId) ?? s.kingdom?.towers?.find((x) => x.id === targetId);
    const dock = s.trade?.docks?.find((x) => x.id === targetId);
    const lm = s.landmarks?.find((x) => x.id === targetId);
    const h = lm ?? g ?? dock;
    if (!h) return 0;
    if (s.botHumanPresence.some((p) => p.owner === h.owner)) return humanAbsence(s, h.owner, now);
    alliance = h.allianceHolder ?? null;
  }
  if (!alliance) return 0;
  return allianceAbsence(s, alliance, now);
}

export function allianceAbsence(s: GameState, alliance: string, now: number): 0 | 1 | 2 {
  const direct = s.botHumanPresence?.find((p) => p.owner === alliance);
  if (direct) return humanAbsence(s, alliance, now);
  let humans: string[] = [];
  if (!s.multiplayer) {
    if (alliance === 'player') humans = ['player'];
  } else {
    const w = humanAllianceWorld(s);
    if (w) {
      const al = w.alliances.find((a) => a.id === alliance || (alliance === 'player' && w.bound && w.players[w.bound]?.allianceId === a.id));
      if (al) {
        const worldAl = w.alliances.find((a) => a.id === al.id);
        for (const uid of worldAl?.members ?? []) {
          const p = w.players[uid];
          if (p && p.allianceId === al.id) humans.push(w.bound === uid ? 'player' : p.ownerKey);
        }
      }
    }
  }
  if (!humans.length) return 0;
  return Math.min(...humans.map((h) => humanAbsence(s, h, now))) as 0 | 1 | 2;
}

/** Stable within an hour so scouting, validating and launching agree. Rare, never an absolute shield. */
export function targetPresenceAllowed(s: GameState, b: BotMind, targetId: string, now: number): boolean {
  if (s.allianceWars && WAR_HOOKS.truce?.(s, b.id, targetId, now)) return false;
  if (!b.routine) return true;
  const absence = targetAbsence(s, targetId, now);
  if (absence === 0) return true;
  const roll = unit(b.routine.key + ':' + targetId + ':' + Math.floor(now / (2 * HOUR)) + ':presence');
  return roll < (absence === 2 ? 0.05 : 0.35);
}

function dailyAttackLimit(r: BotRoutine, day: string): number {
  const base = r.persona === 'dedicated' ? 3 : r.persona === 'regular' ? 2 : 1;
  return base + (unit(r.key + ':' + day + ':daily-attacks') < 0.35 ? 1 : 0);
}
function attacksToday(r: BotRoutine, now: number): number {
  return r.attackDay === dayKey(routineDate(r, now)) ? (r.dailyAttacks ?? 0) : 0;
}
function dailyAttacksExhausted(r: BotRoutine, now: number): boolean {
  const day = dayKey(routineDate(r, now));
  return r.attackDay === day && (r.dailyAttacks ?? 0) >= dailyAttackLimit(r, day);
}

export function routineAllowsAttack(s: GameState, owner: string, targetId: string, now: number): boolean {
  if (!owner.startsWith('bot')) return true;
  if (s.allianceWars && WAR_HOOKS.truce?.(s, owner, targetId, now)) return false;
  const b = s.bots.find((x) => x.id === owner);
  const r = b?.routine;
  if (!b || !r) return true;
  if (botInactive(b, now)) return false;
  const rallyMode = rallyActions.get(b);
  if (rallyMode === 'surprise') {
    if (dailyAttacksExhausted(r, now)) return false;
    if (humanTargetIsAway(s, targetId, now)) return false;
    return targetPresenceAllowed(s, b, targetId, now);
  }
  if (botRoutineStatus(b, now) !== 'free') return false;
  if (quickActions.has(b)) return false;
  if (rallyMode === 'rally') {
    return !dailyAttacksExhausted(r, now) && targetPresenceAllowed(s, b, targetId, now);
  }
  if ((r.attackUntil ?? 0) < now || dailyAttacksExhausted(r, now)) return false;
  if ((r.sessionAttacks ?? 0) === 0 && r.lastAttackAt !== undefined && now - r.lastAttackAt < PERSONA_ACTIVITY[r.persona].attackGap) return false;
  return targetPresenceAllowed(s, b, targetId, now);
}

export function recordRoutineAttack(s: GameState, owner: string, now: number): void {
  const b = s.bots.find((x) => x.id === owner);
  if (!b?.routine) return;
  const r = b.routine;
  r.lastAttackAt = now;
  r.attackCount = (r.attackCount ?? 0) + 1;
  const today = attacksToday(r, now) + 1;
  r.attackDay = dayKey(routineDate(r, now));
  r.dailyAttacks = today;
  if (dailyAttacksExhausted(r, now)) {
    r.sessionAttacks = 0;
    r.attackUntil = 0;
    return;
  }
  const second = r.persona === 'dedicated' ? 0.7 : r.persona === 'regular' ? 0.5 : 0.35;
  if ((r.sessionAttacks ?? 0) === 0 && routineRoll(b, now, 'second-attack-' + r.attackCount) < second) {
    r.sessionAttacks = 1;
  } else {
    r.sessionAttacks = 0;
    r.attackUntil = 0;
  }
}

export function chooseBotSession(_s: GameState, b: BotMind, now: number, isBreak = false): BotSession {
  const r = b.routine!;
  r.visits = (r.visits ?? 0) + 1;
  r.sessionAt = now;
  const previousUntil = r.attackUntil ?? 0;
  r.attackUntil = 0;
  if (isBreak) {
    r.session = 'break';
    r.followUp = false;
    const d = routineDate(r, now);
    const h = d.getHours() + d.getMinutes() / 60;
    const lunch = r.lunchStart ?? 12;
    r.sessionMinutes = h >= lunch && h < lunch + 0.5 ? 5 + routineRoll(b, now, 'lunch-duration') * 3
      : 2 + routineRoll(b, now, 'break-duration');
    return 'break';
  }
  const a = PERSONA_ACTIVITY[r.persona];
  const roll = routineRoll(b, now, 'session');
  let session: BotSession = roll < a.idle ? 'idle'
    : roll < a.idle + a.social ? 'social'
    : roll < a.idle + a.social + a.short ? 'short' : 'full';

  // Keep the additional visits from raising the approved weekly development pace.
  if ((session === 'full' || session === 'short') && routineRoll(b, now, 'development-balance') < 0.3) session = 'social';
  r.session = session;
  delete r.sessionMinutes;
  const ready = !dailyAttacksExhausted(r, now) && (r.lastAttackAt === undefined || now - r.lastAttackAt >= a.attackGap);
  const pending = previousUntil >= now && ready;
  if (session !== 'idle' && ready && (pending || routineRoll(b, now, 'attack') < a.attack * (session === 'social' ? 0.6 : 1) * (dayOff(r, routineDate(r, now)) ? 0.6 : 0.8))) {
    r.attackUntil = now + 3 * HOUR;
    r.sessionAttacks = pending && r.sessionAttacks ? r.sessionAttacks : 0;
  }
  r.followUp = session === 'full' && r.persona !== 'casual' && routineRoll(b, now, 'another') < (r.persona === 'dedicated' ? 0.45 : 0.25);
  return session;
}

/** Central growth limit. Existing buildings, troops and queued work are never removed. */
export function routineAllowsGrowth(s: GameState, owner: string, castle = false): boolean {
  if (!owner.startsWith('bot')) return true;
  const b = s.bots.find((x) => x.id === owner);
  if (!b?.routine) return true;
  if (botInactive(b, routineNow(s))) return false;
  if (quickActions.has(b)) return false;
  const pace = botPace(s, owner);
  if (!pace.power && !(castle && pace.castle)) return true;
  return routineRoll(b, routineNow(s), castle ? 'limit-castle' : 'limit-growth') < 0.65;
}


// ---------- planned breaks and Sunday Siege schedules ----------
const DAY = 24 * HOUR;


export function allianceLeaderIds(s: GameState): Set<string> {
  const out = new Set<string>();
  for (const ai of s.kingdom?.aiAlliances ?? []) {
    const id = ai.founder && ai.members.includes(ai.founder) ? ai.founder : ai.members[0];
    if (id) out.add(id);
    if (ai.founder) out.add(ai.founder);
  }
  const w = humanAllianceWorld(s);
  if (w) for (const al of w.alliances) {
    out.add(al.leaderId);
    const owner = w.players[al.leaderId]?.ownerKey;
    if (owner) out.add(owner);
  }
  return out;
}

function clearInactive(b: BotMind, now: number): void {
  const r = b.routine!;
  delete r.inactiveFrom;
  delete r.inactiveUntil;
  delete r.inactiveExtended;
  r.inactiveReturnedAt = now;
  r.followUp = false;
  r.quickResponse = false;
  r.mainAt = now;
  r.quickAt = scheduleQuick(b, now);
  if (r.surpriseAt !== undefined && r.surpriseAt <= now) r.surpriseAt = now + 2 * DAY + Math.floor(unit(r.key + ':' + now + ':back') * 3 * DAY);
  b.nextLoginAt = now;
}

/** Skip a due login without doing anything while the lord is away. */
export function holdInactiveBot(b: BotMind): void {
  const r = b.routine!;
  const until = r.inactiveUntil!;
  r.followUp = false;
  r.quickResponse = false;
  r.mainAt = until;
  r.quickAt = until + 3 * HOUR;
  if (r.surpriseAt !== undefined && r.surpriseAt <= until) r.surpriseAt = until + 2 * DAY + Math.floor(unit(r.key + ':' + until + ':away-surprise') * 3 * DAY);
  b.nextLoginAt = until;
}

function rallyInProgress(s: GameState): Set<string> {
  const out = new Set<string>();
  const w = humanAllianceWorld(s);
  const list = [s.alliance, ...(w ? Object.values(w.players).map((p) => p.alliance as GameState['alliance']) : [])];
  for (const a of list) if (a) for (const r of [...(a.alliedRallies ?? []), ...(a.counterRallies ?? [])]) {
    if (r.phase === 'prep') {
      out.add(r.leaderId);
      for (const j of r.joined) out.add(j.owner);
    }
  }
  return out;
}

function planSiege(s: GameState, b: BotMind, now: number): void {
  const r = b.routine!;
  const d = new Date(now);
  const sunday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (d.getDay() === 0 ? 0 : 7 - d.getDay()));
  let event = sunday.getTime();
  const preview = s.kingdom?.event?.preview;
  if (preview) {
    // Solo previews start at an arbitrary time; use the current phase.
    const cur = r.siegePlan;
    if (!cur || cur.event > now || now - cur.event >= DAY) {
      event = preview.phaseStartedAt - (preview.phase === 'vanguard' ? 0 : preview.phase === 'siege' ? 6 : 20) * HOUR;
    } else event = cur.event;
  }
  if (now < event - 36 * HOUR) {
    if (r.siegePlan && now >= r.siegePlan.event + DAY) delete r.siegePlan;
    return;
  }
  if (r.siegePlan?.event === event && r.siegePlan.version === 2) return;
  const roll = (salt: string) => unit(r.key + ':siege:' + event + ':' + salt);
  const base = r.persona === 'casual' ? 0.85 : r.persona === 'regular' ? 0.99 : 1;
  const attend = roll('attend') < (r.tactician ? Math.max(base, 0.98) : base);
  const windows: { from: number; until: number }[] = [];
  const logins: number[] = [];
  if (attend) {
    // Align allies loosely around the same event times.
    const group = s.kingdom?.aiAlliances.find((a) => a.members.includes(b.id))?.id ?? 'alliance';
    const candidates: { at: number; score: number }[] = [];
    for (let h = 6; h <= 23; h++) {
      const at = event + h * HOUR + Math.floor(roll('minute:' + h) * 4) * 10 * MIN;
      const local = routineDate(r, at);
      const lh = local.getHours() + local.getMinutes() / 60;
      const early = r.persona === 'casual' ? 7 : 6;
      const late = r.persona === 'casual' ? 23 : 23.75;
      if (lh < early || lh > late) continue;
      if (!preview && at < now - 2 * HOUR) continue;
      const favored = 12 + routineHash(s.seed + ':' + group + ':' + event + ':siege-group') % 3;
      const sleeping = routineIsSleeping(r, at);
      const score = roll('hour:' + h) * 0.45 - Math.abs(h - favored) * 0.25 - (sleeping ? 1.2 : 0);
      candidates.push({ at, score });
    }
    candidates.sort((a, c) => c.score - a.score);
    const length = (r.persona === 'casual' ? 2 : r.persona === 'regular' ? 3 : 4) * HOUR;
    if (candidates[0]) windows.push({ from: candidates[0].at, until: Math.min(event + DAY, candidates[0].at + length) });
    if (windows.length === 0) {
      // Make a short visit even when the event overlaps another time zone's late evening.
      for (let h = 6; h <= 23; h++) {
        const at = event + h * HOUR + Math.floor(roll('fallback') * 4) * 10 * MIN;
        const lh = routineDate(r, at).getHours();
        if (at > now && lh >= 5 && lh <= 23 && !routineIsSleeping(r, at)) {
          windows.push({ from: at, until: Math.min(event + DAY, at + 2 * HOUR) });
          break;
        }
      }
    }
    if (r.persona === 'dedicated' || r.persona === 'regular' || r.tactician) {
      const second = candidates.find((c) => windows.every((w) => Math.abs(c.at - w.from) >= 5 * HOUR));
      if (second) windows.push({ from: second.at, until: Math.min(event + DAY, second.at + length) });
    }
    if (!windows.length && preview) windows.push({ from: now + 5 * MIN, until: Math.min(event + DAY, now + 2 * HOUR) });
    windows.sort((a, c) => a.from - c.from);

    // One preparation visit during the preceding day, if an ordinary visit may be too late to stage.
    const prepStart = event - 18 * HOUR;
    let prep: number | undefined;
    for (let t = Math.max(now + 10 * MIN, prepStart + Math.floor(roll('prep') * 6 * HOUR)); t < event + 4 * HOUR; t += 30 * MIN) {
      const local = routineDate(r, t);
      const h = local.getHours();
      if (!botInactive(b, t) && !routineIsSleeping(r, t) && h >= 8 && h < 22) { prep = Math.ceil(t / (5 * MIN)) * 5 * MIN; break; }
    }
    if (prep !== undefined) logins.push(prep);
    if (windows.length) {
      const staging = windows[0].from - (30 + Math.floor(roll('stage') * 4) * 15) * MIN;
      if (staging > now) logins.push(staging);
      for (const w of windows) {
        const first = Math.max(w.from, now + MIN);
        logins.push(first);
        for (let t = first + 60 * MIN; t < w.until; t += 60 * MIN) logins.push(t);
      }
    }
    logins.sort((a, c) => a - c);
  }
  const previous = r.siegePlan?.event === event ? r.siegePlan : undefined;
  r.siegePlan = { event, attend: attend && windows.length > 0, windows, logins, version: 2,
    ...(previous?.preparedAt !== undefined ? { preparedAt: previous.preparedAt } : {}),
    ...(previous?.staged ? { staged: true } : {}) };
  const planned = logins.find((t) => t > now);
  if (planned !== undefined && !botInactive(b, now) && planned < b.nextLoginAt) {
    syncRoutineLogin(b);
    r.mainAt = Math.min(r.mainAt ?? b.nextLoginAt, planned);
    b.nextLoginAt = earliestLogin(r);
  }
}

/** Deterministic migration and ongoing breaks. Towns and their possessions are left untouched. */
export function updateBotLife(s: GameState, now: number, force = false): void {
  if (!s.kingdom || !s.bots?.length) return;
  const last = s.botLifeCheckedAt;
  const missing = s.bots.some((b) => b.routine && b.routine.lifeVersion !== 1);
  const due = s.bots.some((b) => b.routine?.inactiveUntil !== undefined && now >= b.routine.inactiveUntil);
  if (!force && !missing && !due && last !== undefined && now >= last && now - last < 15 * MIN) return;
  s.botLifeCheckedAt = now;
  const leaders = allianceLeaderIds(s);
  for (const b of s.bots) {
    const r = b.routine;
    if (!r) continue;
    if (r.inactiveUntil !== undefined && (now >= r.inactiveUntil || leaders.has(b.id))) clearInactive(b, now);
  }

  const total = s.bots.length;
  let inactive = s.bots.filter((b) => botInactive(b, now)).length;
  // New Solo kingdoms settle in before some lords start taking longer breaks.
  const settled = !!s.multiplayer || now - s.createdAt >= DAY;
  if (settled && total >= 12) {
    const target = Math.max(1, Math.round(total * 0.065));
    const lower = Math.max(1, Math.min(target, Math.floor(total * 0.06)));
    const upper = Math.max(target, Math.floor(total * 0.08));
    if (inactive < lower || (missing && inactive < target)) {
      const busy = rallyInProgress(s);
      const candidates = s.bots.filter((b) => {
        const r = b.routine;
        if (!r || botInactive(b, now) || leaders.has(b.id) || busy.has(b.id)) return false;
        if (r.inactiveReturnedAt !== undefined && now - r.inactiveReturnedAt < 5 * DAY) return false;
        return s.towns.some((t) => t.owner === b.id);
      }).map((b) => {
        const r = b.routine!;
        const weight = r.persona === 'casual' ? 10 : r.persona === 'regular' ? 2 : 0.4;
        const u = (routineHash(r.key + ':break:' + (r.inactiveCycle ?? 0) + ':' + Math.floor(now / HOUR)) + 0.5) / 4294967296;
        return { b, score: -Math.log(u) / weight };
      }).sort((a, c) => a.score - c.score || (a.b.id < c.b.id ? -1 : 1));
      for (const { b } of candidates) {
        if (inactive >= Math.min(target, upper)) break;
        const r = b.routine!;
        const cycle = r.inactiveCycle ?? 0;
        const roll = (salt: string) => unit(r.key + ':break:' + cycle + ':' + salt);
        const initial = (3 + roll('initial') * 4) * DAY;
        const extended = roll('extended') >= 0.5;
        const duration = extended ? (14 + roll('long') * 7) * DAY : initial;
        // Stagger the first migration so not every returning lord comes back together.
        const elapsed = r.lifeVersion !== 1 ? duration * roll('elapsed') * 0.75 : 0;
        r.inactiveCycle = cycle + 1;
        r.inactiveFrom = now;
        r.inactiveUntil = now + Math.round(duration - elapsed);
        r.inactiveExtended = extended;
        holdInactiveBot(b);
        inactive++;
      }
    }
  }
  for (const b of s.bots) {
    if (!b.routine) continue;
    b.routine.lifeVersion = 1;
    planSiege(s, b, now);
  }
}

declare module './types' {
  interface GameState { botLifeCheckedAt?: number }
}
