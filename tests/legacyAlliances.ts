// Test fixture: recreates the legacy pre-built rival alliances (as older saves have them) so tests of
// AI alliance / territory mechanics keep a rival alliance to work with. Fresh games no longer start with any.
import { zoneAt } from '../src/game/sim/kingdom';
import { bootstrapTerritory } from '../src/game/sim/territory';
import type { GameState } from '../src/game/sim/types';

const LEGACY_DEFS = [
  { id: 'ai_frost', name: 'Frost Legion', tag: 'FRL' },
  { id: 'ai_sun', name: 'Sunsworn Pact', tag: 'SUN' },
  { id: 'ai_ember', name: 'Ember Covenant', tag: 'EMB' },
  { id: 'ai_emerald', name: 'Emerald Wardens', tag: 'EMW' },
];

export function seedLegacyRivalAlliances(s: GameState, withTerritory = true): void {
  const k = s.kingdom!;
  if (k.aiAlliances.length === 0) {
    const home = k.homeZone;
    const groups = [[0, 1], [2, 3], [4, 5], [6, 7]];
    k.aiAlliances = LEGACY_DEFS.map((d) => ({ ...d, members: [] as string[] }));
    const taken = new Set<string>(s.alliance?.members ?? []);
    groups.forEach((zs, gi) => {
      const pool = s.towns.filter((t) => t.owner !== 'player' && s.bots.some((b) => b.id === t.owner) && !taken.has(t.owner))
        .filter((t) => { const z = zoneAt(t.x, t.y); return z !== home && zs.includes(z); })
        .map((t) => t.owner);
      // Spread members across the group's zones like the old shuffled draw, without touching the game RNG.
      pool.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const pick: string[] = [];
      for (let i = 0; i < pool.length && pick.length < 5; i += 2) pick.push(pool[i]);
      for (let i = 1; i < pool.length && pick.length < 5; i += 2) pick.push(pool[i]);
      k.aiAlliances[gi].members = pick;
    });
    k.aiAlliances = k.aiAlliances.filter((a) => a.members.length > 0);
  }
  if (withTerritory) bootstrapTerritory(s, s.lastTick);
}
