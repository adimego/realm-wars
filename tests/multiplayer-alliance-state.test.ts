import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, deserializeMultiplayerWorld, serializeMultiplayerWorld,
  type MultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { MultiplayerRealmServer, type ClientSocket } from '../server/handler';
import type { ServerMessage } from '../server/protocol';
import type { WorldStore } from '../server/store';

async function setup() {
  let now = Date.UTC(2026, 11, 29, 12);
  let raw = serializeMultiplayerWorld(createMultiplayerWorld(123, now));
  const store: WorldStore = {
    loadWorld: async () => deserializeMultiplayerWorld(raw),
    saveWorld: async (w: MultiplayerWorld) => { raw = serializeMultiplayerWorld(w); },
  };
  const opts = {
    store, authTimeoutMs: 0, now: () => now, rateLimitMax: 100,
    verifier: { verifyToken: async (token: string) => ({ userId: token, email: null }) },
  };
  const server = await MultiplayerRealmServer.boot(opts);
  async function connect(target: MultiplayerRealmServer, token: string) {
    const messages: ServerMessage[] = [];
    const socket: ClientSocket = {
      readyState: 1,
      send(data) { messages.push(JSON.parse(data) as ServerMessage); },
      close() {},
    };
    target.handleConnect(socket);
    await target.handleRawMessage(socket, JSON.stringify({ type: 'auth', token, lordName: token }));
    return {
      messages,
      state() {
        const state = messages.filter((m) => m.type === 'state').at(-1);
        if (!state || state.type !== 'state') throw new Error('No state received');
        return state;
      },
      async command(command: PlayerCommand) {
        messages.length = 0;
        await target.handleRawMessage(socket, JSON.stringify({ type: 'command', id: 'test', command }));
        return messages.filter((m) => m.type === 'ack').at(-1);
      },
    };
  }
  const a = await connect(server, 'alpha');
  const b = await connect(server, 'bravo');
  const w = server.getWorld();
  return {
    server, opts, store, a, b, w, connect,
    tick() { now += 1000; server.stepTick(); },
    unlock(token: string) {
      const town = w.state.towns.find((t) => t.id === w.players[token].townId)!;
      town.buildings.castle = 5;
      town.buildings.embassy = 1;
    },
  };
}

describe('multiplayer alliance state delivery', () => {
  it('sends updated state after creating, joining, and leaving an alliance', async () => {
    const c = await setup();
    c.unlock('alpha');
    c.unlock('bravo');

    expect(await c.a.command({ type: 'create_alliance', name: 'Test Alliance', tag: 'TST' }))
      .toMatchObject({ ok: true });
    expect(c.a.state().state.alliance).toMatchObject({ founded: true, name: 'Test Alliance', tag: 'TST' });
    expect(c.a.state().alliances).toEqual([expect.objectContaining({ name: 'Test Alliance', memberCount: 1, maxMembers: 5 })]);
    const id = c.a.state().alliances[0].id;

    c.tick();
    expect(c.b.state().alliances).toEqual([expect.objectContaining({ id, memberCount: 1 })]);

    expect(await c.a.command({ type: 'create_alliance', name: 'Duplicate', tag: 'DUP' }))
      .toMatchObject({ ok: false, error: 'You are already in an alliance.' });

    expect(await c.b.command({ type: 'join_alliance', allianceId: id })).toMatchObject({ ok: true });
    expect(c.b.state().state.alliance).toMatchObject({ founded: true, tag: 'TST' });
    expect(c.b.state().alliances[0].memberCount).toBe(2);
    c.tick();
    expect(c.a.state().alliances[0].memberCount).toBe(2);

    await c.server.saveSnapshot(true);
    const restored = await MultiplayerRealmServer.boot(c.opts);
    const reconnected = await c.connect(restored, 'alpha');
    expect(reconnected.state().alliances).toEqual([expect.objectContaining({ id, memberCount: 2 })]);

    expect(await c.b.command({ type: 'leave_alliance' })).toMatchObject({ ok: true });
    expect(!!c.b.state().state.alliance?.founded).toBe(false);
    expect(c.b.state().alliances).toEqual([expect.objectContaining({ id, memberCount: 1 })]);

    expect(await c.a.command({ type: 'leave_alliance' })).toMatchObject({ ok: true });
    expect(!!c.a.state().state.alliance?.founded).toBe(false);
    expect(c.a.state().alliances).toEqual([]);
    c.tick();
    expect(c.b.state().alliances).toEqual([]);

    // The other founding entry point, the Embassy, sends the same command with its default values.
    expect(await c.b.command({ type: 'create_alliance', name: 'Crown Vanguard', tag: 'CRW' })).toMatchObject({ ok: true });
    expect(c.b.state().state.alliance).toMatchObject({ founded: true, name: 'Crown Vanguard', tag: 'CRW' });
  });

  it('returns a clear error when the player has not built an Embassy', async () => {
    const c = await setup();
    expect(await c.a.command({ type: 'create_alliance', name: 'Too Early', tag: 'EAR' }))
      .toMatchObject({ ok: false, error: 'Construct the Embassy to found an alliance.' });
    expect(c.w.alliances).toEqual([]);
    expect(c.w.players.alpha.allianceId).toBeNull();
  });
});
