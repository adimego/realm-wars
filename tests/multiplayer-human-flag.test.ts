import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, joinMultiplayerWorld, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld,
} from '../src/game/sim/multiplayer';

const T0 = 1_800_000_000_000;

describe('multiplayer human flag in projection', () => {
  it('marks real players as human and every other castle as not human, exposing only a boolean', () => {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
    joinMultiplayerWorld(w, { userId: 'carol', lordName: 'Carol' });

    // Simulate a restored live-world snapshot: the flag is derived, never stored.
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(serializeMultiplayerWorld(restored)).not.toContain('isHuman');

    const humanKeys = new Set(Object.values(restored.players).map((p) => p.ownerKey));
    for (const viewer of ['alice', 'bob', 'carol']) {
      const view = projectStateForPlayer(restored, viewer);
      expect(view.multiplayer).toBe(true);
      const own = view.towns.find((t) => t.owner === 'player')!;
      expect(own.isHuman).toBe(true);
      let humans = 0, bots = 0;
      for (const t of view.towns) {
        if (t.owner === 'player') continue;
        if (humanKeys.has(t.owner)) { expect(t.isHuman).toBe(true); humans++; }
        else { expect(t.isHuman).toBe(false); bots++; }
      }
      expect(humans).toBe(2);
      expect(bots).toBeGreaterThan(0);
      // No other per-castle human/bot metadata is added.
      for (const t of view.towns) expect(Object.keys(t).filter((k) => /human|bot|mind|personality|schedule/i.test(k))).toEqual(['isHuman']);
    }
  });
});
