import type { Troops } from './types';
import { UNITS, UNIT_IDS, type UnitId } from '../config/units';

export const CASUALTY_ORDER_TEXT = 'Casualties fall on the lowest troop tiers first: all T1 troops are lost before T2, then T3, T4 and finally T5.';

const TIERS: UnitId[][] = [1, 2, 3, 4, 5].map((tier) => UNIT_IDS.filter((u) => UNITS[u].tier === tier));

/** Allocate an exact number of casualties, lowest tier first. Units within one tier share casualties proportionally. */
export function tierCasualties(t: Troops, count: number): Troops {
  const out: Troops = {};
  let left = Math.max(0, Math.round(count));
  for (const tier of TIERS) {
    if (left <= 0) break;
    const total = tier.reduce((n, u) => n + Math.max(0, t[u] ?? 0), 0);
    if (!total) continue;
    if (left >= total) {
      for (const u of tier) if ((t[u] ?? 0) > 0) out[u] = t[u]!;
      left -= total;
      continue;
    }
    let assigned = 0;
    const rem: { u: UnitId; r: number }[] = [];
    for (const u of tier) {
      const n = Math.max(0, t[u] ?? 0);
      if (!n) continue;
      const exact = left * n / total;
      const whole = Math.floor(exact);
      if (whole > 0) out[u] = whole;
      assigned += whole;
      rem.push({ u, r: exact - whole });
    }
    rem.sort((a, b) => b.r - a.r);
    for (let i = 0; assigned < left && i < rem.length; i++, assigned++) {
      const u = rem[i].u;
      out[u] = (out[u] ?? 0) + 1;
    }
    left = 0;
  }
  return out;
}

/** Keep the existing total number of casualties and redistribute them by tier. */
export function battleCasualties(t: Troops, frac: number): Troops {
  let total = 0;
  for (const u of UNIT_IDS) {
    const n = t[u] ?? 0;
    const l = Math.min(n, Math.round(n * frac));
    if (l > 0) total += l;
  }
  return tierCasualties(t, total);
}

/** Troops that escape after a capture: the highest surviving tiers leave first. */
export function retreatSurvivors(t: Troops, count: number): Troops {
  const total = UNIT_IDS.reduce((n, u) => n + Math.max(0, t[u] ?? 0), 0);
  const lost = tierCasualties(t, total - Math.min(total, Math.max(0, count)));
  const out: Troops = {};
  for (const u of UNIT_IDS) {
    const n = (t[u] ?? 0) - (lost[u] ?? 0);
    if (n > 0) out[u] = n;
  }
  return out;
}

/** Share casualties of each unit among contingents, preserving the exact total. */
export function shareCasualties(losses: Troops, parts: Troops[]): Troops[] {
  const out: Troops[] = parts.map(() => ({}));
  for (const u of UNIT_IDS) {
    const wantLoss = losses[u] ?? 0;
    if (!wantLoss) continue;
    const weight = parts.reduce((n, p) => n + Math.max(0, p[u] ?? 0), 0);
    if (!weight) continue;
    const want = Math.min(wantLoss, weight);
    let left = want;
    const rem: { i: number; r: number }[] = [];
    parts.forEach((p, i) => {
      const exact = want * Math.max(0, p[u] ?? 0) / weight;
      const n = Math.floor(exact);
      if (n) out[i][u] = n;
      left -= n;
      rem.push({ i, r: exact - n });
    });
    rem.sort((a, b) => b.r - a.r || a.i - b.i);
    for (const { i } of rem) {
      if (!left) break;
      if ((out[i][u] ?? 0) < (parts[i][u] ?? 0)) {
        out[i][u] = (out[i][u] ?? 0) + 1;
        left--;
      }
    }
  }
  return out;
}
