import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BUILDINGS, BUILDING_IDS, type BuildingId } from '../game/config/buildings';
import { playerTown } from '../game/sim/engine';
import type { GameState } from '../game/sim/types';
import { asset, RES_ICON } from './assets';
import { BUILDING_HOW_IT_WORKS, chartCostEntries, chartTimeText, chartUnlockText, getBuildingChart } from './buildingCharts';
import { Updates, UpdatesDot } from './Updates';
import './help.css';

export function SettingsTabs({ s, children }: { s: GameState; children: ReactNode }) {
  const [tab, setTab] = useState<'general' | 'help' | 'updates'>('general');
  return (
    <>
      <div className="tabs settings-tabs" role="tablist" aria-label="Settings">
        <button type="button" role="tab" aria-selected={tab === 'general'} className={'tab' + (tab === 'general' ? ' active' : '')} onClick={() => setTab('general')}>General</button>
        <button type="button" role="tab" aria-selected={tab === 'help'} className={'tab' + (tab === 'help' ? ' active' : '')} onClick={() => setTab('help')}>Help</button>
        <button type="button" role="tab" aria-selected={tab === 'updates'} className={'tab' + (tab === 'updates' ? ' active' : '')} onClick={() => setTab('updates')}>Updates<UpdatesDot /></button>
      </div>
      <div role="tabpanel">{tab === 'general' ? children : tab === 'help' ? <BuildingHelp s={s} /> : <Updates />}</div>
    </>
  );
}

export function BuildingHelpChart({ s, id }: { s: GameState; id: BuildingId }) {
  const town = playerTown(s);
  const chart = getBuildingChart(s, town, id);
  const def = BUILDINGS[id];
  const current = town.buildings[id] ?? 0;
  const unlock = chartUnlockText(id);
  return (
    <div className="help-detail">
      <h3 style={{ margin: '10px 0 6px' }}>{def.name}</h3>
      <p style={{ margin: '0 0 6px' }}>{def.desc}</p>
      {BUILDING_HOW_IT_WORKS[id] && <p className="muted" style={{ fontSize: 12, margin: '0 0 6px' }}><b>How it works:</b> {BUILDING_HOW_IT_WORKS[id]}</p>}
      {unlock && <p className="muted" style={{ fontSize: 12, margin: '0 0 6px' }}>{unlock}</p>}
      <p className="muted" style={{ fontSize: 11, margin: '0 0 6px' }}>Each row shows the cost and time to reach that level with your current bonuses. Your current level is highlighted. Swipe sideways for more columns.</p>
      <div className="help-chart-scroll" tabIndex={0} role="region" aria-label={def.name + ' upgrade chart'}>
        <table className="help-chart">
          <thead>
            <tr>
              <th scope="col" className="help-level help-level-head">Lv</th>
              {chart.columns.map((c) => <th scope="col" key={c}>{c}</th>)}
              <th scope="col">Upgrade cost</th>
              <th scope="col">Build time</th>
            </tr>
          </thead>
          <tbody>
            {chart.rows.map((r) => (
              <tr key={r.level} className={r.level === current ? 'help-current' : undefined} aria-current={r.level === current ? 'true' : undefined}>
                <th scope="row" className="help-level" style={{ top: 'auto', zIndex: 1 }}>{r.level}</th>
                {chart.columns.map((c) => <td key={c}>{r.values[c] ?? '—'}</td>)}
                <td><div className="help-cost">{chartCostEntries(r.cost).map(([res, n]) => <span key={res} title={n.toLocaleString('en-US') + ' ' + res}><img src={asset(RES_ICON[res])} alt={res} />{n.toLocaleString('en-US')}</span>)}</div></td>
                <td style={{ whiteSpace: 'nowrap' }}>{chartTimeText(r.timeMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function BuildingHelp({ s }: { s: GameState }) {
  const [selected, setSelected] = useState<BuildingId | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const town = playerTown(s);
  useEffect(() => {
    const panel = root.current?.closest('.panel');
    if (panel) panel.scrollTop = 0;
  }, [selected]);
  if (selected) {
    return (
      <div ref={root}>
        <div className="help-back"><button type="button" className="btn small" onClick={() => setSelected(null)}>← All buildings</button></div>
        <BuildingHelpChart s={s} id={selected} />
      </div>
    );
  }
  return (
    <div ref={root}>
      <p style={{ marginTop: 0 }}>Choose a building to see what every level provides.</p>
      <div className="help-list">
        {BUILDING_IDS.map((id) => {
          const def = BUILDINGS[id];
          const level = town.buildings[id] ?? 0;
          return (
            <button type="button" key={id} className="help-item" data-help-building={id} onClick={() => setSelected(id)}>
              <img src={asset(def.art)} alt="" />
              <span><b>{def.name}</b><small>{level > 0 ? 'Level ' + level : 'Not built'}</small></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
