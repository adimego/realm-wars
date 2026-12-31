import type { GameState } from '../game/sim/types';
import { wallTargetById, castleWallTarget, wallDurabilityNow, wallRepairRemainingMs, WALL_FULL_REPAIR_MS } from '../game/sim/wallDurability';
import { dur } from './format';

const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');

/** Durability bar for castle Walls (pass the town id) or an alliance structure, landmark, Dock, gate or Watch-Tower. */
export function DurabilityBar({ s, now, id, town }: { s: GameState; now: number; id?: string; town?: GameState['towns'][number] }) {
  const t = town ? castleWallTarget(town) : id ? wallTargetById(s, id) : null;
  if (!t) return null;
  const cur = wallDurabilityNow(t, now);
  const pct = t.max > 0 ? Math.max(0, Math.min(100, (cur / t.max) * 100)) : 100;
  const repair = wallRepairRemainingMs(t, now);
  const label = t.kind === 'town' ? 'Wall durability' : 'Fortification durability';
  const color = pct >= 99.5 ? '#4caf50' : pct > 40 ? '#e0a526' : '#d64545';
  return (
    <div className="card durability-card" data-testid="durability-bar">
      <div className="row between"><b>🧱 {label}</b><span>{fmtN(cur)} / {fmtN(t.max)} ({Math.round(pct)}%)</span></div>
      <div style={{ height: 10, borderRadius: 5, background: 'rgba(0,0,0,0.35)', overflow: 'hidden', marginTop: 4 }} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={Math.round(t.max)} aria-valuenow={Math.round(cur)}>
        <div style={{ width: pct + '%', height: '100%', background: color }} />
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
        {repair > 0
          ? <>Damaged by siege engines: the {t.kind === 'town' ? 'Walls' : 'fortification'} defense bonus is reduced to {Math.round(pct)}%. Repairs itself fully in {dur(repair)}.</>
          : <>Undamaged. Siege engines damage {t.kind === 'town' ? 'walls' : 'fortifications'}; a fully breached {t.kind === 'town' ? 'wall' : 'fortification'} gives no defense bonus and repairs itself in {dur(WALL_FULL_REPAIR_MS)}.</>}
      </div>
    </div>
  );
}
