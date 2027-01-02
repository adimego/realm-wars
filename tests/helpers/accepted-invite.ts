import '../../src/game/sim/engine';
import type { GameState } from '../../src/game/sim/types';
import type { MultiplayerWorld } from '../../src/game/sim/multiplayer';
import { inviteToAlliance } from '../../src/game/sim/alliances';
import { botInviteLogin } from '../../src/game/sim/botInvites';

/** Fixture for tests about existing membership: send an invitation and accept it at a later login. */
export function inviteAndAccept(s: GameState, botId: string, now: number): string | null {
  const why = inviteToAlliance(s, botId, now);
  if (why) return why;
  const b = s.bots.find((x) => x.id === botId)!;
  const inactiveFrom = b.routine?.inactiveFrom, inactiveUntil = b.routine?.inactiveUntil;
  if (b.routine) { delete b.routine.inactiveFrom; delete b.routine.inactiveUntil; }
  try {
    botInviteLogin(s, b, Math.max(now, s.lastTick), true);
  } finally {
    if (b.routine) {
      if (inactiveFrom !== undefined) b.routine.inactiveFrom = inactiveFrom;
      if (inactiveUntil !== undefined) b.routine.inactiveUntil = inactiveUntil;
    }
  }
  return null;
}

export function acceptWorldInvite(w: MultiplayerWorld, botId: string): void {
  const b = w.state.bots.find((x) => x.id === botId);
  if (!b) return;
  const inactiveFrom = b.routine?.inactiveFrom, inactiveUntil = b.routine?.inactiveUntil;
  if (b.routine) { delete b.routine.inactiveFrom; delete b.routine.inactiveUntil; }
  try {
    botInviteLogin(w.state, b, w.state.lastTick, true);
  } finally {
    if (b.routine) {
      if (inactiveFrom !== undefined) b.routine.inactiveFrom = inactiveFrom;
      if (inactiveUntil !== undefined) b.routine.inactiveUntil = inactiveUntil;
    }
  }
}
