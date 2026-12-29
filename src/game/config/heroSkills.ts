import type { HeroId, GearSlot } from './heroes';
import type { UnitClass } from './units';

// ======================= Hero skills =======================
/** Every kind of live bonus a hero skill can grant. */
export type SkillEffect =
  | 'armyAttack' | 'armyDefense' | 'hunt'
  | 'infantryAttack' | 'archerAttack' | 'cavalryAttack'
  | 'infantryDefense' | 'archerDefense' | 'cavalryDefense'
  | 'march' | 'gather' | 'production' | 'research' | 'build' | 'siege' | 'woundReduce';

export interface HeroSkillDef {
  id: string;
  hero: HeroId;
  name: string;
  desc: string;
  kind: 'combat' | 'economy';
  effects: { effect: SkillEffect; perLevel: number }[];
}

export const SKILL_MAX_LEVEL = 5;
/** Hero medals to raise a skill TO level n (index n). */
export const SKILL_MEDAL_COST = [0, 0, 1, 2, 3, 5];
/** Hero level required to raise a skill TO level n (index n). */
export const SKILL_HERO_LEVEL_REQ = [0, 1, 2, 4, 7, 10];

export const HERO_SKILLS: Record<HeroId, HeroSkillDef[]> = {
  warrior: [
    { id: 'vanguard', hero: 'warrior', name: 'Vanguard', desc: 'Leads the shield wall: infantry attack.', kind: 'combat',
      effects: [{ effect: 'infantryAttack', perLevel: 0.03 }] },
    { id: 'monsterSlayer', hero: 'warrior', name: 'Monster Slayer', desc: 'Honed against beasts: hunt power.', kind: 'combat',
      effects: [{ effect: 'hunt', perLevel: 0.04 }] },
    { id: 'holdTheLine', hero: 'warrior', name: 'Hold the Line', desc: 'Steadies the ranks: army defense.', kind: 'combat',
      effects: [{ effect: 'armyDefense', perLevel: 0.02 }] },
  ],
  ranger: [
    { id: 'swiftMarch', hero: 'ranger', name: 'Swift March', desc: 'Knows every forest path: march speed.', kind: 'economy',
      effects: [{ effect: 'march', perLevel: 0.03 }] },
    { id: 'harvestBounty', hero: 'ranger', name: 'Harvest Bounty', desc: 'Forages as the column marches: gather speed.', kind: 'economy',
      effects: [{ effect: 'gather', perLevel: 0.04 }] },
    { id: 'archerMastery', hero: 'ranger', name: 'Archer Mastery', desc: 'Drills the bowmen: archer attack.', kind: 'combat',
      effects: [{ effect: 'archerAttack', perLevel: 0.03 }] },
  ],
  wizard: [
    { id: 'arcaneVolley', hero: 'wizard', name: 'Arcane Volley', desc: 'Arcane bolts strike with the army: army attack and hunt power.', kind: 'combat',
      effects: [{ effect: 'armyAttack', perLevel: 0.025 }, { effect: 'hunt', perLevel: 0.02 }] },
    { id: 'academyScholar', hero: 'wizard', name: 'Academy Scholar', desc: 'Advises the Academy while at home: research speed.', kind: 'economy',
      effects: [{ effect: 'research', perLevel: 0.03 }] },
    { id: 'royalGranary', hero: 'wizard', name: 'Royal Granary', desc: 'Charms the fields while at home: resource production.', kind: 'economy',
      effects: [{ effect: 'production', perLevel: 0.02 }] },
  ],
  paladin: [
    { id: 'royalCharge', hero: 'paladin', name: 'Royal Cavalry Charge', desc: 'Leads the charge: cavalry attack.', kind: 'combat',
      effects: [{ effect: 'cavalryAttack', perLevel: 0.03 }] },
    { id: 'siegeBreaker', hero: 'paladin', name: 'Siege Breaker', desc: 'Breaks gates and walls: siege engine attack.', kind: 'combat',
      effects: [{ effect: 'siege', perLevel: 0.04 }] },
    { id: 'masterBuilder', hero: 'paladin', name: 'Master Builder', desc: 'Oversees the masons while at home: construction speed.', kind: 'economy',
      effects: [{ effect: 'build', perLevel: 0.03 }] },
  ],
};

export const SKILL_EFFECT_LABEL: Record<SkillEffect, string> = {
  armyAttack: 'Army attack', armyDefense: 'Army defense', hunt: 'Hunt power',
  infantryAttack: 'Infantry attack', archerAttack: 'Archer attack', cavalryAttack: 'Cavalry attack',
  infantryDefense: 'Infantry defense', archerDefense: 'Archer defense', cavalryDefense: 'Cavalry defense',
  march: 'March speed', gather: 'Gather speed', production: 'Resource production', research: 'Research speed',
  build: 'Construction speed', siege: 'Siege attack', woundReduce: 'Saves troops from dying (hunts and neutral captures)',
};

// ======================= Gear: 6 slots, 5 rarities =======================
export type GearRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export const GEAR_RARITIES: GearRarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
export const RARITY_NAMES: Record<GearRarity, string> = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', epic: 'Epic', legendary: 'Legendary' };
/** Rarity for an equipped tier 1-5 (0 = empty). */
export function rarityOfTier(tier: number): GearRarity | null {
  return tier >= 1 && tier <= 5 ? GEAR_RARITIES[tier - 1] : null;
}

export const ALL_GEAR_SLOTS: GearSlot[] = ['weapon', 'helm', 'armor', 'boots', 'shield', 'accessory'];
export const SLOT_NAMES: Record<GearSlot, string> = { weapon: 'Weapon', helm: 'Helm', armor: 'Armor', boots: 'Boots', shield: 'Shield', accessory: 'Accessory' };
export const SLOT_ICONS: Record<GearSlot, string> = { weapon: '⚔️', helm: '🪖', armor: '🛡️', boots: '🥾', shield: '🔰', accessory: '💍' };

/** Stat bonuses granted per rarity tier of each slot (tier 1 = Common ... tier 5 = Legendary). */
export const SLOT_STATS: Record<GearSlot, { effect: SkillEffect | 'carry' | 'garrison'; perTier: number }[]> = {
  weapon: [{ effect: 'armyAttack', perTier: 0.04 }, { effect: 'hunt', perTier: 0.02 }],
  helm: [{ effect: 'armyDefense', perTier: 0.03 }],
  armor: [{ effect: 'armyDefense', perTier: 0.04 }, { effect: 'infantryDefense', perTier: 0.02 }],
  boots: [{ effect: 'march', perTier: 0.05 }, { effect: 'gather', perTier: 0.02 }],
  shield: [{ effect: 'garrison', perTier: 0.03 }, { effect: 'siege', perTier: 0.03 }],
  accessory: [{ effect: 'hunt', perTier: 0.03 }, { effect: 'carry', perTier: 0.02 }],
};
export const GEAR_STAT_LABEL: Record<string, string> = { ...SKILL_EFFECT_LABEL, carry: 'Troop carry', garrison: 'Garrison defense' };

export const CLASS_ATTACK_EFFECT: Record<UnitClass, SkillEffect | null> = { infantry: 'infantryAttack', archer: 'archerAttack', cavalry: 'cavalryAttack', siege: null };
export const CLASS_DEFENSE_EFFECT: Record<UnitClass, SkillEffect | null> = { infantry: 'infantryDefense', archer: 'archerDefense', cavalry: 'cavalryDefense', siege: null };
