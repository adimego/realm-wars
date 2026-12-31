import type { GameState } from '../game/sim/types';
import {
  computeTradeRoute, tradeRouteLabel, zoneAt, zoneById, effectiveDockTariffPct, routeGateTariff, TRADE_TARIFF_CAP_PCT,
  type TradeRoute, type previewMarketPurchase,
} from '../game/sim/engine';
import { fmt, dur } from './format';

type Preview = ReturnType<typeof previewMarketPurchase>;

const pct = (n: number) => String(Math.round(n * 100) / 100) + '%';

export function TradeRouteInfo({ p, res }: { p: Preview; res: string }) {
  return (
    <div className="trade-route-info" style={{ margin: '6px 0', padding: '6px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.05)', fontSize: 12, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
      <div><b>{p.routeKind === 'sea' ? '⚓ ' : ''}{tradeRouteLabel({ kind: p.routeKind, dock: p.dock, gates: p.gates })}</b>{' · '}ETA <b>{dur(p.travelMs)}</b></div>
      {p.tariff.charges.map((c, i) => (
        <div key={c.id + i}>
          {c.name}: {pct(c.pct)} (-{fmt(c.amount)} {res}){c.type === 'dock' && c.owner === null ? ', burned' : c.owner === null ? ', unheld' : ''}
        </div>
      ))}
      <div><b>Total tariff {pct(p.tariff.totalPct)}</b>{p.tariff.total > 0 ? ' (-' + fmt(p.tariff.total) + ' ' + res + ')' : ''}{p.tariff.capped ? ' · capped at ' + TRADE_TARIFF_CAP_PCT + '%' : ''}</div>
    </div>
  );
}

function range(times: number[]): string {
  const lo = Math.min(...times), hi = Math.max(...times);
  const one = (n: number) => dur(n).replace(/ /g, '\u00a0');
  return lo === hi ? one(lo) : one(lo) + '–' + one(hi);
}

type Group = { zones: string[]; key: string; route: TradeRoute; times: number[]; charges: string[]; totalPct: number; capped: boolean };

/** The buyer is unknown until someone buys, so estimate routes to every possible buyer and group matching routes. */
export function ListingEstimate({ s }: { s: GameState }) {
  const p = s.towns.find((t) => t.owner === 'player');
  if (!p) return null;
  const z = zoneAt(p.x, p.y);
  const groups = new Map<string, Group>();
  for (const t of s.towns) {
    if (t.owner === 'player') continue;
    const tz = zoneAt(t.x, t.y);
    const r = computeTradeRoute(s, 'player', t.owner, z, tz);
    let charges: string[];
    let totalPct: number;
    let capped = false;
    if (r.kind === 'sea' && r.dock) {
      totalPct = effectiveDockTariffPct(r.dock);
      charges = [r.dock.name + ': ' + pct(totalPct) + (r.dock.owner === null ? ', burned' : '')];
    } else {
      const tariff = routeGateTariff(s, r, 1000);
      totalPct = tariff.totalPct;
      capped = tariff.capped;
      charges = tariff.charges.map((c) => c.name + ': ' + pct(c.pct) + (c.owner === null ? ', unheld' : ''));
    }
    const zone = zoneById(tz).name;
    const key = zone + '|' + r.kind + '|' + tradeRouteLabel(r) + '|' + charges.join('|');
    const g = groups.get(key);
    if (g) g.times.push(r.travelMs);
    else groups.set(key, { zones: [zone], key, route: r, times: [r.travelMs], charges, totalPct, capped });
  }

  // Identical same-route entries are already grouped. Merge identical routes across destination zones.
  const merged = new Map<string, Group>();
  for (const g of groups.values()) {
    const key = g.route.kind + '|' + tradeRouteLabel(g.route) + '|' + g.charges.join('|') + '|' + range(g.times);
    const existing = merged.get(key);
    if (existing) {
      existing.zones.push(...g.zones);
      existing.times.push(...g.times);
    } else merged.set(key, g);
  }
  const list = [...merged.values()].sort((a, b) => Math.min(...a.times) - Math.min(...b.times));

  return (
    <div className="trade-listing-estimate" style={{ margin: '6px 0 8px', padding: '6px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.05)', fontSize: 12, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
      <div style={{ marginBottom: 4 }}><b>Estimated delivery after a buyer buys</b></div>
      <div style={{ maxHeight: 260, overflowY: 'auto' }} tabIndex={0} aria-label="Estimated delivery routes">
        {list.map((g) => (
          <div key={g.key} style={{ padding: '4px 0', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            <div><b>{g.zones.join(', ')}</b> · {g.route.kind === 'sea' ? '⚓ ' : ''}{tradeRouteLabel(g.route)} · ETA <b>{range(g.times)}</b></div>
            <div className="muted">{g.charges.length ? g.charges.join(' · ') + ' · ' : ''}<b>Total tariff {pct(g.totalPct)}</b>{g.capped ? ' · capped at ' + TRADE_TARIFF_CAP_PCT + '%' : ''}</div>
          </div>
        ))}
      </div>
      <div className="muted" style={{ marginTop: 4 }}>The final route and ETA depend on the buyer's location.</div>
    </div>
  );
}
