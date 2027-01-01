import { AllianceJoinMoveNotice } from './AllianceJoinMoveNotice';
import { activeJoinMove } from '../game/sim/allianceJoinMove';
import { MarchTime, RecallGarrison } from './AttackGarrison';
import { holdsForLord } from '../game/sim/kingdom';
import { territoryAssaultBlock, holdingBenefitStatus } from '../game/sim/territory';
import { HolderLinks, type ProfileNav } from './Profiles';
import { useState } from 'react';
import { useScoutSender } from './ScoutContext';
import type { GameState, Troops } from '../game/sim/types';
import {
  playerTown, startMarch, heroBusy,   troopCountOf,
  ZONES, zoneById, zoneAt, zoneCenter, zoneBounds, gatesOf, towersOf, grandPalace,
  allianceKeyOf, holderLabelOf, heldBySameAlliance, crossZoneBlock,
  palaceStatus, crownLeaderboard, claimMonarchChest, startPalacePreview, advancePalacePreview,
  strongholdById, strongholdDefenders, estimateStrongholdCapture,
  dockById, effectiveDockTariffPct, setDockTariff, DOCK_MIN_TARIFF_PCT, DOCK_MAX_TARIFF_PCT,
  palaceLockReason, towersHeldByAlliance, relocationZones, relocationBlockReason, PHASE_NAMES, PALACE_BUFF_TEXT, GRAND_PALACE_ID,
  landmarkDef, barrierTypeOf, BARRIER_GATE_LABEL, ZONE_RING_LABEL,
  reigningMonarch, royalTitleOf, ROYAL_TITLE_BY_ID, ROYAL_TITLES, ROYAL_DECREES, ROYAL_DECREE_BY_ID, activeRoyalDecree, decreeCooldownLeft,
  royalTitleCandidates, assignRoyalTitle, revokeRoyalTitle, activateRoyalDecree, hallOfMonarchs, currentReignNumber, lordName, allianceTagOf,
  type RoyalTitleId,
} from '../game/sim/engine';
import { ZONE_W, ZONE_H } from '../game/config/world';
import { UNITS, UNIT_IDS, type UnitId } from '../game/config/units';
import { HEROES, type HeroId } from '../game/config/heroes';
import { gateTerritoryStatus } from '../game/sim/territory';
import { asset, STRONGHOLD_ART, gateArt } from './assets';
import { fmt, dur } from './format';
import { DurabilityBar } from './DurabilityBar';
import { RallyLauncher, type Act } from './Alliance';
import { playHorn } from './sfx';
import { GateTariffControl } from './GateTariffControl';

export interface CullRect { x0: number; y0: number; x1: number; y1: number }
export const inCull = (c: CullRect | null, x: number, y: number, pad = 160) => !c || (x >= c.x0 - pad && x <= c.x1 + pad && y >= c.y0 - pad && y <= c.y1 + pad);

const ownerTone = (s: GameState, owner: string | null) => owner === null ? 'neutral' : heldBySameAlliance(s, owner, 'player') ? (owner === 'player' ? 'mine' : 'ally') : 'rival';

const BIOME_GROUND: Record<string, string> = {
  frostmarch: 'map/biomes/frostmarch.webp',
  northvale: 'map/biomes/northvale.webp',
  suncrest: 'map/biomes/suncrest.webp',
  eastwatch: 'map/biomes/eastwatch.webp',
  emberfall: 'map/biomes/emberfall.webp',
  southreach: 'map/biomes/southreach.webp',
  dawnwood: 'map/biomes/dawnwood.webp',
  westmere: 'map/biomes/westmere.webp',
  promised: 'map/biomes/promised.webp',
};

/** One painted biome tile per zone, including the natural barriers and regal walls baked across the seams. */
export function ZoneGround({ cull }: { cull: CullRect | null }) {
  return (
    <>
      {ZONES.map((z) => {
        const x0 = z.gx * ZONE_W, y0 = z.gy * ZONE_H;
        if (cull && (x0 > cull.x1 + 40 || x0 + ZONE_W < cull.x0 - 40 || y0 > cull.y1 + 40 || y0 + ZONE_H < cull.y0 - 40)) return null;
        return <div key={z.id} className="zone-ground" aria-hidden="true" style={{ left: x0, top: y0, width: ZONE_W, height: ZONE_H, backgroundImage: 'url(' + asset(BIOME_GROUND[z.key]) + ')' }} />;
      })}
    </>
  );
}

export function MapStrongholds({ s, cull, highlightId, open }: { s: GameState; cull: CullRect | null; highlightId?: string | null; open: (id: string, type: 'gate' | 'tower') => void }) {
  return (
    <>
      {gatesOf(s).map((g) => {
        if (!inCull(cull, g.x, g.y)) return null;
        const tone = ownerTone(s, g.owner);
        return (
          <button key={g.id} className={'map-obj stronghold gate gate-' + tone + (highlightId === g.id ? ' tutorial-target' : '')} style={{ left: g.x, top: g.y, zIndex: 100 + Math.round(g.y) }} onClick={() => open(g.id, 'gate')} aria-label={g.name + ', held by ' + holderLabelOf(s, g.owner)}>
            <img className={'stronghold-art ' + (g.kind === 'promised' ? 'gate-promised-art' : 'gate-outer-art')} src={asset(gateArt(g))} alt="" draggable={false} decoding="async" />
            <span className="tag stronghold-tag"><b>⛩ {g.kind === 'promised' ? 'Promised Land Gate' : BARRIER_GATE_LABEL[barrierTypeOf(g)]}</b><small>{holderLabelOf(s, g.owner)}</small></span>
          </button>
        );
      })}
      {towersOf(s).map((t) => {
        if (!inCull(cull, t.x, t.y)) return null;
        const tone = ownerTone(s, t.owner);
        const locked = palaceStatus(s, s.lastTick).phase === 'locked';
        return (
          <button key={t.id} className={'map-obj stronghold tower gate-' + tone + (highlightId === t.id ? ' tutorial-target' : '')} style={{ left: t.x, top: t.y, zIndex: 100 + Math.round(t.y) }} onClick={() => open(t.id, 'tower')} aria-label={t.name + ', held by ' + holderLabelOf(s, t.owner)}>
            <img className="stronghold-art tower-painted-art" src={asset(STRONGHOLD_ART.watch_tower)} alt="" draggable={false} decoding="async" />
            <span className="tag stronghold-tag"><b>{locked ? '🛡️ ' : '🗼 '}{t.name}</b><small>{holderLabelOf(s, t.owner)}</small></span>
          </button>
        );
      })}
    </>
  );
}

const toneColor = (tone: string) => tone === 'mine' ? '#3f6fa8' : tone === 'ally' ? '#2f8f8a' : tone === 'rival' ? '#a8432f' : '#b89a62';

/** 3x3 Kingdom Overview: zones, gate holders, the Grand Palace holder; tap a zone to pan there. */
export function KingdomOverview({ s, now, onGo, close, onRelocate }: { s: GameState; now?: number; onGo: (x: number, y: number) => void; close: () => void; onRelocate?: (zone: number) => void }) {
  const palace = grandPalace(s);
  const p = playerTown(s);
  const home = zoneAt(p.x, p.y);
  const relocZones = onRelocate ? relocationZones(s, 'player') : [];
  const relocWhy = onRelocate ? relocationBlockReason(s, 'player', now ?? s.lastTick) : null;
  
  return (
    <div className="kingdom-overview" role="dialog" aria-label="Kingdom Overview">
      <div className="detail-title"><span>🗺️</span><b>Kingdom Overview</b><button type="button" className="detail-close" onClick={close} aria-label="Close">✕</button></div>
      <div className="ko-grid">
        <span className="ko-palace-mark" aria-hidden="true">👑</span>
        {[...ZONES].sort((a, b) => (a.center ? -1 : b.center ? 1 : a.ring === b.ring ? a.id - b.id : a.ring === 'middle' ? -1 : 1)).map((z) => {
          const lm = (s.landmarks ?? []).find((l) => zoneAt(l.x, l.y) === z.id);
          const c = zoneCenter(z.id);
          return (
            <div key={z.id} className={'ko-zone biome-' + z.key + (z.center ? ' center' : '') + (home === z.id ? ' home' : '')}>
            <button type="button" className="ko-zone-go" onClick={() => { onGo(c.x, c.y); close(); }} aria-label={'Go to ' + z.name}>
              <b>{z.name}</b>
              <small className={'ko-tier tier-' + z.ring}>{z.ring === 'outer' ? '① ' : z.ring === 'middle' ? '② ' : '③ '}{ZONE_RING_LABEL[z.ring]}</small>
              <small>{z.center ? '👑 ' : '⚑ '}{lm ? landmarkDef(lm).name : '—'}</small>
              <small className="ko-holder">{lm ? holderLabelOf(s, lm.owner) : ''}</small>
              {home === z.id && <span className="ko-you">🏰 You</span>}
            </button>
            {onRelocate && relocZones.includes(z.id) && <button type="button" className="ko-reloc" disabled={!!relocWhy} title={relocWhy ?? 'Relocate your castle to ' + z.name} onClick={() => onRelocate(z.id)}>🏰 Relocate Here</button>}
            </div>
          );
        })}
        {gatesOf(s).map((g) => {
          const za = zoneById(g.a), zb = zoneById(g.b);
          const mx = ((za.gx + zb.gx) / 2) * (100 / 3) + 100 / 6;
          const my = ((za.gy + zb.gy) / 2) * (100 / 3) + 100 / 6;
          return <span key={g.id} className={'ko-gate' + (g.kind === 'promised' ? ' promised' : '')} title={g.name + ': ' + holderLabelOf(s, g.owner)} style={{ left: mx + '%', top: my + '%', background: toneColor(ownerTone(s, g.owner)) }} />;
        })}
      </div>
      <div className="ko-path" aria-label="Kingdom progression">① Corner Start → ② Middle Zone → ③ Promised Land</div>
      <div className="ko-legend"><span><i style={{ background: '#3f6fa8' }} />Your alliance</span><span><i style={{ background: '#2f8f8a' }} />Ally</span><span><i style={{ background: '#a8432f' }} />Rival</span><span><i style={{ background: '#b89a62' }} />Neutral</span></div>
      {onRelocate && (activeJoinMove(s, 'player', now ?? s.lastTick) || s.towns.find((t) => t.owner === 'player')?.starterAllianceMove?.available) && <AllianceJoinMoveNotice s={s} now={now ?? s.lastTick} />}
      <div className="muted ko-palace">👑 Grand Palace: <b>{palace ? holderLabelOf(s, palace.owner) : 'Neutral'}</b> · dots are gates, colored by holder. Tap a zone to travel there. <b>Relocate Here</b> moves your castle into a zone you can reach.</div>
    </div>
  );
}

export function PalaceEventHud({ s, now, onJump, onOpen, onCourt }: { s: GameState; now: number; onJump: () => void; onOpen: () => void; onCourt?: () => void }) {
  const k = s.kingdom;
  if (!k) return null;
  const st = palaceStatus(s, now);
  const board = crownLeaderboard(s);
  const live = st.phase !== 'locked';
  return (
    <div className={'palace-hud' + (live ? ' live' : '')}>
      <button type="button" className="palace-hud-main" onClick={onOpen} aria-label="Grand Palace Event">
        <b>👑 {live ? PHASE_NAMES[st.phase] + (st.preview ? ' (Preview)' : '') : 'Grand Palace · Royal Shield'}</b>
        {live ? (
          <small>{st.phase === 'vanguard' ? 'Watch-Towers open · Palace shielded' : st.phase === 'final' ? '2× Crown Points · faster rallies' : 'Hold the Palace for Crown Points'} · {dur(Math.max(0, st.phaseEndsAt - now))} left</small>
        ) : (
          <small>Reigning: {reigningMonarch(s) ? (reigningMonarch(s) === 'player' ? 'You' : lordName(s, reigningMonarch(s))) + (allianceTagOf(s, reigningMonarch(s)) ? ' [' + allianceTagOf(s, reigningMonarch(s)) + ']' : '') : 'Vacant'} · Next siege in {dur(Math.max(0, st.nextEventAt - now))}</small>
        )}
        {live && board.length > 0 && <small className="palace-board">{board.slice(0, 3).map((r) => (r.mine ? 'You' : r.name) + ' ' + Math.floor(r.points)).join(' · ')}</small>}
      </button>
      <button type="button" className="btn small gold palace-jump" onClick={onJump}>Jump to Palace</button>
      {onCourt && <button type="button" className="btn small gold royal-court-btn" onClick={onCourt}>👑 Royal Court</button>}
      {(() => { const d = activeRoyalDecree(s, now); return d ? <div className="palace-decree-badge" role="status">{ROYAL_DECREE_BY_ID[d.id].icon} {ROYAL_DECREE_BY_ID[d.id].name}: {ROYAL_DECREE_BY_ID[d.id].buffText} · {dur(Math.max(0, d.endsAt - now))}</div> : null; })()}
    </div>
  );
}

export function PalaceEventPanel({ s, now, close, act, onJump, onCourt }: { s: GameState; now: number; close: () => void; act: Act; onJump: () => void; onCourt?: () => void }) {
  const k = s.kingdom;
  if (!k) return null;
  const st = palaceStatus(s, now);
  const ev = k.event;
  const palace = grandPalace(s);
  const board = crownLeaderboard(s);
  return (
    <div className="panel-back target-sheet-back" onClick={close}>
      <div className="panel target-sheet palace-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head"><h2>👑 Grand Palace Event</h2><button className="close" onClick={close}>✕</button></div>
        <div className="panel-body">
          <div className="mon-meta row">
            <span className="pill lm-tier">{PHASE_NAMES[st.phase]}{st.preview ? ' · Solo Preview' : ''}</span>
            <span className="pill">{st.phase === 'locked' ? 'Next Sunday siege in ' + dur(Math.max(0, st.nextEventAt - now)) : 'Phase ends in ' + dur(Math.max(0, st.phaseEndsAt - now))}</span>
          </div>
          <div className="card"><b>Grand Palace held by:</b> {palace ? holderLabelOf(s, palace.owner) : 'Neutral'}{st.phase === 'locked' ? ' · 🛡️ locked under the Royal Shield until Sunday' : ''}<div className="muted">Reigning alliance: {ev.winnerName ?? 'None yet'}</div></div>
          <div className="card lm-buff"><b>Realm-wide buff while your alliance holds it:</b> {PALACE_BUFF_TEXT}</div>
          <div className="card">
            <b>Palace Watch-Towers</b> <span className="muted">(+6% Palace Attack & Defense each during the siege)</span>
            {towersOf(s).map((t) => <div key={t.id} className="detail-row"><span>🗼 {t.name}</span><b>{holderLabelOf(s, t.owner)}</b></div>)}
            <div className="muted">Your alliance holds {towersHeldByAlliance(s, 'player')} of 4.</div>
          </div>
          <div className="card">
            <b>Crown Points</b>
            {board.length === 0 && <div className="muted">No Crown Points yet. Points accrue while an alliance holds the Palace in Open Siege (10/min) and Final Stand (20/min).</div>}
            {board.map((r, i) => <div key={r.key} className="detail-row"><span>{i + 1}. {r.mine ? 'Your alliance' : r.name}</span><b>{Math.floor(r.points)}</b></div>)}
          </div>
          <div className="card muted" style={{ fontSize: 12 }}>
            Sunday 00:00–06:00 Phase 1 Vanguard: Watch-Towers unlock. 06:00–20:00 Phase 2 Open Siege: the Palace opens. 20:00–24:00 Phase 3 Final Stand: double points and 50% faster rally prep. At midnight the alliance with the most Crown Points wins the Palace and a Monarch Chest, and the Palace locks for 6 days.
          </div>
          {ev.chest && <button className="btn gold" onClick={() => act((stt, t) => claimMonarchChest(stt, t), '👑 Monarch Chest claimed', { type: 'game_action', action: 'claim_monarch_chest', args: [] })}>🎁 Claim Monarch Chest</button>}
          {onCourt && <button type="button" className="btn gold royal-court-open" onClick={onCourt}>👑 Royal Court — Monarch Powers & Royal Titles</button>}
          <div className="row target-actions"><button className="btn blue" onClick={() => { onJump(); close(); }}>Jump to Palace</button></div>
        </div>
      </div>
    </div>
  );
}

export function GateBlockNotice({ s, x, y, targetId, onShowGate }: { s: GameState; x: number; y: number; targetId: string; onShowGate: (gateId: string) => void }) {
  const block = crossZoneBlock(s, 'player', x, y, targetId);
  if (!block) return null;
  return (
    <div className="card gate-block" role="alert">
      <b>⛩ Gate required.</b> {block.message}
      <div className="row" style={{ marginTop: 4 }}><button type="button" className="btn small gold" onClick={() => onShowGate(block.gateId)}>Show Gate</button></div>
    </div>
  );
}

export function StrongholdPanel({ s, now, id, close, act, onShowGate, nav }: { s: GameState; now: number; id: string; close: () => void; act: Act; onShowGate: (gateId: string) => void; nav?: ProfileNav }) {
  const scout = useScoutSender(act);
  const p = playerTown(s);
  const f = strongholdById(s, id);
  const unlocked = s.heroes.filter((h) => h.unlocked);
  const [troops, setTroops] = useState<Troops>(() => ({}));
  const [hero, setHero] = useState<HeroId | null>(unlocked.find((h) => !heroBusy(s, 'player', h.id))?.id ?? null);
  if (!f) return null;
  const { sh, kind } = f;
  const gate = kind === 'gate' ? gatesOf(s).find((g) => g.id === id) : undefined;
  const dock = kind === 'dock' ? dockById(s, id) : undefined;
  const [tariffDraft, setTariffDraft] = useState<number>(() => dock?.tariffPct ?? 5);
  const mine = sh.owner === 'player';
  const allied = !mine && holdsForLord(s, sh, 'player');
  const own = sh.owner === null ? 'neutral' : mine ? 'mine' : allied ? 'ally' : 'rival';
  const d = strongholdDefenders(s, sh, kind);
  const chosen: Troops = {};
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) chosen[u] = troops[u];
  const action: 'capture' | 'reinforce' = mine || allied ? 'reinforce' : 'capture';
  const lock = palaceLockReason(s, sh.id, now);
  const block = crossZoneBlock(s, 'player', sh.x, sh.y, sh.id);
  const stationed = troopCountOf(sh.garrison);
  const send = () => {
    const err = act((st, t) => startMarch(st, 'player', { kind: action, targetId: sh.id, troops: chosen, heroId: hero }, t), action === 'capture' ? 'Capture march departed' : 'Reinforcements departed', { type: 'send_march', kind: action, targetId: sh.id, troops: chosen, heroId: hero });
    if (!err) { playHorn(); close(); }
  };
  const power = (t: Troops) => Object.entries(t).reduce((a, [u, n]) => a + (n ?? 0) * UNITS[u as UnitId].defense, 0);
  const est = estimateStrongholdCapture(s, sh.id, chosen, hero);
  const hidden = own === 'rival' && !sh.scouted;
  return (
    <div className="panel-back target-sheet-back" onClick={close}>
      <div className="panel target-sheet stronghold-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">{kind !== 'dock' && <img className="stronghold-thumb" src={asset(kind === 'tower' ? STRONGHOLD_ART.watch_tower : gate ? gateArt(gate) : STRONGHOLD_ART.gate_outer)} alt="" />}<h2>{kind === 'gate' ? '⛩ ' : kind === 'dock' ? '⚓ ' : '🗼 '}{sh.name}</h2><button className="close" onClick={close}>✕</button></div>
        <div className="panel-body">
          {gate && <GateTariffControl key={gate.id} s={s} gateId={gate.id} act={act} />}
          <div className="mon-meta row">
            <span className="pill lm-tier">{gate ? BARRIER_GATE_LABEL[barrierTypeOf(gate)] : dock ? 'Trade Dock · ' + zoneById(dock.zoneId).name : 'Palace Watch-Tower'}</span>
            {dock && <span className="pill">{effectiveDockTariffPct(dock)}% {dock.owner ? 'tariff' : 'unheld fee'}</span>}
            <span className={'pill holder-' + own}>Holder: {sh.owner !== null && nav ? <HolderLinks s={s} owner={sh.owner} nav={nav} /> : holderLabelOf(s, sh.owner)}</span>
            {gate && <span className="pill">{zoneById(gate.a).name} ↔ {zoneById(gate.b).name}</span>}
          </div>
          <DurabilityBar s={s} now={now} id={sh.id} />
          <div className="card lm-buff">{gate ? <><b>Passage:</b> only members of the alliance holding this gate may march troops between {zoneById(gate.a).name} and {zoneById(gate.b).name}. Capturing this gate claims the territory ring around it, which links the holder's territory like a Watchpost. To attack it, your connected territory must touch that ring.</> : dock ? <><b>Cross-zone trade only (no armies):</b> Marketplace trades and allied aid that travel by sea through this Dock pay its tariff into that alliance&apos;s Alliance Treasury. Land deliveries pay the tariff of each held gate they pass.</> : <><b>Siege bonus:</b> each Watch-Tower held by an alliance grants +6% Palace Attack & Defense during the Sunday Siege Day.</>}</div>
          {dock && (
            <div className="card">
              <div className="row between" style={{ fontSize: 12, marginBottom: 4 }}>
                <span>24h routed volume: <b>{fmt(dock.recentVolume)}</b></span>
                <span>Tariff rate: <b>{effectiveDockTariffPct(dock)}%</b>{dock.owner === null ? ' (unheld)' : ''}</span>
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                Treasury collected: <b>{fmt(dock.tariffTotal.wood)}</b> wood · <b>{fmt(dock.tariffTotal.stone)}</b> stone · <b>{fmt(dock.tariffTotal.gold)}</b> gold
              </div>
              {(mine || allied) && (!s.multiplayer || (s.mpIsAllianceLeader ?? true)) && (
                <div className="row" style={{ gap: 6, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12 }}>Set tariff ({DOCK_MIN_TARIFF_PCT}–{DOCK_MAX_TARIFF_PCT}%):</span>
                  <input type="range" min={DOCK_MIN_TARIFF_PCT} max={DOCK_MAX_TARIFF_PCT} value={tariffDraft} onChange={(e) => setTariffDraft(+e.target.value)} style={{ width: 90 }} />
                  <b>{tariffDraft}%</b>
                  <button
                    type="button"
                    className="btn small gold"
                    disabled={tariffDraft === dock.tariffPct}
                    onClick={() => act(
                      (st, t) => setDockTariff(st, 'player', dock.id, tariffDraft, t),
                      `Dock tariff set to ${tariffDraft}%`,
                      { type: 'game_action', action: 'dock_set_tariff', args: [dock.id, tariffDraft] },
                    )}
                  >
                    Save
                  </button>
                </div>
              )}
              {dock.tariffLog.length > 0 && (
                <div style={{ marginTop: 6, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 4, fontSize: 11 }}>
                  <div className="muted" style={{ marginBottom: 2 }}>Recent tariff revenue:</div>
                  {dock.tariffLog.slice(0, 3).map((e, i) => (
                    <div key={i} className="row between">
                      <span>+{fmt(e.amount)} {e.treasuryRes} ({zoneById(e.fromZone).name} → {zoneById(e.toZone).name})</span>
                      <span className="muted">vol {fmt(e.tradeVolume)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {lock && <div className="card gate-block">🛡️ {lock}</div>}
          {gate && (() => { const ts = gateTerritoryStatus(s, gate.id); return ts.label ? <div className={'card ' + (ts.touching ? 'lm-buff' : 'gate-block')}>{ts.touching ? '⚑ ' : '🗺️ '}{ts.label}</div> : null; })()}
          {dock && <div className="card lm-buff" title="Anyone in this zone can attack this Dock without connecting Watchposts. Other zones require gates controlled by your alliance.">
            {!mine && !allied && !block && <div>⚑ Ready to Assault</div>}
            {holdingBenefitStatus(s, dock) && <div><b>{holdingBenefitStatus(s, dock)}</b></div>}
            <div className="muted" style={{ fontSize: 12 }}>Any lord in this zone can attack this Dock; attacks from other zones require open gates. Tariffs reach the Alliance Treasury only while the holding alliance's territory connects to it.</div>
          </div>}
          {block && <GateBlockNotice s={s} x={sh.x} y={sh.y} targetId={sh.id} onShowGate={onShowGate} />}
          <div className="card">
            {hidden ? (
              <div className="row between"><span>Garrison: <b>unknown</b></span><button className="btn small blue" onClick={() => scout(sh.id)}>🔭 Scout</button></div>
            ) : (
              <>
                <div>Garrison power: <b>{fmt(power(d.troops))}</b> · {troopCountOf(d.troops)} troops{d.watch ? ' (small local watch)' : ''}</div>
                <div className="muted">{UNIT_IDS.filter((u) => (d.troops[u] ?? 0) > 0).map((u) => d.troops[u] + ' ' + UNITS[u].name).join(', ') || 'No defenders'}</div>
              </>
            )}
          </div>
          <div className="card troop-card">
            <b>{mine || allied ? 'Troops to reinforce' : 'Troops'}</b>
            {UNIT_IDS.filter((u) => (p.troops[u] ?? 0) > 0).map((u) => (
              <div className="row troop-row" key={u} style={{ marginTop: 4 }}>
                <span style={{ width: 110 }}>{UNITS[u].name} <span className="muted">/{p.troops[u]}</span></span>
                <input type="range" min={0} max={p.troops[u]} value={Math.min(troops[u] ?? 0, p.troops[u] ?? 0)} onChange={(e) => setTroops({ ...troops, [u]: +e.target.value })} />
                <input type="number" min={0} max={p.troops[u]} value={Math.min(troops[u] ?? 0, p.troops[u] ?? 0)} onChange={(e) => setTroops({ ...troops, [u]: Math.max(0, Math.min(p.troops[u] ?? 0, Math.floor(+e.target.value || 0))) })} />
              </div>
            ))}
            {!mine && est && (
              <div className="hunt-odds" aria-live="polite">
                <div className="hunt-odds-head"><b>{s.multiplayer && hidden ? 'Scout to learn win chance' : Math.round(est.winChance * 100) + '% win chance'}</b></div>
                <div className="hunt-odds-sub">Your attack power: {Math.round(est.playerPower).toLocaleString('en-US')} vs Garrison: {hidden ? '?' : Math.round(est.defenderPower).toLocaleString('en-US')}</div>
              </div>
            )}
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn small gold" onClick={() => { const all: Troops = {}; for (const u of UNIT_IDS) if (p.troops[u]) all[u] = p.troops[u]; setTroops(all); }}>All</button>
              <button className="btn small gold" onClick={() => setTroops({})}>None</button>
            </div>
          </div>
          <div className="card hero-pick">
            <b>Hero</b>
            <div className="row" style={{ marginTop: 4 }}>
              <button aria-pressed={hero === null} className={'btn small' + (hero === null ? '' : ' gold')} onClick={() => setHero(null)}>No hero</button>
              {unlocked.map((h) => (
                <button key={h.id} aria-pressed={hero === h.id} className={'btn small' + (hero === h.id ? '' : ' gold')} disabled={heroBusy(s, 'player', h.id)} onClick={() => setHero(h.id)}>{HEROES[h.id].name} Lv{h.level}</button>
              ))}
            </div>
          </div>
          <MarchTime s={s} targetId={sh.id} kind={action} troops={chosen} hero={hero} />
          {!mine && !allied && !lock && !block && <RallyLauncher s={s} targetId={sh.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
          <div className="row target-actions">
            {!mine && !allied && <button className="btn red" disabled={!!lock || !!block || !!territoryAssaultBlock(s, 'player', sh.id)} onClick={send}>⚔️ {sh.owner === null ? 'Capture' : 'Attack'}</button>}
            {(mine || allied) && <button className="btn blue" onClick={send}>🛡️ Reinforce</button>}
            {mine && <RecallGarrison s={s} kind="stronghold" id={sh.id} act={act} label="Recall Garrison" className="btn gold" disabled={stationed === 0} />}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PalacePreviewSettings({ s, now, act, multiplayer = false }: { s: GameState; now: number; act: Act; multiplayer?: boolean }) {
  const ev = s.kingdom?.event;
  if (multiplayer || s.multiplayer || !ev) return null;
  const st = palaceStatus(s, now);
  const next = !ev.preview ? 'Start Sunday Siege Now' : ev.preview.phase === 'vanguard' ? 'Advance Phase → Open Siege' : ev.preview.phase === 'siege' ? 'Advance Phase → Final Stand' : 'Advance Phase → Resolve';
  return (
    <div className="card palace-preview-settings">
      <b>👑 Grand Palace Event (Solo Preview)</b>
      <div className="muted">Current: {PHASE_NAMES[st.phase]}{st.preview ? ' (preview)' : ''}. Preview the Sunday 3-phase siege and the 6-day lock anytime.</div>
      <div className="row" style={{ marginTop: 6 }}>
        {!ev.preview ? (
          <button className="btn gold" disabled={st.phase !== 'locked'} onClick={() => act((stt, t) => startPalacePreview(stt, t), 'Sunday Siege preview started — Phase 1: Vanguard')}>Start Sunday Siege Now</button>
        ) : (
          <button className="btn gold" onClick={() => act((stt, t) => advancePalacePreview(stt, t), 'Phase advanced')}>{next}</button>
        )}
      </div>
    </div>
  );
}

export { zoneBounds, allianceKeyOf, GRAND_PALACE_ID };

// ---------- Royal Court (Monarch Powers & Royal Titles) ----------
export function RoyalBadge({ s, owner }: { s: GameState; owner: string }) {
  const monarch = reigningMonarch(s) === owner;
  const title = royalTitleOf(s, owner);
  if (!monarch && !title) return null;
  const def = title ? ROYAL_TITLE_BY_ID[title] : null;
  return (
    <div className="royal-badges">
      {monarch && <span className="royal-badge monarch">👑 Reigning Monarch{currentReignNumber(s) ? ' · Reign #' + currentReignNumber(s) : ''}</span>}
      {def && <span className="royal-badge" title={def.buffText}>{def.icon} {def.name}</span>}
    </div>
  );
}

export function RoyalCourtPanel({ s, now, close, act }: { s: GameState; now: number; close: () => void; act: Act }) {
  const [pick, setPick] = useState<Partial<Record<RoyalTitleId, string>>>({});
  const monarch = reigningMonarch(s);
  const isMonarch = monarch === 'player';
  const reignNo = currentReignNumber(s);
  const decree = activeRoyalDecree(s, now);
  const cdLeft = decreeCooldownLeft(s, now);
  const titles = s.kingdom?.royal?.titles ?? {};
  const candidates = isMonarch ? royalTitleCandidates(s, 'player') : [];
  const hall = hallOfMonarchs(s);
  const tag = allianceTagOf(s, monarch);
  const label = (id: string) => (id === 'player' ? 'You' : lordName(s, id)) + (allianceTagOf(s, id) && id !== 'player' ? ' [' + allianceTagOf(s, id) + ']' : '');
  return (
    <div className="panel-back target-sheet-back royal-court-back" onClick={close}>
      <div className="panel target-sheet royal-court" role="dialog" aria-label="Royal Court" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head"><h2>👑 Royal Court</h2><button className="close" onClick={close} aria-label="Close Royal Court">✕</button></div>
        <div className="panel-body">
          <div className={'royal-banner' + (monarch ? '' : ' vacant')}>
            {monarch ? (
              <>
                <div className="royal-banner-kicker">Reigning Monarch{reignNo ? ' · Reign #' + reignNo : ''}</div>
                <div className="royal-banner-name">{monarch === 'player' ? 'You' : lordName(s, monarch)}{tag ? ' [' + tag + ']' : ''}</div>
                <div className="royal-banner-sub">{isMonarch ? 'You rule the kingdom from the Grand Palace' : holderLabelOf(s, monarch)}</div>
              </>
            ) : (
              <>
                <div className="royal-banner-kicker">Reigning Monarch</div>
                <div className="royal-banner-name">Vacant</div>
                <div className="royal-banner-sub">Claim the Grand Palace on Siege Day</div>
              </>
            )}
          </div>

          <div className="card royal-section">
            <b>📜 Royal Decree</b> <span className="muted">(kingdom-wide · 4 game hours · 12 game-hour cooldown · free)</span>
            {decree ? (
              <div className="royal-decree-active">
                <b>{ROYAL_DECREE_BY_ID[decree.id].icon} {ROYAL_DECREE_BY_ID[decree.id].name}</b> — {ROYAL_DECREE_BY_ID[decree.id].buffText}
                <div className="muted">Ends in {dur(Math.max(0, decree.endsAt - now))}{cdLeft > 0 ? ' · next decree in ' + dur(cdLeft) : ''}</div>
              </div>
            ) : isMonarch ? (
              <>
                <div className="muted" style={{ fontSize: 12, margin: '4px 0' }}>{cdLeft > 0 ? 'Next decree available in ' + dur(cdLeft) + '.' : 'Choose a decree to proclaim to the whole kingdom.'}</div>
                <div className="royal-decree-grid">
                  {ROYAL_DECREES.map((d) => (
                    <button key={d.id} type="button" className="btn gold royal-decree-btn" disabled={cdLeft > 0} onClick={() => act((st, t) => activateRoyalDecree(st, 'player', d.id, t), d.icon + ' ' + d.name + ' proclaimed', { type: 'game_action', action: 'royal_decree', args: [d.id] })}>
                      <b>{d.icon} {d.name}</b><small>{d.buffText}</small>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="muted" style={{ marginTop: 4 }}>No Royal Decree is active.{cdLeft > 0 ? ' The next decree can be proclaimed in ' + dur(cdLeft) + '.' : monarch ? ' The Monarch may proclaim one.' : ''}</div>
            )}
          </div>

          <div className="card royal-section">
            <b>🎖️ Royal Titles</b> <span className="muted">(granted by the Monarch to themselves or allied lords)</span>
            {ROYAL_TITLES.map((t) => {
              const holder = titles[t.id] ?? null;
              const sel = pick[t.id] ?? holder ?? 'player';
              return (
                <div key={t.id} className="royal-title-row">
                  <div className="royal-title-info">
                    <b>{t.icon} {t.name}</b>
                    <small className="muted">{t.buffText}</small>
                    <small>Holder: <b>{holder ? label(holder) : 'Unassigned'}</b></small>
                  </div>
                  {isMonarch && (
                    <div className="royal-title-controls">
                      <select aria-label={'Recipient for ' + t.name} value={candidates.includes(sel) ? sel : 'player'} onChange={(e) => setPick({ ...pick, [t.id]: e.target.value })}>
                        {candidates.map((c) => <option key={c} value={c}>{label(c)}{royalTitleOf(s, c) && royalTitleOf(s, c) !== t.id ? ' (' + ROYAL_TITLE_BY_ID[royalTitleOf(s, c)!].name + ')' : ''}</option>)}
                      </select>
                      <button type="button" className="btn gold small" disabled={holder === sel} onClick={() => act((st, tm) => assignRoyalTitle(st, 'player', t.id, candidates.includes(sel) ? sel : 'player', tm), t.name + ' granted', { type: 'game_action', action: 'assign_title', args: [t.id, candidates.includes(sel) ? sel : 'player'] })}>{holder ? 'Reassign' : 'Grant'}</button>
                      {holder && <button type="button" className="btn small" onClick={() => act((st, tm) => revokeRoyalTitle(st, 'player', t.id, tm), t.name + ' revoked', { type: 'game_action', action: 'revoke_title', args: [t.id] })}>Revoke</button>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="card royal-section">
            <b>📖 Hall of Monarchs</b>
            {hall.length === 0 && <div className="muted">No Monarch has been crowned yet.</div>}
            {hall.map((r) => (
              <div key={r.reignNumber} className="detail-row royal-reign"><span>Reign #{r.reignNumber} · {r.monarch === 'player' ? 'You' : r.name}{r.allianceTag ? ' [' + r.allianceTag + ']' : ''}</span><b>{new Date(r.crownedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</b></div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

