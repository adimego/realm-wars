import type { GameState } from '../game/sim/types';
import { ALLIANCE_GENERAL_CAP, allianceGenerals, allianceRank, setAllianceGeneral } from '../game/sim/allianceGenerals';
import type { Act } from './Alliance';

export function AllianceRankBadge({ s, member }: { s: GameState; member: string }) {
  if (!s.alliance?.founded) return null;
  const rank = allianceRank(s, member, 'player');
  return <span className={'standing friendly alliance-rank ' + rank.toLowerCase()} style={rank === 'General' ? { background: 'rgba(170,105,20,0.18)', color: '#784509', fontWeight: 700 } : undefined}>{rank}</span>;
}

export function AllianceRankSummary({ s }: { s: GameState }) {
  if (!s.alliance?.founded) return null;
  const count = allianceGenerals(s, 'player').length;
  return <div className="muted alliance-rank-summary" style={{ fontSize: 12, margin: '6px 0' }}>
    Generals {count}/{ALLIANCE_GENERAL_CAP} · The leader and Generals can start alliance research and construct alliance buildings.
  </div>;
}

export function AllianceRankButton({ s, member, name, act, send }: {
  s: GameState; member: string; name: string; act?: Act;
  send?: (member: string, promote: boolean) => void;
}) {
  if (!s.alliance?.founded || member === 'player' || allianceRank(s, 'player', 'player') !== 'Leader') return null;
  const rank = allianceRank(s, member, 'player');
  if (rank === 'Leader') return null;
  const promote = rank !== 'General';
  const full = promote && allianceGenerals(s, 'player').length >= ALLIANCE_GENERAL_CAP;
  return <button type="button" className={'btn small' + (promote ? ' gold' : '')} disabled={full}
    title={full ? 'An alliance can have at most ' + ALLIANCE_GENERAL_CAP + ' Generals. Demote a General first.' : undefined}
    aria-label={(promote ? 'Promote ' : 'Demote ') + name}
    onClick={() => {
      if (act) act((st) => setAllianceGeneral(st, 'player', member, promote),
        promote ? name + ' is now a General' : name + ' is now a Member',
        { type: 'game_action', action: 'set_alliance_general', args: [member, promote] });
      else send?.(member, promote);
    }}>
    {promote ? 'Promote to General' : 'Demote to Member'}
  </button>;
}
