import type { GameState } from '../game/sim/types';
import {
  computeTradeRoute, tradeRouteLabel, zoneAt, effectiveDockTariffPct,
  type previewMarketPurchase,
} from '../game/sim/engine';
import { fmt, dur } from './format';

type Preview = ReturnType<typeof previewMarketPurchase>;

export function TradeRouteInfo({ p, res }: { p: Preview; res: string }) {
  const tariff = p.routeKind === 'land'
    ? 'Tariff 0%'
    : p.routeKind === 'fallback'
      ? `No-Dock fee ${p.dockTariffPct}% (-${fmt(p.dockTariff)} ${res}, burned)`
      : `Tariff ${p.dockTariffPct}% (-${fmt(p.dockTariff)} ${res})${p.dock?.owner === null ? ', burned' : ''}`;
  return (
    <div className="trade-route-info" style={{ margin: '6px 0', padding: '6px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.05)', fontSize: 12, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
      <div><b>{p.routeKind === 'sea' ? '⚓ ' : ''}{tradeRouteLabel({ kind: p.routeKind, dock: p.dock })}</b>{' · '}ETA <b>{dur(p.travelMs)}</b></div>
      <div>{tariff}</div>
    </div>
  );
}

function range(times: number[]): string {
  if (!times.length) return '—';
  const lo = Math.min(...times), hi = Math.max(...times);
  return lo === hi ? dur(lo) : `${dur(lo)}–${dur(hi)}`;
}

/** The buyer is unknown until someone buys, so estimate from the nearest and farthest lords in each zone. */
export function ListingEstimate({ s }: { s: GameState }) {
  const p = s.towns.find((t) => t.owner === 'player');
  if (!p) return null;
  const z = zoneAt(p.x, p.y);
  const d = (t: { x: number; y: number }) => Math.hypot(t.x - p.x, t.y - p.y);
  const byZone = new Map<number, typeof p[]>();
  for (const t of s.towns) {
    if (t.owner === 'player') continue;
    const tz = zoneAt(t.x, t.y);
    const list = byZone.get(tz) ?? [];
    list.push(t);
    byZone.set(tz, list);
  }

  const same: number[] = [], cross: number[] = [];
  const seaTimes: number[] = [], landTimes: number[] = [], fallbackTimes: number[] = [];
  const tariffs = new Set<number>();
  for (const [tz, list] of byZone) {
    list.sort((a, b) => d(a) - d(b));
    const samples = list.length > 1 ? [list[0], list[list.length - 1]] : [list[0]];
    for (const t of samples) {
      const r = computeTradeRoute(s, 'player', t.owner, z, tz);
      if (tz === z) { same.push(r.travelMs); continue; }
      cross.push(r.travelMs);
      if (r.kind === 'sea') {
        seaTimes.push(r.travelMs);
        tariffs.add(effectiveDockTariffPct(r.dock));
      } else if (r.kind === 'fallback') fallbackTimes.push(r.travelMs);
      else landTimes.push(r.travelMs);
    }
  }
  const fees = [...tariffs].sort((a, b) => a - b);
  const feeText = !fees.length ? '' : fees[0] === fees[fees.length - 1] ? `${fees[0]}%` : `${fees[0]}–${fees[fees.length - 1]}%`;

  return (
    <div className="trade-listing-estimate muted" style={{ margin: '6px 0 8px', padding: '6px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.05)', fontSize: 12, lineHeight: 1.5 }}>
      <div style={{ color: 'inherit' }}><b>Estimated delivery after a buyer buys</b></div>
      <div>Land, same zone: ETA {same.length ? range(same) : '1m 0s–2m 0s'} · Tariff 0%</div>
      {landTimes.length > 0 && <div>Land, other zones: ETA {range(landTimes)} · Tariff 0%</div>}
      {seaTimes.length > 0 && <div>⚓ Sea via Dock: ETA {range(seaTimes)} · Tariff {feeText}</div>}
      {fallbackTimes.length > 0 && <div>Emergency route (no Dock): ETA {range(fallbackTimes)} · 3% burned fee</div>}
      {!cross.length && !same.length && <div>The exact route depends on who buys your listing.</div>}
      <div>The final route and ETA depend on the buyer's location.</div>
    </div>
  );
}
