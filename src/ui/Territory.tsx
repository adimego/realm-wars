import { structureAllianceName } from '../game/sim/kingdom';
import { useState } from 'react';
import type { GameState, Troops } from '../game/sim/types';
import { playerTown, heroBusy, allianceKeyOf, startMarch, zoneLabel, zoneAt } from '../game/sim/engine';
import {
  structureById, isConnected, donateToTreasury, sendBuilders, extinguishStructure, demolishStructure, rebuildFortress,
  recallStructureGarrison, watchpostCost, fortressRebuildCost, territorySummaryFor, canPlaceWatchpost, canPlaceFortress,
  placeWatchpost, placeFortress, previewReaches, nearestConnected, wouldConnect,
  type TerritoryStructure, allianceTerritory, emergencyRepair, emergencyRepairCost, proclaimAllianceDecree,
  ALLIANCE_DECREE_COST, ALLIANCE_WAR_BANNER_BONUS, ALLIANCE_HARVEST_BONUS,
} from '../game/sim/territory';
import { UNIT_IDS, UNITS } from '../game/config/units';
import type { Act } from './Alliance';
import { RallyLauncher } from './Alliance';
import { dur, fmt } from './format';
import { territorySprite, territoryColorOf } from './pixi/territoryBorders';
import { asset } from './assets';
import { StructureScoutsCard } from './Scouts';

const nameOf = (st: TerritoryStructure) => (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost');
const tres = (t: { wood: number; stone: number; gold: number }) => fmt(Math.round(t.wood)) + ' wood · ' + fmt(Math.round(t.stone)) + ' stone · ' + fmt(Math.round(t.gold)) + ' gold';

/** Selection panel for an Alliance Fortress or Frontier Watchpost. */
export function TerritoryPanel({ s, now, id, close, act, onRelocateHere }: { s: GameState; now: number; id: string; close: () => void; act: Act; onRelocateHere?: (x: number, y: number) => void }) {
  const st = structureById(s, id);
  const p = playerTown(s);
  const [troops, setTroops] = useState<Troops>({});
  if (!st) return null;
  const mine = st.allianceKey === allianceKeyOf(s, 'player');
  const conn = isConnected(s, st);
  const chosen: Troops = {};
  let total = 0;
  for (const u of UNIT_IDS) { const n = Math.min(troops[u] ?? 0, p.troops[u] ?? 0); if (n > 0) { chosen[u] = n; total += n; } }
  const garrison = UNIT_IDS.reduce((a, u) => a + (st.garrison[u] ?? 0), 0);
  const myStationed = (st.garrisonBy ?? []).find((g) => g.owner === 'player');
  const send = (kind: 'attack' | 'reinforce') => {
    const err = act((stt, t) => startMarch(stt, 'player', { kind, targetId: st.id, troops: chosen, heroId: null }, t), kind === 'attack' ? '⚔️ Attack march dispatched' : '🛡️ Reinforcements marching', { type: 'send_march', kind, targetId: st.id, troops: chosen, heroId: null });
    if (!err) close();
  };
  return (
    <div className="panel-back target-sheet-back" onClick={close}>
      <div className="panel target-sheet territory-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <img className="stronghold-thumb" src={asset(territorySprite(st.kind, territoryColorOf(s, st.allianceKey)))} alt="" />
          <h2>{nameOf(st)}</h2>
          <button className="close" onClick={close}>✕</button>
        </div>
        <div className="panel-body">
          <div className="mon-meta row">
            <span className="pill">{structureAllianceName(s, st.id, st.allianceKey)}</span>
            <span className="pill">{zoneLabel(zoneAt(st.x, st.y))}</span>
            <span className={'pill ' + (st.status === 'burning' ? 'holder-rival' : '')}>
              {st.status === 'building' ? 'Under construction' : st.status === 'burning' ? '🔥 Burning' : st.status === 'ruined' ? 'Burned down' : conn ? 'Connected' : 'Disconnected'}
            </span>
          </div>
          {(st.status === 'building' || st.status === 'burning' || (!conn && st.disconnectedAt !== null)) && <div className="card">
            {st.status === 'building' && <> Building — completes in <b>{dur(Math.max(0, st.buildEndsAt - now))}</b>{st.builders.length ? ' · ' + st.builders.length + '/4 allied builder groups helping' : ''}.</>}
            {st.status === 'burning' && st.burnEndsAt !== null && <> The fire consumes it in <b>{dur(Math.max(0, st.burnEndsAt - now))}</b> unless reinforcements extinguish it.</>}
            {st.status !== 'building' && !conn && st.disconnectedAt !== null && <> Cut off from the Alliance Fortress — no bonuses, relocation or income here; it crumbles if not reconnected.</>}
          </div>}
          <StructureScoutsCard s={s} id={st.id} act={act} />
          <div className="card">
            <b>Garrison:</b> {garrison} troops{myStationed ? ' (including yours)' : ''}
            <div className="muted">{UNIT_IDS.filter((u) => (st.garrison[u] ?? 0) > 0).map((u) => st.garrison[u] + ' ' + UNITS[u].name).join(', ') || 'No troops stationed — a small local watch defends it.'}</div>
          </div>
          {st.status !== 'ruined' && (
            <div className="card troop-card">
              <b>{mine ? 'Troops to reinforce' : 'Troops to attack'}</b>
              {UNIT_IDS.filter((u) => (p.troops[u] ?? 0) > 0).map((u) => (
                <div className="row troop-row" key={u} style={{ marginTop: 4 }}>
                  <span style={{ width: 110 }}>{UNITS[u].name} <span className="muted">/{p.troops[u]}</span></span>
                  <input type="range" min={0} max={p.troops[u]} value={Math.min(troops[u] ?? 0, p.troops[u] ?? 0)} onChange={(e) => setTroops({ ...troops, [u]: +e.target.value })} />
                  <input type="number" min={0} max={p.troops[u]} value={Math.min(troops[u] ?? 0, p.troops[u] ?? 0)} onChange={(e) => setTroops({ ...troops, [u]: Math.max(0, Math.min(p.troops[u] ?? 0, Math.floor(+e.target.value || 0))) })} />
                </div>
              ))}
              <div className="row" style={{ marginTop: 6, gap: 6, flexWrap: 'wrap' }}>
                {mine
                  ? <button type="button" className="btn gold small" disabled={total <= 0 || st.status === 'building'} onClick={() => send('reinforce')}>{st.status === 'burning' ? '🛡️ Reinforce & Extinguish' : '🛡️ Reinforce'}</button>
                  : <button type="button" className="btn red small" disabled={total <= 0 || st.status === 'building'} onClick={() => send('attack')}>⚔️ Attack</button>}
                {!mine && st.status !== 'building' && <RallyLauncher s={s} targetId={st.id} troops={chosen} heroId={s.heroes.find((h) => h.unlocked && !heroBusy(s, 'player', h.id))?.id ?? null} act={act} onLaunched={close} />}
              </div>
            </div>
          )}
          {mine && (
            <div className="card">
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {st.status === 'building' && <button type="button" className="btn small" disabled={st.builders.includes('player') || st.builders.length >= 4} onClick={() => act((stt, t) => sendBuilders(stt, 'player', st.id, t), '🔨 Builders sent (−10% remaining time)', { type: 'game_action', action: 'send_builders', args: [st.id] })}>🔨 Send Builders</button>}
                {st.status === 'burning' && <button type="button" className="btn small" onClick={() => act((stt, t) => extinguishStructure(stt, 'player', st.id, t), 'Fire extinguished', { type: 'game_action', action: 'extinguish_structure', args: [st.id] })}>🧯 Extinguish</button>}
                {st.status === 'ruined' && <button type="button" className="btn gold small" onClick={() => act((stt, t) => rebuildFortress(stt, 'player', t), 'Fortress rebuild started', { type: 'game_action', action: 'rebuild_fortress', args: [] })}>🔧 Repair Fortress ({tres(fortressRebuildCost())})</button>}
                {myStationed && <button type="button" className="btn small" onClick={() => act((stt, t) => recallStructureGarrison(stt, 'player', st.id, t), 'Garrison recalled', { type: 'game_action', action: 'recall_structure_garrison', args: [st.id] })}>Recall my troops</button>}
                {st.kind === 'watchpost' && <button type="button" className="btn small red" onClick={() => { if (confirm('Demolish this Frontier Watchpost?')) { act((stt, t) => demolishStructure(stt, 'player', st.id, t), 'Watchpost demolished', { type: 'game_action', action: 'demolish_structure', args: [st.id] }); close(); } }}>Demolish</button>}
                {onRelocateHere && conn && st.status !== 'building' && <button type="button" className="btn small blue" onClick={() => { close(); onRelocateHere(st.x, st.y); }}>🏰 Relocate Here</button>}
              </div>
            </div>
          )}
          <div className="card lm-buff muted" style={{ fontSize: 12 }}>
            Connected territory grants +15% gathering speed, +10% march speed for marches starting or ending inside it, and +10% home-turf defense.
          </div>
        </div>
      </div>
    </div>
  );
}

export interface PlaceMode { active: boolean; kind: 'fortress' | 'watchpost'; pick: { x: number; y: number } | null }

/** Placement banner with live validity, connection and gate/landmark reach. */
export function TerritoryPlaceBanner({ s, now, mode, onCancel, onConfirm }: { s: GameState; now: number; mode: PlaceMode; onCancel: () => void; onConfirm: () => void }) {
  const pick = mode.pick;
  const chk = pick ? (mode.kind === 'fortress' ? canPlaceFortress(s, 'player', pick.x, pick.y) : canPlaceWatchpost(s, 'player', pick.x, pick.y, now)) : null;
  const ok = !!chk && chk.ok;
  const reach = pick && mode.kind === 'watchpost' ? previewReaches(s, pick.x, pick.y) : [];
  const near = pick && mode.kind === 'watchpost' ? nearestConnected(s, 'player', pick.x, pick.y) : null;
  const linked = pick && mode.kind === 'watchpost' ? wouldConnect(s, 'player', pick.x, pick.y) : false;
  const cost = watchpostCost(s, 'player');
  return (
    <div className="reloc-banner territory-banner" role="region" aria-label="Place alliance structure" onPointerDown={(e) => e.stopPropagation()}>
      <div className="reloc-title"><b>{mode.kind === 'fortress' ? '🏰 Place Alliance Fortress' : '🗼 Place Frontier Watchpost'}</b>{!pick ? <span> — Tap an open spot</span> : null}</div>
      {pick && chk && <div className={'reloc-status' + (ok ? ' good' : ' bad')} aria-live="polite">{ok ? '✓ Valid spot' + (mode.kind === 'watchpost' ? (linked ? ' · connected to ' + (near ? nameOf(near) : 'your network') : '') : '') : chk.ok ? '' : chk.reason}</div>}
      {pick && reach.length > 0 && <div className="reloc-note">Reaches {reach.filter((r) => r.kind === 'gate').length} gate(s) and {reach.filter((r) => r.kind === 'landmark').length} landmark(s){reach.some((r) => r.kind === 'dock') ? ' and ' + reach.filter((r) => r.kind === 'dock').length + ' dock(s)' : ''} within assault range.</div>}
      <div className="reloc-actions">
        <button type="button" className="btn gold small" disabled={!ok} onClick={onConfirm}>Confirm</button>
        <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
      </div>
      <div className="reloc-note muted">{mode.kind === 'fortress' ? 'Free · 60 real min build' : 'Cost ' + tres(cost) + ' from the Alliance Treasury'} · green ring = valid</div>
    </div>
  );
}

export function placeHere(s: GameState, mode: PlaceMode, now: number): string | null {
  if (!mode.pick) return 'Pick a spot first.';
  return mode.kind === 'fortress' ? placeFortress(s, 'player', mode.pick.x, mode.pick.y, now) : placeWatchpost(s, 'player', mode.pick.x, mode.pick.y, now);
}

/** Alliance tab: Territory & Treasury section. */
export function TerritorySection({ s, now, act, focusMap, onPlace }: { s: GameState; now: number; act: Act; focusMap: (x: number, y: number, id?: string) => void; onPlace: (kind: 'fortress' | 'watchpost') => void }) {
  const [don, setDon] = useState({ wood: 1000, stone: 1000, gold: 500 });
  if (!s.alliance?.founded) return null;
  const sum = territorySummaryFor(s, 'player', now);
  const hasFort = sum.structures.some((x) => x.kind === 'fortress');
  return (
    <div className="card territory-section">
      <h3>🗺️ Territory & Treasury</h3>
      <div>Alliance Treasury: <b>{tres(sum.treasury)}</b></div>
      <div className="muted" style={{ fontSize: 12 }}>Passive income: +{tres(sum.income)} per hour</div>
      <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
        {(['wood', 'stone', 'gold'] as const).map((k) => (
          <label key={k} style={{ fontSize: 12 }}>{k} <input type="number" min={0} style={{ width: 70 }} value={don[k]} onChange={(e) => setDon({ ...don, [k]: Math.max(0, Math.floor(+e.target.value || 0)) })} /></label>
        ))}
        <button type="button" className="btn small gold" onClick={() => act((st, t) => donateToTreasury(st, 'player', don, t), '🎁 Donated to the Alliance Treasury', { type: 'game_action', action: 'donate_treasury', args: [{ wood: don.wood, stone: don.stone, gold: don.gold }] })}>Donate</button>
      </div>
      <div style={{ marginTop: 6 }}>Frontier Watchposts: <b>{sum.count} / {sum.cap}</b> · next costs {tres(watchpostCost(s, 'player'))}</div>
      {!hasFort && <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>Choose a spot on the map for your free Alliance Fortress. It takes 60 minutes to build; after that you can build Watchposts.</div>}
      <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
        {!hasFort && <button type="button" className="btn small gold" onClick={() => onPlace('fortress')}>🏰 Place Fortress</button>}
        <button type="button" className="btn small gold" disabled={!hasFort} onClick={() => onPlace('watchpost')}>🗼 Place Watchpost</button>
      </div>
      <div style={{ marginTop: 6 }}>
        {sum.structures.map((st) => (
          <button type="button" key={st.id} className="btn small" style={{ display: 'block', marginTop: 3, textAlign: 'left', width: '100%' }} onClick={() => focusMap(st.x, st.y, st.id)}>
            {st.kind === 'fortress' ? '🏰 Alliance Fortress' : '🗼 Frontier Watchpost'} · {zoneLabel(zoneAt(st.x, st.y))} · {st.status === 'intact' ? (st.connected ? 'Connected' : 'Disconnected') : st.status}{st.foothold ? ' · Foothold' : ''}{st.status === 'building' ? ' · ' + dur(Math.max(0, st.buildEndsAt - now)) : ''}{st.status === 'burning' && st.burnEndsAt ? ' · ' + dur(Math.max(0, st.burnEndsAt - now)) : ''}
          </button>
        ))}
      </div>
      {(() => {
        const at = allianceTerritory(s, 'player');
        if (!at) return null;
        const cd = (at.decreeReadyAt ?? 0) - now;
        const damaged = at.structures.filter((x) => x.status === 'burning' || x.status === 'ruined');
        return (
          <div className="treasury-sink" style={{ marginTop: 8 }}>
            <b>🏦 Treasury spending</b>
            <div className="muted" style={{ fontSize: 12 }}>Alliance decrees cost {tres(ALLIANCE_DECREE_COST)} and last 4 game hours.</div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
              <button type="button" className="btn small gold" disabled={cd > 0 || (at.warBannerUntil ?? 0) > now} onClick={() => act((st, t) => proclaimAllianceDecree(st, 'player', 'war', t), '🚩 Alliance War Banner raised', { type: 'game_action', action: 'alliance_decree', args: ['war'] })}>🚩 War Banner (+{Math.round(ALLIANCE_WAR_BANNER_BONUS * 100)}% attack & defense){(at.warBannerUntil ?? 0) > now ? ' · ' + dur((at.warBannerUntil ?? 0) - now) : ''}</button>
              <button type="button" className="btn small gold" disabled={cd > 0 || (at.harvestUntil ?? 0) > now} onClick={() => act((st, t) => proclaimAllianceDecree(st, 'player', 'harvest', t), '🌾 Alliance Harvest Decree proclaimed', { type: 'game_action', action: 'alliance_decree', args: ['harvest'] })}>🌾 Harvest Decree (+{Math.round(ALLIANCE_HARVEST_BONUS * 100)}% gathering){(at.harvestUntil ?? 0) > now ? ' · ' + dur((at.harvestUntil ?? 0) - now) : ''}</button>
            </div>
            {cd > 0 && <div className="muted" style={{ fontSize: 12 }}>Next decree in {dur(cd)}</div>}
            <div style={{ marginTop: 6 }}>
              {damaged.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>🧯 Emergency Repair: no structures are burning or burned down.</div> : damaged.map((st) => (
                <div className="row between" key={st.id} style={{ marginTop: 3 }}>
                  <span>🔥 {nameOf(st)} · {st.status === 'ruined' ? 'burned down' : 'burning'}</span>
                  <button type="button" className="btn small" onClick={() => act((x, t) => emergencyRepair(x, 'player', st.id, t), '🧯 Emergency Repair complete', { type: 'game_action', action: 'emergency_repair', args: [st.id] })}>🧯 Repair ({tres(emergencyRepairCost(st, s))})</button>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Extend connected territory to a gate's ring to assault that gate. Shrines and Docks in your zone can be attacked directly; connect your territory to earn their income. Shrine buffs apply even when disconnected.</div>
    </div>
  );
}
