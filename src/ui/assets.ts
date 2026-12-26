export const asset = (p: string) => import.meta.env.BASE_URL + 'assets/' + p;

export const RES_ICON: Record<'food' | 'wood' | 'stone' | 'gold', string> = {
  food: 'icons/food.png', wood: 'icons/wood.png', stone: 'icons/stone.png', gold: 'icons/gold.png',
};

export const NODE_ART: Record<'food' | 'wood' | 'stone' | 'gold', string> = {
  food: 'nodes/food.webp', wood: 'nodes/wood.webp', stone: 'nodes/stone.webp', gold: 'nodes/gold.webp',
};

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
  march: 'map/landmarks/sanctum_iron.webp',
  plenty: 'map/landmarks/shrine_harvest.webp',
};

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
