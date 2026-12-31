import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as E from '../src/game/sim/engine';
import { TRADE_CARAVAN_SPEED, TRADE_WATER_TIME_FACTOR } from '../src/game/sim/tradeRoutes';
import { ZONES, zoneAt, zoneCenter } from '../src/game/sim/kingdom';
import { MarketplaceBoard } from '../src/ui/MarketplaceBoard';
import { dur } from '../src/ui/format';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, tickMultiplayerWorld, humanTown } from '../src/game/sim/multiplayer';
import { marketRate, marketReceive, tradeResources } from '../src/game/sim/city';

const NOW = 1_700_000_000_000;

function setup() {
  const s = E.newGame(NOW, 101);
  const seller = s.towns.find((t) => t.owner !== 'player')!;
  const buyer = E.playerTown(s);
  for (const t of [seller, buyer]) {
    t.buildings.castle = 6; t.buildings.marketplace = 1; t.buildings.warehouse = 10;
    t.resources = { food: 1000, wood: 1000, stone: 1000, gold: 1000 };
  }
  s.trade!.listings = [];
  for (const g of s.kingdom!.gates) g.owner = null;
  return { s, seller, buyer };
}

function giveAlliance(s: ReturnType<typeof setup>['s'], owner: string) {
  s.kingdom!.aiAlliances.push({ id: 'trade_' + owner, name: 'Trade ' + owner, tag: 'TRD', members: [owner], organic: true });
}

function place(t: { x: number; y: number }, p: { x: number; y: number }) { t.x = p.x; t.y = p.y; }

function list(s: E.GameState | any, seller: string, offer: E.ResKey = 'wood', amount = 600, ask: E.ResKey = 'food', askAmount?: number) {
  const sellerTown = s.towns.find((t: any) => t.owner === seller);
  if (sellerTown && amount > E.marketMaxPerTrade(sellerTown.buildings.marketplace ?? 0)) {
    let level = 1;
    while (E.marketMaxPerTrade(level) < amount && level < 25) level++;
    sellerTown.buildings.marketplace = level;
  }
  const price = askAmount ?? E.marketPriceBand(offer, amount, ask).fair;
  expect(E.postMarketListing(s, seller, offer, amount, ask, price, NOW)).toBeNull();
  return s.trade!.listings[s.trade!.listings.length - 1] as E.MarketListing;
}

describe('Trade routes v2', () => {
  it('uses a land route and charges the held gate when land is faster', () => {
    const { s, seller, buyer } = setup();
    giveAlliance(s, seller.owner);
    const g = s.kingdom!.gates.find((x) => x.a === 4 && x.b === 10)!;
    // Find open points on opposite sides of one gate, close to it.
    let left: { x: number; y: number } | undefined, right: typeof left;
    for (let r = 10; r <= 500 && (!left || !right); r += 10) {
      for (let k = 0; k < 32; k++) {
        const p = { x: g.x + Math.cos(k * Math.PI / 16) * r, y: g.y + Math.sin(k * Math.PI / 16) * r };
        if (!left && zoneAt(p.x, p.y) === g.a) left = p;
        if (!right && zoneAt(p.x, p.y) === g.b) right = p;
      }
    }
    place(seller, left!); place(buyer, right!);
    // Keep only one remote Dock so shipping requires a long detour.
    s.trade!.docks = s.trade!.docks.filter((d) => d.zoneId === 0);
    g.owner = 'player';

    const l = list(s, seller.owner);
    const p = E.previewMarketPurchase(s, 'player', l);
    expect(p.routeKind).toBe('land');
    expect(p.dock).toBeNull();
    expect(p.dockTariffPct).toBe(0);
    expect(p.dockTariff).toBe(0);
    expect(p.tariff.total).toBe(12);
    expect(p.netReceive).toBe(600 - p.marketTax - 12);
    expect(E.buyMarketListing(s, 'player', l.id, NOW)).toBeNull();
    expect(s.trade!.docks.every((d) => d.tariffLog.length === 0)).toBe(true);
    expect(s.trade!.deliveries.every((d) => !d.viaDockId)).toBe(true);
  });

  it('chooses faster sea routes for most cross-zone trades and charges only the used Dock', () => {
    const { s, seller, buyer } = setup();
    for (const g of s.kingdom!.gates) g.owner = seller.owner;
    let sea = 0, total = 0;
    for (const a of ZONES) for (const b of ZONES) {
      if (a.id === b.id) continue;
      place(seller, zoneCenter(a.id)); place(buyer, zoneCenter(b.id));
      const r = E.computeTradeRoute(s, seller.owner, 'player', a.id, b.id);
      total++;
      if (r.kind === 'sea') {
        sea++;
        expect(E.zoneById(r.dock!.zoneId).ring).toBe('outer');
      }
    }
    expect(sea).toBeGreaterThan(total / 2);

    place(seller, zoneCenter(4)); place(buyer, zoneCenter(0));
    const l = list(s, seller.owner);
    const p = E.previewMarketPurchase(s, 'player', l);
    expect(p.routeKind).toBe('sea');
    expect(p.dock).not.toBeNull();
    expect(p.dockTariffPct).toBe(3);
    expect(p.dockTariff).toBe(18);

    const d = p.dock!;
    d.owner = seller.owner; d.tariffPct = 10;
    expect(E.previewMarketPurchase(s, 'player', l).dockTariff).toBe(60);
    expect(E.buyMarketListing(s, 'player', l.id, NOW)).toBeNull();
    expect(d.tariffLog).toHaveLength(1);
    expect(s.trade!.docks.filter((x) => x.tariffLog.length > 0)).toHaveLength(1);
  });

  it('delivers by land through gates closed to armies, whatever their ownership', () => {
    const { s, seller, buyer } = setup();
    place(seller, zoneCenter(4)); place(buyer, zoneCenter(10));
    const l = list(s, seller.owner);
    s.trade!.docks = [];
    const neutral = E.previewMarketPurchase(s, 'player', l);
    expect(neutral.routeKind).toBe('land');
    expect(neutral.gates.length).toBeGreaterThan(0);
    expect(neutral.tariff.totalPct).toBe(0);
    expect(neutral.netReceive).toBe(600 - neutral.marketTax);

    for (const g of s.kingdom!.gates) g.owner = 'player';
    const owned = E.previewMarketPurchase(s, 'player', l);
    expect(owned.routeKind).toBe('land');
    expect(owned.dockTariffPct).toBe(0);

    const other = s.towns.find((t) => t.owner !== 'player' && t.owner !== seller.owner && !E.heldBySameAlliance(s, t.owner, 'player') && !E.heldBySameAlliance(s, t.owner, seller.owner))!;
    for (const g of s.kingdom!.gates) g.owner = other.owner;
    const closed = E.previewMarketPurchase(s, 'player', l);
    expect(closed.routeKind).toBe('land');
    expect(closed.gates.map((g) => g.id)).toEqual(neutral.gates.map((g) => g.id));
    expect(closed.travelMs).toBe(neutral.travelMs);
    expect(E.buyMarketListing(s, 'player', l.id, NOW)).toBeNull();
    const before = buyer.resources.wood;
    E.processTrade(s, NOW + closed.travelMs);
    expect(buyer.resources.wood).toBe(before + closed.netReceive);
  });

  it('travels at three times march speed on land and 50% faster on water', () => {
    const { s } = setup();
    expect(TRADE_CARAVAN_SPEED).toBeCloseTo(3 * E.marchSpeed(s, 'player', { scoutRider: 1 }, undefined));
    expect(TRADE_WATER_TIME_FACTOR).toBeCloseTo(2 / 3);
  });

  it('shows the same ETA and route before purchase as the actual delivery', () => {
    const { s, seller, buyer } = setup();
    place(seller, zoneCenter(4)); place(buyer, zoneCenter(0));
    const l = list(s, seller.owner);
    const p = E.previewMarketPurchase(s, 'player', l);
    const html = renderToStaticMarkup(React.createElement(MarketplaceBoard, { s, now: NOW, act: () => {}, convertPanel: null }));
    expect(html).toContain(dur(p.travelMs));
    expect(html).toContain('Sea via ' + p.dock!.name);
    expect(html.replace(/<[^>]*>/g, '')).toContain('Total tariff 3%');
    expect(html.replace(/<[^>]*>/g, ' ')).not.toMatch(/\d+\s*(px|pixels)/);

    const post = renderToStaticMarkup(React.createElement(MarketplaceBoard, { s, now: NOW, act: () => {}, convertPanel: null, initialTab: 'post' }));
    expect(post).toContain('Estimated delivery');
    expect(post).toContain('ETA');

    expect(E.buyMarketListing(s, 'player', l.id, NOW, E.marketQuoteKey(p))).toBeNull();
    const goods = s.trade!.deliveries.find((d) => d.kind === 'buy')!;
    const payment = s.trade!.deliveries.find((d) => d.kind === 'sale')!;
    expect(goods.arriveAt - goods.departedAt).toBe(p.travelMs);
    expect(payment.arriveAt - payment.departedAt).toBe(p.paymentRoute.travelMs);
    const before = buyer.resources.wood;
    E.processTrade(s, goods.arriveAt - 1);
    expect(buyer.resources.wood).toBe(before);
    E.processTrade(s, goods.arriveAt);
    expect(buyer.resources.wood).toBe(before + p.netReceive);

    place(seller, { x: buyer.x + 100, y: buyer.y });
    if (zoneAt(seller.x, seller.y) === zoneAt(buyer.x, buyer.y)) {
      const same = list(s, seller.owner, 'wood', 100);
      const q = E.previewMarketPurchase(s, 'player', same);
      expect(q.routeKind).toBe('land');
      expect(q.travelMs).toBeGreaterThanOrEqual(60_000);
      expect(q.travelMs).toBeLessThanOrEqual(120_000);
    }
  });

  it('converts system resources at 0.5 at every building level', () => {
    const { s, buyer } = setup();
    expect(marketRate(0)).toBe(0);
    for (let level = 1; level <= 25; level++) {
      buyer.buildings.marketplace = level;
      buyer.resources.wood = 1000; buyer.resources.food = 0;
      expect(marketRate(level)).toBe(0.5);
      expect(marketReceive(level, 600)).toBe(300);
      expect(tradeResources(s, 'wood', 'food', 600, NOW)).toBeNull();
      expect(buyer.resources.food).toBe(300);
      expect(buyer.resources.wood).toBe(400);
    }
    buyer.resources.wood = 1000; buyer.resources.food = 0;
    expect(tradeResources(s, 'wood', 'food', 600, NOW, true)).toMatch(/no longer available/);
    expect(buyer.resources.food).toBe(0);
    expect(buyer.resources.wood).toBe(1000);
  });

  it('makes every allowed player trade beat the system rate at worst-case tax and tariff', () => {
    const { s, seller, buyer } = setup();
    place(seller, zoneCenter(4)); place(buyer, zoneCenter(0));
    for (const d of s.trade!.docks) { d.owner = seller.owner; d.tariffPct = 10; }
    let worst = Infinity;
    for (const offer of E.TRADE_RES_KEYS) for (const ask of E.TRADE_RES_KEYS) {
      if (offer === ask) continue;
      for (const amount of [50, 51, 100, 200, 600, 1000]) {
        const band = E.marketPriceBand(offer, amount, ask);
        for (const price of [band.min, band.fair, band.max]) {
          const listing: E.MarketListing = {
            id: 'test', seller: seller.owner, sellerName: seller.name, sellerZone: 4,
            offerRes: offer, offerAmount: amount, askRes: ask, askAmount: price,
            createdAt: NOW, expiresAt: NOW + 1000,
          };
          const p = E.previewMarketPurchase(s, 'player', listing);
          expect(p.marketTaxPct).toBe(0.15);
          expect(p.dockTariffPct).toBe(10);
          const buyerRate = p.netReceive * E.MARKET_REF_VALUE[offer] / (price * E.MARKET_REF_VALUE[ask]);
          const sellerRate = price * E.MARKET_REF_VALUE[ask] / (amount * E.MARKET_REF_VALUE[offer]);
          worst = Math.min(worst, buyerRate, sellerRate);
        }
      }
    }
    expect(worst).toBeGreaterThan(0.57);
    expect(worst).toBeGreaterThan(0.5);

    const l = list(s, seller.owner, 'wood', 600, 'food', E.marketPriceBand('wood', 600, 'food').max);
    s.trade!.listings[0].askAmount = 2000;
    expect(E.buyMarketListing(s, 'player', l.id, NOW)).toMatch(/price band/);
  });

  it('lets bots buy player listings before using system conversion, without revealing bot behavior', () => {
    const { s, seller, buyer } = setup();
    const bot = seller;
    bot.buildings.marketplace = 5;
    const cap = E.storageCap(bot);
    bot.resources = { food: 0, wood: Math.floor(cap * 0.8), stone: Math.floor(cap * 0.4), gold: Math.floor(cap * 0.4) };
    buyer.resources.food = 1000;
    const l = list(s, 'player', 'food', 200, 'wood', 200);
    const reports = s.reports.length;
    E.botConsiderTrade(s, bot.owner, NOW);
    expect(s.trade!.listings.some((x) => x.id === l.id)).toBe(false);
    expect(s.trade!.history[0].buyer).toBe(bot.owner);
    expect(s.reports.length).toBe(reports);
  });

  it('validates confirmed routes and rates on the Multiplayer server', () => {
    const w = createMultiplayerWorld(88, NOW);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Seller', now: NOW });
    joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Buyer', now: NOW });
    const t1 = humanTown(w, 'u1')!, t2 = humanTown(w, 'u2')!;
    for (const t of [t1, t2]) {
      t.buildings.castle = 6; t.buildings.marketplace = 5; t.buildings.warehouse = 10;
      t.resources = { food: 1000, wood: 1000, stone: 1000, gold: 1000 };
    }
    place(t1, zoneCenter(4)); place(t2, zoneCenter(0));
    expect(applyPlayerCommand(w, 'u1', { type: 'game_action', action: 'market_post', args: ['wood', 600, 'food', 600] }).ok).toBe(true);
    const view = projectStateForPlayer(w, 'u2');
    const l = view.trade!.listings[0];
    const p = E.previewMarketPurchase(view, 'player', l);
    expect(p.routeKind).toBe('sea');

    const d = w.state.trade!.docks.find((x) => x.id === p.dock!.id)!;
    d.owner = w.players['u1'].ownerKey; d.tariffPct = 9;
    const stale = applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'market_buy', args: [l.id, E.marketQuoteKey(p)] });
    expect(stale.ok).toBe(false);
    expect(w.state.trade!.listings).toHaveLength(1);

    const current = E.previewMarketPurchase(projectStateForPlayer(w, 'u2'), 'player', l);
    expect(applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'market_buy', args: [l.id, E.marketQuoteKey(current)] }).ok).toBe(true);
    const delivery = w.state.trade!.deliveries.find((x) => x.kind === 'buy')!;
    expect(delivery.arriveAt - delivery.departedAt).toBe(current.travelMs);
    expect(delivery.dockTariffPaid).toBe(current.dockTariff);
    tickMultiplayerWorld(w, Math.ceil(current.travelMs / 1000) + 5);
    expect(w.state.trade!.deliveries).toHaveLength(0);

    expect(applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'trade', args: ['wood', 'food', 100, false] }).ok).toBe(true);
  });
});
