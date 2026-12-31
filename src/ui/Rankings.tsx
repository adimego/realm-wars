import { useEffect, useMemo, useRef, useState } from 'react';
import { RANKING_TOP, type RankingEntry, type RankingView } from '../game/sim/rankings';
import './rankings.css';

type Tab = 'lordPower' | 'alliancePower' | 'lordKills' | 'allianceKills';
const TABS: { id: Tab; label: string }[] = [
  { id: 'lordPower', label: 'Lord Power' },
  { id: 'alliancePower', label: 'Alliance Power' },
  { id: 'lordKills', label: 'Lord Kills' },
  { id: 'allianceKills', label: 'Alliance Kills' },
];
const n = (v: number) => Math.round(v).toLocaleString('en-US');

function remaining(ms: number): string {
  const mins = Math.max(0, Math.ceil(ms / 60_000));
  if (mins >= 60) return '1 hr';
  if (mins <= 0) return 'less than 1 min';
  return mins + ' min';
}

export function Rankings({ view, close, back, serverTime }: { view: RankingView | undefined; close: () => void; back: () => void; serverTime?: number }) {
  const [tab, setTab] = useState<Tab>('lordPower');
  const [clock, setClock] = useState(() => Date.now());
  const offset = useRef(0);
  useEffect(() => {
    if (serverTime) offset.current = serverTime - Date.now();
  }, [serverTime]);
  useEffect(() => {
    const iv = setInterval(() => setClock(Date.now()), 15_000);
    return () => clearInterval(iv);
  }, []);
  const now = clock + offset.current;

  const isKills = tab === 'lordKills' || tab === 'allianceKills';
  const isAlliance = tab === 'alliancePower' || tab === 'allianceKills';
  const ownId = isAlliance ? view?.viewerAlliance ?? null : view?.viewer ?? null;
  const rank = (e: RankingEntry) => isKills ? e.killRank : e.powerRank;

  const board = useMemo(() => {
    if (!view) return [] as RankingEntry[];
    const list = isAlliance ? view.alliances : view.lords;
    return [...list].sort((a, b) => (isKills ? a.killRank - b.killRank : a.powerRank - b.powerRank));
  }, [view, isAlliance, isKills]);
  const top = board.filter((e) => rank(e) <= RANKING_TOP);
  const own = ownId ? board.find((e) => e.id === ownId) : undefined;

  const listRef = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLDivElement>(null);
  const [pin, setPin] = useState(false);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [tab]);
  useEffect(() => {
    const check = () => {
      const list = listRef.current, row = ownRef.current;
      if (!own) { setPin(false); return; }
      if (!list || !row) { setPin(true); return; }
      const a = list.getBoundingClientRect(), b = row.getBoundingClientRect();
      // Pin when less than most of the viewer's row is inside the scrolling list.
      const visible = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      setPin(visible < b.height * 0.6);
    };
    check();
    const list = listRef.current;
    list?.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    if (ro && list) ro.observe(list);
    return () => {
      list?.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
      ro?.disconnect();
    };
  }, [tab, view, ownId, pin]);

  const row = (e: RankingEntry, pinned = false) => {
    const mine = e.id === ownId;
    const dir = e.rankChange;
    return (
      <div key={(pinned ? 'pin-' : '') + e.id} ref={!pinned && mine ? ownRef : undefined}
        className={'rank-row' + (mine ? ' rank-mine' : '') + (rank(e) <= 3 ? ' rank-top rank-' + rank(e) : '')}
        aria-current={mine ? 'true' : undefined} role="row">
        <div className="rank-pos" role="cell">{rank(e)}</div>
        <div className="rank-name" role="cell">
          <div className="rank-title">{e.tag ? <span className="rank-tag">[{e.tag}] </span> : null}{e.name}{mine && <span className="rank-you">{isAlliance ? ' Yours' : ' You'}</span>}</div>
          {isKills
            ? <div className="rank-sub">{n(e.wounded)} wounded · {n(e.killed)} killed</div>
            : <div className="rank-sub">{e.powerChange > 0 ? '+' + n(e.powerChange) : e.powerChange < 0 ? '−' + n(-e.powerChange) : 'No change'}{e.powerChange !== 0 ? ' power' : ''}</div>}
        </div>
        {!isKills && (
          <div className={'rank-change ' + (dir > 0 ? 'up' : dir < 0 ? 'down' : 'same')} role="cell"
            aria-label={e.rankChange > 0 ? 'Up ' + e.rankChange + ' ranks' : e.rankChange < 0 ? 'Down ' + -e.rankChange + ' ranks' : 'Rank unchanged'}>
            {dir > 0 ? '▲' : dir < 0 ? '▼' : '–'}{e.rankChange !== 0 ? <small>{Math.abs(e.rankChange)}</small> : null}
          </div>
        )}
        <div className="rank-value" role="cell">{n(isKills ? e.wounded + e.killed : e.power)}</div>
      </div>
    );
  };

  return (
    <div className="panel-back rankings-back" onClick={close}>
      <div className="panel rankings-panel" role="dialog" aria-label="Rankings" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <button type="button" className="rankings-back-btn" onClick={back} aria-label="Back to menu">‹</button>
          <h2>🏆 Rankings</h2>
          <button type="button" className="close" onClick={close} aria-label="Close">✕</button>
        </div>
        <div className="rankings-body">
          <div className="rankings-tabs" role="tablist" aria-label="Ranking boards">
            {TABS.map((t) => (
              <button type="button" key={t.id} role="tab" aria-selected={tab === t.id}
                className={'tab' + (tab === t.id ? ' active' : '')} onClick={() => setTab(t.id)}>{t.label}</button>
            ))}
          </div>
          {view ? (
            <>
              <div className="rankings-time">Updated {Math.max(0, Math.floor((now - view.updatedAt) / 60_000))} min ago · next update in {remaining(view.nextAt - now)}</div>
              <div className={'rankings-table' + (isKills ? ' kills' : '')} role="table" aria-label={TABS.find((t) => t.id === tab)!.label}>
                <div className="rank-row rank-head" role="row">
                  <div role="columnheader">#</div>
                  <div role="columnheader">{isAlliance ? 'Alliance' : 'Lord'}</div>
                  {!isKills && <div role="columnheader" className="rank-change">Move</div>}
                  <div role="columnheader" className="rank-value">{isKills ? 'Defeated' : 'Power'}</div>
                </div>
                <div className="rankings-list" ref={listRef} role="rowgroup">
                  {top.map((e) => row(e))}
                  {top.length === 0 && <p className="muted rankings-empty">No {isAlliance ? 'alliances' : 'lords'} ranked yet.</p>}
                </div>
                {pin && own && <div className="rankings-pinned"><div className="rankings-pin-label">{isAlliance ? 'Your alliance' : 'Your rank'}</div>{row(own, true)}</div>}
              </div>
              {isAlliance && !view.viewerAlliance && <div className="rankings-note">You are not in an alliance.</div>}
              {!isAlliance && !own && <div className="rankings-note">You will appear at the next hourly update.</div>}
              <div className="rankings-note">
                {isKills
                  ? 'Enemy lords’ troops wounded or killed in battles between lords. Monster hunts do not count.'
                  : 'Power counts all your healthy troops at home and away, plus buildings, research and heroes.'}
                {' '}Top {RANKING_TOP} shown.
              </div>
            </>
          ) : <p className="muted">Rankings are not available yet.</p>}
        </div>
      </div>
    </div>
  );
}
