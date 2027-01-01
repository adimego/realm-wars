import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { GameState, MarchKind, Troops } from '../game/sim/types';
import type { Act } from './Alliance';
import { marchTravelEstimate, heroBusy, heroBonus, marchSlots } from '../game/sim/engine';
import { HEROES, type HeroId } from '../game/config/heroes';
import { UNIT_IDS, UNITS } from '../game/config/units';
import { heroTraining } from '../game/sim/heroTraining';
import { recallableTroops, recallSelectedGarrison, type RecallKind } from '../game/sim/partialRecall';
import { dur, fmt } from './format';

export function MarchTime({ s, targetId, kind, troops, hero, rally = false }: {
  s: GameState; targetId: string; kind: MarchKind; troops: Troops; hero: HeroId | null; rally?: boolean;
}) {
  const time = marchTravelEstimate(s, 'player', kind, targetId, troops, hero, rally);
  const none = !UNIT_IDS.some((u) => (troops[u] ?? 0) > 0);
  return (
    <p className="muted march-time" aria-live="polite" style={{ margin: '8px 0' }}>
      {rally ? 'Rally march time' : 'March time'}: <b>{time === null ? 'No route available' : dur(time)}</b>
      {rally && time !== null ? ' after departure' : ''}
      {none && time !== null ? ' (based on your castle troops)' : ''}
      {!rally && <> · March slots {s.marches.filter((m) => m.owner === 'player' && m.phase !== 'returning').length}/{marchSlots(s, 'player')}</>}
    </p>
  );
}

export function AttackHeroPicker({ s, hero, setHero }: { s: GameState; hero: HeroId | null; setHero: (h: HeroId | null) => void }) {
  const heroes = s.heroes.filter((h) => h.unlocked);
  const bonus = heroBonus(hero ? s.heroes.find((h) => h.id === hero) : undefined, s);
  const pct = (n: number) => Math.round(n * 1000) / 10;
  return (
    <div className="card hero-pick" style={{ marginTop: 8 }}>
      <b>Hero</b>
      <div className="row" role="group" aria-label="Hero for this march" style={{ marginTop: 4, flexWrap: 'wrap', gap: 4 }}>
        <button type="button" aria-pressed={hero === null} className={'btn small' + (hero === null ? '' : ' gold')} onClick={() => setHero(null)}>No hero</button>
        {heroes.map((h) => {
          const busy = heroBusy(s, 'player', h.id);
          return <button type="button" key={h.id} aria-pressed={hero === h.id} className={'btn small' + (hero === h.id ? '' : ' gold')}
            disabled={busy} onClick={() => setHero(h.id)}>
            {HEROES[h.id].name} Lv{h.level}{heroTraining(s, h.id) ? ' (training)' : busy ? ' (busy)' : ''}
          </button>;
        })}
      </div>
      {hero && <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>
        Attack +{pct(bonus.attack)}% · March speed +{pct(bonus.march)}%{bonus.siege > 0 ? ' · Siege +' + pct(bonus.siege) + '%' : ''}
      </div>}
    </div>
  );
}

const ACTIONS: Record<RecallKind, string> = {
  structure: 'recall_structure_garrison',
  landmark: 'recall_landmark_garrison',
  stronghold: 'recall_stronghold',
  ally: 'recall_ally_reinforcement',
  vassal: 'recall_vassal_guard',
};

export function RecallGarrison({ s, kind, id, act, label = 'Recall', className = 'btn small gold', disabled = false, initialOpen = false }: {
  s: GameState; kind: RecallKind; id: string; act: Act; label?: string; className?: string; disabled?: boolean; initialOpen?: boolean;
}) {
  const available = recallableTroops(s, 'player', kind, id);
  const [open, setOpen] = useState(initialOpen);
  const [pick, setPick] = useState<Troops>({});
  const [error, setError] = useState<string | null>(null);
  const count = (t: Troops) => UNIT_IDS.reduce((n, u) => n + (t[u] ?? 0), 0);
  const selected: Troops = {};
  for (const u of UNIT_IDS) {
    const n = Math.min(available[u] ?? 0, Math.max(0, pick[u] ?? 0));
    if (n > 0) selected[u] = n;
  }
  const total = count(selected), all = count(available);
  const set = (u: typeof UNIT_IDS[number], n: number) => {
    setPick({ ...selected, [u]: Math.max(0, Math.min(available[u] ?? 0, Math.floor(n || 0))) });
    setError(null);
  };
  const close = () => { setOpen(false); setError(null); };
  const openPicker = () => {
    const half: Troops = {};
    for (const u of UNIT_IDS) if ((available[u] ?? 0) > 0) half[u] = Math.ceil(available[u]! / 2);
    setPick(half);
    setError(null);
    setOpen(true);
  };
  return (
    <>
      <button type="button" className={className} disabled={disabled || all <= 0} onClick={openPicker}>{label}</button>
      {open && typeof document !== 'undefined' && createPortal(
        <div className="panel-back" style={{ position: 'fixed', zIndex: 5800 }} onClick={(e) => { e.stopPropagation(); close(); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
          <div className="panel target-sheet recall-picker" role="dialog" aria-modal="true" aria-label="Recall troops"
            style={{ width: 'min(460px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div className="panel-head">
              <h2>Recall troops</h2>
              <button type="button" className="close" aria-label="Close" onClick={close}>✕</button>
            </div>
            <div className="panel-body">
              <p className="muted">Choose the troops to bring home. The rest will stay here.</p>
              <div className="card troop-card">
                {UNIT_IDS.filter((u) => (available[u] ?? 0) > 0).map((u) => (
                  <div className="row troop-row" key={u} style={{ marginTop: 4 }}>
                    <span style={{ width: 130 }}>{UNITS[u].name} <span className="muted">/{fmt(available[u] ?? 0)}</span></span>
                    <input type="range" aria-label={'Recall ' + UNITS[u].name} min={0} max={available[u] ?? 0} value={selected[u] ?? 0} onChange={(e) => set(u, +e.target.value)} />
                    <input type="number" aria-label={'Number of ' + UNITS[u].name + ' to recall'} min={0} max={available[u] ?? 0} step={1} value={selected[u] ?? 0} onChange={(e) => set(u, +e.target.value)} />
                    <span className="muted" style={{ marginLeft: 6, fontSize: 12 }}>{fmt((available[u] ?? 0) - (selected[u] ?? 0))} stay</span>
                  </div>
                ))}
                {all === 0 && <p className="muted">You have no troops stationed here.</p>}
                <div className="row" style={{ marginTop: 8, gap: 6 }}>
                  <button type="button" className="btn small gold" onClick={() => setPick({ ...available })}>All</button>
                  <button type="button" className="btn small gold" onClick={() => setPick({})}>None</button>
                </div>
              </div>
              <p>{fmt(total)} returning home · {fmt(all - total)} staying here</p>
              {error && <div className="diplo-msg" role="alert">{error}</div>}
              <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn small" onClick={close}>Cancel</button>
                <button type="button" className="btn gold" disabled={total <= 0} onClick={() => {
                  const chosen = { ...selected };
                  const err = act((st, t) => recallSelectedGarrison(st, 'player', kind, id, chosen, t), 'Troops recalled — heading home',
                    { type: 'game_action', action: ACTIONS[kind], args: [id, chosen] });
                  if (err) setError(err); else close();
                }}>Recall {fmt(total)} troops</button>
              </div>
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}
