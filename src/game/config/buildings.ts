// Balance data for town buildings. Pure data, no logic.
import type { Res } from '../sim/types';

export type BuildingId =
  | 'castle' | 'farm' | 'lumber' | 'quarry' | 'goldmine'
  | 'barracks' | 'hospital' | 'academy' | 'herohall' | 'walls'
  | 'warehouse' | 'watchtower' | 'marketplace' | 'smithy' | 'tavern' | 'embassy' | 'siegeWorkshop' | 'heroMonument';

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
  academy:  { id: 'academy', name: 'Academy', art: 'city/academy.webp', desc: 'Researches economy, military and march technologies.', maxLevel: 25, baseCost: { food: 220, wood: 220, stone: 200, gold: 120 }, costGrowth: 1.52, baseMinutes: 20, timeGrowth: 1.4, x: 14, y: 46, size: 1 },
  herohall: { id: 'herohall', name: 'Hero Hall', art: 'city/herohall.webp', desc: 'Home of your heroes. Raises max Hero Energy (+5 per level, with bonus steps at Lv 10 and 20). Heroes themselves are unlocked with Hero Medals and Apex Boss victories.', maxLevel: 25, baseCost: { food: 200, wood: 240, stone: 180, gold: 140 }, costGrowth: 1.52, baseMinutes: 20, timeGrowth: 1.4, x: 86, y: 44, size: 1 },
  walls:    { id: 'walls', name: 'Walls', art: 'city/walls.webp', desc: 'Defenses that strengthen your garrison against enemy attacks.', maxLevel: 25, baseCost: { food: 60, wood: 120, stone: 300, gold: 20 }, costGrowth: 1.5, baseMinutes: 12, timeGrowth: 1.4, x: 50, y: 88, size: 0.9 },
  warehouse:     { id: 'warehouse', name: 'Warehouse', art: 'city/warehouse.webp', desc: 'Increases storage for every resource and protects resources from enemy raids.', maxLevel: 25, baseCost: { food: 120, wood: 200, stone: 160, gold: 20 }, costGrowth: 1.5, baseMinutes: 12, timeGrowth: 1.4, x: 35, y: 47, size: 0.9 },
  watchtower:    { id: 'watchtower', name: 'Watchtower', art: 'city/watchtower.webp', desc: 'Watches the roads for incoming enemy marches. Higher levels reveal more about attackers and add city defense.', maxLevel: 25, baseCost: { food: 80, wood: 160, stone: 220, gold: 30 }, costGrowth: 1.5, baseMinutes: 12, timeGrowth: 1.4, x: 36, y: 77, size: 0.8 },
  marketplace:   { id: 'marketplace', name: 'Marketplace', art: 'city/marketplace.webp', desc: 'Exchange resources with the system at 50% (2 for 1) at every level, or trade with players for better rates. Market tax is burned: 15% at level 1, falling by 0.5 percentage points per level to 3% at level 25. Each upgrade also increases the maximum quantity per trade and daily trade volume, and every 5 levels adds an open listing.', maxLevel: 25, baseCost: { food: 160, wood: 180, stone: 120, gold: 60 }, costGrowth: 1.5, baseMinutes: 14, timeGrowth: 1.4, x: 62, y: 66, size: 0.95 },
  smithy:        { id: 'smithy', name: 'Smithy', art: 'city/smithy.webp', desc: 'Forges hero gear. Each level discounts gear crafting and upgrade costs.', maxLevel: 25, baseCost: { food: 140, wood: 200, stone: 180, gold: 60 }, costGrowth: 1.5, baseMinutes: 14, timeGrowth: 1.4, x: 28, y: 66, size: 0.9 },
  tavern:        { id: 'tavern', name: 'Tavern', art: 'city/tavern.webp', desc: 'Sends heroes and troops on Hero Expeditions that reward hero XP, forging materials, resources and speedups.', maxLevel: 25, baseCost: { food: 180, wood: 200, stone: 120, gold: 80 }, costGrowth: 1.5, baseMinutes: 14, timeGrowth: 1.4, x: 73, y: 47, size: 0.9 },
  embassy:       { id: 'embassy', name: 'Embassy', art: 'city/embassy.webp', desc: 'Welcomes allied reinforcements and sends Kingdom Aid to speed up construction and research.', maxLevel: 25, baseCost: { food: 200, wood: 220, stone: 220, gold: 120 }, costGrowth: 1.52, baseMinutes: 18, timeGrowth: 1.4, x: 37, y: 29, size: 0.85 },
  siegeWorkshop: { id: 'siegeWorkshop', name: 'Siege Workshop', art: 'city/siegeWorkshop.webp', desc: 'Builds siege engines such as Battering Rams and Catapults to break enemy walls and structures. Boosts siege unit attack and training speed.', maxLevel: 25, baseCost: { food: 160, wood: 280, stone: 180, gold: 80 }, costGrowth: 1.52, baseMinutes: 18, timeGrowth: 1.4, x: 37, y: 60, size: 0.9 },
  heroMonument:  { id: 'heroMonument', name: 'Hero Monument', art: 'city/heroMonument.webp', desc: 'A monument to your heroes. Grants a hero XP and power aura and hosts Hero Expeditions.', maxLevel: 25, baseCost: { food: 200, wood: 200, stone: 260, gold: 140 }, costGrowth: 1.52, baseMinutes: 18, timeGrowth: 1.4, x: 50, y: 53, size: 0.85 },
};

/** The 8 buildings added with the 18-plot city. Saves made earlier get them at level 0. */
export const NEW_CITY_BUILDINGS: BuildingId[] = ['warehouse', 'watchtower', 'marketplace', 'smithy', 'tavern', 'embassy', 'siegeWorkshop', 'heroMonument'];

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
