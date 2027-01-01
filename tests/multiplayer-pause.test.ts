import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, deserializeMultiplayerWorld, serializeMultiplayerWorld, tickMultiplayerWorld,
  type MultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { MultiplayerRealmServer, type ClientSocket } from '../server/handler';
import type { WorldStore } from '../server/store';

class Store implements WorldStore {
  raw: string | null = null;
  async loadWorld() { return this.raw ? deserializeMultiplayerWorld(this.raw) : null; }
  async saveWorld(w: MultiplayerWorld) { this.raw = serializeMultiplayerWorld(w); }
}
class Socket implements ClientSocket {
  readyState = 1;
  send() {}
  close() { this.readyState = 3; }
}

function setup() {
  let now = Date.UTC(2026, 11, 28, 12);
  const store = new Store();
  const opts = {
    store, authTimeoutMs: 0, now: () => now,
    verifier: { verifyToken: async (token: string) => token === 'good' || token === 'second' ? { userId: token, email: null } : null },
  };
  return { store, opts, now: () => now, advance: (ms: number) => { now += ms; } };
}

async function connect(server: MultiplayerRealmServer, token: string) {
  const sock = new Socket();
  server.handleConnect(sock);
  await server.handleRawMessage(sock, JSON.stringify({ type: 'auth', token, lordName: token }));
  return sock;
}

describe('multiplayer world paused until the first player joins', () => {
  it('freezes the whole simulation, including across a restart, and starts at the first join', async () => {
    const c = setup();
    const first = await MultiplayerRealmServer.boot(c.opts);
    const initial = serializeMultiplayerWorld(first.getWorld());
    expect(first.getHealth()).toMatchObject({ paused: true, players: 0 });

    c.advance(60_000);
    first.stepTick();
    tickMultiplayerWorld(first.getWorld(), 3 * 3600);
    await connect(first, 'invalid');
    expect(serializeMultiplayerWorld(first.getWorld())).toBe(initial);
    await first.saveSnapshot(true);

    // A long downtime must not trigger catch-up for a paused world.
    c.advance(2 * 24 * 3600_000);
    const server = await MultiplayerRealmServer.boot(c.opts);
    const restored = serializeMultiplayerWorld(server.getWorld());
    const before = deserializeMultiplayerWorld(restored);
    expect(before.state.lastTick).toBe(deserializeMultiplayerWorld(initial).state.lastTick);
    expect(before.state.towns).toEqual(deserializeMultiplayerWorld(initial).state.towns);
    c.advance(5000);
    server.stepTick();
    expect(serializeMultiplayerWorld(server.getWorld())).toBe(restored);
    expect(server.getHealth()).toMatchObject({ paused: true, players: 0, lastTick: before.state.lastTick });

    c.advance(700);
    const joinAt = c.now();
    const delta = joinAt - before.state.lastTick;
    const sock = await connect(server, 'good');
    const w = server.getWorld();
    expect(server.getHealth()).toMatchObject({ paused: false, players: 1, lastTick: joinAt });
    expect(w.createdAt).toBe(before.createdAt + delta);
    expect(w.state.createdAt).toBe(before.state.createdAt + delta);
    expect(w.players.good.joinedAt).toBe(joinAt);
    expect(w.state.rngState).toBe(before.state.rngState);
    expect(w.state.bots.map((b) => b.nextLoginAt)).toEqual(before.state.bots.map((b) => b.nextLoginAt + delta));
    expect(w.state.monsters.map((m) => m.roamAt)).toEqual(before.state.monsters.map((m) => m.roamAt == null ? m.roamAt : m.roamAt + delta));
    expect(w.state.kingdom!.event.lastAccruedAt).toBe(before.state.kingdom!.event.lastAccruedAt + delta);
    const expectedTowns = before.state.towns.map((t) => {
      if (t.starterAllianceMove) {
        t.starterAllianceMove.grantedAt += delta;
        if (t.starterAllianceMove.botMoveAt !== undefined) t.starterAllianceMove.botMoveAt += delta;
      }
      return t;
    });
    expect(w.state.towns.filter((t) => !t.owner.startsWith('mp:'))).toEqual(expectedTowns);

    c.advance(1000);
    server.stepTick();
    expect(w.state.lastTick).toBe(joinAt + 1000);

    // The world keeps running after everyone disconnects.
    server.handleDisconnect(sock);
    c.advance(2000);
    server.stepTick();
    expect(w.state.lastTick).toBe(joinAt + 3000);
    await server.saveSnapshot(true);

    // Later joins and restarts do not reset an active world's clock.
    c.advance(10_000);
    const restarted = await MultiplayerRealmServer.boot(c.opts);
    expect(restarted.getHealth()).toMatchObject({ paused: false, players: 1, lastTick: c.now() });
    const createdAt = restarted.getWorld().createdAt;
    await connect(restarted, 'second');
    expect(restarted.getWorld().createdAt).toBe(createdAt);
    expect(restarted.getWorld().state.lastTick).toBe(c.now());
  });

  it('does not advance a world-level simulation that has never had a human player', () => {
    const w = createMultiplayerWorld(123, Date.UTC(2026, 11, 28));
    const before = serializeMultiplayerWorld(w);
    tickMultiplayerWorld(w, 48 * 3600);
    expect(serializeMultiplayerWorld(w)).toBe(before);
  });
});
