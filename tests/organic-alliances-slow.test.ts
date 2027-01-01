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

describe('organic AI alliances: long simulation', () => {
  it('Embassy-ready lords organically found alliances, recruit within the capped size, and raise a Fortress under construction', () => {
    const s = newGame(T0, 3);
    wakeAll(s);
    for (const b of s.bots) ready(s, b.id);
    const playerAllies = s.bots.slice(-2).map((b) => b.id);
    allianceOf(s).founded = true;
    allianceOf(s).members = [...playerAllies];
    let sawBuildingFortress = false;
    let now = T0;
    const foundedAt: number[] = [];
    let known = 0;
    for (let i = 0; i < 240; i++) {
      now += 15 * MIN;
      for (const b of s.bots) { botConsiderAlliance(s, b.id, now); botConsiderOrganicFortress(s, b.id, now); }
      tick(s, now);
      if (s.kingdom!.aiAlliances.length > known) { foundedAt.push(now); known = s.kingdom!.aiAlliances.length; }
      for (const ai of s.kingdom!.aiAlliances) {
        const fort = allianceTerritory(s, ai.id)?.structures.find((x) => x.kind === 'fortress');
        if (fort?.status === 'building') sawBuildingFortress = true;
      }
      for (const ai of s.kingdom!.aiAlliances) expect(ai.members.length).toBeLessThanOrEqual(10);
    }
    const ais = s.kingdom!.aiAlliances;
    expect(ais.length).toBeGreaterThan(0);
    expect(ais.length).toBeLessThanOrEqual(20);
    expect(ais.every((a) => a.organic)).toBe(true);
    expect(new Set(ais.map((a) => a.tag)).size).toBe(ais.length);
    expect(new Set(ais.map((a) => a.name)).size).toBe(ais.length);
    // Foundings are spread out by the kingdom-wide cooldown, not all at once.
    for (let i = 1; i < foundedAt.length; i++) expect(foundedAt[i] - foundedAt[i - 1]).toBeGreaterThanOrEqual(45 * MIN);
    // Recruitment happened: at least one alliance grew past its founder, none above 10, no player allies poached.
    expect(Math.max(...ais.map((a) => a.members.length))).toBeGreaterThan(1);
    const all = ais.flatMap((a) => a.members);
    expect(new Set(all).size).toBe(all.length);
    for (const id of playerAllies) expect(all).not.toContain(id);
    // Fortresses were raised as construction sites (real timer), in valid ground clear of gates, and finished over time.
    expect(sawBuildingFortress).toBe(true);
    const forts = ais.map((a) => allianceTerritory(s, a.id)?.structures.find((x) => x.kind === 'fortress')).filter((x) => !!x);
    expect(forts.length).toBeGreaterThan(0);
    for (const f of forts) expect(tooCloseToGate(f!.x, f!.y, 'castle', GATE_CLEARANCE.castle)).toBe(false);
    expect(forts.some((f) => f!.status === 'intact')).toBe(true);
    // Watchpost expansion takes over after the Fortress stands.
    expect(ais.some((a) => (allianceTerritory(s, a.id)?.structures ?? []).some((x) => x.kind === 'watchpost'))).toBe(true);
  }, 600_000);

})

