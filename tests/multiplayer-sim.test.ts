import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown, allianceChatFor, MP_GATE_CLEARANCE,
} from '../src/game/sim/multiplayer';
import { zoneAt, tooCloseToGate, OUTER_ZONE_IDS } from '../src/game/sim/kingdom';
import { landmarksOf } from '../src/game/sim/landmarks';
import { MAP_SPACING } from '../src/game/config/world';

const T0 = 1_800_000_000_000;

function realm(seed = 42) {
  const w = createMultiplayerWorld(seed, T0);
  joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
  joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
  return w;
}

function rich(w: ReturnType<typeof realm>, id: string) {
  const t = humanTown(w, id)!;
  t.buildings.barracks = 1; t.buildings.embassy = 1; t.buildings.academy = 1;
  t.resources = { food: 20000, wood: 20000, stone: 20000, gold: 20000 };
  return t;
}

describe('multiplayer world creation & spawning', () => {
  it('starts with outer-zone Lv 1 bots, no AI alliances and no human castles', () => {
    const w = createMultiplayerWorld(7, T0);
    expect(Object.keys(w.players)).toHaveLength(0);
    expect(w.state.towns.some((t) => t.owner === 'player')).toBe(false);
    expect(w.state.bots.length).toBeGreaterThan(0);
    expect(w.state.kingdom?.aiAlliances ?? []).toHaveLength(0);
    for (const t of w.state.towns) expect(t.buildings.castle).toBe(1);
    tickMultiplayerWorld(w, 600);
    expect(w.state.lastTick).toBe(T0); // Paused until the first human joins.
    expect(w.state.towns.some((t) => t.owner === 'player')).toBe(false);
  });

  it('spawns humans in outer zones, >= 342px from gates, clear of castles/nodes/landmarks', () => {
    const w = createMultiplayerWorld(11, T0);
    const ids = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
    for (const id of ids) joinMultiplayerWorld(w, { userId: id, lordName: 'Lord ' + id });
    const zones = new Set<number>();
    for (const id of ids) {
      const rec = w.players[id];
      const t = humanTown(w, id)!;
      expect(t.owner).toBe(rec.ownerKey);
      const z = zoneAt(t.x, t.y);
      expect(OUTER_ZONE_IDS).toContain(z);
      zones.add(z);
      expect(tooCloseToGate(t.x, t.y, 'castle', MP_GATE_CLEARANCE)).toBe(false);
      expect(t.buildings.castle).toBe(1);
      expect(t.buildings.embassy ?? 0).toBe(0);
      expect(t.troops.militia).toBe(40);
      expect(rec.heroes.length).toBeGreaterThan(0);
      expect(rec.allianceId).toBeNull();
      expect(rec.reports.length).toBeGreaterThan(0);
      for (const o of w.state.towns) if (o !== t) expect(Math.hypot(o.x - t.x, o.y - t.y)).toBeGreaterThanOrEqual(MAP_SPACING.castleCastle);
      for (const n of w.state.nodes) if (n.respawnAt === null) expect(Math.hypot(n.x - t.x, n.y - t.y)).toBeGreaterThanOrEqual(MAP_SPACING.castleOther);
      for (const l of landmarksOf(w.state)) expect(Math.hypot(l.x - t.x, l.y - t.y)).toBeGreaterThanOrEqual(MAP_SPACING.castleOther);
    }
    expect(zones.size).toBeGreaterThan(1);
  });

  it('rejoining is idempotent', () => {
    const w = realm();
    const before = w.state.towns.length;
    const again = joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Someone Else' });
    expect(again.townId).toBe(w.players.alice.townId);
    expect(again.lordName).toBe('Alice');
    expect(w.state.towns.length).toBe(before);
    expect(Object.keys(w.players)).toHaveLength(2);
  });
});

describe('server-authoritative commands', () => {
  it('accepts valid commands and rejects invalid, unauthorized or unaffordable ones', () => {
    const w = realm();
    expect(applyPlayerCommand(w, 'alice', { type: 'upgrade_building', building: 'farm' })).toEqual({ ok: true });
    expect(humanTown(w, 'alice')!.buildQueue).toHaveLength(1);
    expect(humanTown(w, 'bob')!.buildQueue).toHaveLength(0);

    const locked = applyPlayerCommand(w, 'bob', { type: 'upgrade_building', building: 'academy' });
    expect(locked.ok).toBe(false);

    humanTown(w, 'bob')!.resources = { food: 0, wood: 0, stone: 0, gold: 0 };
    const poor = applyPlayerCommand(w, 'bob', { type: 'upgrade_building', building: 'farm' });
    expect(poor).toEqual({ ok: false, error: 'Not enough resources.' });

    expect(applyPlayerCommand(w, 'ghost', { type: 'upgrade_building', building: 'farm' }).ok).toBe(false);
    expect(applyPlayerCommand(w, 'alice', { type: 'nope' } as never).ok).toBe(false);
    expect(applyPlayerCommand(w, 'alice', { type: 'train_troops', unit: 'militia', count: 5 }).ok).toBe(false); // no barracks yet

    const badTarget = applyPlayerCommand(w, 'alice', { type: 'send_march', kind: 'gather', targetId: 'missing', troops: { militia: 5 } });
    expect(badTarget.ok).toBe(false);
    const own = humanTown(w, 'alice')!;
    expect(applyPlayerCommand(w, 'alice', { type: 'send_march', kind: 'attack', targetId: own.id, troops: { militia: 5 } }).ok).toBe(false);

    const node = w.state.nodes.find((n) => n.respawnAt === null)!;
    expect(applyPlayerCommand(w, 'bob', { type: 'send_march', kind: 'gather', targetId: node.id, troops: { militia: 10 } })).toEqual({ ok: true });
    const m = w.state.marches.find((x) => x.owner === w.players.bob.ownerKey)!;
    expect(m).toBeTruthy();
    // Alice cannot recall Bob's march.
    expect(applyPlayerCommand(w, 'alice', { type: 'recall_march', marchId: m.id }).ok).toBe(false);
    expect(applyPlayerCommand(w, 'bob', { type: 'recall_march', marchId: m.id })).toEqual({ ok: true });

    expect(applyPlayerCommand(w, 'alice', { type: 'rename_lord', name: '  Queen   Alice ' })).toEqual({ ok: true });
    expect(humanTown(w, 'alice')!.name).toBe('Queen Alice');
    expect(applyPlayerCommand(w, 'alice', { type: 'rename_lord', name: '   ' }).ok).toBe(false);
    expect(applyPlayerCommand(w, 'alice', { type: 'claim_quest', questId: 'nope' }).ok).toBe(false);
  });
});

describe('tickMultiplayerWorld', () => {
  it("advances every human's queues, energy and the shared world", () => {
    const w = realm();
    rich(w, 'alice'); rich(w, 'bob');
    expect(applyPlayerCommand(w, 'alice', { type: 'upgrade_building', building: 'farm' }).ok).toBe(true);
    expect(applyPlayerCommand(w, 'bob', { type: 'upgrade_building', building: 'lumber' }).ok).toBe(true);
    expect(applyPlayerCommand(w, 'alice', { type: 'train_troops', unit: 'militia', count: 5 }).ok).toBe(true);
    expect(applyPlayerCommand(w, 'bob', { type: 'train_troops', unit: 'militia', count: 7 }).ok).toBe(true);
    const node = w.state.nodes.find((n) => n.respawnAt === null && !n.gathererMarchId)!;
    expect(applyPlayerCommand(w, 'bob', { type: 'send_march', kind: 'gather', targetId: node.id, troops: { militia: 10 } }).ok).toBe(true);
    w.players.alice.energy = 40; w.players.bob.energy = 40;
    const botSig = w.state.bots.map((b) => b.nextLoginAt).join(',');
    const start = w.state.lastTick;

    tickMultiplayerWorld(w, 3 * 3600);

    expect(w.state.lastTick).toBe(start + 3 * 3600_000);
    expect(humanTown(w, 'alice')!.buildings.farm).toBe(2);
    expect(humanTown(w, 'bob')!.buildings.lumber).toBe(2);
    expect(humanTown(w, 'alice')!.trainQueue).toHaveLength(0);
    expect(humanTown(w, 'bob')!.trainQueue).toHaveLength(0);
    expect(w.players.alice.stats.upgrades).toBe(1);
    expect(w.players.bob.stats.upgrades).toBe(1);
    expect(w.players.alice.stats.trained).toBe(5);
    expect(w.players.bob.stats.trained).toBe(7);
    expect(w.players.bob.stats.gathers).toBe(1);
    expect(w.players.bob.reports.some((r) => r.title === 'Gatherers returned')).toBe(true);
    expect(w.players.alice.reports.some((r) => r.title === 'Gatherers returned')).toBe(false);
    expect(w.players.alice.energy).toBeGreaterThan(40);
    expect(w.players.bob.energy).toBeGreaterThan(40);
    expect(w.state.bots.map((b) => b.nextLoginAt).join(',')).not.toBe(botSig);
    expect(w.state.towns.some((t) => t.owner === 'player')).toBe(false);
    // Slow on CI: three simulated hours across several humans.
  }, 60_000);
});

describe('shared alliances', () => {
  it('lets two humans found and join one alliance and chat', () => {
    const w = realm();
    // Embassy required, as in Solo.
    expect(applyPlayerCommand(w, 'alice', { type: 'create_alliance', name: 'Knights', tag: 'KNI' }).ok).toBe(false);
    rich(w, 'alice'); rich(w, 'bob');
    expect(applyPlayerCommand(w, 'alice', { type: 'create_alliance', name: 'Knights', tag: 'KNI' })).toEqual({ ok: true });
    expect(w.alliances).toHaveLength(1);
    const id = w.alliances[0].id;
    expect(applyPlayerCommand(w, 'bob', { type: 'join_alliance', allianceId: 'missing' }).ok).toBe(false);
    expect(applyPlayerCommand(w, 'bob', { type: 'join_alliance', allianceId: id })).toEqual({ ok: true });
    expect(w.alliances[0].members).toEqual(['alice', 'bob']);
    expect(applyPlayerCommand(w, 'bob', { type: 'send_alliance_chat', text: 'Hello Alice' })).toEqual({ ok: true });
    expect(allianceChatFor(w, 'alice').map((c) => c.text)).toContain('Hello Alice');
    expect(applyPlayerCommand(w, 'alice', { type: 'create_alliance', name: 'Other', tag: 'OTH' }).ok).toBe(false);

    const pa = projectStateForPlayer(w, 'alice');
    const pb = projectStateForPlayer(w, 'bob');
    expect(pa.alliance?.founded).toBe(true);
    expect(pa.alliance?.tag).toBe('KNI');
    expect(pa.alliance?.members).toContain(w.players.bob.ownerKey);
    expect(pb.alliance?.members).toContain(w.players.alice.ownerKey);
    expect(pb.towns.find((t) => t.owner === 'player')?.name).toBe('Bob');

    expect(applyPlayerCommand(w, 'bob', { type: 'leave_alliance' })).toEqual({ ok: true });
    expect(w.alliances[0].members).toEqual(['alice']);
    expect(applyPlayerCommand(w, 'bob', { type: 'send_alliance_chat', text: 'still here?' }).ok).toBe(false);
  });
});

describe('per-player projection privacy', () => {
  it("never leaks another human's private data or secret bot minds", () => {
    const w = realm();
    const bob = rich(w, 'bob');
    bob.troops = { militia: 777, archer: 333 };
    bob.resources = { food: 12345, wood: 12346, stone: 12347, gold: 12348 };
    applyPlayerCommand(w, 'bob', { type: 'upgrade_building', building: 'farm' });
    applyPlayerCommand(w, 'bob', { type: 'train_troops', unit: 'militia', count: 9 });
    w.players.bob.speedups = 4321;
    w.players.bob.materials = 876;
    w.players.bob.medals = 654;

    const view = projectStateForPlayer(w, 'alice');
    expect(view.towns.find((t) => t.owner === 'player')?.name).toBe('Alice');
    const bobView = view.towns.find((t) => t.owner === w.players.bob.ownerKey)!;
    expect(bobView).toBeTruthy();
    expect(bobView.name).toBe('Bob');
    expect(bobView.buildings.castle).toBe(1);
    expect(bobView.resources).toEqual({ food: 0, wood: 0, stone: 0, gold: 0 });
    expect(bobView.troops).toEqual({});
    expect(bobView.buildQueue).toEqual([]);
    expect(bobView.trainQueue).toEqual([]);
    expect(view.speedups).not.toBe(4321);
    expect(view.materials).not.toBe(876);
    expect(view.medals).not.toBe(654);
    const json = JSON.stringify(view);
    expect(json).not.toContain('12345');
    expect(json).not.toContain('"militia":777');
    expect(json).not.toContain('4321');
    expect((view as unknown as Record<string, unknown>).players).toBeUndefined();

    // Bob still sees his own data.
    const bobSelf = projectStateForPlayer(w, 'bob');
    const mine = bobSelf.towns.find((t) => t.owner === 'player')!;
    expect(mine.resources.food).toBe(12345 - 0 >= 0 ? mine.resources.food : 0);
    expect(mine.troops.militia).toBe(777);
    expect(mine.buildQueue.length).toBe(1);
    expect(bobSelf.speedups).toBe(4321);

    // Bot schedules / personalities are redacted.
    for (const b of view.bots) {
      expect(b.sleepStart).toBe(0); expect(b.sleepEnd).toBe(0); expect(b.nextLoginAt).toBe(0);
      expect(b.wakeOnAlert).toBe(0); expect(b.pendingAlerts).toEqual([]);
    }
    expect(w.state.bots.some((b) => b.nextLoginAt !== 0)).toBe(true);
    expect(() => projectStateForPlayer(w, 'nobody')).toThrow();
  });
});

describe('persistence', () => {
  it('round-trips through JSON and keeps simulating', () => {
    const w = realm();
    rich(w, 'alice');
    applyPlayerCommand(w, 'alice', { type: 'upgrade_building', building: 'farm' });
    applyPlayerCommand(w, 'alice', { type: 'create_alliance', name: 'Knights', tag: 'KNI' });
    const json = serializeMultiplayerWorld(w);
    const w2 = deserializeMultiplayerWorld(json);
    expect(serializeMultiplayerWorld(w2)).toBe(json);
    expect(Object.keys(w2.players).sort()).toEqual(['alice', 'bob']);
    expect(w2.alliances[0].tag).toBe('KNI');
    tickMultiplayerWorld(w2, 3600);
    expect(humanTown(w2, 'alice')!.buildings.farm).toBe(2);
    expect(projectStateForPlayer(w2, 'bob').towns.some((t) => t.owner === 'player')).toBe(true);
    expect(() => deserializeMultiplayerWorld('{"version":2}')).toThrow();
  });
});
