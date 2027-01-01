import { canManageAllianceDevelopment } from '../game/sim/allianceGenerals';
import type { HeroId } from '../game/config/heroes';
import { MarchTime, RecallGarrison, AttackHeroPicker } from './AttackGarrison';
import { AllianceHoldingsCard } from './AllianceHoldings';
import { structureAllianceName } from '../game/sim/kingdom';
import { useState } from 'react';
import type { GameState, Troops } from '../game/sim/types';
import { playerTown, heroBusy, allianceKeyOf, startMarch, zoneLabel, zoneAt } from '../game/sim/engine';
import {
  structureById, isConnected, donateToTreasury, sendBuilders, extinguishStructure, demolishStructure, rebuildFortress,
   watchpostCost, fortressRebuildCost, territorySummaryFor, canPlaceWatchpost, canPlaceFortress,
  placeWatchpost, placeFortress, previewReaches, nearestConnected, wouldConnect,
  type TerritoryStructure, allianceTerritory, emergencyRepair, emergencyRepairCost, emergencyRepairCooldown, proclaimAllianceDecree,
  ALLIANCE_DECREE_COST, ALLIANCE_WAR_BANNER_BONUS, ALLIANCE_HARVEST_BONUS,
  FORTRESS_MOVE_COST, fortressMoveBlock, canMoveFortressTo, moveFortress, cancelFortressMove, fortressMoveBuildMs,
  watchpostsAfterFortressMove, watchpostDismantleRefund, DISCONNECT_CRUMBLE_GAME_MIN, gameMinMs,
} from '../game/sim/territory';
import type { PlaceCheck } from '../game/sim/territory';
import { UNIT_IDS, UNITS } from '../game/config/units';
import type { Act } from './Alliance';
import { RallyLauncher } from './Alliance';
import { dur, fmt } from './format';
import { DurabilityBar } from './DurabilityBar';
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
  const [hero, setHero] = useState<HeroId | null>(() => s.heroes.find((h) => h.unlocked && !heroBusy(s, 'player', h.id))?.id ?? null);
  if (!st) return null;
  const mine = st.allianceKey === allianceKeyOf(s, 'player');
  const conn = isConnected(s, st);
  const chosen: Troops = {};
  let total = 0;
  for (const u of UNIT_IDS) { const n = Math.min(troops[u] ?? 0, p.troops[u] ?? 0); if (n > 0) { chosen[u] = n; total += n; } }
  const garrison = UNIT_IDS.reduce((a, u) => a + (st.garrison[u] ?? 0), 0);
  const myStationed = (st.garrisonBy ?? []).find((g) => g.owner === 'player');
  const send = (kind: 'attack' | 'reinforce') => {
    const err = act((stt, t) => startMarch(stt, 'player', { kind, targetId: st.id, troops: chosen, heroId: kind === 'attack' ? hero : null }, t), kind === 'attack' ? '⚔️ Attack march dispatched' : '🛡️ Reinforcements marching', { type: 'send_march', kind, targetId: st.id, troops: chosen, heroId: kind === 'attack' ? hero : null });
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
          {st.status !== 'ruined' && <DurabilityBar s={s} now={now} id={st.id} />}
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
              {!mine && <>
                <AttackHeroPicker s={s} hero={hero} setHero={setHero} />
                <MarchTime s={s} targetId={st.id} kind="attack" troops={chosen} hero={hero} />
              </>}
              <div className="row" style={{ marginTop: 6, gap: 6, flexWrap: 'wrap' }}>
                {mine
                  ? <button type="button" className="btn gold small" disabled={total <= 0 || st.status === 'building'} onClick={() => send('reinforce')}>{st.status === 'burning' ? '🛡️ Reinforce & Extinguish' : '🛡️ Reinforce'}</button>
                  : <button type="button" className="btn red small" disabled={total <= 0 || st.status === 'building' || (!!hero && heroBusy(s, 'player', hero))} onClick={() => send('attack')}>⚔️ Attack</button>}
                {!mine && st.status !== 'building' && <RallyLauncher s={s} targetId={st.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
              </div>
            </div>
          )}
          {mine && (
            <div className="card">
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {st.status === 'building' && <button type="button" className="btn small" disabled={st.builders.includes('player') || st.builders.length >= 4} onClick={() => act((stt, t) => sendBuilders(stt, 'player', st.id, t), '🔨 Builders sent (−10% remaining time)', { type: 'game_action', action: 'send_builders', args: [st.id] })}>🔨 Send Builders</button>}
                {st.status === 'burning' && <button type="button" className="btn small" onClick={() => act((stt, t) => extinguishStructure(stt, 'player', st.id, t), 'Fire extinguished', { type: 'game_action', action: 'extinguish_structure', args: [st.id] })}>🧯 Extinguish</button>}
                {st.status === 'ruined' && canManageAllianceDevelopment(s) && <button type="button" className="btn gold small" onClick={() => act((stt, t) => rebuildFortress(stt, 'player', t), 'Fortress rebuild started', { type: 'game_action', action: 'rebuild_fortress', args: [] })}>🔧 Repair Fortress ({tres(fortressRebuildCost())})</button>}
                {myStationed && <RecallGarrison s={s} kind="structure" id={st.id} act={act} label="Recall my troops" className="btn small" />}
                {st.kind === 'watchpost' && (!s.multiplayer || (s.mpIsAllianceLeader ?? true)) && <button type="button" className="btn small red" onClick={() => { if (confirm('Dismantle this Frontier Watchpost? ' + (watchpostDismantleRefund(st).wood + watchpostDismantleRefund(st).stone + watchpostDismantleRefund(st).gold > 0 ? tres(watchpostDismantleRefund(st)) + ' (50%) will return to the Alliance Treasury.' : 'This free Watchpost gives no refund.'))) { act((stt, t) => demolishStructure(stt, 'player', st.id, t), 'Watchpost dismantled', { type: 'game_action', action: 'demolish_structure', args: [st.id] }); close(); } }}>Dismantle (50% refund)</button>}
                {onRelocateHere && conn && st.status !== 'building' && <button type="button" className="btn small blue" onClick={() => { close(); onRelocateHere(st.x, st.y); }}>🏰 Relocate Here</button>}
              </div>
            </div>
          )}
          <div className="card lm-buff muted" style={{ fontSize: 12 }}>
            Connected territory grants +15% gathering speed, +10% march speed for marches starting or ending inside it (plus up to +5% from your alliance's Embassies), and +10% home-turf defense.
          </div>
        </div>
      </div>
    </div>
  );
}

export type PlaceChoice = 'fortress' | 'watchpost' | 'move';
export interface PlaceMode { active: boolean; kind: 'fortress' | 'watchpost'; pick: { x: number; y: number } | null; moving?: boolean }

export function territoryPickCheck(s: GameState, mode: PlaceMode, x: number, y: number, now: number): PlaceCheck {
  if (!mode.moving) return mode.kind === 'fortress' ? canPlaceFortress(s, 'player', x, y) : canPlaceWatchpost(s, 'player', x, y, now);
  const spot = canMoveFortressTo(s, 'player', x, y);
  if (!spot.ok) return spot;
  const block = fortressMoveBlock(s, 'player', now);
  return block ? { ok: false, reason: block } : { ok: true };
}

/** Placement banner with live validity, connection and gate/landmark reach. */
export function TerritoryPlaceBanner({ s, now, mode, onCancel, onConfirm }: { s: GameState; now: number; mode: PlaceMode; onCancel: () => void; onConfirm: () => void }) {
  const pick = mode.pick;
  const chk = pick ? territoryPickCheck(s, mode, pick.x, pick.y, now) : null;
  const afterMove = pick && mode.moving && chk?.ok ? watchpostsAfterFortressMove(s, 'player', pick.x, pick.y) : null;
  const cut = afterMove ? (allianceTerritory(s, 'player')?.structures ?? []).filter((st) => st.kind === 'watchpost' && (st.status === 'intact' || st.status === 'burning') && isConnected(s, st) && !afterMove.has(st.id)).length : 0;
  const ok = !!chk && chk.ok;
  const reach = pick && mode.kind === 'watchpost' ? previewReaches(s, pick.x, pick.y) : [];
  const near = pick && mode.kind === 'watchpost' ? nearestConnected(s, 'player', pick.x, pick.y) : null;
  const linked = pick && mode.kind === 'watchpost' ? wouldConnect(s, 'player', pick.x, pick.y) : false;
  const cost = watchpostCost(s, 'player');
  return (
    <div className="reloc-banner territory-banner" role="region" aria-label="Place alliance structure" onPointerDown={(e) => e.stopPropagation()}>
      <div className="reloc-title"><b>{mode.moving ? '🏰 Move Alliance Fortress' : mode.kind === 'fortress' ? '🏰 Place Alliance Fortress' : '🗼 Place Frontier Watchpost'}</b>{!pick ? <span>{mode.moving ? ' — Tap an open spot inside your territory' : ' — Tap an open spot'}</span> : null}</div>
      {pick && chk && <div className={'reloc-status' + (ok ? ' good' : ' bad')} aria-live="polite">{ok ? '✓ Valid spot' + (mode.kind === 'watchpost' ? (linked ? ' · connected to ' + (near ? nameOf(near) : 'your network') : '') : '') : chk.ok ? '' : chk.reason}</div>}
      {pick && reach.length > 0 && <div className="reloc-note">Within assault range: {[(['gate', 'landmark', 'dock'] as const).map((kind) => { const n = reach.filter((r) => r.kind === kind).length; const label = kind === 'dock' ? 'Dock' : kind; return n ? n + ' ' + label + (n === 1 ? '' : 's') : ''; }).filter(Boolean)].flat().join(', ')}.</div>}
      {mode.moving && cut > 0 && <div className="reloc-note">⚠ {cut} Watchpost{cut === 1 ? '' : 's'} would become disconnected and stop giving territory and income.</div>}
      <div className="reloc-actions">
        <button type="button" className="btn gold small" disabled={!ok} onClick={onConfirm}>{mode.moving ? 'Move Fortress' : 'Confirm'}</button>
        <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
      </div>
      <div className="reloc-note muted">{mode.moving ? 'Cost ' + tres(FORTRESS_MOVE_COST) + ' from the Alliance Treasury · ' + dur(fortressMoveBuildMs(s, 'player')) + ' build' : mode.kind === 'fortress' ? 'Free · 60 real min build' : 'Cost ' + tres(cost) + ' from the Alliance Treasury'} · green ring = valid</div>
    </div>
  );
}

export function placeHere(s: GameState, mode: PlaceMode, now: number): string | null {
  if (!mode.pick) return 'Pick a spot first.';
  if (mode.moving) return moveFortress(s, 'player', mode.pick.x, mode.pick.y, now);
  return mode.kind === 'fortress' ? placeFortress(s, 'player', mode.pick.x, mode.pick.y, now) : placeWatchpost(s, 'player', mode.pick.x, mode.pick.y, now);
}

function FortressMoveInfo({ s, now, act, focusMap }: { s: GameState; now: number; act: Act; focusMap: (x: number, y: number, id?: string) => void }) {
  const a = allianceTerritory(s, 'player');
  if (!a) return null;
  const leader = !s.multiplayer || (s.mpIsAllianceLeader ?? true);
  const mv = a.fortressMove;
  const cut = a.structures.some((st) => st.kind === 'watchpost' && st.disconnectedAt !== null);
  if (mv) {
    return (
      <div className="card" style={{ marginTop: 6 }} data-testid="fortress-move-progress">
        <b>🏰 Moving Alliance Fortress — {mv.endsAt > now ? dur(mv.endsAt - now) : 'waiting for the current Fortress to be out of danger'}</b>
        <div className="muted" style={{ fontSize: 12 }}>New site in {zoneLabel(mv.zone)}. Your current Fortress keeps working until the new one is complete.</div>
        <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
          <button type="button" className="btn small" onClick={() => focusMap(mv.x, mv.y)}>View new site</button>
          {leader && <button type="button" className="btn small red" onClick={() => act((x, t) => cancelFortressMove(x, 'player', t), 'Fortress move cancelled — full refund', { type: 'game_action', action: 'cancel_fortress_move', args: [] })}>Cancel move (full refund)</button>}
        </div>
      </div>
    );
  }
  const block = leader ? fortressMoveBlock(s, 'player', now) : 'Only the alliance leader can move the Alliance Fortress.';
  return (
    <div style={{ marginTop: 4, fontSize: 12 }} data-testid="fortress-move-info">
      <div className="muted">Move Fortress: {tres(FORTRESS_MOVE_COST)} from the Alliance Treasury · {dur(fortressMoveBuildMs(s, 'player'))} build. The new site must be inside your territory. Once every 24 hours.</div>
      {block && <div className="muted">{block}</div>}
      {cut && <div>Disconnected Watchposts give no territory or income and crumble {Math.round(gameMinMs(s, DISCONNECT_CRUMBLE_GAME_MIN) / 60000)} minutes after losing their link. Dismantle them here for a 50% refund.</div>}
      {!cut && leader && <div className="muted">Dismantling a Watchpost refunds 50% of its cost to the Alliance Treasury.</div>}
    </div>
  );
}

/** Alliance tab: Territory & Treasury section. */
export function TerritorySection({ s, now, act, focusMap, onPlace }: { s: GameState; now: number; act: Act; focusMap: (x: number, y: number, id?: string) => void; onPlace: (kind: PlaceChoice) => void }) {

  const [don, setDon] = useState({ wood: 1000, stone: 1000, gold: 500 });
  if (!s.alliance?.founded) return null;
  const sum = territorySummaryFor(s, 'player', now);
  const hasFort = sum.structures.some((x) => x.kind === 'fortress');
  const leader = !s.multiplayer || (s.mpIsAllianceLeader ?? true);
  const moveBlock = hasFort && leader ? fortressMoveBlock(s, 'player', now) : null;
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
        {canManageAllianceDevelopment(s) ? <>
          {!hasFort && <button type="button" className="btn small gold" onClick={() => onPlace('fortress')}>🏰 Place Fortress</button>}
          <button type="button" className="btn small gold" disabled={!hasFort} onClick={() => onPlace('watchpost')}>🗼 Place Watchpost</button>
        </> : <div className="muted" style={{ fontSize: 12 }}>Only the alliance leader or a General can construct alliance buildings.</div>}
        {hasFort && leader && <button type="button" className="btn small gold" disabled={!!moveBlock} title={moveBlock ?? undefined} onClick={() => onPlace('move')}>🏰 Move Fortress</button>}
      </div>
      {hasFort && <FortressMoveInfo s={s} now={now} act={act} focusMap={focusMap} />}
      <div style={{ marginTop: 6 }}>
        {sum.structures.map((st) => (
          <div key={st.id} style={{ display: 'flex', gap: 4, alignItems: 'stretch' }}>
          <button type="button" className="btn small" style={{ display: 'block', marginTop: 3, textAlign: 'left', flex: 1, minWidth: 0 }} onClick={() => focusMap(st.x, st.y, st.id)}>
            {st.kind === 'fortress' ? '🏰 Alliance Fortress' : '🗼 Frontier Watchpost'} · {zoneLabel(zoneAt(st.x, st.y))} · {st.status === 'intact' ? (st.connected ? 'Connected' : 'Disconnected') : ({ building: 'Under construction', burning: 'Burning', ruined: 'Burned down', intact: 'Connected' } as const)[st.status]}{st.foothold ? ' · Foothold' : ''}{st.status === 'building' ? ' · ' + dur(Math.max(0, st.buildEndsAt - now)) : ''}{st.status === 'burning' && st.burnEndsAt ? ' · ' + dur(Math.max(0, st.burnEndsAt - now)) : ''}
            </button>
            {leader && st.kind === 'watchpost' && (() => {
              const full = structureById(s, st.id);
              if (!full) return null;
              const refund = watchpostDismantleRefund(full);
              const any = refund.wood + refund.stone + refund.gold > 0;
              return <button type="button" className="btn small red" style={{ marginTop: 3, flexShrink: 0 }} title={any ? 'Refund: ' + tres(refund) : 'Free Watchpost — no refund'} onClick={() => {
                if (confirm('Dismantle this Frontier Watchpost? ' + (any ? tres(refund) + ' (50%) will return to the Alliance Treasury.' : 'This free Watchpost gives no refund.'))) act((x, t) => demolishStructure(x, 'player', st.id, t), 'Watchpost dismantled', { type: 'game_action', action: 'demolish_structure', args: [st.id] });
              }}>Dismantle</button>;
            })()}
          </div>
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
              {damaged.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>🧯 Emergency Repair: no structures are burning or burned down.</div> : damaged.map((st) => {
                const wait = emergencyRepairCooldown(st, now);
                return (
                <div className="row between" key={st.id} style={{ marginTop: 3 }}>
                  <span>🔥 {nameOf(st)} · {st.status === 'ruined' ? 'burned down' : 'burning'}</span>
                  <button type="button" className="btn small" disabled={wait > 0} title={wait > 0 ? 'Each structure can be repaired once every 30 minutes. Reinforcements can still put out the fire.' : undefined} onClick={() => act((x, t) => emergencyRepair(x, 'player', st.id, t), st.status === 'ruined' ? 'Fortress rebuild started' : '🧯 Emergency Repair complete', { type: 'game_action', action: 'emergency_repair', args: [st.id] })}>{wait > 0 ? '🧯 Repair cooldown · ' + dur(wait) : st.status === 'ruined' ? '🔧 Rebuild (' + tres(emergencyRepairCost(st, s)) + ')' : '🧯 Repair (' + tres(emergencyRepairCost(st, s)) + ')'}</button>
                </div>
                );
              })}
            </div>
          </div>
        );
      })()}
      <AllianceHoldingsCard s={s} focusMap={focusMap} />
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Extend connected territory to a gate's ring to assault that gate. Shrines and Docks in your zone can be attacked directly. Captured gates, Docks and Shrines extend your alliance's territory into their area once connected to your network. Every held gate pays the Alliance Treasury each hour; other holdings pay while connected to your territory. Shrine buffs apply even when disconnected.</div>
    </div>
  );
}
