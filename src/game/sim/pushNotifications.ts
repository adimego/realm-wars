// Multiplayer push notification detection. All data here stays on the server.
import type { MultiplayerWorld, HumanPlayerRecord } from './multiplayer';
import { collectAlliancePush, newAlliancePushState, rememberAlliancePush } from './pushAlliance';
import { multiplayerWarAlerts } from './pushAllianceView';
import type { March } from './types';
import { BUILDINGS, type BuildingId } from '../config/buildings';
import { WATCH_INTEL_LEVELS, roughArmySize, approximateTroopTotal } from './city';
import { humanByOwner } from './multiplayerScout';
import {
  allowedPushEndpoint, defaultPushPreferences, parsePushSubscription, PUSH_CATEGORIES, PUSH_MAX_DEVICES, setPushRecorder,
  type PushCategory, type PlayerPush, type PushGameEvent,
} from './pushShared';

export interface PushPayload {
  category: PushCategory | 'test';
  title: string;
  body: string;
  tag: string;
  url: string;
}
export interface OutgoingPush { userId: string; payload: PushPayload }

export const PUSH_COOLDOWNS_MS: Record<string, number> = {
  incoming: 30_000,
  result: 15_000,
  scouting: 120_000,
  buildings: 20_000,
  test: 10_000,
};
const SEEN_CAP = 300;

export function ensurePlayerPush(w: MultiplayerWorld, userId: string): PlayerPush {
  w.push ??= {};
  if (!Object.prototype.hasOwnProperty.call(w.push, userId)) {
    Object.defineProperty(w.push, userId, {
      value: { preferences: defaultPushPreferences(), devices: [], seen: [], lastSent: {} },
      enumerable: true, writable: true, configurable: true,
    });
  }
  return w.push[userId];
}
export function playerPush(w: MultiplayerWorld, userId: string): PlayerPush | undefined {
  return w.push && Object.prototype.hasOwnProperty.call(w.push, userId) ? w.push[userId] : undefined;
}

function incoming(w: MultiplayerWorld): { p: HumanPlayerRecord; m: March }[] {
  const out: { p: HumanPlayerRecord; m: March }[] = [];
  const towns = new Map(w.state.towns.map((t) => [t.id, t]));
  for (const m of w.state.marches) {
    if (m.phase !== 'outbound' || m.targetType !== 'town') continue;
    if (m.kind !== 'attack' && m.kind !== 'siege') continue;
    const t = towns.get(m.targetId);
    if (!t || m.owner === t.owner) continue;
    const p = humanByOwner(w, t.owner);
    if (p) out.push({ p, m });
  }
  return out;
}
const incomingKey = (m: March) => 'incoming:' + m.id;

function remember(pp: PlayerPush, key: string): boolean {
  if (pp.seen.includes(key)) return false;
  pp.seen.push(key);
  if (pp.seen.length > SEEN_CAP) pp.seen.splice(0, pp.seen.length - SEEN_CAP);
  return true;
}

export function subscribePush(w: MultiplayerWorld, userId: string, raw: unknown, now: number): string | null {
  const sub = parsePushSubscription(raw);
  if (!sub) return 'This notification subscription is invalid or uses an unsupported push service.';
  const pp = ensurePlayerPush(w, userId);
  const existing = pp.devices.find((d) => d.endpoint === sub.endpoint);
  if (!existing && pp.devices.length >= PUSH_MAX_DEVICES) {
    return 'You can enable notifications on up to ' + PUSH_MAX_DEVICES + ' devices. Turn them off on another device first.';
  }
  // A browser shared by two accounts only receives notifications for the account that enabled it last.
  for (const [id, other] of Object.entries(w.push ?? {})) {
    if (id !== userId) other.devices = other.devices.filter((d) => d.endpoint !== sub.endpoint);
  }
  if (existing) existing.keys = sub.keys;
  else {
    if (!pp.devices.length) {
      for (const x of incoming(w)) if (x.p.userId === userId) remember(pp, incomingKey(x.m));
      const st = (pp.alliance ??= newAlliancePushState());
      st.pending = []; delete st.delayed;
      for (const a of multiplayerWarAlerts(w, userId)) rememberAlliancePush(st, a.id);
    }
    pp.devices.push({ ...sub, addedAt: now });
  }
  return null;
}

export function unsubscribePush(w: MultiplayerWorld, userId: string, endpoint: string): void {
  const pp = playerPush(w, userId);
  if (pp) pp.devices = pp.devices.filter((d) => d.endpoint !== endpoint);
}

export function setPushPreference(w: MultiplayerWorld, userId: string, category: PushCategory, enabled: boolean): string | null {
  if (!PUSH_CATEGORIES.includes(category) || typeof enabled !== 'boolean') return 'Invalid notification preference.';
  ensurePlayerPush(w, userId).preferences[category] = enabled;
  return null;
}

interface IntelMessage { title: string; body: string }

function intel(w: MultiplayerWorld, p: HumanPlayerRecord, attacker: string, troops: number | null): string[] {
  const t = w.state.towns.find((x) => x.id === p.townId);
  const level = t?.buildings.watchtower ?? 0;
  const parts: string[] = [];
  if (level >= WATCH_INTEL_LEVELS.attacker) {
    const name = w.state.towns.find((x) => x.owner === attacker)?.name;
    if (name) parts.push('From ' + name + '.');
  }
  if (troops !== null && level >= WATCH_INTEL_LEVELS.size) {
    if (level >= WATCH_INTEL_LEVELS.exact) parts.push(troops + ' troops.');
    else if (level >= WATCH_INTEL_LEVELS.unitTypes) parts.push('About ' + approximateTroopTotal(troops) + ' troops.');
    else parts.push(roughArmySize(troops) + '.');
  }
  return parts;
}

function marchTroops(m: March): number {
  let n = Object.values(m.troops).reduce<number>((a, b) => a + (b ?? 0), 0);
  for (const ally of m.rallyAllies ?? []) n += Object.values(ally.troops).reduce<number>((a, b) => a + (b ?? 0), 0);
  return n;
}

/** Collects events while the server simulates and turns them into deduplicated, throttled notifications. */
export class PushDetector {
  private world: MultiplayerWorld;
  private queue: (PushGameEvent & { userId: string })[] = [];

  constructor(world: MultiplayerWorld) {
    this.world = world;
    setPushRecorder(world.state, (e) => {
      const p = humanByOwner(world, e.owner);
      if (!p) return;
      const pp = playerPush(world, p.userId);
      if (!pp || !pp.devices.length) return;
      const stable = (owner: string) => owner === 'player'
        ? (world.bound && world.players[world.bound] ? world.players[world.bound].ownerKey : owner)
        : owner;
      const copy = { ...e, userId: p.userId };
      if (copy.type === 'result') copy.attacker = stable(copy.attacker);
      if (copy.type === 'scouting') copy.scouter = stable(copy.scouter);
      if (this.queue.length < 2000) this.queue.push(copy);
    });
  }

  collect(now: number, active: (userId: string) => boolean): OutgoingPush[] {
    const w = this.world;
    const batches = new Map<string, { userId: string; kind: string; category: PushCategory; messages: IntelMessage[] }>();
    const add = (userId: string, key: string, kind: string, category: PushCategory, make: () => IntelMessage) => {
      const pp = playerPush(w, userId);
      if (!pp || !w.players[userId] || !pp.devices.length) return;
      if (!remember(pp, key)) return;
      if (!pp.preferences[category] || active(userId)) return;
      const id = userId + '\u0000' + kind;
      const b = batches.get(id) ?? { userId, kind, category, messages: [] };
      b.messages.push(make());
      batches.set(id, b);
    };

    for (const { p, m } of incoming(w)) {
      if (p.warAlertsRead?.includes('war:march:' + m.id)) {
        const pp = playerPush(w, p.userId);
        if (pp?.devices.length) remember(pp, incomingKey(m));
        continue;
      }
      add(p.userId, incomingKey(m), 'incoming', 'attacks', () => ({
        title: '⚔️ Attack on your castle',
        body: ['An enemy army is marching toward your castle.', ...intel(w, p, m.owner, marchTroops(m))].join(' '),
      }));
    }
    const events = this.queue;
    this.queue = [];
    for (const e of events) {
      const p = w.players[e.userId];
      if (!p) continue;
      if (e.type === 'building') {
        const name = BUILDINGS[e.building as BuildingId]?.name ?? 'Building';
        add(e.userId, 'building:' + e.building + ':' + e.level + ':' + e.at, 'buildings', 'buildings', () => ({
          title: '🏗️ Upgrade complete',
          body: 'Your ' + name + ' is now Lv ' + e.level + '.',
        }));
      } else if (e.type === 'result') {
        add(e.userId, 'result:' + e.marchId, 'result', 'attacks', () => ({
          title: e.attackerWon ? '🏰 Your castle was plundered' : '🛡️ Your castle held',
          body: [
            e.attackerWon ? 'An attack on your castle broke through your defenses.' : 'Your defenders repelled an attack on your castle.',
            ...intel(w, p, e.attacker, e.troops),
          ].join(' '),
        }));
      } else {
        add(e.userId, 'scouting:' + e.id, 'scouting', 'scouting', () => {
          const from = intel(w, p, e.scouter, null);
          const name = from.length ? from[0].slice('From '.length, -1) : null;
          if (e.failed) return { title: '🛡️ Enemy scouts caught', body: name ? 'Scouts from ' + name + ' tried to scout you, and your defenders caught them all.' : 'Enemy scouts tried to scout you, and your defenders caught them all.' };
          if (e.vague) return { title: '🔭 Unusual movement', body: 'Your watchers noticed unusual movement near your castle.' };
          return {
            title: '🔭 Your castle was scouted',
            body: name ? 'Your castle was scouted by ' + name + '.' : 'Your castle was scouted by an unknown scout.',
          };
        });
      }
    }

    const out: OutgoingPush[] = [];
    for (const b of batches.values()) {
      const pp = playerPush(w, b.userId)!;
      const last = pp.lastSent[b.kind];
      if (typeof last === 'number' && now - last >= 0 && now - last < (PUSH_COOLDOWNS_MS[b.kind] ?? 0)) continue;
      pp.lastSent[b.kind] = now;
      let msg = b.messages[0];
      if (b.messages.length > 1) {
        const n = b.messages.length;
        if (b.kind === 'buildings') msg = { title: '🏗️ Upgrades complete', body: n + ' building upgrades have finished. ' + b.messages.slice(0, 3).map((m) => m.body.replace('Your ', '')).join(' ') };
        else if (b.kind === 'incoming') msg = { title: '⚔️ Attacks on your castle', body: n + ' enemy armies are marching toward your castle.' };
        else if (b.kind === 'result') msg = { title: '🏰 Your castle was attacked', body: n + ' attacks on your castle have ended. Open Realm Wars to see the results.' };
        else msg = { title: '🔭 Your castle was scouted', body: 'Your castle was scouted ' + n + ' times.' };
      }
      out.push({ userId: b.userId, payload: { category: b.category, ...msg, tag: 'realm-wars-' + b.kind, url: '/realm-wars/' } });
    }
    // Existing notifications count toward the same per-player allowance as alliance alerts.
    for (const n of out) {
      const pp = playerPush(w, n.userId);
      if (pp) (pp.alliance ??= newAlliancePushState()).sent.push(now);
    }
    out.push(...collectAlliancePush(w, now, active));
    return out;
  }

  stop(): void { setPushRecorder(this.world.state, null); this.queue = []; }
}

export { allowedPushEndpoint };
