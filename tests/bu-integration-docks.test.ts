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
    expect(docks).toHaveLength(8);
    expect(docks.map((d) => d.zoneId).sort()).toEqual(ZONES.filter((z) => z.ring === 'outer').map((z) => z.id));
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
      expect(T.territoryAssaultBlock(s, 'player', d.id)).toBeNull();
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
    connectHoldings(s, 'player', [shrine, E.docksOf(s)[0]]);
    const base0 = T.treasuryIncomePerHour(s, 'player');
    shrine.owner = 'player';
    const base1 = T.treasuryIncomePerHour(s, 'player');
    a.research = { treasury_income: 5 };
    const boosted1 = T.treasuryIncomePerHour(s, 'player');
    shrine.owner = null;
    const boosted0 = T.treasuryIncomePerHour(s, 'player');
    expect(Math.abs((boosted1.wood - boosted0.wood) - (base1.wood - base0.wood) * 1.6)).toBeLessThanOrEqual(1);
    expect(base1.wood - base0.wood).toBe(300);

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


import { ZONES, zoneCenter } from '../src/game/sim/kingdom';
import { DOCK_SHORE_SITES } from '../src/game/config/dockShores';
import { routeCrossZoneDock, previewMarketPurchase, postMarketListing, buyMarketListing } from '../src/game/sim/trade';

describe('Outer Dock routing and shoreline migration', () => {
  it('routes trades involving inner zones through outer Docks and completes the purchase', () => {
    const s = E.newGame(NOW, 1234);
    const dock = E.docksOf(s);
    expect(routeCrossZoneDock(s, 8, 2)?.id).toBe('dock_z2');
    expect(routeCrossZoneDock(s, 2, 12)?.id).toBe('dock_z2');
    expect(routeCrossZoneDock(s, 8, 8)).toBeNull();
    for (const from of [8, 9, 10, 11, 12]) for (const to of [8, 9, 10, 11, 12]) {
      if (from === to) continue;
      const c = zoneCenter(to);
      const nearest = [...dock].sort((a, b) => Math.hypot(a.x-c.x, a.y-c.y)-Math.hypot(b.x-c.x,b.y-c.y))[0];
      expect(routeCrossZoneDock(s, from, to)?.id).toBe(nearest.id);
    }
    const p = E.playerTown(s);
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    for (const town of [p, bot]) {
      town.buildings.castle = 6; town.buildings.marketplace = 5; town.buildings.warehouse = 5;
      town.resources = { food: 3000, wood: 3000, stone: 3000, gold: 2000 };
    }
    Object.assign(p, { x: zoneCenter(8).x, y: zoneCenter(8).y });
    Object.assign(bot, { x: zoneCenter(2).x, y: zoneCenter(2).y });
    expect(postMarketListing(s, 'player', 'wood', 400, 'stone', 330, NOW)).toBeNull();
    const listing = s.trade!.listings[0];
    const preview = previewMarketPurchase(s, bot.owner, listing);
    expect(preview.crossZone).toBe(true);
    expect(preview.dock).not.toBeNull();
    expect(buyMarketListing(s, bot.owner, listing.id, NOW)).toBeNull();

    expect(postMarketListing(s, 'player', 'wood', 400, 'stone', 330, NOW)).toBeNull();
    s.trade!.docks = [];
    for (const g of s.kingdom!.gates) g.owner = null;
    const land = previewMarketPurchase(s, bot.owner, s.trade!.listings[0]);
    expect(land.routeKind).toBe('land');
    expect(land.dock).toBeNull();
    expect(land.tariff.total).toBe(0);
    expect(land.netReceive).toBe(400 - land.marketTax);
  });

  it('moves saved outer Docks to the shore and removes saved inner Docks without losing troops', () => {
    const s = E.newGame(NOW, 4321);
    const inner = [8, 9, 10, 11, 12].map((z) => ({
      ...structuredClone(s.trade!.docks[0]), id: 'dock_z' + z, zoneId: z,
      name: z === 12 ? 'Promised Harbor' : 'Inner Dock', owner: z === 12 ? 'player' : null,
      garrison: { militia: 7 },
    }));
    const gold = s.trade!.docks.find((d) => d.zoneId === 4)!;
    gold.owner = 'player'; gold.garrison = { militia: 12 }; gold.tariffPct = 8;
    const destination = { x: gold.x, y: gold.y };
    const site = DOCK_SHORE_SITES.find((d) => d.zone === 4 && d.x === gold.x && d.y === gold.y)!;
    gold.x = site.oldX; gold.y = site.oldY;
    const expected = structuredClone(gold);
    s.trade!.docks.push(...inner);
    const p = E.playerTown(s);
    const troops = p.troops.militia ?? 0;
    E.migrateTrade(s, NOW);
    expect(s.trade!.docks.map((d) => d.zoneId)).toEqual([0,1,2,3,4,5,6,7]);
    expect(gold).toEqual({ ...expected, ...destination });
    expect(p.troops.militia).toBe(troops + 7);
    expect(T.inObjectiveNeutralRing(s, inner[4].x, inner[4].y)).toBe(
      [...(s.kingdom?.gates ?? []), ...s.landmarks].some((o) => Math.hypot(o.x-inner[4].x,o.y-inner[4].y)<170)
      || s.trade!.docks.some((o)=>Math.hypot(o.x-inner[4].x,o.y-inner[4].y)<170)
    );
    const once = structuredClone(s.trade);
    E.migrateTrade(s, NOW);
    expect(s.trade).toEqual(once);
    expect(p.troops.militia).toBe(troops + 7);
  });
});

import { giveAlliance, connectHoldings } from './rulesFixture';
