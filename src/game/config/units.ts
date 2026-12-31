import type { Res } from '../sim/types';
import type { ResearchId } from './research';

export type UnitId =
  | 'militia' | 'spearman' | 'archer' | 'cavalry' | 'ram' | 'catapult'
  // T1–T4 ladder additions.
  | 'halberdier' | 'royalGuard'
  | 'crossbowman' | 'longbowman' | 'marksman'
  | 'scoutRider' | 'knight' | 'paladin'
  | 'siegeCart' | 'trebuchet'
  // T5 tier (Barracks / Siege Workshop Lv 20).
  | 'kingsChampion' | 'eagleMarksman' | 'royalLancer' | 'bombard';

export type UnitClass = 'infantry' | 'archer' | 'cavalry' | 'siege';
export type TrainHall = 'barracks' | 'siegeWorkshop';

export interface UnitDef {
  id: UnitId;
  name: string;
  tier: 1 | 2 | 3 | 4 | 5;
  unitClass: UnitClass;
  /** Building whose level (`barracksLevel`) unlocks this unit. */
  trainedIn: TrainHall;
  /** Academy research required before this unit can be trained. */
  prereqResearch?: { id: ResearchId; level: number };
  attack: number;
  defense: number;
  /** Carry capacity per unit. */
  carry: number;
  /** Map units per real minute at Standard speed. */
  speed: number;
  /** Siege weight contributed per unit. */
  siege: number;
  pop: number;
  cost: Res;
  /** Training time per unit in GAME minutes. */
  minutes: number;
  /**
   * Level of the `trainedIn` building required.
   * (Legacy name kept: for siege units this is the Siege Workshop level.)
   */
  barracksLevel: number;
  foodUpkeepPerHour: number;
}

export const UNITS: Record<UnitId, UnitDef> = {
  // ---------- Infantry (strong vs Cavalry) ----------
  militia:     { id: 'militia', name: 'Militia', tier: 1, unitClass: 'infantry', trainedIn: 'barracks', attack: 8, defense: 10, carry: 2, speed: 55, siege: 0, pop: 1, cost: { food: 16, wood: 4, stone: 0, gold: 0 }, minutes: 3, barracksLevel: 1, foodUpkeepPerHour: 1 },
  spearman:    { id: 'spearman', name: 'Spearman', tier: 2, unitClass: 'infantry', trainedIn: 'barracks', attack: 14, defense: 18, carry: 2, speed: 50, siege: 0, pop: 1, cost: { food: 28, wood: 16, stone: 0, gold: 2 }, minutes: 6, barracksLevel: 5, foodUpkeepPerHour: 1 },
  halberdier:  { id: 'halberdier', name: 'Halberdier', tier: 3, unitClass: 'infantry', trainedIn: 'barracks', prereqResearch: { id: 'drills', level: 5 }, attack: 22, defense: 28, carry: 2, speed: 48, siege: 0, pop: 1, cost: { food: 44, wood: 28, stone: 4, gold: 6 }, minutes: 10, barracksLevel: 10, foodUpkeepPerHour: 2 },
  royalGuard:  { id: 'royalGuard', name: 'Royal Guard', tier: 4, unitClass: 'infantry', trainedIn: 'barracks', prereqResearch: { id: 'drills', level: 10 }, attack: 34, defense: 42, carry: 3, speed: 46, siege: 0, pop: 1, cost: { food: 72, wood: 44, stone: 12, gold: 16 }, minutes: 16, barracksLevel: 15, foodUpkeepPerHour: 2 },
  // ---------- Archers (strong vs Infantry) ----------
  archer:      { id: 'archer', name: 'Archer', tier: 1, unitClass: 'archer', trainedIn: 'barracks', attack: 16, defense: 8, carry: 2, speed: 58, siege: 0, pop: 1, cost: { food: 16, wood: 20, stone: 0, gold: 2 }, minutes: 4, barracksLevel: 1, foodUpkeepPerHour: 1 },
  crossbowman: { id: 'crossbowman', name: 'Crossbowman', tier: 2, unitClass: 'archer', trainedIn: 'barracks', prereqResearch: { id: 'fletching', level: 1 }, attack: 24, defense: 12, carry: 2, speed: 56, siege: 0, pop: 1, cost: { food: 28, wood: 36, stone: 0, gold: 6 }, minutes: 7, barracksLevel: 5, foodUpkeepPerHour: 1 },
  longbowman:  { id: 'longbowman', name: 'Longbowman', tier: 3, unitClass: 'archer', trainedIn: 'barracks', prereqResearch: { id: 'fletching', level: 5 }, attack: 36, defense: 16, carry: 2, speed: 54, siege: 0, pop: 1, cost: { food: 44, wood: 60, stone: 4, gold: 14 }, minutes: 12, barracksLevel: 10, foodUpkeepPerHour: 2 },
  marksman:    { id: 'marksman', name: 'Royal Marksman', tier: 4, unitClass: 'archer', trainedIn: 'barracks', prereqResearch: { id: 'fletching', level: 10 }, attack: 52, defense: 22, carry: 2, speed: 52, siege: 0, pop: 1, cost: { food: 68, wood: 92, stone: 8, gold: 28 }, minutes: 18, barracksLevel: 15, foodUpkeepPerHour: 2 },
  // ---------- Cavalry (strong vs Archers, fastest) ----------
  scoutRider:  { id: 'scoutRider', name: 'Light Rider', tier: 1, unitClass: 'cavalry', trainedIn: 'barracks', attack: 16, defense: 12, carry: 2, speed: 105, siege: 0, pop: 2, cost: { food: 32, wood: 12, stone: 0, gold: 6 }, minutes: 6, barracksLevel: 1, foodUpkeepPerHour: 2 },
  // Cavalry stays trainable at Barracks Lv 4 without Horsemanship (legacy behaviour).
  cavalry:     { id: 'cavalry', name: 'Cavalry', tier: 2, unitClass: 'cavalry', trainedIn: 'barracks', attack: 24, defense: 16, carry: 3, speed: 95, siege: 0, pop: 2, cost: { food: 48, wood: 24, stone: 0, gold: 12 }, minutes: 9, barracksLevel: 5, foodUpkeepPerHour: 2 },
  knight:      { id: 'knight', name: 'Heavy Knight', tier: 3, unitClass: 'cavalry', trainedIn: 'barracks', prereqResearch: { id: 'horsemanship', level: 5 }, attack: 36, defense: 26, carry: 3, speed: 90, siege: 0, pop: 2, cost: { food: 80, wood: 40, stone: 8, gold: 28 }, minutes: 15, barracksLevel: 10, foodUpkeepPerHour: 3 },
  paladin:     { id: 'paladin', name: 'Royal Paladin', tier: 4, unitClass: 'cavalry', trainedIn: 'barracks', prereqResearch: { id: 'horsemanship', level: 10 }, attack: 52, defense: 38, carry: 4, speed: 86, siege: 0, pop: 3, cost: { food: 128, wood: 64, stone: 16, gold: 52 }, minutes: 24, barracksLevel: 15, foodUpkeepPerHour: 3 },
  // ---------- Siege ----------
  siegeCart:   { id: 'siegeCart', name: 'Siege Cart', tier: 1, unitClass: 'siege', trainedIn: 'siegeWorkshop', attack: 4, defense: 14, carry: 1, speed: 38, siege: 1, pop: 2, cost: { food: 16, wood: 48, stone: 8, gold: 4 }, minutes: 12, barracksLevel: 1, foodUpkeepPerHour: 1 },
  // Legacy siege: also trainable from the Barracks (Ram at Lv 3, Catapult at Lv 6).
  ram:         { id: 'ram', name: 'Battering Ram', tier: 2, unitClass: 'siege', trainedIn: 'siegeWorkshop', attack: 6, defense: 20, carry: 1, speed: 32, siege: 1, pop: 3, cost: { food: 24, wood: 80, stone: 16, gold: 8 }, minutes: 20, barracksLevel: 5, foodUpkeepPerHour: 2 },
  catapult:    { id: 'catapult', name: 'Catapult', tier: 3, unitClass: 'siege', trainedIn: 'siegeWorkshop', prereqResearch: { id: 'siegeEngineering', level: 5 }, attack: 30, defense: 12, carry: 1, speed: 28, siege: 2, pop: 4, cost: { food: 32, wood: 128, stone: 48, gold: 24 }, minutes: 35, barracksLevel: 10, foodUpkeepPerHour: 3 },
  trebuchet:   { id: 'trebuchet', name: 'Grand Trebuchet', tier: 4, unitClass: 'siege', trainedIn: 'siegeWorkshop', prereqResearch: { id: 'siegeEngineering', level: 10 }, attack: 48, defense: 18, carry: 1, speed: 24, siege: 4, pop: 5, cost: { food: 56, wood: 208, stone: 104, gold: 56 }, minutes: 55, barracksLevel: 15, foodUpkeepPerHour: 4 },
  // ---------- T5 (Barracks / Siege Workshop Lv 20 + class tech Lv 15) ----------
  kingsChampion: { id: 'kingsChampion', name: "King's Champion", tier: 5, unitClass: 'infantry', trainedIn: 'barracks', prereqResearch: { id: 'drills', level: 15 }, attack: 50, defense: 60, carry: 3, speed: 44, siege: 0, pop: 1, cost: { food: 70, wood: 45, stone: 15, gold: 20 }, minutes: 24, barracksLevel: 20, foodUpkeepPerHour: 3 },
  eagleMarksman: { id: 'eagleMarksman', name: 'Eagle Marksman', tier: 5, unitClass: 'archer', trainedIn: 'barracks', prereqResearch: { id: 'fletching', level: 15 }, attack: 74, defense: 30, carry: 2, speed: 50, siege: 0, pop: 1, cost: { food: 65, wood: 90, stone: 10, gold: 35 }, minutes: 27, barracksLevel: 20, foodUpkeepPerHour: 3 },
  royalLancer: { id: 'royalLancer', name: 'Royal Lancer', tier: 5, unitClass: 'cavalry', trainedIn: 'barracks', prereqResearch: { id: 'horsemanship', level: 15 }, attack: 74, defense: 54, carry: 4, speed: 82, siege: 0, pop: 3, cost: { food: 125, wood: 65, stone: 20, gold: 65 }, minutes: 36, barracksLevel: 20, foodUpkeepPerHour: 4 },
  bombard:     { id: 'bombard', name: 'Bombard', tier: 5, unitClass: 'siege', trainedIn: 'siegeWorkshop', prereqResearch: { id: 'siegeEngineering', level: 15 }, attack: 68, defense: 26, carry: 1, speed: 22, siege: 6, pop: 6, cost: { food: 55, wood: 210, stone: 110, gold: 70 }, minutes: 80, barracksLevel: 20, foodUpkeepPerHour: 5 },
};

/** Legacy Barracks level that can also train a siege unit without a Siege Workshop (0 = workshop only). */
export const LEGACY_BARRACKS_SIEGE_LEVEL: Partial<Record<UnitId, number>> = { ram: 5, catapult: 10 };

export const UNIT_IDS = Object.keys(UNITS) as UnitId[];

export const UNIT_CLASS_ORDER: UnitClass[] = ['infantry', 'archer', 'cavalry', 'siege'];
export const UNIT_CLASS_NAMES: Record<UnitClass, string> = { infantry: 'Infantry', archer: 'Archers', cavalry: 'Cavalry', siege: 'Siege' };
/** Class this class counters (+20% attack against it). Siege has no counter. */
export const COUNTERS: Record<UnitClass, UnitClass | null> = { infantry: 'cavalry', cavalry: 'archer', archer: 'infantry', siege: null };
export const COUNTER_BONUS = 0.20;

/** Units of one class, lowest tier first. */
export function unitsOfClass(c: UnitClass): UnitId[] {
  return UNIT_IDS.filter((u) => UNITS[u].unitClass === c).sort((a, b) => UNITS[a].tier - UNITS[b].tier);
}
