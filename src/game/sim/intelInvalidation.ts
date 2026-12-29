// Leaf module for clearing multiplayer scouting intel when a holding changes hands.
import type { GameState } from './types';

let handler: ((s: GameState, ids: string | string[]) => void) | null = null;

export function setHoldingIntelInvalidator(fn: (s: GameState, ids: string | string[]) => void): void {
  handler = fn;
}

export function invalidateHoldingIntel(s: GameState, ids: string | string[]): void {
  if (s.multiplayer) handler?.(s, ids);
}
