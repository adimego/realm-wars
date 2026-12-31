import { describe, it, expect } from 'vitest';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import { newGame, playerTown, createAlliance, gatesOf, zoneAt } from '../src/game/sim/engine';
import {
  previewStructure, territoryOwnerAt, territoryVersion, territoryState,
  type StructureKind, type TerritoryStructure,
} from '../src/game/sim/territory';
import { gateShape } from '../src/game/sim/gateShape';
import { maskBlockedAt } from '../src/game/config/zoneMask';
import {
  territoryOutlines, neutralGateTerritoryOutline, neutralGateTerritoryOutlines,
  territoryFillShapes, loopArea,
} from '../src/ui/pixi/territoryBorders';

const T0 = new Date(2026, 11, 31, 9, 0, 0).getTime();

function inside(loops: number[][], x: number, y: number): boolean {
  let c = false;
  for (const lp of loops) for (let i = 0, j = lp.length - 2; i < lp.length; j = i, i += 2) {
    const xi = lp[i], yi = lp[i + 1], xj = lp[j], yj = lp[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function setup() {
  const s = newGame(T0, 5);
  const p = playerTown(s);
  p.buildings.castle = 10;
  p.buildings.embassy = 10;
  expect(createAlliance(s, 'Border Alliance', 'BRD', T0)).toBeNull();
  s.territory = { version: 2, alliances: [] } as any;
  for (const g of gatesOf(s)) g.owner = null;
  s.landmarks = [];
  if (s.trade) s.trade.docks = [];
  territoryVersion(s);
  const g = gatesOf(s).find((q) => q.id === 'gate_m7_11')!;
  let n = 0;
  const add = (key: string, kind: StructureKind, x: number, y: number): TerritoryStructure => {
    const ts = territoryState(s);
    let a = ts.alliances.find((q) => q.allianceKey === key);
    if (!a) {
      a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: T0, breaches: [] };
      ts.alliances.push(a);
    }
    const st = previewStructure(key, kind, x, y);
    st.id = 'unified_' + (++n);
    st.zone = zoneAt(st.x, st.y);
    st.placedAt = T0;
    a.structures.push(st);
    return st;
  };
  seedLegacyRivalAlliances(s, false);
  const ai = s.kingdom!.aiAlliances[0];
  return { s, g, add, ai };
}

describe('unified territory borders around gates', () => {
  it('joins a captured gate and friendly structures into one outer region without changing ownership', () => {
    const { s, g, add } = setup();
    g.owner = 'player';
    g.capturedAt = T0 + 1;
    territoryVersion(s);
    const side = gateShape(g).sides[0];
    const d = side.radius + 320;
    const x = side.x + Math.cos(side.normal) * d, y = side.y + Math.sin(side.normal) * d;
    const fort = add('player', 'fortress', x, y);
    const before = JSON.stringify(s);
    const owners: (string | null)[] = [];
    const points: [number, number][] = [];
    for (let py = g.y - 1500; py <= g.y + 1500; py += 47) for (let px = g.x - 1500; px <= g.x + 1500; px += 43) {
      points.push([px, py]);
      owners.push(territoryOwnerAt(s, px, py));
    }
    const out = territoryOutlines(s);
    const mine = out.find((o) => o.key === 'player')!;
    const outer = territoryFillShapes(mine.connected.loops);
    const region = outer.find((sh) => inside([sh.outer], fort.x, fort.y));
    expect(region).toBeTruthy();
    for (const sd of gateShape(g).sides) {
      if (!maskBlockedAt(sd.x, sd.y)) expect(inside([region!.outer], sd.x, sd.y)).toBe(true);
    }

    let mismatches = 0;
    points.forEach(([px, py], i) => {
      expect(territoryOwnerAt(s, px, py)).toBe(owners[i]);
      const drawn = inside(mine.connected.loops, px, py);
      const actual = !maskBlockedAt(px, py) && owners[i] === 'player';
      if (drawn !== actual) mismatches++;
      // No point is filled twice by different outer shapes.
      if (outer.length > 1) expect(outer.filter((sh) => inside([sh.outer], px, py)).length).toBeLessThanOrEqual(1);
    });
    expect(mismatches / points.length).toBeLessThan(0.015);

    // No drawn contour runs through the overlap of the gate and the friendly fortress.
    let internal = 0;
    for (const lp of mine.connected.loops) for (let i = 0; i < lp.length; i += 2) {
      const px = lp[i], py = lp[i + 1];
      let surroundings = 0;
      for (const [dx, dy] of [[24, 0], [-24, 0], [0, 24], [0, -24]]) {
        if (!maskBlockedAt(px + dx, py + dy) && territoryOwnerAt(s, px + dx, py + dy) === 'player' &&
            !maskBlockedAt(px + dx * 2, py + dy * 2) && territoryOwnerAt(s, px + dx * 2, py + dy * 2) === 'player') surroundings++;
      }
      if (surroundings === 4) {
        const diagonal = [[40, 40], [40, -40], [-40, 40], [-40, -40]].every(([dx, dy]) =>
          !maskBlockedAt(px + dx, py + dy) && territoryOwnerAt(s, px + dx, py + dy) === 'player');
        if (diagonal) internal++;
      }
    }
    expect(internal).toBe(0);
    expect(JSON.stringify(s)).toBe(before);
    expect(territoryOutlines(s)).toBe(out);

    g.owner = null;
    const released = territoryOutlines(s);
    expect(released).not.toBe(out);
    const neutral = neutralGateTerritoryOutline(s, g);
    expect(neutral.length).toBeGreaterThan(0);
    let overlap = 0;
    const now = released.find((o) => o.key === 'player')!;
    for (const [px, py] of points) {
      if (inside(neutral, px, py) && inside([...now.connected.loops, ...now.disconnected.loops], px, py)) overlap++;
    }
    expect(overlap / points.length).toBeLessThan(0.005);
  });

  it('keeps rival and neutral territory separate after capture', () => {
    const { s, g, add, ai } = setup();
    const sides = gateShape(g).sides;
    const rivalSide = sides[1];
    const rival = add(ai.id, 'fortress', rivalSide.x + Math.cos(rivalSide.normal) * 180, rivalSide.y + Math.sin(rivalSide.normal) * 180);
    rival.placedAt = T0 - 100;
    const neutral = gatesOf(s).find((q) => q.id !== g.id)!;
    const initialNeutral = neutralGateTerritoryOutline(s, neutral);
    g.owner = 'player';
    g.capturedAt = T0 + 100;
    const out = territoryOutlines(s);
    const mine = out.find((o) => o.key === 'player')!;
    const theirs = out.find((o) => o.key === ai.id)!;
    const myLoops = [...mine.connected.loops, ...mine.disconnected.loops];
    const theirLoops = [...theirs.connected.loops, ...theirs.disconnected.loops];
    expect(territoryOwnerAt(s, rival.x, rival.y)).toBe(ai.id);
    expect(inside(theirLoops, rival.x, rival.y)).toBe(true);
    expect(inside(myLoops, rival.x, rival.y)).toBe(false);
    let overlaps = 0;
    for (let y = g.y - 1500; y <= g.y + 1500; y += 41) for (let x = g.x - 1500; x <= g.x + 1500; x += 41) {
      if (inside(myLoops, x, y) && inside(theirLoops, x, y)) overlaps++;
    }
    expect(overlaps).toBe(0);
    expect(neutralGateTerritoryOutline(s, neutral)).toEqual(initialNeutral);
    expect(neutralGateTerritoryOutlines(s)).toHaveLength(gatesOf(s).length - 1);
  });

  it('shows united captured gates for an alliance without a saved territory record', () => {
    const { s, g, ai } = setup();
    g.owner = ai.members[0];
    territoryVersion(s);
    const out = territoryOutlines(s);
    const held = out.find((o) => o.key === ai.id)!;
    expect(held).toBeTruthy();
    expect(held.disconnected.loops).toHaveLength(0);
    expect(held.connected.loops.some((lp) => loopArea(lp) > 0)).toBe(true);
    for (const sd of gateShape(g).sides) {
      if (!maskBlockedAt(sd.x, sd.y)) expect(inside(held.connected.loops, sd.x, sd.y)).toBe(true);
    }
  });
  it('keeps captured and neutral gate corridors continuous across blocked terrain', () => {
    const { s } = setup();
    const gates = gatesOf(s).filter((q) => q.id === 'gate_o1_2' || q.id === 'gate_o5_6' || q.id === 'gate_m5_10');
    for (const gate of gates) {
      for (const captured of [false, true]) {
        gate.owner = captured ? 'player' : null;
        territoryVersion(s);
        const loops = captured
          ? territoryOutlines(s).find((o) => o.key === 'player')!.connected.loops
          : neutralGateTerritoryOutline(s, gate);
        const shape = gateShape(gate);
        const sides = territoryFillShapes(loops);
        const connected = sides.some((region) => shape.sides.every((side) =>
          inside([region.outer], gate.x + (side.x - gate.x) * 0.9, gate.y + (side.y - gate.y) * 0.9)));
        expect(connected, gate.id + (captured ? ' captured' : ' neutral')).toBe(true);
      }
      gate.owner = null;
    }
  });
});
