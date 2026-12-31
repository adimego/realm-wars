import { structureAllianceName } from '../game/sim/kingdom';
import { useState } from 'react';
import type { GameState } from '../game/sim/types';
import { playerTown } from '../game/sim/engine';
import {
  homeScouts, scoutCapacity, scoutTrainCost, scoutTrainTimeMs, trainScouts, cancelScoutTraining,
  SCOUT_FOOD_UPKEEP_PER_HOUR, SCOUT_DEFENDER_EDGE, SCOUT_WATCHTOWER_DEFENSE_PER_LEVEL, SCOUT_TIER_THRESHOLDS,
} from '../game/sim/trainedScouts';
import { sendScout, scoutIntelTier, stationScouts, recallStationedScouts, scoutBlockReason } from '../game/sim/scout';
import { structureById } from '../game/sim/territory';
import { allianceKeyOf } from '../game/sim/engine';
import { rlvl } from '../game/config/research';
import { structureScouts } from '../game/sim/trainedScouts';
import type { Act } from './Alliance';
import { dur, fmt } from './format';
import { useScoutUi } from './ScoutContext';

export const SCOUT_ICON = '🕵️';

/** Watchtower: train scouts, see home scouts and scout defense. */
export function ScoutTrainingCard({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const wt = p.buildings.watchtower ?? 0;
  const cap = scoutCapacity(wt);
  const have = homeScouts(p);
  const [count, setCount] = useState(5);
  const maxTrain = Math.max(0, cap - have - (p.scoutQueue?.count ?? 0));
  const n = Math.max(1, Math.min(count, Math.max(1, maxTrain)));
  const cost = scoutTrainCost(n);
  const away = s.marches.filter((m) => m.owner === 'player' && m.kind === 'scout').reduce((a, m) => a + (m.scouts ?? 0), 0);
  const maxTier = scoutIntelTier(wt, rlvl(p.research, 'signalScouts'));
  return (
    <div className="card scout-training">
      <div className="row between"><b>{SCOUT_ICON} Scouts</b><span className="pill">{fmt(have)} at home · Capacity {cap}</span></div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
        <div>Scout enemy castles and alliance structures, or keep scouts home to defend your city.</div>
        <div>Upkeep: {SCOUT_FOOD_UPKEEP_PER_HOUR} food/hour each.{away > 0 && <> {fmt(away)} away on missions.</>}</div>
      </div>
      {wt < 1 ? <div className="muted">Build the Watchtower to train scouts.</div> : p.scoutQueue ? (
        <div className="row between" style={{ marginTop: 6 }}>
          <span>Training {p.scoutQueue.count} scouts · {dur(Math.max(0, p.scoutQueue.endsAt - now))}</span>
          <button className="btn small" onClick={() => act((st) => cancelScoutTraining(st, 'player'), 'Scout training cancelled (half refunded)', { type: 'game_action', action: 'cancel_scout_training', args: [] })}>Cancel</button>
        </div>
      ) : (
        <>
          <div className="row" style={{ gap: 6, marginTop: 6, alignItems: 'center' }}>
            <input aria-label="Scouts to train" type="range" min={1} max={Math.max(1, maxTrain)} value={n} onChange={(e) => setCount(+e.target.value)} style={{ flex: 1 }} />
            <input aria-label="Scouts to train count" type="number" min={1} max={Math.max(1, maxTrain)} value={n} onChange={(e) => setCount(Math.max(1, Math.floor(+e.target.value || 1)))} style={{ width: 64 }} />
          </div>
          <div className="muted" style={{ fontSize: 12 }}>Cost: {fmt(cost.food)} food · {fmt(cost.wood)} wood · {fmt(cost.gold)} gold · Time {dur(scoutTrainTimeMs(s, n))}</div>
          <button className="btn gold small" disabled={maxTrain <= 0} onClick={() => act((st, t) => trainScouts(st, 'player', n, t), SCOUT_ICON + ' Training ' + n + ' scouts', { type: 'game_action', action: 'train_scouts', args: [n] })}>
            {maxTrain <= 0 ? 'Scout capacity reached' : 'Train ' + n + ' scouts'}
          </button>
        </>
      )}
      <details className="muted scout-details">
        <summary>How scouting works</summary>
        <p>Your scouts fight the target's scouts. More survivors reveal more intel, up to tier {maxTier}/5 with your Watchtower and Signal Scouts. Dead scouts are lost for good.</p>
        <p>Home scouts defend against enemy scouts: defense ×{SCOUT_DEFENDER_EDGE} plus {Math.round(SCOUT_WATCHTOWER_DEFENSE_PER_LEVEL * 100)}% per Watchtower level.</p>
        <table className="scout-tier-table">
          <thead><tr><th scope="col">Intel tier</th><th scope="col">Survivors needed</th></tr></thead>
          <tbody>
            <tr><td>No report</td><td>No survivors</td></tr>
            {SCOUT_TIER_THRESHOLDS.map((t) => <tr key={t.tier}><td>Tier {t.tier}</td><td>{t.label}</td></tr>)}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** Modal that asks how many scouts to send. */
export function ScoutPicker({ s, targetId, message, close, act }: { s: GameState; targetId: string; message?: string; close: () => void; act: Act }) {
  const ctx = useScoutUi();
  const p = playerTown(s);
  const have = homeScouts(p);
  const [count, setCount] = useState(Math.max(1, Math.min(have, 10)));
  const [err, setErr] = useState<string | null>(null);
  const n = Math.max(1, Math.min(count, Math.max(1, have)));
  const block = scoutBlockReason(s, targetId);
  const st = structureById(s, targetId);
  const name = s.towns.find((t) => t.id === targetId)?.name
    ?? (st ? structureAllianceName(s, st.id, st.allianceKey) + (st.kind === 'fortress' ? ' Alliance Fortress' : ' Frontier Watchpost') : undefined)
    ?? s.landmarks?.find((l) => l.id === targetId)?.id
    ?? [...(s.kingdom?.gates ?? []), ...(s.kingdom?.towers ?? [])].find((g) => g.id === targetId)?.name
    ?? 'target';
  const send = () => {
    const solo = (st: GameState, t: number) => {
      return sendScout(st, targetId, t, undefined, n);
    };
    const e = ctx?.dispatch ? ctx.dispatch({ type: 'send_scout', targetId, count: n }, solo, message ?? SCOUT_ICON + ' ' + n + ' scouts dispatched') : act(solo, message ?? SCOUT_ICON + ' ' + n + ' scouts dispatched');
    if (e) setErr(e); else close();
  };
  return (
    <div className="scout-picker-backdrop" onClick={close} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div className="card scout-picker" role="dialog" aria-label="Choose scouts" onClick={(e) => e.stopPropagation()} style={{ width: 'min(360px, 100%)' }}>
        <b>{SCOUT_ICON} Send scouts{name !== 'target' ? ' to ' + name : ''}</b>
        <div className="muted" style={{ fontSize: 12 }}>Scouts at home: {have}. More scouts survive against defenders, and more survivors mean a clearer report.</div>
        <div className="row" style={{ gap: 6, marginTop: 6, alignItems: 'center' }}>
          <input aria-label="Scouts to send" type="range" min={1} max={Math.max(1, have)} value={n} onChange={(e) => setCount(+e.target.value)} style={{ flex: 1 }} />
          <input aria-label="Scout count" type="number" min={1} max={Math.max(1, have)} value={n} onChange={(e) => setCount(Math.max(1, Math.floor(+e.target.value || 1)))} style={{ width: 64 }} />
          <button className="btn small" onClick={() => setCount(have)}>Max</button>
        </div>
        {(err || block) && <div className="muted" style={{ color: '#e2503b' }}>{err ?? block}</div>}
        <div className="row" style={{ gap: 6, marginTop: 8 }}>
          <button className="btn blue" disabled={have <= 0 || !!block} onClick={send}>🔭 Send {n}</button>
          <button className="btn" onClick={close}>Cancel</button>
        </div>
      </div>
    </div>
  );
}


/** Structure panel: scout an enemy structure, or station / recall scouts at your own. */
export function StructureScoutsCard({ s, id, act }: { s: GameState; id: string; act: Act }) {
  const st = structureById(s, id);
  const scout = useScoutUi();
  const [count, setCount] = useState(5);
  if (!st) return null;
  const mine = st.allianceKey === allianceKeyOf(s, 'player');
  const have = homeScouts(playerTown(s));
  const ss = structureScouts(st);
  const myStationed = ss.scoutsBy?.find((g) => g.owner === 'player')?.count ?? 0;
  const n = Math.max(1, Math.min(count, Math.max(1, have)));
  if (st.status === 'building' || st.status === 'ruined') return null;
  return (
    <div className="card structure-scouts">
      {mine ? (
        <>
          <b>{SCOUT_ICON} Stationed scouts: {ss.scouts ?? 0}</b>{myStationed > 0 && <span className="muted"> (yours: {myStationed})</span>}
          <div className="muted" style={{ fontSize: 12 }}>Stationed scouts fight enemy scouts sent to this structure. Scouts at home: {have}.</div>
          <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            <input aria-label="Scouts to station" type="number" min={1} max={Math.max(1, have)} value={n} onChange={(e) => setCount(Math.max(1, Math.floor(+e.target.value || 1)))} style={{ width: 64 }} />
            <button className="btn small blue" disabled={have <= 0} onClick={() => act((x, t) => stationScouts(x, st.id, n, t), SCOUT_ICON + ' Scouts marching to station', { type: 'game_action', action: 'station_scouts', args: [st.id, n] })}>Station {n}</button>
            {myStationed > 0 && <button className="btn small" onClick={() => act((x, t) => recallStationedScouts(x, st.id, t), 'Scouts returning', { type: 'game_action', action: 'recall_stationed_scouts', args: [st.id] })}>Recall my scouts</button>}
          </div>
        </>
      ) : (
        <div className="row between">
          <span><b>{SCOUT_ICON} Scout this structure</b><div className="muted" style={{ fontSize: 12 }}>Scouts at home: {have}</div></span>
          <button className="btn small blue scout-btn" onClick={() => scout?.openPicker?.(st.id)}>🔭 Scout</button>
        </div>
      )}
    </div>
  );
}
