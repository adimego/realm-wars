// Castle visual progression: 4 prestige tiers based on Castle level.
export type CastleTierId = 1 | 2 | 3 | 4;
export type CastleCrest = 'iron' | 'silver' | 'gold' | 'imperial';

export interface CastleTier {
  tier: CastleTierId;
  title: string;
  crest: CastleCrest;
  crestName: string;
  minLevel: number;
  /** Level range label, e.g. "Lv 4–6". */
  range: string;
}

export const CASTLE_TIERS: CastleTier[] = [
  { tier: 1, title: 'Outpost Keep', crest: 'iron', crestName: 'Iron crest', minLevel: 1, range: 'Lv 1–3' },
  { tier: 2, title: 'Stone Stronghold', crest: 'silver', crestName: 'Silver crest', minLevel: 4, range: 'Lv 4–6' },
  { tier: 3, title: 'Royal Fortress', crest: 'gold', crestName: 'Royal Gold crest', minLevel: 7, range: 'Lv 7–9' },
  { tier: 4, title: 'Imperial Citadel', crest: 'imperial', crestName: 'Crowned Imperial Gold crest', minLevel: 10, range: 'Lv 10+' },
];

export function castleVisualTier(level: number): CastleTier {
  const lv = Math.max(1, Math.floor(level || 1));
  if (lv >= 10) return CASTLE_TIERS[3];
  if (lv >= 7) return CASTLE_TIERS[2];
  if (lv >= 4) return CASTLE_TIERS[1];
  return CASTLE_TIERS[0];
}

/** The next visual tier and the Castle level that unlocks it, or null at the top tier. */
export function nextCastleTier(level: number): CastleTier | null {
  const t = castleVisualTier(level).tier;
  return t >= 4 ? null : CASTLE_TIERS[t];
}
