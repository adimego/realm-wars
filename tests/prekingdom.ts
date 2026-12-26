import type { GameState } from '../src/game/sim/types';

/** Turn a fresh kingdom save back into a pre-9-zone save: original 2400x1800 map, no kingdom, 7 landmarks. */
export function toPreKingdom(s: GameState): GameState {
  const inHome = (e: { x: number; y: number }) => e.x >= 2400 && e.x < 4800 && e.y >= 3600;
  const back = (o: { x: number; y: number }) => { o.x = 4800 - o.x; o.y = o.y - 3600; };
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
