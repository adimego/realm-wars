import { holdingAllianceKey } from './kingdom';
// Smarter bot decisions: economy, gathering, hunting and structure odds.
// Pure helpers over public game state. Nothing here is shown in the UI (bot behavior stays secret).
import type { GameState, Town, Troops, Res } from './types';
import type { BuildingId } from '../config/buildings';
import type { ResearchId } from '../config/heroes';
import { RESEARCH } from '../config/heroes';
import { UNITS, UNIT_IDS } from '../config/units';
import type { Personality } from '../config/ai';
import { hospitalBedsAt } from '../config/progression';
import { zoneAt, reachableZones, allianceKeyOf, gatesOf } from './kingdom';
import {
  structureDefenders, isHumanAllianceKey, allianceTerritory, fortressMoveBlock, watchpostCost, FORTRESS_MOVE_COST,
  isTerritoryTouchingTarget, connectedStructures, projects, canMoveFortressTo, watchpostsAfterFortressMove, moveFortress,
  type TerritoryStructure,
} from './territory';

export const RES_LIST: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];

const count = (t: Troops) => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0);

/** Weighted pick: weights <= 0 are ignored. Falls back to the first option. */
export function weightedPick<T>(items: T[], weight: (x: T) => number, r: number): T {
  const ws = items.map((x) => Math.max(0, weight(x)));
  const total = ws.reduce((a, b) => a + b, 0);
  if (total <= 0) return items[0];
  let roll = r * total;
  for (let i = 0; i < items.length; i++) { roll -= ws[i]; if (roll <= 0) return items[i]; }
  return items[items.length - 1];
}

const PRODUCER: Partial<Record<BuildingId, keyof Res>> = { farm: 'food', lumber: 'wood', quarry: 'stone', goldmine: 'gold' };

const BUILD_PREF: Record<Personality, Partial<Record<BuildingId, number>>> = {
  steward: { farm: 1.6, lumber: 1.6, quarry: 1.5, goldmine: 1.5, marketplace: 2.2, warehouse: 1.6, academy: 1.4, tavern: 1.2 },
  raider: { barracks: 2.0, smithy: 1.5, siegeWorkshop: 1.4, herohall: 1.3, watchtower: 1.2 },
  castellan: { walls: 2.0, watchtower: 1.8, hospital: 1.6, warehouse: 1.3, barracks: 1.2 },
  claimant: { barracks: 1.6, embassy: 1.5, siegeWorkshop: 1.5, academy: 1.3, herohall: 1.2 },
};

/** Score an affordable building upgrade by the bot's needs and personality. */
export function botBuildingWeight(t: Town, id: BuildingId, pers: Personality, cap: number): number {
  const lvl = t.buildings[id] ?? 0;
  let w = 1;
  w *= BUILD_PREF[pers][id] ?? 1;
  // Keep buildings roughly balanced: lagging buildings are more attractive.
  const castle = t.buildings.castle ?? 1;
  if (id !== 'castle' && lvl < castle - 2) w *= 1.3;
  const prod = PRODUCER[id];
  if (prod) {
    const fill = t.resources[prod] / Math.max(1, cap);
    if (fill < 0.25) w *= 1.6;
    // Short relative to the other resources.
    const avg = RES_LIST.reduce((a, k) => a + t.resources[k], 0) / 4;
    if (t.resources[prod] < avg * 0.6) w *= 1.4;
  }
  if (id === 'warehouse') {
    const fullest = Math.max(...RES_LIST.map((k) => t.resources[k])) / Math.max(1, cap);
    if (fullest >= 0.8) w *= 2.5 + 4 * (fullest - 0.8) * 5;
    if (lvl < castle) w *= 1.3;
  }
  if (id === 'hospital') {
    const wounded = count(t.wounded ?? {});
    const beds = hospitalBedsAt(lvl);
    if (wounded > 0 && wounded >= beds * 0.6) w *= 3;
    else if (wounded > beds) w *= 4;
  }
  if (id === 'marketplace') {
    if (castle < 5) w *= 0.3;
    // Traders: stewards like the market; others build it slowly.
    if (pers !== 'steward') w *= 0.6;
  }
  if (id === 'castle') w *= 1.4;
  return w;
}

const RESEARCH_PREF: Record<Personality, Partial<Record<ResearchId, number>>> = {
  steward: { farming: 1.6, forestry: 1.6, masonry: 1.6, logistics: 1.8, architecture: 1.5 },
  raider: { drills: 1.8, fletching: 1.6, horsemanship: 1.6, conscription: 1.5, marching: 1.4, scoutAttack: 1.4, scoutStealth: 1.3 },
  castellan: { fortifiedRamparts: 1.8, armor: 1.7, medicine: 1.5, signalScouts: 1.5, scoutDefense: 1.8 },
  claimant: { drills: 1.5, siegeEngineering: 1.7, fieldCommand: 1.6, marching: 1.4, conscription: 1.3 },
};

export function botResearchWeight(t: Town, id: ResearchId, pers: Personality, cap: number): number {
  let w = RESEARCH_PREF[pers][id] ?? 1;
  const lvl = t.research?.[id] ?? 0;
  // Lower levels first so research stays broad, like a careful player.
  w *= 1 / (1 + lvl * 0.08);
  const branch = RESEARCH[id]?.branch;
  if (branch === 'economy') {
    const fullest = Math.max(...RES_LIST.map((k) => t.resources[k])) / Math.max(1, cap);
    if (id === 'logistics' && fullest > 0.7) w *= 1.4;
  }
  if (id === 'medicine') {
    const wounded = count(t.wounded ?? {});
    if (wounded > hospitalBedsAt(t.buildings.hospital ?? 0) * 0.5) w *= 2;
  }
  return w;
}

/** Zones the bot's troops can currently reach from home (closed gates respected). */
export function botReachableZones(s: GameState, owner: string, home: Town): Set<number> | null {
  if (!s.kingdom) return null;
  return reachableZones(s, owner, zoneAt(home.x, home.y));
}

export function botCanReach(x: number, y: number, reach: Set<number> | null): boolean {
  if (!reach) return true;
  return reach.has(zoneAt(x, y));
}

/** Resource the bot is shortest on, weighted by personality needs. */
export function botNeededResource(t: Town, cap: number): keyof Res {
  let best: keyof Res = 'food';
  let bv = Infinity;
  for (const k of RES_LIST) {
    const v = t.resources[k] / Math.max(1, cap);
    if (v < bv) { bv = v; best = k; }
  }
  return best;
}

export interface GatherNode { id: string; kind: keyof Res; tier: number; x: number; y: number; amount: number; respawnAt: number | null; gathererMarchId: string | null }

/**
 * Pick a resource node: the resource the bot is short on, reachable, and only while storage has room.
 * Returns null when storage is nearly full or nothing suitable is reachable.
 */
export function botPickGatherNode<N extends GatherNode>(s: GameState, owner: string, home: Town, nodes: N[], cap: number, pers: Personality, r: number, d: (ax: number, ay: number, bx: number, by: number) => number): N | null {
  const room = RES_LIST.filter((k) => home.resources[k] < cap * 0.9);
  if (!room.length) return null;
  const reach = botReachableZones(s, owner, home);
  const need = botNeededResource(home, cap);
  const cands: { n: N; w: number }[] = [];
  for (const n of nodes) {
    if (n.respawnAt !== null || n.gathererMarchId) continue;
    const dd = d(n.x, n.y, home.x, home.y);
    if (dd >= 1100) continue;
    if (!room.includes(n.kind)) continue;
    if (!botCanReach(n.x, n.y, reach)) continue;
    let w = 1 + n.tier * 0.4 + (1 - dd / 1100);
    if (n.kind === need) w *= 2.5;
    const fill = home.resources[n.kind] / Math.max(1, cap);
    w *= Math.max(0.2, 1.2 - fill);
    if (pers === 'steward') w *= 1.1;
    cands.push({ n, w });
  }
  if (!cands.length) return null;
  return weightedPick(cands, (c) => c.w, r).n;
}

export interface HuntMonster { id: string; x: number; y: number; alive: boolean; boss: boolean; power: number }

/** Pick a reachable monster the bot's hunting party can beat with good odds. */
export function botPickMonster<M extends HuntMonster>(s: GameState, owner: string, home: Town, mons: M[], partyPower: (m: M) => number, r: number, d: (ax: number, ay: number, bx: number, by: number) => number, busy: (id: string) => boolean): M | null {
  const reach = botReachableZones(s, owner, home);
  const cands: { m: M; w: number }[] = [];
  // The hunting party is the same for every monster.
  let power: number | null = null;
  for (const m of mons) {
    if (!m.alive || m.boss) continue;
    const dd = d(m.x, m.y, home.x, home.y);
    if (dd >= 900) continue;
    if (!botCanReach(m.x, m.y, reach)) continue;
    if (busy(m.id)) continue;
    power ??= partyPower(m);
    const ratio = power / Math.max(1, m.power);
    if (ratio < 1.25) continue;
    cands.push({ m, w: Math.min(3, ratio) + m.power / 2000 + (1 - dd / 900) });
  }
  if (!cands.length) return null;
  return weightedPick(cands, (c) => c.w, r).m;
}

export function troopPower(t: Troops, side: 'attack' | 'defense'): number {
  return UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0) * (side === 'attack' ? UNITS[u].attack : UNITS[u].defense), 0);
}

/** Rough odds (attack / defense) of a structure assault with the given army. */
export function structureOdds(send: Troops, st: TerritoryStructure): number {
  const def = structureDefenders(st);
  return troopPower(send, 'attack') / Math.max(1, troopPower(def.troops, 'defense'));
}

export const troopTotal = count;

/** SECRET: rare, sensible Fortress move by an awake bot of a bot-led alliance, toward a gate it is pressing. */
export function botConsiderFortressMove(s: GameState, botId: string, now: number, random: () => number): boolean {
  const key = allianceKeyOf(s, botId);
  if (!key || isHumanAllianceKey(s, key)) return false;
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (!ai || !ai.members.includes(botId)) return false;
  const a = allianceTerritory(s, key);
  if (!a || fortressMoveBlock(s, botId, now)) return false;
  if (a.structures.some((st) => st.status !== 'intact')) return false;
  const fort = a.structures.find((st) => st.kind === 'fortress');
  if (!fort) return false;
  if (a.structures.some((st) => st.kind === 'watchpost' && st.disconnectedAt !== null)) return false;
  const reserve = watchpostCost(s, key);
  if (a.treasury.wood < FORTRESS_MOVE_COST.wood + reserve.wood || a.treasury.stone < FORTRESS_MOVE_COST.stone + reserve.stone ||
      a.treasury.gold < FORTRESS_MOVE_COST.gold + reserve.gold) return false;

  const members = new Set(ai.members);
  const pressing = new Set(s.marches.filter((m) => members.has(m.owner) && m.phase !== 'returning' && m.targetType === 'gate').map((m) => m.targetId));
  for (const r of [...(s.alliance?.counterRallies ?? []), ...(s.alliance?.alliedRallies ?? [])]) if (members.has(r.leaderId)) pressing.add(r.targetId);
  const reach = reachableZones(s, botId, fort.zone);
  const gates = gatesOf(s)
    .filter((g) => !(g.owner !== null && holdingAllianceKey(s, g) === key))
    .filter((g) => reach.has(g.a) || reach.has(g.b))
    .filter((g) => pressing.has(g.id) || isTerritoryTouchingTarget(s, key, g.x, g.y))
    .filter((g) => Math.hypot(g.x - fort.x, g.y - fort.y) > 950);
  // A captured gate with a foothold on the far side also draws the Fortress into the new zone.
  const footholds = connectedStructures(s, key).filter((st) => st.kind === 'watchpost' && st.linkedGateId && st.zone !== fort.zone && st.placedAt > fort.buildEndsAt);
  const targets: { x: number; y: number; zone: number | null; score: number }[] = [];
  for (const g of gates) targets.push({ x: g.x, y: g.y, zone: null, score: Math.hypot(g.x - fort.x, g.y - fort.y) - (pressing.has(g.id) ? 2000 : 0) });
  for (const f of footholds) targets.push({ x: f.x, y: f.y, zone: f.zone, score: -1000 });
  if (!targets.length) return false;
  if (random() >= 0.03) return false;
  targets.sort((p, q) => p.score - q.score);

  const posts = a.structures.filter((st) => st.kind === 'watchpost' && projects(st));
  for (const target of targets.slice(0, 2)) {
    const current = Math.hypot(target.x - fort.x, target.y - fort.y);
    const candidates: { x: number; y: number; d: number }[] = [];
    for (const c of connectedStructures(s, key)) {
      for (const d of [150, 200, 250, 290]) for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2;
        const x = Math.round(c.x + Math.cos(ang) * d), y = Math.round(c.y + Math.sin(ang) * d);
        if (target.zone !== null && zoneAt(x, y) !== target.zone) continue;
        const td = Math.hypot(target.x - x, target.y - y);
        if (target.zone === null && td > current - 450) continue;
        candidates.push({ x, y, d: td });
      }
    }
    candidates.sort((p, q) => p.d - q.d);
    let best: { x: number; y: number } | null = null, bestScore = Infinity, checked = 0;
    for (const c of candidates) {
      if (!canMoveFortressTo(s, botId, c.x, c.y).ok) continue;
      const conn = watchpostsAfterFortressMove(s, key, c.x, c.y);
      if (!conn) break;
      const lost = posts.filter((p) => !conn.has(p.id)).length;
      if (lost <= 1) {
        const score = c.d + lost * 600;
        if (score < bestScore) { bestScore = score; best = c; }
      }
      if (++checked >= 12) break;
    }
    if (best) return moveFortress(s, botId, best.x, best.y, now) === null;
  }
  return false;
}
