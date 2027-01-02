import { inviteAndAccept } from './helpers/accepted-invite';
import { describe, it, expect } from 'vitest';
import { newGame, playerTown, createAlliance, zoneAt, gatesOf, reachableZones, allianceKeyOf } from '../src/game/sim/engine';
import { relocateTown, canRelocateTo, botConsiderRelocation, relocationBlockReason, usesJoinMove, relocationZones } from '../src/game/sim/relocation';
import { activeJoinMove, grantJoinMove, migrateStarterAllianceMoves, JOIN_MOVE_WINDOW_MS } from '../src/game/sim/allianceJoinMove';
import { migrateMultiplayerWorld } from '../src/game/sim/multiplayer';
import { nearAllianceTerritory } from '../src/game/sim/relocation';
import { loadGame, saveGame, SAVE_KEY } from '../src/game/save/save';
import { bootstrapTerritory, seedAllianceTerritory, connectedTerritoryNodes, inConnectedTerritory, radiusOf, territoryState } from '../src/game/sim/territory';
import { dismissAlly, diploOf } from '../src/game/sim/alliances';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld } from '../src/game/sim/multiplayer';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 11, 25, 12).getTime();
const MIN = 60_000;

function spotFor(s: GameState, owner: string, now: number, preferClosed = true) {
  const key = allianceKeyOf(s, owner)!;
  const me = s.towns.find((t) => t.owner === owner)!;
  const reach = reachableZones(s, owner, zoneAt(me.x, me.y));
  const nodes = connectedTerritoryNodes(s, key).slice().sort((a, b) =>
    preferClosed ? Number(reach.has(a.zone)) - Number(reach.has(b.zone)) : 0);
  for (const post of nodes) for (let r = 360; r < Math.max(800, radiusOf(post)); r += 40) for (let i = 0; i < 36; i++) {
    const x = Math.round(post.x + Math.cos(i / 36 * Math.PI * 2) * r);
    const y = Math.round(post.y + Math.sin(i / 36 * Math.PI * 2) * r);
    if (usesJoinMove(s, owner, x, y, now) && canRelocateTo(s, owner, x, y, now).ok) return { x, y };
  }
  return null;
}

function putFarAway(s: GameState, owner: string, key: string) {
  const me = s.towns.find((t) => t.owner === owner)!;
  for (const g of gatesOf(s)) { g.owner = null; g.allianceHolder = null; }
  if (s.territory) for (const a of s.territory.alliances) { a.gateHolders = {}; a.breaches = []; }
  const zones = new Set(connectedTerritoryNodes(s, key).map((n) => n.zone));
  const far = s.towns.find((t) => t !== me && !zones.has(zoneAt(t.x, t.y)) && !inConnectedTerritory(s, key, t.x, t.y));
  expect(far).toBeTruthy();
  me.x = far!.x + 150; me.y = far!.y;
  s.marches = s.marches.filter((m) => m.owner !== owner);
}

function solo(botId?: string) {
  const s = newGame(T0, 4242);
  s.tutorial.active = false;
  seedLegacyRivalAlliances(s, false);
  bootstrapTerritory(s, T0);
  const p = playerTown(s);
  p.buildings.castle = 8; p.buildings.embassy = 5;
  expect(createAlliance(s, 'Test Alliance', 'TST', T0)).toBeNull();
  seedAllianceTerritory(s, 'player', T0);
  const id = botId ?? s.bots.find((b, i) => i >= 0 && !s.kingdom!.aiAlliances.some((a) => a.members.includes(b.id)))!.id;
  return { s, id };
}

function joinSolo(s: GameState, id: string, now = T0) {
  diploOf(s, id).trust = 80;
  expect(inviteAndAccept(s, id, now)).toBeNull();
}

function multi() {
  const w = createMultiplayerWorld(9001, T0);
  seedLegacyRivalAlliances(w.state, false);
  bootstrapTerritory(w.state, T0);
  joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Leader', now: T0 });
  joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Member', now: T0 });
  const t1 = w.state.towns.find((t) => t.id === w.players.u1.townId)!;
  t1.buildings.castle = 8; t1.buildings.embassy = 5;
  expect(applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Solar', tag: 'SLR' }).ok).toBe(true);
  const al = w.alliances[0].id;
  territoryState(w.state);
  expect(seedAllianceTerritory(w.state, al, T0)).toBe(true);
  expect(applyPlayerCommand(w, 'u2', { type: 'join_alliance', allianceId: al }).ok).toBe(true);
  return { w, al, t2: w.state.towns.find((t) => t.id === w.players.u2.townId)! };
}

const HOUR = 60 * MIN;

describe('starting free alliance move', () => {
  it('gives every new Solo lord one move that waits for an alliance and does not expire', () => {
    const fresh = newGame(T0, 4242);
    expect(fresh.towns.length).toBe(fresh.bots.length + 1);
    expect(fresh.towns.every((t) => t.starterAllianceMove?.available)).toBe(true);

    const { s, id } = solo();
    const t = s.towns.find((x) => x.owner === id)!;
    const later = T0 + 10 * 24 * HOUR;
    expect(activeJoinMove(s, id, later)).toBeNull();
    expect(t.starterAllianceMove?.available).toBe(true);
    s.lastTick = later;
    joinSolo(s, id, later);
    expect(activeJoinMove(s, id, later)?.starter).toBe(true);
    expect(t.allianceJoinMove?.available ?? false).toBe(false);
    expect(grantJoinMove(s, id, later)).toBe(false);

    expect(dismissAlly(s, id, later + MIN)).toBeNull();
    expect(activeJoinMove(s, id, later + MIN)).toBeNull();
    expect(t.starterAllianceMove?.available).toBe(true);
    joinSolo(s, id, later + 2 * MIN);
    putFarAway(s, id, 'player');
    const now = later + 3 * MIN;
    t.lastRelocatedAt = now;
    const spot = spotFor(s, id, now)!;
    expect(spot).toBeTruthy();
    expect(reachableZones(s, id, zoneAt(t.x, t.y)).has(zoneAt(spot.x, spot.y))).toBe(false);
    expect(relocateTown(s, id, spot.x, spot.y, now, true)).toEqual({ ok: true });
    expect(t.starterAllianceMove?.available).toBe(false);
    expect(t.lastRelocatedAt).toBe(now);
    expect(activeJoinMove(s, id, now + 1)).toBeNull();

    // Once the starting move is used, the normal join rule applies.
    expect(dismissAlly(s, id, now + MIN)).toBeNull();
    joinSolo(s, id, now + 2 * MIN);
    const welcome = activeJoinMove(s, id, now + 2 * MIN)!;
    expect(welcome.starter ?? false).toBe(false);
    expect(welcome.expiresAt).toBe(now + 2 * MIN + JOIN_MOVE_WINDOW_MS);
  });

  it('migrates a Solo save once and never restores a used starting move', () => {
    const { s, id } = solo();
    const t = s.towns.find((x) => x.owner === id)!;
    delete s.starterAllianceMovesV1;
    for (const town of s.towns) delete town.starterAllianceMove;
    s.tutorial.active = false;
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
    saveGame(storage, s);
    expect(storage.getItem(SAVE_KEY)).toBeTruthy();
    const loaded = loadGame(storage, T0).state;
    expect(loaded.starterAllianceMovesV1).toBe(true);
    expect(loaded.towns.every((x) => x.starterAllianceMove?.available)).toBe(true);
    loaded.towns.find((x) => x.owner === id)!.starterAllianceMove!.available = false;
    expect(migrateStarterAllianceMoves(loaded, T0)).toBe(0);
    saveGame(storage, loaded);
    const again = loadGame(storage, T0 + MIN).state;
    expect(again.towns.find((x) => x.owner === t.owner)!.starterAllianceMove?.available).toBe(false);
  });

  it('gives new Multiplayer lords a starting move, combines an existing welcome move, and migrates only once', () => {
    const { w, al, t2 } = multi();
    const owner = w.players.u2.ownerKey;
    expect(t2.starterAllianceMove?.available).toBe(true);
    expect(t2.allianceJoinMove?.available ?? false).toBe(false);
    expect(activeJoinMove(w.state, owner, T0 + 5 * 24 * HOUR)?.starter).toBe(true);

    delete w.state.starterAllianceMovesV1;
    for (const town of w.state.towns) delete town.starterAllianceMove;
    t2.allianceJoinMove = { alliance: 'alliance:' + al, grantedAt: T0, expiresAt: T0 + JOIN_MOVE_WINDOW_MS, available: true };
    migrateMultiplayerWorld(w, T0);
    expect(w.state.starterAllianceMovesV1).toBe(true);
    expect(w.state.towns.every((x) => x.starterAllianceMove?.available)).toBe(true);
    expect(t2.allianceJoinMove.available).toBe(false);
    expect(t2.allianceJoinMove.grantedAt).toBe(T0);

    expect(applyPlayerCommand(w, 'u2', { type: 'leave_alliance' }).ok).toBe(true);
    expect(activeJoinMove(w.state, owner, T0)).toBeNull();
    expect(t2.starterAllianceMove?.available).toBe(true);
    expect(applyPlayerCommand(w, 'u2', { type: 'join_alliance', allianceId: al }).ok).toBe(true);
    expect(activeJoinMove(w.state, owner, T0)?.starter).toBe(true);

    putFarAway(w.state, owner, al);
    const view = projectStateForPlayer(w, 'u2');
    expect(activeJoinMove(view, 'player', T0)?.starter).toBe(true);
    expect(projectStateForPlayer(w, 'u1').towns.find((x) => x.id === t2.id)!.starterAllianceMove).toBeUndefined();
    const spot = spotFor(w.state, owner, T0)!;
    expect(spot).toBeTruthy();
    expect(applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'relocate_alliance', args: [spot.x, spot.y] })).toEqual({ ok: true });
    expect(t2.starterAllianceMove?.available).toBe(false);

    const saved = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(saved, T0 + MIN);
    expect(saved.state.towns.find((x) => x.id === t2.id)!.starterAllianceMove?.available).toBe(false);
  });

  it('moves distant allied lords only while awake, after varied delays of hours', () => {
    const probe = solo().s;
    const candidates = probe.bots.filter((b) => !probe.kingdom!.aiAlliances.some((a) => a.members.includes(b.id))).map((b) => b.id).slice(0, 4);
    const delays: number[] = [];
    for (const id of candidates) {
      const { s } = solo();
      joinSolo(s, id);
      putFarAway(s, id, 'player');
      const t = s.towns.find((x) => x.owner === id)!;
      const bot = s.bots.find((b) => b.id === id)!;
      bot.sleepStart = 22; bot.sleepEnd = 6;
      if (bot.routine) {
        bot.routine.timeOffset = 0;
        delete bot.routine.weekdayOff;
      }
      const before = { x: t.x, y: t.y };
      expect(nearAllianceTerritory(s, id)).toBe(false);
      let seed = 7;
      const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      botConsiderRelocation(s, id, T0, rng);
      const at = t.starterAllianceMove!.botMoveAt!;
      delays.push(at - T0);
      expect(at - T0).toBeGreaterThanOrEqual(20 * MIN);
      expect(at - T0).toBeLessThanOrEqual(8 * HOUR);
      botConsiderRelocation(s, id, at - MIN, rng);
      expect({ x: t.x, y: t.y }).toEqual(before);

      bot.sleepStart = 0; bot.sleepEnd = 24;
      botConsiderRelocation(s, id, at, rng);
      expect({ x: t.x, y: t.y }).toEqual(before);
      expect(t.starterAllianceMove!.available).toBe(true);

      bot.sleepStart = 22; bot.sleepEnd = 6;
      const awake = new Date(T0 + 24 * HOUR); awake.setHours(12, 0, 0, 0);
      for (let i = 0; i < 12 && t.starterAllianceMove!.available; i++) {
        botConsiderRelocation(s, id, awake.getTime() + i * 31 * MIN, rng);
      }
      expect(inConnectedTerritory(s, 'player', t.x, t.y)).toBe(true);
      expect(t.starterAllianceMove!.available).toBe(false);
    }
    expect(new Set(delays).size).toBe(delays.length);
  });

  it('keeps the starting move for lords already inside or next to their alliance territory', () => {
    for (const inside of [true, false]) {
      const { s, id } = solo();
      joinSolo(s, id);
      const t = s.towns.find((x) => x.owner === id)!;
      const bot = s.bots.find((b) => b.id === id)!;
      bot.sleepStart = 22; bot.sleepEnd = 6;
      const post = connectedTerritoryNodes(s, 'player')[0];
      let found = false;
      for (let r = inside ? 100 : radiusOf(post) + 10; r < (inside ? radiusOf(post) : radiusOf(post) + 190) && !found; r += 20) {
        for (let i = 0; i < 36 && !found; i++) {
          const x = Math.round(post.x + Math.cos(i / 36 * Math.PI * 2) * r);
          const y = Math.round(post.y + Math.sin(i / 36 * Math.PI * 2) * r);
          t.x = x; t.y = y;
          found = inConnectedTerritory(s, 'player', x, y) === inside && nearAllianceTerritory(s, id);
        }
      }
      expect(found).toBe(true);
      const before = { x: t.x, y: t.y };
      s.marches = s.marches.filter((m) => m.owner !== id);
      botConsiderRelocation(s, id, T0, () => 0.5);
      botConsiderRelocation(s, id, T0 + 9 * HOUR, () => 0.5);
      expect({ x: t.x, y: t.y }).toEqual(before);
      expect(t.starterAllianceMove!.available).toBe(true);
    }
  });
});
