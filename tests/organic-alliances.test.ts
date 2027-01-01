// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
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

describe('organic AI alliances', () => {
  it('fresh games start with no rival alliances and no rival territory structures, every bot solo at Castle Lv 1', () => {
    for (const seed of [1, 2, 3, 7, 11, 22, 42, 50, 77, 99, 123, 3413]) {
      const s = newGame(T0, seed);
      expect(s.kingdom!.aiAlliances).toEqual([]);
      tick(s, T0 + MIN);
      bootstrapTerritory(s, s.lastTick);
      expect(s.kingdom!.aiAlliances).toHaveLength(0);
      expect(aiStructures(s)).toHaveLength(0);
      for (const b of s.bots) {
        expect(town(s, b.id).buildings.castle).toBe(1);
        expect(town(s, b.id).buildings.embassy ?? 0).toBe(0);
        expect(allianceKeyOf(s, b.id)).toBe(b.id);
      }
    }
  });

  it('bots below Castle Lv 5 or Embassy Lv 1 cannot found or join a rival alliance', () => {
    const s = newGame(T0, 5);
    wakeAll(s);
    // Everyone Embassy-ready except two lords: one at Castle Lv 4, one at Castle Lv 6 without an Embassy.
    for (const b of s.bots) ready(s, b.id);
    const [low, noEmb] = s.bots.map((b) => b.id);
    town(s, low).buildings.castle = 4;
    town(s, noEmb).buildings.embassy = 0;
    expect(canBotJoinAiAlliance(s, low)).toBe(false);
    expect(canBotJoinAiAlliance(s, noEmb)).toBe(false);
    let now = T0;
    for (let i = 0; i < 400; i++) {
      now += 10 * MIN;
      s.kingdom!.aiPolitics = { ...s.kingdom!.aiPolitics, nextFoundAt: 0 };
      for (const ai of s.kingdom!.aiAlliances) ai.nextRecruitAt = 0;
      for (const b of s.bots) { botConsiderAlliance(s, b.id, now); botConsiderOrganicFortress(s, b.id, now); }
    }
    const members = new Set(s.kingdom!.aiAlliances.flatMap((a) => a.members));
    expect(members.has(low)).toBe(false);
    expect(members.has(noEmb)).toBe(false);
    expect(s.kingdom!.aiAlliances.length).toBeGreaterThan(0);
    for (const id of members) {
      expect(town(s, id).buildings.castle).toBeGreaterThanOrEqual(5);
      expect(town(s, id).buildings.embassy ?? 0).toBeGreaterThanOrEqual(1);
    }
  });

  it('a sleeping or player-allied lord is never pulled into a rival alliance', () => {
    const s = newGame(T0, 9);
    for (const b of s.bots) ready(s, b.id);
    const playerAllies = s.bots.slice(0, 3).map((b) => b.id);
    allianceOf(s).founded = true;
    allianceOf(s).members = [...playerAllies];
    for (const id of playerAllies) expect(canBotJoinAiAlliance(s, id)).toBe(false);
    // Everyone asleep: bot visits never run, so nothing forms.
    for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 23.99; b.nextLoginAt = T0; }
    tick(s, T0 + 6 * HOUR);
    expect(s.kingdom!.aiAlliances).toHaveLength(0);
    wakeAll(s);
    let now = s.lastTick;
    for (let i = 0; i < 300; i++) {
      now += 10 * MIN;
      s.kingdom!.aiPolitics = { ...s.kingdom!.aiPolitics, nextFoundAt: 0 };
      for (const ai of s.kingdom!.aiAlliances) ai.nextRecruitAt = 0;
      for (const b of s.bots) botConsiderAlliance(s, b.id, now);
    }
    expect(s.kingdom!.aiAlliances.length).toBeGreaterThan(0);
    for (const ai of s.kingdom!.aiAlliances) for (const id of playerAllies) expect(ai.members).not.toContain(id);
    for (const id of playerAllies) expect(allianceKeyOf(s, id)).toBe('player');
  });

  it('older saves keep their pre-built rival alliances and territory structures', () => {
    const s = newGame(T0, 42);
    seedLegacyRivalAlliances(s);
    const before = s.kingdom!.aiAlliances.map((a) => ({ id: a.id, members: [...a.members] }));
    const structs = aiStructures(s).length;
    expect(before.length).toBeGreaterThan(0);
    expect(structs).toBeGreaterThan(0);
    const st = mem();
    saveGame(st, s);
    expect(st.getItem(SAVE_KEY)).toBeTruthy();
    const loaded = loadGame(st, T0 + 30 * MIN).state;
    expect(loaded.kingdom!.aiAlliances.map((a) => ({ id: a.id, members: a.members }))).toEqual(before);
    expect(aiStructures(loaded).filter((x) => x.kind === 'fortress').length).toBeGreaterThan(0);
    tick(loaded, T0 + 3 * HOUR);
    expect(loaded.kingdom!.aiAlliances.length).toBeGreaterThanOrEqual(before.length);
    void zoneAt;
  });
});
