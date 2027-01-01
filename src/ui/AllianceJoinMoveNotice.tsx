import type { GameState } from '../game/sim/types';
import { activeJoinMove, joinMoveTimeLeft, JOIN_MOVE_COOLDOWN_MS, joinMoveAlliance } from '../game/sim/allianceJoinMove';
import { hasAllianceTerritory } from '../game/sim/relocation';

export function AllianceJoinMoveNotice({ s, now, selected = false }: { s: GameState; now: number; selected?: boolean }) {
  const move = activeJoinMove(s, 'player', now);
  const town = s.towns.find((t) => t.owner === 'player');
  if (town?.starterAllianceMove?.available) {
    return (
      <div className="reloc-join-move" role="status">
        <b>🎁 Starting free alliance move {move ? 'available' : 'saved'}</b>
        <div>Every lord starts with one free castle move into their alliance’s connected territory, even if you don't control the gates along the way.</div>
        <div><b>Does not expire until used.</b>{!joinMoveAlliance(s, 'player') ? ' It will be ready when you join or found an alliance.' : ''}</div>
        {move && !hasAllianceTerritory(s, 'player') && <div>Your alliance has no connected territory yet.</div>}
        {selected && <div className="reloc-status good">This spot uses your starting free alliance move and does not start a relocation cooldown.</div>}
      </div>
    );
  }
  if (!move) {
    const prev = town?.allianceJoinMove;
    if (!prev || now >= prev.grantedAt + JOIN_MOVE_COOLDOWN_MS || !joinMoveAlliance(s, 'player')) return null;
    return <div className="reloc-note muted">Free alliance move unavailable. You can receive another when joining an alliance in {joinMoveTimeLeft(prev.grantedAt + JOIN_MOVE_COOLDOWN_MS - now)}.</div>;
  }
  return (
    <div className="reloc-join-move" role="status">
      <b>🎁 Free alliance move available</b>
      <div>Welcome to your new alliance! Move your castle once into its connected territory, even if you don't control the gates along the way.</div>
      <div><b>Expires in {joinMoveTimeLeft(move.expiresAt - now)}.</b> Leaving the alliance ends this offer.</div>
      {!hasAllianceTerritory(s, 'player') && <div>Your alliance has no connected territory yet.</div>}
      {selected && <div className="reloc-status good">This spot uses your free alliance move and does not start a relocation cooldown.</div>}
    </div>
  );
}
