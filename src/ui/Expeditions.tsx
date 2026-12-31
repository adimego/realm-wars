import { useState } from 'react';
import type { GameState, Troops } from '../game/sim/types';
import { playerTown, heroBusy } from '../game/sim/engine';
import {
  EXPEDITIONS, EXPEDITION_STAGES, expeditionState, expeditionBlockReason, startExpedition, bestExpeditionSquad,
  expeditionSquadPower, expeditionEnemyPower, expeditionRewards, activeExpeditions, expeditionSlotsAt, expeditionDurationMs,
  expeditionTierName, expeditionTierTavernReq, EXPEDITION_TIER_UNLOCKS,
} from '../game/sim/expeditions';
import { heroTraining } from '../game/sim/heroTraining';
import { UNIT_IDS, UNITS } from '../game/config/units';
import { HEROES, type HeroId } from '../game/config/heroes';
import type { Act } from './Alliance';
import { dur, fmt } from './format';
import { useScoutUi } from './ScoutContext';

/** Hero Expeditions: timed hero + troop missions that replaced Tavern Bounties and Hero Stage Trials. */
export function ExpeditionPanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const mp = useScoutUi();
  const p = playerTown(s);
  const e = expeditionState(s);
  const unlocked = s.heroes.filter((h) => h.unlocked);
  const [stage, setStage] = useState<number>(Math.min(EXPEDITION_STAGES, e.cleared + 1));
  const [hero, setHero] = useState<HeroId | null>(unlocked[0]?.id ?? null);
  const [troops, setTroops] = useState<Troops>({});
  const why = expeditionBlockReason(s);
  const st = EXPEDITIONS[stage - 1];
  const underway = activeExpeditions(e);
  const tavernLvl = p.buildings.tavern ?? 0;
  const slots = expeditionSlotsAt(tavernLvl);
  const slotsFull = underway.length >= slots;
  const chosen: Troops = {};
  for (const u of UNIT_IDS) { const n = Math.min(troops[u] ?? 0, p.troops[u] ?? 0); if (n > 0) chosen[u] = n; }
  const squad = expeditionSquadPower(s, stage, chosen, hero);
  const enemy = expeditionEnemyPower(st);
  const repeatWait = stage <= e.cleared ? (e.repeatReadyAt[stage - 1] ?? 0) - now : 0;
  return (
    <div className="expeditions">
      <h3 style={{ margin: '6px 0' }}>🧭 Hero Expeditions</h3>
      <p className="muted" style={{ fontSize: 12 }}>Send a hero with real troops from your garrison on a timed expedition (timed missions). On return the squad fights with the full combat formula — hero, all six gear slots, skills, research and class counters. On a win, losses are wounded and go to the Hospital; on a defeat, 75% of losses are wounded and the rest are lost. Wounded beyond the Hospital's free beds are lost. Cleared stages can be repeated after a cooldown for half rewards.</p>
      {why && <div className="card">{why}</div>}
      <div className="card expedition-slots" style={{ fontSize: 12 }}>
        <div><b>Expedition slots:</b> {underway.length}/{slots} · <b>Duration:</b> {Math.round(expeditionDurationMs(s, EXPEDITIONS[0]) / 60000 * 10) / 10} min for Stage 1</div>
        <div className="muted">Rarer tiers: {EXPEDITION_TIER_UNLOCKS.map((t) => t.name + (tavernLvl >= t.tavernLevel ? ' ✅' : ' 🔒 Tavern Lv ' + t.tavernLevel)).join(' · ')}</div>
      </div>
      {underway.map((active) => {
        const a = EXPEDITIONS[active.stage - 1];
        return <div className="card expedition-active" key={active.heroId}><b>🧭 {HEROES[active.heroId].name} is on Stage {active.stage}: {a.name}</b><div className="muted">Returns in {dur(Math.max(0, active.endsAt - now))} · {UNIT_IDS.filter((u) => active.troops[u]).map((u) => active.troops[u] + ' ' + UNITS[u].name).join(', ')}</div></div>;
      })}
      <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
        {EXPEDITIONS.map((x) => {
          const tierLocked = tavernLvl < expeditionTierTavernReq(x.stage);
          const locked = x.stage > e.cleared + 1 || tierLocked;
          const tier = expeditionTierName(x.stage);
          return <button key={x.stage} className={'btn small' + (stage === x.stage ? ' gold' : '')} disabled={x.stage > e.cleared + 1 && !tierLocked} title={x.name + (tier ? ' · ' + tier : '')} onClick={() => setStage(x.stage)}>{x.stage <= e.cleared ? '✅' : locked ? '🔒' : ''}{x.stage}</button>;
        })}
      </div>
      <div className="card">
        <div className="row between"><b>Stage {st.stage}: {st.name}</b><span className="muted">{dur(expeditionDurationMs(s, st))} · {stage <= e.cleared ? 'Cleared (repeat: half rewards)' : 'First clear'}{expeditionTierName(stage) ? ' · ' + expeditionTierName(stage) + ' tier' : ''}</span></div>
        <div className="muted">{st.enemy} · enemy power {fmt(enemy)}</div>
        <div style={{ fontSize: 13 }}>{(() => { const rw = expeditionRewards(s, st.stage, stage <= e.cleared); const res = (['food','wood','stone','gold'] as const).filter((k) => (rw.reward[k] ?? 0) > 0).map((k) => '+' + rw.reward[k] + ' ' + k).join(' · '); return <>Rewards{stage <= e.cleared ? ' (repeat, half)' : ''}: +{rw.xp} hero XP · +{rw.materials} materials · +{rw.medals} medals · +{rw.speedups}m speedups{res ? ' · ' + res : ''}{rw.tavernBonus > 0 ? ' · Tavern +' + Math.round(rw.tavernBonus * 100) + '%' : ''}</>; })()}</div>
        <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
          <span className="muted">Hero:</span>
          {unlocked.map((h) => <button key={h.id} className={'btn small' + (hero === h.id ? ' gold' : '')} disabled={heroBusy(s, 'player', h.id)} onClick={() => setHero(h.id)}>{HEROES[h.id].name}{heroTraining(s, h.id) ? ' (training)' : heroBusy(s, 'player', h.id) ? ' (busy)' : ''}</button>)}
          <button className="btn small best-squad" onClick={() => { const b = bestExpeditionSquad(s, stage); setHero(b.heroId); setTroops(b.troops); }}>⭐ Best Squad</button>
        </div>
        <div className="troop-picks" style={{ marginTop: 6 }}>
          {UNIT_IDS.filter((u) => (p.troops[u] ?? 0) > 0 || (troops[u] ?? 0) > 0).map((u) => (
            <label key={u} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginRight: 8, fontSize: 12 }}>
              {UNITS[u].name} <input type="number" min={0} max={p.troops[u] ?? 0} style={{ width: 64 }} value={troops[u] ?? 0} onChange={(ev) => setTroops({ ...troops, [u]: Math.max(0, Math.min(p.troops[u] ?? 0, Math.floor(+ev.target.value || 0))) })} />
              <span className="muted">/{fmt(p.troops[u] ?? 0)}</span>
            </label>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 12 }}>Squad power {fmt(Math.round(squad))} vs enemy {fmt(enemy)} · {squad > enemy * 1.08 ? 'likely victory' : squad > enemy * 0.92 ? 'close fight' : 'likely defeat'}</div>
        <button className="btn gold" style={{ marginTop: 6 }} disabled={!!why || slotsFull || underway.some((a) => a.stage === stage) || tavernLvl < expeditionTierTavernReq(stage) || repeatWait > 0 || !hero} onClick={() => {
          const local = (s2: GameState, t: number) => startExpedition(s2, stage, hero, chosen, t);
          if (mp && hero) mp.dispatch?.({ type: 'start_expedition', stage, heroId: hero, troops: chosen }, local, '🧭 Expedition departed');
          else act(local, '🧭 Expedition departed');
        }}>
          {tavernLvl < expeditionTierTavernReq(stage) ? 'Needs Tavern Lv ' + expeditionTierTavernReq(stage) : slotsFull ? 'All expedition slots in use' : underway.some((a) => a.stage === stage) ? 'Expedition underway' : repeatWait > 0 ? 'Repeat in ' + dur(repeatWait) : '🧭 Dispatch Expedition'}
        </button>
      </div>
    </div>
  );
}
