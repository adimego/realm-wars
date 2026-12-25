import type { Res } from '../sim/types';

export type HeroId = 'warrior' | 'ranger' | 'wizard' | 'paladin';
export type GearSlot = 'weapon' | 'armor' | 'boots';

export interface HeroDef {
  id: HeroId;
  name: string;
  title: string;
  art: string;
  role: string;
  medalsToUnlock: number;
  /** Named Apex Boss whose defeat unlocks this hero. */
  unlockBossName?: string;
  unlockBossKind?: string;
  unlockBossLevel?: number;
  active: { name: string; desc: string };
  passive: { name: string; desc: string };
  /** Bonuses at hero level 1, scaled by level. */
  attackBonus: number;
  defenseBonus: number;
  marchBonus: number;
  gatherBonus: number;
  huntBonus: number;
  siegeWeight: number;
}

export const HEROES: Record<HeroId, HeroDef> = {
  warrior: { id: 'warrior', name: 'Sir Bram', title: 'Knight of the Realm', art: 'heroes/warrior.webp', role: 'Infantry', medalsToUnlock: 0,
    active: { name: 'Shield Bash', desc: 'Opens battle with a crushing blow: +15% army attack.' },
    passive: { name: 'Hold the Line', desc: '+1% army defense per hero level.' },
    attackBonus: 0.06, defenseBonus: 0.05, marchBonus: 0, gatherBonus: 0, huntBonus: 0.05, siegeWeight: 4 },
  ranger: { id: 'ranger', name: 'Wren', title: 'Forest Ranger', art: 'heroes/ranger.webp', role: 'Archer', medalsToUnlock: 3, unlockBossName: 'Skarr the Skyfang', unlockBossKind: 'apex_skyfang', unlockBossLevel: 5,
    active: { name: 'Volley', desc: 'Rains arrows on monsters: +20% damage while hunting.' },
    passive: { name: 'Trailblazer', desc: '+1.5% march speed per hero level.' },
    attackBonus: 0.05, defenseBonus: 0.02, marchBonus: 0.08, gatherBonus: 0, huntBonus: 0.15, siegeWeight: 0 },
  wizard: { id: 'wizard', name: 'Merlin the Younger', title: 'Court Wizard', art: 'heroes/wizard.webp', role: 'Gatherer support', medalsToUnlock: 8, unlockBossName: 'Kragor the Ironback', unlockBossKind: 'apex_ironback', unlockBossLevel: 10,
    active: { name: 'Arcane Surge', desc: 'Blasts foes: +12% army attack.' },
    passive: { name: 'Bountiful Harvest', desc: '+2% gather speed per hero level.' },
    attackBonus: 0.04, defenseBonus: 0.03, marchBonus: 0, gatherBonus: 0.15, huntBonus: 0.05, siegeWeight: 0 },
  paladin: { id: 'paladin', name: 'Lady Aurelia', title: 'Paladin', art: 'heroes/paladin.webp', role: 'Cavalry', medalsToUnlock: 15, unlockBossName: 'Ignis the Cinderlord', unlockBossKind: 'apex_cinderlord', unlockBossLevel: 15,
    active: { name: 'Radiant Charge', desc: 'Charges the enemy: +18% army attack.' },
    passive: { name: 'Guardian Light', desc: 'Fewer troops are wounded: -1% wounded share per hero level.' },
    attackBonus: 0.07, defenseBonus: 0.07, marchBonus: 0.03, gatherBonus: 0, huntBonus: 0.05, siegeWeight: 4 },
};
export const HERO_IDS = Object.keys(HEROES) as HeroId[];

export const GEAR_SLOTS: GearSlot[] = ['weapon', 'armor', 'boots'];
export const GEAR_NAMES: Record<GearSlot, string> = { weapon: 'Weapon', armor: 'Armor', boots: 'Boots' };
export const GEAR_ART: Record<GearSlot, string> = { weapon: 'icons/weapon.png', armor: 'icons/armor.png', boots: 'icons/boots.png' };
export const GEAR_MAX_TIER = 5;
/** Materials needed to craft/upgrade to tier t (index t). */
export const GEAR_MATERIAL_COST = [0, 4, 10, 20, 36, 60];
export const GEAR_GOLD_COST = [0, 50, 150, 350, 700, 1200];
/** Bonus per gear tier. */
export const GEAR_BONUS: Record<GearSlot, number> = { weapon: 0.04, armor: 0.04, boots: 0.05 };

export function heroXpForLevel(level: number): number {
  return Math.round(60 * Math.pow(level, 1.45));
}

export type ResearchId = 'farming' | 'masonry' | 'drills' | 'armor' | 'marching' | 'logistics' | 'tracking' | 'medicine';
export interface ResearchDef {
  id: ResearchId;
  name: string;
  desc: string;
  maxLevel: number;
  academyLevel: number;
  baseCost: Res;
  baseMinutes: number;
}
export const RESEARCH: Record<ResearchId, ResearchDef> = {
  farming:   { id: 'farming', name: 'Crop Rotation', desc: '+6% food and wood production per level.', maxLevel: 10, academyLevel: 1, baseCost: { food: 150, wood: 150, stone: 80, gold: 20 }, baseMinutes: 15 },
  masonry:   { id: 'masonry', name: 'Masonry', desc: '+6% stone and gold production per level.', maxLevel: 10, academyLevel: 1, baseCost: { food: 150, wood: 120, stone: 150, gold: 30 }, baseMinutes: 15 },
  drills:    { id: 'drills', name: 'Combat Drills', desc: '+4% troop attack per level.', maxLevel: 10, academyLevel: 2, baseCost: { food: 200, wood: 150, stone: 100, gold: 60 }, baseMinutes: 25 },
  armor:     { id: 'armor', name: 'Forged Armor', desc: '+4% troop defense per level.', maxLevel: 10, academyLevel: 2, baseCost: { food: 180, wood: 120, stone: 180, gold: 60 }, baseMinutes: 25 },
  marching:  { id: 'marching', name: 'Forced March', desc: '+5% march speed per level.', maxLevel: 10, academyLevel: 2, baseCost: { food: 160, wood: 160, stone: 60, gold: 40 }, baseMinutes: 20 },
  logistics: { id: 'logistics', name: 'Logistics', desc: '+10% troop carry capacity per level. Level 3 grants +1 march slot.', maxLevel: 10, academyLevel: 3, baseCost: { food: 220, wood: 220, stone: 120, gold: 80 }, baseMinutes: 30 },
  tracking:  { id: 'tracking', name: 'Monster Tracking', desc: '+6% hunt rewards per level.', maxLevel: 10, academyLevel: 3, baseCost: { food: 200, wood: 200, stone: 100, gold: 100 }, baseMinutes: 30 },
  medicine:  { id: 'medicine', name: 'Herbal Medicine', desc: 'Healing 8% faster per level.', maxLevel: 10, academyLevel: 2, baseCost: { food: 240, wood: 120, stone: 80, gold: 60 }, baseMinutes: 25 },
};
export const RESEARCH_IDS = Object.keys(RESEARCH) as ResearchId[];
