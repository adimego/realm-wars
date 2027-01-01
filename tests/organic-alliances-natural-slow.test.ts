import { describe, it, expect } from 'vitest';
import {
  newGame, tick, zoneAt, allianceKeyOf, botConsiderAlliance, botConsiderOrganicFortress, canBotJoinAiAlliance,
  allianceTerritory, bootstrapTerritory, allianceOf, tooCloseToGate, GATE_CLEARANCE, MIN,
} from '../src/game/sim/engine';
import { loadGame, saveGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const HOUR = 60 * MIN;

function mem(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

const town = (s: GameState, id: string) => s.towns.find((t) => t.owner === id)!;
function ready(s: GameState, id: string) { const t = town(s, id); t.buildings.castle = Math.max(t.buildings.castle, 5); t.buildings.embassy = Math.max(t.buildings.embassy ?? 0, 1); }
function wakeAll(s: GameState) { for (const b of s.bots) { b.sleepStart = 3; b.sleepEnd = 3.01; b.groggyWakeAt = null; } }
const aiStructures = (s: GameState) => (s.territory?.alliances ?? []).filter((a) => a.allianceKey !== 'player').flatMap((a) => a.structures);

describe('organic AI alliances: natural long simulation', () => {
  it('in a natural simulation, alliances appear only after lords reach Castle Lv 5 and Embassy Lv 1', () => {
    const s = newGame(T0, 7);
    let firstAt = -1;
    for (let h = 2; h <= 24 * 4; h += 2) {
      // The human develops along with the world, so the hidden pacing limit does not stall every rival.
      const human = town(s, 'player');
      human.buildings.castle = Math.max(human.buildings.castle, Math.min(8, 1 + Math.floor((h - 2) / 6)));
      human.troops.militia = Math.max(human.troops.militia ?? 0, 40 + (h - 2) * 5);
      tick(s, T0 + h * HOUR);
      if (firstAt < 0 && s.kingdom!.aiAlliances.length) firstAt = h;
      for (const ai of s.kingdom!.aiAlliances) {
        expect(ai.members.length).toBeLessThanOrEqual(10);
        for (const m of ai.members) expect(s.alliance?.members.includes(m) ?? false).toBe(false);
      }
    }
    expect(firstAt).toBeGreaterThan(0);
    for (const ai of s.kingdom!.aiAlliances) {
      const founder = town(s, ai.founder ?? ai.members[0]);
      expect(founder.buildings.castle).toBeGreaterThanOrEqual(5);
    }
    // Most Castle Lv 5 lords have built their Embassy by day 4 (not stuck at Embassy 0).
    const c5 = s.bots.map((b) => town(s, b.id)).filter((t) => t.buildings.castle >= 5);
    const emb = c5.filter((t) => (t.buildings.embassy ?? 0) >= 1);
    expect(c5.length).toBeGreaterThan(0);
    expect(emb.length / c5.length).toBeGreaterThan(0.6);
  }, 600_000);

})
