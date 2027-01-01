import { describe, it, expect, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newGame } from '../src/game/sim/engine';
import {
  allianceTerritory, botConsiderTerritory, emergencyRepair, processTerritory, resolveStructureAttack,
  reinforceStructure, structureById, structureCombatHook,
} from '../src/game/sim/territory';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, serializeMultiplayerWorld,
  deserializeMultiplayerWorld, migrateMultiplayerWorld, projectStateForPlayer,
} from '../src/game/sim/multiplayer';
import { loadGame, serialize, deserialize, SAVE_KEY } from '../src/game/save/save';
import { structureWallTarget, wallMissingNow, WALL_FULL_REPAIR_MS } from '../src/game/sim/wallDurability';
import { TerritoryPanel } from '../src/ui/Territory';
import type { GameState, Troops } from '../src/game/sim/types';
import { seedLegacyRivalAlliances } from './legacyAlliances';

const T0 = new Date(2026, 5, 1, 12).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const originalHook = structureCombatHook.current;
afterEach(() => { structureCombatHook.current = originalHook; });

function quiet(s: GameState) {
  for (const t of s.towns) t.troops = {};
  for (const a of s.territory?.alliances ?? []) a.treasury = { wood: 0, stone: 0, gold: 0 };
  for (const a of s.territory?.alliances ?? []) a.aiNextAt = s.lastTick + 24 * HOUR;
}

function prepare(s: GameState, attacker: string) {
  s.tutorial.active = false;
  seedLegacyRivalAlliances(s, true);
  const key = s.kingdom!.aiAlliances[0].id;
  const a = allianceTerritory(s, key)!;
  const st = a.structures.find((x) => x.kind === 'watchpost' && x.status === 'intact')!;
  expect(st).toBeTruthy();
  quiet(s);
  for (let i = 0; i < 2; i++) {
    const r = resolveStructureAttack(s, attacker, st.id, { royalLancer: 5000, catapult: 5 } as Troops, s.lastTick);
    expect(r?.burning).toBe(true);
  }
  // Ensure there is durability damage to compare across saves.
  if (!(st.wallMissing! > 0)) { st.wallMissing = 1320; st.wallAt = s.lastTick; }
  expect(st.burnStartedAt).toBe(s.lastTick);
  expect(st.burnEndsAt).toBe(s.lastTick + 20 * MIN);
  return { key, a, st, bot: s.kingdom!.aiAlliances[0].members[0] };
}

function panel(s: GameState, id: string) {
  return renderToStaticMarkup(createElement(TerritoryPanel, {
    s, now: s.lastTick, id, close: () => {}, act: () => null,
  } as any));
}

function expectDamage(s: GameState, id: string, saved: { missing: number; at: number }) {
  const st = structureById(s, id)!;
  expect(st.wallMissing).toBe(saved.missing);
  expect(st.wallAt).toBe(saved.at);
  expect(wallMissingNow(structureWallTarget(st), s.lastTick)).toBeCloseTo(
    Math.max(0, saved.missing - 3960 * Math.max(0, s.lastTick - saved.at) / WALL_FULL_REPAIR_MS), 5);
  expect(wallMissingNow(structureWallTarget(st), saved.at + WALL_FULL_REPAIR_MS)).toBe(0);
}

describe('burning structures persist and continue in the background', () => {
  it('leaves fires burning until reinforcements arrive or a last-resort repair is needed', () => {
    const s = newGame(T0, 42);
    const { key, a, st, bot } = prepare(s, 'player');
    structureCombatHook.current = { ...originalHook!, awake: () => true };
    a.treasury = { wood: 100000, stone: 100000, gold: 100000 };
    for (const minute of [1, 10, 17]) {
      a.aiNextAt = 0;
      botConsiderTerritory(s, bot, T0 + minute * MIN);
      processTerritory(s, T0 + minute * MIN);
      expect(structureById(s, st.id)?.status).toBe('burning');
    }
    const copy = deserialize(serialize(s))!;
    const missing = copy.territory!.alliances.find((x) => x.allianceKey === key)!.structures.find((x) => x.id === st.id)!.wallMissing;
    expect(reinforceStructure(copy, bot, st.id, { militia: 20 }, T0 + 17 * MIN)).toBeNull();
    expect(structureById(copy, st.id)!.status).toBe('intact');
    expect(structureById(copy, st.id)!.wallMissing).toBe(missing);

    const manual = deserialize(serialize(s))!;
    expect(emergencyRepair(manual, bot, st.id, T0 + 17 * MIN)).toBeNull();
    expect(structureById(manual, st.id)!.status).toBe('intact');

    allianceTerritory(s, key)!.treasury = { wood: 100000, stone: 100000, gold: 100000 };
    processTerritory(s, T0 + 18 * MIN);
    expect(structureById(s, st.id)!.status).toBe('intact');
    expect(structureById(s, st.id)!.burnEndsAt).toBeNull();
  });

  it('restores the fire and its panel when a Solo game is reopened, then applies offline expiry', () => {
    const s = newGame(T0, 42);
    const { st } = prepare(s, 'player');
    const saved = { missing: st.wallMissing!, at: st.wallAt! };
    const original = serialize(s);
    let raw = original;
    const storage = { getItem: (k: string) => k === SAVE_KEY ? raw : null, setItem: () => {}, removeItem: () => {} };
    const first = loadGame(storage, T0 + 5 * MIN).state;
    expect(structureById(first, st.id)).toMatchObject({ status: 'burning', burnStartedAt: T0, burnEndsAt: T0 + 20 * MIN });
    expectDamage(first, st.id, saved);
    expect(panel(first, st.id)).toContain('Burning');

    raw = original;
    const later = loadGame(storage, T0 + 21 * MIN).state;
    expect(structureById(later, st.id)).toBeUndefined();
  });

  it('keeps Multiplayer fires running without connected viewers and across a server restart', () => {
    let w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    const { st } = prepare(w.state, w.players.alice.ownerKey);
    const saved = { missing: st.wallMissing!, at: st.wallAt! };
    tickMultiplayerWorld(w, 5 * 60);
    let view = projectStateForPlayer(w, 'alice');
    expect(structureById(view, st.id)).toMatchObject({ status: 'burning', burnStartedAt: T0, burnEndsAt: T0 + 20 * MIN });
    expectDamage(view, st.id, saved);

    w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(w, w.state.lastTick);
    view = projectStateForPlayer(w, 'alice');
    expect(structureById(view, st.id)).toMatchObject({ status: 'burning', burnStartedAt: T0, burnEndsAt: T0 + 20 * MIN });
    expectDamage(view, st.id, saved);
    expect(panel(view, st.id)).toContain('Burning');

    tickMultiplayerWorld(w, 15 * 60);
    expect(structureById(projectStateForPlayer(w, 'alice'), st.id)).toBeUndefined();
  });
});
