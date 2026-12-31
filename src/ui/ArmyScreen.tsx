import type { GameState } from '../game/sim/types';
import { armyOverview } from '../game/sim/army';
import { UNITS } from '../game/config/units';
import { dur, fmt } from './format';

export function ArmyScreen({ s, now }: { s: GameState; now: number }) {
  const army = armyOverview(s, now);
  return (
    <div className="screen army-screen" style={{ padding: 10, overflow: 'auto' }}>
      <h2 style={{ margin: '4px 0 8px' }}>🛡️ Army</h2>
      <p className="muted" style={{ fontSize: 12 }}>Every troop you own: at home, marching, stationed or reinforcing, wounded in the Hospital, and on expeditions.</p>
      {army.rows.length === 0 ? <div className="card">You have no troops yet.</div> : (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left' }}>Troop</th>
                <th>Home</th>
                <th>Marching</th>
                <th>Stationed</th>
                <th>Wounded</th>
                <th>Expedition</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {army.rows.map((r) => (
                <tr key={r.unit}>
                  <td>{UNITS[r.unit].name}</td>
                  <td style={{ textAlign: 'center' }}>{fmt(r.home)}</td>
                  <td style={{ textAlign: 'center' }}>{fmt(r.marching)}</td>
                  <td style={{ textAlign: 'center' }}>{fmt(r.stationed)}</td>
                  <td style={{ textAlign: 'center' }}>{fmt(r.wounded)}</td>
                  <td style={{ textAlign: 'center' }}>{fmt(r.expedition)}</td>
                  <td style={{ textAlign: 'center' }}><b>{fmt(r.total)}</b></td>
                </tr>
              ))}
              <tr>
                <td><b>All troops</b></td>
                <td style={{ textAlign: 'center' }}><b>{fmt(army.totals.home)}</b></td>
                <td style={{ textAlign: 'center' }}><b>{fmt(army.totals.marching)}</b></td>
                <td style={{ textAlign: 'center' }}><b>{fmt(army.totals.stationed)}</b></td>
                <td style={{ textAlign: 'center' }}><b>{fmt(army.totals.wounded)}</b></td>
                <td style={{ textAlign: 'center' }}><b>{fmt(army.totals.expedition)}</b></td>
                <td style={{ textAlign: 'center' }}><b>{fmt(army.totals.total)}</b></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {army.marching.length > 0 && (
        <div className="card">
          <b>Marching</b>
          {army.marching.map((m, i) => (
            <div key={i} className="detail-row"><span>{m.where}{m.eta !== undefined ? ' · ETA ' + dur(m.eta) : ''}</span><b>{fmt(Object.values(m.troops).reduce((a, n) => a + (n ?? 0), 0))}</b></div>
          ))}
        </div>
      )}
      {army.stationed.length > 0 && (
        <div className="card">
          <b>Stationed or reinforcing</b>
          {army.stationed.map((m, i) => (
            <div key={i} className="detail-row"><span>{m.where}</span><b>{fmt(Object.values(m.troops).reduce((a, n) => a + (n ?? 0), 0))}</b></div>
          ))}
        </div>
      )}
      {army.expedition && (
        <div className="card">
          <b>On expedition</b>
          <div className="detail-row"><span>{army.expedition.where}{army.expedition.eta !== undefined ? ' · returns in ' + dur(army.expedition.eta) : ''}</span><b>{fmt(Object.values(army.expedition.troops).reduce((a, n) => a + (n ?? 0), 0))}</b></div>
        </div>
      )}
    </div>
  );
}
