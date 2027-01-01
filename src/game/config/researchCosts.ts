// Market-value-neutral research cost mixes, shared by Solo and Multiplayer.
import { MARKET_REF_VALUE } from './marketValues';
import { splitByMix } from './progression';

type Resources = { food: number; wood: number; stone: number; gold: number };
const KEYS = ['food', 'wood', 'stone', 'gold'] as const;

/** Gold share of lord research costs, by the level being researched. */
export const RESEARCH_COST_TIERS = [
  { min: 1, max: 5, gold: null },
  { min: 6, max: 10, gold: 0.20 },
  { min: 11, max: 15, gold: 0.35 },
  { min: 16, max: 20, gold: 0.42 },
  { min: 21, max: 25, gold: 0.50 },
] as const;

export const ALLIANCE_RESEARCH_GOLD_SHARE = 0.40;

/** null means the first tier keeps each research's original mix. */
export function researchGoldShare(level: number): number | null {
  const l = Math.max(1, level);
  return (RESEARCH_COST_TIERS.find((t) => l <= t.max) ?? RESEARCH_COST_TIERS[RESEARCH_COST_TIERS.length - 1]).gold;
}

function rebalance(old: Resources, base: Resources, gold: number): { total: number; mix: Resources } {
  const rest = base.food + base.wood + base.stone;
  const mix: Resources = {
    food: rest > 0 ? (1 - gold) * base.food / rest : 0,
    wood: rest > 0 ? (1 - gold) * base.wood / rest : 0,
    stone: rest > 0 ? (1 - gold) * base.stone / rest : 0,
    gold,
  };
  const value = KEYS.reduce((n, k) => n + old[k] * MARKET_REF_VALUE[k], 0);
  const unit = KEYS.reduce((n, k) => n + mix[k] * MARKET_REF_VALUE[k], 0);
  return { total: value / unit, mix };
}

export function rebalanceResearchCost(old: Resources, base: Resources, level: number): Resources {
  const gold = researchGoldShare(level);
  if (gold === null) return { ...old };
  const { total, mix } = rebalance(old, base, gold);
  return splitByMix(Math.max(1, Math.round(total)), mix);
}

export function rebalanceAllianceResearchCost(old: { wood: number; stone: number; gold: number }): { wood: number; stone: number; gold: number } {
  const c = { food: 0, ...old };
  // Alliance Treasuries collect more surplus stone than wood: use more stone for research.
  const base = { food: 0, wood: 1, stone: 2, gold: old.gold };
  const { total, mix } = rebalance(c, old.wood + old.stone > 0 ? base : c, ALLIANCE_RESEARCH_GOLD_SHARE);
  const round10 = (n: number) => Math.max(10, Math.round(n / 10) * 10);
  return { wood: round10(total * mix.wood), stone: round10(total * mix.stone), gold: round10(total * mix.gold) };
}
