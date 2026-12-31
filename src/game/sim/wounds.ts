// Hospital casualties for fights between lords. Each contingent's wounded go to its own lord's hospital.
import type { GameState, Town, Troops } from './types';
import { UNIT_IDS } from '../config/units';
import { hospitalBedsAt } from '../config/progression';
import { researchHospitalCapMult } from '../config/research';
import { WOUNDED_SHARE, DEFENDER_WOUNDED_SHARE } from '../config/world';

export interface WoundResult { wounded: number; dead: number; woundedByUnit: Troops; deadByUnit: Troops }

export function mergeTroops(into: Troops, from: Troops | undefined): Troops {
  if (from) for (const u of UNIT_IDS) if (from[u]) into[u] = (into[u] ?? 0) + from[u]!;
  return into;
}

export function troopsDiff(before: Troops, after: Troops): Troops {
  const out: Troops = {};
  for (const u of UNIT_IDS) { const d = (before[u] ?? 0) - (after[u] ?? 0); if (d > 0) out[u] = d; }
  return out;
}

export function capTroops(losses: Troops, limit: Troops): Troops {
  const out: Troops = {};
  for (const u of UNIT_IDS) { const n = Math.min(losses[u] ?? 0, Math.max(0, limit[u] ?? 0)); if (n > 0) out[u] = n; }
  return out;
}

export function sumTroops(t: Troops | undefined): number {
  return t ? UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0) : 0;
}

/** Send wounded casualties to a hospital without removing troops from any contingent. Overflow dies. */
export const casualtyRecorder: { current: null | ((town: Town, losses: Troops, share: number, r: WoundResult, side?: 'attacker' | 'defender') => void) } = { current: null };

export function hospitalizeIn(town: Town | undefined | null, losses: Troops, share: number, side?: 'attacker' | 'defender'): WoundResult {
  const r = hospitalizeInner(town, losses, share);
  if (town && casualtyRecorder.current) casualtyRecorder.current(town, losses, share, r, side);
  return r;
}

function hospitalizeInner(town: Town | undefined | null, losses: Troops, share: number): WoundResult {
  let wounded = 0, dead = 0;
  const woundedByUnit: Troops = {}, deadByUnit: Troops = {};
  const count = (t: Troops | undefined) => t ? Object.values(t).reduce((a: number, v) => a + (v ?? 0), 0) : 0;
  const cap = town ? Math.round(hospitalBedsAt(town.buildings.hospital) * researchHospitalCapMult(town.research)) : 0;
  const space = town ? Math.max(0, cap - count(town.wounded) - (town.healQueue ?? []).reduce((a, j) => a + count(j.troops), 0)) : 0;
  for (const u of UNIT_IDS) {
    const l = losses[u] ?? 0; if (!l) continue;
    let w = Math.round(l * share);
    const room = Math.max(0, space - wounded);
    if (w > room) w = room;
    if (town && w > 0) town.wounded[u] = (town.wounded[u] ?? 0) + w;
    if (w > 0) woundedByUnit[u] = w;
    if (l - w > 0) deadByUnit[u] = l - w;
    wounded += w; dead += l - w;
  }
  return { wounded, dead, woundedByUnit, deadByUnit };
}

export function hospitalize(s: GameState, owner: string | null | undefined, losses: Troops, side: 'attacker' | 'defender', into?: Troops): WoundResult {
  const town = owner ? s.towns.find((t) => t.owner === owner) : undefined;
  const r = hospitalizeIn(town, losses, side === 'attacker' ? WOUNDED_SHARE : DEFENDER_WOUNDED_SHARE, side);
  if (into) mergeTroops(into, r.woundedByUnit);
  return r;
}
