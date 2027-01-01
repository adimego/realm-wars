// Shared Embassy capacities and alliance bonus for Solo Kingdom and Multiplayer.
import { UNITS, UNIT_IDS } from '../config/units';
import type { GameState, Troops } from './types';
import { allianceKeyOf } from './kingdom';
import { humanAllianceByKey, isAllianceKey } from './humanAlliances';

export const EMBASSY_ALLIANCE_BONUS_CAP = 0.05;

function interpolate(level: number, values: number[]): number {
  const l = Math.max(0, Math.floor(level || 0));
  if (l === 0) return 0;
  const anchors = [1, 5, 10, 15, 20, 25];
  if (l >= 25) return values[values.length - 1];
  for (let i = 0; i < anchors.length - 1; i++) {
    if (l <= anchors[i + 1]) {
      const f = (l - anchors[i]) / (anchors[i + 1] - anchors[i]);
      return Math.round((values[i] + f * (values[i + 1] - values[i])) / 5) * 5;
    }
  }
  return values[values.length - 1];
}

/** Based on live armies (early lords about 100–200 pop, active lords about 400–600) and later army pacing. */
export function embassyGarrisonCap(level: number): number {
  return interpolate(level, [100, 350, 750, 1150, 1650, 2600]);
}

/** Allied troops that can join a rally, in addition to the leader's own contingent. */
export function embassyRallyCap(level: number): number {
  return interpolate(level, [300, 750, 1200, 1700, 2300, 3000]);
}

export function embassyBonusContribution(level: number): number {
  return Math.max(0, Math.min(25, Math.floor(level || 0))) * 0.001;
}

export function embassyPercent(v: number): string {
  return (Math.round(v * 10000) / 100).toLocaleString('en-US') + '%';
}

export function allianceEmbassyBonus(s: GameState, owner: string): number {
  const key = allianceKeyOf(s, owner);
  if (!key || !isAllianceKey(s, key)) return 0;
  let members: string[];
  if (key === 'player') members = ['player', ...(s.alliance?.members ?? [])];
  else {
    const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
    members = ai?.members ?? [];
  }
  const unique = new Set(members);
  let total = 0;
  const seen = new Set<string>();
  for (const t of s.towns) {
    if (!unique.has(t.owner) || seen.has(t.owner)) continue;
    seen.add(t.owner);
    total += embassyBonusContribution(t.buildings.embassy ?? 0);
  }
  return Math.min(EMBASSY_ALLIANCE_BONUS_CAP, Math.round(total * 100000) / 100000);
}

export function embassyPop(troops: Troops | undefined): number {
  let n = 0;
  if (troops) for (const u of UNIT_IDS) n += (troops[u] ?? 0) * UNITS[u].pop;
  return n;
}

/** Split a contingent at the remaining capacity, keeping its mix of troop types where possible. */
export function splitEmbassyTroops(troops: Troops, budget: number): [Troops, Troops] {
  const acc: Troops = {}, rest: Troops = {};
  let room = Math.max(0, budget);
  const total = embassyPop(troops);
  if (total <= room) {
    for (const u of UNIT_IDS) if (troops[u]) acc[u] = troops[u];
    return [acc, rest];
  }
  for (const u of UNIT_IDS) {
    const n = troops[u] ?? 0;
    if (n <= 0) continue;
    const fit = Math.min(n, Math.floor(n * room / total));
    if (fit > 0) acc[u] = fit;
  }
  room -= embassyPop(acc);
  for (const u of UNIT_IDS) {
    const n = troops[u] ?? 0;
    if (n <= 0) continue;
    const left = n - (acc[u] ?? 0);
    const extra = Math.max(0, Math.min(left, Math.floor((room + 1e-9) / UNITS[u].pop)));
    if (extra > 0) { acc[u] = (acc[u] ?? 0) + extra; room -= extra * UNITS[u].pop; }
    if (left - extra > 0) rest[u] = left - extra;
  }
  return [acc, rest];
}

type RallyLike = { id: string; joined: { troops: Troops }[] };

export function rallyLeaderCapacity(s: GameState, leaderId: string): number {
  const level = s.towns.find((t) => t.owner === leaderId)?.buildings.embassy ?? 0;
  // Older rallies may belong to a leader whose Embassy was never recorded.
  return embassyRallyCap(Math.max(1, level));
}

export function rallyRoom(s: GameState, r: RallyLike, leaderId: string, includeInbound = true): number {
  let used = 0;
  for (const j of r.joined) used += embassyPop(j.troops);
  if (includeInbound) {
    for (const m of s.marches) {
      if (m.rallyId === r.id && m.phase === 'outbound' && (m.allianceRole === 'rallyJoin' || m.allianceRole === 'alliedRallyJoin' || m.allianceRole === 'counterJoin')) {
        used += embassyPop(m.troops);
      }
    }
  }
  return Math.max(0, rallyLeaderCapacity(s, leaderId) - used);
}

export function rallyJoinCapacityError(s: GameState, r: RallyLike, leaderId: string, troops: Troops): string | null {
  const room = rallyRoom(s, r, leaderId);
  if (embassyPop(troops) <= room) return null;
  if (room <= 0) return 'This rally is full. The leader can upgrade their Embassy to make room for more allied troops.';
  return 'This rally has room for only ' + Math.floor(room).toLocaleString('en-US') + ' more pop (' + Math.floor(embassyPop(troops)).toLocaleString('en-US') + ' selected). Send fewer troops.';
}

