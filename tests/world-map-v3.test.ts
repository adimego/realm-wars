import { describe, it, expect } from 'vitest';
import { newGame } from '../src/game/sim/engine';
import { zoneAt, legacyZoneAt, gatesOf, migrateOrganicMap, ORGANIC_MAP_VERSION } from '../src/game/sim/kingdom';
import { maskZoneAt, maskBlockedAt, playableLandRatio, maskBytes, MASK_W, MASK_H } from '../src/game/config/zoneMask';
import { footprintOnBlocked } from '../src/game/config/world';
import { clampCamera, minZoomFor } from '../src/ui/cameraClamp';
import { MAP_W, MAP_H } from '../src/game/config/world';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

describe('painted organic continent', () => {
  it('decodes a 900x675 zone mask with the 9 provinces', () => {
    expect(maskBytes().length).toBe(MASK_W * MASK_H);
    const zones = new Set<number>();
    for (let y = 4; y < MAP_H; y += 40) for (let x = 4; x < MAP_W; x += 40) zones.add(maskZoneAt(x, y));
    expect([...zones].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(zoneAt(3600, 2700)).toBe(8);
    expect(zoneAt(900, 700)).toBe(0);
  });

  it('keeps about 65-75% of the canvas as open playable land, with room in every zone', () => {
    const ratio = playableLandRatio();
    expect(ratio).toBeGreaterThanOrEqual(0.65);
    expect(ratio).toBeLessThanOrEqual(0.75);
    const open = new Array(9).fill(0);
    const mask = maskBytes();
    for (let i = 0; i < mask.length; i++) if ((mask[i] & 0x80) === 0) open[mask[i] & 0x0f]++;
    for (let z = 0; z < 9; z++) expect(open[z], 'zone ' + z).toBeGreaterThan(8000);
  });

  it('puts all 12 gates on passable crossings', () => {
    const s = newGame(T0, 3);
    const gates = gatesOf(s);
    expect(gates).toHaveLength(12);
    for (const g of gates) expect(maskBlockedAt(g.x, g.y), g.id).toBe(false);
  });

  it('clamps pan and zoom so the viewport never leaves the map', () => {
    for (const [vw, vh] of [[1280, 800], [390, 844], [844, 390], [1920, 1080]] as const) {
      const minZ = minZoomFor(vw, vh);
      expect(vw / minZ).toBeLessThanOrEqual(MAP_W + 0.01);
      expect(vh / minZ).toBeLessThanOrEqual(MAP_H + 0.01);
      for (const z of [0.05, 0.2, 0.45, 0.8, 1.6, 3]) {
        for (const [x, y] of [[-5000, -5000], [20000, 20000], [-5000, 20000], [20000, -5000], [3600, 2700]] as const) {
          const v = clampCamera({ x, y, z }, vw, vh);
          const halfW = vw / v.z / 2, halfH = vh / v.z / 2;
          expect(v.x - halfW).toBeGreaterThanOrEqual(-0.01);
          expect(v.y - halfH).toBeGreaterThanOrEqual(-0.01);
          expect(v.x + halfW).toBeLessThanOrEqual(MAP_W + 0.01);
          expect(v.y + halfH).toBeLessThanOrEqual(MAP_H + 0.01);
        }
      }
    }
  });

  it('migrates an older grid-map save once, keeping each entity in its old zone', () => {
    const s = newGame(T0, 5);
    const k = s.kingdom!;
    delete k.mapVersion;
    const town = s.towns.find((t) => t.owner !== 'player')!;
    town.x = 30; town.y = 30; // ocean corner
    const oldZone = legacyZoneAt(town.x, town.y);
    const node = s.nodes[0];
    node.x = 7160; node.y = 40;
    const gate = k.gates[0];
    const owner = gate.owner;
    const garrison = { ...gate.garrison };
    migrateOrganicMap(s);
    expect(k.mapVersion).toBe(ORGANIC_MAP_VERSION);
    expect(footprintOnBlocked(town.x, town.y, 'castle')).toBe(false);
    expect(zoneAt(town.x, town.y)).toBe(oldZone);
    expect(footprintOnBlocked(node.x, node.y, 'other')).toBe(false);
    expect(gate.owner).toBe(owner);
    expect(gate.garrison).toEqual(garrison);
    const snap = JSON.stringify(s.towns.map((t) => [t.x, t.y]));
    migrateOrganicMap(s);
    expect(JSON.stringify(s.towns.map((t) => [t.x, t.y]))).toBe(snap);
  });
});
