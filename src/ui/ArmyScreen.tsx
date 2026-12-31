import type { GameState } from '../game/sim/types';
import { armyOverview } from '../game/sim/army';
import { UNITS } from '../game/config/units';
import { dur, fmt } from './format';

export function ArmyScreen({ s, now }: { s: GameState; now: number }) {
  const army = armyOverview(s, now);
  return (
    <div className="list-screen army-screen">
      <h2>🛡️ Army</h2>
      <p className="muted">Every troop you own: at home, marching, stationed or reinforcing, wounded in the Hospital, and on expeditions.</p>
      {army.rows.length === 0 ? <div className="card">You have no troops yet.</div> : (
        <div className="card army-table-card">
          <div className="muted army-scroll-hint">Swipe sideways to see all columns →</div>
          <div className="army-table-scroll" role="region" aria-label="Army troops" tabIndex={0}>
          <table className="army-table">
            <thead>
              <tr>
                <th scope="col" className="army-troop">Troop</th>
                <th scope="col">Home</th>
                <th scope="col">Marching</th>
                <th scope="col">Stationed</th>
                <th scope="col">Wounded</th>
                <th scope="col">Expedition</th>
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {army.rows.map((r) => (
                <tr key={r.unit}>
                  <td>{UNITS[r.unit].name}</td>
                  <td>{fmt(r.home)}</td>
                  <td>{fmt(r.marching)}</td>
                  <td>{fmt(r.stationed)}</td>
                  <td>{fmt(r.wounded)}</td>
                  <td>{fmt(r.expedition)}</td>
                  <td><b>{fmt(r.total)}</b></td>
                </tr>
              ))}
              <tr>
                <td><b>All troops</b></td>
                <td><b>{fmt(army.totals.home)}</b></td>
                <td><b>{fmt(army.totals.marching)}</b></td>
                <td><b>{fmt(army.totals.stationed)}</b></td>
                <td><b>{fmt(army.totals.wounded)}</b></td>
                <td><b>{fmt(army.totals.expedition)}</b></td>
                <td><b>{fmt(army.totals.total)}</b></td>
              </tr>
            </tbody>
          </table>
          </div>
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
