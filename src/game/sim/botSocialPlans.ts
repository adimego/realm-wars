import { warEnemies, relationAllianceOf, stableRelationKey, battleTarget, atWar, warTrace } from './allianceWars';
// SECRET bot behavior. Never expose these decisions or their saved memory to players.
import type { BotMind, GameState, March, Town, Troops } from './types';
import type { UnitId } from '../config/units';
import { UNITS, UNIT_IDS } from '../config/units';
import type { HeroId } from '../config/heroes';
import {
  allianceKeyOf, gatesOf, holdingAllianceKey, holdsForLord, strongholdById, strongholdDefenders,
  palaceStatus, palaceLockReason, grandPalace, GRAND_PALACE_ID, zoneAt, crossZoneBlock, reachableZones, type Gate,
} from './kingdom';
import { landmarksOf, landmarkDefenders } from './landmarks';
import { isAllianceKey } from './humanAlliances';
import { structureById, territoryAssaultBlock } from './territory';
import { scoutWorld, stableOwner } from './multiplayerScout';
import {
  botInactive, botRoutineStatus, routineCanHelpAlliance, routineHash, humanAbsence,
  routineAllowsAttack, routineQuickActive, targetPresenceAllowed, siegeAttending,
} from './botRoutine';
import { stageBotForSiege } from './botTeleport';
import { NAP_HOOKS } from './botPlanHooks';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
type Point = { x: number; y: number };
type Request = { kind: 'attack' | 'capture' | 'reinforce'; targetId: string; troops: Troops; heroId: HeroId | null };
type Holding = { id: string; x: number; y: number; owner: string | null; allianceHolder?: string | null; garrison: Troops };

export interface SocialEvent {
  now: number; bot: string; persona: string; event: string;
  attacker?: string; targetId?: string; away?: boolean;
}
export const socialTrace: { current: null | ((e: SocialEvent) => void) } = { current: null };

interface Hooks {
  startMarch(s: GameState, owner: string, req: Request, now: number): string | null;
  validateMarch(s: GameState, owner: string, req: Request): string | null;
  heal(s: GameState, owner: string, now: number): string | null;
  train(s: GameState, owner: string, u: UnitId, count: number, now: number): string | null;
  unlocked(t: Town, u: UnitId): boolean;
  collect(s: GameState, b: BotMind, now: number): void;
  cap(t: Town): number;
  armyFull(s: GameState, owner: string, t: Town): boolean;
  castleAllowed(s: GameState, b: BotMind, t: Town, now: number): boolean;
  castleIntel(s: GameState, b: BotMind, t: Town): Troops | null;
  scout(s: GameState, b: BotMind, t: Town, now: number): boolean;
  revengeRally(s: GameState, b: BotMind, now: number, joinOnly: boolean): boolean;
  markCastle(s: GameState, t: Town, now: number): void;
}
const hooks: { current: Hooks | null } = { current: null };
export function installBotSocialPlans(h: Hooks): void { hooks.current = h; }

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const count = (t: Troops | undefined) => t ? UNIT_IDS.reduce((n, u) => n + (t[u] ?? 0), 0) : 0;
const power = (t: Troops | undefined, side: 'attack' | 'defense') => t ? UNIT_IDS.reduce((n, u) => n + (t[u] ?? 0) * UNITS[u][side], 0) : 0;
const roll = (b: BotMind, salt: string) => routineHash((b.routine?.key ?? b.id) + ':social:' + salt) / 4294967296;
const persona = (b: BotMind) => b.routine?.tactician ? 'tactician' : b.routine?.persona ?? 'regular';
const homeOf = (s: GameState, b: BotMind) => s.towns.find((t) => t.owner === b.id);

function stable(s: GameState, owner: string): string {
  const w = scoutWorld(s);
  return w ? stableOwner(w, owner) : owner;
}
function current(s: GameState, owner: string): string {
  const w = scoutWorld(s);
  const p = w?.bound ? w.players[w.bound] : undefined;
  return p && p.ownerKey === owner ? 'player' : owner;
}
function stableAlliance(s: GameState, key: string | null): string | null {
  const w = scoutWorld(s);
  if (w?.bound && key === 'player') {
    const p = w.players[w.bound];
    return p?.allianceId ?? (p ? p.ownerKey : key);
  }
  return key;
}
function sameSide(s: GameState, a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  if (stable(s, a) === stable(s, b)) return true;
  const ka = allianceKeyOf(s, a), kb = allianceKeyOf(s, b);
  return !!ka && ka === kb;
}
function trace(b: BotMind, now: number, event: string, extra: Partial<SocialEvent> = {}): void {
  socialTrace.current?.({ now, bot: b.id, persona: persona(b), event, ...extra });
}
function portion(t: Troops, n: number): Troops {
  const total = count(t);
  if (total <= 0 || n <= 0) return {};
  const share = Math.min(1, n / total);
  const out: Troops = {};
  for (const u of UNIT_IDS) {
    const k = Math.floor((t[u] ?? 0) * share);
    if (k > 0) out[u] = k;
  }
  return out;
}

export function socialSnapshot(s: GameState, m: March, now: number): null | (() => void) {
  if (m.phase !== 'outbound' || !['attack', 'siege', 'capture'].includes(m.kind)) return null;
  if (m.allianceRole === 'rallyJoin' || m.allianceRole === 'alliedRallyJoin' || m.allianceRole === 'counterJoin') return null;
  const attacker = m.owner;
  const victims = new Set<string>();
  const town = s.towns.find((t) => t.id === m.targetId);
  let defender: string | null = null;
  let alliance: string | null = null;
  if (town) {
    defender = town.owner;
    alliance = allianceKeyOf(s, town.owner);
    if (defender) victims.add(stable(s, defender));
  } else {
    const sh = strongholdById(s, m.targetId)?.sh;
    const lm = sh ? undefined : landmarksOf(s).find((l) => l.id === m.targetId);
    const h = sh ?? lm;
    if (h) {
      defender = h.owner;
      alliance = holdingAllianceKey(s, h);
      if (defender) victims.add(stable(s, defender));
      if (sh?.pooledContributors) for (const c of sh.pooledContributors.shares.slice(0, 2)) victims.add(stable(s, c.owner));
    } else {
      const st = structureById(s, m.targetId);
      if (!st) return null;
      const parent = s.territory?.alliances.find((a) => a.structures.includes(st));
      alliance = parent?.allianceKey ?? st.allianceKey;
      const placed = st as typeof st & { placedBy?: string };
      const owner = placed.placedBy ?? st.builders[0] ?? st.garrisonBy[0]?.owner;
      if (owner) {
        defender = owner;
        victims.add(stable(s, owner));
      }
      for (const g of st.garrisonBy.slice(0, 2)) victims.add(stable(s, g.owner));
    }
  }
  const hostile = !sameSide(s, attacker, defender)
    && !(alliance && stableAlliance(s, alliance) === stableAlliance(s, allianceKeyOf(s, attacker)));
  if (!hostile) return null;
  const sent = count(m.troops) + (m.rallyAllies ?? []).reduce((n, j) => n + count(j.troops), 0);
  if (sent <= 0) return null;
  const attackerStable = stable(s, attacker);
  return () => {
    // A march that turned back before fighting does not start a feud.
    if (m.phase === 'returning' && (m.label.startsWith('Turned back') || m.label.includes('returning home'))) return;
    for (const id of victims) {
      const b = s.bots.find((x) => x.id === id);
      const r = b?.routine;
      if (!b || !r || b.id === attackerStable) continue;
      if (sameSide(s, b.id, current(s, attackerStable))) continue;
      const old = r.grudge;
      if (old && old.until > now) {
        // Repeated attacks by the same lord are part of the same feud.
        if (old.attacker === attackerStable) continue;
        if (old.response !== 'ignore' && old.response !== 'help' && old.size >= sent) continue;
      }
      const home = homeOf(s, b);
      const scale = sent / Math.max(50, count(home?.troops));
      const severity = Math.max(0.5, Math.min(1.35, 0.65 + scale * 0.35));
      const salt = attackerStable + ':' + now;
      const x = roll(b, 'response:' + salt);
      const allied = isAllianceKey(s, allianceKeyOf(s, b.id));
      let response: NonNullable<typeof r.grudge>['response'] = 'ignore';
      if (r.persona === 'casual' && !r.tactician) {
        if (x < 0.02 * severity) response = 'counter';
        else if (allied && x < 0.02 * severity + 0.25) response = 'help';
      } else if (r.persona === 'regular' && !r.tactician) {
        if (x < Math.min(0.6, 0.4 * severity)) response = 'counter';
      } else {
        const chance = Math.min(0.95, (r.tactician ? 0.85 : 0.78) * severity);
        if (x < chance) response = allied && isAllianceKey(s, allianceKeyOf(s, current(s, attackerStable))) && roll(b, 'rally:' + salt) < (r.tactician ? 0.65 : 0.5)
          ? 'rally' : 'counter';
      }
      const delay = (1 + roll(b, 'delay:' + salt) * (response === 'rally' ? 5 : 3)) * HOUR;
      r.grudge = {
        attacker: attackerStable,
        attackerAlliance: stableAlliance(s, allianceKeyOf(s, current(s, attackerStable))),
        at: now, readyAt: now + delay, until: now + 48 * HOUR,
        size: sent, response,
        rare: roll(b, 'away:' + salt) < 0.03,
      };
      if (b.war?.revenge) delete b.war.revenge;
      trace(b, now, 'decided-' + response, { attacker: attackerStable });
    }
  };
}

function isHumanOwner(s: GameState, owner: string): boolean {
  const w = scoutWorld(s);
  if (w) return Object.values(w.players).some((p) => p.ownerKey === stable(s, owner));
  return !s.multiplayer && owner === 'player';
}

/** The active grudge if this bot may retaliate now. */
export function activeRevenge(s: GameState, b: BotMind, now: number): NonNullable<NonNullable<BotMind['routine']>['grudge']> | null {
  const r = b.routine;
  const g = r?.grudge;
  if (!r || !g || botInactive(b, now)) return null;
  if (now > g.until) {
    // A deferred grudge waits up to a week for the human to return.
    if (!(g.deferred && now <= g.at + 7 * DAY)) { delete r.grudge; return null; }
    const attacker = current(s, g.attacker);
    if (isHumanOwner(s, attacker)) {
      if (humanAbsence(s, attacker, now) !== 0) return null;
      g.until = now + 24 * HOUR;
    } else { delete r.grudge; return null; }
  }
  if (g.response !== 'counter' && g.response !== 'rally') return null;
  if (now < g.readyAt || now - s.createdAt < 120 * MIN) return null;
  const attacker = current(s, g.attacker);
  if (!s.towns.some((t) => stable(s, t.owner) === g.attacker) || sameSide(s, b.id, attacker)) {
    delete r.grudge;
    return null;
  }
  if (isHumanOwner(s, attacker)) {
    const absence = humanAbsence(s, attacker, now);
    if (absence === 2) {
      if (!g.deferred) {
        g.deferred = true;
        g.until = Math.max(g.until, now + 24 * HOUR);
        trace(b, now, 'deferred', { attacker: g.attacker, away: true });
      }
      if (!g.rare) return null;
    } else if (g.deferred && absence !== 0 && !g.rare) {
      return null;
    }
  }
  if (NAP_HOOKS.current && !NAP_HOOKS.current(s, b.id, attacker)) {
    delete r.grudge;
    return null;
  }
  return g;
}

export interface RevengeTarget { id: string; owner: string; x: number; y: number; kind: 'town' | 'holding' | 'territory'; defenders: Troops; personal: boolean; }

export function revengeTargets(s: GameState, b: BotMind, now: number): RevengeTarget[] {
  const g = activeRevenge(s, b, now);
  const home = homeOf(s, b);
  if (!g || !home) return [];
  const attacker = current(s, g.attacker);
  const attackerKey = allianceKeyOf(s, attacker);
  const alliedNow = isAllianceKey(s, attackerKey) && stableAlliance(s, attackerKey) === g.attackerAlliance;
  const mine = allianceKeyOf(s, b.id);
  const out: RevengeTarget[] = [];
  const add = (h: Holding, kind: RevengeTarget['kind'], defenders: Troops, key: string | null) => {
    if (!h.owner) return;
    const personal = stable(s, h.owner) === g.attacker;
    if (!personal && !(alliedNow && key !== null && key === attackerKey)) return;
    if (key !== null && key === mine) return;
    if (sameSide(s, b.id, h.owner)) return;
    if (NAP_HOOKS.current && !NAP_HOOKS.current(s, b.id, h.owner)) return;
    if (palaceLockReason(s, h.id, now) || crossZoneBlock(s, b.id, h.x, h.y, h.id)) return;
    if (!targetPresenceAllowed(s, b, h.id, now)) return;
    out.push({ id: h.id, owner: h.owner, x: h.x, y: h.y, kind, defenders, personal });
  };
  for (const t of s.towns) {
    if (stable(s, t.owner) === g.attacker && !t.siegeId && hooks.current?.castleAllowed(s, b, t, now)) {
      add({ id: t.id, x: t.x, y: t.y, owner: t.owner, garrison: t.troops }, 'town', t.troops, allianceKeyOf(s, t.owner));
    }
  }
  for (const h of [...gatesOf(s), ...(s.trade?.docks ?? []), ...(s.kingdom?.towers ?? [])]) {
    if (h.owner) add(h, 'holding', strongholdDefenders(s, h, strongholdById(s, h.id)!.kind).troops, holdingAllianceKey(s, h));
  }
  for (const l of landmarksOf(s)) if (l.owner) add(l, 'holding', landmarkDefenders(l).troops, holdingAllianceKey(s, l));
  for (const a of s.territory?.alliances ?? []) for (const st of a.structures) {
    if (st.status !== 'intact' && st.status !== 'burning') continue;
    const placed = st as typeof st & { placedBy?: string };
    const owner = placed.placedBy ?? st.builders[0];
    if (owner) add({ id: st.id, x: st.x, y: st.y, owner, garrison: st.garrison }, 'territory', st.garrison, a.allianceKey);
  }
  return out.sort((a, c) => (a.personal === c.personal ? 0 : a.personal ? -1 : 1) || dist(home, a) - dist(home, c));
}

export function belongsToRevenge(s: GameState, b: BotMind, targetId: string, now: number): boolean {
  return revengeTargets(s, b, now).some((t) => t.id === targetId);
}

export function finishRevenge(s: GameState, b: BotMind, now: number, event: string, targetId: string): void {
  const g = b.routine?.grudge;
  if (!g) return;
  const attacker = current(s, g.attacker);
  trace(b, now, event, { attacker: g.attacker, targetId, away: humanAbsence(s, attacker, now) === 2 });
  // Keep the record briefly so the same feud does not immediately trigger another response.
  g.response = 'ignore';
}

/** Redirect an attack opportunity toward the lord who attacked this bot. */
export function botRevengeAttack(s: GameState, b: BotMind, now: number): boolean {
  const h = hooks.current;
  const g = activeRevenge(s, b, now);
  const home = homeOf(s, b);
  if (!h || !g || !home || botRoutineStatus(b, now) !== 'free' || routineQuickActive(b)) return false;
  if (g.response === 'rally') {
    if (h.revengeRally(s, b, now, false)) return true;
    // Give the alliance some time to gather before answering alone.
    if (now < g.readyAt + 6 * HOUR) return false;
  }
  const army = count(home.troops);
  const max = Math.floor(army * (b.routine?.persona === 'casual' ? 0.35 : b.routine?.persona === 'regular' && !b.routine.tactician ? 0.5 : 0.65));
  if (max < 10) return false;
  // Match the response to the size of the attack, while leaving a home guard.
  const desired = Math.min(max, Math.max(20, Math.ceil(g.size * 1.25)));
  let scouted = false;
  for (const t of revengeTargets(s, b, now).slice(0, 12)) {
    if (dist(home, t) > 3200) continue;
    if (s.marches.some((m) => m.owner === b.id && m.targetId === t.id && m.phase === 'outbound')) continue;
    let defenders = t.defenders;
    let size = desired;
    if (t.kind === 'town') {
      const town = s.towns.find((x) => x.id === t.id)!;
      const intel = h.castleIntel(s, b, town);
      if (!intel) {
        if (!scouted && !b.war?.pending && botRoutineStatus(b, now) === 'free') scouted = h.scout(s, b, town, now);
        continue;
      }
      defenders = intel;
    }
    const defense = power(defenders, 'defense');
    let troops = portion(home.troops, size);
    if (power(troops, 'attack') < defense * 1.2) {
      size = max;
      troops = portion(home.troops, size);
    }
    if (count(troops) < 10 || power(troops, 'attack') < defense * 1.2) continue;
    // A much larger force is unnecessary for a small incursion; rally instead if it cannot be matched proportionally.
    if (size > Math.max(60, g.size * 2.5) && defense > 0) continue;
    const req: Request = { kind: t.kind === 'holding' ? 'capture' : 'attack', targetId: t.id, troops, heroId: null };
    if (!routineAllowsAttack(s, b.id, t.id, now) || h.validateMarch(s, b.id, req) !== null) continue;
    if (h.startMarch(s, b.id, req, now) === null) {
      if (t.kind === 'town') {
        const town = s.towns.find((x) => x.id === t.id);
        if (town) h.markCastle(s, town, now);
      }
      finishRevenge(s, b, now, 'counterattack', t.id);
      return true;
    }
  }
  return false;
}

function siegeObjectives(s: GameState, b: BotMind, now: number): Holding[] {
  if (!s.kingdom) return [];
  const home = homeOf(s, b);
  if (!home) return [];
  const phase = palaceStatus(s, now).phase;
  const palace = grandPalace(s);
  const towers = [...s.kingdom.towers].sort((a, c) => dist(home, a) - dist(home, c));
  if (!palace) return towers;
  if (phase === 'vanguard') return [...towers, palace];
  return [palace, ...towers];
}

/** Gates bordering the area the lord can already reach, ordered by progress toward the Palace. */
function siegeFrontier(s: GameState, b: BotMind): Gate[] {
  const home = homeOf(s, b), palace = grandPalace(s);
  if (!home || !palace || !s.kingdom) return [];
  const center = zoneAt(palace.x, palace.y);
  const gates = gatesOf(s);
  const distance = new Map<number, number>([[center, 0]]);
  const queue = [center];
  while (queue.length) {
    const z = queue.shift()!;
    for (const g of gates) {
      const other = g.a === z ? g.b : g.b === z ? g.a : null;
      if (other !== null && !distance.has(other)) {
        distance.set(other, distance.get(z)! + 1);
        queue.push(other);
      }
    }
  }
  const reach = reachableZones(s, b.id, zoneAt(home.x, home.y));
  if (reach.has(center) || !isAllianceKey(s, allianceKeyOf(s, b.id))) return [];
  const score = (g: Gate): number => {
    const next = [g.a, g.b].filter((z) => !reach.has(z));
    const d = Math.min(...next.map((z) => distance.get(z) ?? 99));
    const here = [g.a, g.b].filter((z) => reach.has(z));
    const currentDistance = Math.min(...here.map((z) => distance.get(z) ?? 99));
    if (d >= currentDistance) return Infinity;
    const marching = s.marches.filter((m) => m.kind === 'capture' && m.phase === 'outbound' && m.targetId === g.id && sameSide(s, b.id, m.owner)).length;
    const blocked = territoryAssaultBlock(s, b.id, g.id) ? 1000 : 0;
    const protectedTarget = g.owner && (NAP_HOOKS.current && !NAP_HOOKS.current(s, b.id, g.owner)) ? 2000 : 0;
    return blocked + protectedTarget + d * 100 + count(strongholdDefenders(s, g, 'gate').troops) / 20
      + dist(home, g) / 5000 - Math.min(3, marching) * 3;
  };
  return gates.filter((g) => (reach.has(g.a) || reach.has(g.b)) && !holdsForLord(s, g, b.id))
    .map((g) => ({ g, v: score(g) })).filter((x) => Number.isFinite(x.v))
    .sort((x, y) => x.v - y.v || x.g.id.localeCompare(y.g.id)).map((x) => x.g);
}

function stagingTarget(s: GameState, b: BotMind): Point | null {
  const home = homeOf(s, b);
  const palace = grandPalace(s);
  if (!home || !palace || !s.kingdom) return null;
  const zone = zoneAt(palace.x, palace.y);
  if (reachableZones(s, b.id, zoneAt(home.x, home.y)).has(zone)) return palace;
  const frontier = siegeFrontier(s, b);
  return frontier[0] ?? palace;
}

export function botPreparingSiege(s: GameState, b: BotMind, now: number): boolean {
  const p = b.routine?.siegePlan;
  return !!s.kingdom && !!p?.attend && !botInactive(b, now) && now >= p.event - 24 * HOUR && now < p.event + 6 * HOUR;
}

/** Called at the beginning of a visit, before troops leave the castle. */
export function botSocialVisit(s: GameState, b: BotMind, now: number): void {
  const h = hooks.current;
  const r = b.routine;
  const home = homeOf(s, b);
  if (!h || !r || !home || !s.kingdom || botInactive(b, now)) return;
  const status = botRoutineStatus(b, now);
  const stagingVisit = !!r.siegePlan?.attend && r.siegePlan.windows.some((w) => now >= w.from - 75 * MIN && now < w.from);
  if (status !== 'free' && !routineCanHelpAlliance(b, now) && status !== 'work') {
    // Staging visits are scheduled shortly before the planned attendance.
    if (!stagingVisit) return;
  }
  const p = r.siegePlan;
  if (p?.attend && now >= p.event - 24 * HOUR && now < p.event + DAY) {
    if (home.healQueue.length === 0 && count(home.wounded) > 0) {
      h.heal(s, b.id, now);
    }
    const first = p.preparedAt === undefined || now - p.preparedAt >= 4 * HOUR;
    if (first) {
      h.collect(s, b, now);
      p.preparedAt = now;
      const cap = h.cap(home);
      if (home.trainQueue.length === 0 && !home.trainNext && !h.armyFull(s, b.id, home)) {
        const resources = home.resources;
        // Keep at least half of storage untouched for the siege itself.
        const reserve = cap * 0.5;
        const requested = r.persona === 'dedicated' || r.tactician ? 35 : r.persona === 'regular' ? 25 : 15;
        const units = UNIT_IDS.filter((u) => UNITS[u].siege === 0 && h.unlocked(home, u));
        const u = units[Math.floor(roll(b, 'train:' + p.event + ':' + Math.floor(now / HOUR)) * units.length)];
        if (u) {
          let n = 0;
          const keys = ['food', 'wood', 'stone', 'gold'] as const;
          while (n < requested && keys.every((k) => resources[k] - (UNITS[u].cost[k] ?? 0) * (n + 1) >= Math.min(resources[k], reserve))) n++;
          if (n >= 5) h.train(s, b.id, u, n, now);
        }
      }
    }
    const soon = p.windows.some((w) => now >= w.from - 2 * HOUR && now < w.until);
    const retryForward = p.staged && siegeAttending(b, now) && grandPalace(s) &&
      zoneAt(home.x, home.y) !== zoneAt(grandPalace(s)!.x, grandPalace(s)!.y) &&
      reachableZones(s, b.id, zoneAt(home.x, home.y)).has(zoneAt(grandPalace(s)!.x, grandPalace(s)!.y));
    if (retryForward) p.staged = false;
    const preparing = now >= p.event - 12 * HOUR && now < p.event && r.persona !== 'casual';
    if (!p.staged && (soon || preparing || (p.windows.length > 0 && siegeAttending(b, now)))) {
      const target = stagingTarget(s, b);
      if (target) {
        if (dist(home, target) <= 1100) p.staged = true;
        else if (stageBotForSiege(s, b, target, now)) {
          p.staged = true;
          trace(b, now, 'siege-staged');
        }
      }
    }
  }

  const g = r.grudge;
  if (g?.response === 'help' && !g.helped && now <= g.until) {
    g.helped = true;
    const key = allianceKeyOf(s, b.id);
    if (key && isAllianceKey(s, key)) {
      let helped = false;
      const allies = s.bots.filter((a) => a.id !== b.id && a.routine && allianceKeyOf(s, a.id) === key
        && !botInactive(a, now) && botRoutineStatus(a, now) === 'free');
      allies.sort((a, c) => {
        const at = homeOf(s, a), ct = homeOf(s, c);
        return (at ? dist(at, home) : Infinity) - (ct ? dist(ct, home) : Infinity);
      });
      for (const a of allies.slice(0, 6)) {
        const at = homeOf(s, a);
        if (!at || count(at.troops) < 40) continue;
        const req: Request = { kind: 'reinforce', targetId: home.id, troops: portion(at.troops, Math.min(count(at.troops) * 0.25, Math.max(20, g.size))), heroId: null };
        if (h.validateMarch(s, a.id, req) === null && h.startMarch(s, a.id, req, now) === null) { helped = true; break; }
      }
      trace(b, now, helped ? 'alliance-helped' : 'asked-alliance', { attacker: g.attacker });
    }
  }
  if ((g?.response === 'counter' || g?.response === 'rally')) activeRevenge(s, b, now);
  if (g?.response === 'rally' && botRoutineStatus(b, now) === 'free') h.revengeRally(s, b, now, true);
}

function siegeDefenders(s: GameState, t: Holding): Troops {
  const sh = strongholdById(s, t.id);
  const lm = sh ? undefined : landmarksOf(s).find((l) => l.id === t.id);
  return sh ? strongholdDefenders(s, sh.sh, sh.kind).troops : lm ? landmarkDefenders(lm).troops : t.garrison;
}

/** Fight over the Palace and its towers, or open the next gate leading toward them. */
export function botSiegeAttack(s: GameState, b: BotMind, now: number): boolean {
  const h = hooks.current;
  const home = homeOf(s, b);
  const r = b.routine;
  const p = r?.siegePlan;
  if (!h || !home || !s.kingdom || !r || !p || !siegeAttending(b, now) || botInactive(b, now)) return false;
  const phase = palaceStatus(s, now).phase;
  if (phase === 'locked') return false;
  if (p.committedAt !== undefined && now - p.committedAt < 2 * HOUR) return false;
  if (r.persona === 'casual' && !r.tactician && roll(b, 'siege-troops:' + p.event) >= 0.7) return false;
  const share = r.persona === 'casual' && !r.tactician ? 0.65 : r.persona === 'regular' && !r.tactician ? 0.75 : 0.8;
  const send = portion(home.troops, count(home.troops) * share);
  if (count(send) < 8) return false;
  const objectives: Holding[] = [...siegeObjectives(s, b, now), ...siegeFrontier(s, b)];
  let checked = 0;
  for (const t of objectives) {
    if (holdsForLord(s, t, b.id) || palaceLockReason(s, t.id, now)) continue;
    if (t.owner && (sameSide(s, b.id, t.owner) || (NAP_HOOKS.current && !NAP_HOOKS.current(s, b.id, t.owner)))) continue;
    if (crossZoneBlock(s, b.id, t.x, t.y, t.id)) continue;
    if (s.marches.some((m) => m.owner === b.id && m.targetId === t.id && m.phase === 'outbound')) continue;
    if (!routineAllowsAttack(s, b.id, t.id, now)) continue;
    const def = siegeDefenders(s, t);
    const dp = power(def, 'defense');
    const ap = power(send, 'attack');
    const incoming = s.marches.filter((m) => m.kind === 'capture' && m.phase === 'outbound' && m.targetId === t.id && sameSide(s, b.id, m.owner));
    if (incoming.length >= 5) continue;
    if (ap < dp * 1.1) {
      // Allies weaken and then take a target that no single lord could capture.
      const coming = incoming.reduce((n, m) => n + power(m.troops, 'attack'), 0);
      let support = 0;
      for (const ally of s.bots) {
        if (ally.id === b.id || !sameSide(s, b.id, ally.id) || botInactive(ally, now) || !ally.routine?.siegePlan?.attend) continue;
        if (incoming.some((m) => m.owner === ally.id)) continue;
        const t2 = homeOf(s, ally);
        if (t2 && !crossZoneBlock(s, ally.id, t.x, t.y, t.id)) support += power(t2.troops, 'attack') * 0.6;
      }
      if (ap + coming + support < dp * 0.8 || ap < dp * 0.12) continue;
    }
    if (++checked > 10) break;
    const req: Request = { kind: 'capture', targetId: t.id, troops: send, heroId: null };
    if (h.validateMarch(s, b.id, req) === null && h.startMarch(s, b.id, req, now) === null) {
      p.committedAt = now;
      trace(b, now, 'siege-attack', { targetId: t.id });
      return true;
    }
  }
  return false;
}

function reinforceSiege(s: GameState, b: BotMind, now: number, targets: Holding[]): boolean {
  const h = hooks.current, home = homeOf(s, b), p = b.routine?.siegePlan;
  if (!h || !home || !p) return false;
  for (const t of targets) {
    if (!holdsForLord(s, t, b.id) || palaceLockReason(s, t.id, now)) continue;
    if (count(t.garrison) >= 1000) continue;
    const incoming = s.marches.filter((m) => m.targetId === t.id && m.kind === 'reinforce' && m.phase === 'outbound').length;
    if (incoming >= 8) continue;
    if (crossZoneBlock(s, b.id, t.x, t.y, t.id)) continue;
    const send = portion(home.troops, count(home.troops) * 0.35);
    if (count(send) < 5) continue;
    const req: Request = { kind: 'reinforce', targetId: t.id, troops: send, heroId: null };
    if (h.validateMarch(s, b.id, req) === null && h.startMarch(s, b.id, req, now) === null) {
      p.committedAt = now;
      trace(b, now, 'siege-reinforce', { targetId: t.id });
      return true;
    }
  }
  return false;
}

/** Commit troops at the start of an active Siege visit, before other tasks take them away. */
export function botSiegeParticipate(s: GameState, b: BotMind, now: number): void {
  const h = hooks.current;
  const home = homeOf(s, b);
  const r = b.routine;
  const p = r?.siegePlan;
  if (!h || !home || !s.kingdom || !r || !p || !siegeAttending(b, now) || botInactive(b, now)) return;
  const phase = palaceStatus(s, now).phase;
  if (phase === 'locked') return;
  if (r.persona === 'casual' && !r.tactician && roll(b, 'siege-troops:' + p.event) >= 0.7) return;
  const gap = r.persona === 'dedicated' || r.tactician ? 3 * HOUR : 5 * HOUR;
  if (p.committedAt !== undefined && now - p.committedAt < gap) return;
  const ids = new Set([GRAND_PALACE_ID, ...s.kingdom.towers.map((t) => t.id)]);
  if (s.marches.some((m) => m.owner === b.id && ids.has(m.targetId) && m.phase !== 'returning')) return;

  const objectives = siegeObjectives(s, b, now);
  // Support an allied Palace immediately; otherwise try to capture an objective first.
  const palace = objectives.filter((t) => t.id === GRAND_PALACE_ID);
  if (reinforceSiege(s, b, now, palace)) return;

  if (!routineQuickActive(b)) {
    const previousUntil = r.attackUntil;
    // Keep using the ordinary daily attack allowance.
    if ((r.attackUntil ?? 0) < now) r.attackUntil = now + HOUR;
    const sent = botSiegeAttack(s, b, now);
    if (sent) return;
    if (previousUntil === undefined) delete r.attackUntil;
    else r.attackUntil = previousUntil;
  }
  if (reinforceSiege(s, b, now, objectives)) return;
  const palacePoint = grandPalace(s);
  if (palacePoint && p.committedAt === undefined) {
    const friendly = gatesOf(s).filter((g) => holdsForLord(s, g, b.id))
      .sort((x, y) => dist(x, palacePoint) - dist(y, palacePoint));
    reinforceSiege(s, b, now, friendly.slice(0, 3));
  }
}

export function siegeRallyTarget(s: GameState, b: BotMind, now: number): string[] {
  if (!s.kingdom || !siegeAttending(b, now) || botInactive(b, now)) return [];
  return siegeObjectives(s, b, now)
    .filter((t) => !holdsForLord(s, t, b.id) && !palaceLockReason(s, t.id, now)
      && (!t.owner || (!sameSide(s, b.id, t.owner) && (!NAP_HOOKS.current || NAP_HOOKS.current(s, b.id, t.owner))))
      && routineAllowsAttack(s, b.id, t.id, now))
    .map((t) => t.id);
}

export function warTargets(s: GameState, b: BotMind, now: number): { id: string; x: number; y: number; kind: 'holding' | 'territory'; defenders: () => Troops }[] {
  if (!s.allianceWars || !s.kingdom) return [];
  const mine = relationAllianceOf(s, b.id);
  const enemies = new Set(warEnemies(s, mine));
  const home = homeOf(s, b);
  if (!enemies.size || !home) return [];
  const out: { id: string; x: number; y: number; kind: 'holding' | 'territory'; defenders: () => Troops }[] = [];
  const add = (id: string, x: number, y: number, key: string | null, owner: string | null, kind: 'holding' | 'territory', defenders: () => Troops) => {
    if (!key || !enemies.has(key)) return;
    if (owner && NAP_HOOKS.current && !NAP_HOOKS.current(s, b.id, owner)) return;
    if (dist(home, { x, y }) > 4000) return;
    if (palaceLockReason(s, id, now) || crossZoneBlock(s, b.id, x, y, id)) return;
    if (!targetPresenceAllowed(s, b, id, now)) return;
    out.push({ id, x, y, kind, defenders });
  };
  for (const h of [...gatesOf(s), ...(s.trade?.docks ?? []), ...(s.kingdom.towers ?? [])]) {
    if (!h.owner) continue;
    add(h.id, h.x, h.y, stableRelationKey(s, holdingAllianceKey(s, h)), h.owner, 'holding',
      () => strongholdDefenders(s, h, strongholdById(s, h.id)!.kind).troops);
  }
  for (const l of landmarksOf(s)) if (l.owner) {
    add(l.id, l.x, l.y, stableRelationKey(s, holdingAllianceKey(s, l)), l.owner, 'holding', () => landmarkDefenders(l).troops);
  }
  for (const a of s.territory?.alliances ?? []) {
    const key = stableRelationKey(s, a.allianceKey);
    if (!key || !enemies.has(key)) continue;
    const al = s.kingdom.aiAlliances.find((x) => x.id === key);
    for (const st of a.structures) {
      if (st.status !== 'intact') continue;
      const owner = st.placedBy ?? st.builders[0] ?? al?.founder ?? al?.members[0] ?? null;
      add(st.id, st.x, st.y, key, owner ? current(s, owner) : null, 'territory',
        () => count(st.garrison) > 0 ? st.garrison : { militia: 30, archer: 12 });
    }
  }
  return out.filter((t) => routineAllowsAttack(s, b.id, t.id, now)).sort((a, c) => dist(home, a) - dist(home, c));
}

/** During a war, an existing attack opportunity is directed at the enemy alliance's territory. */
export function botWarAttack(s: GameState, b: BotMind, now: number): boolean {
  if (!s.allianceWars || !b.routine) return false;
  const h = hooks.current;
  const home = homeOf(s, b);
  if (!h || !home || botInactive(b, now) || botRoutineStatus(b, now) !== 'free' || routineQuickActive(b)) return false;
  const mine = relationAllianceOf(s, b.id);
  if (!mine || !warEnemies(s, mine).length) return false;
  // The Sunday Siege keeps its own objective.
  if (siegeAttending(b, now) && botSiegeAttack(s, b, now)) return true;
  const p = b.routine.tactician ? 'tactician' : b.routine.persona;
  const focus = p === 'casual' ? 0.55 : p === 'regular' ? 0.75 : 0.9;
  if (roll(b, 'war:' + now) > focus) return false;
  const send = portion(home.troops, count(home.troops) * (p === 'casual' ? 0.4 : p === 'regular' ? 0.55 : 0.65));
  if (count(send) < 12) return false;
  let checked = 0;
  for (const t of warTargets(s, b, now)) {
    if (s.marches.some((m) => m.owner === b.id && m.targetId === t.id && m.phase === 'outbound')) continue;
    if (power(send, 'attack') < power(t.defenders(), 'defense') * 1.15) continue;
    if (++checked > 12) break;
    const req: Request = { kind: t.kind === 'holding' ? 'capture' : 'attack', targetId: t.id, troops: send, heroId: null };
    if (h.validateMarch(s, b.id, req) === null && h.startMarch(s, b.id, req, now) === null) {
      warTrace.current?.({ now, event: 'attack', alliance: mine, other: battleTarget(s, t.id)?.alliance ?? '', bot: b.id });
      return true;
    }
  }
  return false;
}

export function warRallyTargets(s: GameState, b: BotMind, now: number, against?: string | null): string[] {
  if (!s.allianceWars) return [];
  const mine = relationAllianceOf(s, b.id);
  if (!against) return warTargets(s, b, now).filter((t) => t.kind === 'holding').slice(0, 20).map((t) => t.id);
  const key = stableRelationKey(s, against);
  if (!atWar(s, mine, key)) return [];
  return warTargets(s, b, now).filter((t) => t.kind === 'holding' && battleTarget(s, t.id)?.alliance === key).slice(0, 20).map((t) => t.id);
}
