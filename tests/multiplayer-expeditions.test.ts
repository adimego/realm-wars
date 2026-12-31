import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld, humanTown,
  type MultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { validatePlayerCommand } from '../server/protocol';
import { MultiplayerRealmServer, type ClientSocket } from '../server/handler';
import type { TokenVerifier, WorldStore } from '../server/store';
import { EXPEDITIONS, startExpedition, expeditionState } from '../src/game/sim/expeditions';
import { heroBusy, newGame, playerTown } from '../src/game/sim/engine';
import { unreadReports } from '../src/game/sim/reports';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const MIN = 60_000;
let base: string | null = null;

function realm(): MultiplayerWorld {
  if (base) return deserializeMultiplayerWorld(base);
  const w = createMultiplayerWorld(42, T0);
  for (const id of ['alice', 'bob', 'carol']) {
    joinMultiplayerWorld(w, { userId: id, lordName: id });
    const t = humanTown(w, id)!;
    t.buildings.tavern = 1;
    t.buildings.hospital = 5;
    t.troops = { militia: 1000, spearman: 500, scoutRider: 3 };
  }
  base = serializeMultiplayerWorld(w);
  return w;
}

const go = (extra: Record<string, unknown> = {}) =>
  ({ type: 'start_expedition', stage: 1, heroId: 'warrior', troops: { militia: 400, spearman: 200 }, ...extra }) as PlayerCommand;
const send = (w: MultiplayerWorld, id: string, c: PlayerCommand = go()) => applyPlayerCommand(w, id, c);
const advanceTo = (w: MultiplayerWorld, at: number) => tickMultiplayerWorld(w, (at - w.state.lastTick) / 1000);
const results = (w: MultiplayerWorld, id: string) =>
  projectStateForPlayer(w, id).reports.filter((r) => /^Expedition (Victory|Defeat)/.test(r.title));

class Sock implements ClientSocket {
  readyState = 1;
  sent: Record<string, any>[] = [];
  send(data: string): void { this.sent.push(JSON.parse(data)); }
  close(): void { this.readyState = 3; }
}

describe('multiplayer Hero Expeditions', () => {
  it('resolves a non-first offline player on the server after a restart, privately and only once', async () => {
    let now = T0;
    let raw = serializeMultiplayerWorld(realm());
    const store: WorldStore = {
      async loadWorld() { return deserializeMultiplayerWorld(raw); },
      async saveWorld(world) { raw = serializeMultiplayerWorld(world); },
    };
    const verifier: TokenVerifier = {
      async verifyToken(token) {
        return token === 'alice' || token === 'bob' ? { userId: token, email: token + '@example.com' } : null;
      },
    };
    const server = await MultiplayerRealmServer.boot({ store, verifier, authTimeoutMs: 0, now: () => now });
    const bob = new Sock();
    server.handleConnect(bob);
    await server.handleRawMessage(bob, JSON.stringify({ type: 'auth', token: 'bob' }));
    const w = server.getWorld();
    const before = { materials: w.players.bob.materials, medals: w.players.bob.medals, speedups: w.players.bob.speedups };
    const alice = structuredClone(w.players.alice);

    await server.handleRawMessage(bob, JSON.stringify({ type: 'command', id: '1', command: go() }));
    expect(bob.sent).toContainEqual(expect.objectContaining({ type: 'ack', id: '1', ok: true }));
    expect(humanTown(w, 'bob')!.troops.militia).toBe(600);
    const end = now + EXPEDITIONS[0].minutes * MIN;
    expect(w.players.bob.city?.expedition?.active?.endsAt).toBe(end);

    expect(projectStateForPlayer(w, 'bob').city?.expedition?.active?.heroId).toBe('warrior');
    expect(projectStateForPlayer(w, 'alice').city?.expedition?.active ?? null).toBeNull();
    expect(projectStateForPlayer(w, 'alice').reports.some((r) => r.title.startsWith('Expedition'))).toBe(false);

    server.handleDisconnect(bob);
    await server.saveSnapshot(true);
    const restarted = await MultiplayerRealmServer.boot({ store, verifier, authTimeoutMs: 0, now: () => now });
    const w2 = restarted.getWorld();
    for (let i = 0; i < 7; i++) {
      now += 30_000;
      restarted.stepTick();
      if (now < end) expect(results(w2, 'bob')).toHaveLength(0);
      else expect(results(w2, 'bob')).toHaveLength(1);
    }

    const b = w2.players.bob;
    const st = EXPEDITIONS[0];
    expect(b.city?.expedition?.active).toBeNull();
    expect(b.city?.expedition?.cleared).toBe(1);
    expect(b.materials).toBe(before.materials + st.materials);
    expect(b.medals).toBe(before.medals + st.medals);
    expect(b.speedups).toBe(before.speedups + st.speedups);
    const hero = b.heroes.find((h) => h.id === 'warrior')!;
    expect(hero.xp > 0 || hero.level > 1).toBe(true);
    const rep = results(w2, 'bob')[0];
    expect(rep.at).toBe(end);
    expect(rep.title).toMatch(/^Expedition Victory/);
    expect(unreadReports(projectStateForPlayer(w2, 'bob')).some((r) => r.id === rep.id)).toBe(true);
    expect(projectStateForPlayer(w2, 'alice').reports.some((r) => r.title.startsWith('Expedition'))).toBe(false);
    expect(w2.players.alice.materials).toBe(alice.materials);
    expect(w2.players.alice.heroes).toEqual(alice.heroes);
    expect(heroBusy(w2.state, b.ownerKey, 'warrior')).toBe(false);

    b.city!.expedition!.repeatReadyAt[0] = w2.state.lastTick + MIN;
    expect(send(w2, 'bob')).toEqual({ ok: false, error: 'This stage can be repeated later.' });
    expect(send(w2, 'bob', go({ stage: 2 }))).toEqual({ ok: true });
  // This integration test boots and migrates the full world twice, which is slow on CI.
  }, 60_000);

  it('pays each player separately when expeditions finish at the same time', () => {
    const w = realm();
    for (const id of ['alice', 'bob']) expect(send(w, id)).toEqual({ ok: true });
    expect(send(w, 'carol', go({ troops: { militia: 1 } }))).toEqual({ ok: true });
    const mats = Object.fromEntries(Object.keys(w.players).map((id) => [id, w.players[id].materials]));
    const gold = humanTown(w, 'bob')!.resources.gold;
    advanceTo(w, T0 + 20 * MIN);
    for (const id of ['alice', 'bob']) {
      expect(w.players[id].city?.expedition?.cleared).toBe(1);
      expect(w.players[id].materials).toBe(mats[id] + EXPEDITIONS[0].materials);
      expect(results(w, id)).toHaveLength(1);
      expect(results(w, id)[0].at).toBe(T0 + 2 * MIN);
    }
    expect(results(w, 'carol')[0].title).toMatch(/^Expedition Defeat/);
    expect(w.players.carol.materials).toBe(mats.carol);
    expect(w.players.carol.city?.expedition?.cleared).toBe(0);
    expect(humanTown(w, 'bob')!.resources.gold).toBeGreaterThanOrEqual(gold + EXPEDITIONS[0].reward.gold!);
    expect(w.bound ?? null).toBeNull();
  });

  it('rejects malformed, unowned and unavailable selections without changing the player', () => {
    const w = realm();
    const malformed = [
      go({ stage: 0 }), go({ stage: 21 }), go({ stage: 1.5 }), go({ stage: '1' }),
      go({ heroId: null }), go({ heroId: 'nobody' }), go({ heroId: '__proto__' }),
      go({ troops: null }), go({ troops: [] }), go({ troops: {} }),
      go({ troops: { dragon: 1 } }), go({ troops: { militia: 0 } }), go({ troops: { militia: -1 } }),
      go({ troops: { militia: 1.5 } }), go({ troops: { militia: '10' } }), go({ troops: { militia: Infinity } }),
    ];
    const snapshot = () => structuredClone({
      troops: humanTown(w, 'bob')!.troops, heroes: w.players.bob.heroes, reports: w.players.bob.reports,
      active: w.players.bob.city?.expedition?.active ?? null, cleared: w.players.bob.city?.expedition?.cleared ?? 0,
    });
    const initial = snapshot();
    for (const c of malformed) {
      expect(validatePlayerCommand(c).ok).toBe(false);
      expect(send(w, 'bob', c).ok).toBe(false);
    }
    for (const c of [go({ troops: { militia: 1001 } }), go({ troops: { cavalry: 1 } }), go({ heroId: 'paladin' }), go({ stage: 2 })]) {
      expect(send(w, 'bob', c).ok).toBe(false);
    }
    expect(snapshot()).toEqual(initial);
    expect(validatePlayerCommand(go())).toEqual({ ok: true, command: go() });

    humanTown(w, 'carol')!.buildings.tavern = 0;
    expect(send(w, 'carol')).toMatchObject({ ok: false });
    humanTown(w, 'carol')!.buildings.heroMonument = 1;
    expect(send(w, 'carol')).toMatchObject({ ok: false });
    humanTown(w, 'carol')!.buildings.tavern = 1;
    expect(send(w, 'carol')).toEqual({ ok: true });
  });

  it('keeps each player’s heroes busy until they return', () => {
    const w = realm();
    expect(send(w, 'bob')).toEqual({ ok: true });
    expect(heroBusy(projectStateForPlayer(w, 'bob'), 'player', 'warrior')).toBe(true);
    expect(heroBusy(w.state, w.players.bob.ownerKey, 'warrior')).toBe(true);
    expect(heroBusy(projectStateForPlayer(w, 'alice'), 'player', 'warrior')).toBe(false);
    humanTown(w, 'alice')!.x = humanTown(w, 'bob')!.x; humanTown(w, 'alice')!.y = humanTown(w, 'bob')!.y;
    const march = send(w, 'bob', { type: 'send_march', kind: 'attack', targetId: w.players.alice.townId, troops: { militia: 10 }, heroId: 'warrior' });
    expect(march).toEqual({ ok: false, error: 'That hero is already marching.' });
    w.players.bob.heroes.find((h) => h.id === 'ranger')!.unlocked = true;
    expect(send(w, 'bob', go({ heroId: 'ranger' }))).toEqual({ ok: false, error: 'An expedition is already underway.' });

    const c = humanTown(w, 'carol')!;
    w.state.marches.push({
      id: 'test-carol-march', owner: c.owner, kind: 'hunt', phase: 'returning', fromTownId: c.id, targetId: c.id,
      targetType: 'town', sx: c.x, sy: c.y, tx: c.x, ty: c.y, departAt: T0, arriveAt: T0 + 10 * MIN,
      troops: { militia: 10 }, heroId: 'warrior', cargo: { food: 0, wood: 0, stone: 0, gold: 0 },
      gatherStartAt: null, gatherDoneAt: null, label: 'Returning',
    });
    expect(send(w, 'carol')).toEqual({ ok: false, error: 'That hero is busy.' });
    advanceTo(w, T0 + 2 * MIN);
    expect(heroBusy(projectStateForPlayer(w, 'bob'), 'player', 'warrior')).toBe(false);
  });

  it('supports legacy saves and preserves migrated trial progress', () => {
    const w = realm();
    delete w.players.bob.city;
    expect(w.players.carol.city).toBeDefined();
    delete w.players.carol.city!.expedition;
    w.players.carol.city!.trialsCleared = 2;
    const loaded = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(loaded, T0);
    expect(send(loaded, 'bob')).toEqual({ ok: true });
    expect(send(loaded, 'carol', go({ stage: 3 }))).toEqual({ ok: true });
    expect(loaded.players.carol.city?.expedition?.cleared).toBe(2);
  });

  it('leaves Solo expeditions timed as before', () => {
    const s = newGame(T0, 3);
    playerTown(s).buildings.tavern = 1;
    playerTown(s).troops = { militia: 400 };
    expect(startExpedition(s, 1, 'warrior', { militia: 400 }, T0)).toBeNull();
    expect(expeditionState(s).active?.endsAt).toBe(T0 + 2 * MIN);
  });
});
