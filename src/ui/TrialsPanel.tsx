import type { GameState } from '../game/sim/types';
import { playerTown } from '../game/sim/engine';
import { TRIALS, TRIAL_DAILY_MS, heroTrialPower, runHeroTrial, trialMonumentReq, monumentPowerBonus } from '../game/sim/city';
import { heroXpBonus } from '../game/sim/heroTraining';
import { dur, fmt } from './format';

type DispatchAction = (command: { type: 'game_action'; action: string; args: unknown[] }, soloFn: (s: GameState, now: number) => string | null, okMsg?: string) => string | null;

export function TrialsPanel({ s, now, dispatchAction }: { s: GameState; now: number; dispatchAction: DispatchAction }) {
  const lvl = playerTown(s).buildings.heroMonument ?? 0;
  const c = s.city;
  const cleared = c?.trialsCleared ?? 0;
  const power = heroTrialPower(s);
  return (
    <div className="hero-trials">
      <h3 style={{ margin: '8px 0 4px' }}>🏆 Hero Trials</h3>
      <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>All your unlocked heroes fight each trial together. Hero power: <b>{fmt(power)}</b> · Power aura: <b>+{Math.round(monumentPowerBonus(playerTown(s)) * 100)}%</b>. Cleared trials can be repeated once a day for half rewards.</p>
      {TRIALS.map((t) => {
        const req = trialMonumentReq(t.stage);
        const gated = lvl < req;
        const locked = t.stage > cleared + 1;
        const repeat = t.stage <= cleared;
        const wait = repeat ? (c?.trialDailyAt?.[t.stage - 1] ?? 0) + TRIAL_DAILY_MS - now : 0;
        const share = repeat ? 0.5 : 1;
        const disabled = lvl <= 0 || gated || locked || wait > 0;
        return (
          <div className="card trial-row" key={t.stage} data-trial-stage={t.stage}>
            <div className="row between">
              <b>{repeat ? '✅ ' : gated || locked ? '🔒 ' : ''}Stage {t.stage}: {t.name}</b>
              <span className="muted" style={{ fontSize: 12 }}>{gated ? 'Monument Lv ' + req : 'Power ' + fmt(t.power)}</span>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>{t.enemy} · +{Math.max(1, Math.round(t.medals * share))} medals · +{Math.max(1, Math.round(t.materials * share))} materials · +{Math.round(t.xp * share * (1 + heroXpBonus(s)))} XP to each hero{repeat ? ' (daily repeat, half)' : ''}</div>
            <button className="btn small gold" style={{ marginTop: 4 }} disabled={disabled} onClick={() => {
              dispatchAction({ type: 'game_action', action: 'run_hero_trial', args: [t.stage] }, (st, tm) => runHeroTrial(st, t.stage, tm).error, '🏆 Trial fought');
            }}>{wait > 0 ? 'Repeat in ' + dur(wait) : repeat ? 'Repeat trial' : 'Fight trial'}</button>
          </div>
        );
      })}
    </div>
  );
}
