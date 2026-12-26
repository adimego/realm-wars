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

// ---------- Decorative streams, spring ponds and Frostmarch tarns (v2 continuous world map) ----------
/** Centre-lines of the decorative streams painted on the v2 world map (exported from the map generator). */
export const STREAM_PATHS: readonly (readonly (readonly [number, number])[])[] = [
  [[1560, 2620], [1487, 2592], [1404, 2559], [1335, 2536], [1265, 2522], [1179, 2524], [1096, 2558], [1034, 2596], [970, 2637], [906, 2673], [820, 2700], [734, 2692], [648, 2663], [582, 2636], [515, 2613], [444, 2600], [368, 2604], [279, 2621], [186, 2645], [96, 2672], [16, 2697], [-60, 2720]],
  [[1700, 3120], [1618, 3156], [1550, 3187], [1474, 3218], [1397, 3244], [1323, 3258], [1234, 3252], [1167, 3229], [1101, 3199], [1035, 3169], [968, 3147], [877, 3142], [788, 3171], [721, 3205], [653, 3242], [582, 3275], [506, 3297], [422, 3301], [324, 3293], [254, 3283], [184, 3270], [84, 3250], [0, 3232], [-60, 3220]],
  [[1500, 2360], [1433, 2327], [1358, 2289], [1275, 2248], [1197, 2209], [1129, 2176], [1062, 2145], [997, 2115], [925, 2076], [867, 2034], [815, 1977], [770, 1915], [735, 1854], [720, 1806]],
  [[1500, 420], [1445, 489], [1398, 547], [1350, 611], [1309, 677], [1280, 760], [1293, 839], [1335, 920], [1372, 980], [1411, 1061], [1418, 1139], [1390, 1216], [1342, 1292], [1290, 1367], [1248, 1442], [1222, 1519], [1205, 1602], [1193, 1682], [1183, 1762], [1180, 1784]],
  [[620, 300], [570, 370], [526, 428], [482, 492], [445, 558], [420, 640], [443, 718], [485, 779], [531, 838], [573, 914], [544, 995], [461, 1038], [387, 1064], [303, 1090], [215, 1112], [129, 1133], [51, 1152], [-40, 1174], [-60, 1180]],
  [[5600, 380], [5644, 438], [5694, 499], [5746, 569], [5794, 642], [5829, 715], [5839, 804], [5817, 872], [5781, 941], [5742, 1009], [5710, 1076], [5700, 1160], [5738, 1236], [5789, 1289], [5848, 1340], [5906, 1391], [5956, 1444], [5997, 1519], [6018, 1607], [6030, 1695], [6035, 1773], [6040, 1828]],
  [[6500, 520], [6562, 582], [6615, 633], [6670, 690], [6719, 748], [6760, 820], [6749, 908], [6711, 980], [6681, 1048], [6700, 1120], [6764, 1154], [6862, 1184], [6937, 1201], [7016, 1216], [7092, 1230], [7161, 1241], [7242, 1256], [7260, 1260]],
  [[5560, 2360], [5631, 2383], [5706, 2409], [5790, 2436], [5879, 2461], [5966, 2476], [6046, 2479], [6123, 2464], [6201, 2438], [6278, 2407], [6355, 2380], [6431, 2362], [6504, 2362], [6577, 2381], [6649, 2412], [6720, 2449], [6789, 2484], [6856, 2510], [6945, 2523], [7038, 2514], [7128, 2495], [7205, 2474], [7260, 2460]],
  [[5700, 3120], [5771, 3100], [5846, 3077], [5930, 3054], [6019, 3033], [6106, 3021], [6185, 3022], [6259, 3040], [6331, 3068], [6403, 3101], [6479, 3132], [6561, 3154], [6652, 3160], [6724, 3156], [6803, 3147], [6885, 3134], [6969, 3119], [7049, 3103], [7124, 3087], [7216, 3068], [7260, 3060]],
  [[6420, 4280], [6342, 4306], [6254, 4335], [6181, 4356], [6108, 4373], [6019, 4380], [5934, 4365], [5849, 4338], [5764, 4311], [5681, 4299], [5600, 4312], [5523, 4344], [5446, 4384], [5365, 4421], [5276, 4444], [5197, 4453], [5110, 4457], [5023, 4459], [4944, 4459], [4863, 4460], [4849, 4460]],
  [[6700, 4760], [6750, 4819], [6809, 4885], [6851, 4942], [6892, 5021], [6899, 5102], [6882, 5175], [6853, 5253], [6820, 5329], [6788, 5396], [6760, 5460]],
  [[1560, 4280], [1483, 4316], [1419, 4347], [1348, 4378], [1274, 4404], [1203, 4418], [1112, 4412], [1042, 4389], [970, 4359], [898, 4329], [828, 4307], [738, 4302], [653, 4331], [592, 4365], [530, 4402], [468, 4435], [380, 4460], [305, 4460], [222, 4448], [136, 4430], [56, 4410], [-11, 4392], [-60, 4380]],
  [[900, 4900], [836, 4952], [762, 5011], [708, 5061], [654, 5128], [639, 5211], [665, 5288], [704, 5363], [742, 5427], [760, 5460]],
  [[3000, 4400], [2968, 4475], [2930, 4560], [2904, 4630], [2885, 4698], [2882, 4779], [2912, 4850], [2960, 4919], [3008, 4988], [3038, 5061], [3035, 5144], [3016, 5216], [2990, 5290], [2962, 5359], [2930, 5434], [2920, 5460]],
  [[4300, 4380], [4337, 4455], [4369, 4518], [4401, 4586], [4426, 4656], [4440, 4740], [4419, 4812], [4374, 4881], [4324, 4949], [4287, 5021], [4282, 5103], [4296, 5176], [4321, 5254], [4349, 5330], [4376, 5396], [4400, 5460]],
  [[3120, 1320], [3156, 1246], [3199, 1162], [3229, 1093], [3251, 1024], [3259, 940], [3234, 860], [3191, 780], [3148, 700], [3122, 620], [3127, 539], [3157, 457], [3196, 376], [3229, 296], [3240, 221], [3230, 144], [3208, 68], [3182, 0], [3160, -60]],
  [[4080, 1300], [4048, 1227], [4011, 1144], [3985, 1075], [3966, 1005], [3962, 919], [3987, 835], [4018, 771], [4051, 707], [4088, 622], [4100, 539], [4085, 456], [4055, 372], [4023, 292], [4002, 218], [4004, 130], [4024, 48], [4048, -22], [4060, -60]],
];
/** Spring ponds at the head of each stream: [x, y]. */
export const STREAM_SPRINGS: readonly (readonly [number, number])[] = [[1560, 2620], [1700, 3120], [1500, 2360], [1500, 420], [620, 300], [5600, 380], [6500, 520], [5560, 2360], [5700, 3120], [6420, 4280], [6700, 4760], [1560, 4280], [900, 4900], [3000, 4400], [4300, 4380], [3120, 1320], [4080, 1300]];
/** Frostmarch tarns: [cx, cy, rx, ry] of the painted water. */
export const TARNS: readonly (readonly [number, number, number, number])[] = [[1875, 430, 80, 50], [1556, 727, 70, 44], [949, 875, 73, 45]];
/** Half-width of a stream plus its sandy bank (streams widen from 16 to 38 px downstream). */
const STREAM_CLEAR = 40;

// Stream water is rasterised once onto a coarse grid (cell STREAM_CELL) so footprint checks stay cheap.
const STREAM_CELL = 8;
const STREAM_GW = Math.ceil(MAP_W / STREAM_CELL), STREAM_GH = Math.ceil(MAP_H / STREAM_CELL);
let streamGrid: Uint8Array | null = null;

function buildStreamGrid(): Uint8Array {
  const g = new Uint8Array(STREAM_GW * STREAM_GH);
  const mark = (x: number, y: number, r: number) => {
    const x0 = Math.max(0, Math.floor((x - r) / STREAM_CELL)), x1 = Math.min(STREAM_GW - 1, Math.floor((x + r) / STREAM_CELL));
    const y0 = Math.max(0, Math.floor((y - r) / STREAM_CELL)), y1 = Math.min(STREAM_GH - 1, Math.floor((y + r) / STREAM_CELL));
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
      const cx = gx * STREAM_CELL + STREAM_CELL / 2, cy = gy * STREAM_CELL + STREAM_CELL / 2;
      if (Math.hypot(cx - x, cy - y) <= r + STREAM_CELL * 0.71) g[gy * STREAM_GW + gx] = 1;
    }
  };
  for (const path of STREAM_PATHS) {
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1], [bx, by] = path[i];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (STREAM_CELL / 2)));
      for (let j = 0; j <= n; j++) mark(ax + (bx - ax) * j / n, ay + (by - ay) * j / n, STREAM_CLEAR);
    }
  }
  for (const [sx, sy] of STREAM_SPRINGS) mark(sx, sy, 50);
  for (const [cx, cy, rx, ry] of TARNS) {
    for (let gy = Math.max(0, Math.floor((cy - ry - 20) / STREAM_CELL)); gy <= Math.min(STREAM_GH - 1, Math.floor((cy + ry + 20) / STREAM_CELL)); gy++)
      for (let gx = Math.max(0, Math.floor((cx - rx - 20) / STREAM_CELL)); gx <= Math.min(STREAM_GW - 1, Math.floor((cx + rx + 20) / STREAM_CELL)); gx++) {
        const x = gx * STREAM_CELL + STREAM_CELL / 2, y = gy * STREAM_CELL + STREAM_CELL / 2;
        if (((x - cx) / (rx + 14)) ** 2 + ((y - cy) / (ry + 14)) ** 2 <= 1.15) g[gy * STREAM_GW + gx] = 1;
      }
  }
  return g;
}

function streamCell(x: number, y: number): boolean {
  if (!streamGrid) streamGrid = buildStreamGrid();
  const gx = Math.floor(x / STREAM_CELL), gy = Math.floor(y / STREAM_CELL);
  if (gx < 0 || gy < 0 || gx >= STREAM_GW || gy >= STREAM_GH) return false;
  return streamGrid[gy * STREAM_GW + gx] === 1;
}

/** True if (x, y) lies in a decorative stream, spring pond or tarn (expanded by extra map px). */
export function inStreamWater(x: number, y: number, extra = 0): boolean {
  if (extra <= 0) return streamCell(x, y);
  if (streamCell(x, y)) return true;
  for (let a = 0; a < 8; a++) {
    const t = (a / 8) * Math.PI * 2;
    if (streamCell(x + Math.cos(t) * extra, y + Math.sin(t) * extra)) return true;
  }
  return false;
}

function footprintHitsStream(x: number, y: number, f: { halfW: number; up: number; down: number }): boolean {
  for (let yy = y - f.up; yy <= y + f.down + 0.1; yy += 12) {
    for (let xx = x - f.halfW; xx <= x + f.halfW + 0.1; xx += 12) if (streamCell(xx, yy)) return true;
  }
  for (const yy of [y - f.up, y + f.down]) for (let xx = x - f.halfW; xx <= x + f.halfW + 0.1; xx += 12) if (streamCell(xx, yy)) return true;
  return false;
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
/** Centre of the Grand Palace plaza in The Promised Land. */
export const GRAND_PALACE_CENTER = { x: 3600, y: 2700 };
/**
 * Clear radius (map px) around the Grand Palace centre reserved for the giant plaza (outer radius 270)
 * and the monumental palace footprint (terraced base ~334 px sideways, front stairs ~285 px below centre).
 */
export const GRAND_PALACE_CLEAR_RADIUS = 345;

/** True if an entity of `kind` placed at (x, y) would overlap the Grand Palace plaza or the palace footprint. */
export function footprintHitsPalace(x: number, y: number, kind: MapPlaceKind): boolean {
  const f = MAP_FOOTPRINT[kind];
  const g = MAP_GROUND_FOOTPRINT[kind];
  const pad = Math.max(f.halfW, g.halfW, g.down, Math.round(f.up * 0.45));
  const dx = x - GRAND_PALACE_CENTER.x, dy = y - GRAND_PALACE_CENTER.y;
  return dx * dx + dy * dy < (GRAND_PALACE_CLEAR_RADIUS + pad) * (GRAND_PALACE_CLEAR_RADIUS + pad);
}

export function footprintOnBlocked(x: number, y: number, kind: MapPlaceKind): boolean {
  if (footprintHitsPalace(x, y, kind)) return true;
  if (inBarrierCorridor(x, y)) return true;
  if (inStreamWater(x, y) || footprintHitsStream(x, y, MAP_FOOTPRINT[kind]) || footprintHitsStream(x, y, MAP_GROUND_FOOTPRINT[kind])) return true;
  return footprintHitsBarrier(x, y, MAP_FOOTPRINT[kind]) || footprintHitsBarrier(x, y, MAP_GROUND_FOOTPRINT[kind]);
}

/** True if the sprite drawn at (x, y) would overlap a river barrier. */
export function footprintInWater(x: number, y: number, kind: MapPlaceKind): boolean {
  if (isWaterAt(x, y) || inStreamWater(x, y)) return true;
  if (footprintHitsStream(x, y, MAP_FOOTPRINT[kind]) || footprintHitsStream(x, y, MAP_GROUND_FOOTPRINT[kind])) return true;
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
