// Balance data for town buildings. Pure data, no logic.
import type { Res } from '../sim/types';

export type BuildingId =
  | 'castle' | 'farm' | 'lumber' | 'quarry' | 'goldmine'
  | 'barracks' | 'hospital' | 'academy' | 'herohall' | 'walls';

export interface BuildingDef {
  id: BuildingId;
  name: string;
  art: string;
  desc: string;
  maxLevel: number;
  baseCost: Res;
  costGrowth: number;
  /** Base build time in GAME minutes for level 1 -> 2 (scales with level). */
  baseMinutes: number;
  timeGrowth: number;
  /** Position in the city scene, percent of scene width/height. */
  x: number;
  y: number;
  /** Relative sprite size in the city scene. */
  size: number;
  produces?: keyof Res;
}

export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  castle:   { id: 'castle', name: 'Castle', art: 'city/castle.webp', desc: 'The heart of your realm. Higher levels unlock buildings, march slots and storage.', maxLevel: 25, baseCost: { food: 300, wood: 400, stone: 300, gold: 100 }, costGrowth: 1.55, baseMinutes: 20, timeGrowth: 1.42, x: 50, y: 40, size: 1.35 },
  farm:     { id: 'farm', name: 'Farm', art: 'city/farm.webp', desc: 'Grows food for your troops.', maxLevel: 25, baseCost: { food: 80, wood: 120, stone: 60, gold: 0 }, costGrowth: 1.5, baseMinutes: 8, timeGrowth: 1.38, x: 20, y: 62, size: 1, produces: 'food' },
  lumber:   { id: 'lumber', name: 'Lumber Mill', art: 'city/lumber.webp', desc: 'Saws timber for construction.', maxLevel: 25, baseCost: { food: 100, wood: 80, stone: 60, gold: 0 }, costGrowth: 1.5, baseMinutes: 8, timeGrowth: 1.38, x: 80, y: 60, size: 1, produces: 'wood' },
  quarry:   { id: 'quarry', name: 'Quarry', art: 'city/quarry.webp', desc: 'Cuts stone for walls and towers.', maxLevel: 25, baseCost: { food: 120, wood: 100, stone: 60, gold: 10 }, costGrowth: 1.5, baseMinutes: 10, timeGrowth: 1.38, x: 24, y: 30, size: 0.95, produces: 'stone' },
  goldmine: { id: 'goldmine', name: 'Gold Mine', art: 'city/goldmine.webp', desc: 'Mines gold for research and heroes.', maxLevel: 25, baseCost: { food: 150, wood: 160, stone: 120, gold: 0 }, costGrowth: 1.5, baseMinutes: 12, timeGrowth: 1.38, x: 77, y: 28, size: 0.95, produces: 'gold' },
  barracks: { id: 'barracks', name: 'Barracks', art: 'city/barracks.webp', desc: 'Trains troops. Higher levels unlock stronger tiers.', maxLevel: 25, baseCost: { food: 200, wood: 220, stone: 120, gold: 40 }, costGrowth: 1.5, baseMinutes: 15, timeGrowth: 1.4, x: 33, y: 78, size: 1 },
  hospital: { id: 'hospital', name: 'Hospital', art: 'city/hospital.webp', desc: 'Heals wounded troops. Capacity and healing speed grow with level.', maxLevel: 25, baseCost: { food: 180, wood: 200, stone: 160, gold: 60 }, costGrowth: 1.5, baseMinutes: 15, timeGrowth: 1.4, x: 66, y: 78, size: 1 },
  academy:  { id: 'academy', name: 'Academy', art: 'city/academy.webp', desc: 'Researches economy, military and march technologies.', maxLevel: 20, baseCost: { food: 220, wood: 220, stone: 200, gold: 120 }, costGrowth: 1.52, baseMinutes: 20, timeGrowth: 1.4, x: 14, y: 46, size: 1 },
  herohall: { id: 'herohall', name: 'Hero Hall', art: 'city/herohall.webp', desc: 'Home of your heroes. Raises hero energy and unlocks hero slots.', maxLevel: 20, baseCost: { food: 200, wood: 240, stone: 180, gold: 140 }, costGrowth: 1.52, baseMinutes: 20, timeGrowth: 1.4, x: 86, y: 44, size: 1 },
  walls:    { id: 'walls', name: 'Walls', art: 'city/walls.webp', desc: 'Defenses that strengthen your garrison and lengthen sieges against you.', maxLevel: 25, baseCost: { food: 60, wood: 120, stone: 300, gold: 20 }, costGrowth: 1.5, baseMinutes: 12, timeGrowth: 1.4, x: 50, y: 88, size: 0.9 },
};

export const BUILDING_IDS = Object.keys(BUILDINGS) as BuildingId[];

/** Production per game hour at level L: BASE * GROWTH^(L-1). */
export const PRODUCTION_BASE_PER_HOUR = 60;
export const PRODUCTION_GROWTH = 1.17;
/** Storage cap per resource. */
export const STORAGE_BASE = 6000;
export const STORAGE_GROWTH = 1.22;
/** Hospital beds. */
export const HOSPITAL_BASE_CAP = 60;
export const HOSPITAL_CAP_PER_LEVEL = 40;
