/// <reference path="./webPush.d.ts" />
import * as webpush from 'web-push';
import type { MultiplayerWorld } from '../src/game/sim/multiplayer';
import { allowedPushEndpoint, defaultPushPreferences, type PushSummary } from '../src/game/sim/pushShared';
import { playerPush, PUSH_COOLDOWNS_MS, type PushPayload } from '../src/game/sim/pushNotifications';

export const VAPID_SUBJECT = 'https://adimego.github.io/realm-wars/';

export interface PushSubscriptionData { endpoint: string; keys: { p256dh: string; auth: string } }
export type PushSender = (subscription: PushSubscriptionData, payload: string) => Promise<unknown>;

export interface PushOptions {
  publicKey: string;
  privateKey: string;
  subject?: string;
  /** Injectable transport for tests. */
  sender?: PushSender;
}

export function pushOptionsFromEnv(env: Record<string, string | undefined> = process.env): PushOptions | undefined {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const configuredSubject = env.VAPID_SUBJECT?.trim();
  const subject = configuredSubject || VAPID_SUBJECT;
  if (!publicKey || !privateKey) return undefined;
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    return { publicKey, privateKey, subject };
  } catch {
    return undefined;
  }
}

export class PushService {
  private world: MultiplayerWorld;
  private opts: PushOptions;
  private sender: PushSender;
  private changed: () => void;
  private log: (msg: string) => void;
  private pending = new Set<Promise<void>>();

  constructor(world: MultiplayerWorld, opts: PushOptions, changed: () => void, log: (msg: string) => void) {
    this.world = world;
    this.opts = opts;
    this.changed = changed;
    this.log = log;
    this.sender = opts.sender ?? ((subscription, payload) => webpush.sendNotification(subscription, payload, {
      TTL: 3600,
      urgency: 'high',
      timeout: 10_000,
      vapidDetails: { subject: opts.subject || VAPID_SUBJECT, publicKey: opts.publicKey, privateKey: opts.privateKey },
    }));
  }

  summary(userId: string): PushSummary {
    const pp = playerPush(this.world, userId);
    return {
      enabled: true,
      publicKey: this.opts.publicKey,
      preferences: { ...defaultPushPreferences(), ...pp?.preferences },
      devices: pp?.devices.length ?? 0,
    };
  }

  send(userId: string, payload: PushPayload): Promise<number> {
    const pp = playerPush(this.world, userId);
    if (!pp || !this.world.players[userId]) return Promise.resolve(0);
    const data = JSON.stringify(payload);
    const deliveries = pp.devices.map(async (d) => {
      if (!allowedPushEndpoint(d.endpoint)) {
        this.remove(userId, d.endpoint);
        return 0;
      }
      try {
        await this.sender({ endpoint: d.endpoint, keys: { ...d.keys } }, data);
        return 1;
      } catch (err) {
        const status = (err as { statusCode?: number } | null)?.statusCode;
        if (status === 404 || status === 410) this.remove(userId, d.endpoint);
        else this.log('Push delivery failed' + (typeof status === 'number' ? ' (HTTP ' + status + ').' : '.'));
        return 0;
      }
    });
    const result = Promise.all(deliveries).then((xs) => xs.reduce<number>((a, b) => a + b, 0));
    const tracked = result.then(() => {}, () => {});
    this.pending.add(tracked);
    void tracked.then(() => this.pending.delete(tracked));
    return result;
  }

  async test(userId: string, now: number): Promise<{ ok: true } | { ok: false; error: string }> {
    const pp = playerPush(this.world, userId);
    if (!pp?.devices.length) return { ok: false, error: 'Enable notifications on this device first.' };
    const last = pp.lastSent.test;
    if (typeof last === 'number' && now >= last && now - last < PUSH_COOLDOWNS_MS.test) {
      return { ok: false, error: 'Wait a few seconds before sending another test notification.' };
    }
    pp.lastSent.test = now;
    this.changed();
    const sent = await this.send(userId, {
      category: 'test', title: 'Realm Wars', body: 'Notifications are working on this device.',
      tag: 'realm-wars-test', url: '/realm-wars/',
    });
    return sent > 0 ? { ok: true } : { ok: false, error: 'The test notification could not be delivered. Try turning notifications off and on again.' };
  }

  private remove(userId: string, endpoint: string): void {
    const pp = playerPush(this.world, userId);
    if (!pp) return;
    pp.devices = pp.devices.filter((d) => d.endpoint !== endpoint);
    this.changed();
  }
}
