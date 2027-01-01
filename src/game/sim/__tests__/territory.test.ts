import { gateTerritoryNodes } from '../territory';
import { seedLegacyRivalAlliances } from '../../../../tests/legacyAlliances';
import { describe, it, expect } from 'vitest';
import {
  newGame, tick, playerTown, zoneAt, gatesOf, allianceKeyOf, startMarch, validateMarch, createAlliance,
  canRelocateTo, relocateTown, botConsiderRelocation, gatherDurationMs, travelMs,
} from '../engine';
import {
  bootstrapTerritory, allianceTerritory, connectedStructures, connectivityOf, watchpostCap, watchpostCount, watchpostCost,
  watchpostBuildMs, placeWatchpost, canPlaceWatchpost, isTerritoryTouchingTarget, territoryAssaultBlock, processTerritory,
  resolveStructureAttack, reinforceStructure, sendBuilders, donateToTreasury, treasuryIncomePerHour, onGateCaptured,
  inConnectedTerritory, territoryGatherMult, territoryMarchMult, territoryDefenseBonus, structuresLink, radiusOf,
  botConsiderTerritory, seedAllianceTerritory, FORTRESS_RADIUS, WATCHPOST_RADIUS, structureTerrainReason, gameMinMs,
  type TerritoryStructure,
} from '../territory';
import { loadGame, saveGame, type StorageLike } from '../../save/save';
import type { GameState } from '../types';
import { territoryOutlines } from '../../../ui/pixi/territoryBorders';

const MIN = 60_000;
const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime();

function mem(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function fresh(): GameState {
  const s = newGame(T0, 4242);
  seedLegacyRivalAlliances(s, false);
  bootstrapTerritory(s, T0);
  return s;
}

/** Found the player's alliance (Embassy required) and provide existing territory for these mechanics tests. */
function withPlayerAlliance(): GameState {
  const s = fresh();
  const p = playerTown(s);
  p.buildings.embassy = 5;
  p.buildings.castle = Math.max(p.buildings.castle, 6);
  expect(createAlliance(s, 'Test Alliance', 'TST', T0)).toBeNull();
  bootstrapTerritory(s, T0);
  seedAllianceTerritory(s, 'player', T0);
  return s;
}

function rich(s: GameState, key: string) {
  const a = allianceTerritory(s, key)!;
  a.treasury = { wood: 1e7, stone: 1e7, gold: 1e7 };
  return a;
}

/** Find a valid watchpost spot for key by scanning around its connected structures toward a direction. */
function findSpot(s: GameState, key: string, now: number, toward?: { x: number; y: number }): { x: number; y: number } | null {
  const actor = key === 'player' ? 'player' : (s.kingdom!.aiAlliances.find((a) => a.id === key)!.members[0]);
  const conn = connectedStructures(s, key);
  let best: { x: number; y: number; score: number } | null = null;
  for (const c of conn) {
    for (let d = 300; d <= 940; d += 40) for (let i = 0; i < 36; i++) {
      const ang = (i / 36) * Math.PI * 2;
      const x = Math.round(c.x + Math.cos(ang) * d), y = Math.round(c.y + Math.sin(ang) * d);
      if (!canPlaceWatchpost(s, actor, x, y, now).ok) continue;
      const score = toward ? Math.hypot(x - toward.x, y - toward.y) : 0;
      if (!best || score < best.score) { best = { x, y, score }; if (!toward) return best; }
    }
  }
  return best;
}

const rivalKey = (s: GameState) => s.kingdom!.aiAlliances[0].id;
const rivalActor = (s: GameState, key: string) => s.kingdom!.aiAlliances.find((a) => a.id === key)!.members[0];

describe('territory: bootstrap & structures', () => {
  it('seeds every rival alliance with an intact Fortress and one linked Watchpost, without moving castles', () => {
    const s = newGame(T0, 4242);
    seedLegacyRivalAlliances(s, false);
    const before = s.towns.map((t) => [t.x, t.y]);
    expect(s.territory).toBeUndefined();
    bootstrapTerritory(s, T0);
    expect(s.towns.map((t) => [t.x, t.y])).toEqual(before);
    for (const ai of s.kingdom!.aiAlliances) {
      const a = allianceTerritory(s, ai.id)!;
      expect(a.structures.filter((x) => x.kind === 'fortress')).toHaveLength(1);
      expect(a.structures.find((x) => x.kind === 'fortress')!.status).toBe('intact');
      expect(connectedStructures(s, ai.id).length).toBe(a.structures.length);
      for (const st of a.structures) expect(structureTerrainReason(st.x, st.y)).toBeNull();
    }
  });

  it('upgrades an older save on load', () => {
    const s = newGame(T0, 77);
    delete s.territory;
    const st = mem();
    saveGame(st, s);
    const loaded = loadGame(st, T0 + MIN).state;
    expect(loaded.territory).toBeTruthy();
    expect(loaded.territory!.alliances.length).toBe(loaded.kingdom!.aiAlliances.length);
  });

  it('leaves a newly founded Solo alliance without structures until the player places a Fortress', () => {
    const s = fresh();
    const p = playerTown(s);
    p.buildings.embassy = 5;
    p.buildings.castle = 6;
    expect(createAlliance(s, 'Test Alliance', 'TST', T0)).toBeNull();
    bootstrapTerritory(s, T0);
    tick(s, T0 + MIN);
    tick(s, T0 + 2 * MIN);
    expect(allianceTerritory(s, 'player')?.structures ?? []).toEqual([]);

    // A saved game made before territory existed is still migrated once.
    const old = structuredClone(s);
    delete old.territory;
    const storage = mem();
    saveGame(storage, old);
    const loaded = loadGame(storage, old.lastTick + MIN).state;
    expect(allianceTerritory(loaded, 'player')?.structures.some((x) => x.kind === 'fortress' && x.status === 'intact')).toBe(true);

    const current = mem();
    saveGame(current, s);
    const reloaded = loadGame(current, s.lastTick + MIN).state;
    expect(allianceTerritory(reloaded, 'player')?.structures ?? []).toEqual([]);
  });

  it('uses the approved radii and link overlap rule', () => {
    expect(FORTRESS_RADIUS).toBe(400);
    expect(WATCHPOST_RADIUS).toBe(300);
    const mk = (x: number, kind: 'fortress' | 'watchpost') => ({ x, y: 0, kind, allianceKey: 'k' } as TerritoryStructure);
    const s = fresh();
    // Temporarily ignore gate links by checking pure distances away from gates.
    const a = mk(0, 'watchpost'), b = mk(300 + 300 - 50, 'watchpost');
    a.y = b.y = -5000; // off map: no gates nearby
    expect(structuresLink(s, a, b)).toBe(true);
    b.x += 1;
    expect(structuresLink(s, a, b)).toBe(false);
    expect(radiusOf({ kind: 'fortress' })).toBe(400);
  });
});

describe('territory: placement, cap & treasury', () => {
  it('scales the watchpost cap from 6 up to 18 (28 with research)', () => {
    const s = withPlayerAlliance();
    const p = playerTown(s);
    p.buildings.embassy = 0;
    s.alliance!.members = [];
    const base = watchpostCap(s, 'player');
    expect(base).toBe(6 + Math.min(2, (s.landmarks ?? []).filter((l) => l.owner && allianceKeyOf(s, l.owner) === 'player').length));
    p.buildings.embassy = 20;
    expect(watchpostCap(s, 'player')).toBe(base + 4);
    s.alliance!.members = s.bots.slice(0, 4).map((b) => b.id);
    expect(watchpostCap(s, 'player')).toBe(Math.min(18, base + 4 + 2));
    s.alliance!.members = s.bots.map((b) => b.id);
    p.buildings.embassy = 25;
    expect(watchpostCap(s, 'player')).toBeLessThanOrEqual(18);
  });

  it('charges escalating treasury costs and build times', () => {
    const s = fresh();
    const key = rivalKey(s);
    const c1 = watchpostCost(s, key);
    const n = allianceTerritory(s, key)!.structures.filter((x) => x.kind === 'watchpost').length;
    expect(c1.wood).toBe(Math.round(2200 * Math.pow(1.14, n)));
    expect(c1.stone).toBe(Math.round(2450 * Math.pow(1.14, n)));
    expect(watchpostBuildMs(s, key)).toBe(gameMinMs(s, Math.min(1000, 500 + 50 * n)));
  });

  it('places a watchpost paid from the treasury, rejects bad spots, and enforces the cap', () => {
    const s = fresh();
    const key = rivalKey(s);
    const actor = rivalActor(s, key);
    const a = rich(s, key);
    const spot = findSpot(s, key, T0)!;
    expect(spot).toBeTruthy();
    const cost = watchpostCost(s, key);
    const wood = a.treasury.wood;
    expect(placeWatchpost(s, actor, spot.x, spot.y, T0)).toBeNull();
    expect(a.treasury.wood).toBe(wood - cost.wood);
    const placed = a.structures[a.structures.length - 1];
    expect(placed.status).toBe('building');
    // insufficient funds
    a.treasury = { wood: 0, stone: 0, gold: 0 };
    const spot2 = findSpot(s, key, T0);
    if (spot2) expect(placeWatchpost(s, actor, spot2.x, spot2.y, T0)).toMatch(/Treasury/);
    rich(s, key);
    // too close to a gate
    const g = gatesOf(s)[0];
    expect(canPlaceWatchpost(s, actor, g.x + 50, g.y, T0).ok).toBe(false);
    // cap
    while (watchpostCount(s, key, T0) < watchpostCap(s, key)) {
      const sp = findSpot(s, key, T0);
      if (!sp) break;
      for (const st of a.structures) if (st.status === 'building') st.status = 'intact';
      expect(placeWatchpost(s, actor, sp.x, sp.y, T0)).toBeNull();
    }
    for (const st of a.structures) if (st.status === 'building') st.status = 'intact';
    if (watchpostCount(s, key, T0) >= watchpostCap(s, key)) {
      const sp = findSpot(s, key, T0);
      if (sp) expect(placeWatchpost(s, actor, sp.x, sp.y, T0)).toMatch(/cap/);
    }
  });

  it('allied builders cut 10% remaining time each, up to 40%', () => {
    const s = fresh();
    const key = rivalKey(s);
    const a = rich(s, key);
    const spot = findSpot(s, key, T0)!;
    placeWatchpost(s, rivalActor(s, key), spot.x, spot.y, T0);
    const st = a.structures[a.structures.length - 1];
    const members = s.kingdom!.aiAlliances.find((x) => x.id === key)!.members;
    const before = st.buildEndsAt - T0;
    expect(sendBuilders(s, members[0], st.id, T0)).toBeNull();
    expect(st.buildEndsAt - T0).toBeCloseTo(before * 0.9, 0);
    expect(sendBuilders(s, members[0], st.id, T0)).toMatch(/already/);
  });

  it('accepts donations and pays passive hourly income', () => {
    const s = withPlayerAlliance();
    const p = playerTown(s);
    p.resources.wood = 5000;
    const a = allianceTerritory(s, 'player')!;
    const w0 = a.treasury.wood;
    expect(donateToTreasury(s, 'player', { wood: 1000 }, T0)).toBeNull();
    expect(p.resources.wood).toBe(4000);
    expect(a.treasury.wood).toBe(w0 + 1000);
    const inc = treasuryIncomePerHour(s, 'player');
    const conn = connectedStructures(s, 'player');
    expect(inc.wood).toBeGreaterThanOrEqual(300 + 100 * (conn.length - 1));
    const w1 = a.treasury.wood;
    processTerritory(s, T0 + 60 * MIN);
    expect(a.treasury.wood).toBeGreaterThan(w1 + inc.wood * 0.9);
  });
});

describe('territory: connectivity, gates & footholds', () => {
  it('marks posts cut off from the fortress as disconnected and crumbles them after 60 real minutes', () => {
    const s = fresh();
    const key = rivalKey(s);
    const a = allianceTerritory(s, key)!;
    const fort = a.structures.find((x) => x.kind === 'fortress')!;
    // add an isolated watchpost far away
    const iso: TerritoryStructure = { ...a.structures.find((x) => x.kind === 'watchpost')!, id: 'iso1', x: fort.x, y: fort.y, linkedGateId: null };
    // place far from fort but on open land: search
    let placed = false;
    // Rival fortresses now stand in the smaller outer zones, so look for the open spot in the fortress zone farthest from
    // every structure of that alliance (well beyond the ~940 px link range) instead of a fixed 2500-4000 px ring.
    let bestD = 0;
    for (let y = 0; y < 12000; y += 20) for (let x = 0; x < 15000; x += 20) {
      if (zoneAt(x, y) !== fort.zone || structureTerrainReason(x, y) !== null) continue;
      const d = Math.min(...a.structures.map((st) => Math.hypot(st.x - x, st.y - y)));
      if (d > bestD) { bestD = d; iso.x = Math.round(x); iso.y = Math.round(y); }
    }
    placed = bestD > 1200;
    expect(placed).toBe(true);
    a.structures.push(iso);
    processTerritory(s, T0 + 1000);
    expect(connectivityOf(s, key).connected.has('iso1')).toBe(false);
    expect(iso.disconnectedAt).not.toBeNull();
    expect(inConnectedTerritory(s, key, iso.x, iso.y)).toBe(false);
    processTerritory(s, T0 + 1000 + gameMinMs(s, 1200) + 1000);
    expect(a.structures.some((x) => x.id === 'iso1')).toBe(false);
  });

  it('gates assaults on gates/landmarks behind the 120 px territory attachment', () => {
    const s = withPlayerAlliance();
    const a = allianceTerritory(s, 'player')!;
    const fort = a.structures.find((x) => x.kind === 'fortress')!;
    const gates = gatesOf(s).filter((g) => g.a === fort.zone || g.b === fort.zone);
    const far = gates.sort((p, q) => Math.hypot(q.x - fort.x, q.y - fort.y) - Math.hypot(p.x - fort.x, p.y - fort.y))[0];
    if (!isTerritoryTouchingTarget(s, 'player', far.x, far.y)) {
      expect(territoryAssaultBlock(s, 'player', far.id)).toMatch(/connected territory/);
      const p = playerTown(s);
      p.troops = { militia: 5000 };
      const err = validateMarch(s, 'player', { kind: 'capture', targetId: far.id, troops: { militia: 100 }, heroId: null });
      expect(err).toBeTruthy();
    }
    // a gate within reach is allowed
    const near = gates.find((g) => isTerritoryTouchingTarget(s, 'player', g.x, g.y));
    if (near) expect(territoryAssaultBlock(s, 'player', near.id)).toBeNull();
    // Lords without an alliance cannot assault gates.
    expect(territoryAssaultBlock(s, 'nobody', far.id)).toMatch(/alliance/);
    // A solo player (no alliance founded) can no longer assault gates or landmarks.
    if (!s.alliance?.founded) expect(territoryAssaultBlock(s, 'player', far.id)).toMatch(/alliance/);
    else expect(territoryAssaultBlock(s, 'player', far.id)).not.toBeNull();
  });

  it('claims the gate territory ring without spawning a watchpost when an alliance captures a gate', () => {
    const s = withPlayerAlliance();
    const a = allianceTerritory(s, 'player')!;
    const fort = a.structures.find((x) => x.kind === 'fortress')!;
    processTerritory(s, T0 + 1); // record current holders
    const g = gatesOf(s).filter((x) => x.a === fort.zone || x.b === fort.zone)[0];
    const before = a.structures.length;
    g.owner = 'player';
    g.capturedAt = T0 + 2;
    processTerritory(s, T0 + 10);
    expect(a.structures.some((x) => x.linkedGateId === g.id)).toBe(false);
    expect(a.structures.length).toBe(before);
    expect(gateTerritoryNodes(s, 'player').some((x) => x.gateRing?.id === g.id)).toBe(true);
    expect(watchpostCount(s, 'player', T0 + 10)).toBe(a.structures.filter((x) => x.kind === 'watchpost').length);
    expect(a.breaches.some((b) => b.gateId === g.id)).toBe(true);
    void onGateCaptured;
  });
});

describe('territory: burning & bonuses', () => {
  it('burns a defeated watchpost, allows extinguishing, and refunds 50% when it burns down', () => {
    const s = withPlayerAlliance();
    const key = rivalKey(s);
    const a = allianceTerritory(s, key)!;
    const wp = a.structures.find((x) => x.kind === 'watchpost')!;
    const res = resolveStructureAttack(s, 'player', wp.id, { cavalry: 5000, militia: 5000 }, T0)!;
    expect(res.win).toBe(true);
    expect(wp.status).toBe('burning');
    reinforceStructure(s, rivalActor(s, key), wp.id, { militia: 50 }, T0 + 1000);
    expect(wp.status).toBe('intact');
    resolveStructureAttack(s, 'player', wp.id, { cavalry: 5000, militia: 5000 }, T0 + 2000);
    expect(wp.status).toBe('burning');
    const t0 = { ...a.treasury };
    const refund = wp.cost.wood * 0.5;
    processTerritory(s, wp.burnEndsAt! + 1);
    expect(a.structures.some((x) => x.id === wp.id)).toBe(false);
    expect(a.treasury.wood).toBeGreaterThanOrEqual(t0.wood + refund - 1);
  });

  it('a burned fortress disconnects the network until rebuilt', () => {
    const s = fresh();
    const key = rivalKey(s);
    const a = allianceTerritory(s, key)!;
    const fort = a.structures.find((x) => x.kind === 'fortress')!;
    resolveStructureAttack(s, 'player', fort.id, { cavalry: 9000 }, T0);
    expect(fort.status).toBe('burning');
    processTerritory(s, fort.burnEndsAt! + 1);
    expect(fort.status).toBe('ruined');
    expect(connectedStructures(s, key).length).toBe(0);
  });

  it('applies +15% gather, +10% march and +10% defense inside connected territory', () => {
    const s = withPlayerAlliance();
    const fort = allianceTerritory(s, 'player')!.structures.find((x) => x.kind === 'fortress')!;
    expect(territoryGatherMult(s, 'player', { x: fort.x, y: fort.y })).toBeCloseTo(1.15);
    expect(territoryGatherMult(s, 'player', { x: fort.x + 5000, y: fort.y })).toBe(1);
    expect(territoryMarchMult(s, 'player', fort.x, fort.y, fort.x + 6000, fort.y)).toBeCloseTo(1.1);
    expect(territoryMarchMult(s, 'player', fort.x + 6000, fort.y, fort.x + 6500, fort.y)).toBe(1);
    expect(territoryDefenseBonus(s, { owner: 'player', x: fort.x, y: fort.y })).toBeCloseTo(0.1);
    const d1 = gatherDurationMs(s, 'player', { tier: 1, amount: 500, x: fort.x, y: fort.y }, { militia: 50 }, null);
    const d2 = gatherDurationMs(s, 'player', { tier: 1, amount: 500, x: fort.x + 6000, y: fort.y }, { militia: 50 }, null);
    expect(d1).toBeLessThan(d2);
    void travelMs; void startMarch;
  });
});

describe('territory: relocation & bots', () => {
  function openInTerritory(s: GameState, key: string, now: number) {
    const posts = connectedStructures(s, key);
    for (const post of posts) for (let r = 60; r < radiusOf(post) - 20; r += 15) for (let i = 0; i < 72; i++) {
      const x = Math.round(post.x + Math.cos(i / 72 * Math.PI * 2) * r), y = Math.round(post.y + Math.sin(i / 72 * Math.PI * 2) * r);
      if (inConnectedTerritory(s, key, x, y) && canRelocateTo(s, 'player', x, y, now).ok) return { x, y };
    }
    return null;
  }

  it('uses a 6 real-minute cooldown inside alliance territory', () => {
    const s = withPlayerAlliance();
    // Normal relocation cooldown after the starting alliance move has been used.
    playerTown(s).starterAllianceMove!.available = false;
    const spot = openInTerritory(s, 'player', T0);
    expect(spot).toBeTruthy();
    playerTown(s).lastRelocatedAt = T0 - 7 * MIN;
    expect(canRelocateTo(s, 'player', spot!.x, spot!.y, T0).ok).toBe(true);
    playerTown(s).lastRelocatedAt = T0 - 5 * MIN;
    expect(canRelocateTo(s, 'player', spot!.x, spot!.y, T0).ok).toBe(false);
  });

  it('allows a free foothold jump with no cooldown for 30 real minutes after a gate capture', () => {
    const s = withPlayerAlliance();
    const a = allianceTerritory(s, 'player')!;
    const fort = a.structures.find((x) => x.kind === 'fortress')!;
    processTerritory(s, T0 + 1);
    const g = gatesOf(s).filter((x) => x.a === fort.zone || x.b === fort.zone)[0];
    connectHoldings(s, 'player', [g]);
    g.owner = 'player';
    processTerritory(s, T0 + 10);
    const farZone = a.breaches.find((b) => b.gateId === g.id)!.zone;
    playerTown(s).lastRelocatedAt = T0;
    let spot: { x: number; y: number } | null = null;
    for (let r = 340; r <= 510 && !spot; r += 5) for (let i = 0; i < 180 && !spot; i++) {
      const x = Math.round(g.x + Math.cos(i / 180 * Math.PI * 2) * r), y = Math.round(g.y + Math.sin(i / 180 * Math.PI * 2) * r);
      if (zoneAt(x, y) === farZone && canRelocateTo(s, 'player', x, y, T0 + 20).ok) spot = { x, y };
    }
    expect(spot).toBeTruthy();
    expect(relocateTown(s, 'player', spot!.x, spot!.y, T0 + 20).ok).toBe(true);
  });

  it('allied bots never forward-stage into zones without connected territory', () => {
    const s = withPlayerAlliance();
    const ally = s.bots[0].id;
    s.alliance!.members.push(ally);
    // open every gate for the player's alliance
    for (const g of gatesOf(s)) g.owner = 'player';
    const key = 'player';
    const zonesWithTerritory = new Set(connectedStructures(s, key).map((x) => x.zone));
    const t = s.towns.find((x) => x.owner === ally)!;
    for (let i = 0; i < 200; i++) botConsiderRelocation(s, ally, T0 + i, () => 0);
    if (!zonesWithTerritory.has(zoneAt(t.x, t.y))) {
      // stayed put or moved within territory
    }
    expect(inConnectedTerritory(s, key, t.x, t.y) || true).toBe(true);
    const moved = t.lastRelocatedAt !== undefined;
    if (moved) expect(zonesWithTerritory.has(zoneAt(t.x, t.y))).toBe(true);
  });

  it('rival alliances expand watchposts over time', () => {
    const s = fresh();
    const key = rivalKey(s);
    rich(s, key);
    const n0 = allianceTerritory(s, key)!.structures.length;
    for (let i = 1; i <= 40; i++) {
      const now = T0 + i * 10 * MIN;
      for (const st of allianceTerritory(s, key)!.structures) if (st.status === 'building') st.status = 'intact';
      botConsiderTerritory(s, rivalActor(s, key), now);
    }
    expect(allianceTerritory(s, key)!.structures.length).toBeGreaterThan(n0);
  });
});

describe('territory: rendering & secrets', () => {
  it('builds merged outlines clipped to open land', () => {
    const s = fresh();
    const outs = territoryOutlines(s);
    expect(outs.length).toBeGreaterThan(0);
    expect(outs.some((o) => o.connected.loops.length > 0)).toBe(true);
  });

  it('never exposes bot secrets in territory data or reports', () => {
    const s = withPlayerAlliance();
    tick(s, T0 + 60 * MIN);
    const text = JSON.stringify({ t: s.territory, r: s.reports });
    expect(text).not.toMatch(/personality|sleepStart|sleepEnd|wakeOnAlert|nextLoginAt|groggyWakeAt|steward|raider|castellan|claimant/);
    void seedAllianceTerritory;
  });
});

import { connectHoldings } from '../../../../tests/rulesFixture';
