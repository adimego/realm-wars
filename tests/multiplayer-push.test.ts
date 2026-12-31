import { zoneAt } from '../src/game/sim/kingdom';
import { describe, it, expect } from 'vitest';
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown, removeMultiplayerPlayer, type MultiplayerWorld,
} from '../src/game/sim/multiplayer';
import type { March } from '../src/game/sim/types';
import { PushDetector, subscribePush, setPushPreference, unsubscribePush, PUSH_COOLDOWNS_MS, type PushPayload } from '../src/game/sim/pushNotifications';
import { allowedPushEndpoint, PUSH_MAX_DEVICES, recordPushEvent } from '../src/game/sim/pushShared';
import { parseClientMessage, validatePlayerCommand } from '../server/protocol';
import { MultiplayerRealmServer, type ClientSocket } from '../server/handler';
import { pushOptionsFromEnv } from '../server/push';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
let base: string | null = null;
function realm(): MultiplayerWorld {
  if (!base) {
    const w = createMultiplayerWorld(42, T0);
    for (const id of ['alice', 'bob', 'carol']) joinMultiplayerWorld(w, { userId: id, lordName: id[0].toUpperCase() + id.slice(1) });
    w.state.marches = [];
    base = serializeMultiplayerWorld(w);
  }
  return deserializeMultiplayerWorld(base);
}
function sub(name: string, host = 'fcm.googleapis.com') {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { endpoint: 'https://' + host + '/send/secret-' + name, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
}
const town = (w: MultiplayerWorld, id: string) => humanTown(w, id)!;
let seq = 0;
function attack(w: MultiplayerWorld, victim: string, opts: { attacker?: string; count?: number; kind?: March['kind'] } = {}): March {
  const t = town(w, victim);
  const bot = w.state.bots[0];
  const owner = opts.attacker ? w.players[opts.attacker].ownerKey : bot.id;
  const from = w.state.towns.find((x) => x.owner === owner)!;
  // Notification tests use a legal same-zone attack.
  if (zoneAt(from.x, from.y) !== zoneAt(t.x, t.y)) {
    if (!opts.attacker) { t.x = from.x; t.y = from.y; }
    else { from.x = t.x; from.y = t.y; }
  }
  const m: March = {
    id: 'push-test-' + (++seq), owner, kind: opts.kind ?? 'attack', phase: 'outbound', fromTownId: from.id,
    targetId: t.id, targetType: 'town', sx: from.x, sy: from.y, tx: t.x, ty: t.y,
    departAt: w.state.lastTick, arriveAt: w.state.lastTick + 120_000,
    troops: { militia: opts.count ?? 73 }, heroId: null, cargo: { food: 0, wood: 0, stone: 0, gold: 0 },
    gatherStartAt: null, gatherDoneAt: null, label: 'Attack',
  };
  m.tx = t.x; m.ty = t.y;
  w.state.marches.push(m);
  return m;
}
function build(w: MultiplayerWorld, id: string) {
  const t = town(w, id);
  t.buildQueue = [{ building: 'farm', toLevel: (t.buildings.farm ?? 0) + 1, startedAt: w.state.lastTick, endsAt: w.state.lastTick + 1000 }];
}
function setup(ids = ['alice', 'bob', 'carol']) {
  const w = realm();
  for (const id of ids) expect(subscribePush(w, id, sub(id), T0)).toBeNull();
  const d = new PushDetector(w);
  let now = T0;
  const collect = (active: string[] = []) => d.collect(now, (id) => active.includes(id));
  const step = (sec = 2) => { now += sec * 1000; tickMultiplayerWorld(w, sec); };
  return { w, d, collect, step, advance: (ms: number) => { now += ms; } };
}
const text = (xs: { payload: PushPayload }[]) => xs.map((x) => x.payload.title + ' ' + x.payload.body).join('\n');

describe('multiplayer push notifications', () => {
  it('notifies every subscribed human when buildings finish and bots attack, including non-first players', () => {
    const { w, collect, step } = setup();
    for (const id of ['alice', 'bob', 'carol']) {
      build(w, id);
      town(w, id).troops = { militia: 1000 };
      attack(w, id, { count: 1 });
    }
    const botTown = w.state.towns.find((t) => t.owner === w.state.bots[1].id)!;
    botTown.buildQueue = [{ building: 'farm', toLevel: 2, startedAt: w.state.lastTick, endsAt: w.state.lastTick + 1000 }];

    const incoming = collect();
    expect(incoming.map((n) => n.userId).sort()).toEqual(['alice', 'bob', 'carol']);
    expect(incoming.every((n) => n.payload.category === 'attacks')).toBe(true);
    expect(collect()).toEqual([]);

    for (const m of w.state.marches) if (m.id.startsWith('push-test-')) m.arriveAt = w.state.lastTick + 2000;
    step(3);
    const done = collect();
    for (const id of ['alice', 'bob', 'carol']) {
      const mine = done.filter((n) => n.userId === id);
      expect(mine.filter((n) => n.payload.category === 'buildings')).toHaveLength(1);
      expect(mine.find((n) => n.payload.category === 'buildings')!.payload.body).toContain('Farm');
      expect(mine.find((n) => n.payload.category === 'attacks')!.payload.title).toContain('Your castle held');
    }
    expect(done).toHaveLength(6);
    expect(collect()).toEqual([]);
  });

  it('reports a successful human attack to the defender only', () => {
    const { w, collect, step } = setup(['alice', 'carol']);
    town(w, 'carol').troops = {};
    town(w, 'carol').buildings.watchtower = 25;
    const m = attack(w, 'carol', { attacker: 'alice', count: 5000 });
    const first = collect();
    expect(first).toHaveLength(1);
    expect(first[0].userId).toBe('carol');
    expect(first[0].payload.body).toContain('From Alice.');
    m.arriveAt = w.state.lastTick + 1000;
    step(2);
    const result = collect();
    expect(result).toHaveLength(1);
    expect(result[0].userId).toBe('carol');
    expect(result[0].payload.title).toContain('plundered');
    expect(result[0].payload.body).toContain('From Alice.');
  });

  it('limits attack details to the defender’s Watchtower intel', () => {
    for (const level of [0, 1, 4, 5, 9, 10, 20, 25]) {
      const { w, collect } = setup(['carol']);
      town(w, 'carol').buildings.watchtower = level;
      attack(w, 'carol', { attacker: 'bob', count: 287 });
      const out = collect();
      expect(out).toHaveLength(1);
      const body = out[0].payload.body;
      if (level < 5) expect(body).not.toContain('Bob'); else expect(body).toContain('From Bob.');
      if (level < 10) expect(body).not.toMatch(/force|troops/i);
      else if (level < 20) expect(body).toContain('Medium force');
      else if (level < 25) {
        expect(body).toContain('About 300 troops');
        expect(body).not.toContain('287');
      } else expect(body).toContain('287 troops');
      expect(JSON.stringify(out)).not.toContain(w.players.bob.ownerKey);
    }
  });

  it('notifies a non-first player who is scouted, without revealing the scouter too early', () => {
    for (const level of [4, 5]) {
      const { w, collect, step } = setup(['carol']);
      town(w, 'bob').troops = { militia: 10, scoutRider: 3 };
      town(w, 'carol').buildings.watchtower = level;
      town(w, 'bob').x = town(w, 'carol').x; town(w, 'bob').y = town(w, 'carol').y;
      expect(applyPlayerCommand(w, 'bob', { type: 'send_scout', targetId: town(w, 'carol').id })).toEqual({ ok: true });
      expect(collect()).toEqual([]);
      const m = w.state.marches.find((x) => x.kind === 'scout')!;
      m.arriveAt = w.state.lastTick + 1000;
      step(2);
      const out = collect();
      expect(out).toHaveLength(1);
      expect(out[0].userId).toBe('carol');
      expect(out[0].payload.category).toBe('scouting');
      if (level < 5) {
        expect(out[0].payload.body).toContain('unknown scout');
        expect(text(out)).not.toContain('Bob');
      } else expect(out[0].payload.body).toContain('Bob');
    }
  });

  it('respects preferences and active connections, and sends only a generic test while connected', async () => {
    const { w, collect, step, advance } = setup(['alice', 'bob']);
    expect(setPushPreference(w, 'alice', 'buildings', false)).toBeNull();
    build(w, 'alice'); build(w, 'bob');
    attack(w, 'bob');
    step(2);
    expect(collect(['bob'])).toEqual([]);
    expect(collect()).toEqual([]); // suppressed events are not delivered later
    expect(collect()).toEqual([]);

    advance(PUSH_COOLDOWNS_MS.buildings);
    build(w, 'alice'); build(w, 'bob');
    step(2);
    expect(collect().map((n) => [n.userId, n.payload.category])).toEqual([['bob', 'buildings']]);

    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(restored.push!.alice.preferences).toEqual({ alliedRallies: true, allyAttacks: true, structures: true, attacks: true, scouting: true, buildings: false });
  });

  it('is opt-in, deduplicates across restarts, aggregates simultaneous events and throttles repeats', () => {
    const w = realm();
    const d = new PushDetector(w);
    attack(w, 'alice');
    expect(d.collect(T0, () => false)).toEqual([]);
    expect(w.push).toBeUndefined();
    expect(subscribePush(w, 'alice', sub('alice'), T0)).toBeNull();
    // An attack that began before opting in is not replayed.
    expect(d.collect(T0, () => false)).toEqual([]);

    attack(w, 'alice'); attack(w, 'alice');
    const first = d.collect(T0 + 1000, () => false);
    expect(first).toHaveLength(1);
    expect(first[0].payload.body).toContain('2 enemy armies');
    attack(w, 'alice');
    expect(d.collect(T0 + 2000, () => false)).toEqual([]);
    d.stop();

    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(restored.push).toEqual(w.push);
    const d2 = new PushDetector(restored);
    expect(d2.collect(T0 + 120_000, () => false)).toEqual([]);
    recordPushEvent(restored.state, { type: 'scouting', owner: restored.players.alice.ownerKey, id: 's1', scouter: restored.players.bob.ownerKey, at: T0 });
    recordPushEvent(restored.state, { type: 'scouting', owner: restored.players.alice.ownerKey, id: 's1', scouter: restored.players.bob.ownerKey, at: T0 });
    expect(d2.collect(T0 + 120_000, () => false)).toHaveLength(1);
  });

  it('validates endpoints and keys and limits devices per player', () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) expect(allowedPushEndpoint(ok)).toBe(true);
    for (const bad of [
      'http://fcm.googleapis.com/abc', 'https://localhost/abc', 'https://127.0.0.1/abc',
      'https://169.254.169.254/latest', 'https://[::1]/abc', 'https://example.com/abc',
      'https://fcm.googleapis.com.evil.com/abc', 'https://evilnotify.windows.com/abc',
      'https://user:pass@fcm.googleapis.com/abc', 'https://fcm.googleapis.com:8443/abc',
      'https://fcm.googleapis.com\\@127.0.0.1/abc', ' https://fcm.googleapis.com/abc',
      'https://fcm.googleapis.com/a b', 'file:///etc/passwd', null,
    ]) {
      expect(allowedPushEndpoint(bad)).toBe(false);
      const s = sub('bad');
      expect(validatePlayerCommand({ type: 'push_subscribe', subscription: { ...s, endpoint: bad } }).ok).toBe(false);
    }
    const s = sub('good');
    expect(validatePlayerCommand({ type: 'push_subscribe', subscription: s }).ok).toBe(true);
    expect(validatePlayerCommand({ type: 'push_subscribe', subscription: { ...s, keys: { p256dh: 'bad', auth: 'bad' } } }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'push_preferences', category: '__proto__', enabled: true }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'push_preferences', category: 'attacks', enabled: 'yes' }).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'presence', visible: 'no' })).ok).toBe(false);

    const w = realm();
    expect(subscribePush(w, 'alice', s, T0)).toBeNull();
    expect(subscribePush(w, 'alice', s, T0)).toBeNull();
    expect(w.push!.alice.devices).toHaveLength(1);
    for (let i = 1; i < PUSH_MAX_DEVICES; i++) expect(subscribePush(w, 'alice', sub('d' + i), T0)).toBeNull();
    expect(subscribePush(w, 'alice', sub('extra'), T0)).toContain('up to');
    expect(subscribePush(w, 'bob', s, T0)).toBeNull();
    expect(w.push!.alice.devices.some((d) => d.endpoint === s.endpoint)).toBe(false);
    unsubscribePush(w, 'bob', s.endpoint);
    expect(w.push!.bob.devices).toHaveLength(0);
    removeMultiplayerPlayer(w, 'alice');
    expect(w.push!.alice).toBeUndefined();
  });
});

class Socket implements ClientSocket {
  readyState = 1;
  sent: any[] = [];
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
}

async function flush() { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); }

describe('push server integration', () => {
  async function serverSetup(enabled = true) {
    let now = T0;
    const w = realm();
    let raw = serializeMultiplayerWorld(w);
    const store = {
      loadWorld: async () => deserializeMultiplayerWorld(raw),
      saveWorld: async (world: MultiplayerWorld) => { raw = serializeMultiplayerWorld(world); },
    };
    const sent: { endpoint: string; payload: PushPayload }[] = [];
    const logs: string[] = [];
    const failures = new Map<string, number>();
    const vapid = generateVAPIDKeys();
    const opts = () => ({
      store, verifier: { verifyToken: async (token: string) => ({ userId: token, email: token + '@example.com' }) },
      authTimeoutMs: 0, now: () => now, log: (m: string) => { logs.push(m); },
      rateLimitMax: 100,
      push: pushOptionsFromEnv(enabled ? { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey } : {}),
    });
    const o = opts();
    if (o.push) o.push.sender = async (s, payload) => {
      const status = failures.get(s.endpoint);
      if (status) throw Object.assign(new Error('failed ' + s.endpoint), { statusCode: status });
      sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) as PushPayload });
    };
    const server = await MultiplayerRealmServer.boot(o);
    const connect = async (id: string) => {
      const sock = new Socket();
      server.handleConnect(sock);
      await server.handleRawMessage(sock, JSON.stringify({ type: 'auth', token: id }));
      return sock;
    };
    let id = 0;
    const command = async (sock: Socket, command: unknown) => {
      const cid = 'c' + (++id);
      await server.handleRawMessage(sock, JSON.stringify({ type: 'command', id: cid, command }));
      return sock.sent.find((m) => m.type === 'ack' && m.id === cid);
    };
    const tick = async (sec = 1) => { now += sec * 1000; server.stepTick(); await flush(); };
    return { server, sent, logs, failures, connect, command, tick, store, vapid };
  }

  it('delivers to multiple devices, skips visible players, removes dead subscriptions and never exposes subscriptions', async () => {
    const x = await serverSetup();
    const alice = await x.connect('alice');
    const bob = await x.connect('bob');
    const a1 = sub('alice1'), a2 = sub('alice2'), b1 = sub('bob1');
    expect(x.server.getHealth().pushEnabled).toBe(true);
    await x.command(alice, { type: 'push_subscribe', subscription: { ...a1, endpoint: 'https://127.0.0.1/private' } });
    expect(alice.sent.at(-1)).toMatchObject({ type: 'error', code: 'BAD_MESSAGE' });
    expect(x.server.getWorld().push?.alice).toBeUndefined();
    expect((await x.command(alice, { type: 'push_subscribe', subscription: a1 })).ok).toBe(true);
    expect((await x.command(alice, { type: 'push_subscribe', subscription: a2 })).ok).toBe(true);
    expect((await x.command(bob, { type: 'push_subscribe', subscription: b1 })).ok).toBe(true);
    expect((await x.command(alice, { type: 'push_preferences', category: 'scouting', enabled: false })).ok).toBe(true);

    expect((await x.command(alice, { type: 'push_test' })).ok).toBe(true);
    expect(x.sent.map((s) => s.payload.category)).toEqual(['test', 'test']);
    expect((await x.command(alice, { type: 'push_test' })).ok).toBe(false);
    x.sent.length = 0;

    const w = x.server.getWorld();
    attack(w, 'alice');
    await x.tick();
    expect(x.sent).toHaveLength(0);

    await x.server.handleRawMessage(alice, JSON.stringify({ type: 'presence', visible: false }));
    x.failures.set(a2.endpoint, 410);
    attack(w, 'alice');
    x.server.handleDisconnect(bob);
    build(w, 'bob');
    x.failures.set(b1.endpoint, 500);
    await x.tick(2);
    expect(x.sent).toHaveLength(1);
    expect(x.sent[0].endpoint).toBe(a1.endpoint);
    expect(w.push!.alice.devices.map((d) => d.endpoint)).toEqual([a1.endpoint]);
    expect(w.push!.bob.devices).toHaveLength(1);

    x.failures.set(a1.endpoint, 404);
    build(w, 'alice');
    await x.tick(2);
    expect(w.push!.alice.devices).toHaveLength(0);

    const outgoing = JSON.stringify([...alice.sent, ...bob.sent, x.server.getHealth(), x.logs,
      projectStateForPlayer(w, 'alice'), projectStateForPlayer(w, 'bob')]);
    for (const secret of [a1.endpoint, a2.endpoint, b1.endpoint, a1.keys.auth, a1.keys.p256dh, b1.keys.auth, x.vapid.privateKey]) {
      expect(outgoing).not.toContain(secret);
    }
    const state = [...alice.sent].reverse().find((m) => m.type === 'state');
    expect(state.push.preferences.scouting).toBe(false);
    expect(state.push.publicKey).toBe(x.vapid.publicKey);

    await x.server.saveSnapshot(true);
    const saved = (await x.store.loadWorld())!;
    expect(saved.push!.bob.devices[0].endpoint).toBe(b1.endpoint);
    expect(saved.push!.alice.preferences.scouting).toBe(false);
    const bobAgain = await x.connect('bob');
    expect((await x.command(bobAgain, { type: 'push_unsubscribe_all' })).ok).toBe(true);
    expect(w.push!.bob.devices).toHaveLength(0);
  });

  it('does not replay events that happened while the server was down or before a restart', async () => {
    const x = await serverSetup();
    const bob = await x.connect('bob');
    await x.command(bob, { type: 'push_subscribe', subscription: sub('bob') });
    x.server.handleDisconnect(bob);
    const w = x.server.getWorld();
    attack(w, 'bob');
    await x.tick();
    expect(x.sent).toHaveLength(1);
    build(w, 'bob');
    await x.server.saveSnapshot(true);

    let now = T0 + 10_000;
    const sent: string[] = [];
    const restarted = await MultiplayerRealmServer.boot({
      store: x.store, verifier: { verifyToken: async () => null }, authTimeoutMs: 0, now: () => now,
      push: { ...x.vapid, sender: async (_s, payload) => { sent.push(payload); } },
    });
    now += 1000;
    restarted.stepTick();
    await flush();
    expect(sent).toEqual([]);
    expect(restarted.getWorld().push!.bob.devices).toHaveLength(1);
  });

  it('runs normally with push disabled when VAPID keys are missing or invalid', async () => {
    expect(pushOptionsFromEnv({})).toBeUndefined();
    expect(pushOptionsFromEnv({ VAPID_PUBLIC_KEY: 'bad', VAPID_PRIVATE_KEY: 'bad' })).toBeUndefined();
    const x = await serverSetup(false);
    expect(x.server.getHealth().pushEnabled).toBe(false);
    const bob = await x.connect('bob');
    expect((await x.command(bob, { type: 'push_subscribe', subscription: sub('bob') })).ok).toBe(false);
    await x.tick();
    expect(x.sent).toEqual([]);
  });

  it('creates standard encrypted VAPID requests', () => {
    const vapid = generateVAPIDKeys();
    const req = generateRequestDetails(sub('crypto'), JSON.stringify({ title: 'Realm Wars' }), {
      vapidDetails: { subject: 'https://adimego.github.io/realm-wars/', ...vapid }, TTL: 3600,
    });
    expect(req.headers.Authorization ?? req.headers.authorization).toMatch(/^vapid /i);
    expect(Buffer.from(req.body).toString()).not.toContain('Realm Wars');
  });
});

describe('installable site and service worker', () => {
  it('uses the GitHub Pages scope, installs, and handles notification clicks without caching', async () => {
    const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
    expect(manifest.start_url).toBe('/realm-wars/');
    expect(manifest.scope).toBe('/realm-wars/');
    for (const [file, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]] as const) {
      const png = readFileSync('public/' + file);
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('/realm-wars/manifest.webmanifest');

    const handlers: Record<string, (e: unknown) => void> = {};
    const actions: string[] = [];
    let windows: unknown[] = [];
    const self = {
      location: { origin: 'https://adimego.github.io' },
      addEventListener: (type: string, fn: (e: unknown) => void) => { handlers[type] = fn; },
      registration: { showNotification: async (title: string) => { actions.push('show:' + title); } },
      clients: {
        matchAll: async () => windows,
        openWindow: async (url: string) => { actions.push('open:' + url); },
      },
    };
    vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, URL });
    expect(Object.keys(handlers).sort()).toEqual(['activate', 'install', 'notificationclick', 'push']);
    const pending: Promise<unknown>[] = [];
    const waitUntil = (p: Promise<unknown>) => { pending.push(p); };
    handlers.push({ waitUntil, data: { json: () => ({ title: 'Attack', body: 'Incoming' }) } });
    const click = () => handlers.notificationclick({ waitUntil, notification: { close() {} } });
    windows = [{ url: 'https://adimego.github.io/other/', focused: true, focus: async () => { actions.push('wrong'); } }];
    click();
    await Promise.all(pending);
    windows = [{ url: 'https://adimego.github.io/realm-wars/', focused: false, focus: async () => { actions.push('focus'); } }];
    click();
    await Promise.all(pending);
    expect(actions).toEqual(['show:Attack', 'open:https://adimego.github.io/realm-wars/', 'focus']);
  });
});
