import { describe, it, expect } from 'vitest';
import * as E from '../src/game/sim/engine';
import { BUILDINGS } from '../src/game/config/buildings';
import { loadGame, serialize, SAVE_KEY } from '../src/game/save/save';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, humanTown, serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld } from '../src/game/sim/multiplayer';

const NOW = 1_700_000_000_000;

function setup() {
  const s = E.newGame(NOW, 101);
  const p = E.playerTown(s);
  const bot = s.towns.find((t) => t.owner !== 'player')!;
  for (const t of [p, bot]) {
    t.buildings.castle = 25; t.buildings.marketplace = 1; t.buildings.warehouse = 25;
    t.resources = { food: 1000, wood: 1000, stone: 1000, gold: 1000 };
  }
  s.trade!.listings = [];
  return { s, p, bot };
}

describe('Marketplace upgrade progression', () => {
  it('sets every level to the requested tax, ending at 3% on the maximum level 25', () => {
    expect(BUILDINGS.marketplace.maxLevel).toBe(25);
    for (let l = 1; l <= 25; l++) {
      expect(E.marketTaxRate(l)).toBeCloseTo((15 - (l - 1) * 0.5) / 100, 10);
      expect(E.marketMaxPerTrade(l)).toBeLessThanOrEqual(E.dailyTradeLimit(l));
      if (l > 1) {
        expect(E.marketMaxPerTrade(l)).toBeGreaterThan(E.marketMaxPerTrade(l - 1));
        expect(E.dailyTradeLimit(l)).toBeGreaterThan(E.dailyTradeLimit(l - 1));
        expect(E.maxOpenListings(l)).toBeGreaterThanOrEqual(E.maxOpenListings(l - 1));
      }
    }
    expect(E.marketTaxRate(25)).toBe(0.03);
    expect(E.marketTaxRate(26)).toBe(0.025);
    expect(E.marketTaxRate(40)).toBe(0.025);
    expect(BUILDINGS.marketplace.desc).not.toMatch(/55%/);
  });

  it('applies the same listing limits and burned tax to players and bots', () => {
    for (const who of ['player', 'bot']) {
      const { s, p, bot } = setup();
      const seller = who === 'player' ? p : bot;
      const buyer = who === 'player' ? bot : p;
      for (const level of [1, 10, 25]) {
        seller.buildings.marketplace = level;
        const max = E.marketMaxPerTrade(level);
        s.trade!.listings = [];
        s.trade!.dailyVolume = {};
        seller.resources.wood = max + 1;
        expect(E.postMarketListing(s, seller.owner, 'wood', max + 1, 'food', max + 1, NOW)).toMatch(/at most/);
        expect(seller.resources.wood).toBe(max + 1);
        expect(E.postMarketListing(s, seller.owner, 'wood', max, 'food', max, NOW)).toBeNull();
        expect(seller.resources.wood).toBe(1);
      }

      s.trade!.listings = [];
      s.trade!.dailyVolume = {};
      seller.buildings.marketplace = 1;
      seller.resources.wood = 400;
      buyer.resources = { food: 1000, wood: 0, stone: 0, gold: 0 };
      Object.assign(buyer, { x: seller.x, y: seller.y });
      expect(E.postMarketListing(s, seller.owner, 'wood', 400, 'food', 400, NOW)).toBeNull();
      const q = E.previewMarketPurchase(s, buyer.owner, s.trade!.listings[0]);
      expect(q.marketTax).toBe(60);
      expect(q.netReceive).toBe(340);
      expect(E.buyMarketListing(s, buyer.owner, s.trade!.listings[0].id, NOW)).toBeNull();
      E.processTrade(s, NOW + 10 * 60_000);
      expect(buyer.resources.wood).toBe(340);
      expect(seller.resources.food).toBe(1400);
    }
  });

  it('lets bots post listings within their own Marketplace limit', () => {
    const { s, bot } = setup();
    let posted = 0;
    for (let i = 0; i < 100; i++) {
      const cap = E.storageCap(bot);
      bot.resources = { food: 0, wood: cap, stone: 0, gold: 0 };
      bot.buildings.marketplace = i % 2 ? 1 : 25;
      s.trade!.listings = [];
      s.trade!.deliveries = [];
      s.trade!.dailyVolume = {};
      E.botConsiderTrade(s, bot.owner, NOW + i * 4 * 60 * 60_000);
      for (const l of s.trade!.listings) {
        posted++;
        expect(l.offerAmount).toBeLessThanOrEqual(E.marketMaxPerTrade(bot.buildings.marketplace));
      }
    }
    expect(posted).toBeGreaterThan(0);
  });

  it('beats the system exchange at every level, including both price-band edges and maximum tariffs', () => {
    const { s, p, bot } = setup();
    for (const d of s.trade!.docks) { d.owner = bot.owner; d.tariffPct = 10; }
    for (const g of s.kingdom!.gates) {
      g.owner = 'player';
      E.setGateTariff(s, 'player', g.id, 5);
    }
    for (const level of [1, 10, 25]) {
      p.buildings.marketplace = level;
      let worst = Infinity;
      for (const [a, b] of [[0, 3], [4, 0], [0, 0]]) {
        Object.assign(bot, { x: E.zoneCenter(a).x, y: E.zoneCenter(a).y });
        Object.assign(p, { x: E.zoneCenter(b).x, y: E.zoneCenter(b).y });
        const route = E.computeTradeRoute(s, bot.owner, 'player', a, b);
        const maxTariffRoute = {
          ...route, kind: 'land' as const, dock: null,
          gates: s.kingdom!.gates.slice(0, 4).map((g) => ({ id: g.id, name: g.name, owner: g.owner })),
        };
        for (const offer of E.TRADE_RES_KEYS) for (const ask of E.TRADE_RES_KEYS) {
          if (offer === ask) continue;
          for (const amount of [50, 51, 53, 67, 100, 250, 500, E.marketMaxPerTrade(level)]) {
            const band = E.marketPriceBand(offer, amount, ask);
            for (const price of [band.min, band.fair, band.max]) {
              const l = { id: 'x', seller: bot.owner, sellerName: bot.name, sellerZone: a, offerRes: offer, offerAmount: amount, askRes: ask, askAmount: price, createdAt: NOW, expiresAt: NOW + 1000 };
              const q = E.previewMarketPurchase(s, 'player', l);
              const tariff = E.routeGateTariff(s, maxTariffRoute, amount);
              expect(tariff.totalPct).toBe(15);
              const cappedNet = amount - q.marketTax - tariff.total;
              const offerValue = amount * E.MARKET_REF_VALUE[offer];
              const askValue = price * E.MARKET_REF_VALUE[ask];
              worst = Math.min(worst,
                q.netReceive * E.MARKET_REF_VALUE[offer] / askValue,
                cappedNet * E.MARKET_REF_VALUE[offer] / askValue,
                askValue / offerValue);
            }
          }
        }
      }
      expect(worst).toBeGreaterThan(0.5);
    }
  });

  it('enforces limits on the Multiplayer server and preserves legacy listings in both modes', () => {
    const { s, p, bot } = setup();
    s.city!.freeTradeAt = NOW - 1000;
    const legacy: E.MarketListing = {
      id: 'legacy', seller: bot.owner, sellerName: bot.name, sellerZone: E.zoneAt(bot.x, bot.y),
      offerRes: 'wood', offerAmount: 900, askRes: 'food', askAmount: 900,
      createdAt: NOW, expiresAt: NOW + E.MARKET_LISTING_TTL_MS,
    };
    s.trade!.listings.push({ ...legacy });
    const data = new Map([[SAVE_KEY, serialize(s)]]);
    const loaded = loadGame({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } }, NOW).state;
    expect(loaded.trade!.listings).toEqual([legacy]);
    expect(loaded.city?.freeTradeAt).toBeUndefined();
    expect(E.playerTown(loaded).buildings.marketplace).toBe(p.buildings.marketplace);
    expect(E.buyMarketListing(s, 'player', legacy.id, NOW)).toBeNull();

    const w = createMultiplayerWorld(77, NOW);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Seller', now: NOW });
    joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Buyer', now: NOW });
    for (const u of ['u1', 'u2']) {
      const t = humanTown(w, u)!;
      t.buildings.castle = 25; t.buildings.marketplace = 1; t.buildings.warehouse = 25;
      t.resources = { food: 3000, wood: 3000, stone: 3000, gold: 3000 };
    }
    const post = (n: number) => applyPlayerCommand(w, 'u1', { type: 'game_action', action: 'market_post', args: ['wood', n, 'food', n] });
    const rejected = post(501);
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toMatch(/at most 500/);
    expect(post(500).ok).toBe(true);
    humanTown(w, 'u1')!.buildings.marketplace = 10;
    humanTown(w, 'u1')!.resources.wood = 10000;
    expect(post(4000).ok).toBe(true);
    expect(post(4001).ok).toBe(false);

    const before = structuredClone(w.state.trade!.listings);
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(restored, NOW);
    expect(restored.state.trade!.listings).toEqual(before);
    const buy = applyPlayerCommand(restored, 'u2', { type: 'game_action', action: 'market_buy', args: [before[0].id] });
    expect(buy.ok).toBe(true);
    expect(restored.state.trade!.deliveries.find((d) => d.kind === 'buy')?.marketTaxPaid).toBe(75);
    const old = applyPlayerCommand(restored, 'u2', { type: 'game_action', action: 'trade', args: ['food', 'wood', 100, true] });
    expect(old.ok).toBe(false);
  });
});
