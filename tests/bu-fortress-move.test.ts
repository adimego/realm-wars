import { describe, it, expect } from 'vitest';
import { newGame, tick, playerTown, zoneAt, createAlliance, gatesOf } from '../src/game/sim/engine';
import * as T from '../src/game/sim/territory';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import type { GameState, March, Rally } from '../src/game/sim/types';
import {
  applyPlayerCommand, createMultiplayerWorld, projectStateForPlayer, serializeMultiplayerWorld,
  deserializeMultiplayerWorld, migrateMultiplayerWorld, tickMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { MultiplayerRealmServer } from '../server/handler';
import type { WorldStore } from '../server/store';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import { botConsiderFortressMove } from '../src/game/sim/botBrain';

const MIN = 60_000;
const T0 = new Date(2026, 11, 25, 12).getTime();

function structure(key: string, id: string, kind: T.StructureKind, x: number, y: number): T.TerritoryStructure {
  return {
    ...T.previewStructure(key, kind, x, y), id,
    cost: kind === 'watchpost' ? { wood: 3000, stone: 2200, gold: 750 } : { wood: 0, stone: 0, gold: 0 },
  };
}

function solo(): GameState {
  const s = newGame(T0, 4242);
  seedLegacyRivalAlliances(s, false);
  T.bootstrapTerritory(s, T0);
  const p = playerTown(s);
  p.buildings.embassy = 5;
  p.buildings.castle = 6;
  expect(createAlliance(s, 'Test Alliance', 'TST', T0)).toBeNull();
  T.bootstrapTerritory(s, T0);
  expect(T.seedAllianceTerritory(s, 'player', T0)).toBe(true);
  s.marches = [];
  T.allianceTerritory(s, 'player')!.treasury = { wood: 10000, stone: 10000, gold: 5000 };
  return s;
}
const al = (s: GameState) => T.allianceTerritory(s, 'player')!;
const fort = (s: GameState) => al(s).structures.find((x) => x.kind === 'fortress')!;

function around(c: { x: number; y: number }, radii = [180, 220, 260, 300, 350, 380]) {
  const out: { x: number; y: number }[] = [];
  for (const d of radii) for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    out.push({ x: Math.round(c.x + Math.cos(a) * d), y: Math.round(c.y + Math.sin(a) * d) });
  }
  return out;
}
function spot(s: GameState, c?: { x: number; y: number }) {
  const p = around(c ?? fort(s)).find((q) => T.canMoveFortressTo(s, 'player', q.x, q.y).ok);
  if (!p) throw new Error('no valid move spot');
  return p;
}
function reason(c: T.PlaceCheck): string { return c.ok ? '' : c.reason; }

describe('moving the Alliance Fortress', () => {
  it('charges the alliance treasury and builds for 30 minutes, shortened by Master Masons', () => {
    const s = solo();
    const p = spot(s);
    const before = { ...al(s).treasury };
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBeNull();
    expect(al(s).treasury).toEqual({ wood: before.wood - 1000, stone: before.stone - 1000, gold: before.gold - 500 });
    expect(al(s).fortressMove!.endsAt - T0).toBe(30 * MIN);

    const r = solo();
    al(r).research = { ...al(r).research, build_speed: 5 };
    const q = spot(r);
    expect(T.moveFortress(r, 'player', q.x, q.y, T0)).toBeNull();
    expect(al(r).fortressMove!.endsAt - T0).toBe(20 * MIN);

    const poor = solo();
        al(poor).treasury = { wood: 10000, stone: 10000, gold: 499 };
    const z = spot(poor);
    expect(T.moveFortress(poor, 'player', z.x, z.y, T0)).toMatch(/Treasury needs/);
    expect(al(poor).treasury).toEqual({ wood: 10000, stone: 10000, gold: 499 });
    expect(al(poor).fortressMove).toBeUndefined();
  });

  it('allows only the leader', () => {
    const s = solo();
    const bot = s.bots[0].id;
    s.kingdom!.aiAlliances.forEach((a) => { a.members = a.members.filter((m) => m !== bot); });
    s.alliance!.members.push(bot);
    const p = spot(s);
    expect(T.moveFortress(s, bot, p.x, p.y, T0)).toMatch(/leader/);
    expect(al(s).fortressMove).toBeUndefined();
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBeNull();
    expect(T.cancelFortressMove(s, bot, T0)).toMatch(/leader/);
  });

  it('accepts spots inside the Fortress or connected Watchpost territory and rejects outside and blocked spots', () => {
    const s = solo();
    expect(T.canMoveFortressTo(s, 'player', ...xy(spot(s))).ok).toBe(true);
    const f = fort(s);
    const outside = around(f, [1000, 1200, 1500, 1800]).find((q) =>
      !T.structureTerrainReason(q.x, q.y) && T.territoryOwnerAt(s, q.x, q.y) === null &&
      !gatesOf(s).some((g) => Math.hypot(g.x - q.x, g.y - q.y) < T.GATE_STRUCTURE_CLEARANCE) &&
      reason(T.canMoveFortressTo(s, 'player', q.x, q.y)).includes('inside your alliance'));
    expect(outside).toBeDefined();
    expect(T.moveFortress(s, 'player', outside!.x, outside!.y, T0)).toMatch(/inside your alliance/);
    expect(al(s).treasury.gold).toBe(5000);

    // A Watchpost extends the area where the Fortress may move.
    const ext = around(f, [600, 620, 640]).find((q) => T.canPlaceWatchpost(s, 'player', q.x, q.y, T0).ok)!;
    expect(ext).toBeDefined();
    al(s).structures.push(structure('player', 'wp_ext', 'watchpost', ext.x, ext.y));
    const beyond = around(ext, [180, 220, 260]).find((q) => Math.hypot(q.x - f.x, q.y - f.y) > T.FORTRESS_RADIUS + 20 && T.canMoveFortressTo(s, 'player', q.x, q.y).ok);
    expect(beyond).toBeDefined();

    expect(reason(T.canMoveFortressTo(s, 'player', f.x + 10, f.y))).toMatch(/another alliance structure/);
    const p = spot(s);
    playerTown(s).x = p.x; playerTown(s).y = p.y;
    expect(reason(T.canMoveFortressTo(s, 'player', p.x, p.y))).toMatch(/castle/);

    const g = gatesOf(s)[0];
    expect(T.canMoveFortressTo(s, 'player', g.x, g.y).ok).toBe(false);
    expect(T.canMoveFortressTo(s, 'player', NaN, 10).ok).toBe(false);
    expect(T.canMoveFortressTo(s, 'player', -5, -5).ok).toBe(false);

    let blocked: { x: number; y: number } | null = null;
    for (let x = 500; x < 14000 && !blocked; x += 150) for (let y = 500; y < 10400; y += 150) {
      const why = T.structureTerrainReason(x, y);
      if (why?.includes('mountains')) { blocked = { x, y }; break; }
    }
    expect(blocked).not.toBeNull();
    expect(reason(T.canMoveFortressTo(s, 'player', blocked!.x, blocked!.y))).toMatch(/mountains, water/);
  });

  it('enforces a 24-hour cooldown', () => {
    const s = solo();
    const p = spot(s);
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBeNull();
    T.processTerritory(s, T0 + 30 * MIN);
    const q = spot(s);
    expect(T.moveFortress(s, 'player', q.x, q.y, T0 + 24 * 60 * MIN - MIN)).toMatch(/can move its Fortress again/);
    expect(T.moveFortress(s, 'player', q.x, q.y, T0 + 24 * 60 * MIN)).toBeNull();
  });

  it('cannot start while the Fortress is under attack, burning or rallied against', () => {
    const s = solo();
    const p = spot(s);
    const f = fort(s);
    const enemy = s.kingdom!.aiAlliances[0].members[0];
    const m = {
      id: 'attack1', owner: enemy, kind: 'attack', phase: 'outbound', fromTownId: 'none', targetId: f.id, targetType: 'territory',
      sx: 0, sy: 0, tx: f.x, ty: f.y, departAt: T0, arriveAt: T0 + 10 * MIN, troops: { militia: 10 }, heroId: null,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: 'Attack',
    } as March;
    s.marches.push(m);
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toMatch(/under attack/);
    m.phase = 'returning';

    f.status = 'burning';
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toMatch(/burning/);
    f.status = 'intact';

    s.alliance!.counterRallies = [{ id: 'cr', coalitionId: 'c', leaderId: enemy, targetId: f.id, targetType: 'territory', startedAt: T0, departsAt: T0 + 5 * MIN, troops: {}, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null }];
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toMatch(/rally/);
    s.alliance!.counterRallies = [];
    s.alliance!.alliedRallies = [{ id: 'ar', leaderId: enemy, targetId: f.id, targetType: 'territory', startedAt: T0, departsAt: T0 + 5 * MIN, troops: {}, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null }];
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toMatch(/rally/);
    s.alliance!.alliedRallies = [];
    expect(al(s).treasury.gold).toBe(5000);
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBeNull();
  });

  it('cancels with a full refund and no cooldown', () => {
    const s = solo();
    const old = fort(s).id;
    const before = { ...al(s).treasury };
    const p = spot(s);
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBeNull();
    expect(T.cancelFortressMove(s, 'player', T0)).toBeNull();
    expect(al(s).treasury).toEqual(before);
    expect(al(s).fortressMove).toBeUndefined();
    expect(T.cancelFortressMove(s, 'player', T0)).toMatch(/not moving/);
    T.processTerritory(s, T0 + 31 * MIN);
    expect(fort(s).id).toBe(old);
    expect(T.fortressMoveBlock(s, 'player', T0 + 31 * MIN)).toBeNull();
  });

  it('keeps the old Fortress working, then removes it without a ruin and transfers defenders', () => {
    const s = solo();
    const old = { ...fort(s) };
    T.reinforceStructure(s, 'player', old.id, { militia: 40 }, T0);
    const p = spot(s);
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBeNull();
    // The reserved site cannot receive another structure.
    expect(reason(T.canPlaceWatchpost(s, 'player', p.x, p.y, T0))).toMatch(/another alliance structure/);
    T.processTerritory(s, T0 + 29 * MIN);
    expect(T.structureById(s, old.id)?.status).toBe('intact');
    expect(T.isConnected(s, T.structureById(s, old.id)!)).toBe(true);
    T.processTerritory(s, T0 + 30 * MIN);
    expect(T.structureById(s, old.id)).toBeUndefined();
    const forts = al(s).structures.filter((x) => x.kind === 'fortress');
    expect(forts).toHaveLength(1);
    expect(forts[0]).toMatchObject({ x: p.x, y: p.y, status: 'intact', garrison: { militia: 40 } });
    expect(al(s).structures.some((x) => x.status === 'ruined')).toBe(false);
    expect(al(s).fortressMove).toBeUndefined();
  });

  it('disconnects Watchposts cut off by the move and refunds 50% when dismantling', () => {
    const s = solo();
    const f0 = fort(s);
    al(s).structures = [f0];
    // Build a straight chain of Watchposts in one direction.
    let chain: { x: number; y: number }[] = [];
    for (let i = 0; i < 72 && chain.length < 3; i++) {
      const a = (i / 72) * Math.PI * 2;
      const pts = [1, 2, 3].map((n) => ({ x: Math.round(f0.x + Math.cos(a) * 520 * n), y: Math.round(f0.y + Math.sin(a) * 520 * n) }));
      if (pts.every((q) => !T.structureTerrainReason(q.x, q.y) && zoneAt(q.x, q.y) === f0.zone &&
        !s.towns.some((t) => Math.hypot(t.x - q.x, t.y - q.y) < T.CASTLE_STRUCTURE_CLEARANCE) &&
        [null, 'player'].includes(T.territoryOwnerAt(s, q.x, q.y)))) chain = pts;
    }
    expect(chain).toHaveLength(3);
    chain.forEach((q, i) => al(s).structures.push(structure('player', 'chain' + i, 'watchpost', q.x, q.y)));
    // A post on the opposite side of the original Fortress.
    const back = Math.atan2(f0.y - chain[0].y, f0.x - chain[0].x);
    const b = { x: Math.round(f0.x + Math.cos(back) * 550), y: Math.round(f0.y + Math.sin(back) * 550) };
    al(s).structures.push(structure('player', 'back', 'watchpost', b.x, b.y));
    T.processTerritory(s, T0);
    expect(T.isConnected(s, T.structureById(s, 'back')!)).toBe(true);
    expect(T.isConnected(s, T.structureById(s, 'chain2')!)).toBe(true);

    const end = chain[2];
    const candidates = around(end, [160, 200, 240, 280])
      .sort((p, q) => Math.hypot(p.x - f0.x, p.y - f0.y) > Math.hypot(q.x - f0.x, q.y - f0.y) ? -1 : 1);
    const target = candidates.find((q) => T.canMoveFortressTo(s, 'player', q.x, q.y).ok)!;
    expect(target).toBeDefined();
    const preview = T.watchpostsAfterFortressMove(s, 'player', target.x, target.y)!;
    expect(preview.has('back')).toBe(false);
    expect(T.isConnected(s, T.structureById(s, 'back')!)).toBe(true); // preview changes nothing

    expect(T.moveFortress(s, 'player', target.x, target.y, T0)).toBeNull();
    const incomeBefore = T.treasuryIncomePerHour(s, 'player');
    T.processTerritory(s, T0 + 30 * MIN);
    const post = T.structureById(s, 'back')!;
    expect(post.disconnectedAt).toBe(T0 + 30 * MIN);
    expect(T.isConnected(s, post)).toBe(false);
    expect(T.inConnectedTerritory(s, 'player', b.x, b.y)).toBe(false);
    const connected = T.connectedStructures(s, 'player');
    expect(T.treasuryIncomePerHour(s, 'player').wood).toBeLessThan(incomeBefore.wood);
    expect(connected.some((x) => x.id === 'back')).toBe(false);

    const before = { ...al(s).treasury };
    expect(T.demolishStructure(s, 'player', 'back', T0 + 30 * MIN)).toBeNull();
    expect(T.structureById(s, 'back')).toBeUndefined();
    expect(al(s).treasury).toEqual({ wood: before.wood + 1500, stone: before.stone + 1100, gold: before.gold + 375 });
  });

  it('loads existing saves without move data and preserves a move across saving', () => {
    const data = new Map<string, string>();
    const mem: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
    const s = solo();
    saveGame(mem, s);
    const old = loadGame(mem, T0).state;
    expect(fort(old).id).toBe(fort(s).id);
    expect(al(old).fortressMove).toBeUndefined();

    const p = spot(s);
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBeNull();
    saveGame(mem, s);
    const loaded = loadGame(mem, T0 + MIN).state;
    expect(al(loaded).fortressMove).toEqual(al(s).fortressMove);
    T.processTerritory(loaded, T0 + 30 * MIN);
    expect(fort(loaded)).toMatchObject({ x: p.x, y: p.y });
    expect(() => tick(s, T0 + 2 * MIN)).not.toThrow();
  });

  it('lets bot alliances move rarely toward a pressed gate without writing bot details into the alliance', () => {
    const s = solo();
    const ai = s.kingdom!.aiAlliances[0];
    const bot = ai.members[0];
    const a = T.allianceTerritory(s, ai.id)!;
    a.treasury = { wood: 100000, stone: 100000, gold: 100000 };
    expect(botConsiderFortressMove(s, bot, T0, () => 0.99)).toBe(false);
    expect(a.fortressMove).toBeUndefined();
    // Never for the player's own alliance.
    expect(botConsiderFortressMove(s, 'player', T0, () => 0)).toBe(false);

    // Extend the bot alliance toward the nearest gate.
    const f = a.structures.find((x) => x.kind === 'fortress')!;
    const gate = [...gatesOf(s)].sort((p, q) => Math.hypot(p.x - f.x, p.y - f.y) - Math.hypot(q.x - f.x, q.y - f.y))
      .find((g) => Math.hypot(g.x - f.x, g.y - f.y) > 1500)!;
    const ang = Math.atan2(gate.y - f.y, gate.x - f.x);
    const total = Math.hypot(gate.x - f.x, gate.y - f.y);
    a.structures = [f];
    const n = Math.max(1, Math.floor((total - 450) / 500));
    for (let i = 1; i <= n; i++) {
      const d = (i / n) * (total - 450);
      a.structures.push(structure(ai.id, 'botpost' + i, 'watchpost', Math.round(f.x + Math.cos(ang) * d), Math.round(f.y + Math.sin(ang) * d)));
    }
    const gateBefore = Math.hypot(gate.x - f.x, gate.y - f.y);
    // Mark the gate as pressed by an alliance march.
    s.marches.push({
      id: 'botpress', owner: bot, kind: 'reinforce', phase: 'outbound', fromTownId: '', targetId: gate.id, targetType: 'gate',
      sx: f.x, sy: f.y, tx: gate.x, ty: gate.y, departAt: T0, arriveAt: T0 + MIN, troops: {}, heroId: null,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '',
    } as March);
    expect(botConsiderFortressMove(s, bot, T0, () => 0.99)).toBe(false);
    expect(botConsiderFortressMove(s, bot, T0, () => 0)).toBe(true);
    const mv = a.fortressMove!;
    expect(T.inConnectedTerritory(s, ai.id, mv.x, mv.y)).toBe(true);
    expect(Math.hypot(gate.x - mv.x, gate.y - mv.y)).toBeLessThan(gateBefore);

  });
});

describe('alliance structure clearance from resources and monsters', () => {
  it('rejects Fortress, Fortress move and Watchpost sites that overlap resource nodes or monsters', () => {
    const s = solo();
    const f = fort(s);
    const p = spot(s);
    const node = s.nodes[0];
    const monster = s.monsters[0];
    expect(node).toBeDefined();
    expect(monster).toBeDefined();
    Object.assign(node, { x: p.x, y: p.y, respawnAt: null });
    const before = { ...al(s).treasury };

    expect(reason(T.canMoveFortressTo(s, 'player', p.x, p.y))).toBe('Too close to a resource node.');
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBe('Too close to a resource node.');
    expect(reason(T.canPlaceWatchpost(s, 'player', p.x, p.y, T0))).toBe('Too close to a resource node.');
    expect(T.placeWatchpost(s, 'player', p.x, p.y, T0)).toBe('Too close to a resource node.');
    expect(al(s).treasury).toEqual(before);
    expect(T.spotOpenForFortress(s, p.x, p.y, zoneAt(p.x, p.y))).toBe(false);

    const saved = al(s).structures;
    al(s).structures = [];
    expect(reason(T.canPlaceFortress(s, 'player', p.x, p.y))).toBe('Too close to a resource node.');
    expect(T.placeFortress(s, 'player', p.x, p.y, T0)).toBe('Too close to a resource node.');
    al(s).structures = saved;
    expect(fort(s).id).toBe(f.id);

    // Neighbour whose sprite extends over the Fortress is also rejected.
    Object.assign(node, { x: p.x + 120, y: p.y });
    expect(reason(T.canMoveFortressTo(s, 'player', p.x, p.y))).toBe('Too close to a resource node.');

    // Depleted nodes are not visible and respawn elsewhere.
    node.x = p.x; node.y = p.y; node.respawnAt = T0 + MIN;
    expect(T.structureResourceReason(s, 'fortress', p.x, p.y)).toBeNull();

    Object.assign(monster, { x: p.x, y: p.y, alive: true });
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBe('Too close to a monster.');
    expect(reason(T.canPlaceWatchpost(s, 'player', p.x, p.y, T0))).toBe('Too close to a monster.');
    al(s).structures = [];
    expect(T.placeFortress(s, 'player', p.x, p.y, T0)).toBe('Too close to a monster.');
    al(s).structures = saved;

    monster.alive = false;
    expect(T.canMoveFortressTo(s, 'player', p.x, p.y)).toEqual({ ok: true });
    expect(T.moveFortress(s, 'player', p.x, p.y, T0)).toBeNull();
  });

  it('keeps respawning nodes and monsters off alliance structures', () => {
    const s = solo();
    const f = fort(s);
    // Repeated respawns must avoid existing structures.
    for (let i = 0; i < 5; i++) {
      s.nodes[0].respawnAt = s.lastTick + 1000;
      s.monsters[0].alive = false;
      s.monsters[0].respawnAt = s.lastTick + 1000;
      tick(s, s.lastTick + 1000);
      for (const st of al(s).structures) {
        // Check only the entities that just respawned; legacy overlaps elsewhere stay untouched.
        const copy = { ...s, nodes: [s.nodes[0]], monsters: [s.monsters[0]] } as GameState;
        expect(T.structureResourceReason(copy, st.kind, st.x, st.y)).toBeNull();
      }
    }
    expect(fort(s).id).toBe(f.id);
  });
});

function xy(p: { x: number; y: number }): [number, number] { return [p.x, p.y]; }

describe('moving the Alliance Fortress in multiplayer', () => {
  it('is server-authoritative, leader-only, detects other humans’ rallies and survives a restart', async () => {
    const now = T0;
    let raw = serializeMultiplayerWorld(createMultiplayerWorld(4242, now));
    const store: WorldStore = { loadWorld: async () => deserializeMultiplayerWorld(raw), saveWorld: async (w) => { raw = serializeMultiplayerWorld(w); } };
    const server = await MultiplayerRealmServer.boot({
      store, authTimeoutMs: 0, now: () => now,
      verifier: { verifyToken: async (token: string) => ({ userId: token, email: null }) },
    });
    const w = server.getWorld();
    for (const token of ['alpha', 'bravo', 'charlie']) {
      const socket = { readyState: 1, send() {}, close() {} };
      server.handleConnect(socket);
      await server.handleRawMessage(socket, JSON.stringify({ type: 'auth', token, lordName: token }));
      const t = w.state.towns.find((x) => x.id === w.players[token].townId)!;
      t.buildings.castle = 5; t.buildings.embassy = 1;
    }
    expect(applyPlayerCommand(w, 'alpha', { type: 'create_alliance', name: 'Fire Nation', tag: 'FNA' })).toMatchObject({ ok: true });
    const id = w.players.alpha.allianceId!;
    expect(applyPlayerCommand(w, 'bravo', { type: 'join_alliance', allianceId: id })).toMatchObject({ ok: true });
    tickMultiplayerWorld(w, 1);
    let view = projectStateForPlayer(w, 'alpha');
    const home = view.towns.find((t) => t.owner === 'player')!;
    const first = around(home, [380, 440, 500, 560, 620, 680, 740, 800, 900, 1000]).find((q) => T.canPlaceFortress(view, 'player', q.x, q.y).ok)!;
    expect(applyPlayerCommand(w, 'alpha', { type: 'game_action', action: 'place_structure', args: ['fortress', first.x, first.y] })).toMatchObject({ ok: true });
    const a = () => w.state.territory!.alliances.find((x) => x.allianceKey === id)!;
    a().structures[0].status = 'intact';
    a().structures[0].buildEndsAt = w.state.lastTick;
    a().treasury = { wood: 10000, stone: 10000, gold: 5000 };

    view = projectStateForPlayer(w, 'bravo');
    const p = around(first).find((q) => T.canMoveFortressTo(projectStateForPlayer(w, 'alpha'), 'player', q.x, q.y).ok)!;
    expect(T.fortressMoveBlock(view, 'player', view.lastTick)).toMatch(/leader/);
    expect(applyPlayerCommand(w, 'bravo', { type: 'game_action', action: 'move_fortress', args: [p.x, p.y] })).toMatchObject({ ok: false });
    expect(a().fortressMove).toBeUndefined();

    const rally = { id: 'enemy_rally', targetId: a().structures[0].id, targetType: 'territory', prepMin: 5, startedAt: w.state.lastTick, departsAt: w.state.lastTick + 5 * MIN, troops: {}, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null } as Rally;
    w.players.charlie.alliance!.rallies.push(rally);
    const blocked = applyPlayerCommand(w, 'alpha', { type: 'game_action', action: 'move_fortress', args: [p.x, p.y] });
    expect(blocked).toMatchObject({ ok: false });
    w.players.charlie.alliance!.rallies = [];

    expect(applyPlayerCommand(w, 'alpha', { type: 'game_action', action: 'move_fortress', args: [p.x, p.y] })).toMatchObject({ ok: true });
    expect(a().treasury.gold).toBeCloseTo(4500, 0);
    expect(applyPlayerCommand(w, 'bravo', { type: 'game_action', action: 'cancel_fortress_move', args: [] })).toMatchObject({ ok: false });
    expect(applyPlayerCommand(w, 'alpha', { type: 'game_action', action: 'cancel_fortress_move', args: [] })).toMatchObject({ ok: true });
    expect(a().treasury.gold).toBeCloseTo(5000, 0);
    expect(applyPlayerCommand(w, 'alpha', { type: 'game_action', action: 'move_fortress', args: [p.x, p.y] })).toMatchObject({ ok: true });

    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(restored, now);
    const ra = restored.state.territory!.alliances.find((x) => x.allianceKey === id)!;
    expect(ra.fortressMove).toMatchObject({ x: p.x, y: p.y });
    const projected = projectStateForPlayer(restored, 'charlie');
    expect(T.pendingFortressMoves(projected).some((x) => x.x === p.x && x.y === p.y)).toBe(true);
    T.processTerritory(restored.state, ra.fortressMove!.endsAt);
    expect(ra.structures.filter((x) => x.kind === 'fortress')).toHaveLength(1);
    expect(ra.structures.find((x) => x.kind === 'fortress')).toMatchObject({ x: p.x, y: p.y });
  });
});
