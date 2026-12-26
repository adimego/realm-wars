import type { Res } from '../sim/types';

/** Standard speed: 1 real minute = 20 game minutes. */
export const STANDARD_SPEED = 20;

/** Each kingdom zone is the size of the original world map. */
export const ZONE_W = 2400;
export const ZONE_H = 1800;
/** The 9-zone kingdom: a 3x3 grid of zones. */
export const MAP_W = ZONE_W * 3;
export const MAP_H = ZONE_H * 3;

export const SIEGE = {
  /** Minimum siege weight (ram 1, catapult 2, commander hero 4). */
  minWeight: 3,
  minPopulation: 12,
  /** Floor: 400 game minutes = 20 real minutes at Standard speed. */
  floorGameMinutes: 400,
  /** Cap: about 10 real hours at Standard speed. */
  capGameMinutes: 12000,
  baseGameMinutes: 300,
  perCastleLevelGameMinutes: 330,
  perWallLevelGameMinutes: 150,
  /** Production multiplier for a besieged town. */
  besiegedProduction: 0.3,
  /** Build/train slowdown for a besieged town. */
  besiegedSlowdown: 2.5,
};

export type NodeKind = keyof Res;
export const NODE_KINDS: NodeKind[] = ['food', 'wood', 'stone', 'gold'];
export const NODE_NAMES: Record<NodeKind, string> = { food: 'Farmland', wood: 'Lumber Camp', stone: 'Quarry', gold: 'Gold Mine' };
/** Gather rate multiplier by tier (index = tier-1). */
export const NODE_TIER_RATE = [1, 1.6, 2.5, 4, 6];
export const NODE_BASE_AMOUNT = [3000, 5000, 8000, 13000, 20000];
/** Gathered per real minute per tier at Standard speed, before carry limits. */
export const NODE_GATHER_PER_MIN = 90;
export const NODE_RESPAWN_REAL_MIN = 20;

export type MonsterTier = 1 | 2 | 3;
export type UnlockableHeroId = 'ranger' | 'wizard' | 'paladin';

export interface MonsterDef {
  kind: string;
  name: string;
  art: string;
  tier: MonsterTier;
  minLevel: number;
  maxLevel: number;
  boss?: boolean;
  /** Named Apex Boss: hero unlocked on the first victory over it. */
  unlocksHero?: UnlockableHeroId;
}

export const MONSTER_TIER_NAMES: Record<MonsterTier, string> = { 1: 'Frontier Beasts', 2: 'Wildlands Titans', 3: "Dragon's Reach" };

/** Three tiers of huntable monsters, levels 1-15, each tier capped by a Named Apex Boss. */
export const MONSTERS: MonsterDef[] = [
  // Tier 1 (Lv 1-5) - Frontier Beasts
  { kind: 'goblin_chieftain', name: 'Goblin Chieftain', art: 'monsters/goblin.webp', tier: 1, minLevel: 1, maxLevel: 2 },
  { kind: 'harpy', name: 'Storm Harpy', art: 'monsters/harpy.webp', tier: 1, minLevel: 2, maxLevel: 3 },
  { kind: 'gryphon', name: 'Suncrest Gryphon', art: 'monsters/gryphon.webp', tier: 1, minLevel: 3, maxLevel: 4 },
  { kind: 'apex_skyfang', name: 'Skarr the Skyfang', art: 'monsters/gryphon.webp', tier: 1, minLevel: 5, maxLevel: 5, boss: true, unlocksHero: 'ranger' },
  // Tier 2 (Lv 6-10) - Wildlands Titans
  { kind: 'dire_lion', name: 'Armored Dire Lion', art: 'monsters/lion.webp', tier: 2, minLevel: 6, maxLevel: 7 },
  { kind: 'orc_warlord', name: 'Orc Warlord', art: 'monsters/orc.webp', tier: 2, minLevel: 7, maxLevel: 8 },
  { kind: 'stone_golem', name: 'Stone Golem', art: 'monsters/golem.webp', tier: 2, minLevel: 8, maxLevel: 9 },
  { kind: 'apex_ironback', name: 'Kragor the Ironback', art: 'monsters/golem.webp', tier: 2, minLevel: 10, maxLevel: 10, boss: true, unlocksHero: 'wizard' },
  // Tier 3 (Lv 11-15) - Dragon's Reach
  { kind: 'emerald_wyvern', name: 'Emerald Wyvern', art: 'monsters/wyvern.webp', tier: 3, minLevel: 11, maxLevel: 12 },
  { kind: 'crimson_dragon', name: 'Crimson Dragon', art: 'monsters/dragon.webp', tier: 3, minLevel: 13, maxLevel: 14 },
  { kind: 'apex_cinderlord', name: 'Ignis the Cinderlord', art: 'monsters/dragon.webp', tier: 3, minLevel: 15, maxLevel: 15, boss: true, unlocksHero: 'paladin' },
];

export const MAX_MONSTER_LEVEL = 15;
export const APEX_BOSSES: MonsterDef[] = MONSTERS.filter((m) => m.boss);
export const MONSTER_BY_KIND: Record<string, MonsterDef> = Object.fromEntries(MONSTERS.map((m) => [m.kind, m]));

export function tierForLevel(level: number): MonsterTier {
  return level <= 5 ? 1 : level <= 10 ? 2 : 3;
}
/** Regular (non-apex) species of a tier that can appear at this level. */
export function monsterPool(tier: MonsterTier, level: number): MonsterDef[] {
  const pool = MONSTERS.filter((m) => !m.boss && m.tier === tier && level >= m.minLevel && level <= m.maxLevel);
  return pool.length ? pool : MONSTERS.filter((m) => !m.boss && m.tier === tier);
}
/** Regular levels available inside a tier (apex levels 5/10/15 excluded). */
export function regularLevels(tier: MonsterTier): number[] {
  const top = tier * 5;
  return [top - 4, top - 3, top - 2, top - 1];
}

/** index = level (0..15). Lv 1-5 stay close to the original early-game balance. */
export const MONSTER_POWER = [0, 260, 560, 1050, 1850, 3200, 4800, 7000, 9800, 13500, 18500, 25000, 34000, 46000, 62000, 85000];
export const BOSS_POWER_MULT = 1.8;
export const MONSTER_RESPAWN_REAL_MIN = 12;
export const BOSS_RESPAWN_REAL_MIN = 45;

export const MARCH = {
  baseSlots: 2,
  /** Hero energy cost to start a hunt. */
  huntEnergy: 10,
  bossEnergy: 20,
};

export const ENERGY = {
  baseMax: 100,
  perHeroHallLevel: 5,
  /** Real minutes per energy point regenerated. */
  regenRealMinutes: 3,
};

/** Share of losses that are wounded (rest die) for the attacker in hunts/field fights. */
export const WOUNDED_SHARE = 0.65;
export const DEFENDER_WOUNDED_SHARE = 0.5;


// ---------- Natural land barriers and the regal walls of the Promised Land ----------
export const TERRAIN_WATER = 1;
export const TERRAIN_ROCK = 2;
export const TERRAIN_TREE = 4;

export type BarrierType = 'mountain' | 'river' | 'forest' | 'wall';

interface SeamSeg { orient: 'v' | 'h'; fixed: number; a: number; b: number; type: BarrierType }

/**
 * Zone seams of the 3x3 kingdom. Outer-zone seams are natural barriers; every seam touching
 * the Promised Land (x 2400..4800, y 1800..3600) is part of its regal walls.
 */
const SEAMS: SeamSeg[] = [
  { orient: 'v', fixed: ZONE_W, a: 0, b: ZONE_H, type: 'mountain' },              // Frostmarch | Northvale
  { orient: 'v', fixed: ZONE_W, a: ZONE_H, b: ZONE_H * 2, type: 'wall' },         // Westmere | Promised Land
  { orient: 'v', fixed: ZONE_W, a: ZONE_H * 2, b: ZONE_H * 3, type: 'forest' },   // Dawnwood | Southreach
  { orient: 'v', fixed: ZONE_W * 2, a: 0, b: ZONE_H, type: 'mountain' },          // Northvale | Suncrest
  { orient: 'v', fixed: ZONE_W * 2, a: ZONE_H, b: ZONE_H * 2, type: 'wall' },     // Promised Land | Eastwatch
  { orient: 'v', fixed: ZONE_W * 2, a: ZONE_H * 2, b: ZONE_H * 3, type: 'river' },// Southreach | Emberfall
  { orient: 'h', fixed: ZONE_H, a: 0, b: ZONE_W, type: 'river' },                 // Frostmarch | Westmere
  { orient: 'h', fixed: ZONE_H, a: ZONE_W, b: ZONE_W * 2, type: 'wall' },         // Northvale | Promised Land
  { orient: 'h', fixed: ZONE_H, a: ZONE_W * 2, b: ZONE_W * 3, type: 'river' },    // Suncrest | Eastwatch
  { orient: 'h', fixed: ZONE_H * 2, a: 0, b: ZONE_W, type: 'forest' },            // Westmere | Dawnwood
  { orient: 'h', fixed: ZONE_H * 2, a: ZONE_W, b: ZONE_W * 2, type: 'wall' },     // Promised Land | Southreach
  { orient: 'h', fixed: ZONE_H * 2, a: ZONE_W * 2, b: ZONE_W * 3, type: 'mountain' }, // Eastwatch | Emberfall
];

/** Half-width (map px) of the impassable corridor of each barrier, covering its painted meander. */
export const BARRIER_HALF_WIDTH: Record<BarrierType, number> = { mountain: 200, river: 150, forest: 210, wall: 95 };

function segDist(seg: SeamSeg, x: number, y: number): number {
  if (seg.orient === 'v') {
    const cy = Math.max(seg.a, Math.min(seg.b, y));
    return Math.hypot(x - seg.fixed, y - cy);
  }
  const cx = Math.max(seg.a, Math.min(seg.b, x));
  return Math.hypot(x - cx, y - seg.fixed);
}

/** Barrier type of the corridor under (x, y), or null on open ground. */
export function barrierAt(x: number, y: number, extra = 0): BarrierType | null {
  let best: BarrierType | null = null, bd = Infinity;
  for (const seg of SEAMS) {
    const d = segDist(seg, x, y);
    if (d <= BARRIER_HALF_WIDTH[seg.type] + extra && d < bd) { bd = d; best = seg.type; }
  }
  return best;
}

/** True if (x, y) lies inside a natural barrier corridor or on the regal walls. */
export function inBarrierCorridor(x: number, y: number, extra = 0): boolean {
  return barrierAt(x, y, extra) !== null;
}

/** Terrain flags kept for older callers: water marks river barriers, rock mountain barriers and walls, trees forest barriers. */
export function terrainAt(x: number, y: number): number {
  const b = barrierAt(x, y);
  if (b === 'river') return TERRAIN_WATER;
  if (b === 'forest') return TERRAIN_TREE;
  if (b === 'mountain' || b === 'wall') return TERRAIN_ROCK;
  return 0;
}

export function isBlockedAt(x: number, y: number): boolean {
  return inBarrierCorridor(x, y);
}

/** True if map point (x, y) lies in a river barrier (optionally expanded by extraMargin map px). */
export function isWaterAt(x: number, y: number, extraMargin = 0): boolean {
  return barrierAt(x, y, extraMargin) === 'river';
}

export type MapPlaceKind = 'castle' | 'other';

export const MAP_FOOTPRINT: Record<MapPlaceKind, { halfW: number; up: number; down: number }> = {
  castle: { halfW: 100, up: 222, down: 64 },
  other: { halfW: 62, up: 80, down: 36 },
};

export const MAP_GROUND_FOOTPRINT: Record<MapPlaceKind, { halfW: number; up: number; down: number }> = {
  castle: { halfW: 100, up: 72, down: 56 },
  other: { halfW: 58, up: 40, down: 30 },
};

function footprintHitsBarrier(x: number, y: number, f: { halfW: number; up: number; down: number }, onlyRiver = false): boolean {
  const reach = Math.max(f.halfW, f.up, f.down);
  for (const seg of SEAMS) {
    if (onlyRiver && seg.type !== 'river') continue;
    const hw = BARRIER_HALF_WIDTH[seg.type];
    // quick reject
    if (segDist(seg, x, y) > hw + reach + 40) continue;
    // sample the footprint rectangle densely enough that a corridor cannot slip between samples
    for (let yy = y - f.up; yy <= y + f.down + 0.1; yy += 16) {
      for (let xx = x - f.halfW; xx <= x + f.halfW + 0.1; xx += 16) {
        if (segDist(seg, xx, yy) <= hw) return true;
      }
    }
    // include the far edges exactly
    for (const yy of [y - f.up, y + f.down]) for (let xx = x - f.halfW; xx <= x + f.halfW + 0.1; xx += 16) {
      if (segDist(seg, xx, yy) <= hw) return true;
    }
  }
  return false;
}

/** True if the entity placed at (x, y) overlaps a natural barrier corridor or the regal walls. */
export function footprintOnBlocked(x: number, y: number, kind: MapPlaceKind): boolean {
  if (inBarrierCorridor(x, y)) return true;
  return footprintHitsBarrier(x, y, MAP_FOOTPRINT[kind]) || footprintHitsBarrier(x, y, MAP_GROUND_FOOTPRINT[kind]);
}

/** True if the sprite drawn at (x, y) would overlap a river barrier. */
export function footprintInWater(x: number, y: number, kind: MapPlaceKind): boolean {
  if (isWaterAt(x, y)) return true;
  return footprintHitsBarrier(x, y, MAP_FOOTPRINT[kind], true);
}

/** Minimum centre-to-centre distance (map px) between map entities. */
export const MAP_SPACING = {
  castleCastle: 290,
  castleOther: 210,
  otherOther: 125,
};

export function minSpacing(a: MapPlaceKind, b: MapPlaceKind): number {
  if (a === 'castle' && b === 'castle') return MAP_SPACING.castleCastle;
  if (a === 'castle' || b === 'castle') return MAP_SPACING.castleOther;
  return MAP_SPACING.otherOther;
}

/** Distance kept from the map edge so sprites stay fully on the map. */
export const MAP_EDGE_MARGIN: Record<MapPlaceKind, number> = { castle: 120, other: 70 };
