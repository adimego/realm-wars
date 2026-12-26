import type { GameState, Troops, Node, Monster, Quest } from './types';
import type { HeroId } from '../config/heroes';
import { UNIT_IDS, type UnitId } from '../config/units';
import { ENERGY } from '../config/world';
import { isSiegeUnit } from './city';
import { playerTown, heroBusy, estimateHuntOutcome, MIN } from './engine';

/** Number of quests that are complete and not yet claimed. */
export function claimableQuestCount(quests: Pick<Quest, 'claimed' | 'progress' | 'goal'>[]): number {
  return quests.filter((q) => !q.claimed && q.progress >= q.goal).length;
}

export interface BestSquad { heroId: HeroId | null; troops: Troops; winChance: number; confident: boolean }

const HUNT_CONFIDENT = 95;

/**
 * Best Squad for a hunt: the free unlocked hero that gives the most hunt power, plus just enough troops
 * (strongest hunters first, checked with estimateHuntOutcome) to reach a >=95% win chance.
 * If the whole army cannot reach that, the full army is returned. Siege engines are only used when the
 * regular troops alone cannot reach the target.
 */
export function bestHuntSquad(s: GameState, monster: Monster): BestSquad {
  const p = playerTown(s);
  const free = s.heroes.filter((h) => h.unlocked && !heroBusy(s, 'player', h.id));
  const all: Troops = {};
  for (const u of UNIT_IDS) if ((p.troops[u] ?? 0) > 0) all[u] = p.troops[u];
  let heroId: HeroId | null = null;
  let bestPower = -1;
  for (const h of free) {
    const pw = estimateHuntOutcome(s, monster, all, h.id).playerPower;
    if (pw > bestPower + 1e-9) { bestPower = pw; heroId = h.id; }
  }
  const chance = (t: Troops) => estimateHuntOutcome(s, monster, t, heroId).winChance;
  const perUnit = (u: UnitId) => { const one: Troops = { [u]: 1 }; return estimateHuntOutcome(s, monster, one, heroId).playerPower; };
  const fill = (pool: UnitId[]): { troops: Troops; ok: boolean } => {
    const order = [...pool].sort((a, b) => perUnit(b) - perUnit(a) || UNIT_IDS.indexOf(a) - UNIT_IDS.indexOf(b));
    const troops: Troops = {};
    for (const u of order) {
      const avail = p.troops[u] ?? 0;
      if (avail <= 0) continue;
      troops[u] = avail;
      if (chance(troops) >= HUNT_CONFIDENT) {
        // binary search the smallest count of this unit that still reaches the target
        let lo = 1, hi = avail;
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2);
          if (chance({ ...troops, [u]: mid }) >= HUNT_CONFIDENT) hi = mid; else lo = mid + 1;
        }
        troops[u] = lo;
        return { troops, ok: true };
      }
    }
    return { troops, ok: chance(troops) >= HUNT_CONFIDENT };
  };
  const regular = UNIT_IDS.filter((u) => !isSiegeUnit(u));
  let res = fill(regular);
  if (!res.ok) {
    const withSiege = fill(UNIT_IDS.filter((u) => (p.troops[u] ?? 0) > 0));
    if (withSiege.ok || estimateHuntOutcome(s, monster, withSiege.troops, heroId).playerPower > estimateHuntOutcome(s, monster, res.troops, heroId).playerPower) res = withSiege;
  }
  return { heroId, troops: res.troops, winChance: chance(res.troops), confident: res.ok };
}

/** Best Squad for attacks and sieges: the strongest free hero and every available troop (siege engines included). */
export function bestAttackSquad(s: GameState): { heroId: HeroId | null; troops: Troops } {
  const p = playerTown(s);
  const troops: Troops = {};
  for (const u of UNIT_IDS) if ((p.troops[u] ?? 0) > 0) troops[u] = p.troops[u];
  let heroId: HeroId | null = null;
  let best = -1;
  for (const h of s.heroes.filter((x) => x.unlocked && !heroBusy(s, 'player', x.id))) {
    const pw = estimateHuntOutcome(s, { power: 1 } as Monster, troops, h.id).playerPower;
    if (pw > best + 1e-9) { best = pw; heroId = h.id; }
  }
  return { heroId, troops };
}

export interface NodeQuery { kind?: Node['kind'] | 'any'; tier?: number | 'any' }

/** Nearest live, unoccupied resource node to the player's castle matching the kind/level filter. */
export function findNearestNode(s: GameState, q: NodeQuery = {}): Node | null {
  const p = playerTown(s);
  let best: Node | null = null;
  let bd = Infinity;
  for (const n of s.nodes) {
    if (n.respawnAt !== null || n.amount <= 0) continue;
    if (n.gathererMarchId) continue;
    if (q.kind && q.kind !== 'any' && n.kind !== q.kind) continue;
    if (q.tier && q.tier !== 'any' && n.tier !== q.tier) continue;
    const d = Math.hypot(n.x - p.x, n.y - p.y);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

export interface MonsterQuery { level?: number | 'any'; tier?: 1 | 2 | 3 | 'any' }

/** Nearest living monster to the player's castle matching the level (or tier) filter. */
export function findNearestMonster(s: GameState, q: MonsterQuery = {}): Monster | null {
  const p = playerTown(s);
  let best: Monster | null = null;
  let bd = Infinity;
  for (const m of s.monsters) {
    if (!m.alive) continue;
    if (q.level && q.level !== 'any' && m.level !== q.level) continue;
    if (q.tier && q.tier !== 'any' && (m.tier ?? (m.level <= 5 ? 1 : m.level <= 10 ? 2 : 3)) !== q.tier) continue;
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    if (d < bd) { bd = d; best = m; }
  }
  return best;
}

export interface EnergyTiming { current: number; max: number; regenMinutes: number; msToNext: number; msToFull: number }

/** Hero energy status and real-time waits, matching the tick regen (one point per ENERGY.regenRealMinutes). */
export function energyTiming(s: GameState, max: number): EnergyTiming {
  const cur = Math.min(s.energy, max);
  const per = ENERGY.regenRealMinutes * MIN;
  if (cur >= max) return { current: s.energy, max, regenMinutes: ENERGY.regenRealMinutes, msToNext: 0, msToFull: 0 };
  const next = Math.min(max, Math.floor(cur + 1e-9) + 1);
  return {
    current: s.energy, max, regenMinutes: ENERGY.regenRealMinutes,
    msToNext: Math.max(0, (next - cur) * per),
    msToFull: Math.max(0, (max - cur) * per),
  };
}
