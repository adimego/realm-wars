import { describe, it, expect } from 'vitest';
import {
  applyPlayerCommand, createMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld,
  projectStateForPlayer, serializeMultiplayerWorld, tickMultiplayerWorld,
  type MultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import {
  canPlaceFortress, canPlaceWatchpost, gameMinMs, seedAllianceTerritory, watchpostCost, FORTRESS_BUILD_GAME_MIN,
  type TerritoryStructure,
} from '../src/game/sim/territory';
import { MultiplayerRealmServer } from '../server/handler';
import type { WorldStore } from '../server/store';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import type { March } from '../src/game/sim/types';

const T0 = Date.UTC(2026, 11, 29, 12);

async function setup() {
  let now = T0;
  let raw = serializeMultiplayerWorld(createMultiplayerWorld(4242, now));
  const store: WorldStore = {
    loadWorld: async () => deserializeMultiplayerWorld(raw),
    saveWorld: async (w) => { raw = serializeMultiplayerWorld(w); },
  };
  let server = await MultiplayerRealmServer.boot({
    store, authTimeoutMs: 0, now: () => now,
    verifier: { verifyToken: async (token: string) => ({ userId: token, email: null }) },
  });
  const w = server.getWorld();
  for (const token of ['alpha', 'bravo']) {
    const socket = { readyState: 1, send() {}, close() {} };
    server.handleConnect(socket);
    await server.handleRawMessage(socket, JSON.stringify({ type: 'auth', token, lordName: token }));
    const t = w.state.towns.find((x) => x.id === w.players[token].townId)!;
    t.buildings.castle = 5;
    t.buildings.embassy = 1;
  }
  expect(applyPlayerCommand(w, 'alpha', { type: 'create_alliance', name: 'Fire Nation', tag: 'FNA' })).toMatchObject({ ok: true });
  const id = w.players.alpha.allianceId!;
  const cmd = (command: PlayerCommand, user = 'alpha') => applyPlayerCommand(server.getWorld(), user, command);
  // The multiplayer projection uses the same perspective as the engine.
  return {
    w, id, cmd, store,
    async restart() {
      await server.saveSnapshot(true);
      server = await MultiplayerRealmServer.boot({
        store, authTimeoutMs: 0, now: () => now,
        verifier: { verifyToken: async (token: string) => ({ userId: token, email: null }) },
      });
      return server.getWorld();
    },
    raw: () => raw,
    setRaw(value: string) { raw = value; },
  };
}

function scan(s: ReturnType<typeof projectStateForPlayer>, kind: 'fortress' | 'watchpost'): { x: number; y: number } {
  const center = kind === 'fortress'
    ? s.towns.find((t) => t.owner === 'player')!
    : s.territory!.alliances.find((a) => a.allianceKey === 'player')!.structures.find((x) => x.kind === 'fortress')!;
  for (let d = 380; d <= 1800; d += 60) {
    for (let i = 0; i < 48; i++) {
      const ang = (i / 48) * Math.PI * 2;
      const x = Math.round(center.x + Math.cos(ang) * d), y = Math.round(center.y + Math.sin(ang) * d);
      const ok = kind === 'fortress' ? canPlaceFortress(s, 'player', x, y).ok : canPlaceWatchpost(s, 'player', x, y, s.lastTick).ok;
      if (ok) return { x, y };
    }
  }
  throw new Error('No valid ' + kind + ' spot');
}

/** Produce the pre-change layout for a human alliance. */
function oldSeed(w: MultiplayerWorld, key: string): TerritoryStructure[] {
  const p = Object.values(w.players).find((x) => x.allianceId === key)!;
  const town = w.state.towns.find((t) => t.id === p.townId)!;
  w.state.territory ??= { version: 1, alliances: [] };
  const ts = w.state.territory;
  let a = ts.alliances.find((x) => x.allianceKey === key);
  if (!a) {
    a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: w.state.lastTick, breaches: [] };
    ts.alliances.push(a);
  }
  const base = (kind: 'fortress' | 'watchpost', dx: number): TerritoryStructure => ({
    id: 'seed_' + kind + '_' + key, allianceKey: p.ownerKey, kind,
    x: town.x + dx, y: town.y, zone: 0, status: 'intact',
    buildStartedAt: w.state.lastTick, buildEndsAt: w.state.lastTick,
    builders: [], garrison: {}, garrisonBy: [], burnEndsAt: null, burnStartedAt: null,
    disconnectedAt: null, footholdUntil: null, linkedGateId: null,
    cost: kind === 'fortress' ? { wood: 0, stone: 0, gold: 0 } : { wood: 6000, stone: 4500, gold: 1500 },
    placedAt: w.state.lastTick,
  });
  a.structures = [base('fortress', 500), base('watchpost', 1100)];
  return a.structures;
}

describe('player-chosen multiplayer territory', () => {
  it.each([true, false])('does not auto-build after founding and lets the leader place a Fortress (territory record exists: %s)', async (keepRecord) => {
    const c = await setup();
    tickMultiplayerWorld(c.w, 1);
    tickMultiplayerWorld(c.w, 5);
    expect(c.w.state.territory?.alliances.find((a) => a.allianceKey === c.id)?.structures ?? []).toEqual([]);
    if (!keepRecord && c.w.state.territory) {
      c.w.state.territory.alliances = c.w.state.territory.alliances.filter((a) => a.allianceKey !== c.id);
    }

    const spot = scan(projectStateForPlayer(c.w, 'alpha'), 'fortress');
    const start = c.w.state.lastTick;
    expect(c.cmd({ type: 'game_action', action: 'place_structure', args: ['fortress', spot.x, spot.y] })).toMatchObject({ ok: true });
    const a = c.w.state.territory!.alliances.find((x) => x.allianceKey === c.id)!;
    expect(a.structures).toHaveLength(1);
    const fort = a.structures[0];
    expect(fort).toMatchObject({ kind: 'fortress', x: spot.x, y: spot.y, status: 'building', cost: { wood: 0, stone: 0, gold: 0 } });
    expect(fort.buildEndsAt - start).toBe(3600_000);
    expect(fort.buildEndsAt - start).toBe(gameMinMs(c.w.state, FORTRESS_BUILD_GAME_MIN));

    // A player-built Fortress survives the cleanup migration.
    const legacyCopy = deserializeMultiplayerWorld(serializeMultiplayerWorld(c.w));
    delete legacyCopy.mpTerritoryCleanupV1;
    delete legacyCopy.state.territory!.autoSeedCleanupV1;
    migrateMultiplayerWorld(legacyCopy);
    expect(legacyCopy.state.territory!.alliances.find((x) => x.allianceKey === c.id)!.structures.map((x) => x.id)).toEqual([fort.id]);

    fort.status = 'intact';
    fort.buildEndsAt = c.w.state.lastTick;
    const home = c.w.state.towns.find((t) => t.id === c.w.players.alpha.townId)!;
    home.resources.wood += 30000; home.resources.stone += 30000; home.resources.gold += 30000;
    expect(c.cmd({ type: 'game_action', action: 'donate_treasury', args: [{ wood: 30000, stone: 30000, gold: 30000 }] })).toMatchObject({ ok: true });
    const view = projectStateForPlayer(c.w, 'alpha');
    const post = scan(view, 'watchpost');
    const cost = watchpostCost(view, 'player');
    const before = { ...a.treasury };
    expect(c.cmd({ type: 'game_action', action: 'place_structure', args: ['watchpost', post.x, post.y] })).toMatchObject({ ok: true });
    expect(a.structures.map((x) => x.kind)).toEqual(['fortress', 'watchpost']);
    expect(a.treasury.wood).toBeCloseTo(before.wood - cost.wood);

    const restored = await c.restart();
    expect(restored.state.territory!.alliances.find((x) => x.allianceKey === c.id)!.structures).toHaveLength(2);
  });

  it('removes auto-seeded human territory once, refunds paid Watchposts, and sends troops and marches home', async () => {
    const c = await setup();
    const w = c.w;
    tickMultiplayerWorld(w, 1);
    seedLegacyRivalAlliances(w.state, false);
    const ai = w.state.kingdom!.aiAlliances[0];
    seedAllianceTerritory(w.state, ai.id, w.state.lastTick);
    const aiBefore = structuredClone(w.state.territory!.alliances.find((a) => a.allianceKey === ai.id));

    expect(applyPlayerCommand(w, 'bravo', { type: 'join_alliance', allianceId: c.id })).toMatchObject({ ok: true });
    const [fort, freePost] = oldSeed(w, c.id);
    const a = w.state.territory!.alliances.find((x) => x.allianceKey === c.id)!;
    const paid: TerritoryStructure = {
      ...structuredClone(freePost), id: 'paid_post', x: freePost.x + 300,
      placedAt: w.state.lastTick + 1, buildStartedAt: w.state.lastTick + 1, buildEndsAt: w.state.lastTick + 40 * 60_000,
      status: 'building', cost: { wood: 8100, stone: 6075, gold: 2025 },
    };
    a.structures.push(paid);
    a.treasury = { wood: 100, stone: 200, gold: 300 };
    fort.garrison = { militia: 12 };
    fort.garrisonBy = [
      { owner: w.players.alpha.ownerKey, troops: { militia: 7 } },
      { owner: w.players.bravo.ownerKey, troops: { militia: 5 } },
    ];
    freePost.garrison = { archer: 3 };
    freePost.garrisonBy = [{ owner: w.players.alpha.ownerKey, troops: { archer: 3 } }];

    const alpha = w.state.towns.find((t) => t.id === w.players.alpha.townId)!;
    const bravo = w.state.towns.find((t) => t.id === w.players.bravo.townId)!;
    const enemy = w.state.towns.find((t) => t.owner === 'bot1')!;
    const march = (id: string, owner: string, from: typeof alpha, target: { id: string; x: number; y: number }, targetType: March['targetType'], kind: March['kind']): March => ({
      id, owner, kind, phase: 'outbound', fromTownId: from.id, targetId: target.id, targetType,
      sx: from.x, sy: from.y, tx: target.x, ty: target.y, departAt: w.state.lastTick - 60_000, arriveAt: w.state.lastTick + 120_000,
      troops: { militia: 4 }, heroId: null, cargo: { food: 0, wood: 0, stone: 0, gold: 0 },
      gatherStartAt: null, gatherDoneAt: null, label: '',
    });
    w.state.marches.push(
      march('incoming', 'bot1', enemy, fort, 'territory', 'attack'),
      march('reinforcing', w.players.alpha.ownerKey, alpha, freePost, 'territory', 'reinforce'),
      { ...march('rally_march', 'bot1', enemy, fort, 'territory', 'attack'), allianceRole: 'counterRally', rallyId: 'departed', rallyAllies: [{ owner: 'bot2', troops: { archer: 2 } }] },
      march('unrelated', w.players.bravo.ownerKey, bravo, aiBefore!.structures[0], 'territory', 'attack'),
    );
    w.host.alliance ??= structuredClone(w.players.alpha.alliance);
    w.host.alliance!.counterRallies = [{
      id: 'preparing', coalitionId: 'coalition', leaderId: 'bot2', targetId: fort.id, targetType: 'territory',
      startedAt: w.state.lastTick, departsAt: w.state.lastTick + 60_000, troops: { militia: 6 }, heroId: null,
      joined: [{ owner: 'bot3', troops: { archer: 2 }, heroId: null }], handled: [], phase: 'prep', marchId: null,
    }];
    // The alliance holds every gate, so all of its returning troops have legal routes home.
    for (const g of w.state.kingdom!.gates) g.owner = w.players.alpha.ownerKey;
    const bot2Before = w.state.towns.find((t) => t.owner === 'bot2')!.troops.militia ?? 0;
    const castles = w.state.towns.map((t) => [t.id, t.x, t.y, t.owner]);

    delete w.mpTerritoryCleanupV1;
    delete w.state.territory!.autoSeedCleanupV1;
    c.setRaw(serializeMultiplayerWorld(w));
    const server = await MultiplayerRealmServer.boot({
      store: c.store, authTimeoutMs: 0, now: () => w.state.lastTick,
      verifier: { verifyToken: async () => null },
    });
    const m = server.getWorld();
    const cleaned = m.state.territory!.alliances.find((x) => x.allianceKey === c.id)!;
    expect(cleaned.structures).toEqual([]);
    expect(cleaned.treasury).toEqual({ wood: 8200, stone: 6275, gold: 2325 });
    expect(m.state.territory!.alliances.find((x) => x.allianceKey === ai.id)).toEqual(aiBefore);
    expect(m.state.towns.map((t) => [t.id, t.x, t.y, t.owner])).toEqual(castles);

    const garrison = m.state.marches.filter((x) => x.label === 'Garrison returning');
    expect(garrison.map((x) => [x.owner, x.phase, x.troops])).toEqual([
      [m.players.alpha.ownerKey, 'returning', { militia: 7 }],
      [m.players.bravo.ownerKey, 'returning', { militia: 5 }],
      [m.players.alpha.ownerKey, 'returning', { archer: 3 }],
    ]);
    for (const id of ['incoming', 'reinforcing', 'rally_march']) {
      const x = m.state.marches.find((y) => y.id === id)!;
      expect(x.phase).toBe('returning');
      expect(x.targetType).toBe('town');
      expect(x.troops).toEqual({ militia: 4 });
    }
    expect(m.state.marches.find((x) => x.id === 'unrelated')).toMatchObject({ phase: 'outbound', targetId: aiBefore!.structures[0].id });
    expect(m.state.marches.some((x) => x.owner === 'bot2' && x.phase === 'returning' && x.troops.archer === 2)).toBe(true);
    expect(m.host.alliance!.counterRallies).toEqual([]);
    expect(m.state.towns.find((t) => t.owner === 'bot2')!.troops.militia).toBe(bot2Before + 6);
    expect(deserializeMultiplayerWorld(c.raw()).mpTerritoryCleanupV1).toBe(true);

    // The leader can immediately choose a new location; later boots and ticks never repeat the cleanup.
    const spot = scan(projectStateForPlayer(m, 'alpha'), 'fortress');
    expect(applyPlayerCommand(m, 'alpha', { type: 'game_action', action: 'place_structure', args: ['fortress', spot.x, spot.y] })).toMatchObject({ ok: true });
    const garrisons = m.state.marches.filter((x) => x.label === 'Garrison returning').length;
    migrateMultiplayerWorld(m);
    tickMultiplayerWorld(m, 1);
    const after = m.state.territory!.alliances.find((x) => x.allianceKey === c.id)!;
    expect(after.structures).toHaveLength(1);
    expect(after.structures[0]).toMatchObject({ kind: 'fortress', status: 'building', x: spot.x, y: spot.y });
    expect(m.state.marches.filter((x) => x.label === 'Garrison returning').length).toBe(garrisons);
    expect(after.treasury.gold).toBeCloseTo(2325, -1);
  });
});
