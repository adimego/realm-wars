import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as E from '../src/game/sim/engine';
import type { GameState, Res } from '../src/game/sim/types';
import { ZONES, zoneAt, zoneCenter, reachableZones } from '../src/game/sim/kingdom';
import { sendAllyResources, ALLY_RESOURCE_GIFT } from '../src/game/sim/scout';
import { MarketplaceBoard } from '../src/ui/MarketplaceBoard';
import { TradeRouteInfo } from '../src/ui/TradeRouteInfo';
import { GateTariffControl } from '../src/ui/GateTariffControl';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, humanTown } from '../src/game/sim/multiplayer';

const NOW = 1_700_000_000_000;

function treasury(s: GameState, key: string) {
  const ts = E.territoryState(s);
  let a = ts.alliances.find((x) => x.allianceKey === key);
  if (!a) {
    a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: NOW, breaches: [] };
    ts.alliances.push(a);
  }
  return a.treasury;
}

function setup() {
  const s = E.newGame(NOW, 101);
  const seller = s.towns.find((t) => t.owner !== 'player')!;
  const buyer = E.playerTown(s);
  for (const t of [seller, buyer]) {
    t.buildings.castle = 6; t.buildings.marketplace = 1; t.buildings.warehouse = 10; t.buildings.embassy = 1;
    t.resources = { food: 3000, wood: 3000, stone: 3000, gold: 3000 };
  }
  s.trade!.listings = [];
  for (const g of s.kingdom!.gates) g.owner = null;
  // A three-gate land route that is faster than shipping through the existing Docks.
  s.trade!.docks = E.newGame(NOW, 101).trade!.docks;
  const best = { a: 0, b: 9 };
  Object.assign(seller, { x: zoneCenter(best.a).x, y: zoneCenter(best.a).y });
  Object.assign(buyer, { x: zoneCenter(best.b).x, y: zoneCenter(best.b).y });
  const route = E.computeTradeRoute(s, seller.owner, 'player', best.a, best.b);
  const gates = route.gates.map((g) => E.gateById(s, g.id)!);
  // The seller can post these larger trade fixtures; the buyer keeps the lowest Marketplace level.
  seller.buildings.marketplace = 5;
  return { s, seller, buyer, gates };
}

function listing(s: GameState, seller: string, offer: keyof Res = 'wood', amount = 1000, ask: keyof Res = 'stone', price?: number) {
  const t = s.towns.find((x) => x.owner === seller)!;
  return {
    id: 'test', seller, sellerName: t.name, sellerZone: zoneAt(t.x, t.y),
    offerRes: offer, offerAmount: amount, askRes: ask,
    askAmount: price ?? E.marketPriceBand(offer, amount, ask).fair,
    createdAt: NOW, expiresAt: NOW + 10_000_000,
  } as E.MarketListing;
}

describe('Trade through gates and gate tariffs', () => {
  it('lets every trade and allied aid delivery cross closed gates without opening them to armies', () => {
    const { s, seller, buyer, gates } = setup();
    expect(gates.length).toBeGreaterThan(1);
    for (const g of gates) g.owner = null;

    expect(E.postMarketListing(s, seller.owner, 'wood', 600, 'stone', E.marketPriceBand('wood', 600, 'stone').fair, NOW)).toBeNull();
    const l = s.trade!.listings[0];
    const p = E.previewMarketPurchase(s, 'player', l);
    expect(p.routeKind).toBe('land');
    expect(p.tariff.total).toBe(0);
    expect(E.buyMarketListing(s, 'player', l.id, NOW)).toBeNull();
    const before = buyer.resources.wood;
    E.processTrade(s, NOW + 10 * 60_000);
    expect(buyer.resources.wood).toBe(before + p.netReceive);

    const other = s.towns.find((t) => t.owner !== 'player' && t.owner !== seller.owner)!;
    for (const g of s.kingdom!.gates) g.owner = other.owner;
    E.createAlliance(s, 'Trade Guild', 'TRD', NOW);
    s.alliance!.members.push(seller.owner);
    const allyBefore = seller.resources.wood;
    const q = E.routeGateTariff(s, E.computeTradeRoute(s, 'player', seller.owner, zoneAt(buyer.x, buyer.y), zoneAt(seller.x, seller.y)), ALLY_RESOURCE_GIFT);
    expect(q.total).toBeGreaterThan(0);
    expect(sendAllyResources(s, seller.owner, NOW)).toBeNull();
    expect(seller.resources.wood - allyBefore).toBe(ALLY_RESOURCE_GIFT - q.total);
    expect(s.marches).toHaveLength(0);
    expect(reachableZones(s, 'player', zoneAt(buyer.x, buyer.y)).has(zoneAt(seller.x, seller.y))).toBe(false);

    // Every pair of zones has a deliverable route, even with no Docks.
    s.trade!.docks = [];
    for (const a of ZONES) for (const b of ZONES) {
      Object.assign(seller, { x: zoneCenter(a.id).x, y: zoneCenter(a.id).y });
      Object.assign(buyer, { x: zoneCenter(b.id).x, y: zoneCenter(b.id).y });
      const r = E.computeTradeRoute(s, seller.owner, 'player', a.id, b.id);
      expect(r.kind).toBe('land');
      if (a.id !== b.id) expect(r.gates.length).toBeGreaterThan(0);
      else expect(r.gates).toHaveLength(0);
    }
  });

  it('defaults to 2%, allows the leader to set 0–5%, and resets for a new holder', () => {
    const { s, seller, gates } = setup();
    const g = gates[0];
    expect(E.effectiveGateTariffPct(s, g)).toBe(0);
    expect(E.setGateTariff(s, 'player', g.id, 1)).toMatch(/not held/);
    g.owner = 'player';
    expect(E.effectiveGateTariffPct(s, g)).toBe(2);
    for (const bad of [-1, 6, 1.5, NaN]) expect(E.setGateTariff(s, 'player', g.id, bad)).toMatch(/0% to 5%/);
    for (const ok of [0, 5, 3]) {
      expect(E.setGateTariff(s, 'player', g.id, ok)).toBeNull();
      expect(E.effectiveGateTariffPct(s, g)).toBe(ok);
    }
    expect(E.setGateTariff(s, seller.owner, g.id, 1)).not.toBeNull();
    E.migrateTrade(s, NOW);
    expect(E.effectiveGateTariffPct(s, g)).toBe(3);

    g.owner = null;
    expect(E.effectiveGateTariffPct(s, g)).toBe(0);
    g.owner = 'player';
    g.capturedAt = NOW + 1;
    expect(E.effectiveGateTariffPct(s, g)).toBe(2);

    const html = renderToStaticMarkup(React.createElement(GateTariffControl, { s, gateId: g.id, act: () => {} }));
    expect(html).toContain('Trade tariff');
    expect(html).toContain('5%');
  });

  it('collects each held gate tariff into its holder treasury and leaves unheld gates free', () => {
    const { s, seller, buyer, gates } = setup();
    const other = s.towns.find((t) => t.owner !== 'player' && t.owner !== seller.owner)!;
    // Use two paid gates so the cap does not apply.
    for (const g of s.kingdom!.gates) g.owner = null;
    gates[0].owner = 'player';
    gates[1].owner = other.owner;
    for (const b of s.bots ?? []) b.personality = 'steward';
    delete s.trade!.gateTariffs;
    const k1 = E.allianceKeyOf(s, 'player')!, k2 = E.allianceKeyOf(s, other.owner)!;
    treasury(s, k1); treasury(s, k2);
    expect(E.setGateTariff(s, 'player', gates[0].id, 3)).toBeNull();

    for (const res of ['wood', 'food'] as const) {
      s.trade!.deliveries = [];
      const ask = 'stone';
      expect(E.postMarketListing(s, seller.owner, res, 1000, ask, E.marketPriceBand(res, 1000, ask).fair, NOW)).toBeNull();
      const l = s.trade!.listings[0];
      const p = E.previewMarketPurchase(s, 'player', l);
      expect(p.tariff.charges.slice(0, 2).map((c) => c.pct)).toEqual([3, 2]);
      expect(p.tariff.totalPct).toBe(5);
      expect(p.tariff.total).toBe(50);
      const t1 = { ...treasury(s, k1) }, t2 = { ...treasury(s, k2) };
      const until = buyer.resources[res];
      expect(E.buyMarketListing(s, 'player', l.id, NOW, E.marketQuoteKey(p))).toBeNull();
      if (res === 'wood') {
        expect(treasury(s, k1).wood - t1.wood).toBe(30);
        expect(treasury(s, k2).wood - t2.wood).toBe(20);
      } else {
        expect(treasury(s, k1).gold - t1.gold).toBe(15);
        expect(treasury(s, k2).gold - t2.gold).toBe(10);
      }
      expect(p.netReceive).toBe(1000 - 150 - 50);
      E.processTrade(s, NOW + 10 * 60_000);
      expect(buyer.resources[res]).toBeGreaterThanOrEqual(until);

      const html = renderToStaticMarkup(React.createElement(TradeRouteInfo, { p, res })).replace(/<[^>]*>/g, '');
      for (const g of gates) expect(html).toContain(g.name);
      expect(html).toContain('Total tariff 5%');
    }
  });

  it('shows named gate tariffs on listings and the post screen', () => {
    const { s, seller, gates } = setup();
    for (const g of gates) g.owner = 'player';
    expect(E.postMarketListing(s, seller.owner, 'wood', 600, 'stone', E.marketPriceBand('wood', 600, 'stone').fair, NOW)).toBeNull();
    const browse = renderToStaticMarkup(React.createElement(MarketplaceBoard, { s, now: NOW, act: () => {}, convertPanel: null })).replace(/<[^>]*>/g, '');
    for (const g of gates) expect(browse).toContain(g.name + ': 2%');
    expect(browse).toContain('Total tariff ' + Math.min(15, gates.length * 2) + '%');
    const post = renderToStaticMarkup(React.createElement(MarketplaceBoard, { s, now: NOW, act: () => {}, convertPanel: null, initialTab: 'post' })).replace(/<[^>]*>/g, '');
    for (const g of gates) expect(post).toContain(g.name + ': 2%');
    expect(post).toContain('Total tariff');
    expect(post + browse).not.toMatch(/Blocked route|No open route|3% lost/);
  });

  it('caps total tariffs at 15% and keeps all player trades above the system rate', () => {
    const { s, seller, gates } = setup();
    for (const g of gates) g.owner = 'player';
    for (const g of gates) expect(E.setGateTariff(s, 'player', g.id, 5)).toBeNull();

    let worstBuyer = Infinity, worstSeller = Infinity;
    s.trade!.docks = [];
    for (const mode of ['land', 'sea'] as const) {
      if (mode === 'sea') {
        Object.assign(seller, { x: zoneCenter(4).x, y: zoneCenter(4).y });
        Object.assign(E.playerTown(s), { x: zoneCenter(0).x, y: zoneCenter(0).y });
        const fresh = E.newGame(NOW, 101);
        s.trade!.docks = fresh.trade!.docks.map((d) => ({ ...d, owner: 'player', tariffPct: 10 }));
      }
      for (const offer of E.TRADE_RES_KEYS) for (const ask of E.TRADE_RES_KEYS) {
        if (offer === ask) continue;
        for (const amount of [50, 51, 75, 100, 200, 600, 1000, 10000]) {
          const band = E.marketPriceBand(offer, amount, ask);
          for (const price of [band.min, band.fair, band.max]) {
            const p = E.previewMarketPurchase(s, 'player', listing(s, seller.owner, offer, amount, ask, price));
            expect(p.marketTaxPct).toBe(0.15);
            expect(p.tariff.totalPct).toBeLessThanOrEqual(15);
            expect(p.tariff.charges.reduce((n, c) => n + c.amount, 0)).toBe(p.tariff.total);
            if (mode === 'sea') expect(p.dockTariffPct).toBe(10);
            worstBuyer = Math.min(worstBuyer, p.netReceive * E.MARKET_REF_VALUE[offer] / (price * E.MARKET_REF_VALUE[ask]));
            worstSeller = Math.min(worstSeller, price * E.MARKET_REF_VALUE[ask] / (amount * E.MARKET_REF_VALUE[offer]));
          }
        }
      }
    }
    const full = E.routeGateTariff(s, {
      ...E.computeTradeRoute(s, seller.owner, 'player', 0, 0),
      kind: 'land', dock: null,
      gates: [0, 1, 2, 3].map((i) => {
        const g = s.kingdom!.gates[i];
        g.owner = 'player';
        E.setGateTariff(s, 'player', g.id, 5);
        return { id: g.id, name: g.name, owner: g.owner };
      }),
    }, 1000);
    expect(full.totalPct).toBe(15);
    expect(full.total).toBe(150);
    expect(full.capped).toBe(true);
    expect(worstBuyer).toBeGreaterThan(0.5);
    expect(worstSeller).toBeGreaterThan(0.5);
  });

  it('lets bots set moderate tariffs silently and preserves saved choices', () => {
    const { s } = setup();
    const bot = s.bots!.find((b) => b.id !== 'player')!;
    bot.personality = 'raider';
    const g = s.kingdom!.gates[0];
    g.owner = bot.id;
    g.capturedAt = NOW;
    delete s.trade!.gateTariffs;
    const reports = s.reports.length;
    E.updateBotGateTariffs(s);
    expect(s.trade!.gateTariffs![g.id]).toBeDefined();
    const value = E.effectiveGateTariffPct(s, g);
    expect(value).toBeGreaterThanOrEqual(1);
    expect(value).toBeLessThanOrEqual(4);
    expect(s.reports.length).toBe(reports);
    E.processTrade(s, NOW);
    expect(E.effectiveGateTariffPct(s, g)).toBe(value);
  });

  it('enforces leader-only gate tariffs on the Multiplayer server', () => {
    const w = createMultiplayerWorld(99, NOW);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Leader', now: NOW });
    joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Member', now: NOW });
    joinMultiplayerWorld(w, { userId: 'u3', lordName: 'Outsider', now: NOW });
    humanTown(w, 'u1')!.buildings.embassy = 1;
    humanTown(w, 'u2')!.buildings.embassy = 1;
    expect(applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Gate Lords', tag: 'GAT' }).ok).toBe(true);
    const aid = w.players['u1'].allianceId!;
    w.alliances.find((a) => a.id === aid)!.members.push('u2');
    w.players['u2'].allianceId = aid;
    const g = w.state.kingdom!.gates[0];
    g.owner = w.players['u1'].ownerKey;
    const set = (u: string, pct: number) => applyPlayerCommand(w, u, { type: 'game_action', action: 'gate_set_tariff', args: [g.id, pct] });

    const member = set('u2', 4);
    expect(member.ok).toBe(false);
    expect(member.error).toMatch(/leader/i);
    expect(set('u3', 4).ok).toBe(false);
    expect(set('u1', 6).ok).toBe(false);
    expect(set('u1', -1).ok).toBe(false);
    expect(set('u1', 0).ok).toBe(true);
    let view = projectStateForPlayer(w, 'u1');
    expect(E.effectiveGateTariffPct(view, E.gateById(view, g.id)!)).toBe(0);
    expect(set('u1', 5).ok).toBe(true);
    view = projectStateForPlayer(w, 'u3');
    expect(E.effectiveGateTariffPct(view, E.gateById(view, g.id)!)).toBe(5);
  });
});
