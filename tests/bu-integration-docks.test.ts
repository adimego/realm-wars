import { describe, it, expect } from 'vitest';
import * as E from '../src/game/sim/engine';
import * as T from '../src/game/sim/territory';
import { maskBlockedAt } from '../src/game/config/zoneMask';

const NOW = 1_700_000_000_000;

describe('Territory v2 and trade integration', () => {
  it('gives every waterfront Dock a neutral ring, structure clearance and local assault rules', () => {
    const s = E.newGame(NOW, 7777);
    const p = E.playerTown(s);
    p.buildings.castle = 10; p.buildings.embassy = 10;
    expect(E.createAlliance(s, 'Fire Nation', 'FNA', NOW)).toBeNull();
    const ts = T.territoryState(s);
    let a = ts.alliances.find((x) => x.allianceKey === 'player');
    if (!a) { a = { allianceKey: 'player', treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: NOW, breaches: [] }; ts.alliances.push(a); }
    const docks = E.docksOf(s);
    expect(docks).toHaveLength(13);
    for (const d of docks) {
      expect(E.zoneAt(d.x, d.y)).toBe(d.zoneId);
      expect(maskBlockedAt(d.x, d.y)).toBe(false);
      expect(E.dockWaterDistance(d)).toBeLessThanOrEqual(120);
      a.structures = [];
      const fort = T.previewStructure('player', 'fortress', d.x, d.y + 180);
      fort.id = 'af_integration';
      a.structures.push(fort);
      expect(T.territoryOwnerAt(s, d.x, d.y)).toBeNull();
      expect(T.inObjectiveNeutralRing(s, d.x, d.y)).toBe(true);
      expect(T.territoryAssaultBlock(s, 'player', d.id)).toBeNull();
      expect(T.previewReaches(s, fort.x, fort.y).some((r) => r.id === d.id && r.kind === 'dock')).toBe(true);
      fort.x = d.x + 2000;
      expect(T.territoryAssaultBlock(s, 'player', d.id)).toMatch(/connected territory must reach this dock/);
      fort.x = d.x; fort.y = d.y + 700;
      expect(T.canPlaceWatchpost(s, 'player', d.x, d.y, NOW).ok).toBe(false);
    }
  });

  it('invalidates territory cache when Docks are added to a loaded state', () => {
    const s = E.newGame(NOW, 888);
    const trade = s.trade!;
    delete s.trade;
    const d = trade.docks[6];
    expect(T.inObjectiveNeutralRing(s, d.x, d.y)).toBe(false);
    s.trade = trade;
    expect(T.inObjectiveNeutralRing(s, d.x, d.y)).toBe(true);
  });

  it('applies Guild Tithes to Shrine income but not to Dock tariffs', () => {
    const s = E.newGame(NOW, 42);
    const p = E.playerTown(s);
    p.buildings.castle = 10; p.buildings.embassy = 10;
    expect(E.createAlliance(s, 'Dawnblade', 'DWN', NOW)).toBeNull();
    T.bootstrapTerritory(s, NOW);
    const a = T.allianceTerritory(s, 'player')!;
    expect(a).toBeTruthy();
    const shrine = E.landmarksOf(s).find((l) => E.landmarkDef(l).tier === 'shrine')!;
    shrine.owner = null;
    a.research = { treasury_income: 0 };
    const base0 = T.treasuryIncomePerHour(s, 'player');
    shrine.owner = 'player';
    const base1 = T.treasuryIncomePerHour(s, 'player');
    a.research = { treasury_income: 5 };
    const boosted1 = T.treasuryIncomePerHour(s, 'player');
    shrine.owner = null;
    const boosted0 = T.treasuryIncomePerHour(s, 'player');
    expect(Math.abs((boosted1.wood - boosted0.wood) - (base1.wood - base0.wood) * 1.6)).toBeLessThanOrEqual(1);
    expect(base1.wood - base0.wood).toBe(240);

    const d = E.docksOf(s)[0];
    d.owner = 'player';
    const before = a.treasury.wood;
    E.collectDockTariff(s, d, 'wood', 100, 1000, 1, 0, NOW);
    expect(a.treasury.wood - before).toBe(100);
    expect(d.tariffTotal.wood).toBe(100);
  });

  it('moves an older inland Dock to the waterfront without losing its owner or garrison', () => {
    const s = E.newGame(NOW, 99);
    const d = E.docksOf(s)[6];
    d.owner = 'player'; d.garrison = { militia: 12 }; d.tariffPct = 7;
    d.x = 1824; d.y = 5114;
    E.migrateTrade(s, NOW);
    expect(Number.isFinite(E.dockWaterDistance(d))).toBe(true);
    expect(d.owner).toBe('player');
    expect(d.garrison).toEqual({ militia: 12 });
    expect(d.tariffPct).toBe(7);
  });
});
