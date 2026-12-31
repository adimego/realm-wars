import { BUILDINGS, type BuildingId } from '../game/config/buildings';
import { buildingCost, buildingTimeMs, constructCastleReq } from '../game/sim/engine';
import { getBuildingUpgradeEffects } from '../game/sim/city';
import { scoutCapacity } from '../game/sim/trainedScouts';
import type { GameState, Res, Town } from '../game/sim/types';
import { dur } from './format';

export interface BuildingChartRow {
  level: number;
  values: Record<string, string>;
  cost: Res;
  timeMs: number;
}

export interface BuildingChart {
  columns: string[];
  rows: BuildingChartRow[];
}

export const BUILDING_HOW_IT_WORKS: Partial<Record<BuildingId, string>> = {
  castle: 'Other city buildings are limited by your Castle level. Storage combines the Castle and Warehouse.',
  farm: 'Production and build times reflect your current world speed and city bonuses.',
  lumber: 'Production and build times reflect your current world speed and city bonuses.',
  quarry: 'Production and build times reflect your current world speed and city bonuses.',
  goldmine: 'Production reflects your current world speed and city bonuses.',
  barracks: 'Some troops also require research before you can train them.',
  hospital: 'If the Hospital is full, additional wounded troops are lost.',
  academy: 'Upgrading the Academy unlocks research and lets scholars finish it faster.',
  herohall: 'Idle heroes assigned to the Training Arena gain XP each hour, and the Hall boosts all hero XP. Heroes are unlocked with Hero Medals and Apex Boss victories.',
  walls: 'Walls strengthen the troops defending your city against enemy attacks.',
  warehouse: 'Total storage includes your Castle; enemy raiders cannot steal protected resources.',
  watchtower: 'The Watchtower houses scouts and reveals more about enemy marches as it grows.',
  marketplace: 'Market tax is deducted from purchased goods and burned, in addition to any route tariffs; the system exchange always converts at the same rate.',
  smithy: 'The Smithy reduces the cost of forging and upgrading hero gear; higher tiers need a more advanced Smithy.',
  tavern: 'Only the Tavern sends Hero Expeditions. Higher levels add expedition slots, shorten expeditions and unlock rarer tiers.',
  embassy: 'Kingdom Aid reduces the remaining time of construction or research, and advanced Embassies also aid training.',
  siegeWorkshop: 'Siege engines ignore troop counters and are built to break enemy structures.',
  heroMonument: 'Hero Trials pit all your unlocked heroes together against each stage; tougher stages open as the Monument grows.',
};

/** Each row describes reaching that level, using the same effects as the Upgrade tab. */
export function getBuildingChart(s: GameState, town: Town, id: BuildingId): BuildingChart {
  const columns: string[] = id === 'watchtower' ? ['Scout capacity'] : [];
  const rows: BuildingChartRow[] = [];
  for (let level = 1; level <= BUILDINGS[id].maxLevel; level++) {
    const values: Record<string, string> = {};
    if (id === 'watchtower') values['Scout capacity'] = scoutCapacity(level).toLocaleString('en-US');
    for (const e of getBuildingUpgradeEffects(s, town, id, level - 1, level)) {
      if (e.label === 'Next intel unlock') continue;
      if (!columns.includes(e.label)) columns.push(e.label);
      values[e.label] = values[e.label] ? values[e.label] + '; ' + e.to : e.to;
    }
    rows.push({ level, values, cost: buildingCost(id, level), timeMs: buildingTimeMs(s, town, id, level) });
  }
  return { columns, rows };
}

export function chartCostEntries(cost: Res): [keyof Res, number][] {
  const resources: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];
  return resources.filter((r) => cost[r] > 0).map((r) => [r, cost[r]]);
}

export function chartTimeText(ms: number): string { return dur(ms); }

export function chartUnlockText(id: BuildingId): string | null {
  if (id === 'castle') return null;
  const req = constructCastleReq(id);
  return req > 1 ? 'Can be built once your Castle reaches level ' + req + '.' : null;
}
