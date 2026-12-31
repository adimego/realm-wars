import { useState } from 'react';
import type { GameState } from '../game/sim/types';
import {
  playerTown, storageCap, zoneAt, zoneById,
  TRADE_RES_KEYS, MARKET_MIN_CASTLE, MARKET_MIN_AMOUNT,
  marketTaxRate, marketMaxPerTrade, dailyTradeLimit, dailyVolumeUsed, maxOpenListings,
  marketPriceBand, previewMarketPurchase, pendingDeliveryAmount,
  postMarketListing, buyMarketListing, cancelMarketListing, marketQuoteKey, tradeRouteLabel, dockById,
  type ResKey,
} from '../game/sim/engine';
import { TradeRouteInfo, ListingEstimate } from './TradeRouteInfo';
import { asset, RES_ICON } from './assets';
import { fmt, dur } from './format';
import { playCoin } from './sfx';

type Act = (
  fn: (s: GameState, now: number) => string | null,
  ok?: string,
  mp?: { type: 'game_action'; action: string; args: unknown[] },
) => void;

function sellerZoneOf(s: GameState, l: { seller: string; sellerZone: number }): number {
  const t = s.towns.find((x) => x.owner === l.seller);
  return t ? zoneAt(t.x, t.y) : l.sellerZone;
}

type MarketTab = 'browse' | 'post' | 'mine' | 'history' | 'convert';

export function MarketplaceBoard({
  s, now, act, convertPanel, initialTab = 'browse',
}: {
  s: GameState;
  now: number;
  act: Act;
  convertPanel: React.ReactNode;
  initialTab?: MarketTab;
}) {
  const p = playerTown(s);
  const lvl = p.buildings.marketplace ?? 0;
  const castleLvl = p.buildings.castle;
  const unlocked = castleLvl >= MARKET_MIN_CASTLE && lvl >= 1;
  const [tab, setTab] = useState<MarketTab>(initialTab);
  const [filterOffer, setFilterOffer] = useState<ResKey | 'all'>('all');
  const [filterAsk, setFilterAsk] = useState<ResKey | 'all'>('all');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  // Post form state
  const [offerRes, setOfferRes] = useState<ResKey>('wood');
  const [offerAmt, setOfferAmt] = useState<number>(200);
  const [askRes, setAskRes] = useState<ResKey>('stone');
  const band = marketPriceBand(offerRes, Math.max(MARKET_MIN_AMOUNT, offerAmt), askRes);
  const [askAmt, setAskAmt] = useState<number>(band.fair);

  const taxPct = Math.round(marketTaxRate(lvl) * 1000) / 10;
  const maxPerTrade = marketMaxPerTrade(lvl);
  const used = dailyVolumeUsed(s, 'player', now);
  const limit = dailyTradeLimit(lvl);
  const myZone = zoneAt(p.x, p.y);
  const cap = storageCap(p);

  const listings = s.trade?.listings ?? [];
  const openOthers = listings.filter((l) => {
    if (l.seller === 'player') return false;
    if (filterOffer !== 'all' && l.offerRes !== filterOffer) return false;
    if (filterAsk !== 'all' && l.askRes !== filterAsk) return false;
    return true;
  });
  const myListings = listings.filter((l) => l.seller === 'player');
  const myDeliveries = (s.trade?.deliveries ?? []).filter((d) => d.recipient === 'player');
  const myHistory = (s.trade?.history ?? []).filter((h) => h.seller === 'player' || h.buyer === 'player');

  const syncAsk = (oRes: ResKey, oAmt: number, aRes: ResKey) => {
    const b = marketPriceBand(oRes, Math.max(MARKET_MIN_AMOUNT, oAmt), aRes);
    setAskAmt(b.fair);
  };

  return (
    <div className="market-board">
      <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
        {([
          ['browse', `Browse (${openOthers.length})`],
          ['post', 'Post'],
          ['mine', `My Listings (${myListings.length})`],
          ['history', `History (${myHistory.length})`],
          ['convert', 'Convert'],
        ] as [MarketTab, string][]).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={'btn small' + (tab === k ? ' gold' : '')}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'convert' ? (
        convertPanel
      ) : !unlocked ? (
        <div className="card">
          <b>Player Marketplace Locked</b>
          <p className="muted" style={{ marginTop: 4 }}>
            Requires Castle Lv {MARKET_MIN_CASTLE} and a built Marketplace to trade with other lords.
          </p>
        </div>
      ) : (
        <>
          <div className="card" style={{ padding: '6px 10px', marginBottom: 8, fontSize: 12 }}>
            <div className="trade-header-stats" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '3px 10px' }}>
              <span title="Deducted from goods you buy and burned, based on your Marketplace level. Each level lowers it by 0.5 percentage points: 15% at level 1, down to 3% at level 25.">Market tax: <b>{taxPct}%</b></span>
              <span title="The most units you can offer in one listing. Upgrade your Marketplace to post larger trades.">Max per trade: <b>{fmt(maxPerTrade)}</b></span>
              <span title="Daily limit in resource value: food and wood count as 1, stone as 1.2, and gold as 2.">Daily volume: <b>{fmt(used)}</b> / {fmt(limit)}</span>
              <span title="How many listings you can have open at once. Every 5 Marketplace levels adds one.">Open listings: <b>{myListings.length}</b> / {maxOpenListings(lvl)}</span>
              <span>Zone: <b>{zoneById(myZone).name}</b></span>
            </div>
            <div className="muted" style={{ marginTop: 4 }}>
              Each delivery takes the fastest route. Sea travel is 50% faster than land travel. Trade caravans can pass through every gate. Land routes pay the tariff of each held gate (total tariffs are capped at 15%); sea routes pay the named Dock&apos;s tariff.
            </div>
            {myDeliveries.length > 0 && (
              <div style={{ marginTop: 4, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 4 }}>
                <b>In transit ({myDeliveries.length}):</b>{' '}
                {myDeliveries.map((d) => (
                  <span key={d.id} className="pill" style={{ marginRight: 4, fontSize: 11 }}>
+{fmt(d.amount)} {d.res} ({d.routeKind ? tradeRouteLabel({ kind: d.routeKind, gates: d.gateNames?.map((name) => ({ name })), dock: null, dockName: d.dockName ?? (d.viaDockId ? dockById(s, d.viaDockId)?.name : undefined) }) + ', ' : ''}{dur(Math.max(0, d.arriveAt - now))})
                  </span>
                ))}
              </div>
            )}
          </div>

          {tab === 'browse' && (
            <>
              <div className="card" style={{ padding: '6px 10px', marginBottom: 8 }}>
                <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 4 }}>
                  <span className="muted" style={{ fontSize: 12 }}>Offering:</span>
                  {(['all', ...TRADE_RES_KEYS] as const).map((k) => (
                    <button key={k} type="button" className={'btn small' + (filterOffer === k ? ' gold' : '')} onClick={() => setFilterOffer(k)}>
                      {k === 'all' ? 'All' : k}
                    </button>
                  ))}
                </div>
                <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                  <span className="muted" style={{ fontSize: 12 }}>For:</span>
                  {(['all', ...TRADE_RES_KEYS] as const).map((k) => (
                    <button key={k} type="button" className={'btn small' + (filterAsk === k ? ' gold' : '')} onClick={() => setFilterAsk(k)}>
                      {k === 'all' ? 'All' : k}
                    </button>
                  ))}
                </div>
              </div>

              {openOthers.length === 0 ? (
                <div className="card muted">No open listings match your filter right now.</div>
              ) : (
                openOthers.map((l) => {
                  const prev = previewMarketPurchase(s, 'player', l);
                  const room = Math.max(0, Math.floor(cap - p.resources[l.offerRes] - pendingDeliveryAmount(s, 'player', l.offerRes)));
                  const canAfford = p.resources[l.askRes] >= l.askAmount;
                  const fitsStorage = prev.netReceive <= room;
                  return (
                    <div className="card" key={l.id} style={{ marginBottom: 6 }}>
                      <div className="row between" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <span>
                          <b>{l.sellerTag ? '[' + l.sellerTag + '] ' : ''}{l.sellerName}</b>{' '}
                          <span className="muted" style={{ fontSize: 11 }}>· {zoneById(sellerZoneOf(s, l)).name}</span>
                        </span>
                        <span className="pill" style={{ fontSize: 11 }}>
                          {prev.crossZone ? 'Cross-zone' : 'Same zone'}
                        </span>
                      </div>
                      <div className="row between" style={{ margin: '6px 0', alignItems: 'center' }}>
                        <span>
                          <img src={asset(RES_ICON[l.offerRes])} alt={l.offerRes} style={{ width: 16, verticalAlign: 'middle' }} />{' '}
                          <b>{fmt(prev.netReceive)}</b> {l.offerRes} <span className="muted" style={{ fontSize: 11 }}>(of {fmt(l.offerAmount)})</span>
                        </span>
                        <span className="muted">for</span>
                        <span>
                          <img src={asset(RES_ICON[l.askRes])} alt={l.askRes} style={{ width: 16, verticalAlign: 'middle' }} />{' '}
                          <b>{fmt(l.askAmount)}</b> {l.askRes}
                        </span>
                      </div>
                      <TradeRouteInfo p={prev} res={l.offerRes} />
                      <div className="row between" style={{ fontSize: 11, alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="muted">
                          Tax -{fmt(prev.marketTax)}
                          {!fitsStorage ? ` · Need ${fmt(prev.netReceive - room)} more storage` : ''}
                        </span>
                        {confirmId !== l.id && (
                          <button
                            type="button"
                            className="btn small gold"
                            disabled={!canAfford || !fitsStorage}
                            onClick={() => setConfirmId(l.id)}
                          >
                            Buy
                          </button>
                        )}
                      </div>
                      {confirmId === l.id && (
                        <div className="trade-confirm" role="group" aria-label="Accept trade confirmation" style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.15)', fontSize: 13 }}>
                          <b>Accept this trade?</b>
                          <div style={{ marginTop: 4 }}>
                            You pay <b>{fmt(l.askAmount)} {l.askRes}</b> and receive <b>{fmt(prev.netReceive)} {l.offerRes}</b>.
                          </div>
                          <div className="muted" style={{ fontSize: 12 }}>
                            Offered {fmt(l.offerAmount)} {l.offerRes} · Market tax {Math.round(prev.marketTaxPct * 1000) / 10}% (-{fmt(prev.marketTax)})
                          </div>
                          <TradeRouteInfo p={prev} res={l.offerRes} />
                          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
                            Your payment to {l.sellerName}: {tradeRouteLabel(prev.paymentRoute)} · ETA {dur(prev.paymentRoute.travelMs)}
                          </div>
                          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn small gold"
                              disabled={!canAfford || !fitsStorage}
                              onClick={() => {
                                const quote = marketQuoteKey(prev);
                                act(
                                  (st, t) => { const err = buyMarketListing(st, 'player', l.id, t, quote); if (!err) playCoin(); return err; },
                                  `Bought ${fmt(prev.netReceive)} ${l.offerRes} (arriving in ${dur(prev.travelMs)})`,
                                  { type: 'game_action', action: 'market_buy', args: [l.id, quote] },
                                );
                                setConfirmId(null);
                              }}
                            >
                              Accept &amp; Buy
                            </button>
                            <button type="button" className="btn small" onClick={() => setConfirmId(null)}>Back</button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'post' && (
            <div className="card">
              <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
                <span style={{ width: 44 }}>Offer</span>
                {TRADE_RES_KEYS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={'btn small' + (offerRes === k ? ' gold' : '')}
                    onClick={() => {
                      const nextAsk = askRes === k ? TRADE_RES_KEYS.find((r) => r !== k)! : askRes;
                      setOfferRes(k);
                      setAskRes(nextAsk);
                      syncAsk(k, offerAmt, nextAsk);
                    }}
                  >
                    <img src={asset(RES_ICON[k])} alt="" style={{ width: 14, verticalAlign: 'middle' }} /> {k}
                  </button>
                ))}
              </div>
              <div className="row" style={{ gap: 6, marginBottom: 8 }}>
                <span style={{ width: 44 }}>Qty</span>
                <input
                  type="number"
                  min={MARKET_MIN_AMOUNT}
                  max={Math.max(MARKET_MIN_AMOUNT, Math.min(maxPerTrade, Math.floor(p.resources[offerRes])))}
                  title={'Marketplace Lv ' + lvl + ': up to ' + fmt(maxPerTrade) + ' per trade'}
                  value={offerAmt}
                  onChange={(e) => {
                    const v = Math.max(0, Math.floor(+e.target.value || 0));
                    setOfferAmt(v);
                    if (v >= MARKET_MIN_AMOUNT) syncAsk(offerRes, v, askRes);
                  }}
                  style={{ width: 100 }}
                />
                {[100, 250].filter((q) => q < maxPerTrade).map((q) => (
                  <button key={q} type="button" className="btn small" onClick={() => { setOfferAmt(q); syncAsk(offerRes, q, askRes); }}>
                    {q}
                  </button>
                ))}
                <button type="button" className="btn small" title="Fill in the largest amount you can offer within your Marketplace limit and current resources." onClick={() => { const q = Math.max(0, Math.min(maxPerTrade, Math.floor(p.resources[offerRes]))); setOfferAmt(q); if (q >= MARKET_MIN_AMOUNT) syncAsk(offerRes, q, askRes); }}>
                  Max
                </button>
              </div>
              <div className={offerAmt > maxPerTrade ? 'err' : 'muted'} style={{ fontSize: 11, marginBottom: 6 }}>
                {offerAmt > maxPerTrade ? 'Over your limit. ' : ''}Marketplace Lv {lvl}: up to <b>{fmt(maxPerTrade)}</b> per trade.
              </div>

              <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
                <span style={{ width: 44 }}>Ask</span>
                {TRADE_RES_KEYS.filter((k) => k !== offerRes).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={'btn small' + (askRes === k ? ' gold' : '')}
                    onClick={() => { setAskRes(k); syncAsk(offerRes, offerAmt, k); }}
                  >
                    <img src={asset(RES_ICON[k])} alt="" style={{ width: 14, verticalAlign: 'middle' }} /> {k}
                  </button>
                ))}
              </div>
              <div className="row" style={{ gap: 6, marginBottom: 6 }}>
                <span style={{ width: 44 }}>Price</span>
                <input
                  type="number"
                  min={band.min}
                  max={band.max}
                  value={askAmt}
                  onChange={(e) => setAskAmt(Math.max(1, Math.floor(+e.target.value || 0)))}
                  style={{ width: 100 }}
                />
                <button type="button" className="btn small" onClick={() => setAskAmt(band.min)}>−30%</button>
                <button type="button" className="btn small" onClick={() => setAskAmt(band.fair)}>Fair</button>
                <button type="button" className="btn small" onClick={() => setAskAmt(band.max)}>+30%</button>
              </div>
              <ListingEstimate s={s} />
              <div className="muted" style={{ fontSize: 11, marginBottom: 8 }}>
                Allowed ±30% band: <b>{fmt(band.min)}–{fmt(band.max)}</b> {askRes} (fair {fmt(band.fair)}). Goods are escrowed for 12h; cancel anytime for a refund. Open listings: {myListings.length}/{maxOpenListings(lvl)}.
              </div>
              <button
                type="button"
                className="btn gold"
                disabled={offerAmt < MARKET_MIN_AMOUNT || offerAmt > maxPerTrade || p.resources[offerRes] < offerAmt || askAmt < band.min || askAmt > band.max || myListings.length >= maxOpenListings(lvl)}
                onClick={() => act(
                  (st, t) => { const err = postMarketListing(st, 'player', offerRes, offerAmt, askRes, askAmt, t); if (!err) { playCoin(); setTab('mine'); } return err; },
                  `Posted ${fmt(offerAmt)} ${offerRes} for ${fmt(askAmt)} ${askRes}`,
                  { type: 'game_action', action: 'market_post', args: [offerRes, offerAmt, askRes, askAmt] },
                )}
              >
                Post Listing (Escrow {fmt(offerAmt)} {offerRes})
              </button>
            </div>
          )}

          {tab === 'mine' && (
            <>
              {myListings.length === 0 ? (
                <div className="card muted">You have no active listings.</div>
              ) : (
                myListings.map((l) => (
                  <div className="card" key={l.id} style={{ marginBottom: 6 }}>
                    <div className="row between" style={{ alignItems: 'center', gap: 6 }}>
                      <span>
                        <img src={asset(RES_ICON[l.offerRes])} alt="" style={{ width: 15, verticalAlign: 'middle' }} />{' '}
                        <b>{fmt(l.offerAmount)}</b> {l.offerRes} →{' '}
                        <img src={asset(RES_ICON[l.askRes])} alt="" style={{ width: 15, verticalAlign: 'middle' }} />{' '}
                        <b>{fmt(l.askAmount)}</b> {l.askRes}
                      </span>
                      <button
                        type="button"
                        className="btn small red"
                        onClick={() => act(
                          (st, t) => cancelMarketListing(st, 'player', l.id, t),
                          'Listing cancelled — escrowed resources refunded',
                          { type: 'game_action', action: 'market_cancel', args: [l.id] },
                        )}
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                      Expires in {dur(Math.max(0, l.expiresAt - now))} · Escrowed until sold or cancelled
                    </div>
                    <ListingEstimate s={s} />
                  </div>
                ))
              )}
            </>
          )}

          {tab === 'history' && (
            <>
              {myHistory.length === 0 ? (
                <div className="card muted">No completed trades yet.</div>
              ) : (
                myHistory.map((h) => {
                  const sold = h.seller === 'player';
                  return (
                    <div className="card" key={h.id} style={{ marginBottom: 6, fontSize: 12 }}>
                      <div className="row between">
                        <b>{sold ? 'Sold to ' + h.buyerName : 'Bought from ' + h.sellerName}</b>
                        <span className="muted">{new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                      <div style={{ marginTop: 2 }}>
                        {fmt(h.offerAmount)} {h.offerRes} ↔ {fmt(h.askAmount)} {h.askRes}
                        {' '}· <span className="muted">Tax {fmt(h.marketTax)}{(h.gateTariff ?? 0) > 0 ? ' · Gate tariffs ' + fmt(h.gateTariff ?? 0) : ''}{h.dockTariff > 0 ? ` · ${h.dockName ?? 'Dock'} tariff ${fmt(h.dockTariff)}` : ''}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
