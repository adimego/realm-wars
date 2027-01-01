import { describe, it, expect } from 'vitest';
import {
  newGame, landmarksOf, landmarkDef,
  LANDMARK_TREASURY_INCOME, landmarkTreasuryIncome, landmarkTreasuryIncomePerHour,
} from '../src/game/sim/engine';
import { createAlliance } from '../src/game/sim/alliances';
import { treasuryIncomePerHour, allianceTerritory, bootstrapTerritory, processTerritory, territoryState, previewStructure, FORTRESS_RADIUS, TARGET_ATTACH_RANGE } from '../src/game/sim/territory';
import { territoryAssaultBlock } from '../src/game/sim/territory';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand,
  projectStateForPlayer, tickMultiplayerWorld, humanTown,
} from '../src/game/sim/multiplayer';

const HOUR = 60 * 60_000;

describe('Shrine income', () => {
  it('orders landmark wood and stone income, gives Shrines extra gold, and adds income to alliance treasury in Solo', () => {
    expect(LANDMARK_TREASURY_INCOME.shrine.wood).toBeLessThan(LANDMARK_TREASURY_INCOME.sanctum.wood);
    expect(LANDMARK_TREASURY_INCOME.sanctum.wood).toBeLessThan(LANDMARK_TREASURY_INCOME.citadel.wood);
    expect(LANDMARK_TREASURY_INCOME.shrine.stone).toBeLessThan(LANDMARK_TREASURY_INCOME.sanctum.stone);
    expect(LANDMARK_TREASURY_INCOME.sanctum.stone).toBeLessThan(LANDMARK_TREASURY_INCOME.citadel.stone);
    expect(LANDMARK_TREASURY_INCOME.shrine.gold).toBe(115);
    expect(LANDMARK_TREASURY_INCOME.sanctum.gold).toBeLessThan(LANDMARK_TREASURY_INCOME.citadel.gold);

    const t0 = 1_700_000_000_000;
    const s = newGame(t0, 42);
    s.towns[0].buildings.embassy = 1;
    expect(createAlliance(s, 'Dawnblade', 'DWN', t0)).toBeNull();
    bootstrapTerritory(s, t0);

    const shrine = landmarksOf(s).find((l) => landmarkDef(l).tier === 'shrine')!;
    const sanctum = landmarksOf(s).find((l) => landmarkDef(l).tier === 'sanctum')!;
    const citadel = landmarksOf(s).find((l) => landmarkDef(l).tier === 'citadel')!;
    expect(shrine && sanctum && citadel).toBeTruthy();

    shrine.owner = 'player';
    connectHoldings(s, 'player', [shrine, sanctum, citadel]);
    const inc1 = landmarkTreasuryIncomePerHour(s, 'player');
    expect(inc1).toEqual(landmarkTreasuryIncome(shrine));
    const total1 = treasuryIncomePerHour(s, 'player');
    expect(total1.wood).toBeGreaterThanOrEqual(inc1.wood);
    expect(total1.stone).toBeGreaterThanOrEqual(inc1.stone);
    expect(total1.gold).toBeGreaterThanOrEqual(inc1.gold);

    const before = { ...allianceTerritory(s, 'player')!.treasury };
    processTerritory(s, t0 + HOUR);
    const after = allianceTerritory(s, 'player')!.treasury;
    expect(after.wood - before.wood).toBeCloseTo(total1.wood, 0);
    expect(after.stone - before.stone).toBeCloseTo(total1.stone, 0);
    expect(after.gold - before.gold).toBeCloseTo(total1.gold, 0);

    sanctum.owner = 'player';
    citadel.owner = 'player';
    const incAll = landmarkTreasuryIncomePerHour(s, 'player');
    expect(incAll.wood).toBe(
      LANDMARK_TREASURY_INCOME.shrine.wood +
      LANDMARK_TREASURY_INCOME.sanctum.wood +
      LANDMARK_TREASURY_INCOME.citadel.wood,
    );
  });

  it('pays held Shrine income into the holding alliance treasury in Multiplayer', () => {
    const t0 = 1_700_000_000_000;
    const w = createMultiplayerWorld(77, t0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Lord One', now: t0 });
    const town = humanTown(w, 'u1')!;
    town.buildings.embassy = 1;
    const created = applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Iron Pact', tag: 'IRP' });
    expect(created.ok).toBe(true);
    const shrine = landmarksOf(w.state).find((l) => landmarkDef(l).tier === 'shrine')!;
    shrine.owner = w.players['u1'].ownerKey;
    connectHoldings(w.state, w.players['u1'].allianceId!, [shrine]);
    const structureIncome = allianceTerritory(w.state, w.players['u1'].allianceId!)!.structures.reduce((o, st) => {
      const inc = st.kind === 'fortress' ? INCOME_FORTRESS : INCOME_WATCHPOST;
      o.wood += inc.wood; o.gold += inc.gold; return o;
    }, { wood: 0, gold: 0 });

    const view = projectStateForPlayer(w, 'u1');
    const inc = treasuryIncomePerHour(view, 'player');
    expect(inc.wood).toBeGreaterThanOrEqual(LANDMARK_TREASURY_INCOME.shrine.wood);
    expect(inc.gold).toBeGreaterThanOrEqual(LANDMARK_TREASURY_INCOME.shrine.gold);

    tickMultiplayerWorld(w, 1);
    const before = { ...allianceTerritory(projectStateForPlayer(w, 'u1'), 'player')!.treasury };
    tickMultiplayerWorld(w, 60); // 1 real minute -> 1/60th of hourly income
    const after = allianceTerritory(projectStateForPlayer(w, 'u1'), 'player')!.treasury;
    expect(after.wood - before.wood).toBeCloseTo((LANDMARK_TREASURY_INCOME.shrine.wood + structureIncome.wood) / 60, 0);
    expect(after.gold - before.gold).toBeCloseTo((LANDMARK_TREASURY_INCOME.shrine.gold + structureIncome.gold) / 60, 0);
  });
});


import {
  postMarketListing, buyMarketListing, cancelMarketListing, processTrade,
  marketTaxRate, marketPriceBand, dailyTradeLimit, dailyVolumeUsed,
  MARKET_LISTING_TTL_MS, MARKET_TRAVEL_SAME_ZONE_MS, MARKET_TRAVEL_CROSS_ZONE_MS,
  botConsiderTrade, previewMarketPurchase, storageCap, docksOf,
} from '../src/game/sim/engine';

describe('Player Marketplace', () => {
  function setupMarketSolo(t0 = 1_700_000_000_000) {
    const s = newGame(t0, 101);
    const p = s.towns[0];
    p.buildings.castle = 6;
    p.buildings.marketplace = 5;
    p.buildings.warehouse = 5;
    p.resources = { food: 3000, wood: 3000, stone: 3000, gold: 2000 };
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    bot.buildings.castle = 6;
    bot.buildings.marketplace = 5;
    bot.buildings.warehouse = 5;
    bot.resources = { food: 3000, wood: 3000, stone: 3000, gold: 2000 };
    return { s, p, bot, t0 };
  }

  it('enforces Castle Lv 5 minimum and ±30% price band', () => {
    const { s, p, t0 } = setupMarketSolo();
    p.buildings.castle = 4;
    expect(postMarketListing(s, 'player', 'wood', 200, 'stone', 160, t0)).toMatch(/Castle to Lv 5/);

    p.buildings.castle = 6;
    const band = marketPriceBand('wood', 200, 'stone');
    expect(postMarketListing(s, 'player', 'wood', 200, 'stone', band.min - 1, t0)).toMatch(/±30%/);
    expect(postMarketListing(s, 'player', 'wood', 200, 'stone', band.max + 1, t0)).toMatch(/±30%/);
    expect(postMarketListing(s, 'player', 'wood', 200, 'stone', band.fair, t0)).toBeNull();
  });

  it('escrows seller goods, burns market tax, delivers after travel time, and enforces daily limit', () => {
    const { s, p, bot, t0 } = setupMarketSolo();
    // Place bot in same zone as player for same-zone test
    bot.x = p.x + 120;
    bot.y = p.y;

    const woodBefore = p.resources.wood;
    const band = marketPriceBand('wood', 400, 'food');
    expect(postMarketListing(s, 'player', 'wood', 400, 'food', band.fair, t0)).toBeNull();
    expect(p.resources.wood).toBe(woodBefore - 400); // escrowed
    expect(dailyVolumeUsed(s, 'player', t0)).toBe(400);

    const listing = s.trade!.listings[0];
    const prev = previewMarketPurchase(s, bot.owner, listing);
    expect(prev.crossZone).toBe(false);
    expect(prev.dockTariff).toBe(0);
    expect(prev.marketTax).toBe(Math.floor(400 * marketTaxRate(bot.buildings.marketplace!)));

    const botFoodBefore = bot.resources.food;
    const botWoodBefore = bot.resources.wood;
    expect(buyMarketListing(s, bot.owner, listing.id, t0)).toBeNull();
    expect(bot.resources.food).toBe(botFoodBefore - band.fair);
    // Not delivered yet before travel time
    processTrade(s, t0 + prev.travelMs - 1);
    expect(bot.resources.wood).toBe(botWoodBefore);
    // Delivered after travel time
    processTrade(s, t0 + Math.max(prev.travelMs, prev.paymentRoute.travelMs));
    expect(bot.resources.wood).toBe(botWoodBefore + prev.netReceive);
    expect(p.resources.food).toBe(3000 + band.fair);

    // Tax rate decreases with Marketplace level (15% at Lv 1 -> 3% at Lv 25)
    expect(marketTaxRate(1)).toBeCloseTo(0.15, 4);
    expect(marketTaxRate(25)).toBeCloseTo(0.03, 4);

    // Daily limit scales with Marketplace level and blocks excess
    expect(dailyTradeLimit(10)).toBeGreaterThan(dailyTradeLimit(1));
    s.trade!.dailyVolume['player'] = { day: Math.floor(t0 / 86_400_000), used: dailyTradeLimit(p.buildings.marketplace!) };
    expect(postMarketListing(s, 'player', 'wood', 100, 'food', 100, t0)).toMatch(/Daily trade limit/);
  });

  it('blocks purchase when buyer lacks storage headroom and refunds on cancel or expiry', () => {
    const { s, p, bot, t0 } = setupMarketSolo();
    bot.x = p.x + 120;
    bot.y = p.y;
    expect(postMarketListing(s, 'player', 'wood', 300, 'food', 300, t0)).toBeNull();
    const l1 = s.trade!.listings[0];

    // Fill buyer wood storage to cap
    bot.resources.wood = storageCap(bot) - 10;
    expect(buyMarketListing(s, bot.owner, l1.id, t0)).toMatch(/storage/i);

    // Cancel refunds escrow and daily volume
    const woodAfterEscrow = p.resources.wood;
    expect(cancelMarketListing(s, 'player', l1.id, t0)).toBeNull();
    expect(p.resources.wood).toBe(woodAfterEscrow + 300);
    expect(dailyVolumeUsed(s, 'player', t0)).toBe(0);

    // Expiry refunds escrow
    expect(postMarketListing(s, 'player', 'wood', 200, 'food', 200, t0)).toBeNull();
    expect(p.resources.wood).toBe(woodAfterEscrow + 100);
    processTrade(s, t0 + MARKET_LISTING_TTL_MS + 1000);
    expect(s.trade!.listings.length).toBe(0);
    expect(p.resources.wood).toBe(woodAfterEscrow + 300);
  });

  it('works in Multiplayer via game_action and preserves projection privacy', () => {
    const t0 = 1_700_000_000_000;
    const w = createMultiplayerWorld(88, t0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Seller', now: t0 });
    joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Buyer', now: t0 });
    const t1 = humanTown(w, 'u1')!;
    const t2 = humanTown(w, 'u2')!;
    t1.buildings.castle = 6; t1.buildings.marketplace = 5; t1.buildings.warehouse = 5;
    t2.buildings.castle = 6; t2.buildings.marketplace = 5; t2.buildings.warehouse = 5;
    t1.resources = { food: 2500, wood: 2500, stone: 2500, gold: 1500 };
    t2.resources = { food: 2500, wood: 2500, stone: 2500, gold: 1500 };

    const post = applyPlayerCommand(w, 'u1', { type: 'game_action', action: 'market_post', args: ['wood', 300, 'stone', 250] });
    expect(post.ok).toBe(true);

    // Projection privacy: u2 sees the public listing, NOT u1's private resource totals, dailyVolume, or deliveries
    const v2 = projectStateForPlayer(w, 'u2');
    expect(v2.trade!.listings.length).toBe(1);
    expect(v2.trade!.botNextAt).toBeUndefined();
    expect(Object.keys(v2.trade!.dailyVolume)).not.toContain(w.players['u1'].ownerKey);
    const u1TownInV2 = v2.towns.find((t) => t.id === t1.id)!;
    expect(u1TownInV2.resources.wood).toBe(0); // hidden by hideTownPrivate

    const listingId = v2.trade!.listings[0].id;
    const buy = applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'market_buy', args: [listingId] });
    expect(buy.ok).toBe(true);

    // u1 sees only u1's delivery; u2 sees only u2's delivery
    const v1After = projectStateForPlayer(w, 'u1');
    const v2After = projectStateForPlayer(w, 'u2');
    expect(v1After.trade!.deliveries.every((d) => d.recipient === 'player')).toBe(true);
    expect(v2After.trade!.deliveries.every((d) => d.recipient === 'player')).toBe(true);
    expect(v1After.trade!.deliveries.length).toBe(1);
    expect(v2After.trade!.deliveries.length).toBe(1);

    // Deliveries complete after cross-zone or same-zone travel
    tickMultiplayerWorld(w, Math.ceil(MARKET_TRAVEL_CROSS_ZONE_MS / 1000) + 5);
    expect(w.state.trade!.deliveries.length).toBe(0);
    expect(docksOf(w.state).length).toBe(8);
  });

  it('has bots post fair listings and buy sensibly without dumping to humans', () => {
    const { s, bot, t0 } = setupMarketSolo();
    bot.resources = { food: 4000, wood: 500, stone: 500, gold: 400 };
    // Run several bot turns until it posts a listing
    for (let i = 0; i < 15 && s.trade!.listings.length === 0; i++) {
      botConsiderTrade(s, bot.owner, t0 + i * 70 * 60_000);
    }
    expect(s.trade!.listings.length).toBeGreaterThan(0);
    const l = s.trade!.listings[0];
    const band = marketPriceBand(l.offerRes, l.offerAmount, l.askRes);
    // Bot never dumps cheaply (< 90% of fair value)
    expect(l.askAmount).toBeGreaterThanOrEqual(Math.floor(band.fair * 0.90));
  });
});


import {
  setDockTariff, dockInZone, DOCK_UNHELD_FEE_PCT, DOCK_DEFAULT_TARIFF_PCT,
  startMarch, recallStronghold, strongholdById, zoneAt, tick,
} from '../src/game/sim/engine';
import { sendAllyResources, ALLY_RESOURCE_GIFT } from '../src/game/sim/scout';

describe('Docks: cross-zone routing, tariffs, capture, allied aid and MP leader validation', () => {
  it('places 8 fixed Docks (1 per outer zone), routes cross-zone trades through Docks, and pays held tariff to alliance treasury', () => {
    const t0 = 1_700_000_000_000;
    const s = newGame(t0, 202);
    expect(docksOf(s).length).toBe(8);
    for (let z = 0; z < 13; z++) {
      const dk = dockInZone(s, z);
      if (z < 8) {
        expect(dk).toBeTruthy();
        expect(zoneAt(dk!.x, dk!.y)).toBe(z);
      } else expect(dk).toBeUndefined();
    }

    const p = s.towns[0];
    p.buildings.castle = 6; p.buildings.marketplace = 5; p.buildings.warehouse = 5; p.buildings.embassy = 1;
    p.resources = { food: 3000, wood: 3000, stone: 3000, gold: 2000 };
    expect(createAlliance(s, 'Sea Guild', 'SEA', t0)).toBeNull();
    bootstrapTerritory(s, t0);

    // Pick a bot in a DIFFERENT zone from the player
    const myZone = zoneAt(p.x, p.y);
    const bot = s.towns.find((t) => t.owner !== 'player' && zoneAt(t.x, t.y) !== myZone)!;
    expect(bot).toBeTruthy();
    const botZone = zoneAt(bot.x, bot.y);
    bot.buildings.castle = 6; bot.buildings.marketplace = 5; bot.buildings.warehouse = 5;
    bot.resources = { food: 3000, wood: 3000, stone: 3000, gold: 2000 };

    // 1. Unheld Dock charges default unheld fee (3%) that goes nowhere
    const botDock = dockInZone(s, botZone)!;
    expect(botDock.owner).toBeNull();
    expect(postMarketListing(s, 'player', 'wood', 400, 'stone', 330, t0)).toBeNull();
    const l1 = s.trade!.listings[0];
    const prev1 = previewMarketPurchase(s, bot.owner, l1);
    expect(prev1.crossZone).toBe(true);
    expect(prev1.dock?.id).toBe(botDock.id);
    expect(prev1.dockTariffPct).toBe(DOCK_UNHELD_FEE_PCT);
    expect(buyMarketListing(s, bot.owner, l1.id, t0)).toBeNull();
    expect(botDock.tariffTotal.wood).toBe(0); // unheld goes nowhere
    expect(botDock.recentVolume).toBe(400);

    // 2. Player alliance captures botDock and sets tariff to 8% -> tariff goes into alliance treasury
    botDock.owner = 'player';
    connectHoldings(s, 'player', [botDock]);
    expect(setDockTariff(s, 'player', botDock.id, 11, t0)).toMatch(/between 0% and 10%/);
    expect(setDockTariff(s, 'player', botDock.id, 8, t0)).toBeNull();
    expect(botDock.tariffPct).toBe(8);

    const tresBefore = allianceTerritory(s, 'player')!.treasury.wood;
    expect(postMarketListing(s, 'player', 'wood', 500, 'stone', 415, t0)).toBeNull();
    const l2 = s.trade!.listings[0];
    const prev2 = previewMarketPurchase(s, bot.owner, l2);
    expect(prev2.dockTariffPct).toBe(8);
    expect(prev2.dockTariff).toBe(Math.floor(500 * 0.08));
    expect(buyMarketListing(s, bot.owner, l2.id, t0)).toBeNull();
    const tresAfter = allianceTerritory(s, 'player')!.treasury.wood;
    expect(tresAfter - tresBefore).toBe(prev2.dockTariff);
    expect(botDock.tariffTotal.wood).toBe(prev2.dockTariff);

    // 3. Cross-zone allied resource sending routes through Dock and pays tariff
    s.alliance!.members.push(bot.owner);
    const allyWoodBefore = bot.resources.wood;
    const tresBeforeAid = allianceTerritory(s, 'player')!.treasury.wood;
    expect(sendAllyResources(s, bot.owner, t0)).toBeNull();
    const expectedFee = Math.floor(ALLY_RESOURCE_GIFT * 0.08);
    expect(bot.resources.wood - allyWoodBefore).toBe(ALLY_RESOURCE_GIFT - expectedFee);
    expect(allianceTerritory(s, 'player')!.treasury.wood - tresBeforeAid).toBe(expectedFee);
  });

  it('allows capturing a Dock and recalling its garrison using the stronghold flow', () => {
    const t0 = 1_700_000_000_000;
    const s = newGame(t0, 303);
    const p = s.towns[0];
    p.troops = { militia: 400, spearman: 200, archer: 200, cavalry: 100 };
    const dk = dockInZone(s, zoneAt(p.x, p.y))!;
    expect(strongholdById(s, dk.id)?.kind).toBe('dock');

    expect(territoryAssaultBlock(s, 'player', dk.id)).toBeNull(); // anyone in the same zone may attack a Dock
    p.buildings.castle = 10; p.buildings.embassy = 10;
    expect(createAlliance(s, 'Sea Guild', 'SEA', t0)).toBeNull();
    bootstrapTerritory(s, t0);
    const ts = territoryState(s);
    let al = ts.alliances.find((a) => a.allianceKey === 'player');
    if (!al) { al = { allianceKey: 'player', treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: t0, breaches: [] }; ts.alliances.push(al); }
    const fort = previewStructure('player', 'fortress', p.x + 100, p.y);
    fort.id = 'af_dock_test';
    al.structures = [fort];
    if (Math.hypot(fort.x - dk.x, fort.y - dk.y) > FORTRESS_RADIUS + TARGET_ATTACH_RANGE) {
      expect(territoryAssaultBlock(s, 'player', dk.id)).toBeNull();
    }
    fort.x = dk.x; fort.y = dk.y; fort.zone = dk.zoneId;
    expect(startMarch(s, 'player', { kind: 'capture', targetId: dk.id, troops: { militia: 300, spearman: 150, archer: 150 }, heroId: null }, t0)).toBeNull();
    const march = s.marches.find((m) => m.targetId === dk.id)!;
    march.departAt = t0;
    march.arriveAt = t0 + 1_000;
    tick(s, t0 + 1_500);
    expect(dk.owner).toBe('player');
    expect(dk.tariffPct).toBe(DOCK_DEFAULT_TARIFF_PCT);
    expect(recallStronghold(s, 'player', dk.id, t0 + 7_000)).toBeNull();
  });

  it('enforces leader-only Dock tariff editing in Multiplayer', () => {
    const t0 = 1_700_000_000_000;
    const w = createMultiplayerWorld(99, t0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Leader', now: t0 });
    joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Member', now: t0 });
    humanTown(w, 'u1')!.buildings.embassy = 1;
    humanTown(w, 'u2')!.buildings.embassy = 1;
    expect(applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Harbor Lords', tag: 'HBL' }).ok).toBe(true);
    const aid = w.players['u1'].allianceId!;
    // Add u2 as non-leader member
    w.alliances.find((a) => a.id === aid)!.members.push('u2');
    w.players['u2'].allianceId = aid;

    const dk = docksOf(w.state)[0];
    dk.owner = w.players['u1'].ownerKey;

    const memAttempt = applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'dock_set_tariff', args: [dk.id, 9] });
    expect(memAttempt.ok).toBe(false);
    expect(memAttempt.error).toMatch(/leader/i);

    const leadAttempt = applyPlayerCommand(w, 'u1', { type: 'game_action', action: 'dock_set_tariff', args: [dk.id, 9] });
    expect(leadAttempt.ok).toBe(true);
    expect(dk.tariffPct).toBe(9);
  });
});


import { migrateTrade } from '../src/game/sim/engine';
import { serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld } from '../src/game/sim/multiplayer';

describe('Save migration for Marketplace and Docks', () => {
  it('adds empty market state and 8 outer Dock sites to an older Solo save without resetting progress', () => {
    const t0 = 1_700_000_000_000;
    const s = newGame(t0, 404);
    s.towns[0].buildings.castle = 9;
    s.towns[0].resources.gold = 1234;
    delete s.trade;

    expect(migrateTrade(s, t0)).toBe(true);
    expect(s.trade).toBeTruthy();
    expect(s.trade!.listings).toEqual([]);
    expect(s.trade!.deliveries).toEqual([]);
    expect(s.trade!.docks.length).toBe(8);
    expect(s.towns[0].buildings.castle).toBe(9);
    expect(s.towns[0].resources.gold).toBe(1234);
    // Idempotent second run
    expect(migrateTrade(s, t0)).toBe(false);
  });

  it('migrates an older Multiplayer world snapshot cleanly without resetting players or alliances', () => {
    const t0 = 1_700_000_000_000;
    const w = createMultiplayerWorld(505, t0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Veteran', now: t0 });
    humanTown(w, 'u1')!.buildings.castle = 7;
    delete w.state.trade;

    const json = serializeMultiplayerWorld(w);
    const restored = deserializeMultiplayerWorld(json);
    migrateMultiplayerWorld(restored, t0);

    expect(restored.state.trade).toBeTruthy();
    expect(restored.state.trade!.listings).toEqual([]);
    expect(restored.state.trade!.docks.length).toBe(8);
    expect(humanTown(restored, 'u1')!.buildings.castle).toBe(7);
  });
});

import { INCOME_FORTRESS, INCOME_WATCHPOST } from '../src/game/sim/territory';
import { giveAlliance, connectHoldings } from './rulesFixture';
