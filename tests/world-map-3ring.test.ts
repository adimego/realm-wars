import { describe, it, expect } from 'vitest';
import { newGame, startMarch, playerTown, marchPosition } from '../src/game/sim/engine';
import {
  ZONES, OUTER_ZONE_IDS, MIDDLE_ZONES, PROMISED_LAND,
  gatesOf, zoneAt, zoneCenter, crossZoneBlock, openSpotNear,
  migrateOrganicMap, ORGANIC_MAP_VERSION, CANONICAL_GATE_SPECS,
  computeMarchPathForState,
} from '../src/game/sim/kingdom';
import { segmentHitsBlocked, pathLength } from '../src/game/sim/pathing';
import { maskBytes, maskBlockedAt, maskZoneAt, MASK_W, MASK_H, MASK_CELL } from '../src/game/config/zoneMask';
import { MAP_W, MAP_H, GRAND_PALACE_CENTER, footprintOnBlocked } from '../src/game/config/world';
import { publicView } from '../src/game/sim/index';

const T0 = new Date(2026, 11, 27, 12, 0, 0).getTime();

describe('14,400x10,800 13-zone 3-ring overworld & strict gate routing', () => {
  it('defines 13 zones (8 outer, 4 middle, 1 Promised Land) and 20 gates with 0 middle-to-middle flanking gates', () => {
    expect(MAP_W).toBe(14400);
    expect(MAP_H).toBe(10800);
    expect(ZONES).toHaveLength(13);
    expect(OUTER_ZONE_IDS).toHaveLength(8);
    expect(MIDDLE_ZONES).toHaveLength(4);
    expect(PROMISED_LAND).toBe(12);

    const outerGates = CANONICAL_GATE_SPECS.filter((g) => g.kind === 'outer');
    const borderGates = CANONICAL_GATE_SPECS.filter((g) => g.kind === 'border');
    const innerGates = CANONICAL_GATE_SPECS.filter((g) => g.kind === 'promised');
    expect(CANONICAL_GATE_SPECS).toHaveLength(20);
    expect(outerGates).toHaveLength(8);
    expect(borderGates).toHaveLength(8);
    expect(innerGates).toHaveLength(4);

    // Verify 0 middle-to-middle gates (the 4 N/E/S/W middle ridges are strictly solid)
    const midSet = new Set(MIDDLE_ZONES);
    const midToMid = CANONICAL_GATE_SPECS.filter((g) => midSet.has(g.a) && midSet.has(g.b));
    expect(midToMid).toHaveLength(0);
  });

  it('places every single one of the 20 gates on passable terrain connecting its exact two zones', () => {
    const s = newGame(T0, 17);
    const gates = gatesOf(s);
    expect(gates).toHaveLength(20);
    for (const g of gates) {
      expect(maskBlockedAt(g.x, g.y), g.id + ' center should be open').toBe(false);
      // Verify both zones g.a and g.b have open land within 240px of the gate center
      let hasA = false, hasB = false;
      for (let dy = -240; dy <= 240; dy += 16) {
        for (let dx = -240; dx <= 240; dx += 16) {
          const x = g.x + dx, y = g.y + dy;
          if (maskBlockedAt(x, y)) continue;
          const z = maskZoneAt(x, y);
          if (z === g.a) hasA = true;
          if (z === g.b) hasB = true;
        }
      }
      expect(hasA, g.id + ' connects to zone ' + g.a).toBe(true);
      expect(hasB, g.id + ' connects to zone ' + g.b).toBe(true);
    }
  });

  it('keeps ALL non-pass zone borders (mountains, rivers, cliffs, moat) strictly blocked with 0 border leaks', () => {
    const d = maskBytes();
    const gateByPair = new Map<string, { x: number; y: number }[]>();
    for (const g of CANONICAL_GATE_SPECS) {
      const key = Math.min(g.a, g.b) + '_' + Math.max(g.a, g.b);
      const list = gateByPair.get(key) ?? [];
      list.push({ x: g.x, y: g.y });
      gateByPair.set(key, list);
    }
    let leaks = 0;
    for (let cy = 0; cy < MASK_H - 1; cy++) {
      const row = cy * MASK_W;
      const nextRow = (cy + 1) * MASK_W;
      for (let cx = 0; cx < MASK_W - 1; cx++) {
        const b0 = d[row + cx];
        if ((b0 & 0x80) !== 0) continue;
        const z0 = b0 & 0x0f;
        for (const nb of [d[row + cx + 1], d[nextRow + cx]]) {
          if ((nb & 0x80) !== 0) continue;
          const z1 = nb & 0x0f;
          if (z0 === z1) continue;
          const wx = (cx + 0.5) * MASK_CELL, wy = (cy + 0.5) * MASK_CELL;
          const key = Math.min(z0, z1) + '_' + Math.max(z0, z1);
          const pts = gateByPair.get(key) ?? [];
          if (!pts.some((p) => Math.hypot(wx - p.x, wy - p.y) <= 300)) leaks++;
        }
      }
    }
    expect(leaks).toBe(0);
  });

  it('blocks cross-zone marches until gates are captured and routes open cross-zone marches strictly through gates without crossing mountains or rivers', () => {
    const s = newGame(T0, 21);
    const p = playerTown(s);
    p.troops = { militia: 200, cavalry: 80 };
    const hz = zoneAt(p.x, p.y);
    expect(OUTER_ZONE_IDS).toContain(hz);

    // 1. Neighboring outer zone via outer-to-outer rim mountain pass
    const rimGate = gatesOf(s).find((g) => g.kind === 'outer' && (g.a === hz || g.b === hz))!;
    const neighborOuter = rimGate.a === hz ? rimGate.b : rimGate.a;
    const neighborSpot = openSpotNear(s, zoneCenter(neighborOuter).x, zoneCenter(neighborOuter).y, 'other', neighborOuter);
    // Blocked before capturing rim gate
    expect(crossZoneBlock(s, 'player', neighborSpot.x, neighborSpot.y)).not.toBeNull();
    // Open after capturing rim gate
    giveAlliance(s);
    rimGate.owner = 'player';
    expect(crossZoneBlock(s, 'player', neighborSpot.x, neighborSpot.y)).toBeNull();

    const rimPath = computeMarchPathForState(s, 'player', p.x, p.y, neighborSpot.x, neighborSpot.y);
    expect(rimPath.length).toBeGreaterThanOrEqual(3);
    // Must pass near the rim gate coordinates
    expect(rimPath.some((pt) => Math.hypot(pt.x - rimGate.x, pt.y - rimGate.y) <= 120)).toBe(true);
    // Must NEVER cross any blocked mountain/river/ocean cell!
    for (let i = 1; i < rimPath.length; i++) {
      expect(segmentHitsBlocked(rimPath[i - 1].x, rimPath[i - 1].y, rimPath[i].x, rimPath[i].y)).toBe(false);
    }

    // 2. Multi-ring march: Outer -> Middle -> Promised Land through BOTH gates
    const midGate = gatesOf(s).find((g) => g.kind === 'border' && (g.a === hz || g.b === hz))!;
    const midZone = midGate.a === hz ? midGate.b : midGate.a;
    const plGate = gatesOf(s).find((g) => g.kind === 'promised' && (g.a === midZone || g.b === midZone))!;
    midGate.owner = 'player';
    plGate.owner = 'player';

    const plSpot = openSpotNear(s, GRAND_PALACE_CENTER.x + 1250, GRAND_PALACE_CENTER.y, 'other', PROMISED_LAND);
    const plPath = computeMarchPathForState(s, 'player', p.x, p.y, plSpot.x, plSpot.y);
    expect(plPath.some((pt) => Math.hypot(pt.x - midGate.x, pt.y - midGate.y) <= 140)).toBe(true);
    expect(plPath.some((pt) => Math.hypot(pt.x - plGate.x, pt.y - plGate.y) <= 140)).toBe(true);
    expect(pathLength(plPath)).toBeGreaterThan(0);
    for (let i = 1; i < plPath.length; i++) {
      expect(segmentHitsBlocked(plPath[i - 1].x, plPath[i - 1].y, plPath[i].x, plPath[i].y)).toBe(false);
    }

    // 3. Real startMarch to a target in the neighboring outer zone follows the gate-routed path at every timestamp
    const targetNode = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === neighborOuter)!;
    expect(startMarch(s, 'player', { kind: 'gather', targetId: targetNode.id, troops: { militia: 40 }, heroId: null }, T0)).toBeNull();
    const m = s.marches[s.marches.length - 1];
    expect(m.path && m.path.length >= 2).toBe(true);
    for (let step = 0; step <= 20; step++) {
      const t = m.departAt + ((m.arriveAt - m.departAt) * step) / 20;
      const pos = marchPosition(m, t);
      expect(maskBlockedAt(pos.x, pos.y), 'march pos at step ' + step).toBe(false);
    }
  });

  it('migrates a legacy mapVersion 3 save cleanly to mapVersion 4 without losing progress or exposing bot secrets', () => {
    const s = newGame(T0, 9);
    const k = s.kingdom!;
    k.mapVersion = 3;
    const p = playerTown(s);
    const beforeTroops = { ...p.troops };
    // Simulate a legacy gate with stationed player troops
    k.gates.push({
      id: 'gate_b0_1', name: 'Legacy Gate', kind: 'border', a: 0, b: 1, x: 1985, y: 1130,
      owner: 'player', garrison: { militia: 25 }, neutralMax: { militia: 60 }, regenAt: null, capturedAt: T0 - 1000,
    });
    p.x = 1200; p.y = 900; // legacy NW corner (0)
    migrateOrganicMap(s, T0);
    expect(k.mapVersion).toBe(ORGANIC_MAP_VERSION);
    expect(k.gates).toHaveLength(20);
    expect(k.gates.some((g) => g.id === 'gate_b0_1')).toBe(false);
    // Stationed troops returned safely to player's castle
    expect((p.troops.militia ?? 0)).toBe((beforeTroops.militia ?? 0) + 25);
    expect(footprintOnBlocked(p.x, p.y, 'castle')).toBe(false);
    // No bot secrets exposed
    const view = JSON.stringify(publicView(s));
    expect(view).not.toMatch(/personality|sleepStart|wakeOnAlert/);
  });
});

import { giveAlliance } from './rulesFixture';
