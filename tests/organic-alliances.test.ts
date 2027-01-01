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
  }, 360_000);

  it('in a natural simulation, alliances appear only after lords reach Castle Lv 5 and Embassy Lv 1', () => {
    const s = newGame(T0, 7);
    let firstAt = -1;
    for (let h = 2; h <= 24 * 4; h += 2) {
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
  }, 300_000);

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
