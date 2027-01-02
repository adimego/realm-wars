// SECRET bot behavior. Never expose these decisions or their saved memory to players.
import type { BotMind, GameState, Town, Troops } from './types';
import { UNIT_IDS } from '../config/units';
import { allianceKeyOf, gatesOf, holdingAllianceKey, holdsForLord, strongholdById, zoneAt, tooCloseToGate, GRAND_PALACE_ID } from './kingdom';
import { isAllianceKey, humanAllianceWorld } from './humanAlliances';
import { allianceTerritory, connectedTerritoryNodes, inConnectedTerritory, radiusOf, territoryGapTo, membersOfKey } from './territory';
import { landmarksOf, landmarkDef } from './landmarks';
import { canRelocateTo, relocateTown, usesJoinMove } from './relocation';
import { activeJoinMove } from './allianceJoinMove';
import {
  botRoutineStatus, routineCanHelpAlliance, routineHash, routineQuickActive, isSurpriseRally,
  allianceRallyEvening, allianceRoutineOffset, targetPresenceAllowed,
} from './botRoutine';
import { scoutWorld } from './multiplayerScout';

const MIN = 60_000;
const HOUR = 60 * MIN;

export type TeleportReason = 'regroup' | 'rally' | 'defend' | 'siege';

export interface BotMoveMemory {
  lastAt?: number;
  lastReason?: TeleportReason;
  defenseId?: string;
  defenseUntil?: number;
}

declare module './types' {
  interface BotMind { moveMemory?: BotMoveMemory; }
}

type Point = { x: number; y: number };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const count = (t: Troops) => UNIT_IDS.reduce((n, u) => n + (t[u] ?? 0), 0);
const roll = (b: BotMind, salt: string) => routineHash((b.routine?.key ?? b.id) + ':move:' + salt) / 4294967296;

export const teleportTrace: { current: null | ((reason: TeleportReason) => void); done: null | (() => void) } = { current: null, done: null };

export function teleportWeight(b: BotMind): number {
  const p = b.routine?.persona ?? 'regular';
  const base = p === 'dedicated' ? 1.4 : p === 'casual' ? 0.35 : 1;
  return b.routine?.tactician ? Math.max(1.5, base * 1.25) : base;
}

function allRallyLeaders(s: GameState): Set<string> {
  const out = new Set<string>();
  const w = scoutWorld(s);
  const add = (a: GameState['alliance'] | null | undefined, user?: string) => {
    if (!a) return;
    for (const r of [...(a.alliedRallies ?? []), ...(a.counterRallies ?? [])]) if (r.phase === 'prep') out.add(r.leaderId);
    if ((a.rallies ?? []).some((r) => r.phase === 'prep')) {
      if (user && w?.players[user]) out.add(w.players[user].ownerKey);
      else out.add('player');
    }
  };
  add(s.alliance);
  if (w) for (const p of Object.values(w.players)) if (p.userId !== w.bound) add(p.alliance, p.userId);
  return out;
}

export function botAllianceLeader(s: GameState, key: string): string | null {
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai) return (ai as typeof ai & { founder?: string }).founder ?? ai.members[0] ?? null;
  const w = humanAllianceWorld(s);
  if (w) {
    const members = membersOfKey(s, key);
    for (const al of w.alliances) {
      const lp = w.players[al.leaderId];
      if (al.id === key || (key === 'player' && al.members.some((id) => {
        const p = w.players[id];
        return !!p && (members.includes(p.ownerKey) || (w!.bound === id && members.includes('player')));
      }))) {
        if (!lp) continue;
        return w.bound === lp.userId ? 'player' : lp.ownerKey;
      }
    }
  }
  if (key === 'player') return 'player';
  return null;
}

function awake(b: BotMind, now: number): boolean {
  if (!b.routine) return true;
  return routineCanHelpAlliance(b, now) || (b.routine.session === 'break' && botRoutineStatus(b, now) === 'work');
}

function canMove(s: GameState, b: BotMind, now: number): boolean {
  if (!s.kingdom || !awake(b, now)) return false;
  if (b.routine?.inactiveUntil !== undefined && b.routine.inactiveUntil > now) return false;
  const t = s.towns.find((x) => x.owner === b.id);
  if (!t || t.siegeId) return false;
  if (s.marches.some((m) => m.owner === b.id)) return false;
  if (allRallyLeaders(s).has(b.id)) return false;
  // Additional natural pacing on top of the shared relocation cooldown.
  const last = b.moveMemory?.lastAt;
  const gap = (b.routine?.persona === 'casual' ? 24 : b.routine?.persona === 'dedicated' || b.routine?.tactician ? 3 : 8) * HOUR;
  if (last !== undefined && now - last < gap) return false;
  return true;
}

function move(s: GameState, b: BotMind, spot: Point, now: number, reason: TeleportReason, free = false): boolean {
  teleportTrace.current?.(reason);
  try {
    if (!relocateTown(s, b.id, spot.x, spot.y, now, free).ok) return false;
  } finally {
    teleportTrace.done?.();
  }
  b.moveMemory = { ...b.moveMemory, lastAt: now, lastReason: reason };
  return true;
}

/** Find a legal nearby castle location. Free alliance moves are used only when requested by this search. */
export function findBotMoveSpot(s: GameState, b: BotMind, near: Point, now: number, opts: {
  key: string; territoryOnly?: boolean; freeOnly?: boolean; preserveFree?: boolean; toward?: Point; minRadius?: number;
}): Point | null {
  const t = s.towns.find((x) => x.owner === b.id)!;
  const seed = roll(b, 'angle:' + Math.floor(now / MIN)) * Math.PI * 2;
  const radii = [180, 340, 520, 700, 900].filter((r) => r >= (opts.minRadius ?? 0));
  for (const r of radii) {
    const candidates: Point[] = [];
    for (let i = 0; i < 8; i++) {
      const a = seed + i * Math.PI / 4;
      candidates.push({ x: Math.round(near.x + Math.cos(a) * r), y: Math.round(near.y + Math.sin(a) * r) });
    }
    if (opts.toward) candidates.sort((a, c) => dist(a, opts.toward!) - dist(c, opts.toward!));
    for (const c of candidates) {
      if (opts.territoryOnly && !inConnectedTerritory(s, opts.key, c.x, c.y)) continue;
      const free = usesJoinMove(s, b.id, c.x, c.y, now);
      if (opts.freeOnly && !free) continue;
      if (opts.preserveFree && free) continue;
      if (dist(t, c) < 40) continue;
      if (tooCloseToGate(c.x, c.y, 'castle', opts.minRadius ?? 180)) continue;
      if (canRelocateTo(s, b.id, c.x, c.y, now).ok) return c;
    }
  }
  return null;
}

function stageNear(s: GameState, b: BotMind, t: Town, key: string, anchors: Point[], now: number, reason: TeleportReason, target: Point, minRadius = 180): boolean {
  for (const preserveFree of activeJoinMove(s, b.id, now) ? [true, false] : [false]) {
    for (const anchor of anchors) {
      const spot = findBotMoveSpot(s, b, anchor, now, {
        key, toward: target, preserveFree, minRadius: anchor === target && minRadius > 180 ? minRadius : 180,
      });
      if (spot && dist(spot, anchors[0]) < dist(t, anchors[0])) return move(s, b, spot, now, reason);
    }
  }
  return false;
}

/** Reused by rally staging and Sunday Siege preparation. */
export function stageBotNear(s: GameState, b: BotMind, destination: Point, target: Point, now: number, reason: 'rally' | 'siege'): boolean {
  const t = s.towns.find((x) => x.owner === b.id);
  const key = allianceKeyOf(s, b.id);
  if (!t || !key || !isAllianceKey(s, key) || !canMove(s, b, now)) return false;
  const anchors: Point[] = [destination];
  const friendly = gatesOf(s).filter((g) => holdsForLord(s, g, b.id)).sort((a, c) => dist(a, target) - dist(c, target));
  if (friendly.length) {
    const g = friendly[0];
    // Prefer the gate only when it is a useful forward position and the destination itself is that target.
    if (reason === 'siege') {
      anchors.length = 0;
      anchors.push(destination, g);
    } else anchors.push(g);
  }
  if (reason === 'rally') {
    // Joiners must reach the rally leader. Use the friendly gate closest to the target when it is nearer both the leader and the target route.
    const g = friendly[0];
    if (g && dist(g, destination) <= 1200 && dist(g, target) < dist(destination, target) && roll(b, 'gate:' + now) < 0.45) {
      anchors.length = 0;
      anchors.push(destination, g);
    } else anchors.length = 1;
  }
  return stageNear(s, b, t, key, anchors, now, reason, target, reason === 'siege' ? 380 : 180);
}

export interface StagingRally {
  id: string; targetId: string; startedAt: number; departsAt: number;
  joined: { owner: string; troops: Troops }[];
}

function locate(s: GameState, id: string): Point | null {
  return s.towns.find((t) => t.id === id) ?? strongholdById(s, id)?.sh ?? landmarksOf(s).find((l) => l.id === id)
    ?? s.territory?.alliances.flatMap((a) => a.structures).find((x) => x.id === id)
    ?? s.monsters.find((m) => m.id === id) ?? null;
}

function onBreak(b: BotMind): boolean {
  return routineQuickActive(b) || b.routine?.session === 'break' || b.routine?.session === 'quick';
}

function travel(s: GameState, id: string, a: Point, b: Point, troops: Troops): number {
  return engineHooks.current?.travelMs(s, id, dist(a, b) * 1.15, troops, undefined, 'reinforce') ?? Infinity;
}

/** Called just before a bot answers a rally. False means the bot stays out of this surprise rally. */
export function stageBotForRally(s: GameState, botId: string, r: StagingRally, leaderId: string, troops: Troops, now: number): boolean {
  const b = s.bots.find((x) => x.id === botId);
  if (!b?.routine || !s.kingdom) return true;
  const t = s.towns.find((x) => x.owner === botId);
  const lt = s.towns.find((x) => x.owner === leaderId);
  const key = allianceKeyOf(s, botId);
  if (!t || !lt || !key || key !== allianceKeyOf(s, leaderId) || !isAllianceKey(s, key)) return true;
  if (!awake(b, now)) return true;
  const d = dist(t, lt);
  const eta = travel(s, botId, t, lt, troops);
  const nearby = d <= 1200 && eta <= 15 * MIN;
  const surprise = isSurpriseRally(s, r.id);

  if (surprise) {
    if (nearby) return true;
    if (!onBreak(b)) return false;
    // A bot on a break may come, but only a minority move for an unannounced rally.
    if (roll(b, 'surprise:' + r.id) < Math.min(0.5, 0.25 * teleportWeight(b))) {
      stageBotNear(s, b, lt, locate(s, r.targetId) ?? lt, now, 'rally');
    }
    return true;
  }

  const evening = allianceRallyEvening(s, leaderId, r.startedAt, allianceRoutineOffset(s, leaderId, membersOfKey(s, key)));
  const inRange = zoneAt(t.x, t.y) === zoneAt(lt.x, lt.y)
    ? d <= 1500 && eta <= Math.max(10 * MIN, r.departsAt - now)
    : d <= 900 && eta <= Math.max(10 * MIN, r.departsAt - now);
  if (inRange) return true;

  const human = !leaderId.startsWith('bot');
  const allianceLeader = botAllianceLeader(s, key) === leaderId;
  let chance = evening ? 0.65 : 0.3;
  if (human || allianceLeader) chance += 0.2;
  chance = Math.min(0.95, chance * teleportWeight(b));
  if (roll(b, 'rally:' + r.id) >= chance) return true;

  const target = locate(s, r.targetId) ?? lt;
  if (stageBotNear(s, b, lt, target, now, 'rally')) b.moveMemory = { ...b.moveMemory, defenseId: undefined, defenseUntil: undefined };
  return true;
}

interface Threat { id: string; x: number; y: number; attackerAt: number; garrison: number; }

function threats(s: GameState, botId: string, key: string): Threat[] {
  const targets = new Map<string, Threat>();
  const add = (o: { id: string; x: number; y: number; owner?: string | null; garrison: Troops }, burning = false) => {
    let attackerAt = Infinity;
    for (const m of s.marches) {
      if (m.targetId !== o.id || m.phase !== 'outbound') continue;
      if (m.kind !== 'attack' && m.kind !== 'capture' && m.kind !== 'siege') continue;
      if (allianceKeyOf(s, m.owner) === key) continue;
      attackerAt = Math.min(attackerAt, m.arriveAt);
    }
    if (burning || attackerAt < Infinity) targets.set(o.id, { id: o.id, x: o.x, y: o.y, attackerAt, garrison: count(o.garrison) });
  };
  for (const m of s.marches) {
    if (m.phase !== 'outbound' || !['attack', 'capture', 'siege'].includes(m.kind)) continue;
    if (allianceKeyOf(s, m.owner) === key) continue;
    const g = gatesOf(s).find((x) => x.id === m.targetId);
    if (g && holdsForLord(s, g, botId)) { add(g); continue; }
    const l = landmarksOf(s).find((x) => x.id === m.targetId);
    if (l && l.owner !== null && holdingAllianceKey(s, l) === key && (l.id === GRAND_PALACE_ID || landmarkDef(l))) add(l);
    if (g || l) continue;
  }
  for (const st of allianceTerritory(s, key)?.structures ?? []) {
    if (st.kind === 'fortress' && (st.status === 'intact' || st.status === 'burning')) add(st, st.status === 'burning');
  }
  // Include other rallies that are already gathering against an alliance holding.
  const w = scoutWorld(s);
  const alliances = [s.alliance, ...(w ? Object.values(w.players).filter((p) => p.userId !== w.bound).map((p) => p.alliance) : [])];
  for (const a of alliances) {
    if (!a) continue;
    for (const r of [...(a.alliedRallies ?? []), ...(a.counterRallies ?? [])]) {
      if (r.phase !== 'prep' || allianceKeyOf(s, r.leaderId) === key) continue;
      const g = gatesOf(s).find((x) => x.id === r.targetId);
      const l = landmarksOf(s).find((x) => x.id === r.targetId);
      if (g && holdsForLord(s, g, botId) && !targets.has(g.id)) add(g, true);
      else if (l && l.owner !== null && holdingAllianceKey(s, l) === key && !targets.has(l.id)) add(l, true);
    }
  }
  return [...targets.values()];
}

function contingent(t: Town, share: number): Troops {
  const out: Troops = {};
  for (const u of UNIT_IDS) {
    const n = Math.floor((t.troops[u] ?? 0) * share);
    if (n > 0) out[u] = n;
  }
  return out;
}

function defend(s: GameState, b: BotMind, t: Town, key: string, now: number): boolean {
  const h = engineHooks.current;
  if (!h) return false;
  const list = threats(s, b.id, key).filter((x) => dist(t, x) <= 3200).sort((a, c) => dist(t, a) - dist(t, c));
  for (const x of list) {
    if (s.marches.some((m) => m.owner === b.id && m.targetId === x.id && m.phase !== 'returning')) return false;
    if (b.moveMemory?.defenseId === x.id && (b.moveMemory.defenseUntil ?? 0) > now) continue;
    if (x.garrison >= 350) continue;
    const incoming = s.marches.filter((m) => m.targetId === x.id && m.kind === 'reinforce' && m.phase === 'outbound' && allianceKeyOf(s, m.owner) === key).length;
    if (incoming >= 3) continue;
    const send = contingent(t, 0.3);
    if (count(send) < 10) continue;
    if (roll(b, 'defend:' + x.id + ':' + Math.floor(now / (30 * MIN))) >= Math.min(0.95, 0.6 * teleportWeight(b))) continue;
    const eta = travel(s, b.id, t, x, send);
    let moved = false;
    if ((dist(t, x) > 850 || eta > 8 * MIN) && canMove(s, b, now)) {
      moved = stageNear(s, b, t, key, [x], now, 'defend', x, gatesOf(s).some((g) => g.id === x.id) ? 380 : 250);
    }
    const req = { kind: 'reinforce' as const, targetId: x.id, troops: send, heroId: null };
    if (h.validateMarch(s, b.id, req) === null && h.startMarch(s, b.id, req, now) === null) {
      b.moveMemory = { ...b.moveMemory, defenseId: x.id, defenseUntil: now + 3 * HOUR };
      return true;
    }
    if (moved) return true;
  }
  return false;
}

function regroup(s: GameState, b: BotMind, t: Town, key: string, now: number): boolean {
  const nodes = connectedTerritoryNodes(s, key);
  if (!nodes.length || inConnectedTerritory(s, key, t.x, t.y)) return false;
  if (territoryGapTo(s, key, t.x, t.y) <= 200) return false;
  if (!canMove(s, b, now)) return false;
  // Stay at a forward position for a while after moving there for a rally, defense or the Sunday Siege.
  const mem = b.moveMemory;
  if (mem?.lastAt !== undefined && mem.lastReason && mem.lastReason !== 'regroup' && now - mem.lastAt < 18 * HOUR) return false;
  // Respect the first settling delay of a newly granted starting move.
  const starter = t.starterAllianceMove;
  if (starter?.available && starter.botMoveAt !== undefined && now < starter.botMoveAt && b.moveMemory?.lastAt === undefined) return false;
  const chance = Math.min(0.9, 0.4 * teleportWeight(b));
  if (roll(b, 'regroup:' + now) >= chance) return false;

  const members = new Set(membersOfKey(s, key));
  const allies = s.towns.filter((x) => members.has(x.owner) && x.owner !== b.id);
  const ordered = [...nodes].sort((a, c) => {
    const score = (n: typeof a) => dist(t, n) - 120 * allies.filter((o) => dist(o, n) <= radiusOf(n)).length;
    return score(a) - score(c);
  });
  const free = !!activeJoinMove(s, b.id, now);
  for (const mode of free ? [true, false] : [false]) {
    for (const n of ordered.slice(0, 6)) {
      const spot = findBotMoveSpot(s, b, n, now, { key, territoryOnly: true, freeOnly: mode });
      if (spot && move(s, b, spot, now, 'regroup', mode)) return true;
    }
  }
  return false;
}

export type BotLoginKind = 'full' | 'short' | 'quick';

/** At the beginning of an awake visit, before the lord sends any troops out. */
export function botTeleportLogin(s: GameState, b: BotMind, now: number, kind: BotLoginKind): void {
  if (!s.kingdom || !b.routine || !awake(b, now)) return;
  if (b.routine.inactiveUntil !== undefined && b.routine.inactiveUntil > now) return;
  const t = s.towns.find((x) => x.owner === b.id);
  const key = allianceKeyOf(s, b.id);
  if (!t || !key || !isAllianceKey(s, key)) return;
  if (defend(s, b, t, key, now)) return;
  if (kind === 'quick') return;
  if (t.siegeId) return;
  regroup(s, b, t, key, now);
}

/** Sunday Siege staging uses the same rally staging search. */
export function stageBotForSiege(s: GameState, b: BotMind, target: Point, now: number): boolean {
  const t = s.towns.find((x) => x.owner === b.id);
  if (!t || dist(t, target) <= 1100) return false;
  return stageBotNear(s, b, target, target, now, 'siege');
}

export function botCanMoveNow(s: GameState, b: BotMind, now: number): boolean { return canMove(s, b, now); }

// Imported after the engine is initialized; cycles are shared with the other alliance modules.
import { startMarch, validateMarch, travelMs } from './engine';
const engineHooks: { current: null | { startMarch: typeof startMarch; validateMarch: typeof validateMarch; travelMs: typeof travelMs } } = { current: null };
export function installBotTeleport(): void {
  engineHooks.current = { startMarch, validateMarch, travelMs };
}

export function rallyTargetAllowed(s: GameState, b: BotMind, targetId: string, now: number): boolean {
  return !b.routine || targetPresenceAllowed(s, b, targetId, now);
}
