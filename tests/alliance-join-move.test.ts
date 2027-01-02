import { inviteAndAccept } from './helpers/accepted-invite';
import { describe, it, expect } from 'vitest';
import { newGame, playerTown, createAlliance, zoneAt, gatesOf, reachableZones, allianceKeyOf } from '../src/game/sim/engine';
import { relocateTown, canRelocateTo, botConsiderRelocation, relocationBlockReason, usesJoinMove, relocationZones } from '../src/game/sim/relocation';
import { activeJoinMove, grantJoinMove, JOIN_MOVE_WINDOW_MS, JOIN_MOVE_COOLDOWN_MS } from '../src/game/sim/allianceJoinMove';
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
  // These tests cover the separate welcome move after the starting move has been used.
  for (const town of s.towns) town.starterAllianceMove = { available: false, grantedAt: T0 };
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
  for (const town of w.state.towns) town.starterAllianceMove = { available: false, grantedAt: T0 };
  const t1 = w.state.towns.find((t) => t.id === w.players.u1.townId)!;
  t1.buildings.castle = 8; t1.buildings.embassy = 5;
  expect(applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Solar', tag: 'SLR' }).ok).toBe(true);
  const al = w.alliances[0].id;
  territoryState(w.state);
  expect(seedAllianceTerritory(w.state, al, T0)).toBe(true);
  expect(applyPlayerCommand(w, 'u2', { type: 'join_alliance', allianceId: al }).ok).toBe(true);
  return { w, al, t2: w.state.towns.find((t) => t.id === w.players.u2.townId)! };
}

describe('free castle move after joining an alliance', () => {
  it('gives a newly accepted Solo ally one move across closed gates and preserves relocation cooldowns', () => {
    const { s, id } = solo();
    expect(activeJoinMove(s, 'player', T0)).toBeNull();
    joinSolo(s, id);
    putFarAway(s, id, 'player');
    const t = s.towns.find((x) => x.owner === id)!;
    t.lastRelocatedAt = T0;
    expect(activeJoinMove(s, id, T0)).not.toBeNull();
    expect(relocationBlockReason(s, id, T0 + 1)).toBeNull();
    const spot = spotFor(s, id, T0 + 1)!;
    expect(spot).toBeTruthy();
    expect(reachableZones(s, id, zoneAt(t.x, t.y)).has(zoneAt(spot.x, spot.y))).toBe(false);
    expect(relocationZones(s, id)).toContain(zoneAt(spot.x, spot.y));
    expect(relocateTown(s, id, spot.x, spot.y, T0 + 1, true)).toEqual({ ok: true });
    expect(inConnectedTerritory(s, 'player', t.x, t.y)).toBe(true);
    expect(t.lastRelocatedAt).toBe(T0);
    expect(activeJoinMove(s, id, T0 + 2)).toBeNull();
    expect(relocateTown(s, id, spot.x + 100, spot.y, T0 + 2, true).ok).toBe(false);
  });

  it('expires after 24 hours and limits repeated joins for three days', () => {
    const { s, id } = solo();
    joinSolo(s, id);
    expect(activeJoinMove(s, id, T0 + JOIN_MOVE_WINDOW_MS - 1)).not.toBeNull();
    expect(activeJoinMove(s, id, T0 + JOIN_MOVE_WINDOW_MS)).toBeNull();
    expect(dismissAlly(s, id, T0 + MIN)).toBeNull();
    expect(activeJoinMove(s, id, T0 + MIN)).toBeNull();
    joinSolo(s, id, T0 + 2 * MIN);
    expect(activeJoinMove(s, id, T0 + 2 * MIN)).toBeNull();
    expect(dismissAlly(s, id, T0 + JOIN_MOVE_COOLDOWN_MS)).toBeNull();
    s.lastTick = T0 + JOIN_MOVE_COOLDOWN_MS;
    joinSolo(s, id, s.lastTick);
    expect(activeJoinMove(s, id, s.lastTick)).not.toBeNull();
  });

  it('lets allied lords use the move themselves after a delay', () => {
    let moved = false;
    const probe = solo().s;
    const candidates = probe.bots.filter((b) => !probe.kingdom!.aiAlliances.some((a) => a.members.includes(b.id))).map((b) => b.id);
    for (const id of candidates.slice(0, 3)) {
      const { s } = solo(id);
      joinSolo(s, id);
      const t = s.towns.find((x) => x.owner === id)!;
      putFarAway(s, id, 'player');
      const before = { x: t.x, y: t.y };
      let seed = 7;
      const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      botConsiderRelocation(s, id, T0 + MIN, rng);
      expect({ x: t.x, y: t.y }).toEqual(before);
      for (let i = 2; i <= 25 && !moved; i++) {
        botConsiderRelocation(s, id, T0 + i * 3 * MIN, rng);
        if (inConnectedTerritory(s, 'player', t.x, t.y)) moved = true;
      }
      if (moved) {
        expect(t.allianceJoinMove?.available).toBe(false);
        break;
      }
    }
    expect(moved).toBe(true);
  });

  it('validates Multiplayer moves on the server, saves the grant and hides it from other players', () => {
    const { w, al, t2 } = multi();
    const owner = w.players.u2.ownerKey;
    expect(w.state.towns.find((t) => t.id === w.players.u1.townId)!.allianceJoinMove).toBeUndefined();
    putFarAway(w.state, owner, al);
    t2.lastRelocatedAt = T0;
    const view = projectStateForPlayer(w, 'u2');
    expect(activeJoinMove(view, 'player', T0)).not.toBeNull();
    expect(projectStateForPlayer(w, 'u1').towns.find((t) => t.id === t2.id)!.allianceJoinMove).toBeUndefined();
    const saved = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(saved.state.towns.find((t) => t.id === t2.id)!.allianceJoinMove).toEqual(t2.allianceJoinMove);

    expect(applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'relocate_alliance', args: [t2.x, t2.y] }).ok).toBe(false);
    expect(applyPlayerCommand(w, 'u1', { type: 'game_action', action: 'relocate_alliance', args: [t2.x, t2.y] }).ok).toBe(false);
    const spot = spotFor(w.state, owner, T0)!;
    expect(spot).toBeTruthy();
    expect(usesJoinMove(projectStateForPlayer(w, 'u2'), 'player', spot.x, spot.y, T0)).toBe(true);
    expect(applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'relocate_alliance', args: [spot.x, spot.y] })).toEqual({ ok: true });
    expect({ x: t2.x, y: t2.y }).toEqual(spot);
    const again = spotFor(w.state, owner, T0);
    expect(again).toBeNull();
    expect(applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'relocate_alliance', args: [spot.x + 150, spot.y] }).ok).toBe(false);
  });

  it('cancels Multiplayer moves on leaving and rejects expired moves on the server', () => {
    const { w, al, t2 } = multi();
    expect(applyPlayerCommand(w, 'u2', { type: 'leave_alliance' }).ok).toBe(true);
    expect(t2.allianceJoinMove?.available).toBe(false);
    w.state.lastTick = T0 + MIN;
    expect(applyPlayerCommand(w, 'u2', { type: 'join_alliance', allianceId: al }).ok).toBe(true);
    expect(t2.allianceJoinMove?.available).toBe(false);

    w.state.lastTick = T0 + JOIN_MOVE_COOLDOWN_MS;
    expect(applyPlayerCommand(w, 'u2', { type: 'leave_alliance' }).ok).toBe(true);
    expect(applyPlayerCommand(w, 'u2', { type: 'join_alliance', allianceId: al }).ok).toBe(true);
    const owner = w.players.u2.ownerKey;
    const spot = spotFor(w.state, owner, w.state.lastTick)!;
    expect(spot).toBeTruthy();
    w.state.lastTick += JOIN_MOVE_WINDOW_MS;
    const res = applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'relocate_alliance', args: [spot.x, spot.y] });
    expect(res.ok).toBe(false);
    expect(grantJoinMove(w.state, 'missing', w.state.lastTick)).toBe(false);
  });
});
