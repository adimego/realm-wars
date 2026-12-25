import type { Res } from '../sim/types';

export type UnitId = 'militia' | 'spearman' | 'archer' | 'cavalry' | 'ram' | 'catapult';

export interface UnitDef {
  id: UnitId;
  name: string;
  tier: 1 | 2 | 3;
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
  barracksLevel: number;
  foodUpkeepPerHour: number;
}

export const UNITS: Record<UnitId, UnitDef> = {
  militia:  { id: 'militia', name: 'Militia', tier: 1, attack: 8, defense: 10, carry: 12, speed: 55, siege: 0, pop: 1, cost: { food: 40, wood: 10, stone: 0, gold: 0 }, minutes: 3, barracksLevel: 1, foodUpkeepPerHour: 1 },
  spearman: { id: 'spearman', name: 'Spearman', tier: 2, attack: 14, defense: 18, carry: 14, speed: 50, siege: 0, pop: 1, cost: { food: 70, wood: 40, stone: 0, gold: 5 }, minutes: 6, barracksLevel: 3, foodUpkeepPerHour: 1 },
  archer:   { id: 'archer', name: 'Archer', tier: 1, attack: 16, defense: 8, carry: 10, speed: 58, siege: 0, pop: 1, cost: { food: 40, wood: 50, stone: 0, gold: 5 }, minutes: 4, barracksLevel: 2, foodUpkeepPerHour: 1 },
  cavalry:  { id: 'cavalry', name: 'Cavalry', tier: 2, attack: 24, defense: 16, carry: 20, speed: 95, siege: 0, pop: 2, cost: { food: 120, wood: 60, stone: 0, gold: 30 }, minutes: 9, barracksLevel: 4, foodUpkeepPerHour: 2 },
  ram:      { id: 'ram', name: 'Battering Ram', tier: 2, attack: 6, defense: 20, carry: 5, speed: 32, siege: 1, pop: 3, cost: { food: 60, wood: 200, stone: 40, gold: 20 }, minutes: 20, barracksLevel: 3, foodUpkeepPerHour: 2 },
  catapult: { id: 'catapult', name: 'Catapult', tier: 3, attack: 30, defense: 12, carry: 5, speed: 28, siege: 2, pop: 4, cost: { food: 80, wood: 320, stone: 120, gold: 60 }, minutes: 35, barracksLevel: 6, foodUpkeepPerHour: 3 },
};

export const UNIT_IDS = Object.keys(UNITS) as UnitId[];
