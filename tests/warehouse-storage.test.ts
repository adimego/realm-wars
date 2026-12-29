import { describe, it, expect } from 'vitest';
import { newGame, tick, playerTown, storageCap, buildingCost, upgradeBuilding } from '../src/game/sim/engine';
import { getBuildingUpgradeEffects, warehouseProtection, warehouseProtectionAt } from '../src/game/sim/city';
import { cityStorageAt, storageAtLevel, warehouseStorageAt, WAREHOUSE_STORAGE, milestoneCount } from '../src/game/config/progression';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { createMultiplayerWorld, joinMultiplayerWorld, projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown } from '../src/game/sim/multiplayer';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const f = (n: number) => n.toLocaleString('en-US');

describe('Warehouse resource storage', () => {
  it('keeps Castle storage, adds storage for every Warehouse level, and preserves protection', () => {
    const s = newGame(T0, 7);
    const p = playerTown(s);
    expect(WAREHOUSE_STORAGE).toHaveLength(25);
    for (let c = 1; c <= 25; c++) {
      p.buildings.castle = c;
      p.buildings.warehouse = 0;
      expect(storageCap(p)).toBe(storageAtLevel(c));
      for (let w = 1; w <= 25; w++) {
        p.buildings.warehouse = w;
        p.buildings.castle = c;
        expect(storageCap(p)).toBe(storageAtLevel(c) + warehouseStorageAt(w));
        if (w > 0) expect(warehouseStorageAt(w)).toBeGreaterThan(warehouseStorageAt(w - 1));
        expect(warehouseProtection(p)).toBe(80 * w + 200 * milestoneCount(w));
        expect(warehouseProtectionAt(w)).toBe(warehouseProtection(p));
      }
    }
    p.buildings.castle = 5;
    p.buildings.warehouse = 3;
    expect(storageCap(p)).toBe(5000);
    delete (p.buildings as Partial<typeof p.buildings>).warehouse;
    expect(storageCap(p)).toBe(3000);
  });

  it('lets a matched Warehouse hold every later Castle upgrade', () => {
    for (let c = 1; c < 25; c++) {
      const cap = cityStorageAt(c, c);
      for (const v of Object.values(buildingCost('castle', c + 1))) expect(cap).toBeGreaterThan(v);
    }
  });

  it('shows matching totals in construction and upgrade previews', () => {
    const s = newGame(T0, 7);
    const p = playerTown(s);
    p.buildings.castle = 5;
    for (const w of [0, 3, 24]) {
      p.buildings.warehouse = w;
      const effects = getBuildingUpgradeEffects(s, p, 'warehouse', w, w + 1);
      expect(effects.find(e => e.label === 'Warehouse storage bonus')).toMatchObject({ from: f(warehouseStorageAt(w)), to: f(warehouseStorageAt(w + 1)) });
      expect(effects.find(e => e.label === 'Storage per resource')).toMatchObject({ from: f(storageCap(p)), to: f(cityStorageAt(5, w + 1)) });
      expect(effects.find(e => e.label === 'Protected per resource')).toMatchObject({ from: f(warehouseProtectionAt(w)), to: f(warehouseProtectionAt(w + 1)) });
      const castle = getBuildingUpgradeEffects(s, p, 'castle', 5, 6);
      expect(castle.find(e => e.label === 'Storage per resource')).toMatchObject({ from: f(storageCap(p)), to: f(cityStorageAt(6, w)) });
    }
  });

  it('refreshes production limits when the Warehouse is completed', () => {
    const s = newGame(T0, 7);
    const p = playerTown(s);
    s.bots = [];
    p.buildings.castle = 5;
    p.buildings.warehouse = 3;
    p.resources = { food: 5000, wood: 5000, stone: 5000, gold: 5000 };
    tick(s, T0 + 1000);
    expect(p.resources.wood).toBe(5000);

    // Start and finish an actual upgrade after the production cache has been populated.
    expect(upgradeBuilding(s, 'player', 'warehouse', s.lastTick)).toBeNull();
    const end = p.buildQueue[0].endsAt;
    const wood = p.resources.wood;
    p.resources.wood = 5000;
    tick(s, end);
    expect(p.buildings.warehouse).toBe(4);
    tick(s, end + 60 * 60 * 1000);
    expect(wood).toBeLessThan(5000);
    expect(storageCap(p)).toBe(5500);
    expect(p.resources.wood).toBeGreaterThan(5000);
    expect(p.resources.wood).toBeLessThanOrEqual(5500);
    tick(s, end + 24 * 60 * 60 * 1000);
    expect(p.resources.wood).toBe(5500);
  });

  it('applies to existing Solo and Multiplayer saves without changing stored resources', () => {
    const s = newGame(T0, 7);
    const p = playerTown(s);
    p.buildings.castle = 5;
    p.buildings.warehouse = 3;
    p.resources = { food: 480, wood: 1140, stone: 1850, gold: 1600 };
    const m = new Map<string, string>();
    const storage: StorageLike = { getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: k => void m.delete(k) };
    saveGame(storage, s);
    const loaded = loadGame(storage, T0).state;
    expect(storageCap(playerTown(loaded))).toBe(5000);
    expect(playerTown(loaded).resources).toEqual(p.resources);

    let w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    const t = humanTown(w, 'alice')!;
    t.buildings.castle = 5;
    t.buildings.warehouse = 3;
    t.resources = { ...p.resources };
    w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(storageCap(humanTown(w, 'alice')!)).toBe(5000);
    expect(humanTown(w, 'alice')!.resources).toEqual(p.resources);
    expect(storageCap(playerTown(projectStateForPlayer(w, 'alice')))).toBe(5000);
  });
});
