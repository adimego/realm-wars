import type { GameState } from '../game/sim/types';
import { heroBusy, playerTown } from '../game/sim/engine';
import { HEROES, heroXpForLevel, type HeroId } from '../game/config/heroes';
import {
  heroXpBonus, recallHeroTraining, startHeroTraining, trainingList, trainingSlotsAt, trainingXpPerHour, PLAYER_HERO_LEVEL_CAP,
} from '../game/sim/heroTraining';
import { asset } from './assets';
import { dur } from './format';

type DispatchAction = (command: { type: 'game_action'; action: string; args: unknown[] }, soloFn: (s: GameState, now: number) => string | null, okMsg?: string) => string | null;

export function TrainingArena({ s, now, dispatchAction }: { s: GameState; now: number; act?: unknown; dispatchAction: DispatchAction }) {
  const hall = playerTown(s).buildings.herohall ?? 0;
  const slots = trainingSlotsAt(hall);
  const list = trainingList(s);
  const rate = trainingXpPerHour(s);
  const assigned = new Set(list.map((a) => a.heroId));
  const idle = s.heroes.filter((h) => h.unlocked && !assigned.has(h.id) && !heroBusy(s, 'player', h.id) && h.level < PLAYER_HERO_LEVEL_CAP);
  const train = (id: HeroId) => {
    const local = (st: GameState, t: number) => startHeroTraining(st, id, t, (x, h) => heroBusy(x, 'player', h));
    dispatchAction({ type: 'game_action', action: 'train_hero', args: [id] }, local, HEROES[id].name + ' started training');
  };
  const recall = (id: HeroId) => {
    dispatchAction({ type: 'game_action', action: 'recall_hero_training', args: [id] }, (st, t) => recallHeroTraining(st, id, t), HEROES[id].name + ' recalled from training');
  };
  return (
    <div className="training-arena">
      <h3 style={{ margin: '10px 0 4px' }}>🏟️ Training Arena</h3>
      <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
        Idle heroes train here and gain <b>{rate} XP per hour</b> each. Training heroes cannot march or join expeditions until recalled. Recall is instant and keeps the XP earned.
      </p>
      <div className="muted" style={{ fontSize: 12 }}>Slots: <b>{list.length}/{slots}</b> · Hero XP bonus: <b>+{Math.round(heroXpBonus(s) * 100)}%</b></div>
      {Array.from({ length: Math.max(slots, list.length) }, (_, i) => {
        const a = list[i];
        if (!a) return <div className="card training-slot" key={'empty' + i}><span className="muted">Slot {i + 1}: empty</span></div>;
        const h = s.heroes.find((x) => x.id === a.heroId);
        const d = HEROES[a.heroId];
        const elapsed = Math.max(0, now - a.since);
        const earned = Math.max(0, (rate * Math.max(0, now - a.since)) / 3_600_000);
        return (
          <div className="card training-slot row between" key={a.heroId}>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <img className="portrait" src={asset(d.art)} alt="" style={{ width: 36, height: 36 }} />
              <span><b>{d.name}</b> <span className="muted">Lv {h?.level ?? 1}</span><br /><span className="muted" style={{ fontSize: 12 }}>Training for {dur(elapsed)} · about +{Math.floor(earned)} XP{h ? ' · XP ' + Math.floor(h.xp) + '/' + heroXpForLevel(h.level) : ''}</span></span>
            </span>
            <button className="btn small" onClick={() => recall(a.heroId)}>Recall</button>
          </div>
        );
      })}
      {list.length < slots && (
        <div className="card">
          <b>Assign an idle hero</b>
          <div className="row" style={{ gap: 4, marginTop: 4 }}>
            {idle.length === 0 && <span className="muted">No idle heroes right now.</span>}
            {idle.map((h) => <button key={h.id} className="btn small gold" onClick={() => train(h.id)}>{HEROES[h.id].name} Lv{h.level}</button>)}
          </div>
        </div>
      )}
    </div>
  );
}
