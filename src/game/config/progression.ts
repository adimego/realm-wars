// Progression & economy overhaul (every-5-level scaling, T5 troops, research to Lv 25, rescaled economy,
// Lv 21-25 Endgame Tier). Pure data + tiny helpers, no React.

/** Real-time production per hour at Standard speed for one resource building, by level 1..25. */
export const PRODUCTION_PER_HOUR: number[] = [120, 145, 175, 210, 250, 300, 355, 420, 490, 570, 660, 760, 870, 990, 1120, 1260, 1410, 1570, 1740, 1920, 2200, 2520, 2880, 3280, 3750];
/** Storage cap per resource by Castle level 1..25. */
export const STORAGE_CAPS: number[] = [1500, 1800, 2150, 2550, 3000, 3500, 4100, 4800, 5600, 6500, 7500, 8600, 9800, 11100, 12500, 14000, 15700, 17500, 19400, 21500, 24500, 28000, 32000, 36500, 42000];

export function productionAtLevel(level: number): number {
  if (level <= 0) return 0;
  return PRODUCTION_PER_HOUR[Math.min(PRODUCTION_PER_HOUR.length, Math.floor(level)) - 1];
}
export function storageAtLevel(level: number): number {
  if (level <= 0) return 0;
  return STORAGE_CAPS[Math.min(STORAGE_CAPS.length, Math.floor(level)) - 1];
}

/** Extra storage per resource by Warehouse level 1..25, added to the Castle's base storage. */
export const WAREHOUSE_STORAGE: number[] = [
  800, 1400, 2000, 2500, 3000,
  3600, 4300, 5100, 6000, 7000,
  8200, 9600, 11200, 13000, 15000,
  17500, 20500, 24000, 28000, 36000,
  46000, 58000, 72000, 88000, 105000,
];
export function warehouseStorageAt(level: number | undefined): number {
  if (!level || level < 1) return 0;
  const l = Math.floor(level);
  return WAREHOUSE_STORAGE[Math.min(WAREHOUSE_STORAGE.length, l) - 1];
}
/** Total storage per resource. The only capacity formula used by simulation, UI, previews and bots. */
export function cityStorageAt(castle: number, warehouse: number | undefined): number {
  return storageAtLevel(castle) + warehouseStorageAt(warehouse);
}

/** Cost multiplier M(L) for reaching level L (index L-2). */
export const COST_MULT: number[] = [
  1, 1.4, 1.9, 2.5,            // Lv 2-5
  1100 / 300, 5, 2050 / 300, 9, 12, // Lv 6-10
  16, 21, 27, 34, 42,          // Lv 11-15
  52, 64, 78, 95, 115,         // Lv 16-20
  200, 300, 425, 575, 750,     // Lv 21-25 Endgame
];

/** Round to a clean step: 5s under 100, 10s under 1,000, 50s under 10,000, 100s above. */
export function cleanRound(n: number): number {
  const step = n < 100 ? 5 : n < 1000 ? 10 : n < 10000 ? 50 : 100;
  return Math.max(step, Math.round(n / step) * step);
}

/** Split a total across a resource mix proportionally (largest remainder), keeping zero entries zero. */
export function splitByMix(total: number, mix: { food: number; wood: number; stone: number; gold: number }): { food: number; wood: number; stone: number; gold: number } {
  const keys = ['food', 'wood', 'stone', 'gold'] as const;
  const sum = keys.reduce((a, k) => a + mix[k], 0);
  const out = { food: 0, wood: 0, stone: 0, gold: 0 };
  if (sum <= 0) return out;
  const raw = keys.map((k) => (total * mix[k]) / sum);
  const fl = raw.map((v) => Math.floor(v));
  let left = total - fl.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, r: v - Math.floor(v) })).sort((a, b) => b.r - a.r);
  for (const o of order) { if (left <= 0) break; if (mix[keys[o.i]] > 0) { fl[o.i]++; left--; } }
  keys.forEach((k, i) => { out[k] = fl[i]; });
  return out;
}

/** Geometric interpolation of anchor points (level -> value) for levels between anchors. */
export function interpGeo(anchors: Record<number, number>, level: number): number {
  const ls = Object.keys(anchors).map(Number).sort((a, b) => a - b);
  if (level <= ls[0]) return anchors[ls[0]];
  if (level >= ls[ls.length - 1]) return anchors[ls[ls.length - 1]];
  for (let i = 0; i < ls.length - 1; i++) {
    const a = ls[i], b = ls[i + 1];
    if (level >= a && level <= b) {
      const f = (level - a) / (b - a);
      return anchors[a] * Math.pow(anchors[b] / anchors[a], f);
    }
  }
  return anchors[ls[ls.length - 1]];
}

/** Farm upgrade time (real minutes at Standard speed) to reach each level; other buildings scale by a per-building factor. */
export const FARM_TIME_ANCHORS: Record<number, number> = { 2: 1, 5: 3, 6: 4.5, 10: 16, 15: 54, 20: 150, 21: 300, 22: 498, 23: 780, 24: 1200, 25: 1680 };
export const CASTLE_TIME_ANCHORS: Record<number, number> = { 2: 4, 5: 12, 6: 18, 10: 64, 15: 216, 20: 594, 21: 1200, 22: 1980, 23: 3180, 24: 4800, 25: 6780 };

export function farmTimeMinutes(level: number): number { return interpGeo(FARM_TIME_ANCHORS, level); }

/** Research cost curve relative to the tech's Lv 1 cost (Crop Rotation totals from the plan / 60). */
export const RESEARCH_COST_ANCHORS: Record<number, number> = { 1: 1, 5: 190 / 60, 10: 12, 15: 1900 / 60, 20: 4300 / 60, 21: 110, 22: 150, 23: 200, 24: 260, 25: 330 };
/** Research time (real minutes at Standard speed) for Crop Rotation. */
export const RESEARCH_TIME_ANCHORS: Record<number, number> = { 1: 1, 5: 2.8, 10: 9, 15: 26, 20: 65, 21: 240, 22: 420, 23: 720, 24: 1080, 25: 1500 };

// ---------------- Research bonus curves ----------------
export type CurveId = 'prod' | 'logi' | 'inf' | 'arch' | 'siege' | 'speed8' | 'armor' | 'march' | 'horse' | 'field' | 'scout' | 'medcap' | 'medheal' | 'energy' | 'half8';
export const CURVES: Record<CurveId, { steps: number[]; end: number[] }> = {
  prod: { steps: [3, 5, 8, 12], end: [20, 24, 28, 32, 36] },
  logi: { steps: [3, 5, 8, 12], end: [20, 24, 28, 32, 36] },
  inf: { steps: [2, 4, 6, 9], end: [15, 18, 21, 24, 27] },
  arch: { steps: [3, 4, 7, 10], end: [16, 19, 22, 26, 30] },
  siege: { steps: [3, 5, 8, 12], end: [20, 24, 28, 32, 36] },
  speed8: { steps: [2, 4, 6, 9], end: [15, 18, 21, 24, 27] },
  armor: { steps: [1, 2, 3, 5], end: [8, 9, 11, 12, 14] },
  march: { steps: [1.5, 2.5, 4, 6], end: [10, 12, 14, 16, 18] },
  horse: { steps: [2, 3, 5, 7], end: [11, 13, 16, 18, 21] },
  field: { steps: [2, 3, 5, 7], end: [11, 13, 16, 18, 21] },
  scout: { steps: [4, 7, 11, 16], end: [27, 32, 38, 44, 50] },
  medcap: { steps: [4, 7, 11, 16], end: [27, 32, 38, 44, 50] },
  medheal: { steps: [3, 5, 8, 12], end: [20, 24, 28, 32, 36] },
  energy: { steps: [2, 3, 4, 6], end: [10, 12, 14, 16, 18] },
  // Legacy Combat Drills bonus for non-infantry: half of Infantry Tactics.
  half8: { steps: [1, 2, 3, 4.5], end: [7.5, 9, 10.5, 12, 13.5] },
};

/** Cumulative bonus of a curve at level L (percent points, or energy points for 'energy'). */
export function curveBonus(id: CurveId, level: number): number {
  const c = CURVES[id];
  const L = Math.max(0, Math.min(25, Math.floor(level || 0)));
  let t = 0;
  for (let l = 1; l <= L; l++) t += l <= 20 ? c.steps[Math.floor((l - 1) / 5)] : c.end[l - 21];
  return Math.round(t * 100) / 100;
}
/** Curve bonus as a fraction (0.15 = +15%). */
export const curveFrac = (id: CurveId, level: number) => curveBonus(id, level) / 100;

// ---------------- Building milestone helpers ----------------
/** Number of 5-level milestones (5, 10, 15, 20, 25) reached at this level. */
export function milestoneCount(level: number): number {
  return Math.max(0, Math.min(5, Math.floor(level / 5)));
}

/** Lv 2 total cost base per building (plan: Farm 80, Lumber 75, Quarry 90, Gold Mine 130, Barracks 120, Castle 300, Academy 150; others scaled from their old Lv 2 cost). */
export const COST_BASE: Record<string, number> = {
  farm: 80, lumber: 75, quarry: 90, goldmine: 130, barracks: 120, castle: 300, academy: 150,
  hospital: 125, herohall: 150, walls: 105, warehouse: 105, watchtower: 100, marketplace: 110, smithy: 120, tavern: 120,
  embassy: 150, siegeWorkshop: 145, heroMonument: 160,
};

/** Build-time factor relative to the Farm, anchored on Barracks (~2.04x), Academy (~2.54x) and Castle (4x). */
export function timeFactorForBase(base: number): number {
  const pts: [number, number][] = [[80, 1], [120, 57 / 28], [150, 71 / 28], [300, 4]];
  if (base <= pts[0][0]) return Math.max(0.8, 1 + (base - 80) * (pts[1][1] - 1) / 40);
  for (let i = 0; i < pts.length - 1; i++) {
    const [b0, f0] = pts[i], [b1, f1] = pts[i + 1];
    if (base <= b1) return f0 + (base - b0) * (f1 - f0) / (b1 - b0);
  }
  return 4;
}

/** Total upgrade cost to reach `toLevel` (>= 2). */
export function upgradeTotalCost(building: string, toLevel: number): number {
  const base = COST_BASE[building] ?? 100;
  const m = COST_MULT[Math.max(0, Math.min(COST_MULT.length - 1, toLevel - 2))];
  if (building === 'farm' && toLevel === 8) return 540;
  return cleanRound(base * m);
}

/** Real minutes (Standard speed) to upgrade a building to `toLevel` (>= 2), before speed bonuses. */
export function upgradeTimeMinutes(building: string, toLevel: number): number {
  if (building === 'castle') return interpGeo(CASTLE_TIME_ANCHORS, toLevel);
  const f = building === 'farm' ? 1 : timeFactorForBase(COST_BASE[building] ?? 100);
  return farmTimeMinutes(toLevel) * f;
}

/** Castle level at which each constructible building opens (staggered unlock schedule). */
export const UNLOCK_CASTLE: Record<string, number> = {
  barracks: 1, warehouse: 1,
  walls: 2, watchtower: 2,
  hospital: 3, academy: 3, goldmine: 3,
  herohall: 4, tavern: 4,
  embassy: 5, marketplace: 5,
  smithy: 6,
  siegeWorkshop: 8,
  heroMonument: 10,
};

/** Hero Hall: +5 max energy per level to Lv 25, +10 at Lv 10 and 20, Endgame +10 at 21, +10 at 23, +15 at 25. */
export function heroHallEnergy(level: number): number {
  const l = Math.max(0, level);
  return 5 * l + (l >= 10 ? 10 : 0) + (l >= 20 ? 10 : 0) + (l >= 21 ? 10 : 0) + (l >= 23 ? 10 : 0) + (l >= 25 ? 15 : 0);
}

/** Hospital beds: 60 + 40/level, +50 at Lv 5/10/15/20/25, Endgame +150 at 21, +200 at 23, +300 at 25. */
export function hospitalBedsAt(level: number): number {
  const l = Math.max(0, level);
  if (l <= 0) return 0;
  return 60 + 40 * l + 50 * milestoneCount(l) + (l >= 21 ? 150 : 0) + (l >= 23 ? 200 : 0) + (l >= 25 ? 300 : 0);
}

/** Hero Hall Lv 22 and 25 Endgame perks: hero XP gain +5% each. */
export function heroHallXpMult(level: number): number { return (level >= 22 ? 1.05 : 1) * (level >= 25 ? 1.05 : 1); }

/** Troop food upkeep shrinks with the rescaled economy (production is ~1/10 of the old real-time rate), so armies do not starve early. */
export const UPKEEP_ECONOMY_SCALE = 0.1;
