// Current event time; GameState.lastTick is only advanced at the end of a whole tick.
// SECRET bot behavior. Never expose these personas, schedules or presence data to players.
import type { BotMind, GameState } from './types';
import { humanAllianceWorld } from './humanAlliances';
import { powerTotals } from './power';

const MIN = 60_000;
const HOUR = 60 * MIN;
export const AWAY_AFTER_MS = 6 * HOUR;

export type BotPersona = 'casual' | 'regular' | 'dedicated';
export type BotSession = 'idle' | 'social' | 'short' | 'full' | 'break';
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
}

declare module './types' {
  interface BotMind { routine?: BotRoutine; }
  interface GameState {
    botRoutineV1?: boolean;
    botHumanPresence?: { owner: string; seenAt: number; online: boolean }[];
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
  if (s.multiplayer) b.routine.timeZone = 'America/New_York';
  b.sleepStart = sleepStart;
  b.sleepEnd = (sleepStart + sleepHours) % 24;
  b.groggyWakeAt = null;
  const g = s.botGrowth?.[b.id];
  if (g) {
    g.followUp = false; g.session = 0;
  }
}

/** Adds hidden routines without changing castles, resources, troops or alliances. */
export function migrateBotRoutines(s: GameState): number {
  let n = 0;
  for (const b of s.bots ?? []) {
    if (!b.routine) { assignBotRoutine(s, b); n++; }
    else if (s.multiplayer && !b.routine.timeZone) b.routine.timeZone = 'America/New_York';
  }
  s.botRoutineV1 = true;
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
function routineDate(r: BotRoutine, ms: number): RoutineDate {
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

export function botRoutineStatus(b: BotMind, ms: number): BotRoutineStatus {
  const r = b.routine;
  if (!r) return 'free';
  const d = routineDate(r, ms);
  const day = d.getDay();
  const h = d.getHours() + d.getMinutes() / 60;
  if (routineIsSleeping(r, ms)) return 'sleep';
  const key = r.key + ':' + dayKey(d);
  if (unit(key + ':offline') < PERSONA_ACTIVITY[r.persona].offline) return 'offline';
  const weekend = day === 0 || day === 6;
  if (!weekend && h >= r.workStart && h < r.workStart + r.workHours) return 'work';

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

/** Index of a rare scheduled break check-in, or null. */
export function workBreakCheck(b: BotMind, ms: number): string | null {
  const r = b.routine;
  if (!r || botRoutineStatus(b, ms) !== 'work') return null;
  const d = routineDate(r, ms);
  const h = d.getHours() + d.getMinutes() / 60;
  const day = dayKey(d);
  const breaks = [r.workStart + 2.25, r.workStart + 4.25];
  for (let i = 0; i < breaks.length; i++) {
    const id = day + ':' + i;
    if (r.lastWorkCheck === id) continue;
    if (h >= breaks[i] && h < breaks[i] + 0.5 &&
        unit(r.key + ':' + id + ':work-check') < PERSONA_ACTIVITY[r.persona].workCheck * (i === 1 ? 1 : 0.5)) return id;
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
  const weekend = d.getDay() === 0 || d.getDay() === 6;
  let minutes = a.interval[0] + (a.interval[1] - a.interval[0]) * routineRoll(b, now, 'interval');
  if (weekend) minutes *= 0.8;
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
  if (!b.routine) return true;
  const absence = targetAbsence(s, targetId, now);
  if (absence === 0) return true;
  const roll = unit(b.routine.key + ':' + targetId + ':' + Math.floor(now / (2 * HOUR)) + ':presence');
  return roll < (absence === 2 ? 0.05 : 0.35);
}

function dailyAttackLimit(r: BotRoutine, day: string): number {
  const base = r.persona === 'dedicated' ? 3 : r.persona === 'regular' ? 2 : 1;
  return base + (unit(r.key + ':' + day + ':daily-attacks') < 0.55 ? 1 : 0);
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
  const b = s.bots.find((x) => x.id === owner);
  const r = b?.routine;
  if (!b || !r) return true;
  if (botRoutineStatus(b, now) !== 'free') return false;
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
    return 'break';
  }
  const a = PERSONA_ACTIVITY[r.persona];
  const roll = routineRoll(b, now, 'session');
  let session: BotSession = roll < a.idle ? 'idle'
    : roll < a.idle + a.social ? 'social'
    : roll < a.idle + a.social + a.short ? 'short' : 'full';

  r.session = session;
  const ready = !dailyAttacksExhausted(r, now) && (r.lastAttackAt === undefined || now - r.lastAttackAt >= a.attackGap);
  const pending = previousUntil >= now && ready;
  if (session !== 'idle' && ready && (pending || routineRoll(b, now, 'attack') < a.attack * (session === 'social' ? 0.6 : 1))) {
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
  const pace = botPace(s, owner);
  if (!pace.power && !(castle && pace.castle)) return true;
  return routineRoll(b, routineNow(s), castle ? 'limit-castle' : 'limit-growth') < 0.65;
}
