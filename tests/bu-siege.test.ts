import { describe, it, expect } from 'vitest';
import { newGame, tick, startMarch, playerTown, gatesOf } from '../src/game/sim/engine';
import type { GameState } from '../src/game/sim/types';
import {
  strikeWall, siegeWallDamage, engineWallDamage, castleWallDurability, wallTargetById, wallDurabilityNow, wallIntegrity,
  migrateWallDurability, STRUCTURE_DURABILITY, WALL_FULL_REPAIR_MS,
} from '../src/game/sim/wallDurability';
import { resolveStructureAttack, type TerritoryStructure } from '../src/game/sim/territory';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { createMultiplayerWorld, migrateMultiplayerWorld, serializeMultiplayerWorld, deserializeMultiplayerWorld } from '../src/game/sim/multiplayer';

const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime();
const HOUR = 3_600_000;

function solo(): GameState {
  const s = newGame(T0, 5);
  s.tutorial.active = false;
  for (const g of gatesOf(s)) g.owner = null;
  return s;
}
function enemy(s: GameState) {
  const p = playerTown(s);
  return s.towns.filter((t) => t.owner !== 'player').sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
}

describe('siege wall durability', () => {
  it('each siege engine deals fixed wall damage by tier, linear in count', () => {
    const s = solo();
    const p = playerTown(s);
    p.buildings.siegeWorkshop = 0;
    expect(engineWallDamage('siegeCart')).toBe(16);
    expect(engineWallDamage('ram')).toBe(24);
    expect(engineWallDamage('catapult')).toBe(48);
    expect(engineWallDamage('trebuchet')).toBe(112);
    expect(engineWallDamage('bombard')).toBe(192);
    expect(engineWallDamage('militia')).toBe(0);
    const d10 = siegeWallDamage(s, [{ owner: 'player', troops: { ram: 10 } }]);
    const d100 = siegeWallDamage(s, [{ owner: 'player', troops: { ram: 100 } }]);
    expect(d100).toBeCloseTo(d10 * 10, 6);
    // Independent of the rest of the army.
    expect(siegeWallDamage(s, [{ owner: 'player', troops: { ram: 10, militia: 5000 } }])).toBeCloseTo(d10, 6);
    // Workshop, research and hero siege bonuses multiply wall damage.
    p.buildings.siegeWorkshop = 10;
    expect(siegeWallDamage(s, [{ owner: 'player', troops: { ram: 10 } }])).toBeCloseTo(d10 * 1.4, 6);
    expect(siegeWallDamage(s, [{ owner: 'player', troops: { ram: 10 }, heroSiege: 0.2 }])).toBeCloseTo(d10 * 1.6, 6);
  });

  it('scales the Walls bonus with remaining durability and breaches at 0', () => {
    const s = solo();
    const e = enemy(s);
    e.buildings.walls = 10;
    const t = wallTargetById(s, e.id)!;
    expect(t.max).toBe(castleWallDurability(10));
    const hit = strikeWall(s, e.id, [{ owner: 'player', troops: { catapult: 50 } }], T0)!;
    expect(hit.damage).toBe(2400);
    expect(hit.integrity).toBeCloseTo((t.max - 2400) / t.max, 6);
    const breach = strikeWall(s, e.id, [{ owner: 'player', troops: { bombard: 500 } }], T0)!;
    expect(breach.after).toBe(0);
    expect(breach.breached).toBe(true);
    expect(breach.integrity).toBe(0);
  });

  it('repairs passively to full in 5 hours', () => {
    const s = solo();
    const e = enemy(s);
    e.buildings.walls = 10;
    const t = () => wallTargetById(s, e.id)!;
    strikeWall(s, e.id, [{ owner: 'player', troops: { bombard: 500 } }], T0);
    expect(wallDurabilityNow(t(), T0)).toBe(0);
    expect(wallIntegrity(t(), T0 + 2.5 * HOUR)).toBeCloseTo(0.5, 3);
    expect(wallIntegrity(t(), T0 + WALL_FULL_REPAIR_MS)).toBe(1);
    expect(wallIntegrity(t(), T0 + 9 * HOUR)).toBe(1);
  });

  it('castle battles apply wall damage at the start and report it', () => {
    const s = solo();
    const p = playerTown(s);
    const e = enemy(s);
    e.buildings.walls = 10;
    p.troops = { ram: 60, militia: 3000 };
    p.buildings.siegeWorkshop = 1;
    e.troops = { militia: 200 };
    const err = startMarch(s, 'player', { kind: 'attack', targetId: e.id, troops: { ram: 60, militia: 3000 }, heroId: null }, s.lastTick);
    expect(err).toBeNull();
    const m = s.marches.find((x) => x.owner === 'player' && x.targetId === e.id)!;
    tick(s, m.arriveAt + 1);
    expect(e.wallMissing ?? 0).toBeGreaterThan(0);
    const rep = s.reports.find((r) => r.title === 'Battle at ' + e.name)!;
    expect(rep).toBeTruthy();
    expect(rep.lines.some((l) => l.includes('Wall damage dealt'))).toBe(true);
    expect(rep.battleDetail?.defense.wall?.damage).toBeGreaterThan(0);
    expect(rep.battleDetail!.defense.wallsPct).toBeLessThan(Math.round(100 * (0.04 * 10 + 0.02 * 2) * 10) / 10 + 0.01);
  });

  it('structures have durability by type and take siege damage', () => {
    const s = solo();
    const p = playerTown(s);
    s.territory ??= { version: 2, alliances: [] } as any;
    const key = s.bots[0].id;
    let a = s.territory!.alliances.find((x) => x.allianceKey === key);
    if (!a) { a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: T0, breaches: [] } as any; s.territory!.alliances.push(a!); }
    const st = { id: 'siege_fort', allianceKey: key, kind: 'fortress', x: p.x + 100, y: p.y, zone: 0, status: 'intact', buildStartedAt: 0, buildEndsAt: 0, builders: [], garrison: { militia: 50 }, garrisonBy: [], burnEndsAt: null, burnStartedAt: null, disconnectedAt: null, footholdUntil: null, linkedGateId: null } as unknown as TerritoryStructure;
    a!.structures.push(st);
    expect(wallTargetById(s, st.id)!.max).toBe(STRUCTURE_DURABILITY.fortress);
    p.buildings.siegeWorkshop = 1;
    const res = resolveStructureAttack(s, 'player', st.id, { trebuchet: 20, militia: 500 }, T0);
    expect(res).toBeTruthy();
    expect(res!.wall?.damage).toBe(Math.round(20 * 112 * 1.04));
    expect(st.wallMissing).toBeGreaterThan(0);
    const lm = (s.landmarks ?? [])[0];
    if (lm) expect(wallTargetById(s, lm.id)!.max).toBeGreaterThan(0);
    const gate = gatesOf(s)[0];
    if (gate) expect(wallTargetById(s, gate.id)!.max).toBe(STRUCTURE_DURABILITY.gate);
  });

  it('migration leaves existing castles and structures at full durability', () => {
    const s = solo();
    migrateWallDurability(s);
    for (const t of s.towns) expect(wallIntegrity(wallTargetById(s, t.id)!, T0)).toBe(1);
    const store: Record<string, string> = {};
    const storage: StorageLike = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
    const e = enemy(s);
    e.buildings.walls = 8;
    strikeWall(s, e.id, [{ owner: 'player', troops: { ram: 30 } }], s.lastTick);
    const missing = e.wallMissing!;
    expect(missing).toBeGreaterThan(0);
    saveGame(storage, s);
    const loaded = loadGame(storage, s.lastTick).state;
    expect(loaded.towns.find((t) => t.id === e.id)!.wallMissing).toBeCloseTo(missing, 6);
  });

  it('multiplayer uses the same durability rules and migration defaults', () => {
    const w = createMultiplayerWorld(42, T0);
    migrateMultiplayerWorld(w, T0);
    const s = w.state;
    for (const t of s.towns) { expect(t.wallMissing ?? 0).toBe(0); }
    const t = s.towns[0];
    t.buildings.walls = 12;
    const hit = strikeWall(s, t.id, [{ owner: 'player', troops: { catapult: 40 } }], T0)!;
    expect(hit.damage).toBe(1920);
    const back = deserializeMultiplayerWorld(serializeMultiplayerWorld(w))!;
    expect(back.state.towns.find((x) => x.id === t.id)!.wallMissing).toBe(1920);
    expect(castleWallDurability(12)).toBe(wallTargetById(back.state, t.id)!.max);
  });
});
