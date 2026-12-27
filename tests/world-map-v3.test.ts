import { describe, it, expect } from 'vitest';
import { newGame } from '../src/game/sim/engine';
import { zoneAt, legacyZoneAt, LEGACY_TO_3RING_ZONE, gatesOf, migrateOrganicMap, ORGANIC_MAP_VERSION, PROMISED_LAND } from '../src/game/sim/kingdom';
import { maskZoneAt, maskBlockedAt, playableLandRatio, maskBytes, MASK_W, MASK_H } from '../src/game/config/zoneMask';
import { footprintOnBlocked, GRAND_PALACE_CENTER, MAP_W, MAP_H } from '../src/game/config/world';
import { clampCamera, minZoomFor } from '../src/ui/cameraClamp';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

describe('painted organic 3-ring continent', () => {
  it('decodes a 1800x1350 zone mask with all 13 provinces', () => {
    expect(maskBytes().length).toBe(MASK_W * MASK_H);
    const zones = new Set<number>();
    for (let y = 4; y < MAP_H; y += 80) for (let x = 4; x < MAP_W; x += 80) zones.add(maskZoneAt(x, y));
    expect([...zones].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(zoneAt(GRAND_PALACE_CENTER.x, GRAND_PALACE_CENTER.y)).toBe(PROMISED_LAND);
  });

  it('keeps ample open playable land across all 13 zones', () => {
    const ratio = playableLandRatio();
    expect(ratio).toBeGreaterThanOrEqual(0.45);
    expect(ratio).toBeLessThanOrEqual(0.65);
    const open = new Array(13).fill(0);
    const mask = maskBytes();
    for (let i = 0; i < mask.length; i++) if ((mask[i] & 0x80) === 0) open[mask[i] & 0x0f]++;
    for (let z = 0; z < 13; z++) expect(open[z], 'zone ' + z).toBeGreaterThan(50_000);
  });

  it('puts all 20 gates on passable crossings', () => {
    const s = newGame(T0, 3);
    const gates = gatesOf(s);
    expect(gates).toHaveLength(20);
    for (const g of gates) expect(maskBlockedAt(g.x, g.y), g.id).toBe(false);
  });

  it('clamps pan and zoom so the viewport never leaves the 14400x10800 map', () => {
    for (const [vw, vh] of [[1280, 800], [390, 844], [844, 390], [1920, 1080]] as const) {
      const minZ = minZoomFor(vw, vh);
      expect(vw / minZ).toBeLessThanOrEqual(MAP_W + 0.01);
      expect(vh / minZ).toBeLessThanOrEqual(MAP_H + 0.01);
      for (const z of [0.04, 0.15, 0.35, 0.8, 1.6, 3]) {
        for (const [x, y] of [[-5000, -5000], [25000, 25000], [-5000, 25000], [25000, -5000], [7200, 5400]] as const) {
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

  it('migrates a mapVersion 3 save cleanly to mapVersion 4 once and idempotently', () => {
    const s = newGame(T0, 5);
    const k = s.kingdom!;
    k.mapVersion = 3;
    const town = s.towns.find((t) => t.owner !== 'player')!;
    town.x = 30; town.y = 30; // legacy NW corner (zone 0 -> mapped to outer zone 7)
    const oldZone = legacyZoneAt(town.x, town.y);
    const node = s.nodes[0];
    node.x = 7160; node.y = 40;
    migrateOrganicMap(s, T0);
    expect(k.mapVersion).toBe(ORGANIC_MAP_VERSION);
    expect(footprintOnBlocked(town.x, town.y, 'castle')).toBe(false);
    expect(zoneAt(town.x, town.y)).toBe(LEGACY_TO_3RING_ZONE[oldZone]);
    expect(footprintOnBlocked(node.x, node.y, 'other')).toBe(false);
    expect(k.gates).toHaveLength(20);
    const snap = JSON.stringify(s.towns.map((t) => [t.x, t.y]));
    migrateOrganicMap(s, T0);
    expect(JSON.stringify(s.towns.map((t) => [t.x, t.y]))).toBe(snap);
  });
});
