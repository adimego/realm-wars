// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import {
  newGame, tick, startMarch, validateMarch, playerTown, createAlliance, zoneAt, gatesOf, crossZoneBlock,
  allianceKeyOf, landmarksOf,
} from '../src/game/sim/engine';
import type { GameState, MarchKind, Town } from '../src/game/sim/types';
import {
  bootstrapTerritory, allianceTerritory, processTerritory, onGateCaptured, gateTerritoryNodes, connectedTerritoryNodes,
  territoryOwnerAt, territorySampler, inObjectiveNeutralRing, isConnected, wouldConnect, territoryAssaultBlock,
  holdingBenefitStatus, migrateGateWatchposts, GATE_TERRITORY_RADIUS, WATCHPOST_RADIUS, allStructures,
  type TerritoryStructure,
} from '../src/game/sim/territory';
import { landmarkBuffs, landmarkTreasuryIncomePerHour } from '../src/game/sim/landmarks';
import { collectDockTariff, docksOf } from '../src/game/sim/trade';
import { sendScout } from '../src/game/sim/scout';
import { launchRally, rallyTargetInfo, allianceOf } from '../src/game/sim/alliances';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { playerProfile } from '../src/game/sim/profiles';
import { structureAllianceName, zoneBounds } from '../src/game/sim/kingdom';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  deserializeMultiplayerWorld, serializeMultiplayerWorld, migrateMultiplayerWorld, tickMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { territoryOutlines, gateTerritoryOutline } from '../src/ui/pixi/territoryBorders';
import { gateShape, gateLobeDistance, gateSideDistance, circleToGateShape, insideGateShape } from '../src/game/sim/gateShape';
import {
  territoryVersion, structureTerrainReason, structuresLink, isTerritoryTouchingGate, previewReaches,
  rivalTerritoryReason, OBJECTIVE_NEUTRAL_RADIUS, canPlaceWatchpost, gateTerritoryVisibleAt, gateTerritoryPlacementReason, canPlaceFortress, placeWatchpost, placeFortress, seedAllianceTerritory, territoryState, rebuildFortress,
} from '../src/game/sim/territory';

import * as FM from '../src/game/sim/territory';

const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime();
let seq = 0;

function solo(allied = false): GameState {
  const s = newGame(T0, 5);
  s.tutorial.active = false;
  for (const t of s.towns) { t.troops = { militia: 5000, archer: 500 }; t.scouts = 20; }
  for (const g of gatesOf(s)) g.owner = null;
  if (allied) found(s);
  bootstrapTerritory(s, s.lastTick);
  s.territory!.alliances = s.territory!.alliances.filter((a) => a.allianceKey === 'player');
  for (const a of s.territory!.alliances) a.structures = [];
  return s;
}
function found(s: GameState) {
  const p = playerTown(s);
  p.buildings.embassy = 2;
  p.buildings.castle = 6;
  expect(createAlliance(s, 'Rules Alliance', 'RUL', s.lastTick)).toBeNull();
  bootstrapTerritory(s, s.lastTick);
}
function post(s: GameState, key: string, kind: 'fortress' | 'watchpost', x: number, y: number): TerritoryStructure {
  let a = allianceTerritory(s, key);
  if (!a) {
    s.territory ??= { version: 2, alliances: [] } as any;
    s.territory.alliances.push({ allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: s.lastTick, breaches: [] });
    a = allianceTerritory(s, key)!;
  }
  const st: TerritoryStructure = {
    id: 'rules_' + (++seq), allianceKey: key, kind, x, y, zone: zoneAt(x, y), status: 'intact',
    buildStartedAt: 0, buildEndsAt: 0, builders: [], garrison: {}, garrisonBy: [], burnEndsAt: null, burnStartedAt: null,
    disconnectedAt: null, footholdUntil: null, linkedGateId: null, cost: { wood: 0, stone: 0, gold: 0 }, placedAt: 0,
  };
  a.structures.push(st);
  return st;
}
/** A point in the given zone at exactly d from the gate. */
function side(s: GameState, gateId: string, zone: number, d: number): { x: number; y: number } {
  const g = gatesOf(s).find((x) => x.id === gateId)!;
  const b = zoneBounds(zone);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const base = Math.atan2(cy - g.y, cx - g.x);
  for (let i = 0; i < 180; i++) {
    const off = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 90;
    const x = g.x + Math.cos(base + off) * d, y = g.y + Math.sin(base + off) * d;
    if (zoneAt(x, y) === zone) return { x, y };
  }
  throw new Error('no point');
}
function at(s: GameState, key: string, kind: 'fortress' | 'watchpost', gateId: string, zone: number, d: number) {
  const p = side(s, gateId, zone, d);
  return post(s, key, kind, p.x, p.y);
}
function homeGate(s: GameState) {
  const z = zoneAt(playerTown(s).x, playerTown(s).y);
  const g = gatesOf(s).find((x) => x.a === z || x.b === z)!;
  return { g, home: z, far: g.a === z ? g.b : g.a };
}
function botAlliance(s: GameState, bot: Town, id = 'ai_rules') {
  s.kingdom!.aiAlliances.push({ id, name: 'Bot League', tag: 'BOT', members: [bot.owner], organic: true });
  return id;
}
const march = (s: GameState, owner: string, kind: MarchKind, targetId: string) =>
  validateMarch(s, owner, { kind, targetId, troops: { militia: 10 }, heroId: null });
function mem(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function multi() {
  const w = createMultiplayerWorld(9, T0);
  for (const id of ['a', 'b', 'c', 'd']) {
    joinMultiplayerWorld(w, { userId: id, lordName: id.toUpperCase() });
    const t = w.state.towns.find((q) => q.id === w.players[id].townId)!;
    t.buildings.castle = 6; t.buildings.embassy = 2;
    t.troops = { militia: 5000, archer: 500 }; t.scouts = 20;
  }
  expect(applyPlayerCommand(w, 'a', { type: 'create_alliance', name: 'First League', tag: 'FST' }).ok).toBe(true);
  expect(applyPlayerCommand(w, 'c', { type: 'create_alliance', name: 'Second League', tag: 'SEC' }).ok).toBe(true);
  const al = w.alliances.find((x) => x.members.includes('a'))!;
  expect(applyPlayerCommand(w, 'b', { type: 'join_alliance', allianceId: al.id }).ok).toBe(true);
  projectStateForPlayer(w, 'd');
  bootstrapTerritory(w.state, w.state.lastTick);
  return { w, al };
}
function mpView(w: ReturnType<typeof createMultiplayerWorld>, viewer: string, subject: string) {
  const v = projectStateForPlayer(w, viewer);
  const t = v.towns.find((q) => q.id === w.players[subject].townId)!;
  return { v, t, profile: playerProfile(v, t.owner, v.lastTick)! };
}

describe('multiplayer alliance membership persists', () => {
  it('shows every human alliance and labels structures with the alliance for every viewer, including offline members', () => {
    const { w, al } = multi();
    const owner = w.players.a.ownerKey;
    const town = w.state.towns.find((t) => t.id === w.players.a.townId)!;
    let group = allianceTerritory(w.state, al.id);
    if (!group) { post(w.state, al.id, 'fortress', town.x + 250, town.y); group = allianceTerritory(w.state, al.id)!; }
    group.structures = [];
    const fort = post(w.state, al.id, 'fortress', town.x + 250, town.y);
    const wp = post(w.state, al.id, 'watchpost', town.x + 250, town.y + 450);
    fort.allianceKey = owner; wp.allianceKey = owner;

    tickMultiplayerWorld(w, 3600);
    expect(w.players.a.allianceId).toBe(al.id);
    expect(w.players.b.allianceId).toBe(al.id);
    for (const viewer of ['a', 'c', 'd']) {
      const { v, profile } = mpView(w, viewer, 'b');
      expect(profile.alliance?.name).toBe('First League');
      const f = allStructures(v).find((x) => x.id === fort.id)!;
      const p = allStructures(v).find((x) => x.id === wp.id)!;
      expect(structureAllianceName(v, f.id, f.allianceKey)).toBe('[FST] First League');
      expect(structureAllianceName(v, p.id, p.allianceKey)).toBe('[FST] First League');
      expect(isConnected(v, p)).toBe(true);
    }
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(restored, restored.state.lastTick);
    expect(mpView(restored, 'd', 'a').profile.alliance?.name).toBe('First League');
    expect(mpView(restored, 'a', 'c').profile.alliance?.name).toBe('Second League');
    expect(mpView(restored, 'a', 'd').profile.alliance).toBeNull();
  });

  it('repairs one-sided membership records once, without rejoining lords who left', () => {
    const { w, al } = multi();
    w.players.b.allianceId = null;
    const second = w.alliances.find((x) => x.members.includes('c'))!;
    second.members = [];
    expect(applyPlayerCommand(w, 'd', { type: 'join_alliance', allianceId: al.id }).ok).toBe(true);
    expect(applyPlayerCommand(w, 'd', { type: 'leave_alliance' }).ok).toBe(true);
    migrateMultiplayerWorld(w, w.state.lastTick);
    expect(w.players.b.allianceId).toBe(al.id);
    expect(second.members).toContain('c');
    expect(w.players.d.allianceId).toBeNull();
    const snapshot = JSON.stringify({ alliances: w.alliances.map((a) => [a.id, a.members, a.leaderId]), players: Object.values(w.players).map((p) => p.allianceId) });
    migrateMultiplayerWorld(w, w.state.lastTick);
    expect(JSON.stringify({ alliances: w.alliances.map((a) => [a.id, a.members, a.leaderId]), players: Object.values(w.players).map((p) => p.allianceId) })).toBe(snapshot);
  });

  it('never places automatic Fortresses for other human alliances', () => {
    const { w } = multi();
    for (const a of w.state.territory!.alliances) if (w.alliances.some((al) => al.id === a.allianceKey)) a.structures = [];
    projectStateForPlayer(w, 'd');
    bootstrapTerritory(w.state, w.state.lastTick);
    for (const a of w.state.territory!.alliances) if (a.allianceKey.startsWith('mpa_') || a.allianceKey === 'player') {
      expect(a.structures.filter((st) => st.kind === 'fortress')).toHaveLength(0);
    }
  });
});

describe('alliance-less lords obey gates', () => {
  for (const who of ['player', 'bot'] as const) {
    it('blocks ' + who + ' attacks, reinforcement, gathering and scouting across a personally held gate', () => {
      const s = solo();
      const actor = who === 'player' ? playerTown(s) : s.towns.find((t) => t.owner !== 'player')!;
      const z = zoneAt(actor.x, actor.y);
      const g = gatesOf(s).find((x) => x.a === z || x.b === z)!;
      const far = g.a === z ? g.b : g.a;
      g.owner = actor.owner;
      for (const other of gatesOf(s)) if (other.a === z || other.b === z) other.owner = actor.owner;
      const enemy = s.towns.find((t) => t !== actor && t.owner !== 'player' && zoneAt(t.x, t.y) === far)!;
      const target = enemy ?? s.towns.find((t) => t !== actor && t.owner !== actor.owner)!;
      const p = side(s, g.id, far, 200);
      const local = s.towns.find((t) => t !== actor && t.owner !== 'player' && zoneAt(t.x, t.y) === z);
      const node = s.nodes.find((n) => n.respawnAt === null)!;
      node.x = p.x; node.y = p.y;
      target.x = p.x; target.y = p.y;
      const ownGate = gatesOf(s).find((x) => (x.a === far || x.b === far) && x.a !== z && x.b !== z)!;
      ownGate.owner = actor.owner;

      expect(march(s, actor.owner, 'attack', target.id)).toMatch(/alliance|closed|gate/i);
      expect(march(s, actor.owner, 'gather', node.id)).toMatch(/alliance|closed|gate/i);
      expect(march(s, actor.owner, 'scout', target.id)).toMatch(/alliance|closed|gate/i);
      expect(march(s, actor.owner, 'reinforce', ownGate.id)).toMatch(/alliance|closed|gate/i);
      expect(startMarch(s, actor.owner, { kind: 'attack', targetId: target.id, troops: { militia: 10 }, heroId: null }, s.lastTick)).toBeTruthy();
      if (local) expect(crossZoneBlock(s, actor.owner, local.x, local.y)).toBeNull();

      if (who === 'player') {
        expect(sendScout(s, target.id, s.lastTick)).toMatch(/alliance|closed|gate/i);
        found(s);
        expect(crossZoneBlock(s, 'player', p.x, p.y)).toBeNull();
        expect(march(s, 'player', 'gather', node.id)).toBeNull();
      } else {
        botAlliance(s, actor);
        expect(crossZoneBlock(s, actor.owner, p.x, p.y)).toBeNull();
        expect(march(s, actor.owner, 'gather', node.id)).toBeNull();
      }
    });
  }

  it('turns back a march when its lord loses alliance access in transit', () => {
    const s = solo(true);
    const { g, far } = homeGate(s);
    g.owner = 'player';
    const p = side(s, g.id, far, 200);
    const node = s.nodes.find((n) => n.respawnAt === null)!;
    node.x = p.x; node.y = p.y;
    expect(startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: { militia: 10 }, heroId: null }, s.lastTick)).toBeNull();
    const m = s.marches.find((x) => x.owner === 'player')!;
    g.owner = null;
    tick(s, m.arriveAt + 1);
    expect(m.phase === 'returning' || !s.marches.includes(m)).toBe(true);
    expect(node.gathererMarchId ?? null).not.toBe(m.id);
  });

  it('cancels a rally whose route closes before departure and returns its troops', () => {
    const s = solo(true);
    const { g, far } = homeGate(s);
    g.owner = 'player';
    const p = side(s, g.id, far, 200);
    const target = s.towns.find((t) => t.owner !== 'player')!;
    target.x = p.x; target.y = p.y;
    const ally = s.towns.find((t) => t.owner !== 'player' && t !== target && zoneAt(t.x, t.y) === zoneAt(playerTown(s).x, playerTown(s).y))!;
    allianceOf(s).members.push(ally.owner);
    const hero = s.heroes.find((h) => h.unlocked)!;
    expect(rallyTargetInfo(s, target.id)?.ok).toBe(true);
    g.owner = null;
    expect(rallyTargetInfo(s, target.id)?.ok).toBe(false);
    g.owner = 'player';
    const err = launchRally(s, target.id, { militia: 100 }, hero.id, 5, s.lastTick);
    if (err) throw new Error(err);
    const r = allianceOf(s).rallies![0];
    g.owner = null;
    const before = playerTown(s).troops.militia ?? 0;
    tick(s, r.departsAt + 1);
    expect(s.marches.some((m) => m.owner === 'player' && m.targetId === target.id)).toBe(false);
    expect(playerTown(s).troops.militia ?? 0).toBeGreaterThanOrEqual(before);
  });

  it('rejects alliance-less cross-zone marches and scouts on the multiplayer server', () => {
    const { w } = multi();
    const s = w.state;
    const d = w.players.d;
    const t = s.towns.find((q) => q.id === d.townId)!;
    const z = zoneAt(t.x, t.y);
    const g = gatesOf(s).find((x) => x.a === z || x.b === z)!;
    for (const gate of gatesOf(s)) gate.owner = d.ownerKey;
    const p = side(s, g.id, g.a === z ? g.b : g.a, 200);
    const node = s.nodes.find((n) => n.respawnAt === null)!;
    node.x = p.x; node.y = p.y;
    const target = s.towns.find((q) => q.owner !== d.ownerKey && q.owner.startsWith('bot')) ?? s.towns.find((q) => q.id === w.players.c.townId)!;
    target.x = p.x; target.y = p.y;
    const gather = applyPlayerCommand(w, 'd', { type: 'send_march', kind: 'gather', targetId: node.id, troops: { militia: 10 } });
    expect(gather.ok).toBe(false);
    if (!gather.ok) expect(gather.error).toMatch(/join or found an alliance/i);
    const scout = applyPlayerCommand(w, 'd', { type: 'send_scout', targetId: target.id });
    expect(scout.ok).toBe(false);
    if (!scout.ok) expect(scout.error).toMatch(/join or found an alliance/i);
  });
  for (const who of ['player', 'bot'] as const) {
    it('blocks ' + who + ' alliance scouts at closed gates and turns back scouts whose gate closes', () => {
      const s = solo(who === 'player');
      const actor = who === 'player' ? playerTown(s) : s.towns.find((t) => t.owner !== 'player')!;
      if (who === 'bot') botAlliance(s, actor);
      const z = zoneAt(actor.x, actor.y);
      const g = gatesOf(s).find((x) => x.a === z || x.b === z)!;
      const far = g.a === z ? g.b : g.a;
      const target = s.towns.find((t) => t !== actor && t.owner !== 'player' && t.owner !== actor.owner)!;
      Object.assign(target, side(s, g.id, far, 200));
      const scout = () => who === 'player'
        ? sendScout(s, target.id, s.lastTick)
        : startMarch(s, actor.owner, { kind: 'scout', targetId: target.id, troops: {}, heroId: null, scouts: 5 }, s.lastTick);

      expect(scout()).toMatch(/closed|capture|gate/i);
      expect(march(s, actor.owner, 'scout', target.id)).toMatch(/closed|capture|gate/i);
      expect(s.marches.filter((m) => m.owner === actor.owner)).toHaveLength(0);
      expect(actor.scouts).toBe(20);
      if (who === 'player') expect(sendScout(s, g.id, s.lastTick)).toBeNull();

      g.owner = actor.owner;
      expect(scout()).toBeNull();
      const m = s.marches.find((x) => x.owner === actor.owner && x.targetId === target.id)!;
      expect(m).toBeDefined();
      g.owner = null;
      tick(s, m.arriveAt + 1);
      expect(m.label).toBe('Turned back by a closed gate');
      expect(m.phase).toBe('returning');
      expect(s.reports.some((r) => r.kind === 'scout' && (r as any).scout?.targetId === target.id)).toBe(false);
    });
  }

  it('rejects allied non-holder scouts on the multiplayer server and allows the gate holder', () => {
    const { w } = multi();
    const s = w.state;
    for (const gate of gatesOf(s)) gate.owner = w.players.a.ownerKey;
    const c = s.towns.find((q) => q.id === w.players.c.townId)!;
    const z = zoneAt(c.x, c.y);
    const g = gatesOf(s).find((x) => x.a === z || x.b === z)!;
    const target = s.towns.find((q) => q.id === w.players.d.townId)!;
    Object.assign(target, side(s, g.id, g.a === z ? g.b : g.a, 200));
    const scout = applyPlayerCommand(w, 'c', { type: 'send_scout', targetId: target.id });
    expect(scout.ok).toBe(false);
    if (!scout.ok) expect(scout.error).toMatch(/closed|capture|gate/i);
    const legacy = applyPlayerCommand(w, 'c', { type: 'send_march', kind: 'scout', targetId: target.id, troops: { militia: 1 } });
    expect(legacy.ok).toBe(false);
    expect(c.scouts).toBe(20);

    for (const gate of gatesOf(s)) gate.owner = w.players.c.ownerKey;
    expect(applyPlayerCommand(w, 'c', { type: 'send_scout', targetId: target.id }).ok).toBe(true);
  });

});

describe('Shrines and Docks', () => {
  it('lets alliance-less humans and bots attack every landmark tier and Dock in their zone, but not across closed gates', () => {
    for (const who of ['player', 'bot']) {
      const s = solo();
      const actor = who === 'player' ? playerTown(s) : s.towns.find((t) => t.owner !== 'player')!;
      const targets = [...landmarksOf(s), ...docksOf(s)];
      expect(docksOf(s).length).toBeGreaterThan(0);
      for (const target of targets) {
        target.owner = null;
        const p = target === landmarksOf(s).find((l) => l.id === 'lm_citadel') ? null : target;
        const zone = zoneAt(target.x, target.y);
        const near = s.towns.find((t) => zoneAt(t.x, t.y) === zone && t !== actor);
        actor.x = p ? target.x + 300 : (near?.x ?? target.x + 300);
        actor.y = p ? target.y : (near?.y ?? target.y);
        if (zoneAt(actor.x, actor.y) !== zone) { actor.x = target.x; actor.y = target.y; }
        const err = march(s, actor.owner, 'capture', target.id);
        if (target.id !== 'lm_citadel') expect(err, target.id).toBeNull();
        else expect(territoryAssaultBlock(s, actor.owner, target.id)).toBeNull();

        const g = gatesOf(s).find((x) => x.a === zone || x.b === zone)!;
        const outside = side(s, g.id, g.a === zone ? g.b : g.a, 200);
        actor.x = outside.x; actor.y = outside.y;
        expect(march(s, actor.owner, 'capture', target.id), target.id + ' cross-zone').toBeTruthy();
      }
    }
  });

  it('pays alliance income and tariffs only while connected; landmark buffs always apply to the holding alliance or an alliance-less holder', () => {
    const s = solo(true);
    const lm = landmarksOf(s).find((l) => l.id !== 'lm_citadel')!;
    const dock = docksOf(s).find((d) => d.zoneId === zoneAt(lm.x, lm.y))!;
    lm.owner = 'player'; dock.owner = 'player';
    const zero = { wood: 0, stone: 0, gold: 0 };
    const ally = s.towns.filter((t) => t.owner !== 'player').at(-1)!;
    allianceOf(s).members.push(ally.owner);
    const buffs = landmarkBuffs(s, 'player');
    expect(Object.values(buffs).some((v) => !!v)).toBe(true);
    expect(landmarkBuffs(s, ally.owner)).toEqual(buffs);
    expect(landmarkTreasuryIncomePerHour(s, 'player', allianceKeyOf)).toEqual(zero);
    expect(holdingBenefitStatus(s, lm, true)).toBe('Disconnected · no treasury income (buffs still active)');

    const lf = post(s, 'player', 'fortress', lm.x + 250, lm.y);
    const a = allianceTerritory(s, 'player')!;
    expect(landmarkTreasuryIncomePerHour(s, 'player', allianceKeyOf).gold + landmarkTreasuryIncomePerHour(s, 'player', allianceKeyOf).wood).toBeGreaterThan(0);
    expect(Object.values(landmarkBuffs(s, 'player')).some((v) => !!v)).toBe(true);

    const before = a.treasury.wood;
    collectDockTariff(s, dock, 'wood', 100, 1000, dock.zoneId, dock.zoneId, s.lastTick);
    // Connect the Dock through a separate fortress position.
    if (holdingBenefitStatus(s, dock) !== 'Connected · alliance benefits active') expect(a.treasury.wood).toBe(before);
    lf.x = dock.x + 200; lf.y = dock.y; lf.zone = zoneAt(lf.x, lf.y);
    const connectedBefore = a.treasury.wood;
    collectDockTariff(s, dock, 'wood', 100, 1000, dock.zoneId, dock.zoneId, s.lastTick);
    expect(a.treasury.wood).toBeGreaterThan(connectedBefore);

    const bot = s.towns.find((t) => t.owner !== 'player')!;
    lm.owner = bot.owner; dock.owner = bot.owner;
    expect(landmarkTreasuryIncomePerHour(s, bot.owner, allianceKeyOf)).toEqual(zero);
    expect(landmarkBuffs(s, bot.owner)).toEqual(buffs);
    expect(Object.values(landmarkBuffs(s, 'player')).every((v) => !v)).toBe(true);
    expect(Object.values(landmarkBuffs(s, ally.owner)).every((v) => !v)).toBe(true);
    expect(holdingBenefitStatus(s, lm, true)).toBe('No alliance · no treasury income (buffs active for holder only)');
    const gold = JSON.stringify(s.territory!.alliances.map((x) => x.treasury));
    collectDockTariff(s, dock, 'wood', 100, 1000, dock.zoneId, dock.zoneId, s.lastTick);
    expect(JSON.stringify(s.territory!.alliances.map((x) => x.treasury))).toBe(gold);
    expect(lm.owner).toBe(bot.owner);
  });
});

describe('captured gates are territory nodes', () => {
  it('claims a Watchpost-sized ring without creating a structure, links across it, and loses it with the gate', () => {
    const s = solo(true);
    const { g, home, far } = homeGate(s);
    expect(GATE_TERRITORY_RADIUS).toBe(WATCHPOST_RADIUS);
    const left = at(s, 'player', 'fortress', g.id, home, 500);
    const right = at(s, 'player', 'watchpost', g.id, far, 500);
    const n1 = side(s, g.id, home, 100), n2 = side(s, g.id, far, 100);
    s.territory!.gateRingsV1 = true;
    processTerritory(s, s.lastTick);
    expect(territoryOwnerAt(s, n1.x, n1.y)).toBeNull();
    expect(inObjectiveNeutralRing(s, n1.x, n1.y)).toBe(true);
    expect(isConnected(s, right)).toBe(false);

    const count = allStructures(s).length;
    g.owner = 'player';
    processTerritory(s, s.lastTick);
    expect(allStructures(s).length).toBe(count);
    expect(onGateCaptured(s, g, s.lastTick)).toBeNull();
    expect(allStructures(s).length).toBe(count);
    expect(territoryOwnerAt(s, n1.x, n1.y)).toBe('player');
    expect(territoryOwnerAt(s, n2.x, n2.y)).toBe('player');
    expect(connectedTerritoryNodes(s, 'player').some((n) => n.gateRing?.id === g.id)).toBe(true);
    expect(isConnected(s, left)).toBe(true);
    expect(isConnected(s, right)).toBe(true);
    const beyond = side(s, g.id, far, 540);
    expect(wouldConnect(s, 'player', beyond.x, beyond.y)).toBe(true);

    const idx = s.territory!.alliances.findIndex((a) => a.allianceKey === 'player');
    expect(territorySampler(s)(n2.x, n2.y)).toBe(idx * 2);
    expect(territoryOutlines(s).some((o) => (o as any).allianceKey === 'player' || (o as any).key === 'player')).toBe(true);
    expect(JSON.stringify(s.territory)).not.toContain('gate-ring:');

    const bot = s.towns.find((t) => t.owner !== 'player')!;
    const enemy = botAlliance(s, bot);
    at(s, enemy, 'fortress', g.id, far, 1000);
    g.owner = bot.owner;
    expect(territoryOwnerAt(s, n2.x, n2.y)).toBe(enemy);
    expect(isConnected(s, right)).toBe(false);
    expect(gateTerritoryNodes(s, 'player')).toHaveLength(0);
    g.owner = null;
    expect(territoryOwnerAt(s, n2.x, n2.y)).toBeNull();
    expect(inObjectiveNeutralRing(s, n2.x, n2.y)).toBe(true);
  });

  it('allows humans and bots to attack neutral and enemy gates only when their territory touches the ring', () => {
    for (const who of ['player', 'bot']) {
      const s = solo(true);
      const { g, home, far } = homeGate(s);
      const bots = s.towns.filter((t) => t.owner !== 'player');
      const attacker = who === 'player' ? playerTown(s) : bots[0];
      const key = who === 'player' ? 'player' : botAlliance(s, attacker);
      const holder = bots[1];
      botAlliance(s, holder, 'ai_holder');
      const pos = side(s, g.id, home, 100);
      attacker.x = pos.x; attacker.y = pos.y;
      territoryVersion(s);
      const lobe = gateShape(g).sides.find((q) => q.zone === home)!;
      const along = (d: number) => ({ x: Math.round(lobe.x + Math.cos(lobe.normal) * d), y: Math.round(lobe.y + Math.sin(lobe.normal) * d) });
      const touching = along(lobe.radius + 390), outside = along(lobe.radius + 410);
      const f = post(s, key, 'fortress', outside.x, outside.y);
      for (const owner of [null, holder.owner]) {
        g.owner = owner;
        expect(territoryAssaultBlock(s, attacker.owner, g.id)).toMatch(/touch this gate/);
        expect(march(s, attacker.owner, 'capture', g.id)).toMatch(/touch this gate/);
        f.x = touching.x; f.y = touching.y; f.zone = zoneAt(f.x, f.y);
        expect(territoryAssaultBlock(s, attacker.owner, g.id)).toBeNull();
        expect(march(s, attacker.owner, 'capture', g.id)).toBeNull();
        f.x = outside.x; f.y = outside.y; f.zone = zoneAt(f.x, f.y);
      }
    }
    const s = solo();
    const { g } = homeGate(s);
    expect(march(s, 'player', 'capture', g.id)).toMatch(/Join or found/);
  });

  function legacy(s: GameState, key: string) {
    const { g, home, far } = homeGate(s);
    g.owner = 'player';
    const fort = at(s, key, 'fortress', g.id, home, 500);
    const fh = at(s, key, 'watchpost', g.id, far, 210);
    fh.linkedGateId = g.id;
    fh.cost = { wood: 2000, stone: 1000, gold: 400 };
    fh.garrison = { militia: 30 };
    fh.garrisonBy = [{ owner: 'player', troops: { militia: 30 } }];
    let prev = fh;
    for (const d of [650, 1100]) {
      const n = at(s, key, 'watchpost', g.id, far, d);
      prev = n;
    }
    delete s.territory!.gateRingsV1;
    return { g, fort, fh, farPost: prev };
  }

  it('migrates Solo saves once, refunding half the cost, returning troops and preserving connectivity', () => {
    const s = solo(true);
    const { g, fort, fh, farPost } = legacy(s, 'player');
    const a = allianceTerritory(s, 'player')!;
    a.treasury = { wood: 0, stone: 0, gold: 0 };
    const troops = playerTown(s).troops.militia ?? 0;
    const migration = migrateGateWatchposts(structuredClone(s));
    expect(migration).toEqual({ removed: 1, refunds: { player: { wood: 1000, stone: 500, gold: 200 } } });

    const storage = mem();
    saveGame(storage, s);
    const loaded = loadGame(storage, s.lastTick).state;
    expect(allStructures(loaded).some((st) => st.id === fh.id)).toBe(false);
    const kept = allStructures(loaded).find((st) => st.id === farPost.id)!;
    expect(allStructures(loaded).some((st) => st.preservedGateLinks?.includes(g.id)) ||
      gateTerritoryNodes(loaded, 'player').some((ring) => ring.gateRing?.id === g.id &&
        allStructures(loaded).some((st) => st.allianceKey === 'player' && st.zone === kept.zone && structuresLink(loaded, ring, st)))).toBe(true);
    expect(isConnected(loaded, kept)).toBe(true);
    expect(isConnected(loaded, allStructures(loaded).find((st) => st.id === fort.id)!)).toBe(true);
    expect(playerTown(loaded).troops.militia ?? 0).toBeGreaterThanOrEqual(troops + 30);
    const treasury = { ...allianceTerritory(loaded, 'player')!.treasury };
    saveGame(storage, loaded);
    const again = loadGame(storage, loaded.lastTick).state;
    expect(allianceTerritory(again, 'player')!.treasury).toEqual(treasury);
    gatesOf(again).find((x) => x.id === g.id)!.owner = null;
    expect(isConnected(again, allStructures(again).find((st) => st.id === farPost.id)!)).toBe(false);
  });

  it('removes legacy gate Watchposts from multiplayer worlds without touching ordinary Watchposts', () => {
    const { w, al } = multi();
    const s = w.state;
    bootstrapTerritory(s, s.lastTick);
    const g = gatesOf(s)[0];
    g.owner = w.players.a.ownerKey;
    // Clear existing territory of this alliance.
    const existing = allianceTerritory(s, al.id);
    if (existing) existing.structures = [];
    at(s, al.id, 'fortress', g.id, g.a, 500);
    const fh = at(s, al.id, 'watchpost', g.id, g.b, 210);
    fh.linkedGateId = g.id;
    at(s, al.id, 'watchpost', g.id, g.b, 650);
    const normal = at(s, al.id, 'watchpost', g.id, g.b, 1100);
    delete s.territory!.gateRingsV1;
    const before = { ...allianceTerritory(s, al.id)!.treasury };
    migrateMultiplayerWorld(w, s.lastTick);
    const a = allianceTerritory(w.state, al.id)!;
    expect(a.structures.some((st) => st.id === fh.id)).toBe(false);
    expect(a.structures.some((st) => st.id === normal.id)).toBe(true);
    expect(isConnected(w.state, a.structures.find((st) => st.id === normal.id)!)).toBe(true);
    expect(a.treasury.wood - before.wood).toBe(1500);
    const after = { ...a.treasury };
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(restored, restored.state.lastTick);
    expect(allianceTerritory(restored.state, al.id)!.treasury).toEqual(after);
  });
});


describe('gate territory lobes', () => {
  it('gives every side of every gate open land for at least two Watchposts outside its lobe', () => {
    const s = solo(true);
    territoryVersion(s);
    const rows: string[] = [];
    const kinds = new Set<string>();
    for (const g of gatesOf(s)) {
      kinds.add(g.kind);
      const shape = gateShape(g);
      for (const lobe of shape.sides) {
        const ratio = lobe.halfWidth / lobe.radius;
        expect(ratio).toBeGreaterThanOrEqual(2.5);
        expect(ratio).toBeLessThanOrEqual(3);
      }
      // Isolate the gate so each count measures direct attachment to this gate.
      g.owner = 'player';
      const ring = gateTerritoryNodes(s, 'player').find((n) => n.gateRing?.id === g.id)!;
      for (const lobe of shape.sides) {
        let area = 0, oldArea = 0;
        const step = 40;
        const reach = Math.max(shape.extent, 300);
        const obstacles = [...landmarksOf(s), ...docksOf(s)];
        for (let x = g.x - reach; x <= g.x + reach; x += step) for (let y = g.y - reach; y <= g.y + reach; y += step) {
          if (zoneAt(x, y) !== lobe.zone || structureTerrainReason(x, y)) continue;
          if (Math.hypot(x - g.x, y - g.y) <= 300) oldArea += step * step;
          if (gateSideDistance(lobe, x, y) <= 0 && !obstacles.some((o) => Math.hypot(o.x - x, o.y - y) < OBJECTIVE_NEUTRAL_RADIUS)) area += step * step;
        }
        const candidates: { x: number; y: number; d: number }[] = [];
        for (let dx = -760; dx <= 760; dx += 40) for (let dy = -760; dy <= 760; dy += 40) {
          const x = Math.round(lobe.x + dx), y = Math.round(lobe.y + dy);
          if (zoneAt(x, y) !== lobe.zone || structureTerrainReason(x, y)) continue;
          if (gateTerritoryPlacementReason(s, x, y)) continue;
          if (circleToGateShape(g, x, y, WATCHPOST_RADIUS, lobe.zone) > 0) continue;
          if (gatesOf(s).some((o) => Math.hypot(o.x - x, o.y - y) < 200)) continue;
          if (obstacles.some((o) => Math.hypot(o.x - x, o.y - y) < 200)) continue;
          if (s.towns.some((o) => Math.hypot(o.x - x, o.y - y) < 150)) continue;
          candidates.push({ x, y, d: Math.max(0, gateSideDistance(lobe, x, y)) + Math.hypot(dx, dy) * 0.01 });
        }
        candidates.sort((a, b) => a.d - b.d);
        const placed: TerritoryStructure[] = [];
        for (const c of candidates) {
          if (placed.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < 200)) continue;
          const w = post(s, 'player', 'watchpost', c.x, c.y);
          if (structuresLink(s, ring, w)) placed.push(w);
          else allianceTerritory(s, 'player')!.structures.pop();
          if (placed.length === 3) break;
        }
        const inside = placed.filter((w) => insideGateShape(g, w.x, w.y)).length;
        rows.push(g.id + ' (' + g.kind + ') zone ' + lobe.zone + ': ' + area + ' px² buildable (old circle ' + oldArea + '); ' + placed.length + ' Watchposts attach from outside, ' + inside + ' inside');
        allianceTerritory(s, 'player')!.structures = allianceTerritory(s, 'player')!.structures.filter((w) => !placed.includes(w));
        expect(placed.length, g.id + ' zone ' + lobe.zone).toBeGreaterThanOrEqual(2);
        expect(inside, g.id + ' zone ' + lobe.zone).toBe(0);
        expect(area).toBeGreaterThan(100000);
      }
      g.owner = null;
    }
    expect([...kinds].sort()).toEqual(['border', 'outer', 'promised']);
    console.log(rows.join('\n'));
  }, 60000);

  it('uses the same lobes for captured and neutral gates, links, assaults, previews and contours', () => {
    const s = solo(true);
    const { g, home } = homeGate(s);
    territoryVersion(s);
    const shape = gateShape(g);
    const lobe = shape.sides.find((q) => q.zone === home)!;
    const points = shape.sides.map((q) => ({ x: q.x, y: q.y }));
    for (const p of points) {
      expect(territoryOwnerAt(s, p.x, p.y)).toBeNull();
      expect(inObjectiveNeutralRing(s, p.x, p.y)).toBe(true);
    }
    expect(gateTerritoryOutline(s, g).length).toBeGreaterThan(0);
    expect(previewReaches(s, lobe.x, lobe.y).some((o) => o.id === g.id)).toBe(true);

    // A Watchpost beyond the old circle touches the lobe and can therefore assault the gate.
    let outer = { x: 0, y: 0 };
    for (let d = 0; d < 700; d += 10) {
      const p = { x: Math.round(lobe.x + Math.cos(lobe.angle) * d), y: Math.round(lobe.y + Math.sin(lobe.angle) * d) };
      if (zoneAt(p.x, p.y) !== home) break;
      outer = p;
      if (circleToGateShape(g, p.x, p.y, WATCHPOST_RADIUS, home) > -60) break;
    }
    const w = post(s, 'player', 'fortress', outer.x, outer.y);
    expect(Math.hypot(w.x - g.x, w.y - g.y)).toBeGreaterThan(600);
    expect(isTerritoryTouchingGate(s, 'player', g)).toBe(true);
    expect(territoryAssaultBlock(s, 'player', g.id)).toBeNull();

    g.owner = 'player';
    const fresh = gateShape(g);
    expect(fresh).toBe(shape);
    const ring = gateTerritoryNodes(s, 'player').find((n) => n.gateRing?.id === g.id)!;
    expect(structuresLink(s, ring, w)).toBe(true);
    for (const p of points) expect(territoryOwnerAt(s, p.x, p.y)).toBe('player');
    expect(rivalTerritoryReason(s, 'someone_else', lobe.x, lobe.y)).not.toBeNull();

    // Standing beside the pass, perpendicular to both approaches, is outside the narrow corridor.
    const nx = -Math.sin(lobe.angle), ny = Math.cos(lobe.angle);
    const lateral = [{ x: g.x + nx * 280, y: g.y + ny * 280 }, { x: g.x - nx * 280, y: g.y - ny * 280 }];
    expect(lateral.some((p) => !insideGateShape(g, p.x, p.y))).toBe(true);
  });

  it('keeps landmark and Dock rings neutral and preserves territory built before a gate capture', () => {
    const s = solo(true);
    const { g, home } = homeGate(s);
    const bot = s.towns.find((t) => t.owner !== 'player')!;
    const enemy = botAlliance(s, bot);
    territoryVersion(s);
    const lobe = gateShape(g).sides.find((q) => q.zone === home)!;
    const x = Math.round(lobe.x + Math.cos(lobe.angle) * 150), y = Math.round(lobe.y + Math.sin(lobe.angle) * 150);

    const rival = post(s, enemy, 'fortress', x, y);
    rival.placedAt = 10;
    // Existing territory survives both the extended neutral lobe and a later capture.
    expect(territoryOwnerAt(s, x, y)).toBe(enemy);
    g.owner = 'player';
    g.capturedAt = 20;
    expect(territoryOwnerAt(s, x, y)).toBe(enemy);

    allianceTerritory(s, enemy)!.structures = [];
    const lm = landmarksOf(s)[0];
    lm.x = x; lm.y = y;
    territoryVersion(s);
    expect(territoryOwnerAt(s, x, y)).toBeNull();
    expect(inObjectiveNeutralRing(s, x, y)).toBe(true);
    expect(gateTerritoryVisibleAt(s, g, x, y)).toBe(false);

    const dock = s.trade!.docks[0];
    const other = gateShape(g).sides.find((q) => q.zone !== home)!;
    dock.x = Math.round(other.x); dock.y = Math.round(other.y);
    territoryVersion(s);
    expect(territoryOwnerAt(s, dock.x, dock.y)).toBeNull();
    expect(inObjectiveNeutralRing(s, dock.x, dock.y)).toBe(true);
  });

  it('preserves links of structures saved before the reshape and allows placement outside captured lobes', () => {
    const s = solo(true);
    const { g, home } = homeGate(s);
    g.owner = 'player';
    territoryVersion(s);
    const lobe = gateShape(g).sides.find((q) => q.zone === home)!;
    // Find a spot linked to the former circle but not to the new shape.
    let old: { x: number; y: number } | null = null;
    let oldGate = g;
    for (const candidate of [g, ...gatesOf(s).filter((q) => q !== g)]) {
      for (let i = 0; i < 72 && !old; i++) {
        const a = i * Math.PI / 36;
        const x = Math.round(candidate.x + Math.cos(a) * 540), y = Math.round(candidate.y + Math.sin(a) * 540);
        const z = zoneAt(x, y);
        if ((z === candidate.a || z === candidate.b) && circleToGateShape(candidate, x, y, WATCHPOST_RADIUS, z) > 0) {
          old = { x, y }; oldGate = candidate;
        }
      }
      if (old) break;
    }
    expect(old).not.toBeNull();
    oldGate.owner = 'player';
    const f = post(s, 'player', 'watchpost', old!.x, old!.y);
    // Keep a connected home base for checking a new placement in the captured lobe.
    const base = post(s, 'player', 'fortress', Math.round(lobe.x), Math.round(lobe.y));
    base.placedAt = 0;
    delete s.territory!.gateLobesV1;
    territoryVersion(s);
    const ring = gateTerritoryNodes(s, 'player').find((n) => n.gateRing?.id === oldGate.id)!;
    expect(f.beforeGateLobes).toBe(true);
    expect(structuresLink(s, ring, f)).toBe(true);

    let spot: { x: number; y: number } | null = null;
    for (let dx = -600; dx <= 600 && !spot; dx += 40) for (let dy = -600; dy <= 600 && !spot; dy += 40) {
      const x = Math.round(lobe.x + dx), y = Math.round(lobe.y + dy);
      if (!gateTerritoryPlacementReason(s, x, y) && canPlaceWatchpost(s, 'player', x, y, s.lastTick).ok) spot = { x, y };
    }
    expect(spot).not.toBeNull();
  });
});

describe('building inside gate territory', () => {
  function insidePoints(s: GameState, g: ReturnType<typeof gatesOf>[number]) {
    territoryVersion(s);
    const out: { x: number; y: number }[] = [];
    for (const lobe of gateShape(g).sides) {
      // A buildable point in the lobe, and another in the narrow corridor farther than 200 px from the gate.
      let lobeFound = false, corridorFound = false;
      for (let d = -120; d <= 120 && !lobeFound; d += 40) for (let w = -320; w <= 320 && !lobeFound; w += 40) {
        const x = Math.round(lobe.x + Math.cos(lobe.normal) * d - Math.sin(lobe.normal) * w);
        const y = Math.round(lobe.y + Math.sin(lobe.normal) * d + Math.cos(lobe.normal) * w);
        if (insideGateShape(g, x, y) && !structureTerrainReason(x, y) && Math.hypot(x - g.x, y - g.y) >= 200) {
          out.push({ x, y }); lobeFound = true;
        }
      }
      const length = Math.hypot(lobe.x - g.x, lobe.y - g.y);
      for (let d = 80; d < length && !corridorFound; d += 10) {
        const x = Math.round(g.x + Math.cos(lobe.angle) * d), y = Math.round(g.y + Math.sin(lobe.angle) * d);
        if (insideGateShape(g, x, y) && gateLobeDistance(lobe, x, y) > 0) { out.push({ x, y }); corridorFound = true; }
      }
    }
    return out;
  }

  it('rejects Fortresses and Watchposts in the corridor and both lobes of neutral and held gates, for players and bots', () => {
    for (const who of ['player', 'bot']) {
      const s = solo(true);
      const bot = s.towns.find((t) => t.owner !== 'player')!;
      const actor = who === 'player' ? 'player' : bot.owner;
      const key = who === 'player' ? 'player' : botAlliance(s, bot);
      for (const kind of ['outer', 'border', 'promised'] as const) {
        const g = gatesOf(s).find((q) => q.kind === kind)!;
        const points = insidePoints(s, g);
        expect(points.length).toBe(4);
        for (const owner of [null, actor]) {
          g.owner = owner;
          for (const p of points) {
            if (!allianceTerritory(s, key)) territoryState(s).alliances.push({ allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: s.lastTick, breaches: [] });
            const a = allianceTerritory(s, key)!;
            a.structures = [];
            const before = structuredClone(a.treasury);
            expect(canPlaceFortress(s, actor, p.x, p.y)).toEqual({ ok: false, reason: "Can't build inside gate territory." });
            expect(placeFortress(s, actor, p.x, p.y, s.lastTick)).toBe("Can't build inside gate territory.");

            post(s, key, 'fortress', Math.round(g.x + 1800), Math.round(g.y));
            a.treasury = { wood: 100000, stone: 100000, gold: 100000 };
            expect(canPlaceWatchpost(s, actor, p.x, p.y, s.lastTick)).toEqual({ ok: false, reason: "Can't build inside gate territory." });
            expect(placeWatchpost(s, actor, p.x, p.y, s.lastTick)).toBe("Can't build inside gate territory.");
            expect(a.structures).toHaveLength(1);
            a.treasury = before;
          }
        }
        g.owner = null;
      }
    }
  });

  it('allows a Watchpost just outside the lobe that links by touching the gate territory', () => {
    const s = solo(true);
    const { g, home, far } = homeGate(s);
    g.owner = 'player';
    territoryVersion(s);
    const shape = gateShape(g);
    const lobe = shape.sides.find((q) => q.zone === home)!;
    const other = shape.sides.find((q) => q.zone === far)!;
    // The Fortress is on the opposite side, so the new Watchpost can only connect through the gate.
    const fort = post(s, 'player', 'fortress',
      Math.round(other.x + Math.cos(other.normal) * (other.radius + 200)),
      Math.round(other.y + Math.sin(other.normal) * (other.radius + 200)));
    const ring = gateTerritoryNodes(s, 'player').find((n) => n.gateRing?.id === g.id)!;
    expect(structuresLink(s, ring, fort)).toBe(true);
    const a = allianceTerritory(s, 'player')!;
    a.treasury = { wood: 100000, stone: 100000, gold: 100000 };
    let spot: { x: number; y: number } | null = null;
    for (let w = -320; w <= 320 && !spot; w += 40) {
      const depth = lobe.radius + WATCHPOST_RADIUS - 15;
      const x = Math.round(lobe.x + Math.cos(lobe.normal) * depth - Math.sin(lobe.normal) * w);
      const y = Math.round(lobe.y + Math.sin(lobe.normal) * depth + Math.cos(lobe.normal) * w);
      if (zoneAt(x, y) !== home || gateTerritoryPlacementReason(s, x, y)) continue;
      const gap = circleToGateShape(g, x, y, WATCHPOST_RADIUS, home);
      if (gap > 0 || gap <= -50) continue;
      if (canPlaceWatchpost(s, 'player', x, y, s.lastTick).ok) spot = { x, y };
    }
    expect(spot).not.toBeNull();
    expect(placeWatchpost(s, 'player', spot!.x, spot!.y, s.lastTick)).toBeNull();
    const placed = a.structures[a.structures.length - 1];
    placed.status = 'intact';
    expect(insideGateShape(g, placed.x, placed.y)).toBe(false);
    expect(structuresLink(s, gateTerritoryNodes(s, 'player').find((n) => n.gateRing?.id === g.id)!, placed)).toBe(true);
    expect(isConnected(s, placed)).toBe(true);
  });

  it('keeps seeded bot structures out of gate territory and retains existing structures inside it', () => {
    const s = solo(true);
    for (const t of s.towns.filter((q) => q.owner !== 'player')) {
      const key = botAlliance(s, t, 'seed_' + t.owner);
      seedAllianceTerritory(s, key, s.lastTick);
    }
    for (const st of allStructures(s)) expect(gateTerritoryPlacementReason(s, st.x, st.y)).toBeNull();

    const { g, home } = homeGate(s);
    g.owner = 'player';
    territoryVersion(s);
    const lobe = gateShape(g).sides.find((q) => q.zone === home)!;
    const a = allianceTerritory(s, 'player')!;
    a.structures = [];
    const fort = post(s, 'player', 'fortress', Math.round(lobe.x), Math.round(lobe.y));
    const wp = post(s, 'player', 'watchpost', Math.round(lobe.x - Math.sin(lobe.normal) * 220), Math.round(lobe.y + Math.cos(lobe.normal) * 220));
    processTerritory(s, s.lastTick + 1000);
    expect(a.structures.map((st) => st.id)).toEqual([fort.id, wp.id]);
    const storage = mem();
    saveGame(storage, s);
    const loaded = loadGame(storage, s.lastTick).state;
    expect(allStructures(loaded).filter((st) => st.allianceKey === 'player').map((st) => [st.id, st.x, st.y]))
      .toEqual([[fort.id, fort.x, fort.y], [wp.id, wp.x, wp.y]]);
    const keptFort = allStructures(loaded).find((st) => st.id === fort.id)!;
    keptFort.status = 'ruined';
    allianceTerritory(loaded, 'player')!.treasury = { wood: 100000, stone: 100000, gold: 100000 };
    expect(rebuildFortress(loaded, 'player', loaded.lastTick)).toBeNull();
    processTerritory(loaded, loaded.lastTick + 1000);
    expect(allStructures(loaded).some((st) => st.id === fort.id)).toBe(true);
  });

  it('enforces the same rule for Multiplayer commands', () => {
    const { w, al } = multi();
    const s = w.state;
    const a = allianceTerritory(s, al.id)!;
    a.structures = [];
    const g = gatesOf(s)[0];
    const p = insidePoints(s, g)[0];
    const result = applyPlayerCommand(w, 'a', { type: 'game_action', action: 'place_structure', args: ['fortress', p.x, p.y] } as any);
    expect(allStructures(s).some((st) => st.allianceKey === al.id)).toBe(false);
    expect(canPlaceFortress(s, w.players.a.ownerKey, p.x, p.y).reason).toBe("Can't build inside gate territory.");
    expect(JSON.stringify(result)).toContain("Can't build inside gate territory.");
  });
});

describe('moving a Fortress and gate territory', () => {
  it('rejects moves into the corridor and both lobes of neutral and held gates, for players and bots', () => {
    for (const who of ['player', 'bot']) {
      const s = solo(true);
      const bot = s.towns.find((t) => t.owner !== 'player')!;
      const actor = who === 'player' ? 'player' : bot.owner;
      const key = who === 'player' ? 'player' : botAlliance(s, bot);
      for (const kind of ['outer', 'border', 'promised'] as const) {
        const g = gatesOf(s).find((q) => q.kind === kind)!;
        territoryVersion(s);
        const points: { x: number; y: number }[] = [];
        for (const lobe of gateShape(g).sides) {
          let found = false;
          for (let d = -120; d <= 120 && !found; d += 40) for (let w = -320; w <= 320 && !found; w += 40) {
            const x = Math.round(lobe.x + Math.cos(lobe.normal) * d - Math.sin(lobe.normal) * w);
            const y = Math.round(lobe.y + Math.sin(lobe.normal) * d + Math.cos(lobe.normal) * w);
            if (insideGateShape(g, x, y) && !structureTerrainReason(x, y) && Math.hypot(x - g.x, y - g.y) >= 200) {
              points.push({ x, y }); found = true;
            }
          }
          const length = Math.hypot(lobe.x - g.x, lobe.y - g.y);
          for (let d = 80; d < length; d += 10) {
            const x = Math.round(g.x + Math.cos(lobe.angle) * d), y = Math.round(g.y + Math.sin(lobe.angle) * d);
            if (insideGateShape(g, x, y) && gateLobeDistance(lobe, x, y) > 0) { points.push({ x, y }); break; }
          }
        }
        expect(points).toHaveLength(4);
        const other = gateShape(g).sides[1];
        const fx = Math.round(other.x + Math.cos(other.normal) * (other.radius + 200));
        const fy = Math.round(other.y + Math.sin(other.normal) * (other.radius + 200));
        if (!allianceTerritory(s, key)) territoryState(s).alliances.push({ allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: s.lastTick, breaches: [] });
        const a = allianceTerritory(s, key)!;
        a.structures = [];
        const fort = post(s, key, 'fortress', fx, fy);
        a.treasury = { wood: 10000, stone: 10000, gold: 5000 };
        a.incomeAt = s.lastTick;

        g.owner = actor;
        territoryVersion(s);
        expect(points.some((p) => FM.inConnectedTerritory(s, key, p.x, p.y) && territoryOwnerAt(s, p.x, p.y) === key)).toBe(true);
        for (const owner of [actor, null]) {
          g.owner = owner;
          territoryVersion(s);
          for (const p of points) {
            expect(FM.canMoveFortressTo(s, actor, p.x, p.y)).toEqual({ ok: false, reason: "Can't build inside gate territory." });
            expect(FM.moveFortress(s, actor, p.x, p.y, s.lastTick)).toBe("Can't build inside gate territory.");
          }
          expect(a.treasury).toEqual({ wood: 10000, stone: 10000, gold: 5000 });
          expect(a.fortressMove).toBeUndefined();
          expect(a.structures.map((st) => st.id)).toEqual([fort.id]);
        }
        g.owner = null;
      }
    }
  });

  it('allows a move through a captured gate into connected territory outside it, but not when the gate is neutral', () => {
    let setup: { s: GameState; g: ReturnType<typeof gatesOf>[number]; spot: { x: number; y: number } } | null = null;
    const counts: Record<string, number> = {};
    for (let i = 0; i < 20 && !setup; i++) {
      const s = solo(true);
      const g = gatesOf(s)[i];
      territoryVersion(s);
      for (const lobe of gateShape(g).sides) {
        const other = gateShape(g).sides.find((q) => q !== lobe)!;
        allianceTerritory(s, 'player')!.structures = [];
        post(s, 'player', 'fortress',
          Math.round(other.x + Math.cos(other.normal) * (other.radius + 200)),
          Math.round(other.y + Math.sin(other.normal) * (other.radius + 200)));
        // A Watchpost beyond the gate carries territory across it; the gate itself still cannot hold a Fortress.
        const wx = Math.round(lobe.x + Math.cos(lobe.normal) * (lobe.radius + 250));
        const wy = Math.round(lobe.y + Math.sin(lobe.normal) * (lobe.radius + 250));
        post(s, 'player', 'watchpost', wx, wy);
        const a = allianceTerritory(s, 'player')!;
        a.treasury = { wood: 10000, stone: 10000, gold: 5000 };
        a.incomeAt = s.lastTick;
        g.owner = 'player';
        territoryVersion(s);
        for (let d = 30; d <= 270 && !setup; d += 40) for (let w = -320; w <= 320 && !setup; w += 40) {
          const x = Math.round(lobe.x + Math.cos(lobe.normal) * (lobe.radius + d) - Math.sin(lobe.normal) * w);
          const y = Math.round(lobe.y + Math.sin(lobe.normal) * (lobe.radius + d) + Math.cos(lobe.normal) * w);
          if (zoneAt(x, y) !== lobe.zone || gateTerritoryPlacementReason(s, x, y)) continue;
          const check = FM.canMoveFortressTo(s, 'player', x, y);
          if (!check.ok) { counts[check.reason] = (counts[check.reason] ?? 0) + 1; continue; }
          g.owner = null;
          territoryVersion(s);
          const neutral = FM.canMoveFortressTo(s, 'player', x, y).ok;
          g.owner = 'player';
          territoryVersion(s);
          if (!neutral) setup = { s, g, spot: { x, y } };
        }
        if (setup) break;
        g.owner = null;
      }
      if (i >= 3 && !setup) break;
    }
    expect(setup, JSON.stringify(counts)).not.toBeNull();
    const { s, g, spot } = setup!;
    const a = allianceTerritory(s, 'player')!;
    expect(FM.inConnectedTerritory(s, 'player', spot.x, spot.y)).toBe(true);
    g.owner = null;
    territoryVersion(s);
    expect(FM.canMoveFortressTo(s, 'player', spot.x, spot.y).ok).toBe(false);
    g.owner = 'player';
    territoryVersion(s);

    // A pending move saved before this rule is cancelled and refunded if its destination is in gate territory.
    expect(FM.moveFortress(s, 'player', spot.x, spot.y, s.lastTick)).toBeNull();
    const old = a.structures[0].id;
    const lobe = gateShape(g).sides.find((q) => q.zone === zoneAt(spot.x, spot.y))!;
    const inside = { x: Math.round(lobe.x), y: Math.round(lobe.y) };
    expect(gateTerritoryPlacementReason(s, inside.x, inside.y)).not.toBeNull();
    Object.assign(a.fortressMove!, { x: inside.x, y: inside.y, zone: lobe.zone });
    processTerritory(s, a.fortressMove!.endsAt);
    expect(a.fortressMove).toBeUndefined();
    expect(a.structures.find((st) => st.kind === 'fortress')!.id).toBe(old);
    expect(a.treasury.wood).toBeGreaterThanOrEqual(10000);
    expect(a.treasury.stone).toBeGreaterThanOrEqual(10000);
    expect(a.treasury.gold).toBeGreaterThanOrEqual(5000);
  });

  it('uses the resolved human alliance for leader and treasury checks in Multiplayer', () => {
    const { w, al } = multi();
    const s = w.state;
    const second = w.alliances.find((x) => x.members.includes('c'))!;
    s.nodes = [];
    s.monsters = [];
    for (const [alliance, user] of [[al, 'a'], [second, 'c']] as const) {
      const a = allianceTerritory(s, alliance.id) ?? (() => {
        territoryState(s).alliances.push({ allianceKey: alliance.id, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: s.lastTick, breaches: [] });
        return allianceTerritory(s, alliance.id)!;
      })();
      a.structures = [];
      const t = s.towns.find((q) => q.id === w.players[user].townId)!;
      let placed = false;
      for (const d of [400, 500, 600, 700, 800, 900]) {
        for (let i = 0; i < 24 && !placed; i++) {
          const x = Math.round(t.x + Math.cos(i / 24 * Math.PI * 2) * d), y = Math.round(t.y + Math.sin(i / 24 * Math.PI * 2) * d);
          if (!structureTerrainReason(x, y) && !gateTerritoryPlacementReason(s, x, y) && !territoryOwnerAt(s, x, y)) {
            post(s, alliance.id, 'fortress', x, y); placed = true;
          }
        }
        if (placed) break;
      }
      expect(placed).toBe(true);
      a.treasury = { wood: 10000, stone: 10000, gold: 5000 };
      a.incomeAt = s.lastTick;
    }
    // Repair a one-sided membership record, as older saved worlds may contain.
    w.players.a.allianceId = null;
    migrateMultiplayerWorld(w, s.lastTick);
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    const rs = restored.state;
    const mine = () => allianceTerritory(rs, al.id)!;
    const theirs = () => allianceTerritory(rs, second.id)!;
    const f = mine().structures.find((st) => st.kind === 'fortress')!;
    let p: { x: number; y: number } | undefined;
    const view = projectStateForPlayer(restored, 'a');
    for (const d of [180, 220, 260, 300, 350]) for (let i = 0; i < 48 && !p; i++) {
      const x = Math.round(f.x + Math.cos(i / 48 * Math.PI * 2) * d), y = Math.round(f.y + Math.sin(i / 48 * Math.PI * 2) * d);
      if (FM.canMoveFortressTo(view, 'player', x, y).ok) p = { x, y };
    }
    expect(p).toBeDefined();
    const act = (user: string, action: string, args: number[] = []) =>
      applyPlayerCommand(restored, user, { type: 'game_action', action, args } as any);

    const member = projectStateForPlayer(restored, 'b');
    expect(FM.fortressMoveBlock(member, 'player', member.lastTick)).toMatch(/leader/);
    expect(act('b', 'move_fortress', [p!.x, p!.y]).ok).toBe(false);
    expect(act('c', 'move_fortress', [p!.x, p!.y]).ok).toBe(false);
    const g = gatesOf(rs)[0];
    expect(JSON.stringify(act('a', 'move_fortress', [g.x, g.y]))).toContain("Can't build inside gate territory.");

    mine().treasury.gold = 100;
    expect(JSON.stringify(act('a', 'move_fortress', [p!.x, p!.y]))).toContain('Treasury needs');
    expect(mine().fortressMove).toBeUndefined();
    mine().treasury.gold = 5000;

    expect(FM.fortressMoveBlock(rs, restored.players.b.ownerKey, rs.lastTick)).toMatch(/leader/);
    expect(FM.fortressMoveBlock(rs, restored.players.a.ownerKey, rs.lastTick)).toBeNull();

    const before = mine().treasury.gold, otherBefore = theirs().treasury.gold;
    expect(act('a', 'move_fortress', [p!.x, p!.y]).ok).toBe(true);
    expect(mine().treasury.gold).toBeCloseTo(before - 500, 0);
    expect(theirs().treasury.gold).toBeCloseTo(otherBefore, 0);
    expect(theirs().fortressMove).toBeUndefined();
    expect(act('b', 'cancel_fortress_move').ok).toBe(false);
    expect(act('a', 'cancel_fortress_move').ok).toBe(true);
    expect(mine().treasury.gold).toBeCloseTo(before, 0);
  });
});
