import { castleVisualTier } from '../game/sim/castleTier';

export const asset = (p: string) => import.meta.env.BASE_URL + 'assets/' + p;

export const RES_ICON: Record<'food' | 'wood' | 'stone' | 'gold', string> = {
  food: 'icons/food.png', wood: 'icons/wood.png', stone: 'icons/stone.png', gold: 'icons/gold.png',
};

export const NODE_ART: Record<'food' | 'wood' | 'stone' | 'gold', string> = {
  food: 'nodes/food.webp', wood: 'nodes/wood.webp', stone: 'nodes/stone.webp', gold: 'nodes/gold.webp',
};

/** Painted isometric world-map march sprites (all drawn facing right; flip horizontally when travelling left). */
export const MARCH_ART = {
  attack: 'map/marches/attack.webp',
  gather: 'map/marches/gather.webp',
  scout: 'map/marches/scout.webp',
  reinforce: 'map/marches/reinforce.webp',
} as const;

/** March sprite for a march: returning columns and reinforcements carry the banner, gatherers the cart, scouts the rider, everything else the warband. */
export function marchArt(m: { kind: string; phase: string }): string {
  if (m.phase === 'returning' || m.kind === 'reinforce') return MARCH_ART.reinforce;
  if (m.kind === 'gather' || m.phase === 'gathering') return MARCH_ART.gather;
  if (m.kind === 'scout') return MARCH_ART.scout;
  return MARCH_ART.attack;
}

export const PLAYER_CASTLE_ART = 'map/castle.webp';
export const RIVAL_CASTLE_ART = 'map/rival.webp';

/** Painted isometric landmark sprites (transparent WebP), keyed by landmark key. */
export const LANDMARK_ART: Record<'harvest' | 'forge' | 'valor' | 'wisdom' | 'iron' | 'fury' | 'citadel' | 'march' | 'plenty', string> = {
  harvest: 'map/landmarks/shrine_harvest.webp',
  forge: 'map/landmarks/shrine_forge.webp',
  valor: 'map/landmarks/shrine_valor.webp',
  wisdom: 'map/landmarks/shrine_wisdom.webp',
  iron: 'map/landmarks/sanctum_iron.webp',
  fury: 'map/landmarks/sanctum_fury.webp',
  citadel: 'map/landmarks/citadel.webp',
  march: 'map/landmarks/shrine_march.webp',
  plenty: 'map/landmarks/shrine_plenty.webp',
};

/** Painted isometric Castle prestige-tier sprites (Outpost Keep, Stone Stronghold, Royal Fortress, Imperial Citadel). */
export const CASTLE_TIER_ART: Record<1 | 2 | 3 | 4, string> = {
  1: 'city/castle_t1.webp',
  2: 'city/castle_t2.webp',
  3: 'city/castle_t3.webp',
  4: 'city/castle_t4.webp',
};

/** Sprite path (relative to assets/) for the Castle tier matching a Castle level: Lv 1–3, 4–6, 7–9, 10+. */
export function castleTierArt(level: number): string {
  return CASTLE_TIER_ART[castleVisualTier(level).tier];
}

/** Painted isometric gate and Palace Watch-Tower sprites, keyed like landmark art. */
export const STRONGHOLD_ART = {
  gate_outer: 'map/landmarks/gate_outer.webp',
  gate_promised: 'map/landmarks/gate_promised.webp',
  gate_mountain: 'map/landmarks/gate_mountain.webp',
  gate_river: 'map/landmarks/gate_river.webp',
  gate_forest: 'map/landmarks/gate_forest.webp',
  watch_tower: 'map/landmarks/watch_tower.webp',
} as const;

/** Painted isometric trade Dock sprites; both piers point to the right before mirroring. */
export const DOCK_ART = {
  front: 'map/landmarks/dock_front.webp',
  back: 'map/landmarks/dock_back.webp',
} as const;

/** Painted gate sprite matching the barrier the gate is built into. */
export function gateArt(g: { kind: string; barrierType?: string; id: string }): string {
  const b = g.barrierType ?? (g.kind === 'promised' ? 'wall' : undefined);
  if (b === 'wall' || g.kind === 'promised') return STRONGHOLD_ART.gate_promised;
  if (b === 'river') return STRONGHOLD_ART.gate_river;
  if (b === 'forest') return STRONGHOLD_ART.gate_forest;
  if (b === 'mountain') return STRONGHOLD_ART.gate_mountain;
  const fallback: Record<string, string> = {
    gate_b2_3: STRONGHOLD_ART.gate_river, gate_b4_5: STRONGHOLD_ART.gate_river, gate_b7_0: STRONGHOLD_ART.gate_river,
    gate_b5_6: STRONGHOLD_ART.gate_forest, gate_b6_7: STRONGHOLD_ART.gate_forest,
  };
  return fallback[g.id] ?? STRONGHOLD_ART.gate_mountain;
}

/** Sprite for a map monster: its saved art if it is on the tiered roster, else mapped from older kinds. */
const MONSTER_SPRITE: Record<string, string> = {
  goblin_chieftain: 'goblin', harpy: 'harpy', gryphon: 'gryphon', apex_skyfang: 'gryphon',
  dire_lion: 'lion', orc_warlord: 'orc', stone_golem: 'golem', apex_ironback: 'golem',
  emerald_wyvern: 'wyvern', crimson_dragon: 'dragon', apex_cinderlord: 'dragon',
  // legacy kinds from older saves
  slime: 'goblin', mushroom: 'goblin', boar: 'goblin', bat: 'goblin', goblin: 'goblin', spider: 'goblin',
  ghost: 'orc', orc: 'orc', ogre: 'orc', necromancer: 'orc',
  treant: 'golem', golem: 'golem',
  dragon: 'dragon',
};
export function monsterArt(m: { kind: string; boss: boolean; art?: string }): string {
  const sprite = MONSTER_SPRITE[m.kind];
  if (sprite) return 'monsters/' + sprite + '.webp';
  if (m.art && m.art.startsWith('monsters/')) return m.art;
  return m.boss ? 'monsters/dragon.webp' : 'monsters/goblin.webp';
}

export const CREDITS: { title: string; author: string; license: string; url?: string; used: string }[] = [
  { title: 'Realm Wars custom art', author: 'Realm Wars project (AI-generated, guided by the approved style samples)', license: 'Original to this project', used: 'City buildings, rival castles, map resource nodes, monsters, hero portraits, city and world-map terrain, gold coin icon' },
  { title: 'Cute Cartoony Resource Icons Demo', author: 'Coffee Beans', license: 'CC-BY 3.0', url: 'https://opengameart.org/content/cute-cartoony-resource-icons-demo', used: 'Food, wood and stone icons (cut from the demo sheet)' },
  { title: 'Pickaxe, shield, chest, hammer, bottle and knife cartoon', author: 'Anderson dos Santos', license: 'CC-BY 4.0', url: 'https://opengameart.org/content/pickaxe-shield-chest-hammer-bottle-and-knife-cartoon', used: 'Gear, chest and material icons' },
];
