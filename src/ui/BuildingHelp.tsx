import { CASUALTY_ORDER_TEXT } from '../game/sim/tierCasualties';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BUILDINGS, BUILDING_IDS, type BuildingId } from '../game/config/buildings';
import { playerTown, researchCost } from '../game/sim/engine';
import { RESEARCH, RESEARCH_IDS } from '../game/config/research';
import { RESEARCH_COST_TIERS, ALLIANCE_RESEARCH_GOLD_SHARE } from '../game/config/researchCosts';
import { MARKET_REF_VALUE } from '../game/config/marketValues';
import { ALLIANCE_RESEARCH_LIST, ALLIANCE_RESEARCH_IDS, allianceResearchCost } from '../game/config/allianceResearch';
import type { GameState } from '../game/sim/types';
import { asset, RES_ICON } from './assets';
import { BUILDING_HOW_IT_WORKS, chartCostEntries, chartTimeText, chartUnlockText, getBuildingChart } from './buildingCharts';
import { Updates, UpdatesDot } from './Updates';
import { INCOME_GATE, INCOME_FORTRESS, INCOME_WATCHPOST, INCOME_DOCK } from '../game/sim/territory';
import { LANDMARK_TREASURY_INCOME } from '../game/sim/landmarks';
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

const MIX_KEYS = ['food', 'wood', 'stone', 'gold'] as const;
function mixPercentages(costs: Partial<Record<(typeof MIX_KEYS)[number], number>>[]): string[] {
  const sums = MIX_KEYS.map((k) => costs.reduce((n, c) => n + (c[k] ?? 0), 0));
  const total = sums.reduce((a, b) => a + b, 0);
  const raw = sums.map((n) => total ? 100 * n / total : 0);
  const rounded = raw.map(Math.floor);
  let left = total ? 100 - rounded.reduce((a, b) => a + b, 0) : 0;
  const order = raw.map((_, i) => i).sort((a, b) => (raw[b] - rounded[b]) - (raw[a] - rounded[a]));
  for (const i of order) { if (left <= 0) break; rounded[i]++; left--; }
  return rounded.map((n) => n + '%');
}

export function ResearchCostHelp() {
  const alliance: { wood: number; stone: number; gold: number }[] = [];
  for (const id of ALLIANCE_RESEARCH_IDS) {
    const def = ALLIANCE_RESEARCH_LIST.find((r) => r.id === id)!;
    for (let l = 1; l <= def.maxLevel; l++) alliance.push(allianceResearchCost(id, l));
  }
  return (
    <section style={{ marginTop: 14 }} aria-label="Research cost mix">
      <h3 style={{ margin: '10px 0 6px' }}>Research costs</h3>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 6px' }}>
        Average share of each resource. Early research uses mostly food and wood; higher levels use more gold.
        Because gold is scarcer, higher levels take fewer resources overall than they would with the early-level mix. Marketplace values: food {MARKET_REF_VALUE.food}, wood {MARKET_REF_VALUE.wood}, stone {MARKET_REF_VALUE.stone}, gold {MARKET_REF_VALUE.gold}.
        The exact mix varies by research.
      </p>
      <div className="help-chart-scroll" tabIndex={0} role="region" aria-label="Research cost mix chart">
        <table className="help-chart">
          <thead><tr><th scope="col">Research</th><th scope="col">Food</th><th scope="col">Wood</th><th scope="col">Stone</th><th scope="col">Gold</th></tr></thead>
          <tbody>
            {RESEARCH_COST_TIERS.map((tier) => {
              const costs = [];
              for (let l = tier.min; l <= tier.max; l++) for (const r of RESEARCH_IDS) if (l <= RESEARCH[r].maxLevel) costs.push(researchCost(r, l));
              return <tr key={tier.min}><th scope="row">Lv {tier.min}–{tier.max}</th>{mixPercentages(costs).map((v, i) => <td key={MIX_KEYS[i]}>{v}</td>)}</tr>;
            })}
            <tr><th scope="row">Alliance Research</th>{mixPercentages(alliance).map((v, i) => <td key={MIX_KEYS[i]}>{v}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
        Alliance Research uses the Alliance Treasury. About {Math.round(ALLIANCE_RESEARCH_GOLD_SHARE * 100)}% of its value is paid in gold, with the rest in wood and stone.
        Each held gate adds {INCOME_GATE.wood} wood, {INCOME_GATE.stone} stone and {INCOME_GATE.gold} gold per hour;
        each connected Shrine adds {LANDMARK_TREASURY_INCOME.shrine.wood} wood, {LANDMARK_TREASURY_INCOME.shrine.stone} stone and {LANDMARK_TREASURY_INCOME.shrine.gold} gold per hour, before alliance bonuses.
      </p>
    </section>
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
      {id === 'academy' && <ResearchCostHelp />}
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
      <section style={{ marginBottom: 14 }} data-testid="help-battle-casualties">
        <h3 style={{ marginTop: 0 }}>Battle casualties</h3>
        <p className="muted" style={{ fontSize: 12 }}>
          {CASUALTY_ORDER_TEXT} This applies to attackers and defenders in every battle, including rallies, reinforcement garrisons and expeditions. Lower-tier troops protect your higher-tier troops.
          In battles between lords, 80% of defender casualties are wounded and 20% die; 40% of attacker casualties are wounded and 60% die. Wounded troops beyond the Hospital's free beds are lost.
        </p>
      </section>
      <section style={{ marginBottom: 14 }} data-testid="help-emergency-repair">
        <h3>Emergency Repair</h3>
        <p className="muted" style={{ fontSize: 12 }}>
          Emergency Repair spends Alliance Treasury resources to put out a burning Alliance Fortress or Frontier Watchpost. After each repair, that structure cannot use Emergency Repair again for 30 minutes. Each structure has its own cooldown, and the repair button shows the time remaining. Reinforcements can still put out the fire during the cooldown. Rebuilding a burned-down Fortress is not affected.
        </p>
      </section>
      <section style={{ marginBottom: 14 }} data-testid="help-alliance-income">
        <h3>Alliance Treasury income</h3>
        <p className="muted" style={{ fontSize: 12 }}>
          Holdings supply different resources, so holding a mix keeps the Alliance Treasury balanced. The Alliance Fortress supplies a large, steady amount of every resource, especially stone. Frontier Watchposts mainly supply wood, Gates supply stone, Docks supply wood and gold, Shrines mainly supply gold, Sanctums supply stone and gold, and the Grand Palace supplies all three.
          Docks pay this income while connected to your territory, in addition to their trade tariffs.
        </p>
        <div className="help-chart-scroll" tabIndex={0} role="region" aria-label="Alliance Treasury income">
          <table className="help-chart">
            <thead><tr><th scope="col">Holding (per hour, before bonuses)</th><th scope="col">Wood</th><th scope="col">Stone</th><th scope="col">Gold</th></tr></thead>
            <tbody>
              {([['Alliance Fortress', INCOME_FORTRESS], ['Frontier Watchpost', INCOME_WATCHPOST], ['Gate', INCOME_GATE], ['Dock', INCOME_DOCK], ['Shrine', LANDMARK_TREASURY_INCOME.shrine], ['Sanctum', LANDMARK_TREASURY_INCOME.sanctum], ['Grand Palace', LANDMARK_TREASURY_INCOME.citadel]] as const).map(([name, inc]) => (
                <tr key={name}><th scope="row">{name}</th><td>{inc.wood}</td><td>{inc.stone}</td><td>{inc.gold}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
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
