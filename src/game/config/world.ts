import type { Res } from '../sim/types';

/** Standard speed: 1 real minute = 20 game minutes. */
export const STANDARD_SPEED = 20;

export const MAP_W = 2400;
export const MAP_H = 1800;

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

export interface MonsterDef {
  kind: string;
  name: string;
  art: string;
  boss?: boolean;
}

export const MONSTERS: MonsterDef[] = [
  { kind: 'slime', name: 'Meadow Slime', art: 'monsters/goblin.webp' },
  { kind: 'mushroom', name: 'Mushroom Sprite', art: 'monsters/goblin.webp' },
  { kind: 'boar', name: 'Wild Boar', art: 'monsters/goblin.webp' },
  { kind: 'bat', name: 'Cave Bat', art: 'monsters/goblin.webp' },
  { kind: 'goblin', name: 'Goblin Scout', art: 'monsters/goblin.webp' },
  { kind: 'spider', name: 'Giant Spider', art: 'monsters/goblin.webp' },
  { kind: 'ghost', name: 'Wandering Ghost', art: 'monsters/orc.webp' },
  { kind: 'orc', name: 'Orc Brute', art: 'monsters/orc.webp' },
  { kind: 'treant', name: 'Angry Treant', art: 'monsters/golem.webp' },
  { kind: 'ogre', name: 'Ogre', art: 'monsters/orc.webp' },
  { kind: 'golem', name: 'Stone Golem', art: 'monsters/golem.webp' },
  { kind: 'necromancer', name: 'Necromancer', art: 'monsters/orc.webp' },
  { kind: 'dragon', name: 'Melon Dragon (Boss)', art: 'monsters/dragon.webp', boss: true },
];

export const MONSTER_POWER = [0, 260, 620, 1250, 2300, 4000];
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


// ---------- World map placement: river exclusion + spacing ----------
/**
 * River exclusion zone, derived offline from public/assets/map/ground.webp (1536x1152).
 * Turquoise river pixels were detected by colour, the rocky riverbanks were added
 * (grey rock pixels within ~45 image px of the water), then a ~40 map-px safety
 * buffer was applied. The result is rasterised onto a 120x90 grid (20x20 map px
 * per cell); a cell is blocked if any of it touches the buffered river/bank.
 * Stored as base64 of row-major, MSB-first packed bits. No runtime image decoding.
 */
export const WATER_GRID_W = 120;
export const WATER_GRID_H = 90;
const WATER_BITS_B64 =
  'AA////wAAAAAAAAAAAAAAA////wAAAAAAAAAAAAAAAf///8AAAAAAAAAAAAAAAf///8AAAAAAAAAAAAAAAf////wAAAAAAAAAAAAAAP////4AAAAAAAAAAAAAAAP///4AAAAAAAAAAAAAAAH////AAAAAAAAAAAAAAAA////4AAAAAAAAAAAAAAAH///+AAAAAAAAAAAAAAAA////AAAAAAAAAAAAAAAA////+AAAAAAAAAAAAAAAf////wAAAAAAAAAAAAAAH////wAAAAAAAAAAAAAAD////8AAAAAAAAAAAAAAA////+AAAAAAAAAAAAAAAH///+AAAAAAAAAAAAAAAD////+AAAAAAAAAAAAAAA/////AAAAAAAAAAAAAAAf////wAAAAAAAAAAAAAAD////wAAAAAAAAAAAAAAAf///4AAAAAAAAAAAAAAAP////AAAAAAAAAAAAAAAP////gAAAAAAAAAAAAAAH////gAAAAAAAAAAAAAAH////gAAAAAAAAAAAAAAB////wAAAAAAAAAAAAAAA////4AAAAAAAAAAAAAAAf///+AAAAAAAAAAAAAAAf////4AAAAAAAAAAAAAAP////4AAAAAAAAAAAAAAB////8AAAAAAAAAAAAAAA/////AAAAAAAAAAAAAAAf////+AAAAAAAAAAAAAAH////+AAAAAAAAAAAAAAH/////gAAAAAAAAAAAAAB/////+AAAAAAAAAAAAAB//////+AAAAAAAAAAAAAf//////AAAAAAAAAAAAAP///////gAAAAAAAAAAAH///////4AAAAAAAAAAAAf///////AAAAAAAAAAAAf///////AAAAAAAAAAAAD///////AAAAAAAAAAAAAB//////AAAAAAAAAAAAAB//////AAAAAAAAAAAAAAD/////AAAAAAAAAAAAAAAP////AAAAAAAAAAAAAAAD////AAAAAAAAAAAAAAAA////AAAAAAAAAAAAAAAAH///AAAAAAAAAAAAAAAAD///AAAAAAAAAAAAAAAAAD//AAAAAAAAAAAAAAAAAA//AAAAAAAAAAAAAAAAAAP/AAAAAAAAAAAAAAAAAAD/AAAAAAAAAAAAAAAAAAB/AAAAAAAAAAAAAAAAAAB8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

let waterCells: Uint8Array | null = null;
function waterGrid(): Uint8Array {
  if (waterCells) return waterCells;
  const bin = atob(WATER_BITS_B64);
  const cells = new Uint8Array(WATER_GRID_W * WATER_GRID_H);
  for (let i = 0; i < cells.length; i++) cells[i] = (bin.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
  waterCells = cells;
  return cells;
}

function cellBlocked(cx: number, cy: number): boolean {
  if (cx < 0 || cy < 0 || cx >= WATER_GRID_W || cy >= WATER_GRID_H) return false;
  return waterGrid()[cy * WATER_GRID_W + cx] === 1;
}

/** True if map point (x, y) lies in the river / riverbank exclusion zone (optionally expanded by extraMargin map px). */
export function isWaterAt(x: number, y: number, extraMargin = 0): boolean {
  const cw = MAP_W / WATER_GRID_W, ch = MAP_H / WATER_GRID_H;
  if (extraMargin <= 0) return cellBlocked(Math.floor(x / cw), Math.floor(y / ch));
  const i0 = Math.floor((x - extraMargin) / cw), i1 = Math.floor((x + extraMargin) / cw);
  const j0 = Math.floor((y - extraMargin) / ch), j1 = Math.floor((y + extraMargin) / ch);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (!cellBlocked(i, j)) continue;
    // distance from point to this cell's rectangle
    const dx = Math.max(i * cw - x, 0, x - (i + 1) * cw);
    const dy = Math.max(j * ch - y, 0, y - (j + 1) * ch);
    if (dx * dx + dy * dy <= extraMargin * extraMargin) return true;
  }
  return false;
}

export type MapPlaceKind = 'castle' | 'other';

/**
 * Rendered footprint of each map object relative to its anchor point (x, y),
 * in map px, sized for the largest level (castle Lv 25, node tier 5, boss).
 * Sprites are anchored at 78% of their height, so tall castles reach far upward.
 */
export const MAP_FOOTPRINT: Record<MapPlaceKind, { halfW: number; up: number; down: number }> = {
  castle: { halfW: 100, up: 222, down: 64 },
  other: { halfW: 62, up: 80, down: 36 },
};

/** True if the sprite drawn at (x, y) would overlap the river exclusion zone. */
export function footprintInWater(x: number, y: number, kind: MapPlaceKind): boolean {
  if (isWaterAt(x, y)) return true;
  const f = MAP_FOOTPRINT[kind];
  const cw = MAP_W / WATER_GRID_W, ch = MAP_H / WATER_GRID_H;
  const i0 = Math.floor((x - f.halfW) / cw), i1 = Math.floor((x + f.halfW) / cw);
  const j0 = Math.floor((y - f.up) / ch), j1 = Math.floor((y + f.down) / ch);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (cellBlocked(i, j)) return true;
  return false;
}

/** Minimum centre-to-centre distance (map px) between map entities. */
export const MAP_SPACING = {
  castleCastle: 290,
  castleOther: 240,
  otherOther: 150,
};

export function minSpacing(a: MapPlaceKind, b: MapPlaceKind): number {
  if (a === 'castle' && b === 'castle') return MAP_SPACING.castleCastle;
  if (a === 'castle' || b === 'castle') return MAP_SPACING.castleOther;
  return MAP_SPACING.otherOther;
}

/** Distance kept from the map edge so sprites stay fully on the map. */
export const MAP_EDGE_MARGIN: Record<MapPlaceKind, number> = { castle: 120, other: 70 };
