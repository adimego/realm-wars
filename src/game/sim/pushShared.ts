// Push notification data and validation shared by the server and the game client.
import type { GameState } from './types';
import type { AlliancePushState } from './pushAlliance';

export type PushCategory = 'alliedRallies' | 'allyAttacks' | 'structures' | 'attacks' | 'scouting' | 'buildings';
export const PUSH_CATEGORIES: PushCategory[] = ['alliedRallies', 'allyAttacks', 'structures', 'attacks', 'scouting', 'buildings'];
export const PUSH_MAX_DEVICES = 5;

export interface PushDevice {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  addedAt: number;
}
export interface PlayerPush {
  preferences: Record<PushCategory, boolean>;
  devices: PushDevice[];
  seen: string[];
  lastSent: Record<string, number>;
  /** Deduplication, rate limiting and delayed delivery for alliance alerts. */
  alliance?: AlliancePushState;
}
/** Only this non-secret summary is sent to the player. */
export interface PushSummary {
  enabled: boolean;
  publicKey: string | null;
  preferences: Record<PushCategory, boolean>;
  devices: number;
}
export const defaultPushPreferences = (): Record<PushCategory, boolean> => ({ alliedRallies: true, allyAttacks: true, structures: true, attacks: true, scouting: true, buildings: true });

export function allowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length < 10 || endpoint.length > 2048) return false;
  if (endpoint.slice(0, 8).toLowerCase() !== 'https://' || [...endpoint].some((ch) => ch === '\\' || ch.trim() === '' || ch.charCodeAt(0) <= 32)) return false;
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return false;
    const h = u.hostname.toLowerCase();
    return h === 'fcm.googleapis.com' || h === 'android.googleapis.com' ||
      h === 'updates.push.services.mozilla.com' || h.endsWith('.push.services.mozilla.com') ||
      h === 'web.push.apple.com' || h.endsWith('.push.apple.com') ||
      h.endsWith('.notify.windows.com');
  } catch { return false; }
}

function decodedLength(v: unknown): { len: number; first: number } | null {
  if (typeof v !== 'string' || v.length > 128 || !/^[A-Za-z0-9_-]+={0,2}$/.test(v)) return null;
  try {
    const s = v.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
    return { len: bin.length, first: bin.charCodeAt(0) };
  } catch { return null; }
}

export function parsePushSubscription(raw: unknown): Omit<PushDevice, 'addedAt'> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!allowedPushEndpoint(r.endpoint)) return null;
  const k = r.keys as Record<string, unknown> | undefined;
  if (!k || typeof k !== 'object' || Array.isArray(k)) return null;
  const p = decodedLength(k.p256dh), a = decodedLength(k.auth);
  if (!p || p.len !== 65 || p.first !== 4 || !a || a.len !== 16) return null;
  return { endpoint: r.endpoint, keys: { p256dh: k.p256dh as string, auth: k.auth as string } };
}

export type PushGameEvent =
  | { type: 'building'; owner: string; building: string; level: number; at: number }
  | { type: 'result'; owner: string; marchId: string; attacker: string; attackerWon: boolean; troops: number; at: number }
  | { type: 'scouting'; owner: string; id: string; scouter: string; at: number; /** Every scout was caught; the attacker is always named. */ failed?: boolean; /** High stealth: only vague movement was noticed. */ vague?: boolean };

const recorders = new WeakMap<GameState, (e: PushGameEvent) => void>();
export function setPushRecorder(s: GameState, fn: ((e: PushGameEvent) => void) | null): void {
  if (fn) recorders.set(s, fn); else recorders.delete(s);
}
export function recordPushEvent(s: GameState, e: PushGameEvent | (() => PushGameEvent)): void {
  if (!s.multiplayer) return;
  const fn = recorders.get(s);
  if (fn) fn(typeof e === 'function' ? e() : e);
}
