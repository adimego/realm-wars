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
          <div className="army-table-scroll" role="region" aria-label="Army troops" tabIndex={0}>
            <table className="army-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col" className="army-troop">Troop</th>
                  <th role="columnheader" scope="col">Home</th>
                  <th role="columnheader" scope="col">Marching</th>
                  <th role="columnheader" scope="col">Stationed</th>
                  <th role="columnheader" scope="col">Wounded</th>
                  <th role="columnheader" scope="col">Expedition</th>
                  <th role="columnheader" scope="col">Total</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {army.rows.map((r) => (
                  <tr key={r.unit} role="row">
                    <td role="cell">{UNITS[r.unit].name}</td>
                    <td role="cell">{fmt(r.home)}</td>
                    <td role="cell">{fmt(r.marching)}</td>
                    <td role="cell">{fmt(r.stationed)}</td>
                    <td role="cell">{fmt(r.wounded)}</td>
                    <td role="cell">{fmt(r.expedition)}</td>
                    <td role="cell"><b>{fmt(r.total)}</b></td>
                  </tr>
                ))}
                <tr role="row">
                  <td role="cell"><b>All troops</b></td>
                  <td role="cell"><b>{fmt(army.totals.home)}</b></td>
                  <td role="cell"><b>{fmt(army.totals.marching)}</b></td>
                  <td role="cell"><b>{fmt(army.totals.stationed)}</b></td>
                  <td role="cell"><b>{fmt(army.totals.wounded)}</b></td>
                  <td role="cell"><b>{fmt(army.totals.expedition)}</b></td>
                  <td role="cell"><b>{fmt(army.totals.total)}</b></td>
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
