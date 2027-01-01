import { useMemo, useState } from 'react';
import type { GameState, Troops } from '../game/sim/types';
import type { AlliedRally } from '../game/sim/allianceTypes';
import { HEROES, type HeroId } from '../game/config/heroes';
import { UNIT_IDS } from '../game/config/units';
import { playerTown, travelMs, troopCount, validateMarch, heroBusy, marchHero } from '../game/sim/engine';
import { findMarchPathForState } from '../game/sim/kingdom';
import { pathLength } from '../game/sim/pathing';
import { territoryMarchMult } from '../game/sim/territory';
import { rallyRoom, rallyLeaderCapacity, splitEmbassyTroops, embassyPop } from '../game/sim/embassy';
import { joinAlliedRally, isAlly } from '../game/sim/alliances';
import type { Act } from './Alliance';
import { RallyTroopPicker, cleanTroops, shareOfGarrison } from './RallyTroops';
import { dur, fmt } from './format';

export function rallyJoinMarches(s: GameState, rallyId: string) {
  return s.marches.find((m) => m.owner === 'player' && m.phase === 'outbound'
    && (m.allianceRole === 'alliedRallyJoin' || m.allianceRole === 'rallyJoin') && m.rallyId === rallyId);
}

/** The same eligibility rules are shown in every rally entry point. */
export function rallyJoinBlockReason(s: GameState, r: AlliedRally, now: number): string | null {
  if (r.joined.some((j) => j.owner === 'player')) return 'You joined this rally.';
  const inbound = rallyJoinMarches(s, r.id);
  if (inbound) {
    const leader = s.towns.find((t) => t.owner === r.leaderId);
    return "Your contingent is marching to " + (leader?.name ?? 'your ally') + "'s castle (" + dur(Math.max(0, inbound.arriveAt - now)) + ').';
  }
  if (r.phase !== 'prep' || now >= r.departsAt) return 'Joining is closed. This rally has already departed.';
  if (r.leaderId === 'player') return 'You are leading this rally.';
  if (!s.alliance?.founded || !isAlly(s, r.leaderId)) return 'That lord is no longer your ally.';
  const p = playerTown(s);
  const leader = s.towns.find((t) => t.owner === r.leaderId);
  if (!leader) return 'The rally leader is no longer available.';
  if (troopCount(p.troops) <= 0) return 'No troops at home. Train or heal troops to join this rally.';
  if (rallyRoom(s, r, r.leaderId) <= 0) return 'This rally is full.';
  const first = UNIT_IDS.find((u) => (p.troops[u] ?? 0) > 0)!;
  return validateMarch(s, 'player', { kind: 'reinforce', targetId: leader.id, troops: { [first]: 1 }, heroId: null });
}

export function RallyJoinControls({ s, r, now, act }: {
  s: GameState; r: AlliedRally; now: number; act: Act;
}) {
  const p = playerTown(s);
  const leader = s.towns.find((t) => t.owner === r.leaderId);
  const [picked, setPicked] = useState<Troops | null>(null);
  const [hero, setHero] = useState<HeroId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const room = rallyRoom(s, r, r.leaderId);
  let initial = shareOfGarrison(s, 0.5);
  if (troopCount(initial) === 0) {
    const first = UNIT_IDS.find((u) => (p.troops[u] ?? 0) > 0);
    if (first) initial[first] = 1;
  }
  initial = splitEmbassyTroops(initial, room)[0];
  if (troopCount(initial) === 0 && room > 0) initial = splitEmbassyTroops(p.troops, Math.min(room, 1))[0];
  const send = cleanTroops(s, picked ?? initial);
  const total = troopCount(send);
  const joined = r.joined.some((j) => j.owner === 'player');
  const inbound = rallyJoinMarches(s, r.id);
  const simple = joined || !!inbound || r.phase !== 'prep' || now >= r.departsAt;
  const blocker = simple ? null : rallyJoinBlockReason(s, r, now);
  const lx = leader?.x, ly = leader?.y, lid = leader?.id;
  const route = useMemo(() => {
    if (lx === undefined || ly === undefined || !lid) return null;
    const path = findMarchPathForState(s, 'player', p.x, p.y, lx, ly, lid, false);
    return {
      length: path ? pathLength(path) : Math.hypot(lx - p.x, ly - p.y),
      mult: territoryMarchMult(s, 'player', p.x, p.y, lx, ly),
    };
    // Gate ownership and territory can change between simulation updates.
  }, [s, p.x, p.y, lx, ly, lid]);

  if (joined) return <div className="diplo-msg">✅ You joined this rally.</div>;
  if (inbound) return <div className="muted diplo-msg">🚩 {rallyJoinBlockReason(s, r, now)}</div>;
  if (r.phase !== 'prep' || now >= r.departsAt) return <div className="muted diplo-msg" role="status">Joining is closed. This rally has already departed.</div>;
  if (blocker) return <div className="muted diplo-msg" role="status">{blocker}</div>;

  const eta = route ? travelMs(s, 'player', route.length, total > 0 ? send : p.troops, marchHero(s, 'player', hero), 'reinforce') / route.mult : 0;
  const heroes = s.heroes.filter((h) => h.unlocked);
  const chosenBusy = !!hero && heroBusy(s, 'player', hero);

  return (
    <div className="diplo-join">
      <div className="muted diplo-msg">Joining closes in {dur(Math.max(0, r.departsAt - now))}.</div>
      <div className="muted diplo-msg">Rally room: <b>{fmt(room)}</b> of {fmt(rallyLeaderCapacity(s, r.leaderId))} pop available · Selected: {fmt(embassyPop(send))} pop</div>
      {embassyPop(send) > room && <div className="diplo-msg" role="alert">Send fewer troops to fit in this rally.</div>}
      <RallyTroopPicker s={s} value={send} onChange={(t) => { setPicked(t); setError(null); }} label="Troops to send to the rally" />
      {heroes.length > 0 && (
        <div className="rally-join-hero">
          <b>Hero</b>
          <div className="row" role="group" aria-label="Hero for rally" style={{ flexWrap: 'wrap', gap: 4 }}>
            <button type="button" className={'btn small' + (hero === null ? '' : ' gold')} aria-pressed={hero === null} onClick={() => setHero(null)}>No hero</button>
            {heroes.map((h) => {
              const busy = heroBusy(s, 'player', h.id);
              return <button type="button" key={h.id} className={'btn small' + (hero === h.id ? '' : ' gold')}
                aria-pressed={hero === h.id} disabled={busy} onClick={() => setHero(h.id)}>
                {HEROES[h.id].name} Lv{h.level}{busy ? ' (busy)' : ''}
              </button>;
            })}
          </div>
        </div>
      )}
      <div className="diplo-msg">March time to {leader?.name ?? 'your ally'}: <b>{dur(eta)}</b></div>
      {eta > 0 && now + eta > r.departsAt && <div className="muted diplo-msg" style={{ fontSize: 12 }}>Your troops may arrive after the scheduled departure. The rally waits a limited time for allies on the way.</div>}
      {chosenBusy && <div className="muted diplo-msg" role="status">That hero is busy. Choose another hero or send no hero.</div>}
      {total === 0 && <div className="muted diplo-msg">Choose at least one troop.</div>}
      {error && <div className="diplo-msg" role="alert">{error}</div>}
      <div className="row diplo-actions">
        <button className="btn" disabled={total <= 0 || chosenBusy || embassyPop(send) > room} onClick={() => {
          const err = act((st, t) => joinAlliedRally(st, r.id, send, hero, t),
            '⚔️ Contingent of ' + fmt(total) + ' marching to join the rally',
            { type: 'game_action', action: 'join_allied_rally', args: [r.id, send, hero] });
          setError(err || null);
        }}>⚔️ Send troops to rally ({fmt(total)})</button>
      </div>
    </div>
  );
}
