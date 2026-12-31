import { useEffect, useRef } from 'react';
import type { GameState } from '../game/sim/types';
import type { MultiplayerClient } from '../game/net/mpClient';
import {
  activeAllianceAlertIds, markWarAlertsRead, mergeWarAlertReads, warAlerts, WAR_ALERT_READ_BATCH,
} from '../game/sim/allianceWarAlerts';

interface Tracking {
  client: MultiplayerClient;
  ids: Set<string>;
  sent: Set<string>;
  pending: boolean;
  retryAt: number;
  timer: number | null;
}

/** Per-player read tracking shared by Solo saves and Multiplayer player state. */
export function useWarAlertReads(opts: {
  mode: 'menu' | 'solo' | 'multiplayer';
  state: GameState;
  soloState: { current: GameState };
  client: { current: MultiplayerClient | null };
  saveSolo: () => void;
  rerender: () => void;
}) {
  const { mode, state } = opts;
  const tracking = useRef<Tracking | null>(null);
  const latest = useRef(opts);
  latest.current = opts;

  const getTracking = (): Tracking | null => {
    const client = latest.current.client.current;
    if (!client) return null;
    if (!tracking.current || tracking.current.client !== client) {
      if (tracking.current?.timer != null) window.clearTimeout(tracking.current.timer);
      tracking.current = { client, ids: new Set(), sent: new Set(), pending: false, retryAt: 0, timer: null };
    }
    return tracking.current;
  };

  const flush = () => {
    const t = getTracking();
    if (!t || t.pending || latest.current.mode !== 'multiplayer') return;
    const snap = t.client.getSnapshot();
    if (!snap.state) return;
    const active = new Set(activeAllianceAlertIds(warAlerts(snap.state), snap.state.alliance?.alerts));
    const confirmed = new Set(snap.state.warAlertsRead ?? []);
    for (const id of t.ids) {
      if (!active.has(id) || confirmed.has(id)) { t.ids.delete(id); t.sent.delete(id); }
    }
    if (snap.status !== 'connected' || Date.now() < t.retryAt) return;
    const ids = [...t.ids].filter((id) => !t.sent.has(id)).slice(0, WAR_ALERT_READ_BATCH);
    if (!ids.length) return;
    t.pending = true;
    for (const id of ids) t.sent.add(id);
    const retry = () => {
      for (const id of ids) t.sent.delete(id);
      t.retryAt = Date.now() + 5000;
      if (t.timer != null) window.clearTimeout(t.timer);
      t.timer = window.setTimeout(() => { t.timer = null; latest.current.rerender(); }, 5100);
    };
    void t.client.sendCommand({ type: 'mark_war_alerts_read', alertIds: ids }).then(
      (res) => { t.pending = false; if (!res.ok) retry(); latest.current.rerender(); },
      () => { t.pending = false; retry(); latest.current.rerender(); },
    );
  };

  useEffect(() => {
    if (mode === 'menu') {
      if (tracking.current?.timer != null) window.clearTimeout(tracking.current.timer);
      tracking.current = null;
      return;
    }
    if (mode === 'multiplayer') flush();
  });

  const markRead = (ids: string[]) => {
    if (!ids.length) return;
    const o = latest.current;
    if (o.mode === 'solo') {
      if (markWarAlertsRead(o.soloState.current, ids)) {
        o.saveSolo();
        o.rerender();
      }
      return;
    }
    if (o.mode !== 'multiplayer') return;
    const t = getTracking();
    if (!t) return;
    const confirmed = new Set(t.client.getSnapshot().state?.warAlertsRead ?? []);
    let changed = false;
    for (const id of ids) {
      if (!confirmed.has(id) && !t.ids.has(id)) { t.ids.add(id); changed = true; }
    }
    if (changed) {
      flush();
      o.rerender();
    }
  };

  const t = tracking.current;
  const view = mode === 'multiplayer' && t && t.client === opts.client.current && t.ids.size
    ? mergeWarAlertReads(state, t.ids)
    : state;
  return { view, markRead };
}
