import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { GameState } from '../game/sim/types';
import { isWarAlertRead, warAlerts, type WarAlert } from '../game/sim/allianceWarAlerts';
import { dur } from './format';
import './allianceWarAlerts.css';

export interface WarAlertNav {
  openRally: (id: string | null) => void;
  focusMap: (x: number, y: number, id: string | null) => void;
  openReports: () => void;
  state?: GameState;
  markRead?: (ids: string[]) => void;
}
export const WarAlertContext = createContext<WarAlertNav | null>(null);

const icon = (a: WarAlert) => a.type === 'rally' ? '⚔️' : a.type === 'castle' ? '⚠️' : '🛡️';

export function warAlertTime(a: WarAlert, now: number): string {
  const left = dur(Math.max(0, a.deadline - now));
  if (a.phase === 'prep' && a.type !== 'rally') return a.deadline > now ? 'Departs in ' + left : 'Departing soon';
  if (a.phase === 'prep') return a.deadline > now ? left + ' left to join' : 'Departing soon';
  return 'arrives in ' + left;
}

export function WarAlertActions({ a, now, focusMap, openRally, done }: {
  a: WarAlert; now: number; focusMap?: (x: number, y: number, id: string | null) => void;
  openRally?: (id: string | null) => void; done?: () => void;
}) {
  const nav = useContext(WarAlertContext);
  const rally = nav?.openRally ?? openRally;
  const map = focusMap ?? nav?.focusMap;
  const join = a.type === 'rally' && a.phase === 'prep' && a.joinable && a.deadline > now;
  return (
    <>
      {a.type === 'rally' && a.canOpenRally && rally && (
        <button type="button" className={'btn small' + (join ? '' : ' blue')} onClick={() => { nav?.markRead?.([a.id]); rally(a.rallyId ?? null); done?.(); }}>
          {join ? '⚔️ Join Rally' : '🏳️ Open Rally'}
        </button>
      )}
      {map && !(a.type === 'rally' && !a.x && !a.y) && (
        <button type="button" className={'btn small ' + (a.type === 'rally' ? 'blue' : 'red')} onClick={() => { nav?.markRead?.([a.id]); map(a.x, a.y, a.targetId); done?.(); }}>
          🗺️ {a.type === 'rally' ? 'Show on map' : 'View on map'}
        </button>
      )}
    </>
  );
}

/** Mark listed alerts as read only while the game is actually visible. */
export function useReadVisibleAlerts(ids: string[]) {
  const nav = useContext(WarAlertContext);
  const mark = useRef(nav?.markRead);
  mark.current = nav?.markRead;
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    update();
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  const unread = nav?.state ? ids.filter((id) => !isWarAlertRead(nav.state!, id)) : [];
  const signature = JSON.stringify(unread);
  useEffect(() => {
    if (!visible || !mark.current) return;
    const list = JSON.parse(signature) as string[];
    if (list.length) mark.current(list);
  }, [signature, visible]);
}

/** Overlay optimistic Multiplayer reads so badges disappear immediately. */
export function useAllianceBadgeState(s: GameState): GameState {
  const nav = useContext(WarAlertContext);
  if (!nav?.state || !s.multiplayer) return s;
  return { ...s, warAlertsRead: nav.state.warAlertsRead };
}

export function useAlertRead(): (id: string) => boolean {
  const nav = useContext(WarAlertContext);
  return (id) => !!nav?.state && isWarAlertRead(nav.state, id);
}

export function WarAlertCards({ alerts, now, focusMap, openRally, extraReadIds = [] }: {
  alerts: WarAlert[]; now: number; focusMap?: (x: number, y: number, id: string | null) => void;
  openRally?: (id: string | null) => void; extraReadIds?: string[];
}) {
  const nav = useContext(WarAlertContext);
  const isRead = useAlertRead();
  useReadVisibleAlerts([...alerts.map((a) => a.id), ...extraReadIds]);
  return <>{alerts.map((a) => {
    const read = isRead(a.id);
    return (
      <div className={'card ally-alert war-alert ' + (a.type === 'rally' ? 'war-rally' : 'war-danger') + (read ? ' war-read' : ' war-unread')}
        key={a.id} data-war-alert={a.id} data-read={read ? 'true' : 'false'}
        onClick={() => { if (!read) nav?.markRead?.([a.id]); }}>
        <div className="row between war-alert-head">
          <b>{icon(a)} {a.title}</b>
          <span className="war-alert-time">{warAlertTime(a, now)}</span>
        </div>
        <div className="war-alert-text">{a.text}</div>
        {read && <div className="war-alert-read-label">✓ Read</div>}
        <div className="row war-alert-actions"><WarAlertActions a={a} now={now} focusMap={focusMap} openRally={openRally} /></div>
      </div>
    );
  })}</>;
}

const SEEN_KEY = 'realm-wars-alliance-alerts-seen';
const SHOW_MS = 8000;

function loadSeen(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-300) : [];
  } catch { return []; }
}

/** One pop-up per march or rally. It disappears when read, or as soon as that march or rally ends. */
export function WarAlertBanner({ s, now, scope, viewingReports = false }: { s: GameState; now: number; scope: string; viewingReports?: boolean }) {
  const alerts = warAlerts(s);
  const nav = useContext(WarAlertContext);
  // Remember which pop-ups already appeared, so an unread alert still times out without repeating.
  const seen = useRef<Set<string> | null>(null);
  if (!seen.current) seen.current = new Set(loadSeen());
  const [queue, setQueue] = useState<string[]>([]);
  const keyOf = (a: WarAlert) => scope + '|' + a.id;
  const signature = scope + '|' + alerts.map((a) => a.id).join(',');

  useEffect(() => {
    const known = seen.current!;
    const fresh: string[] = [];
    let changed = false;
    const live = new Set(alerts.map(keyOf));
    for (const k of known) {
      if (k.startsWith(scope + '|') && !live.has(k)) { known.delete(k); changed = true; }
    }
    for (const a of alerts) {
      const k = keyOf(a);
      if (known.has(k)) continue;
      known.add(k);
      changed = true;
      if (!(a.type === 'rally' && a.mine) && !isWarAlertRead(s, a.id) && !viewingReports) fresh.push(k);
    }
    if (changed) {
      try { localStorage.setItem(SEEN_KEY, JSON.stringify([...known].slice(-300))); } catch { /* storage unavailable */ }
    }
    setQueue((q) => {
      const next = [...q.filter((k) => live.has(k)), ...fresh.filter((k) => !q.includes(k))];
      return next.length === q.length && next.every((k, i) => k === q[i]) ? q : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const pending = queue.map((k) => alerts.find((a) => keyOf(a) === k))
    .filter((a): a is WarAlert => !!a && !isWarAlertRead(s, a.id));
  // Defense warnings take priority over new rally calls.
  const current = pending.find((a) => a.type !== 'rally') ?? pending[0];
  const currentKey = current ? keyOf(current) : null;

  useEffect(() => {
    if (!currentKey) return;
    const t = window.setTimeout(() => setQueue((q) => q.filter((k) => k !== currentKey)), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [currentKey]);

  if (!current || !nav) return null;
  const dismiss = () => {
    nav.markRead?.([current.id]);
    setQueue((q) => q.filter((k) => k !== currentKey));
  };
  return (
    <div className={'war-banner ' + (current.type === 'rally' ? 'war-rally' : 'war-danger')} role={current.type === 'rally' ? 'status' : 'alert'}
      data-war-alert={current.id} tabIndex={0}
      onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) dismiss(); }}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ')) { e.preventDefault(); dismiss(); } }}>
      <button type="button" className="war-banner-close" aria-label="Dismiss alliance alert" title="Dismiss" onClick={dismiss}>✕</button>
      <div className="war-alert-head row between"><b>{icon(current)} {current.title}</b></div>
      <div className="war-alert-text">{current.text}</div>
      <div className="war-alert-time war-banner-time">{warAlertTime(current, now)}</div>
      <div className="row war-alert-actions">
        <WarAlertActions a={current} now={now} done={dismiss} />
        {pending.length > 1 && <button type="button" className="btn small gold" onClick={() => { nav.markRead?.(pending.map((a) => a.id)); setQueue([]); nav.openReports(); }}>+{pending.length - 1} more</button>}
      </div>
    </div>
  );
}
