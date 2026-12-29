import { createContext, useContext } from 'react';
import type { GameState } from '../game/sim/types';
import { sendScout } from '../game/sim/scout';
import { isAlly } from '../game/sim/alliances';
import type { PlayerCommand } from '../game/sim/multiplayer';

export type ScoutAct = (fn: (s: GameState, now: number) => string | null, okMsg?: string) => string | null;
export type ScoutDispatch = (command: PlayerCommand, soloFn: (s: GameState, now: number) => string | null, okMsg?: string) => string | null;

export interface ScoutUi {
  dispatch: ScoutDispatch;
  share: (reportId: string) => void;
}
export const ScoutContext = createContext<ScoutUi | null>(null);
export const useScoutUi = () => useContext(ScoutContext);

/** Solo keeps its original local action; multiplayer asks the server to choose and send the scout. */
export function useScoutSender(act: ScoutAct) {
  const ctx = useScoutUi();
  return (targetId: string, message = '🔭 Scouts dispatched'): string | null => {
    if (ctx) return ctx.dispatch({ type: 'send_scout', targetId }, (st, t) => sendScout(st, targetId, t), message);
    return act((st, t) => sendScout(st, targetId, t), message);
  };
}

/** Multiplayer UI: friendly targets should not offer a Scout action. */
export function friendlyScoutTarget(s: GameState, targetId: string): boolean {
  if (!s.multiplayer) return false;
  const owner = s.towns.find((t) => t.id === targetId)?.owner
    ?? s.landmarks?.find((l) => l.id === targetId)?.owner
    ?? s.kingdom?.gates.find((g) => g.id === targetId)?.owner
    ?? s.kingdom?.towers.find((g) => g.id === targetId)?.owner
    ?? null;
  return owner === 'player' || isAlly(s, owner);
}
