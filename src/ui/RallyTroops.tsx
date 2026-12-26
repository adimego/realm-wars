import { useState, type ReactNode } from 'react';
import type { GameState, Troops } from '../game/sim/types';
import type { UnitId } from '../game/config/units';
import { UNIT_IDS, UNITS } from '../game/config/units';
import { playerTown, troopCount } from '../game/sim/engine';
import { fmt } from './format';

/** Keep only positive whole counts, clamped to the home garrison. */
export function cleanTroops(s: GameState, t: Troops): Troops {
  const p = playerTown(s);
  const out: Troops = {};
  for (const u of UNIT_IDS) {
    const n = Math.max(0, Math.min(p.troops[u] ?? 0, Math.floor(t[u] ?? 0)));
    if (n > 0) out[u] = n;
  }
  return out;
}

/** Share of every garrison unit type (floored), used by the quick-fill presets. */
export function shareOfGarrison(s: GameState, share: number): Troops {
  const p = playerTown(s);
  const out: Troops = {};
  for (const u of UNIT_IDS) { const n = Math.floor((p.troops[u] ?? 0) * share); if (n > 0) out[u] = n; }
  return out;
}

/**
 * Number input that keeps what the player is typing (including an empty field while clearing)
 * and only commits whole numbers, clamped to [0, max].
 */
function CountInput({ value, max, label, onCommit }: { value: number; max: number; label: string; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft !== null && (draft === '' ? value === 0 : Number(draft) === value) ? draft : String(value);
  return (
    <input
      type="text" inputMode="numeric" pattern="[0-9]*" className="rally-count" aria-label={label}
      value={shown}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
        setDraft(raw);
        if (raw === '') { onCommit(0); return; }
        onCommit(Math.max(0, Math.min(max, parseInt(raw, 10))));
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

/** Exact per-unit troop picker for rallies: slider + number input per garrison unit, presets and total. */
export function RallyTroopPicker({ s, value, onChange, label, extra }: { s: GameState; value: Troops; onChange: (t: Troops) => void; label: string; extra?: ReactNode }) {
  const p = playerTown(s);
  const units = UNIT_IDS.filter((u) => (p.troops[u] ?? 0) > 0);
  const set = (u: UnitId, n: number) => {
    const next: Troops = { ...value };
    const c = Math.max(0, Math.min(p.troops[u] ?? 0, Math.floor(n)));
    if (c > 0) next[u] = c; else delete next[u];
    onChange(next);
  };
  const total = troopCount(cleanTroops(s, value));
  const avail = troopCount(p.troops);
  return (
    <div className="rally-troops" role="group" aria-label={label}>
      <div className="row rally-presets">
        <span className="muted rally-presets-label">Troops</span>
        <button type="button" className="btn small gold" onClick={() => onChange(shareOfGarrison(s, 0.25))}>25%</button>
        <button type="button" className="btn small gold" onClick={() => onChange(shareOfGarrison(s, 0.5))}>50%</button>
        <button type="button" className="btn small gold" onClick={() => onChange(shareOfGarrison(s, 1))}>Max</button>
        <button type="button" className="btn small gold" onClick={() => onChange({})}>Clear</button>
        {extra}
      </div>
      {units.length === 0 && <div className="muted" style={{ fontSize: 12 }}>You have no troops in your castle garrison.</div>}
      {units.map((u) => {
        const have = p.troops[u] ?? 0;
        const v = Math.min(value[u] ?? 0, have);
        return (
          <div className="rally-troop-row" key={u}>
            <span className="rally-troop-name">{UNITS[u].name} <span className="muted">/{fmt(have)}</span></span>
            <input type="range" min={0} max={have} value={v} aria-label={UNITS[u].name + ' slider'} onChange={(e) => set(u, +e.target.value)} />
            <CountInput value={v} max={have} label={UNITS[u].name + ' to send'} onCommit={(n) => set(u, n)} />
          </div>
        );
      })}
      <div className="rally-total muted">Selected: <b>{fmt(total)}</b> / {fmt(avail)} troops</div>
    </div>
  );
}
