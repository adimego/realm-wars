import { gateTerritoryNodes } from '../src/game/sim/territory';

import { describe, it, expect } from 'vitest';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import { newGame, playerTown, zoneAt, createAlliance, gatesOf, allianceKeyOf } from '../src/game/sim/engine';
import {
  territoryState, canPlaceFortress, canPlaceWatchpost, inConnectedTerritory, territoryOwnerAt,
  structuresLink, connectedStructures, isTerritoryTouchingTarget, territoryGatherMult, territoryMarchMult,
  territoryDefenseBonus, processTerritory, rebuildFortress, footholdSpot, seedAllianceTerritory,
  previewStructure, territoryGapTo, gameMinMs, DISCONNECT_CRUMBLE_GAME_MIN, structureTerrainReason,
  type TerritoryStructure, type AllianceTerritory, type StructureKind,
} from '../src/game/sim/territory';
import { territoryOutlines, territoryPreview, loopArea, territoryFillShapes } from '../src/ui/pixi/territoryBorders';

const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime();
const X = 8900, Y = 9700;

function setup() {
  const s = newGame(T0, 4242);
  seedLegacyRivalAlliances(s, false);
  const p = playerTown(s);
  p.buildings.embassy = 10;
  p.buildings.castle = Math.max(p.buildings.castle, 8);
  expect(createAlliance(s, 'Border Alliance', 'BRD', T0)).toBeNull();
  s.territory = { version: 2, alliances: [] };
  for (const g of gatesOf(s)) g.owner = null;
  const rival = s.kingdom!.aiAlliances[0].id;
    s.kingdom!.aiAlliances = s.kingdom!.aiAlliances.slice(0, 2);
  // Clear nearby castles so placement checks depend only on territory.
  s.towns = s.towns.filter((t) => t.owner === 'player' || Math.hypot(t.x - X, t.y - Y) > 1800);
  if (Math.hypot(p.x - X, p.y - Y) < 1800) { p.x = 1000; p.y = 1000; }
  let n = 0;
  const add = (key: string, kind: StructureKind, dx: number, dy = 0, id?: string): TerritoryStructure => {
    const ts = territoryState(s);
    let a: AllianceTerritory | undefined = ts.alliances.find((q) => q.allianceKey === key);
    if (!a) {
      a = { allianceKey: key, treasury: { wood: 1e7, stone: 1e7, gold: 1e7 }, structures: [], incomeAt: T0, breaches: [] };
      ts.alliances.push(a);
    }
    const st = previewStructure(key, kind, X + dx, Y + dy);
    st.id = id ?? 'test_' + (++n);
    st.placedAt = T0;
    a.structures.push(st);
    return st;
  };
  return { s, rival, add, actor: s.kingdom!.aiAlliances[0].members[0] };
}

function inside(loops: number[][], x: number, y: number): boolean {
  let c = false;
  for (const lp of loops) {
    for (let i = 0, j = lp.length - 2; i < lp.length; j = i, i += 2) {
      const xi = lp[i], yi = lp[i + 1], xj = lp[j], yj = lp[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

describe('hard alliance borders', () => {
  it('gives every spot one owner, with a slight edge for Fortresses and stable ties', () => {
    const { s, rival, add } = setup();
    add('player', 'watchpost', -250, 0, 'a');
    add(rival, 'watchpost', 250, 0, 'b');
    expect(territoryOwnerAt(s, X - 1, Y)).toBe('player');
    expect(territoryOwnerAt(s, X + 1, Y)).toBe(rival);
    expect(territoryOwnerAt(s, X, Y)).toBe('player');
    expect(inConnectedTerritory(s, 'player', X + 100, Y)).toBe(false);
    expect(inConnectedTerritory(s, rival, X - 100, Y)).toBe(false);

    const reversed = structuredClone(s);
    reversed.territory!.alliances.reverse();
    expect(territoryOwnerAt(reversed, X, Y)).toBe('player');

    s.territory!.alliances[0].structures[0].kind = 'fortress';
    expect(territoryOwnerAt(s, X + 20, Y)).toBe('player');
    expect(territoryOwnerAt(s, X, Y - 2000)).toBe(null);
  });

  it('applies gathering, marching and defence bonuses only on the owning side', () => {
    const { s, rival, add, actor } = setup();
    add('player', 'fortress', -300);
    add(rival, 'fortress', 300);
    expect(allianceKeyOf(s, actor)).toBe(rival);
    expect(territoryGatherMult(s, 'player', { x: X - 100, y: Y })).toBeCloseTo(1.15);
    expect(territoryGatherMult(s, 'player', { x: X + 100, y: Y })).toBeCloseTo(1);
    expect(territoryGatherMult(s, actor, { x: X + 100, y: Y })).toBeCloseTo(1.15);
    expect(territoryDefenseBonus(s, { owner: 'player', x: X + 100, y: Y })).toBe(0);
    expect(territoryDefenseBonus(s, { owner: 'player', x: X - 100, y: Y })).toBeCloseTo(0.1);
    expect(territoryMarchMult(s, 'player', X + 100, Y, X + 150, Y)).toBe(1);
    expect(territoryMarchMult(s, 'player', X - 100, Y, X + 150, Y)).toBeCloseTo(1.11); // +1% from the Lv 10 Embassy
  });

  it('blocks new structures inside rival land, lets border builds push the line, and never blocks rebuilding', () => {
    const { s, rival, add, actor } = setup();
    add(rival, 'fortress', 0);
    const mine = add('player', 'fortress', -850);
    expect(structureTerrainReason(X - 100, Y)).toBeNull();

    const blocked = canPlaceWatchpost(s, 'player', X - 100, Y, T0);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toMatch(/another alliance/);

    const saved = s.territory!.alliances.find((a) => a.allianceKey === 'player')!.structures;
    s.territory!.alliances.find((a) => a.allianceKey === 'player')!.structures = [];
    const fortBlocked = canPlaceFortress(s, 'player', X + 200, Y);
    expect(fortBlocked.ok).toBe(false);
    if (!fortBlocked.ok) expect(fortBlocked.reason).toMatch(/another alliance/);
    s.territory!.alliances.find((a) => a.allianceKey === 'player')!.structures = saved;

    const rivalActorResult = canPlaceFortress(s, actor, X, Y);
    expect(rivalActorResult.ok).toBe(false);

    expect(territoryOwnerAt(s, X - 340, Y)).toBe(rival);
    expect(canPlaceWatchpost(s, 'player', X - 450, Y, T0)).toEqual({ ok: true });
    add('player', 'watchpost', -450);
    expect(territoryOwnerAt(s, X - 340, Y)).toBe('player');

    mine.status = 'ruined';
    s.territory!.alliances.find((a) => a.allianceKey === 'player')!.structures =
      s.territory!.alliances.find((a) => a.allianceKey === 'player')!.structures.filter((st) => st === mine);
    add(rival, 'watchpost', -680);
    expect(territoryOwnerAt(s, mine.x, mine.y)).toBe(rival);
    s.territory!.alliances.find((a) => a.allianceKey === 'player')!.treasury.wood = 1e7;
    expect(rebuildFortress(s, 'player', T0)).toBeNull();
    expect(mine.status).toBe('building');
  });

  it('keeps seeded AI territory out of rival land', () => {
    const { s, rival, add } = setup();
    add('player', 'fortress', -600);
    add('player', 'watchpost', 650);
    const ai = s.kingdom!.aiAlliances.find((a) => a.id === rival)!;
    // Put the AI leader next to the player's territory.
    const p = playerTown(s);
    const t = s.towns.find((q) => q.owner === ai.members[0]) ?? { ...structuredClone(p), id: 'ai-border-town', owner: ai.members[0] };
    if (!s.towns.includes(t)) s.towns.push(t);
    t.x = X; t.y = Y - 200;
    const before = structuredClone(s);
    seedAllianceTerritory(s, rival, T0);
    for (const st of s.territory!.alliances.find((a) => a.allianceKey === rival)?.structures ?? []) {
      const owner = territoryOwnerAt(before, st.x, st.y);
      expect(owner === null || owner === rival).toBe(true);
    }
  });

  it('cuts links through rival land without oscillating, starts the one-hour crumble, and preserves held-gate links', () => {
    const { s, rival, add } = setup();
    const a = add('player', 'fortress', -550);
    const b = add('player', 'watchpost', 50);
    expect(structuresLink(s, a, b)).toBe(true);
    expect(connectedStructures(s, 'player').map((q) => q.id)).toContain(b.id);

    for (const dy of [-600, -300, 0, 300, 600]) add(rival, dy === 0 ? 'fortress' : 'watchpost', -250, dy);
    expect(structuresLink(s, a, b)).toBe(false);
    expect(structuresLink(s, b, a)).toBe(false);
    for (let i = 0; i < 3; i++) {
      processTerritory(s, T0 + i * 1000);
      expect(b.disconnectedAt).toBe(T0);
      expect(connectedStructures(s, 'player').map((q) => q.id)).toEqual([a.id]);
    }

    const gate = { ...structuredClone(gatesOf(s)[0]), id: 'test_gate', x: X - 250, y: Y + 175, a: zoneAt(X, Y), b: zoneAt(X, Y), owner: 'player' };
    gatesOf(s).push(gate);
    const ring = gateTerritoryNodes(s, 'player').find((n) => n.gateRing?.id === gate.id)!;
    expect(structuresLink(s, a, ring)).toBe(true);
    expect(structuresLink(s, ring, b)).toBe(true);
    expect(connectedStructures(s, 'player').map((q) => q.id)).toContain(b.id);
    processTerritory(s, T0 + 5000);
    expect(b.disconnectedAt).toBeNull();

    gate.owner = s.kingdom!.aiAlliances.find((q) => q.id === rival)!.members[0];
    processTerritory(s, T0 + 6000);
    expect(b.disconnectedAt).toBe(T0 + 6000);
    processTerritory(s, T0 + 6000 + gameMinMs(s, DISCONNECT_CRUMBLE_GAME_MIN));
    expect(s.territory!.alliances.find((q) => q.allianceKey === 'player')!.structures.some((q) => q.id === b.id)).toBe(false);
  });

  it('keeps a link when friendly land still goes around a small rival patch', () => {
    const { s, rival, add } = setup();
    const a = add('player', 'fortress', -300);
    const b = add('player', 'watchpost', 300);
    // Rival is off the far side and does not separate the two.
    add(rival, 'watchpost', 0, -1000);
    expect(structuresLink(s, a, b)).toBe(true);
  });

  it('lets every alliance within reach contest gates and landmarks', () => {
    const { s, rival, add } = setup();
    add('player', 'fortress', -350);
    add(rival, 'fortress', 350);
    const tx = X;
    expect(territoryGapTo(s, 'player', tx, Y)).toBeLessThanOrEqual(60);
    expect(isTerritoryTouchingTarget(s, 'player', tx, Y)).toBe(true);
    expect(isTerritoryTouchingTarget(s, rival, tx, Y)).toBe(true);
  });

  it('places free gate footholds outside rival territory when possible', () => {
    const { s, rival, add } = setup();
    const g = gatesOf(s).find((q) => q.id === 'gate_o3_4')!;
    add('player', 'fortress', 0);
    const original = footholdSpot(s, 'player', g);
    expect(original).toBeTruthy();
    const r = add(rival, 'fortress', 0);
    r.x = original!.x + 220; r.y = original!.y; r.zone = zoneAt(r.x, r.y);
    const chosen = footholdSpot(s, 'player', g);
    expect(chosen).toBeTruthy();
    expect(territoryOwnerAt(s, chosen!.x, chosen!.y)).not.toBe(rival);

    // If no free foothold remains, capturing the gate still grants one.
    for (let dx = -1200; dx <= 1200; dx += 300) for (let dy = -1200; dy <= 1200; dy += 300) {
      const q = add(rival, 'fortress', 0);
      q.x = g.x + dx; q.y = g.y + dy; q.zone = zoneAt(q.x, q.y);
    }
    expect(footholdSpot(s, 'player', g)).toBeTruthy();
  });

  it('draws smooth shared borders that agree with the simulation, and previews new borders', () => {
    const { s, rival, add } = setup();
    add('player', 'fortress', -300);
    add(rival, 'fortress', 300, 60);
    const out = territoryOutlines(s);
    expect(territoryOutlines(s)).toBe(out);
    const mine = out.find((o) => o.key === 'player')!.connected.loops;
    const theirs = out.find((o) => o.key === rival)!.connected.loops;
    expect(mine.length).toBeGreaterThan(0);
    expect(theirs.length).toBeGreaterThan(0);

    let diagonal = 0, total = 0;
    for (const lp of [...mine, ...theirs]) {
      expect(loopArea(lp)).not.toBe(0);
      for (let i = 0; i < lp.length; i += 2) {
        const j = (i + 2) % lp.length;
        total++;
        if (Math.abs(lp[i] - lp[j]) > 0.5 && Math.abs(lp[i + 1] - lp[j + 1]) > 0.5) diagonal++;
      }
    }
    expect(diagonal / total).toBeGreaterThan(0.6);

    const points = (loops: number[][]) => new Set(loops.flatMap((lp) => Array.from({ length: lp.length / 2 }, (_, i) => lp[i * 2] + ',' + lp[i * 2 + 1])));
    const other = points(theirs);
    expect([...points(mine)].filter((p) => other.has(p)).length).toBeGreaterThan(10);

    let mismatches = 0, samples = 0;
    for (let y = Y - 650; y <= Y + 700; y += 37) for (let x = X - 1050; x <= X + 1050; x += 41) {
      const m = inside(mine, x, y), t = inside(theirs, x, y);
      expect(m && t).toBe(false);
      const owner = territoryOwnerAt(s, x, y);
      samples++;
      if (m !== (owner === 'player') || t !== (owner === rival)) mismatches++;
    }
    expect(mismatches / samples).toBeLessThan(0.03);

    const before = JSON.stringify(s.territory);
    const preview = territoryPreview(s, 'watchpost', X - 1100, Y);
    expect(preview.length).toBeGreaterThan(0);
    expect(inside(preview, X - 1100, Y)).toBe(true);
    const near = territoryPreview(s, 'watchpost', X - 150, Y - 100);
    expect(inside(near, X + 400, Y)).toBe(false);
    expect(JSON.stringify(s.territory)).toBe(before);

    add('player', 'watchpost', -850);
    expect(territoryOutlines(s)).not.toBe(out);
  });

  it('preserves holes when a rival is enclosed', () => {
    const { s, rival, add } = setup();
    for (const [dx, dy] of [[-400, 0], [400, 0], [0, -400], [0, 400]]) add('player', 'fortress', dx, dy);
    // A legacy rival fortress surrounded on all sides.
    add(rival, 'fortress', 0, 0);
    const out = territoryOutlines(s);
    for (const o of out) {
      const shapes = territoryFillShapes(o.connected.loops);
      for (const sh of shapes) expect(loopArea(sh.outer)).toBeGreaterThan(0);
    }
    expect(territoryOwnerAt(s, X, Y)).toBe(rival);
  });
});
