/** Shared Marketplace progression for Solo, Multiplayer and bots. */
export const MARKET_PROGRESSION_MAX_LEVEL = 25;

/** Maximum units of one resource offered in a single new Marketplace listing. */
const MAX_PER_TRADE = [
  500, 650, 800, 1000, 1500,
  1900, 2300, 2800, 3400, 4000,
  4700, 5500, 6300, 7100, 8000,
  9000, 10100, 11300, 12600, 14000,
  15800, 17800, 20000, 22500, 25000,
];

function builtLevel(level: number): number {
  if (!Number.isFinite(level) || level < 1) return 0;
  return Math.min(MARKET_PROGRESSION_MAX_LEVEL, Math.floor(level));
}

/** Market tax burned on each trade: 15% at Lv 1, falling 0.5 percentage points per level to a floor of 2.5%. */
export function marketTaxRate(marketLevel: number): number {
  const lvl = Number.isFinite(marketLevel) ? Math.max(1, Math.floor(marketLevel || 1)) : 1;
  return Math.max(2.5, 15 - (lvl - 1) * 0.5) / 100;
}

/** Daily trade volume cap (in reference-value units), scaling with Marketplace level. */
export function dailyTradeLimit(marketLevel: number): number {
  const lvl = builtLevel(marketLevel);
  return lvl ? 2000 + lvl * 1200 : 0;
}

/** Maximum simultaneous open listings per player. */
export function maxOpenListings(marketLevel: number): number {
  const lvl = builtLevel(marketLevel);
  return lvl ? 3 + Math.floor(lvl / 5) : 0;
}

export function marketMaxPerTrade(marketLevel: number): number {
  const lvl = builtLevel(marketLevel);
  return lvl ? MAX_PER_TRADE[lvl - 1] : 0;
}
