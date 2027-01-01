import { useState } from 'react';
import type { GameState } from '../game/sim/types';
import { armyOverview, armyPlaceName, type ArmyPlace } from '../game/sim/army';
import { UNITS } from '../game/config/units';
import { dur, fmt } from './format';
import type { Act } from './Alliance';
import { RecallGarrison } from './AttackGarrison';
import { cancelRally } from '../game/sim/alliances';
import { recallArmyExpedition, recallArmyMarch, withdrawArmyRally } from '../game/sim/armyRecall';

const total = (m: ArmyPlace) => Object.values(m.troops).reduce((a, n) => a + (n ?? 0), 0);

function ArmyRecallButton({ s, item, act }: { s: GameState; item: ArmyPlace; act?: Act }) {
  const [error, setError] = useState<string | null>(null);
  const r = item.recall;
  if (item.returning) return <button type="button" className="btn small" disabled title="These troops are already returning home">Returning</button>;
  if (!r || !act) return null;
  if (r.type === 'garrison') return <RecallGarrison s={s} kind={r.kind} id={r.id} act={act} />;
  const click = () => {
    setError(null);
    let err: string | null;
    if (r.type === 'march') {
      err = act((st, t) => recallArmyMarch(st, r.id, t), 'Troops recalled — heading home',
        { type: 'game_action', action: 'recall_army_march', args: [r.id] });
    } else if (r.type === 'rally') {
      if (!window.confirm('Cancel this rally and send everyone home?')) return;
      err = act((st, t) => cancelRally(st, r.id, t), 'Rally cancelled',
        { type: 'game_action', action: 'cancel_rally', args: [r.id] });
    } else if (r.type === 'joined') {
      err = act((st, t) => withdrawArmyRally(st, r.id, t), 'Troops recalled — heading home',
        { type: 'game_action', action: 'withdraw_army_rally', args: [r.id] });
    } else {
      if (!window.confirm('Recall this expedition? Your troops will return home without expedition rewards.')) return;
      err = act((st, t) => recallArmyExpedition(st, Number(r.id), t), 'Expedition troops returned home',
        { type: 'game_action', action: 'recall_army_expedition', args: [Number(r.id)] });
    }
    if (err) setError(err);
  };
  return (
    <span>
      <button type="button" className="btn small gold" aria-label={'Recall troops: ' + item.where} onClick={click}>Recall</button>
      {error && <span role="alert" className="diplo-msg"> {error}</span>}
    </span>
  );
}

function ArmyGroup({ s, item, act, etaLabel = 'ETA' }: { s: GameState; item: ArmyPlace; act?: Act; etaLabel?: string }) {
  const breakdown = (Object.keys(item.troops) as (keyof typeof UNITS)[])
    .filter((u) => (item.troops[u] ?? 0) > 0).map((u) => fmt(item.troops[u] ?? 0) + ' ' + (UNITS[u]?.name ?? 'troops')).join(', ');
  return (
    <div className="detail-row army-group" style={{ alignItems: 'center', flexWrap: 'wrap', padding: '7px 0' }}>
      <span style={{ flex: '1 1 220px' }}>{item.where}{item.eta !== undefined ? ' · ' + etaLabel + ' ' + dur(item.eta) : ''}</span>
      <b title={breakdown}>{fmt(total(item))} troops</b>
      <ArmyRecallButton s={s} item={item} act={act} />
    </div>
  );
}

export function ArmyScreen({ s, now, act }: { s: GameState; now: number; act?: Act }) {
  const home = s.towns.find((t) => t.owner === 'player');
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
      {home && army.totals.home > 0 && (
        <div className="card">
          <b>At home</b>
          <div className="detail-row" style={{ alignItems: 'center', padding: '7px 0' }}>
            <span style={{ flex: 1 }}>{armyPlaceName(s, home.id, 'town')}</span>
            <b>{fmt(army.totals.home)} troops</b>
          </div>
        </div>
      )}
      {army.marching.length > 0 && (
        <div className="card">
          <b>Marching</b>
          {army.marching.map((m, i) => <ArmyGroup key={i} s={s} item={m} act={act} />)}
        </div>
      )}
      {army.stationed.length > 0 && (
        <div className="card">
          <b>Stationed or reinforcing</b>
          {army.stationed.map((m, i) => <ArmyGroup key={i} s={s} item={m} act={act} />)}
        </div>
      )}
      {army.expedition && (
        <div className="card">
          <b>On expedition</b>
          {(army.expeditions ?? [army.expedition]).map((m, i) => <ArmyGroup key={i} s={s} item={m} act={act} etaLabel="returns in" />)}
        </div>
      )}
    </div>
  );
}
