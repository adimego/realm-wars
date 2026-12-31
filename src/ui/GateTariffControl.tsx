import { useState } from 'react';
import type { GameState } from '../game/sim/types';
import { gateById } from '../game/sim/kingdom';
import { canSetGateTariff, effectiveGateTariffPct, setGateTariff, GATE_TARIFF_MIN, GATE_TARIFF_MAX, TRADE_TARIFF_CAP_PCT } from '../game/sim/gateTariffs';
import type { Act } from './Alliance';

export function GateTariffControl({ s, gateId, act }: { s: GameState; gateId: string; act: Act }) {
  const [draft, setDraft] = useState<number | null>(null);
  const g = gateById(s, gateId);
  if (!g) return null;
  const current = effectiveGateTariffPct(s, g);
  const value = draft ?? current;
  const editable = canSetGateTariff(s, 'player', g);
  return (
    <div className="card gate-trade-tariff" style={{ fontSize: 12, lineHeight: 1.5 }}>
      <div className="row between">
        <b>Trade tariff</b>
        <b>{current}%{g.owner === null ? ' (unheld)' : ''}</b>
      </div>
      <div className="muted">
        Trade caravans and allied resource aid can always pass. Land deliveries pay each held gate along their route, up to {TRADE_TARIFF_CAP_PCT}% in total, into the holding alliances' treasuries.
      </div>
      {editable ? (
        <div style={{ marginTop: 6 }}>
          <div role="group" aria-label="Trade tariff" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {Array.from({ length: GATE_TARIFF_MAX - GATE_TARIFF_MIN + 1 }, (_, i) => GATE_TARIFF_MIN + i).map((n) => (
              <button key={n} type="button" className={'btn small' + (value === n ? ' gold' : '')} aria-pressed={value === n} style={{ flex: 1, minWidth: 36 }} onClick={() => setDraft(n)}>{n}%</button>
            ))}
          </div>
          <button
            type="button"
            className="btn small gold"
            style={{ marginTop: 6 }}
            disabled={value === current}
            onClick={() => {
              act(
                (st) => setGateTariff(st, 'player', g.id, value),
                'Gate tariff set to ' + value + '%',
                { type: 'game_action', action: 'gate_set_tariff', args: [g.id, value] },
              );
              setDraft(null);
            }}
          >
            Save
          </button>
        </div>
      ) : g.owner !== null ? (
        <div className="muted">Only the holding alliance's leader can change this tariff.</div>
      ) : null}
    </div>
  );
}
