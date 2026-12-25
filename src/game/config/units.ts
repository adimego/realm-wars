import type { Res } from '../sim/types';
import type { ResearchId } from './research';

export type UnitId =
  | 'militia' | 'spearman' | 'archer' | 'cavalry' | 'ram' | 'catapult'
  // T1–T4 ladder additions.
  | 'halberdier' | 'royalGuard'
  | 'crossbowman' | 'longbowman' | 'marksman'
  | 'scoutRider' | 'knight' | 'paladin'
  | 'siegeCart' | 'trebuchet';

export type UnitClass = 'infantry' | 'archer' | 'cavalry' | 'siege';
export type TrainHall = 'barracks' | 'siegeWorkshop';

export interface UnitDef {
  id: UnitId;
  name: string;
  tier: 1 | 2 | 3 | 4;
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
  militia:     { id: 'militia', name: 'Militia', tier: 1, unitClass: 'infantry', trainedIn: 'barracks', attack: 8, defense: 10, carry: 12, speed: 55, siege: 0, pop: 1, cost: { food: 40, wood: 10, stone: 0, gold: 0 }, minutes: 3, barracksLevel: 1, foodUpkeepPerHour: 1 },
  spearman:    { id: 'spearman', name: 'Spearman', tier: 2, unitClass: 'infantry', trainedIn: 'barracks', attack: 14, defense: 18, carry: 14, speed: 50, siege: 0, pop: 1, cost: { food: 70, wood: 40, stone: 0, gold: 5 }, minutes: 6, barracksLevel: 3, foodUpkeepPerHour: 1 },
  halberdier:  { id: 'halberdier', name: 'Halberdier', tier: 3, unitClass: 'infantry', trainedIn: 'barracks', prereqResearch: { id: 'drills', level: 3 }, attack: 22, defense: 28, carry: 16, speed: 48, siege: 0, pop: 1, cost: { food: 110, wood: 70, stone: 10, gold: 15 }, minutes: 10, barracksLevel: 6, foodUpkeepPerHour: 2 },
  royalGuard:  { id: 'royalGuard', name: 'Royal Guard', tier: 4, unitClass: 'infantry', trainedIn: 'barracks', prereqResearch: { id: 'drills', level: 6 }, attack: 34, defense: 42, carry: 18, speed: 46, siege: 0, pop: 1, cost: { food: 180, wood: 110, stone: 30, gold: 40 }, minutes: 16, barracksLevel: 9, foodUpkeepPerHour: 2 },
  // ---------- Archers (strong vs Infantry) ----------
  archer:      { id: 'archer', name: 'Archer', tier: 1, unitClass: 'archer', trainedIn: 'barracks', attack: 16, defense: 8, carry: 10, speed: 58, siege: 0, pop: 1, cost: { food: 40, wood: 50, stone: 0, gold: 5 }, minutes: 4, barracksLevel: 2, foodUpkeepPerHour: 1 },
  crossbowman: { id: 'crossbowman', name: 'Crossbowman', tier: 2, unitClass: 'archer', trainedIn: 'barracks', prereqResearch: { id: 'fletching', level: 1 }, attack: 24, defense: 12, carry: 11, speed: 56, siege: 0, pop: 1, cost: { food: 70, wood: 90, stone: 0, gold: 15 }, minutes: 7, barracksLevel: 4, foodUpkeepPerHour: 1 },
  longbowman:  { id: 'longbowman', name: 'Longbowman', tier: 3, unitClass: 'archer', trainedIn: 'barracks', prereqResearch: { id: 'fletching', level: 3 }, attack: 36, defense: 16, carry: 12, speed: 54, siege: 0, pop: 1, cost: { food: 110, wood: 150, stone: 10, gold: 35 }, minutes: 12, barracksLevel: 7, foodUpkeepPerHour: 2 },
  marksman:    { id: 'marksman', name: 'Royal Marksman', tier: 4, unitClass: 'archer', trainedIn: 'barracks', prereqResearch: { id: 'fletching', level: 6 }, attack: 52, defense: 22, carry: 14, speed: 52, siege: 0, pop: 1, cost: { food: 170, wood: 230, stone: 20, gold: 70 }, minutes: 18, barracksLevel: 9, foodUpkeepPerHour: 2 },
  // ---------- Cavalry (strong vs Archers, fastest) ----------
  scoutRider:  { id: 'scoutRider', name: 'Light Rider', tier: 1, unitClass: 'cavalry', trainedIn: 'barracks', attack: 16, defense: 12, carry: 16, speed: 105, siege: 0, pop: 2, cost: { food: 80, wood: 30, stone: 0, gold: 15 }, minutes: 6, barracksLevel: 2, foodUpkeepPerHour: 2 },
  // Cavalry stays trainable at Barracks Lv 4 without Horsemanship (legacy behaviour).
  cavalry:     { id: 'cavalry', name: 'Cavalry', tier: 2, unitClass: 'cavalry', trainedIn: 'barracks', attack: 24, defense: 16, carry: 20, speed: 95, siege: 0, pop: 2, cost: { food: 120, wood: 60, stone: 0, gold: 30 }, minutes: 9, barracksLevel: 4, foodUpkeepPerHour: 2 },
  knight:      { id: 'knight', name: 'Heavy Knight', tier: 3, unitClass: 'cavalry', trainedIn: 'barracks', prereqResearch: { id: 'horsemanship', level: 3 }, attack: 36, defense: 26, carry: 24, speed: 90, siege: 0, pop: 2, cost: { food: 200, wood: 100, stone: 20, gold: 70 }, minutes: 15, barracksLevel: 7, foodUpkeepPerHour: 3 },
  paladin:     { id: 'paladin', name: 'Royal Paladin', tier: 4, unitClass: 'cavalry', trainedIn: 'barracks', prereqResearch: { id: 'horsemanship', level: 6 }, attack: 52, defense: 38, carry: 28, speed: 86, siege: 0, pop: 3, cost: { food: 320, wood: 160, stone: 40, gold: 130 }, minutes: 24, barracksLevel: 10, foodUpkeepPerHour: 3 },
  // ---------- Siege ----------
  siegeCart:   { id: 'siegeCart', name: 'Siege Cart', tier: 1, unitClass: 'siege', trainedIn: 'siegeWorkshop', attack: 4, defense: 14, carry: 8, speed: 38, siege: 1, pop: 2, cost: { food: 40, wood: 120, stone: 20, gold: 10 }, minutes: 12, barracksLevel: 1, foodUpkeepPerHour: 1 },
  // Legacy siege: also trainable from the Barracks (Ram at Lv 3, Catapult at Lv 6).
  ram:         { id: 'ram', name: 'Battering Ram', tier: 2, unitClass: 'siege', trainedIn: 'siegeWorkshop', attack: 6, defense: 20, carry: 5, speed: 32, siege: 1, pop: 3, cost: { food: 60, wood: 200, stone: 40, gold: 20 }, minutes: 20, barracksLevel: 1, foodUpkeepPerHour: 2 },
  catapult:    { id: 'catapult', name: 'Catapult', tier: 3, unitClass: 'siege', trainedIn: 'siegeWorkshop', attack: 30, defense: 12, carry: 5, speed: 28, siege: 2, pop: 4, cost: { food: 80, wood: 320, stone: 120, gold: 60 }, minutes: 35, barracksLevel: 3, foodUpkeepPerHour: 3 },
  trebuchet:   { id: 'trebuchet', name: 'Grand Trebuchet', tier: 4, unitClass: 'siege', trainedIn: 'siegeWorkshop', prereqResearch: { id: 'siegeEngineering', level: 4 }, attack: 48, defense: 18, carry: 6, speed: 24, siege: 4, pop: 5, cost: { food: 140, wood: 520, stone: 260, gold: 140 }, minutes: 55, barracksLevel: 7, foodUpkeepPerHour: 4 },
};

/** Legacy Barracks level that can also train a siege unit without a Siege Workshop (0 = workshop only). */
export const LEGACY_BARRACKS_SIEGE_LEVEL: Partial<Record<UnitId, number>> = { ram: 3, catapult: 6 };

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
