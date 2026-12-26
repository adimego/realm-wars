
export type HeroId = 'warrior' | 'ranger' | 'wizard' | 'paladin';
export type GearSlot = 'weapon' | 'helm' | 'armor' | 'boots' | 'shield' | 'accessory';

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

export const GEAR_SLOTS: GearSlot[] = ['weapon', 'helm', 'armor', 'boots', 'shield', 'accessory'];
export const GEAR_NAMES: Record<GearSlot, string> = { weapon: 'Weapon', helm: 'Helm', armor: 'Armor', boots: 'Boots', shield: 'Shield', accessory: 'Accessory' };
export const GEAR_ART: Partial<Record<GearSlot, string>> = { weapon: 'icons/weapon.png', armor: 'icons/armor.png', boots: 'icons/boots.png' };
export const GEAR_MAX_TIER = 5;
/** Materials needed to craft/upgrade to tier t (index t). */
export const GEAR_MATERIAL_COST = [0, 4, 10, 20, 36, 60];
export const GEAR_GOLD_COST = [0, 50, 150, 350, 700, 1200];
/** Bonus per gear tier. */
export const GEAR_BONUS: Record<GearSlot, number> = { weapon: 0.04, helm: 0.03, armor: 0.04, boots: 0.05, shield: 0.03, accessory: 0.03 };

export function heroXpForLevel(level: number): number {
  return Math.round(60 * Math.pow(level, 1.45));
}

// Research moved to ./research (4-branch Academy tree); re-exported so existing imports keep working.
export { RESEARCH, RESEARCH_IDS, RESEARCH_BRANCHES, researchInBranch, type ResearchId, type ResearchDef, type ResearchBranch } from './research';
