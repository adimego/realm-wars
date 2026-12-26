// Structured battle-report detail: power comparison, class counter swings, hero skill/gear impact,
// walls / garrison / landmark buffs and per-unit casualties. Pure TypeScript, no React.
// Only public combat facts are recorded here: never any part of a rival bot's secret schedule,
// sleep hours, personality or alarm habits.
import { UNITS, UNIT_IDS, UNIT_CLASS_NAMES, COUNTERS, type UnitId, type UnitClass } from '../config/units';
import type { BattleCasualtyRow, BattleDetail, BattleHeroImpact, Report, Troops } from './types';

export type { BattleCasualtyRow, BattleDetail, BattleHeroImpact };

const sum = (t: Troops) => UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0);
const pct1 = (x: number) => Math.round(x * 1000) / 10;

/** Per-unit Sent / Survived / Wounded / Lost rows. */
export function casualtyRows(sent: Troops, losses: Troops, wounded: Troops): BattleCasualtyRow[] {
  const out: BattleCasualtyRow[] = [];
  for (const u of UNIT_IDS) {
    const s = sent[u] ?? 0;
    if (s <= 0) continue;
    const lostAll = Math.min(s, losses[u] ?? 0);
    const w = Math.min(lostAll, wounded[u] ?? 0);
    out.push({ unit: u, sent: s, survived: s - lostAll, wounded: w, lost: lostAll - w });
  }
  return out;
}

/**
 * Split a side's total wounded count across its per-unit losses (largest remainder), for fights where
 * wounded are tracked per side rather than per unit (e.g. allied contingents).
 */
export function spreadWounded(losses: Troops, woundedTotal: number): Troops {
  const total = sum(losses);
  const out: Troops = {};
  if (total <= 0 || woundedTotal <= 0) return out;
  const target = Math.min(total, woundedTotal);
  const parts = UNIT_IDS.filter((u) => (losses[u] ?? 0) > 0).map((u) => {
    const exact = (losses[u] ?? 0) * target / total;
    return { u, n: Math.floor(exact), rem: exact - Math.floor(exact) };
  });
  let left = target - parts.reduce((a, p) => a + p.n, 0);
  parts.sort((a, b) => b.rem - a.rem);
  for (const p of parts) { if (left > 0 && p.n < (losses[p.u] ?? 0)) { p.n++; left--; } }
  for (const p of parts) if (p.n > 0) out[p.u] = p.n;
  return out;
}

export interface CounterSwingInput {
  /** Counter advantage (fraction) of the attacker over the defender, from the combat math. */
  attackerAdv: number;
  defenderAdv: number;
  attackerTroops: Troops;
  defenderTroops: Troops;
  playerSide: 'attacker' | 'defender';
  /** Hunts and monster rallies: monsters have no troop classes. */
  vsMonster?: boolean;
}

function strongestClass(own: Troops, enemy: Troops): { cls: UnitClass; target: UnitClass; share: number } | null {
  const shares: Record<UnitClass, number> = { infantry: 0, archer: 0, cavalry: 0, siege: 0 };
  const total = sum(enemy);
  if (total <= 0) return null;
  for (const u of UNIT_IDS) if ((enemy[u] ?? 0) > 0) shares[UNITS[u].unitClass] += enemy[u] ?? 0;
  let best: { cls: UnitClass; target: UnitClass; share: number } | null = null;
  for (const cls of ['infantry', 'cavalry', 'archer'] as UnitClass[]) {
    const target = COUNTERS[cls];
    if (!target) continue;
    if (!UNIT_IDS.some((u) => UNITS[u].unitClass === cls && (own[u] ?? 0) > 0)) continue;
    const share = shares[target] / total;
    if (share > 0 && (!best || share > best.share)) best = { cls, target, share };
  }
  return best;
}

/** Player-perspective class counter swing text, e.g. "+12% Counter Advantage: Infantry beat enemy Cavalry". */
export function counterSwingText(c: CounterSwingInput): { text: string; tone: 'good' | 'bad' | 'neutral' } {
  if (c.vsMonster) return { text: 'No class matchup: monsters fight without troop classes.', tone: 'neutral' };
  const mine = c.playerSide === 'attacker';
  const ownAdv = mine ? c.attackerAdv : c.defenderAdv;
  const foeAdv = mine ? c.defenderAdv : c.attackerAdv;
  const own = mine ? c.attackerTroops : c.defenderTroops;
  const foe = mine ? c.defenderTroops : c.attackerTroops;
  const net = pct1(ownAdv - foeAdv);
  if (Math.abs(net) < 1) {
    if (pct1(ownAdv) >= 1 && pct1(foeAdv) >= 1) return { text: `Neutral matchup (both sides counter: +${pct1(ownAdv)}% vs +${pct1(foeAdv)}%)`, tone: 'neutral' };
    return { text: 'Neutral matchup', tone: 'neutral' };
  }
  if (net > 0) {
    const b = strongestClass(own, foe);
    return { text: `+${pct1(ownAdv)}% Counter Advantage` + (b ? `: ${UNIT_CLASS_NAMES[b.cls]} beat enemy ${UNIT_CLASS_NAMES[b.target]}` : ''), tone: 'good' };
  }
  const b = strongestClass(foe, own);
  return { text: `−${pct1(foeAdv)}% Counter Disadvantage` + (b ? `: enemy ${UNIT_CLASS_NAMES[b.cls]} beat your ${UNIT_CLASS_NAMES[b.target]}` : ''), tone: 'bad' };
}

/** True when a report carries a usable structured breakdown (older reports do not). */
export function hasBattleDetail(r: Report): r is Report & { battleDetail: BattleDetail } {
  const d = r.battleDetail;
  return !!d && typeof d === 'object' && typeof d.attackerPower === 'number' && typeof d.defenderPower === 'number'
    && Array.isArray(d.attackerCasualties) && Array.isArray(d.defenderCasualties) && Array.isArray(d.heroes) && !!d.defense;
}

/** Attach a detail to the newest report if it matches (reports are unshifted). */
export function attachDetail(reports: Report[], title: string, at: number, detail: BattleDetail): void {
  const r = reports[0];
  if (r && r.title === title && r.at === at) r.battleDetail = detail;
}

export const unitName = (u: UnitId) => UNITS[u].name;
