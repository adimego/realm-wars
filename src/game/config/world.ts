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
