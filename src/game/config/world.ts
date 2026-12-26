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

/** Terrain flags stored per 20x20 map-px cell. */
export const TERRAIN_WATER = 1;
export const TERRAIN_ROCK = 2;
export const TERRAIN_TREE = 4;

/*
 * Natural landscape obstacles, derived offline from public/assets/map/ground.webp.
 * Rocks: grey / desaturated stone pixels (S < 105, not river water), opened/closed and
 * kept only as connected clusters of >= 60 image px, so big boulders and medium rock
 * clusters are caught while tiny pebbles and flowers are not.
 * Trees: dark evergreen foliage seeds (V < 70) grown into darker or textured green
 * canopy, covering pine silhouettes, leafy groves and the shaded forest floor.
 * Both are padded by ~18 map px, then rasterised onto the same 120x90 grid as the river.
 */
const ROCK_BITS_B64 =
  'AP/5/4AAAAAOAAAAAAAAAP/9/8AAAAAeAAAAAAAAAAD8P/gAAAAeAAAAAAAAAAD/n/8AAAAeAAAAAAAAAAD/5//AAAAAAAAAAAAAAAAH/f/8AHAAAAAAAAA/eAAD/4/+APgAAAAAAA5//AAA/8P+APgAAAAAAB7//gAAB8H/YfgAAAAAAB///gAAA/H/8/AAAAAAAAH//gAAAfD/+8AAAAAAAAf//gAAAP8/+8AAAAAAAAf//gAAAH+f//AAAAAAAAf/OAAAAD+P//gAAAAAAAf/AAAAAA+9//gAAAAAAAAAAAAAAAA/D/8AAAAAAAAAAAAAAAA/w//8AAAAAAAAAAAAAAAf4f/+AAAAAAAAAAAAAAAP+P//gAAAAAAAAAAAAAAB/j//wAAAAAAAOAAAAAAAfx//wAAAAAAAfAAAAAAAP4f/wAAAAAAA/AAAAAAAH4f/4AAAAAAA+AAAAAAAD8H//AAAAAAA4AAAAAAAD+Af/AAAAAAAwAAAAAAAB+AP/AAAAAAADgAAAAAAA/AH//gAAAAAPwAAAAAAAf4B//gAAAAAPwAAAAAAAP+A//AAAAAAf4AAAAAAAH/AP/8AAAAA/8AAAAAAAA/wD/8AAAAA//AAAAAAAAf4B/8AAAAP//gAAAAAAAP4A/8AAAA///gAAAAAAAH4A/+8AAA///gAAAAAAAD8AP/8AAB/48AAAAAAAAA/AH/+AAP/AAAAAAAAAAA/wD//AHf/AAAAAAAAAAAf6D///n//AAAAAAAAAAAH/j//////AAAAAAAAAAAH/gH/////AAAAAAAAAAAAfwB/////AAAAAAAAAAAAPwA/////AAAAAAAAAAAADw+AP///AAAAAAAAAAAAAA+eg///AAAAAAAAAAAAAA+f4D//AAAAAAAAAAAAAAEf5+3/AAAAAAAAAAAAAAAP/+H/AAAAAAAAAAAAAAAB3/D/AAAAAAAAAAAAAAAAH/AHAAAAAAAAAAAAAAAAH/MHAAAAAAAAAAAAAAAAD/fgAAAAAAAAAAAAAAAAAAfwAAAAAAAAAAAAAAAAAAfwAAAAAeAAAAAAAAAAAAHwAAAAA+AAAAAAAAAAAAAAAAAAA/8AAAAAAAAAAAAAAAAAA/+AAAAAAAAAAAAAAAAAAd+AADgAAAAAAAAAAAAAAB+AAfwAAAAAAAAAAAAAAA8AA/wAAAAHgAAAAAAAA4AAA/wAAAAP8AAAAAAAB+AAA/wAAAAP+AAAAAAAB+AAAbwAAAAP+AAAAAAAD/AAADwAAAAP+AAAAAAAD/gAAAAAAAAP+AAAAAAAB/gAAAAAAAAP8AAAAAAAA/gAAAAAAAfHAAAAAAAAA/gAAAAAAB/gAAAAAAAAAAAAADgAAB/gAAAAAAAAAAAAADwAAB/gAAAAAAAHAAcAADwAeA/gAAAAAAAPwA8AADgA/AfAAAAAAAB/wA9wAHwA/AAAAAAAAAD/wAfwAPwA+A8AAAAAAAD/4ADwAPwAMH+AAAAAAAB/4ADwAPwAAP+AAAAAAAAf4AAAAHAAAP+AAAAAAAAAA8AAAAAAAO8AAAAAAAAAB8AAAAYAAfYAAAAAAAAAB8AAAA8AAfAAAAAAAAAAB4AAAA8AAfAAAAAAAAAHgAADgA8AAOHwAAAAAAAPwAADgA8AAAPwAAAAAAA/4AADgAAAOAf4AAAAAAB/8AADgAAAeAf4AHgAAAB/8AAAAAAAeAf4APwAAAB/8AwAAAAAeAf4AP4AAAA/8B4AAAAAfAOAAf8AAAAHAB4AAAAAfAAAA/8AAAAAAB4AAAAAfAAAA/8A';
const TREE_BITS_B64 =
  'H//gAf8H//wAAAAP///A///vAf8H//wfAAAf///g////Af8H//4/AAAf///g////gP4H//4/AAAf///w////gP4P//8eAAAP///4////33x///8AAAAP///8/////5B///8AAAAD///+///3/4B///4AAAAAH//////wP+B////AAAAAH//////4D/A////AAAAAB//////4B/g////AAAAAAP/////8A/n////wAAAAAH/////8A//////4AAAAAA/////4Af/3///4AAAAAAf////4AP/9///wAAAAAAf////wAD/+H//4AAAAAAA///8AAAH/Af+8DAAAAAA///8AAAB/8P++HwAAAAA///8AAAA/+P8/34AAAAA///4AAAAD+B9/38AAAAA/f/gAAAAB/h//z+AAAAAff+AAAAAA/4H/w/AAAHf/f4AAAAAA/4H/+/AAAf/jfgAAAAAAf8H//+AAAf/wOAAAAAAAP8Af/4AAA//wAAAAAAAAD+AD/wAAA//4DwAAAADgD/gA//gAA//4D4AAAAH/D/4A//gAB//474AAAAH/B/+Af/wAB////8AAAAP/D/+AB/8AB////8AAAAH/Pn/gB/+AB////+AAAAH/Pg/4A//AA/////gAAAHwPAf4Af/gA/////4AAABgAAf4Af/+c/////7wDwAAAD/8Ad//8H//////HwAAAH/+AA//9////////wAAAH//gB///////////wAAAH//8B///////////wAAADj//B//////////+AAAAAH//gP//////////wAAAAH7//g//////////4DAAAH4//wf/////////4HgAAHwP//gf////////+HwAAAAAf/+CP////////HwAAAAAH//8D////////DgAAAAAA//+A////////wAAAAAAAH//uD///////4AAAAAAAB///D///////8AAAAAAAAf//wH///v//+AAAAcAAAB//48//4AP//AAAAeAAAAP/+8//4AH//AAAA+AAAAB//+//wAH/+AAAA+AAAAAP////gAf/8AAAAAAAAAH/////ngf/wAAAAAAAAA//////3gf/+AAAAAAAAA///////gf//AAAAAAAAA///////gA//AABwAAAA4///////ng//g4PwAAAB8///////vgB/48P4AAAB////////vgA/88/4AAAD/////////gO/+8/wAAAD/////////8+H+A/4A+AD///////////B8AP4A/wH///////////g4AHgA/4H///////////wAAAAAf4H///////////4AAAAAD4P///////////4AAAAAD5v///////////4AAAAAAD////////////gAAAAAAD///////////+AAAAAAOD///////////+AAAAAAPD//////f////+AAABwA/gf//////////+AAAb4A/gf//////////+AAA/4A/H///////////+AAB/4AYP///////////8AAB/4AAP/f/////////+AAA/wAAP/B////////8/AAAAAAAH8A///////8A/AAAA+AAfYA////////A+AAAB+AAfAB////////AQAAAB+AAfAx////////wAAAAA+AAAB5////////4AAAAAAAAAD/////////8AAAAAAAAAH/////////+AAAAAAAAAf//////////AAAAAAAHAf//////////AAAAAAAPgf8////////+AAAAAAAfgAA////////8AAAAAAAfgAAf7//';

function decodeBits(b64: string): Uint8Array {
  const bin = atob(b64);
  const cells = new Uint8Array(WATER_GRID_W * WATER_GRID_H);
  for (let i = 0; i < cells.length; i++) cells[i] = (bin.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
  return cells;
}

let rockCells: Uint8Array | null = null;
let treeCells: Uint8Array | null = null;
function rockGrid(): Uint8Array {
  if (!rockCells) rockCells = decodeBits(ROCK_BITS_B64);
  return rockCells;
}
function treeGrid(): Uint8Array {
  if (!treeCells) treeCells = decodeBits(TREE_BITS_B64);
  return treeCells;
}

function cellFlags(cx: number, cy: number): number {
  if (cx < 0 || cy < 0 || cx >= WATER_GRID_W || cy >= WATER_GRID_H) return 0;
  const i = cy * WATER_GRID_W + cx;
  return (waterGrid()[i] ? TERRAIN_WATER : 0) | (rockGrid()[i] ? TERRAIN_ROCK : 0) | (treeGrid()[i] ? TERRAIN_TREE : 0);
}

/** Bitflags (TERRAIN_WATER | TERRAIN_ROCK | TERRAIN_TREE) of the terrain cell under map point (x, y). */
export function terrainAt(x: number, y: number): number {
  const cw = MAP_W / WATER_GRID_W, ch = MAP_H / WATER_GRID_H;
  return cellFlags(Math.floor(x / cw), Math.floor(y / ch));
}

/** True if map point (x, y) is on the river, a boulder/rock cluster, or a tree/forest. */
export function isBlockedAt(x: number, y: number): boolean {
  return terrainAt(x, y) !== 0;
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

/**
 * Ground footprint: the part of the sprite that actually sits on the terrain
 * (base plus the lower body that would cover a boulder or tree trunk).
 * Smaller than the full sprite box, which reaches far upward for tall castles.
 */
export const MAP_GROUND_FOOTPRINT: Record<MapPlaceKind, { halfW: number; up: number; down: number }> = {
  castle: { halfW: 100, up: 72, down: 56 },
  other: { halfW: 58, up: 40, down: 30 },
};

function rectHits(x: number, y: number, f: { halfW: number; up: number; down: number }, mask: number): boolean {
  const cw = MAP_W / WATER_GRID_W, ch = MAP_H / WATER_GRID_H;
  const i0 = Math.floor((x - f.halfW) / cw), i1 = Math.floor((x + f.halfW) / cw);
  const j0 = Math.floor((y - f.up) / ch), j1 = Math.floor((y + f.down) / ch);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (cellFlags(i, j) & mask) return true;
  return false;
}

/**
 * True if the entity placed at (x, y) overlaps blocked terrain.
 * The river uses the full rendered sprite box (tall sprites must not cover the water).
 * Rocks and trees use the ground footprint, so a farm or castle cannot sit on a boulder
 * or tree even when its anchor point is on grass beside it.
 */
export function footprintOnBlocked(x: number, y: number, kind: MapPlaceKind): boolean {
  if (footprintInWater(x, y, kind)) return true;
  const rockTree = TERRAIN_ROCK | TERRAIN_TREE;
  if (terrainAt(x, y) & rockTree) return true;
  return rectHits(x, y, MAP_GROUND_FOOTPRINT[kind], rockTree);
}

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

// ---------- Kingdom zones (outer Frontier Rim -> Heartland -> inner Royal Core) ----------
export type ZoneId = 1 | 2 | 3;
export const ZONE_NAMES: Record<ZoneId, string> = { 1: 'Frontier Rim', 2: 'Heartland', 3: 'Royal Core' };
/** Elliptical distance from the map centre, normalised so the edge midpoints are 1. */
export function zoneDistance(x: number, y: number): number {
  return Math.hypot((x - MAP_W / 2) / (MAP_W / 2), (y - MAP_H / 2) / (MAP_H / 2));
}
/** Royal Core: inside this elliptical distance. */
export const ZONE_CORE_EDGE = 0.34;
/** Heartland: between ZONE_CORE_EDGE and this distance; beyond it is the Frontier Rim. */
export const ZONE_HEARTLAND_EDGE = 0.66;
export function zoneAt(x: number, y: number): ZoneId {
  const d = zoneDistance(x, y);
  return d < ZONE_CORE_EDGE ? 3 : d < ZONE_HEARTLAND_EDGE ? 2 : 1;
}
/** Resource node tiers that appear in each zone. */
export const ZONE_NODE_TIERS: Record<ZoneId, [number, number]> = { 1: [1, 2], 2: [2, 4], 3: [4, 5] };
/** Regular monster levels that live in each zone. */
export const ZONE_MONSTER_LEVELS: Record<ZoneId, [number, number]> = { 1: [1, 3], 2: [3, 7], 3: [6, 15] };

export function zoneNodeTierRange(z: ZoneId): [number, number] { return ZONE_NODE_TIERS[z]; }

/** Zones where a monster of this level (apex bosses included) belongs. */
export function zonesForMonsterLevel(level: number, boss = false): ZoneId[] {
  if (boss) return level <= 5 ? [2] : [3];
  const out: ZoneId[] = [];
  for (const z of [1, 2, 3] as ZoneId[]) {
    const [lo, hi] = ZONE_MONSTER_LEVELS[z];
    if (level >= lo && level <= hi) out.push(z);
  }
  return out.length ? out : [level < 3 ? 1 : 3];
}
