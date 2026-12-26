import type { GameState } from '../src/game/sim/types';
import { zoneAt, zoneBounds } from '../src/game/sim/kingdom';

/** Turn a fresh kingdom save back into a pre-9-zone save: original 2400x1800 map, no kingdom, 7 landmarks. */
export function toPreKingdom(s: GameState): GameState {
  const player = s.towns.find((t) => t.owner === 'player')!;
  const hz = zoneAt(player.x, player.y);
  const hb = zoneBounds(hz);
  const inHome = (e: { x: number; y: number }) => zoneAt(e.x, e.y) === hz;
  // Inverse of the kingdom layout: Southreach was mirrored in x, corner starts were translated.
  const back = (o: { x: number; y: number }) => { o.x = hz === 5 ? 4800 - o.x : o.x - hb.x0; o.y = o.y - hb.y0; };
  const homeOwners = new Set(s.towns.filter(inHome).map((t) => t.owner));
  s.towns = s.towns.filter(inHome);
  s.bots = s.bots.filter((b) => homeOwners.has(b.id));
  if (s.botHeroes) s.botHeroes = s.botHeroes.filter((b) => homeOwners.has(b.owner));
  s.nodes = s.nodes.filter(inHome);
  s.monsters = s.monsters.filter(inHome);
  for (const t of s.towns) back(t);
  for (const n of s.nodes) back(n);
  for (const m of s.monsters) back(m);
  s.landmarks = (s.landmarks ?? []).filter((l) => ['harvest', 'forge', 'valor', 'wisdom', 'iron', 'fury', 'citadel'].includes(l.key)).map((l) => ({ ...l, x: 1200, y: 900 }));
  delete s.kingdom;
  return s;
}
