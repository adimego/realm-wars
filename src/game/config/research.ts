// Academy research tree: 4 branches, prerequisites and per-level bonuses. Pure data + tiny helpers.
import type { Res } from '../sim/types';
import { UNITS, type UnitId } from './units';
import { curveBonus, curveFrac, type CurveId } from './progression';
import { SCOUT_ATTACK_PER_LEVEL, SCOUT_DEFENSE_PER_LEVEL, SCOUT_STEALTH_DEEP_LEVEL, SCOUT_RESEARCH_MAX } from './scoutConfig';

export type ResearchId =
  // Legacy IDs kept exactly as saved by earlier versions (names/effects updated to the new tree).
  | 'farming' | 'masonry' | 'drills' | 'armor' | 'marching' | 'logistics' | 'tracking' | 'medicine'
  // New techs.
  | 'forestry' | 'architecture' | 'fletching' | 'horsemanship' | 'conscription' | 'siegeEngineering'
  | 'trophyLooting' | 'fieldCommand' | 'fortifiedRamparts' | 'signalScouts'
  // Trained scouts.
  | 'scoutAttack' | 'scoutDefense' | 'scoutStealth';

export type ResearchBranch = 'economy' | 'military' | 'hunting' | 'defense';

export interface ResearchDef {
  id: ResearchId;
  name: string;
  desc: string;
  maxLevel: number;
  academyLevel: number;
  baseCost: Res;
  baseMinutes: number;
  branch: ResearchBranch;
  /** Another tech that must reach `level` before this one can be researched. */
  prereq?: { id: ResearchId; level: number };
  /** Short icon shown on the research card. */
  icon: string;
}

export const RESEARCH_BRANCHES: { id: ResearchBranch; name: string; icon: string }[] = [
  { id: 'economy', name: 'Economy', icon: '🌾' },
  { id: 'military', name: 'Military', icon: '⚔️' },
  { id: 'hunting', name: 'Hunting', icon: '🏹' },
  { id: 'defense', name: 'Defense', icon: '🛡️' },
];

/** Format a curve value for descriptions (percent points or energy points). */
const cv = (id: CurveId, level: number) => String(+curveBonus(id, level).toFixed(2));
const span = (id: CurveId, unit = '%') => 'Lv 1 +' + cv(id, 1) + unit + ', Lv 25 +' + cv(id, 25) + unit;
export const RESEARCH: Record<ResearchId, ResearchDef> = {
  // ---------- Economy ----------
  farming:   { id: 'farming', name: 'Crop Rotation', desc: `Food production: ${span('prod')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 1, baseCost: { food: 150, wood: 150, stone: 80, gold: 20 }, baseMinutes: 15, branch: 'economy', icon: '🌾' },
  forestry:  { id: 'forestry', name: 'Forestry', desc: `Wood production: ${span('prod')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 1, baseCost: { food: 150, wood: 150, stone: 80, gold: 20 }, baseMinutes: 15, branch: 'economy', icon: '🪵' },
  masonry:   { id: 'masonry', name: 'Masonry', desc: `Stone and gold production: ${span('prod')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 1, baseCost: { food: 150, wood: 120, stone: 150, gold: 30 }, baseMinutes: 15, branch: 'economy', icon: '⛏️' },
  logistics: { id: 'logistics', name: 'Logistics', desc: `World-map gathering speed and troop carry capacity: ${span('logi')} total. The bonus grows every 5 levels. Level 10 grants +1 march slot.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 220, wood: 220, stone: 120, gold: 80 }, baseMinutes: 30, branch: 'economy', prereq: { id: 'farming', level: 1 }, icon: '📦' },
  architecture: { id: 'architecture', name: 'Architecture', desc: `Building construction and upgrade speed: ${span('speed8')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 200, wood: 240, stone: 200, gold: 60 }, baseMinutes: 25, branch: 'economy', prereq: { id: 'masonry', level: 1 }, icon: '📐' },
  // ---------- Military ----------
  drills:    { id: 'drills', name: 'Infantry Tactics', desc: `Infantry attack and defense: ${span('inf')} total (+${cv('half8', 1)}% attack at Lv 1, +${cv('half8', 25)}% at Lv 25, for other troops). The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 1, baseCost: { food: 200, wood: 150, stone: 100, gold: 60 }, baseMinutes: 25, branch: 'military', icon: '🗡️' },
  fletching: { id: 'fletching', name: 'Fletching', desc: `Archer attack: ${span('arch')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 180, wood: 220, stone: 80, gold: 60 }, baseMinutes: 25, branch: 'military', prereq: { id: 'drills', level: 1 }, icon: '🏹' },
  horsemanship: { id: 'horsemanship', name: 'Horsemanship', desc: `Cavalry attack: ${span('arch')} total. Cavalry march speed: ${span('horse')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 3, baseCost: { food: 260, wood: 160, stone: 100, gold: 90 }, baseMinutes: 30, branch: 'military', prereq: { id: 'drills', level: 1 }, icon: '🐎' },
  conscription: { id: 'conscription', name: 'Conscription', desc: `Troop training speed: ${span('speed8')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 240, wood: 140, stone: 80, gold: 60 }, baseMinutes: 25, branch: 'military', icon: '📯' },
  siegeEngineering: { id: 'siegeEngineering', name: 'Siege Engineering', desc: `Siege engine attack and wall damage: ${span('siege')} total, on every attack (not only against walls and structures). The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 3, baseCost: { food: 200, wood: 300, stone: 200, gold: 100 }, baseMinutes: 35, branch: 'military', prereq: { id: 'architecture', level: 1 }, icon: '🪨' },
  // ---------- Hunting & Command ----------
  tracking:  { id: 'tracking', name: 'Monster Tracking', desc: `Monster hunt damage and Hero XP from hunts: ${span('prod')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 1, baseCost: { food: 200, wood: 200, stone: 100, gold: 100 }, baseMinutes: 30, branch: 'hunting', icon: '🐾' },
  trophyLooting: { id: 'trophyLooting', name: 'Trophy Looting', desc: `Hunt resource and material rewards, and the Hero XP from those hunts: ${span('prod')} total. Max Hero Energy: ${span('energy', '')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 220, wood: 200, stone: 120, gold: 100 }, baseMinutes: 30, branch: 'hunting', prereq: { id: 'tracking', level: 1 }, icon: '🏆' },
  marching:  { id: 'marching', name: 'Forced March', desc: `March speed: ${span('march')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 160, wood: 160, stone: 60, gold: 40 }, baseMinutes: 20, branch: 'hunting', icon: '🥾' },
  fieldCommand: { id: 'fieldCommand', name: 'Field Command', desc: `March speed: ${span('field')} total. The bonus grows every 5 levels. Levels 5 and 15 each grant +1 march slot, and Level 25 grants +1 more.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 260, wood: 260, stone: 140, gold: 120 }, baseMinutes: 35, branch: 'hunting', prereq: { id: 'logistics', level: 1 }, icon: '🚩' },
  // ---------- Defense ----------
  fortifiedRamparts: { id: 'fortifiedRamparts', name: 'Fortified Ramparts', desc: `City wall defense: ${span('prod')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 1, baseCost: { food: 160, wood: 200, stone: 240, gold: 60 }, baseMinutes: 25, branch: 'defense', icon: '🧱' },
  armor:     { id: 'armor', name: 'Forged Armor', desc: `Troop defense and city defense: ${span('armor')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 180, wood: 120, stone: 180, gold: 60 }, baseMinutes: 25, branch: 'defense', icon: '🛡️' },
  medicine:  { id: 'medicine', name: 'Field Medicine', desc: `Hospital capacity: ${span('medcap')} total. Healing speed: ${span('medheal')} total. The bonus grows every 5 levels.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 240, wood: 120, stone: 80, gold: 60 }, baseMinutes: 25, branch: 'defense', icon: '⚕️' },
  signalScouts: { id: 'signalScouts', name: 'Signal Scouts', desc: `Scout march speed: ${span('scout')} total. City defense: ${span('armor')} total. The bonus grows every 5 levels. Level 5 raises your maximum scout intel by one tier, and level 15 by two.`, maxLevel: 25, academyLevel: 2, baseCost: { food: 180, wood: 180, stone: 100, gold: 60 }, baseMinutes: 25, branch: 'defense', prereq: { id: 'fortifiedRamparts', level: 1 }, icon: '🔭' },
  scoutAttack: { id: 'scoutAttack', name: 'Scout Tactics', desc: '+' + Math.round(SCOUT_ATTACK_PER_LEVEL * 100) + '% attacking scout strength per level.', maxLevel: SCOUT_RESEARCH_MAX, academyLevel: 2, baseCost: { food: 160, wood: 160, stone: 80, gold: 60 }, baseMinutes: 20, branch: 'defense', prereq: { id: 'signalScouts', level: 1 }, icon: '🗡️' },
  scoutDefense: { id: 'scoutDefense', name: 'Counter-Scouting', desc: '+' + Math.round(SCOUT_DEFENSE_PER_LEVEL * 100) + '% defending scout strength per level.', maxLevel: SCOUT_RESEARCH_MAX, academyLevel: 2, baseCost: { food: 160, wood: 140, stone: 120, gold: 60 }, baseMinutes: 20, branch: 'defense', prereq: { id: 'scoutAttack', level: 1 }, icon: '🛡️' },
  scoutStealth: { id: 'scoutStealth', name: 'Covert Scouts', desc: 'From level 1 your successful scouts are not named to their target; from level ' + SCOUT_STEALTH_DEEP_LEVEL + ' the target only notices vague movement. A failed attempt always reveals you.', maxLevel: SCOUT_RESEARCH_MAX, academyLevel: 3, baseCost: { food: 200, wood: 180, stone: 100, gold: 90 }, baseMinutes: 25, branch: 'defense', prereq: { id: 'scoutDefense', level: 1 }, icon: '🥷' },
};
export const RESEARCH_IDS = Object.keys(RESEARCH) as ResearchId[];
export const researchInBranch = (b: ResearchBranch): ResearchId[] => RESEARCH_IDS.filter((r) => RESEARCH[r].branch === b);

export type ResearchLevels = Partial<Record<ResearchId, number>> | undefined;
export const rlvl = (r: ResearchLevels, id: ResearchId): number => (r ? r[id] ?? 0 : 0);

// Class checks use each unit's unitClass so every tier of the T1–T4 ladder gets its class bonus.
export const isInfantry = (u: UnitId) => UNITS[u].unitClass === 'infantry';
export const isArcher = (u: UnitId) => UNITS[u].unitClass === 'archer';
export const isCavalry = (u: UnitId) => UNITS[u].unitClass === 'cavalry';
export const isSiege = (u: UnitId) => UNITS[u].unitClass === 'siege';

/** Production multiplier from research for one resource. */
export function researchProductionMult(r: ResearchLevels, res: keyof Res): number {
  if (res === 'food') return 1 + curveFrac('prod', rlvl(r, 'farming'));
  if (res === 'wood') return 1 + curveFrac('prod', rlvl(r, 'forestry'));
  return 1 + curveFrac('prod', rlvl(r, 'masonry'));
}
export const researchGatherSpeedMult = (r: ResearchLevels) => 1 + curveFrac('logi', rlvl(r, 'logistics'));
export const researchCarryMult = (r: ResearchLevels) => 1 + curveFrac('logi', rlvl(r, 'logistics'));
export const researchBuildSpeedMult = (r: ResearchLevels) => 1 + curveFrac('speed8', rlvl(r, 'architecture'));
export const researchTrainSpeedMult = (r: ResearchLevels) => 1 + curveFrac('speed8', rlvl(r, 'conscription'));
export const researchHealSpeedMult = (r: ResearchLevels) => 1 + curveFrac('medheal', rlvl(r, 'medicine'));
export const researchHospitalCapMult = (r: ResearchLevels) => 1 + curveFrac('medcap', rlvl(r, 'medicine'));
export const researchHuntDamageMult = (r: ResearchLevels) => 1 + curveFrac('prod', rlvl(r, 'tracking'));
export const researchHuntXpMult = (r: ResearchLevels) => 1 + curveFrac('prod', rlvl(r, 'tracking'));
export const researchHuntRewardMult = (r: ResearchLevels) => 1 + curveFrac('prod', rlvl(r, 'trophyLooting'));
export const researchEnergyBonus = (r: ResearchLevels) => curveBonus('energy', rlvl(r, 'trophyLooting'));
export const researchMarchSpeedMult = (r: ResearchLevels) => (1 + curveFrac('march', rlvl(r, 'marching'))) * (1 + curveFrac('field', rlvl(r, 'fieldCommand')));
export const researchCavalrySpeedMult = (r: ResearchLevels) => 1 + curveFrac('horse', rlvl(r, 'horsemanship'));
export const researchScoutSpeedMult = (r: ResearchLevels) => 1 + curveFrac('scout', rlvl(r, 'signalScouts'));
export const researchSiegeProgressMult = (r: ResearchLevels) => 1 + curveFrac('speed8', rlvl(r, 'siegeEngineering'));
export const researchSiegeResistanceMult = (r: ResearchLevels) => 1 + curveFrac('speed8', rlvl(r, 'fortifiedRamparts'));
/** Extra city defense fraction from research (walls/watchtower handled elsewhere). */
export const researchCityDefenseBonus = (r: ResearchLevels) => curveFrac('armor', rlvl(r, 'armor')) + curveFrac('prod', rlvl(r, 'fortifiedRamparts')) + curveFrac('armor', rlvl(r, 'signalScouts'));
export function researchMarchSlotBonus(r: ResearchLevels): number {
  const fc = rlvl(r, 'fieldCommand');
  return (rlvl(r, 'logistics') >= 10 ? 1 : 0) + (fc >= 5 ? 1 : 0) + (fc >= 15 ? 1 : 0) + (fc >= 25 ? 1 : 0);
}
/** Attack multiplier for one unit type from the owner's research. */
export function researchUnitAttackMult(r: ResearchLevels, u: UnitId): number {
  const drills = rlvl(r, 'drills');
  if (isInfantry(u)) return 1 + curveFrac('inf', drills);
  let m = 1 + curveFrac('half8', drills); // legacy Combat Drills bonus kept for non-infantry
  if (isArcher(u)) m *= 1 + curveFrac('arch', rlvl(r, 'fletching'));
  if (isCavalry(u)) m *= 1 + curveFrac('arch', rlvl(r, 'horsemanship'));
  if (isSiege(u)) m *= 1 + curveFrac('siege', rlvl(r, 'siegeEngineering'));
  return m;
}
/** Defense multiplier for one unit type from the owner's research. */
export function researchUnitDefenseMult(r: ResearchLevels, u: UnitId): number {
  let m = 1 + curveFrac('armor', rlvl(r, 'armor'));
  if (isInfantry(u)) m *= 1 + curveFrac('inf', rlvl(r, 'drills'));
  return m;
}
