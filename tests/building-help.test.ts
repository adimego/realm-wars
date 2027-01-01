import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as E from '../src/game/sim/engine';
import { BUILDINGS, BUILDING_IDS } from '../src/game/config/buildings';
import { marketTaxRate, marketMaxPerTrade, dailyTradeLimit, maxOpenListings } from '../src/game/config/marketplace';
import { cityStorageAt, warehouseStorageAt } from '../src/game/config/progression';
import { getBuildingUpgradeEffects, watchtowerDefenseAt, warehouseProtectionAt } from '../src/game/sim/city';
import { scoutCapacity } from '../src/game/sim/trainedScouts';
import { createMultiplayerWorld, joinMultiplayerWorld, projectStateForPlayer } from '../src/game/sim/multiplayer';
import { getBuildingChart } from '../src/ui/buildingCharts';
import { BuildingHelp, BuildingHelpChart } from '../src/ui/BuildingHelp';
import type { GameState } from '../src/game/sim/types';

const NOW = 1_700_000_000_000;

function multiplayer(): GameState {
  const world = createMultiplayerWorld(101, NOW);
  joinMultiplayerWorld(world, { userId: 'help-user', lordName: 'Helper', now: NOW });
  return projectStateForPlayer(world, 'help-user');
}

const modes: [string, () => GameState][] = [
  ['Solo', () => E.newGame(NOW, 101)],
  ['Multiplayer', multiplayer],
];

describe.each(modes)('Building help charts in %s', (_mode, make) => {
  it('lists every building and renders a chart for each one', () => {
    const s = make();
    const list = renderToStaticMarkup(createElement(BuildingHelp, { s }));
    for (const id of BUILDING_IDS) {
      expect(list).toContain('data-help-building="' + id + '"');
      const chart = getBuildingChart(s, E.playerTown(s), id);
      expect(chart.columns.length).toBeGreaterThan(0);
      expect(chart.rows.map((r) => r.level)).toEqual(Array.from({ length: BUILDINGS[id].maxLevel }, (_, i) => i + 1));
      const html = renderToStaticMarkup(createElement(BuildingHelpChart, { s, id }));
      const upgradeChart = html.split('</table>')[0];
      expect((upgradeChart.match(/<th scope="row"/g) ?? []).length).toBe(BUILDINGS[id].maxLevel);
      expect(html.includes('aria-label="Research cost mix"')).toBe(id === 'academy');
    }
  });

  it('matches the simulation functions at every level', () => {
    const s = make();
    const p = E.playerTown(s);
    p.buildings.castle = 12;
    p.buildings.warehouse = 7;
    const before = JSON.stringify(s);
    for (const id of BUILDING_IDS) {
      const chart = getBuildingChart(s, p, id);
      for (const row of chart.rows) {
        const l = row.level;
        const effects = getBuildingUpgradeEffects(s, p, id, l - 1, l).filter((e) => e.label !== 'Next intel unlock');
        for (const label of Object.keys(row.values)) {
          if (id === 'watchtower' && label === 'Scout capacity') continue;
          expect(row.values[label]).toBe(effects.filter((e) => e.label === label).map((e) => e.to).join('; '));
        }
        for (const e of effects) expect(row.values[e.label]).toContain(e.to);
        expect(row.cost).toEqual(E.buildingCost(id, l));
        expect(row.timeMs).toBe(E.buildingTimeMs(s, p, id, l));
        expect(Number.isFinite(row.timeMs)).toBe(true);
        for (const v of Object.values(row.values)) {
          expect(v).not.toMatch(/undefined|NaN/);
          expect(v).not.toMatch(/\d\s*(px|pixels?)\b/i);
        }
      }
    }

    const n = (v: string) => Number(v.replace(/[^\d.-]/g, ''));
    const market = getBuildingChart(s, p, 'marketplace');
    const warehouse = getBuildingChart(s, p, 'warehouse');
    const watch = getBuildingChart(s, p, 'watchtower');
    for (let l = 1; l <= BUILDINGS.marketplace.maxLevel; l++) {
      const m = market.rows[l - 1].values;
      expect(n(m['Market tax (burned)'])).toBeCloseTo(marketTaxRate(l) * 100, 10);
      expect(n(m['Max per trade'])).toBe(marketMaxPerTrade(l));
      expect(n(m['Daily trade volume'])).toBe(dailyTradeLimit(l));
      expect(n(m['Open listings'])).toBe(maxOpenListings(l));
      const w = warehouse.rows[l - 1].values;
      expect(n(w['Warehouse storage bonus'])).toBe(Math.round(warehouseStorageAt(l)));
      expect(n(w['Storage per resource'])).toBe(Math.round(cityStorageAt(p.buildings.castle, l)));
      expect(n(w['Protected per resource'])).toBe(Math.round(warehouseProtectionAt(l)));
      const t = watch.rows[l - 1].values;
      expect(n(t['Scout capacity'])).toBe(scoutCapacity(l));
      expect(Math.abs(n(t['Garrison defense']) - watchtowerDefenseAt(l) * 100)).toBeLessThanOrEqual(0.5);
    }
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('Building descriptions', () => {
  it('uses short synopses without numeric details', () => {
    for (const id of BUILDING_IDS) {
      const desc = BUILDINGS[id].desc;
      expect(desc.length).toBeGreaterThan(0);
      expect(desc).not.toMatch(/[0-9%]/);
      expect(desc.split(/[.!?]+(?:\s|$)/).filter((x) => x.trim()).length).toBeLessThanOrEqual(2);
    }
  });
});
