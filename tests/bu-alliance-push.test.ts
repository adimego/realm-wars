import { describe, it, expect, vi } from 'vitest';

vi.mock('web-push', async (original) => {
  const actual = await original<typeof import('web-push')>();
  return { ...actual, sendNotification: vi.fn(async () => ({ statusCode: 201, body: '', headers: {} })) };
});
import { createECDH, randomBytes } from 'node:crypto';
import * as webpush from 'web-push';
import { territoryState, previewStructure } from '../src/game/sim/territory';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, humanTown,
  projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, type MultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { warAlerts } from '../src/game/sim/allianceWarAlerts';
import { multiplayerWarAlerts } from '../src/game/sim/pushAllianceView';
import type { March } from '../src/game/sim/types';
import type { Rally } from '../src/game/sim/allianceTypes';
import type { PushCategory } from '../src/game/sim/pushShared';
import { PushDetector, subscribePush, setPushPreference, type PushPayload } from '../src/game/sim/pushNotifications';
import { MultiplayerRealmServer, type ClientSocket } from '../server/handler';
import { pushOptionsFromEnv } from '../server/push';
import { validatePlayerCommand } from '../server/protocol';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
let base: string | null = null;
function world(): MultiplayerWorld {
  if (!base) {
    const w = createMultiplayerWorld(42, T0);
    for (const id of ['leader', 'member', 'third', 'enemy']) {
      joinMultiplayerWorld(w, { userId: id, lordName: id[0].toUpperCase() + id.slice(1) });
      const t = humanTown(w, id)!;
      t.buildings.castle = 5; t.buildings.embassy = 3; t.buildings.watchtower = 15;
      w.players[id].tutorial.active = false;
    }
    expect(applyPlayerCommand(w, 'leader', { type: 'create_alliance', name: 'Band', tag: 'BND' }).ok).toBe(true);
    for (const id of ['member', 'third']) {
      expect(applyPlayerCommand(w, id, { type: 'join_alliance', allianceId: w.players.leader.allianceId! }).ok).toBe(true);
    }
    w.state.marches = [];
    base = serializeMultiplayerWorld(w);
  }
  return deserializeMultiplayerWorld(base);
}
function sub(name: string) {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { endpoint: 'https://fcm.googleapis.com/send/' + name, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
}
function attack(w: MultiplayerWorld, target: { id: string; x: number; y: number }, targetType: March['targetType'] = 'town', extra: Partial<March> = {}): March {
  const owner = w.players.enemy.ownerKey;
  const from = humanTown(w, 'enemy')!;
  const m: March = {
    id: 'alliance-push-' + w.state.nextId++, owner, kind: 'attack', phase: 'outbound', fromTownId: from.id,
    targetId: target.id, targetType, sx: from.x, sy: from.y, tx: target.x, ty: target.y,
    departAt: w.state.lastTick, arriveAt: w.state.lastTick + 3_600_000,
    troops: { militia: 20 }, heroId: null, cargo: { food: 0, wood: 0, stone: 0, gold: 0 },
    gatherStartAt: null, gatherDoneAt: null, label: '', ...extra,
  };
  w.state.marches.push(m);
  return m;
}
function rally(w: MultiplayerWorld, leader = 'leader'): Rally {
  const r: Rally = {
    id: 'push-rally-' + w.state.nextId++, targetId: w.players.enemy.townId, targetType: 'town', prepMin: 2,
    startedAt: w.state.lastTick, departsAt: w.state.lastTick + 3_600_000,
    troops: { militia: 20 }, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null,
  };
  w.players[leader].alliance!.rallies.push(r);
  return r;
}
function fortress(w: MultiplayerWorld) {
  const key = w.players.leader.allianceId!;
  const t = humanTown(w, 'leader')!;
  const ts = territoryState(w.state);
  let a = ts.alliances.find((x) => x.allianceKey === key);
  if (!a) { a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: T0, breaches: [] }; ts.alliances.push(a); }
  const st = previewStructure(key, 'fortress', t.x + 40, t.y);
  st.id = 'push-fortress'; st.status = 'intact';
  a.structures.push(st);
  return st;
}
function setup(ids = ['leader', 'member', 'third', 'enemy']) {
  let w = world();
  for (const id of ids) expect(subscribePush(w, id, sub(id), T0)).toBeNull();
  let d = new PushDetector(w);
  let now = T0;
  const collect = (active: string[] = []) => d.collect(now, (id) => active.includes(id));
  const advance = (ms: number) => { now += ms; w.state.lastTick += ms; };
  const to = (id: string, xs = collect()) => xs.filter((n) => n.userId === id).map((n) => n.payload);
  return {
    get w() { return w; },
    collect, advance, to,
    restart() {
      d.stop();
      w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
      d = new PushDetector(w);
    },
  };
}

describe('alliance push notifications', () => {
  it('sends each alert once per member, never to the rally starter or outsiders, and remembers it after restart', () => {
    const x = setup();
    const w = x.w;
    const r = rally(w);
    const m = attack(w, humanTown(w, 'member')!);
    attack(w, fortress(w), 'territory');
    const first = x.collect();
    expect(x.to('leader', first).map((p) => p.category).sort()).toEqual(['allyAttacks', 'structures']);
    expect(x.to('member', first).map((p) => p.category).sort()).toEqual(['alliedRallies', 'attacks', 'structures']);
    expect(x.to('third', first).map((p) => p.category).sort()).toEqual(['alliedRallies', 'allyAttacks', 'structures']);
    expect(x.to('enemy', first)).toEqual([]);
    expect(x.collect()).toEqual([]);

    w.state.marches.push({ ...m });
    r.departsAt -= 1000;
    expect(x.collect()).toEqual([]);
    x.restart();
    x.advance(120_000);
    expect(x.collect()).toEqual([]);
  });

  it('limits each player separately and combines the remaining live alerts when the limit resets', () => {
    const x = setup(['member', 'third']);
    const w = x.w;
    const ms = Array.from({ length: 5 }, () => attack(w, humanTown(w, 'leader')!));
    const first = x.collect();
    expect(x.to('member', first)).toHaveLength(3);
    expect(x.to('third', first)).toHaveLength(3);

    // A cancelled attack waiting in the queue is never sent.
    const delivered = new Set(x.to('member', first).map((p) => p.tag));
    const waiting = ms.filter((m) => !delivered.has('realm-wars-war:march:' + m.id));
    w.state.marches = w.state.marches.filter((m) => m.id !== waiting[0].id);
    rally(w);
    expect(x.collect()).toEqual([]);
    x.advance(59_000);
    expect(x.collect()).toEqual([]);
    x.restart();
    expect(x.collect()).toEqual([]);
    x.advance(1000);
    const summary = x.collect();
    expect(x.to('member', summary)).toHaveLength(1);
    expect(x.to('member', summary)[0].body).toContain('2 new alerts');
    expect(x.collect()).toEqual([]);
  });

  it('enforces the ten-minute allowance', () => {
    const x = setup(['member', 'third']);
    let count = 0;
    for (let minute = 0; minute < 4; minute++) {
      for (let i = 0; i < 3; i++) attack(x.w, humanTown(x.w, 'leader')!);
      const out = x.to('member');
      count += out.length;
      x.advance(61_000);
    }
    expect(count).toBe(8);
    x.w.state.marches = [];
    x.collect();
    attack(x.w, humanTown(x.w, 'leader')!);
    expect(x.to('member')).toEqual([]);
    x.advance(600_000);
    expect(x.to('member')).toHaveLength(1);
  });

  it('does not push alerts created while the player is active, even after they leave', () => {
    const x = setup(['member', 'third']);
    rally(x.w);
    const first = x.collect(['member']);
    expect(x.to('member', first)).toEqual([]);
    expect(x.to('third', first)).toHaveLength(1);
    expect(x.collect()).toEqual([]);

    for (let i = 0; i < 4; i++) attack(x.w, humanTown(x.w, 'leader')!);
    expect(x.to('member')).toHaveLength(3);
    expect(x.w.push!.member.alliance!.pending).toHaveLength(1);
    expect(x.to('member', x.collect(['member']))).toEqual([]);
    x.advance(61_000);
    expect(x.to('member')).toEqual([]);
  });

  it('respects each category preference and supports players saved before these categories existed', () => {
    const categories: PushCategory[] = ['alliedRallies', 'allyAttacks', 'structures', 'attacks'];
    for (const disabled of categories) {
      const x = setup(['member']);
      const w = x.w;
      expect(validatePlayerCommand({ type: 'push_preferences', category: disabled, enabled: false }).ok).toBe(true);
      expect(setPushPreference(w, 'member', disabled, false)).toBeNull();
      rally(w);
      attack(w, humanTown(w, 'third')!);
      attack(w, fortress(w), 'territory');
      attack(w, humanTown(w, 'member')!);
      const out = x.to('member');
      // Three per minute allows the remaining three of four categories.
      expect(out.map((p) => p.category).sort()).toEqual(categories.filter((c) => c !== disabled).sort());
      x.advance(61_000);
      setPushPreference(w, 'member', disabled, true);
      expect(x.collect()).toEqual([]);
    }

    const legacy = setup(['member']);
    const legacyPrefs = legacy.w.push!.member.preferences as Partial<Record<PushCategory, boolean>>;
    delete legacyPrefs.alliedRallies; delete legacyPrefs.allyAttacks; delete legacyPrefs.structures;
    rally(legacy.w);
    expect(legacy.to('member').map((p) => p.category)).toEqual(['alliedRallies']);
  });

  it('drops queued alerts for a disabled category or a player who left the alliance', () => {
    const x = setup(['member', 'third']);
    for (let i = 0; i < 3; i++) attack(x.w, humanTown(x.w, 'leader')!);
    x.collect();
    rally(x.w);
    expect(x.collect()).toEqual([]);
    setPushPreference(x.w, 'member', 'alliedRallies', false);
    expect(applyPlayerCommand(x.w, 'third', { type: 'leave_alliance' }).ok).toBe(true);
    x.collect();
    x.advance(61_000);
    expect(x.collect()).toEqual([]);
  });

  it('uses the same redacted alerts as the game for each Watchtower level', () => {
    const x = setup(['leader', 'member', 'third']);
    const w = x.w;
    humanTown(w, 'leader')!.buildings.watchtower = 15;
    humanTown(w, 'member')!.buildings.watchtower = 5;
    humanTown(w, 'third')!.buildings.watchtower = 1;
    attack(w, humanTown(w, 'leader')!, 'town', { allianceRole: 'rally', rallyId: 'hostile' });
    attack(w, humanTown(w, 'member')!);
    attack(w, fortress(w), 'territory');
    rally(w, 'leader');
    w.players.leader.alliance!.rallies[0].joined.push({ owner: w.players.member.ownerKey, troops: { militia: 5 }, heroId: null });

    for (const id of ['leader', 'member', 'third', 'enemy']) {
      expect(multiplayerWarAlerts(w, id), id).toEqual(warAlerts(projectStateForPlayer(w, id)));
    }
    const out = x.collect();
    const messages = (id: string) => x.to(id, out).filter((p) => p.category !== 'alliedRallies').map((p) => p.body).join(' ');
    expect(multiplayerWarAlerts(w, 'leader').find((a) => a.targetId === 'town_player')?.text).toContain('leading a rally');
    expect(messages('third')).not.toContain('leading a rally');
    expect(messages('member')).toContain('Enemy');
    expect(messages('member')).not.toContain('leading a rally');
    expect(messages('third')).toContain('An unknown attacker');
    expect(messages('third')).not.toContain('Enemy');
  });
});

class Socket implements ClientSocket {
  readyState = 1;
  sent: any[] = [];
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
}
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

describe('alliance push server', () => {
  async function serverSetup(enabled = true) {
    let now = T0;
    let saved = serializeMultiplayerWorld(world());
    const sent: { endpoint: string; payload: PushPayload }[] = [];
    const failures = new Map<string, number>();
    const keys = webpush.generateVAPIDKeys();
    const env = enabled ? { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: 'mailto:realm.wars.admin@gmail.com' } : {};
    const push = pushOptionsFromEnv(env);
    if (push) push.sender = async (s, payload) => {
      const status = failures.get(s.endpoint);
      if (status) throw Object.assign(new Error('delivery failed'), { statusCode: status });
      sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) as PushPayload });
    };
    const server = await MultiplayerRealmServer.boot({
      store: { loadWorld: async () => deserializeMultiplayerWorld(saved), saveWorld: async (w: MultiplayerWorld) => { saved = serializeMultiplayerWorld(w); } },
      verifier: { verifyToken: async (token: string) => ({ userId: token, email: token + '@example.com' }) },
      authTimeoutMs: 0, now: () => now, log: () => {}, rateLimitMax: 100, push,
    });
    const connect = async (id: string) => {
      const sock = new Socket();
      server.handleConnect(sock);
      await server.handleRawMessage(sock, JSON.stringify({ type: 'auth', token: id }));
      return sock;
    };
    const tick = async () => { now += 1000; server.stepTick(); await flush(); };
    return { server, sent, failures, connect, tick };
  }

  it('sends to disconnected and hidden players, skips visible ones, and removes 404 and 410 subscriptions', async () => {
    const x = await serverSetup();
    const w = x.server.getWorld();
    const devices = {
      leader: sub('leader'), member: sub('member'), third: sub('third'),
      gone: sub('gone'), missing: sub('missing'), retry: sub('retry'),
    };
    for (const [name, d] of Object.entries(devices)) {
      const id = name === 'gone' || name === 'missing' || name === 'retry' ? 'member' : name;
      expect(subscribePush(w, id, d, T0)).toBeNull();
    }
    x.failures.set(devices.gone.endpoint, 410);
    x.failures.set(devices.missing.endpoint, 404);
    x.failures.set(devices.retry.endpoint, 500);
    await x.connect('leader');
    const third = await x.connect('third');
    await x.server.handleRawMessage(third, JSON.stringify({ type: 'presence', visible: false }));
    rally(w, 'member');
    await x.tick();

    // The rally starter is not notified about their own rally; the visible leader sees it in game.
    expect(x.sent.filter((n) => n.payload.category === 'alliedRallies').map((n) => n.endpoint)).toEqual([devices.third.endpoint]);

    // Keep this notification fixture on a legal route within the target's zone.
    const target = humanTown(w, 'leader')!;
    Object.assign(humanTown(w, 'enemy')!, { x: target.x, y: target.y });
    attack(w, humanTown(w, 'leader')!);
    await x.tick();
    const ally = x.sent.filter((n) => n.payload.category === 'allyAttacks').map((n) => n.endpoint).sort();
    expect(ally).toEqual([devices.member.endpoint, devices.third.endpoint].sort());
    expect(w.push!.member.devices.map((d) => d.endpoint).sort()).toEqual([devices.member.endpoint, devices.retry.endpoint].sort());
    await x.tick();
    expect(x.sent.filter((n) => n.payload.category === 'allyAttacks')).toHaveLength(2);
  });

  it('reads the VAPID subject from the environment and stays disabled without keys', async () => {
    const keys = webpush.generateVAPIDKeys();
    const subject = 'mailto:realm.wars.admin@gmail.com';
    const opts = pushOptionsFromEnv({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: subject });
    expect(opts?.subject).toBe(subject);
    const { PushService } = await import('../server/push');
    const w = world();
    subscribePush(w, 'member', sub('member'), T0);
    await new PushService(w, opts!, () => {}, () => {}).send('member', { category: 'alliedRallies', title: 'Rally', body: 'Body', tag: 't', url: '/realm-wars/' });
    expect(vi.mocked(webpush.sendNotification).mock.calls[0][2]?.vapidDetails?.subject).toBe(subject);

    expect(pushOptionsFromEnv({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_SUBJECT: subject })).toBeUndefined();
    expect(pushOptionsFromEnv({ VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: subject })).toBeUndefined();
    const x = await serverSetup(false);
    rally(x.server.getWorld());
    await x.tick();
    expect(x.server.getHealth().pushEnabled).toBe(false);
    expect(x.sent).toEqual([]);
  });
});
