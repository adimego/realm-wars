import type { GameState } from '../src/game/sim/types';
import { zoneAt, zoneBounds } from '../src/game/sim/kingdom';

/** The zone holding the player's castle (a random Corner Starting Zone in new games, Southreach for migrated legacy saves). */
export function playerZone(s: GameState): number {
  const p = s.towns.find((t) => t.owner === 'player')!;
  return zoneAt(p.x, p.y);
}

/** Predicate: the entity lies inside the player's starting zone. */
export function inPlayerZone(s: GameState): (e: { x: number; y: number }) => boolean {
  const z = playerZone(s);
  return (e) => zoneAt(e.x, e.y) === z;
}

export { zoneBounds };
