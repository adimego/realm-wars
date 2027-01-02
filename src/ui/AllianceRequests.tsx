import type { GameState } from '../game/sim/types';
import { openAllianceSlots, respondJoinRequest, visibleJoinRequests } from '../game/sim/allianceRequests';
import { relationAllianceOf, isRelationOfficer } from '../game/sim/allianceWars';
import { lordPower } from '../game/sim/power';
import type { Act } from './Alliance';
import { dur, fmt } from './format';
import './allianceRelations.css';

export function canSeeJoinRequests(s: GameState): boolean {
  return !!relationAllianceOf(s, 'player') && isRelationOfficer(s, 'player');
}

export function AllianceRequests({ s, now, act }: { s: GameState; now: number; act: Act }) {
  if (!canSeeJoinRequests(s)) return null;
  const requests = visibleJoinRequests(s, now);
  const mine = relationAllianceOf(s, 'player')!;
  const full = openAllianceSlots(s, mine) <= 0;
  const answer = (id: string, approve: boolean) =>
    act((st, t) => respondJoinRequest(st, 'player', id, approve, t), approve ? 'Join request approved.' : 'Join request declined.',
      { type: 'game_action', action: 'respond_alliance_join_request', args: [id, approve] });
  return (
    <div className="alliance-requests" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="card">
        <h3 style={{ margin: '0 0 6px' }}>📜 Join Requests</h3>
        <div className="muted" style={{ fontSize: 13 }}>The leader and Generals can approve or decline requests. Requests expire after 24 hours.</div>
        {full && requests.length > 0 && <div style={{ fontSize: 13, marginTop: 6, color: '#a85d00' }}>Your alliance has no open member slots.</div>}
      </div>
      {requests.length === 0 && <div className="card"><p style={{ margin: 0 }}>No pending join requests.</p></div>}
      {requests.map((r) => {
        const t = s.towns.find((x) => x.owner === r.lord);
        if (!t) return null;
        return (
          <div className="card alliance-request" key={r.id}>
            <div className="row between" style={{ gap: 8, alignItems: 'center' }}>
              <b style={{ overflowWrap: 'anywhere' }}>{t.name}</b>
              <span className="muted" style={{ fontSize: 12 }}>Expires in {dur(Math.max(0, r.expiresAt - now))}</span>
            </div>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              🏰 Castle Lv {t.buildings.castle ?? 1} · ⚔️ Power {fmt(lordPower(s, t.owner))}
            </div>
            <div className="relation-actions">
              <button type="button" className="btn small blue" disabled={full} onClick={() => answer(r.id, true)}>Approve</button>
              <button type="button" className="btn small" onClick={() => answer(r.id, false)}>Decline</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
