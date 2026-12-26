import { useState } from 'react';
import type { GameState, Troops } from '../game/sim/types';
import {
  playerTown, startMarch, heroBusy, travelMs, marchSlots, troopCountOf,
  ZONES, zoneById, zoneAt, zoneCenter, zoneBounds, gatesOf, towersOf, grandPalace,
  allianceKeyOf, holderLabelOf, heldBySameAlliance, crossZoneBlock,
  palaceStatus, crownLeaderboard, claimMonarchChest, startPalacePreview, advancePalacePreview,
  strongholdById, strongholdDefenders, estimateStrongholdCapture, recallStronghold, scoutStronghold,
  palaceLockReason, towersHeldByAlliance, PHASE_NAMES, PALACE_BUFF_TEXT, GRAND_PALACE_ID,
  landmarkDef,
} from '../game/sim/engine';
import { ZONE_W, ZONE_H, MAP_W, MAP_H } from '../game/config/world';
import { UNITS, UNIT_IDS, type UnitId } from '../game/config/units';
import { HEROES, type HeroId } from '../game/config/heroes';
import { asset } from './assets';
import { fmt, dur } from './format';
import { RallyLauncher, type Act } from './Alliance';
import { playHorn } from './sfx';

export interface CullRect { x0: number; y0: number; x1: number; y1: number }
export const inCull = (c: CullRect | null, x: number, y: number, pad = 160) => !c || (x >= c.x0 - pad && x <= c.x1 + pad && y >= c.y0 - pad && y <= c.y1 + pad);

const ownerTone = (s: GameState, owner: string | null) => owner === null ? 'neutral' : heldBySameAlliance(s, owner, 'player') ? (owner === 'player' ? 'mine' : 'ally') : 'rival';

/** Mirrored painted ground tiles, one per zone, only for zones touching the viewport. */
export function ZoneGround({ cull }: { cull: CullRect | null }) {
  const url = 'url(' + asset('map/ground.webp') + ')';
  return (
    <>
      {ZONES.map((z) => {
        const x0 = z.gx * ZONE_W, y0 = z.gy * ZONE_H;
        if (cull && (x0 > cull.x1 + 40 || x0 + ZONE_W < cull.x0 - 40 || y0 > cull.y1 + 40 || y0 + ZONE_H < cull.y0 - 40)) return null;
        const sx = z.gx % 2 === 1 ? -1 : 1, sy = z.gy % 2 === 1 ? -1 : 1;
        return <div key={z.id} className="zone-ground" aria-hidden="true" style={{ left: x0, top: y0, width: ZONE_W, height: ZONE_H, backgroundImage: url, transform: 'scale(' + sx + ', ' + sy + ')' }} />;
      })}
    </>
  );
}

/** Crisp mountain-range borders between zones, broken by passes where the gates stand. */
export function ZoneBorders({ s }: { s: GameState }) {
  const gates = gatesOf(s);
  const peaks: { x: number; y: number; k: number }[] = [];
  const nearGate = (x: number, y: number) => gates.some((g) => Math.hypot(g.x - x, g.y - y) < 150);
  for (const bx of [ZONE_W, ZONE_W * 2]) for (let y = 30; y < MAP_H; y += 64) if (!nearGate(bx, y)) peaks.push({ x: bx, y, k: Math.round(y / 64) % 3 });
  for (const by of [ZONE_H, ZONE_H * 2]) for (let x = 30; x < MAP_W; x += 64) if (!nearGate(x, by)) peaks.push({ x, y: by, k: Math.round(x / 64) % 3 });
  return (
    <svg className="zone-borders" width={MAP_W} height={MAP_H} aria-hidden="true">
      <path d={'M ' + ZONE_W + ' 0 V ' + MAP_H + ' M ' + ZONE_W * 2 + ' 0 V ' + MAP_H + ' M 0 ' + ZONE_H + ' H ' + MAP_W + ' M 0 ' + ZONE_H * 2 + ' H ' + MAP_W} stroke="#5b4632" strokeWidth={10} opacity={0.55} fill="none" />
      {peaks.map((p, i) => {
        const w = 34 + p.k * 6, h = 40 + p.k * 8;
        return (
          <g key={i}>
            <polygon points={(p.x - w) + ',' + (p.y + 14) + ' ' + p.x + ',' + (p.y - h) + ' ' + (p.x + w) + ',' + (p.y + 14)} fill="#7d6a58" stroke="#4a3826" strokeWidth={3} strokeLinejoin="round" />
            <polygon points={(p.x - w * 0.32) + ',' + (p.y - h * 0.36) + ' ' + p.x + ',' + (p.y - h) + ' ' + (p.x + w * 0.32) + ',' + (p.y - h * 0.36) + ' ' + (p.x + w * 0.12) + ',' + (p.y - h * 0.22) + ' ' + p.x + ',' + (p.y - h * 0.34) + ' ' + (p.x - w * 0.14) + ',' + (p.y - h * 0.2)} fill="#efe6d2" />
          </g>
        );
      })}
    </svg>
  );
}

function GateArt({ tone, promised }: { tone: string; promised: boolean }) {
  const stone = promised ? '#b9a98c' : '#a89880';
  const tint = tone === 'mine' ? '#3f6fa8' : tone === 'ally' ? '#2f8f8a' : tone === 'rival' ? '#a8432f' : '#8a6a3a';
  return (
    <svg className="gate-art" viewBox="0 0 120 100" width={promised ? 128 : 112} height={promised ? 106 : 93} aria-hidden="true">
      <ellipse cx="60" cy="90" rx="52" ry="9" fill={tint} opacity="0.45" />
      <rect x="8" y="30" width="26" height="58" rx="3" fill={stone} stroke="#4e3b28" strokeWidth="3" />
      <rect x="86" y="30" width="26" height="58" rx="3" fill={stone} stroke="#4e3b28" strokeWidth="3" />
      <rect x="6" y="22" width="30" height="10" fill="#cdbf9f" stroke="#4e3b28" strokeWidth="3" />
      <rect x="84" y="22" width="30" height="10" fill="#cdbf9f" stroke="#4e3b28" strokeWidth="3" />
      <path d="M30 40 V26 Q60 4 90 26 V40 Z" fill="#c9b896" stroke="#4e3b28" strokeWidth="3" />
      <path d="M40 88 V58 Q60 36 80 58 V88 Z" fill="#3a2a1c" stroke="#4e3b28" strokeWidth="3" />
      <path d="M46 88 V60 M54 88 V54 M66 88 V54 M74 88 V60 M40 68 H80 M40 78 H80" stroke="#8a6a3a" strokeWidth="2.5" />
      <rect x="50" y="14" width="20" height="14" rx="2" fill={tint} stroke="#4e3b28" strokeWidth="2.5" />
      {promised && <path d="M60 2 l4 7 8 1 -6 5 2 8 -8 -4 -8 4 2 -8 -6 -5 8 -1 z" fill="#e8c25a" stroke="#7a5410" strokeWidth="1.5" />}
    </svg>
  );
}

function TowerArt({ tone }: { tone: string }) {
  const tint = tone === 'mine' ? '#3f6fa8' : tone === 'ally' ? '#2f8f8a' : tone === 'rival' ? '#a8432f' : '#8a6a3a';
  return (
    <svg className="tower-art" viewBox="0 0 80 110" width={78} height={107} aria-hidden="true">
      <ellipse cx="40" cy="102" rx="32" ry="7" fill={tint} opacity="0.45" />
      <path d="M22 100 L26 34 H54 L58 100 Z" fill="#b3a48a" stroke="#4e3b28" strokeWidth="3" />
      <path d="M20 36 V22 H28 V28 H36 V22 H44 V28 H52 V22 H60 V36 Z" fill="#cbbd9e" stroke="#4e3b28" strokeWidth="3" />
      <rect x="34" y="52" width="12" height="18" rx="6" fill="#3a2a1c" />
      <path d="M40 22 V4" stroke="#4e3b28" strokeWidth="3" />
      <path d="M40 5 L60 11 L40 17 Z" fill={tint} stroke="#4e3b28" strokeWidth="2" />
    </svg>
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
            <GateArt tone={tone} promised={g.kind === 'promised'} />
            <span className="tag stronghold-tag"><b>⛩ {g.kind === 'promised' ? 'Promised Land Gate' : 'Border Gate'}</b><small>{holderLabelOf(s, g.owner)}</small></span>
          </button>
        );
      })}
      {towersOf(s).map((t) => {
        if (!inCull(cull, t.x, t.y)) return null;
        const tone = ownerTone(s, t.owner);
        const locked = palaceStatus(s, s.lastTick).phase === 'locked';
        return (
          <button key={t.id} className={'map-obj stronghold tower gate-' + tone + (highlightId === t.id ? ' tutorial-target' : '')} style={{ left: t.x, top: t.y, zIndex: 100 + Math.round(t.y) }} onClick={() => open(t.id, 'tower')} aria-label={t.name + ', held by ' + holderLabelOf(s, t.owner)}>
            <TowerArt tone={tone} />
            <span className="tag stronghold-tag"><b>{locked ? '🛡️ ' : '🗼 '}{t.name}</b><small>{holderLabelOf(s, t.owner)}</small></span>
          </button>
        );
      })}
    </>
  );
}

const toneColor = (tone: string) => tone === 'mine' ? '#3f6fa8' : tone === 'ally' ? '#2f8f8a' : tone === 'rival' ? '#a8432f' : '#b89a62';

/** 3x3 Kingdom Overview: zones, gate holders, the Grand Palace holder; tap a zone to pan there. */
export function KingdomOverview({ s, onGo, close }: { s: GameState; onGo: (x: number, y: number) => void; close: () => void }) {
  const palace = grandPalace(s);
  const p = playerTown(s);
  const home = zoneAt(p.x, p.y);
  const cell = (gx: number, gy: number) => ZONES.find((z) => z.gx === gx && z.gy === gy)!;
  return (
    <div className="kingdom-overview" role="dialog" aria-label="Kingdom Overview">
      <div className="detail-title"><span>🗺️</span><b>Kingdom Overview</b><button type="button" className="detail-close" onClick={close} aria-label="Close">✕</button></div>
      <div className="ko-grid">
        {[0, 1, 2].map((gy) => [0, 1, 2].map((gx) => {
          const z = cell(gx, gy);
          const lm = (s.landmarks ?? []).find((l) => zoneAt(l.x, l.y) === z.id);
          const c = zoneCenter(z.id);
          return (
            <button type="button" key={z.id} className={'ko-zone' + (z.center ? ' center' : '') + (home === z.id ? ' home' : '')} onClick={() => { onGo(c.x, c.y); close(); }} aria-label={'Go to ' + z.name}>
              <b>{z.name}</b>
              <small>{z.center ? '👑 ' : '⚑ '}{lm ? landmarkDef(lm).name : '—'}</small>
              <small className="ko-holder">{lm ? holderLabelOf(s, lm.owner) : ''}</small>
              {home === z.id && <span className="ko-you">🏰 You</span>}
            </button>
          );
        }))}
        {gatesOf(s).map((g) => {
          const za = zoneById(g.a), zb = zoneById(g.b);
          const mx = ((za.gx + zb.gx) / 2) * (100 / 3) + 100 / 6;
          const my = ((za.gy + zb.gy) / 2) * (100 / 3) + 100 / 6;
          return <span key={g.id} className={'ko-gate' + (g.kind === 'promised' ? ' promised' : '')} title={g.name + ': ' + holderLabelOf(s, g.owner)} style={{ left: mx + '%', top: my + '%', background: toneColor(ownerTone(s, g.owner)) }} />;
        })}
      </div>
      <div className="ko-legend"><span><i style={{ background: '#3f6fa8' }} />Your alliance</span><span><i style={{ background: '#2f8f8a' }} />Ally</span><span><i style={{ background: '#a8432f' }} />Rival</span><span><i style={{ background: '#b89a62' }} />Neutral</span></div>
      <div className="muted ko-palace">👑 Grand Palace: <b>{palace ? holderLabelOf(s, palace.owner) : 'Neutral'}</b> · dots are gates, colored by holder. Tap a zone to travel there.</div>
    </div>
  );
}

export function PalaceEventHud({ s, now, onJump, onOpen }: { s: GameState; now: number; onJump: () => void; onOpen: () => void }) {
  const k = s.kingdom;
  if (!k) return null;
  const st = palaceStatus(s, now);
  const ev = k.event;
  const board = crownLeaderboard(s);
  const live = st.phase !== 'locked';
  return (
    <div className={'palace-hud' + (live ? ' live' : '')}>
      <button type="button" className="palace-hud-main" onClick={onOpen} aria-label="Grand Palace Event">
        <b>👑 {live ? PHASE_NAMES[st.phase] + (st.preview ? ' (Preview)' : '') : 'Grand Palace · Royal Shield'}</b>
        {live ? (
          <small>{st.phase === 'vanguard' ? 'Watch-Towers open · Palace shielded' : st.phase === 'final' ? '2× Crown Points · faster rallies' : 'Hold the Palace for Crown Points'} · {dur(Math.max(0, st.phaseEndsAt - now))} left</small>
        ) : (
          <small>Reigning: {ev.winnerName ?? 'None yet'} · Next siege in {dur(Math.max(0, st.nextEventAt - now))}</small>
        )}
        {live && board.length > 0 && <small className="palace-board">{board.slice(0, 3).map((r) => (r.mine ? 'You' : r.name) + ' ' + Math.floor(r.points)).join(' · ')}</small>}
      </button>
      <button type="button" className="btn small gold palace-jump" onClick={onJump}>Jump to Palace</button>
    </div>
  );
}

export function PalaceEventPanel({ s, now, close, act, onJump }: { s: GameState; now: number; close: () => void; act: Act; onJump: () => void }) {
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
          {ev.chest && <button className="btn gold" onClick={() => act((stt, t) => claimMonarchChest(stt, t), '👑 Monarch Chest claimed')}>🎁 Claim Monarch Chest</button>}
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

export function StrongholdPanel({ s, now, id, close, act, onShowGate }: { s: GameState; now: number; id: string; close: () => void; act: Act; onShowGate: (gateId: string) => void }) {
  const p = playerTown(s);
  const f = strongholdById(s, id);
  const unlocked = s.heroes.filter((h) => h.unlocked);
  const [troops, setTroops] = useState<Troops>(() => ({}));
  const [hero, setHero] = useState<HeroId | null>(unlocked.find((h) => !heroBusy(s, 'player', h.id))?.id ?? null);
  if (!f) return null;
  const { sh, kind } = f;
  const gate = kind === 'gate' ? gatesOf(s).find((g) => g.id === id) : undefined;
  const mine = sh.owner === 'player';
  const allied = !mine && heldBySameAlliance(s, sh.owner, 'player');
  const own = sh.owner === null ? 'neutral' : mine ? 'mine' : allied ? 'ally' : 'rival';
  const d = strongholdDefenders(s, sh, kind);
  const chosen: Troops = {};
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) chosen[u] = troops[u];
  const travel = travelMs(s, 'player', Math.hypot(sh.x - p.x, sh.y - p.y), chosen, hero ? s.heroes.find((h) => h.id === hero) : undefined);
  const action: 'capture' | 'reinforce' = mine || allied ? 'reinforce' : 'capture';
  const lock = palaceLockReason(s, sh.id, now);
  const block = crossZoneBlock(s, 'player', sh.x, sh.y, sh.id);
  const stationed = troopCountOf(sh.garrison);
  const send = () => {
    const err = act((st, t) => startMarch(st, 'player', { kind: action, targetId: sh.id, troops: chosen, heroId: hero }, t), action === 'capture' ? 'Capture march departed' : 'Reinforcements departed');
    if (!err) { playHorn(); close(); }
  };
  const power = (t: Troops) => Object.entries(t).reduce((a, [u, n]) => a + (n ?? 0) * UNITS[u as UnitId].defense, 0);
  const est = estimateStrongholdCapture(s, sh.id, chosen, hero);
  const hidden = own === 'rival' && !sh.scouted;
  return (
    <div className="panel-back target-sheet-back" onClick={close}>
      <div className="panel target-sheet stronghold-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head"><h2>{kind === 'gate' ? '⛩ ' : '🗼 '}{sh.name}</h2><button className="close" onClick={close}>✕</button></div>
        <div className="panel-body">
          <div className="mon-meta row">
            <span className="pill lm-tier">{gate ? (gate.kind === 'promised' ? 'Promised Land Gate' : 'Outer-Border Gate') : 'Palace Watch-Tower'}</span>
            <span className={'pill holder-' + own}>Holder: {holderLabelOf(s, sh.owner)}</span>
            {gate && <span className="pill">{zoneById(gate.a).name} ↔ {zoneById(gate.b).name}</span>}
          </div>
          <div className="card lm-buff">{gate ? <><b>Passage:</b> only members of the alliance holding this gate may march troops between {zoneById(gate.a).name} and {zoneById(gate.b).name}.</> : <><b>Siege bonus:</b> each Watch-Tower held by an alliance grants +6% Palace Attack & Defense during the Sunday Siege Day.</>}</div>
          {lock && <div className="card gate-block">🛡️ {lock}</div>}
          {block && <GateBlockNotice s={s} x={sh.x} y={sh.y} targetId={sh.id} onShowGate={onShowGate} />}
          <div className="card">
            {hidden ? (
              <div className="row between"><span>Garrison: <b>unknown</b></span><button className="btn small blue" onClick={() => act((st) => scoutStronghold(st, sh.id), '🔭 Garrison scouted')}>🔭 Scout</button></div>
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
                <div className="hunt-odds-head"><b>{Math.round(est.winChance * 100)}% win chance</b></div>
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
          <p className="muted">Travel time: about {dur(travel)} · March slots {s.marches.filter((m) => m.owner === 'player' && m.phase !== 'returning').length}/{marchSlots(s, 'player')}</p>
          {!mine && !allied && !lock && !block && <RallyLauncher s={s} targetId={sh.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
          <div className="row target-actions">
            {!mine && !allied && <button className="btn red" disabled={!!lock || !!block} onClick={send}>⚔️ {sh.owner === null ? 'Capture' : 'Attack'}</button>}
            {(mine || allied) && <button className="btn blue" onClick={send}>🛡️ Reinforce</button>}
            {mine && <button className="btn gold" disabled={stationed === 0} onClick={() => act((st, t) => recallStronghold(st, 'player', sh.id, t), 'Garrison recalled — heading home')}>Recall Garrison</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PalacePreviewSettings({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const ev = s.kingdom?.event;
  if (!ev) return null;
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
