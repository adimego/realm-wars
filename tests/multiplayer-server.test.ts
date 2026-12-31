import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld,
  joinMultiplayerWorld,
  applyPlayerCommand,
  tickMultiplayerWorld,
  projectStateForPlayer,
  serializeMultiplayerWorld,
  deserializeMultiplayerWorld,
  migrateMultiplayerWorld,
  removeMultiplayerPlayer,
  routeDiplomacyFeeds,
  type MultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { chapterViews } from '../src/game/sim/chapters';
import { pushFeed } from '../src/game/sim/diplomacy';
import { parseClientMessage, validatePlayerCommand } from '../server/protocol';
import { CommandRateLimiter } from '../server/rateLimit';
import { MultiplayerRealmServer, type ClientSocket } from '../server/handler';
import type { TokenVerifier, WorldStore } from '../server/store';

class MockSocket implements ClientSocket {
  readyState = 1;
  sent: unknown[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  send(data: string): void { this.sent.push(JSON.parse(data)); }
  close(code?: number, reason?: string): void { this.readyState = 3; this.closedWith = { code, reason }; }
}

class MemoryStore implements WorldStore {
  raw: string | null = null;
  saves = 0;
  async loadWorld(): Promise<MultiplayerWorld | null> {
    return this.raw ? deserializeMultiplayerWorld(this.raw) : null;
  }
  async saveWorld(world: MultiplayerWorld): Promise<void> {
    this.raw = serializeMultiplayerWorld(world);
    this.saves++;
  }
}

const mockVerifier: TokenVerifier = {
  async verifyToken(token: string) {
    if (token === 'token-alice') return { userId: 'u-alice', email: 'alice@example.com' };
    if (token === 'token-bob') return { userId: 'u-bob', email: 'bob@example.com' };
    return null;
  },
};

describe('Multiplayer server protocol, auth, validation & rate limiting', () => {
  it('validates client messages and rejects malformed or invalid commands', () => {
    expect(parseClientMessage('{bad json').ok).toBe(false);
    expect(parseClientMessage('[]').ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'unknown' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'auth', token: '' })).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'train_troops', unit: 'militia', count: -5 }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'train_troops', unit: 'militia', count: 1.5 }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'send_march', kind: 'invalid', targetId: 'n1', troops: {} }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'upgrade_building', building: 'farm' }).ok).toBe(true);
  });

  it('rejects invalid tokens and unauthenticated commands', async () => {
    const store = new MemoryStore();
    const server = await MultiplayerRealmServer.boot({
      store,
      verifier: mockVerifier,
      authTimeoutMs: 0,
    });

    const badSock = new MockSocket();
    server.handleConnect(badSock);
    await server.handleRawMessage(badSock, JSON.stringify({ type: 'command', id: 'c1', command: { type: 'heal_wounded' } }));
    expect(badSock.sent[0]).toMatchObject({ type: 'ack', id: 'c1', ok: false, error: 'Authenticate first.' });

    await server.handleRawMessage(badSock, JSON.stringify({ type: 'auth', token: 'forged-token' }));
    expect(badSock.sent[1]).toMatchObject({ type: 'error', code: 'AUTH_FAILED' });
    expect(badSock.closedWith?.code).toBe(4003);
  });

  it('authenticates two players, enforces privacy, and rate-limits spam commands', async () => {
    let now = 1_700_000_000_000;
    const store = new MemoryStore();
    const server = await MultiplayerRealmServer.boot({
      store,
      verifier: mockVerifier,
      authTimeoutMs: 0,
      rateLimitMax: 3,
      rateLimitWindowMs: 10_000,
      now: () => now,
    });

    const sockA = new MockSocket();
    const sockB = new MockSocket();
    server.handleConnect(sockA);
    server.handleConnect(sockB);

    await server.handleRawMessage(sockA, JSON.stringify({ type: 'auth', token: 'token-alice', lordName: 'Lady Alice' }));
    await server.handleRawMessage(sockB, JSON.stringify({ type: 'auth', token: 'token-bob', lordName: 'Lord Bob' }));

    expect(sockA.sent[0]).toMatchObject({ type: 'welcome', userId: 'u-alice', lordName: 'Lady Alice' });
    expect(sockB.sent[0]).toMatchObject({ type: 'welcome', userId: 'u-bob', lordName: 'Lord Bob', onlineCount: 2 });

    // Bob's state includes Alice's castle on the map, but Alice's private resources are zeroed out.
    const bobStateMsg = sockB.sent.find((m) => (m as { type: string }).type === 'state') as { state: ReturnType<typeof projectStateForPlayer> };
    const aliceTownInBobView = bobStateMsg.state.towns.find((t) => t.name === 'Lady Alice');
    expect(aliceTownInBobView).toBeDefined();
    expect(aliceTownInBobView!.resources).toEqual({ food: 0, wood: 0, stone: 0, gold: 0 });
    expect(aliceTownInBobView!.troops).toEqual({});

    // Rate limit: 3 commands allowed in window, 4th rejected
    const sentBefore = sockA.sent.length;
    for (let i = 1; i <= 4; i++) {
      await server.handleRawMessage(sockA, JSON.stringify({
        type: 'command',
        id: 'r' + i,
        command: { type: 'rename_lord', name: 'Alice ' + i },
      }));
    }
    const acks = sockA.sent.slice(sentBefore).filter((m) => (m as { type: string }).type === 'ack') as { id: string; ok: boolean; error?: string }[];
    expect(acks.map((a) => a.ok)).toEqual([true, true, true, false]);
    expect(acks[3].error).toContain('Too many commands');

    // After window passes, commands work again
    now += 11_000;
    const limiter = new CommandRateLimiter(2, 5000, () => now);
    expect(limiter.allow()).toBe(true);
    expect(limiter.allow()).toBe(true);
    expect(limiter.allow()).toBe(false);
    now += 5001;
    expect(limiter.allow()).toBe(true);
  });

  it('persists snapshots and tops up nodes/monsters when config targets grow', async () => {
    // A fixed world seed gives this restart test a map with room to refill the removed entities.
    // Randomly generated worlds can start with a crowded home zone where node top-ups take the remaining space.
    const now = 1_700_000_000_000;
    const store = new MemoryStore();
    store.raw = serializeMultiplayerWorld(createMultiplayerWorld(7919, now));
    const server1 = await MultiplayerRealmServer.boot({
      store,
      verifier: mockVerifier,
      authTimeoutMs: 0,
      now: () => now,
    });
    const sockA = new MockSocket();
    server1.handleConnect(sockA);
    await server1.handleRawMessage(sockA, JSON.stringify({ type: 'auth', token: 'token-alice', lordName: 'Alice Persistent' }));
    await server1.handleRawMessage(sockA, JSON.stringify({ type: 'command', id: 'u1', command: { type: 'upgrade_building', building: 'farm' } }));
    await server1.saveSnapshot(true);

    // Simulate an older snapshot that had fewer nodes and monsters than current config
    const restored = deserializeMultiplayerWorld(store.raw!);
    const origNodes = restored.state.nodes.length;
    const origMonsters = restored.state.monsters.length;
    restored.state.nodes.splice(0, 6);
    restored.state.monsters.splice(0, 4);
    store.raw = serializeMultiplayerWorld(restored);

    const server2 = await MultiplayerRealmServer.boot({
      store,
      verifier: mockVerifier,
      authTimeoutMs: 0,
      now: () => now,
    });
    expect(server2.getWorld().players['u-alice']?.lordName).toBe('Alice Persistent');
    const after = server2.getWorld().state;
    expect(after.nodes.length).toBeGreaterThan(origNodes - 6);
    expect(after.monsters.length).toBeGreaterThan(origMonsters - 4);
    expect(after.nodes.length).toBe(origNodes);
    expect(after.monsters.length).toBe(origMonsters);
    const nodeIds = new Set(after.nodes.map((n) => n.id));
    const monsterIds = new Set(after.monsters.map((m) => m.id));
    expect(restored.state.nodes.every((n) => nodeIds.has(n.id))).toBe(true);
    expect(restored.state.monsters.every((m) => monsterIds.has(m.id))).toBe(true);

    // Running migrateMultiplayerWorld a second time is idempotent
    const second = migrateMultiplayerWorld(server2.getWorld(), now);
    expect(second.addedNodes).toBe(0);
    expect(second.addedMonsters).toBe(0);
  });
});

describe('Per-player chapters/quests and diplomacy feed routing', () => {
  it('keeps chapter and quest progress completely independent per human lord', () => {
    const world = createMultiplayerWorld(4242, 1_700_000_000_000);
    // Tick before anyone joins (host runs migrateChapters)
    tickMultiplayerWorld(world, 2);

    joinMultiplayerWorld(world, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(world, { userId: 'bob', lordName: 'Bob' });

    // Raise Alice's castle to Lv 3 (completes Chapter 1 'c1_castle' objective for Alice only)
    const aliceTown = world.state.towns.find((t) => t.id === world.players['alice'].townId)!;
    aliceTown.buildings.castle = 3;

    const viewA = projectStateForPlayer(world, 'alice');
    const viewB = projectStateForPlayer(world, 'bob');
    const chA = chapterViews(viewA)[0];
    const chB = chapterViews(viewB)[0];

    const doneObjA = chA.objectives.find((o) => o.done && !o.claimed);
    expect(doneObjA).toBeDefined();
    // Claim on Alice
    const claimRes = applyPlayerCommand(world, 'alice', { type: 'claim_chapter_objective', objectiveId: doneObjA!.id });
    expect(claimRes.ok).toBe(true);

    const viewA2 = projectStateForPlayer(world, 'alice');
    const viewB2 = projectStateForPlayer(world, 'bob');
    expect(viewA2.chapters?.claimed).toContain(doneObjA!.id);
    expect(viewB2.chapters?.claimed ?? []).not.toContain(doneObjA!.id);
    expect(chB.objectives.some((o) => o.claimed)).toBe(false);
  });

  it('routes realm-wide diplomacy entries to all humans and alliance entries to alliance co-members', () => {
    const world = createMultiplayerWorld(7777, 1_700_000_000_000);
    joinMultiplayerWorld(world, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(world, { userId: 'bob', lordName: 'Bob' });
    joinMultiplayerWorld(world, { userId: 'carol', lordName: 'Carol' });

    // Put Alice and Bob in the same alliance; Carol is separate
    world.alliances.push({
      id: 'mpa_test',
      name: 'Iron Vanguard',
      tag: 'IRON',
      leaderId: 'alice',
      members: ['alice', 'bob'],
      chat: [],
      createdAt: world.state.lastTick,
    });
    world.players['alice'].allianceId = 'mpa_test';
    world.players['bob'].allianceId = 'mpa_test';

    // Ensure diplomacy feed structures exist on all 3 players
    for (const id of ['alice', 'bob', 'carol']) {
      if (!world.players[id].alliance) {
        world.players[id].alliance = { founded: false, name: '', tag: '', members: [], embassyGarrison: [], playerAid: [], rallies: [], alerts: [], call: null, pacts: [], pactProposals: [], diplomacyFeed: [], alliedRallies: [] } as never;
      }
      world.players[id].alliance!.diplomacyFeed = [];
    }

    const t0 = world.state.lastTick;
    const prevIds = new Map<string, Set<string>>([
      ['alice', new Set()],
      ['bob', new Set()],
      ['carol', new Set()],
    ]);

    // Simulate a realm-wide coalition entry and an alliance-scoped pact entry added to Alice during a tick
    world.players['alice'].alliance!.diplomacyFeed!.unshift(
      { id: 'd_coalition', at: t0 + 1000, kind: 'coalition', text: 'Rival alliances formed a Defense Coalition against your alliance.' },
      { id: 'd_pact', at: t0 + 500, kind: 'pact', text: 'You sent a Non-Aggression Pact proposal to Silver Wolves.' },
    );

    routeDiplomacyFeeds(world, ['alice', 'bob', 'carol'], prevIds);

    // Bob (same alliance as Alice) receives BOTH entries with original wording
    const bobFeed = world.players['bob'].alliance!.diplomacyFeed!;
    expect(bobFeed.some((e) => e.id === 'd_coalition' && e.text.includes('your alliance'))).toBe(true);
    expect(bobFeed.some((e) => e.id === 'd_pact')).toBe(true);

    // Carol (different alliance) receives ONLY the realm-wide coalition entry, with "your alliance" rewritten to Alice's alliance
    const carolFeed = world.players['carol'].alliance!.diplomacyFeed!;
    expect(carolFeed.some((e) => e.id === 'd_coalition' && e.text.includes('[IRON] Iron Vanguard'))).toBe(true);
    expect(carolFeed.some((e) => e.id === 'd_pact')).toBe(false);

    // Verify removeMultiplayerPlayer cleans up cleanly
    expect(removeMultiplayerPlayer(world, 'carol')).toBe(true);
    expect(world.players['carol']).toBeUndefined();
    expect(world.state.towns.some((t) => t.name === 'Carol')).toBe(false);
    void pushFeed;
  });
});
