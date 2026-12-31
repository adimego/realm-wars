import type { BattleCasualtyRow, BattleDetail, Report } from '../game/sim/types';
import { hasBattleDetail, unitName } from '../game/sim/battleDetail';

const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');
const pctTxt = (n: number) => (Math.round(n * 10) / 10).toString();

function CasualtyTable({ title, rows, empty }: { title: string; rows: BattleCasualtyRow[]; empty?: string }) {
  const tot = rows.reduce((a, r) => ({ sent: a.sent + r.sent, survived: a.survived + r.survived, wounded: a.wounded + r.wounded, lost: a.lost + r.lost }), { sent: 0, survived: 0, wounded: 0, lost: 0 });
  return (
    <div className="bd-cas">
      <div className="bd-sub">{title}</div>
      {rows.length === 0 ? <div className="muted bd-empty">{empty ?? 'No troops.'}</div> : (
        <table className="bd-table">
          <thead><tr><th>Unit</th><th>Sent</th><th>Survived</th><th>Wounded</th><th>Lost</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.unit}><td>{unitName(r.unit)}</td><td>{fmtN(r.sent)}</td><td>{fmtN(r.survived)}</td><td className="bd-w">{fmtN(r.wounded)}</td><td className="bd-l">{fmtN(r.lost)}</td></tr>
            ))}
            {rows.length > 1 && <tr className="bd-total"><td>Total</td><td>{fmtN(tot.sent)}</td><td>{fmtN(tot.survived)}</td><td className="bd-w">{fmtN(tot.wounded)}</td><td className="bd-l">{fmtN(tot.lost)}</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Visual breakdown of a battle report: power bar, counter swing, heroes, defenses, casualties. */
export function BattleBreakdown({ d }: { d: BattleDetail }) {
  const total = Math.max(1, d.attackerPower + d.defenderPower);
  const atkShare = Math.round((d.attackerPower / total) * 100);
  const hunt = d.battle === 'hunt' || (d.battle === 'rally' && d.defenderCasualties.length === 0 && d.defenderTroops && Object.keys(d.defenderTroops).length === 0);
  const df = d.defense;
  const chips: { label: string; value: string }[] = [];
  if (df.wallsPct > 0 || df.wallsLevel > 0) chips.push({ label: 'Walls Lv ' + df.wallsLevel, value: '+' + pctTxt(df.wallsPct) + '%' });
  if (df.watchtowerPct > 0 || df.watchtowerLevel > 0) chips.push({ label: 'Watchtower Lv ' + df.watchtowerLevel, value: '+' + pctTxt(df.watchtowerPct) + '%' });
  if (df.researchPct > 0) chips.push({ label: 'Defense research', value: '+' + pctTxt(df.researchPct) + '%' });
  if (df.garrisonHeroPct > 0) chips.push({ label: 'Garrison hero', value: '+' + pctTxt(df.garrisonHeroPct) + '%' });
  if (df.alliedTroops > 0) chips.push({ label: 'Allied reinforcements', value: fmtN(df.alliedTroops) + ' troops' });
  if (df.landmarkAttackPct > 0) chips.push({ label: hunt ? 'Landmark hunt buff' : 'Landmark attack buff', value: '+' + pctTxt(df.landmarkAttackPct) + '%' });
  if (df.landmarkDefensePct > 0) chips.push({ label: 'Landmark defense buff', value: '+' + pctTxt(df.landmarkDefensePct) + '%' });
  if (df.landmarkFortPct > 0) chips.push({ label: 'Landmark fortification', value: '+' + pctTxt(df.landmarkFortPct) + '%' });
  return (
    <div className="battle-detail" data-testid="battle-detail">
      <div className="bd-power">
        <div className="bd-power-labels">
          <span className="bd-atk"><b>{d.attackerName}</b> · {fmtN(d.attackerPower)}</span>
          <span className="bd-def">{fmtN(d.defenderPower)} · <b>{d.defenderName}</b></span>
        </div>
        <div className="bd-bar" role="img" aria-label={'Attack power ' + fmtN(d.attackerPower) + ' vs defense power ' + fmtN(d.defenderPower)}>
          <div className="bd-bar-atk" style={{ width: atkShare + '%' }} />
          <div className="bd-bar-def" style={{ width: 100 - atkShare + '%' }} />
        </div>
        <div className="bd-power-cap"><span>Attack power</span><span>{hunt ? 'Monster power' : 'Defense power'}</span></div>
      </div>

      <div className={'bd-counter ' + d.counters.tone}>
        <span className="bd-ico">{d.counters.tone === 'good' ? '▲' : d.counters.tone === 'bad' ? '▼' : '◆'}</span> {d.counters.text}
        {!hunt && (d.counters.attackerPct > 0 || d.counters.defenderPct > 0) && (
          <small> · attacker +{pctTxt(d.counters.attackerPct)}% / defender +{pctTxt(d.counters.defenderPct)}%</small>
        )}
      </div>

      {d.heroes.length > 0 && (
        <div className="bd-heroes">
          {d.heroes.map((h, i) => (
            <div key={i} className={'bd-hero ' + h.side}>
              <div className="bd-hero-name">{h.side === 'attacker' ? 'Attacker hero:' : 'Defender hero:'} {h.name} <span className="muted">Lv {h.level}</span>{h.mine && <span className="bd-you">You</span>}</div>
              <div className="bd-hero-stats">
                <span>Skills <b>+{pctTxt(h.skillPct)}%</b></span>
                <span>Gear <b>+{pctTxt(h.gearPct)}%</b></span>
                <span className="muted">Hero Lv <b>+{pctTxt(h.basePct)}%</b></span>
              </div>
            </div>
          ))}
        </div>
      )}

      {chips.length > 0 && (
        <div className="bd-chips">
          {chips.map((c, i) => <span key={i} className="bd-chip">{c.label} <b>{c.value}</b></span>)}
        </div>
      )}

      {df.wall && (() => {
        const w = df.wall!;
        const pct = w.max > 0 ? Math.max(0, Math.min(100, (w.after / w.max) * 100)) : 100;
        return (
          <div className="bd-wall" data-testid="battle-wall" style={{ margin: '6px 0' }}>
            <div className="row between"><b>🧱 {w.label}</b><span>{w.damage > 0 ? 'Wall damage ' + fmtN(w.damage) + ' · ' : ''}{fmtN(w.after)} / {fmtN(w.max)} left{w.breached ? ' · Breached' : ''}</span></div>
            <div style={{ height: 8, borderRadius: 4, background: 'rgba(0,0,0,0.35)', overflow: 'hidden', marginTop: 3 }}>
              <div style={{ width: pct + '%', height: '100%', background: pct >= 99.5 ? '#4caf50' : pct > 40 ? '#e0a526' : '#d64545' }} />
            </div>
          </div>
        );
      })()}

      <div className="bd-cas-grid">
        <CasualtyTable title={'Attacker casualties · ' + d.attackerName} rows={d.attackerCasualties} />
        {!hunt && <CasualtyTable title={'Defender casualties · ' + d.defenderName} rows={d.defenderCasualties} empty="No defending troops." />}
      </div>
      {d.notes.length > 0 && <div className="bd-notes">{d.notes.map((n, i) => <div key={i}>{n}</div>)}</div>}
    </div>
  );
}

export function reportHasDetail(r: Report): boolean {
  return hasBattleDetail(r);
}
