// Push delivery for alliance alerts. Persisted in the server-only world.push record.
import type { MultiplayerWorld } from './multiplayer';
import type { PushCategory } from './pushShared';
import type { OutgoingPush } from './pushNotifications';
import type { WarAlert } from './allianceWarAlerts';
import { multiplayerWarAlerts } from './pushAllianceView';

export const ALLIANCE_PUSH_LIMITS = {
  perMinute: 3,
  perTenMinutes: 8,
  maxPending: 20,
  maxSeen: 300,
};

export interface AlliancePushState {
  seen: string[];
  sent: number[];
  pending: string[];
  delayed?: string[];
}

export function pushCategoryOf(a: WarAlert): PushCategory | null {
  if (a.type === 'rally') return a.mine ? null : 'alliedRallies';
  if (a.type === 'structure') return 'structures';
  // Attacks on the viewer's own castle already use the existing 'attacks' notification.
  if (a.targetId === 'town_player') return a.phase === 'prep' ? 'attacks' : null;
  return 'allyAttacks';
}

export function rememberAlliancePush(st: AlliancePushState, id: string): boolean {
  if (st.seen.includes(id)) return false;
  st.seen.push(id);
  return true;
}

function remaining(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm' + (s % 60 ? ' ' + (s % 60) + 's' : '');
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
}

function eligible(a: WarAlert, prefs: Partial<Record<PushCategory, boolean>>, now: number): boolean {
  const c = pushCategoryOf(a);
  if (!c || prefs[c] === false) return false;
  if (a.type === 'rally' && (a.phase !== 'prep' || a.deadline <= now || !a.joinable)) return false;
  return true;
}

export function newAlliancePushState(): AlliancePushState {
  return { seen: [], sent: [], pending: [] };
}

export function collectAlliancePush(w: MultiplayerWorld, now: number, active: (userId: string) => boolean): OutgoingPush[] {
  const out: OutgoingPush[] = [];
  for (const [userId, pp] of Object.entries(w.push ?? {})) {
    if (!w.players[userId]) continue;
    if (pp.alliance) pp.alliance.sent = pp.alliance.sent.filter((t) => now - t < 600_000);
    if (!pp.devices.length) {
      if (pp.alliance) { pp.alliance.pending = []; delete pp.alliance.delayed; }
      continue;
    }
    const st = (pp.alliance ??= newAlliancePushState());
    const alerts = multiplayerWarAlerts(w, userId);
    const isActive = active(userId);
    const gameNow = w.state.lastTick;
    const current = new Map(alerts.map((a) => [a.id, a]));
    const read = new Set(w.players[userId].warAlertsRead ?? []);

    for (const a of alerts) {
      if (!rememberAlliancePush(st, a.id)) continue;
      if (isActive || read.has(a.id) || !eligible(a, pp.preferences, gameNow)) continue;
      if (st.pending.length < ALLIANCE_PUSH_LIMITS.maxPending) st.pending.push(a.id);
      else if (a.type !== 'rally') {
        // Defense warnings replace a queued rally call when the queue is full.
        const i = st.pending.findIndex((id) => id.startsWith('war:rally:'));
        if (i >= 0) st.pending[i] = a.id;
      }
    }
    if (st.seen.length > ALLIANCE_PUSH_LIMITS.maxSeen) {
      let excess = st.seen.length - ALLIANCE_PUSH_LIMITS.maxSeen;
      st.seen = st.seen.filter((id) => {
        if (excess > 0 && !current.has(id)) { excess--; return false; }
        return true;
      });
    }

    if (isActive) {
      st.pending = [];
      delete st.delayed;
      continue;
    }
    if (!st.pending.length) continue;

    const queued = st.pending
      .map((id) => current.get(id))
      .filter((a): a is WarAlert => !!a && !read.has(a.id) && eligible(a, pp.preferences, gameNow));
    queued.sort((a, b) => Number(a.type === 'rally') - Number(b.type === 'rally') || a.deadline - b.deadline);

    const available = () =>
      st.sent.filter((t) => now - t < 60_000).length < ALLIANCE_PUSH_LIMITS.perMinute &&
      st.sent.length < ALLIANCE_PUSH_LIMITS.perTenMinutes;
    const delayed = new Set(st.delayed ?? []);

    if (queued.length > 1 && queued.some((a) => delayed.has(a.id))) {
      if (available()) {
        const count = (type: WarAlert['type']) => queued.filter((a) => a.type === type).length;
        const rallies = count('rally'), castles = count('castle'), structures = count('structure');
        const parts: string[] = [];
        if (castles) parts.push(castles + (castles === 1 ? ' attack on an ally' : ' attacks on allies'));
        if (structures) parts.push(structures + (structures === 1 ? ' attack on an alliance structure' : ' attacks on alliance structures'));
        if (rallies) parts.push(rallies + (rallies === 1 ? ' allied rally' : ' allied rallies'));
        out.push({
          userId,
          payload: {
            category: pushCategoryOf(queued[0])!, title: '⚠️ Alliance alerts',
            body: String(queued.length) + ' new alerts: ' + parts.join(', ') + '. Open Realm Wars to see them.',
            tag: 'realm-wars-alliance-summary', url: '/realm-wars/',
          },
        });
        st.sent.push(now);
        queued.length = 0;
      }
    } else {
      while (queued.length && available()) {
        const a = queued.shift()!;
        const left = remaining(a.deadline - gameNow);
        out.push({
          userId,
          payload: {
            category: pushCategoryOf(a)!,
            title: (a.type === 'rally' ? '⚔️ ' : a.type === 'castle' ? '⚠️ ' : '🛡️ ') + a.title,
            body: a.text + (a.type === 'rally' ? ' ' + left + ' left to join.' : a.phase === 'prep' ? ' Departs in ' + left + '.' : ' Arrives in ' + left + '.'),
            tag: 'realm-wars-' + a.id, url: '/realm-wars/',
          },
        });
        st.sent.push(now);
      }
    }
    st.pending = queued.map((a) => a.id);
    if (queued.length) st.delayed = [...st.pending];
    else delete st.delayed;
  }
  return out;
}
