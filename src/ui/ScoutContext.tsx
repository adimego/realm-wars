import { createContext, useContext } from 'react';
import type { GameState } from '../game/sim/types';
import { isAlly } from '../game/sim/alliances';
import type { PlayerCommand } from '../game/sim/multiplayer';
import { structureById } from '../game/sim/territory';

export type ScoutAct = (fn: (s: GameState, now: number) => string | null, okMsg?: string) => string | null;
export type ScoutDispatch = (command: PlayerCommand, soloFn: (s: GameState, now: number) => string | null, okMsg?: string) => string | null;

export interface ScoutUi {
  dispatch: ScoutDispatch | null;
  share: ((reportId: string) => void) | null;
  /** Opens the scout count picker for a target. */
  openPicker?: (targetId: string, message?: string) => void;
}
export const ScoutContext = createContext<ScoutUi | null>(null);
export const useScoutUi = () => useContext(ScoutContext);

/** Opens the scout count picker; the player chooses how many trained scouts to send. */
export function useScoutSender(_act: ScoutAct) {
  const ctx = useScoutUi();
  return (targetId: string, message = '🕵️ Scouts dispatched'): string | null => {
    ctx?.openPicker?.(targetId, message);
    return null;
  };
}

/** Multiplayer UI: friendly targets should not offer a Scout action. */
export function friendlyScoutTarget(s: GameState, targetId: string): boolean {
  if (!s.multiplayer) return false;
  const st = structureById(s, targetId);
  if (st) return false;
  const owner = s.towns.find((t) => t.id === targetId)?.owner
    ?? s.landmarks?.find((l) => l.id === targetId)?.owner
    ?? s.kingdom?.gates.find((g) => g.id === targetId)?.owner
    ?? s.kingdom?.towers.find((g) => g.id === targetId)?.owner
    ?? null;
  return owner === 'player' || isAlly(s, owner);
}
