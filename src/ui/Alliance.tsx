import type { PlayerCommand } from '../game/sim/multiplayer';
import { useState } from 'react';
import { zoneAt } from '../game/sim/engine';
import { playHorn } from './sfx';
import type { GameState, Troops } from '../game/sim/types';
import type { HeroId } from '../game/config/heroes';
import { HEROES } from '../game/config/heroes';
import { UNIT_IDS, UNITS } from '../game/config/units';
import { playerTown, heroBusy, troopCount } from '../game/sim/engine';
import { embassyGarrisonCap } from '../game/sim/city';
import { rallyRoom, rallyLeaderCapacity } from '../game/sim/embassy';
import {
  allianceOf, embassyLevel, embassyAllySlots, diplomacyRoster, createAlliance, renameAlliance, sendGift, inviteToAlliance,
  dismissAlly, leaveAlliance, requestReinforcements, sendAlliesHome, embassyGarrisonPop, allianceAlerts, dismissAllianceAlert,
  activeRallies, launchRally, cancelRally, rallyBlockReason, rallyTargetInfo, rallyCombinedTroops, rallyCombinedPower,
  playerAidAt, recallAllyReinforcement, GIFT_COST, DEFAULT_ALLIANCE_NAME, DEFAULT_ALLIANCE_TAG, isAlly,
} from '../game/sim/alliances';
import { dur, fmt } from './format';
import { WarAlertCards, WarAlertContext, useAlertRead } from './AllianceWarAlerts';
import { useContext } from 'react';
import { warAlerts, isSupersededRallyAlert, legacyAlertId } from '../game/sim/allianceWarAlerts';
import { DiplomacyPanel, CastlePactActions } from './Diplomacy';
import { RallyTroopPicker, cleanTroops, shareOfGarrison } from './RallyTroops';

export type Act = (fn: (s: GameState, now: number) => string | null, okMsg?: string, mp?: PlayerCommand) => string | null;
export type FocusMap = (x: number, y: number, id: string | null) => void;

const RES = ['food', 'wood', 'stone', 'gold'] as const;

export function AllianceBadge({ s, botId }: { s: GameState; botId: string }) {
  const a = s.alliance;
  if (!a?.founded) return null;
  if (botId === 'player') return <span className="ally-tag mine">[{a.tag}]</span>;
  if (isAlly(s, botId)) return <span className="ally-tag">[{a.tag}] Ally</span>;
  return null;
}

/** Request Reinforcements button with cooldown, reused by Embassy and Watchtower. */
export function RequestReinforcementsButton({ s, now, act, small }: { s: GameState; now: number; act: Act; small?: boolean }) {
  const a = allianceOf(s);
  const wait = a.reinforceReadyAt - now;
  const disabled = !a.founded || a.members.length === 0 || wait > 0;
  return (
    <button className={'btn blue' + (small ? ' small' : '')} disabled={disabled} onClick={() => act((st, t) => requestReinforcements(st, t), '📯 Reinforcements requested', { type: 'game_action', action: 'request_reinforcements', args: [] })}>
      📯 Request Reinforcements{wait > 0 ? ' · ' + dur(wait) : ''}
    </button>
  );
}

export function AllianceAlertsList({ s, now, act, focusMap, openRally }: { s: GameState; now: number; act: Act; focusMap?: FocusMap; openRally?: (rallyId: string | null) => void }) {
  const alerts = allianceAlerts(s).filter((al) => !isSupersededRallyAlert(al));
  const live = warAlerts(s);
  const isRead = useAlertRead();
  const nav = useContext(WarAlertContext);
  if (!alerts.length && !live.length) return null;
  return (
    <div className="ally-alerts">
      <h3 className="ally-h">🔔 Alliance Alerts</h3>
      <WarAlertCards alerts={live} now={now} focusMap={focusMap} openRally={openRally} extraReadIds={alerts.map((al) => legacyAlertId(al.id))} />
      {alerts.slice(0, 5).map((al) => (
        <div className={'card ally-alert' + (isRead(legacyAlertId(al.id)) ? ' ally-alert-read' : '')} key={al.id}
          onClick={() => { if (!isRead(legacyAlertId(al.id))) nav?.markRead?.([legacyAlertId(al.id)]); }}>
          <div className="row between"><b>{al.title}</b><span className="muted">{isRead(legacyAlertId(al.id)) ? 'Read · ' : ''}{dur(Math.max(0, now - al.at))} ago</span></div>
          <div className="muted">{al.text}</div>
          <div className="row" style={{ marginTop: 4 }}>
            {openRally && al.title.startsWith('Allied Rally') && (() => {
              const r = (s.alliance?.alliedRallies ?? []).find((x) => x.targetId === al.targetId && x.phase === 'prep');
              return r ? <button className="btn small" onClick={() => openRally(r.id)}>⚔️ Join Rally</button> : null;
            })()}
            {focusMap && <button className="btn small blue" onClick={() => focusMap(al.x, al.y, al.targetId)}>🗺️ Show on map</button>}
            <button className="btn small gold" onClick={() => act((st) => { dismissAllianceAlert(st, al.id); return null; }, undefined, { type: 'game_action', action: 'dismiss_alert', args: [al.id] })}>Dismiss</button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function RallyCards({ s, now, act, focusMap }: { s: GameState; now: number; act: Act; focusMap?: FocusMap }) {
  const rallies = activeRallies(s);
  if (!rallies.length) return null;
  return (
    <div className="ally-rallies">
      <h3 className="ally-h">⚔️ Active Rallies</h3>
      {rallies.map((r) => {
        const info = rallyTargetInfo(s, r.targetId);
        const combined = rallyCombinedTroops(r);
        const march = r.marchId ? s.marches.find((m) => m.id === r.marchId) : undefined;
        return (
          <div className="card rally-card" key={r.id}>
            <div className="row between">
              <b>Rally → {info?.name ?? 'Target'}</b>
              <span className="rally-timer">{r.phase === 'prep' ? 'Departs in ' + dur(Math.max(0, r.departsAt - now)) : march ? 'Arrives in ' + dur(Math.max(0, march.arriveAt - now)) : 'Marching'}</span>
            </div>
            <div className="muted">
              Your contingent: {troopCount(r.troops)} · Allies joined: {r.joined.length ? r.joined.map((j) => (s.towns.find((t) => t.owner === j.owner)?.name ?? 'Ally') + ' (' + troopCount(j.troops) + ')').join(', ') : r.phase === 'prep' ? 'waiting for allies to answer' : 'none'}
            </div>
            <div>Combined troops: <b>{troopCount(combined)}</b> · Combined power: <b>{fmt(Math.round(rallyCombinedPower(s, r)))}</b></div>
            {r.phase === 'prep' && <div className="muted">Allied joining capacity: {fmt(rallyLeaderCapacity(s, 'player') - rallyRoom(s, r, 'player'))}/{fmt(rallyLeaderCapacity(s, 'player'))} pop, including troops on the way</div>}
            {r.phase === 'prep' && (() => {
              const inbound = s.marches.filter((m) => m.allianceRole === 'rallyJoin' && m.rallyId === r.id && m.phase === 'outbound');
              return inbound.length ? <div className="muted">{inbound.length} allied contingent{inbound.length > 1 ? 's' : ''} marching to your castle.</div> : null;
            })()}
            <div className="row" style={{ marginTop: 4 }}>
              {focusMap && info && <button className="btn small blue" onClick={() => focusMap(info.x, info.y, r.targetId)}>🗺️ Target</button>}
              {r.phase === 'prep' && <button className="btn small red" onClick={() => act((st, t) => cancelRally(st, r.id, t), 'Rally cancelled', { type: 'game_action', action: 'cancel_rally', args: [r.id] })}>Cancel Rally</button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Embassy: Alliance & Diplomacy, Reinforcements and Rallies. */
export function AllianceEmbassy({ s, now, act, focusMap, openAlliance }: { s: GameState; now: number; act: Act; focusMap?: FocusMap; openAlliance?: (sub?: 'members' | 'rallies' | 'diplomacy', rallyId?: string | null) => void }) {
  const a = allianceOf(s);
  const lvl = embassyLevel(s);
  const slots = embassyAllySlots(lvl, s);
  const [name, setName] = useState(a.name);
  const [tag, setTag] = useState(a.tag);
  const [editing, setEditing] = useState(false);
  const roster = diplomacyRoster(s, now);
  const allies = roster.filter((r) => r.allied);
  const p = playerTown(s);
  const others = sortNearbyLords(roster.filter((r) => !r.allied), p);
  const [lordLimit, setLordLimit] = useState(RECRUIT_PAGE);
  const cap = embassyGarrisonCap(lvl);
  const stationedPop = embassyGarrisonPop(s);

  if (lvl < 1) return <p className="muted">{p.buildings.castle < 5
    ? 'Upgrade your Castle to Lv 5, then construct the Embassy to found an alliance.'
    : 'Construct the Embassy to found an alliance.'}</p>;

  return (
    <div className="alliance-embassy">
      <h3 className="ally-h">🤝 Alliance &amp; Diplomacy</h3>
      {!a.founded ? (
        <div className="card">
          <b>Found your Alliance</b>
          <div className="row ally-name-row" style={{ margin: '6px 0' }}>
            <input aria-label="Alliance name" className="ally-input" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder={DEFAULT_ALLIANCE_NAME} />
            <input aria-label="Alliance tag" className="ally-input tag" value={tag} maxLength={3} onChange={(e) => setTag(e.target.value.toUpperCase())} placeholder={DEFAULT_ALLIANCE_TAG} />
          </div>
          <button className="btn" onClick={() => act((st, t) => createAlliance(st, name, tag, t), '🤝 Alliance founded', { type: 'create_alliance', name, tag })}>Found Alliance</button>
        </div>
      ) : (
        <div className="card ally-head">
          {!editing ? (
            <div className="row between">
              <span><span className="ally-tag">[{a.tag}]</span> <b>{a.name}</b> <span className="muted">· Allies {allies.length}/{slots}</span></span>
              <button className="btn small gold" onClick={() => { setName(a.name); setTag(a.tag); setEditing(true); }}>✏️ Rename</button>
            </div>
          ) : (
            <div className="row ally-name-row">
              <input aria-label="Alliance name" className="ally-input" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
              <input aria-label="Alliance tag" className="ally-input tag" value={tag} maxLength={3} onChange={(e) => setTag(e.target.value.toUpperCase())} />
              <button className="btn small" onClick={() => { const err = act((st) => renameAlliance(st, name, tag), 'Alliance renamed', { type: 'game_action', action: 'rename_alliance', args: [name, tag] }); if (!err) setEditing(false); }}>Save</button>
              <button className="btn small gold" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          )}
          <div className="muted" style={{ marginTop: 4 }}>Embassy Lv {lvl}: up to {slots} allied lord{slots === 1 ? '' : 's'} · reinforcement garrison {fmt(stationedPop)}/{fmt(cap)} pop</div>
          <div className="row" style={{ marginTop: 6 }}>
            <RequestReinforcementsButton s={s} now={now} act={act} small />
            <button className="btn small red" onClick={() => { if (confirm('Disband your alliance? All allies will leave.')) act((st, t) => leaveAlliance(st, t), 'Alliance disbanded', { type: 'leave_alliance' }); }}>Disband</button>
          </div>
        </div>
      )}

      {a.embassyGarrison.length > 0 && (
        <div className="card">
          <div className="row between"><b>🛡️ Allied reinforcements in your Embassy</b><button className="btn small gold" onClick={() => act((st, t) => sendAlliesHome(st, null, t), 'Allies sent home', { type: 'game_action', action: 'send_allies_home', args: [null] })}>Send All Home</button></div>
          {a.embassyGarrison.map((g) => (
            <div className="row between ally-garrison-row" key={g.id}>
              <span><b>{s.towns.find((t) => t.owner === g.from)?.name ?? 'Ally'}</b> · {UNIT_IDS.filter((u) => (g.troops[u] ?? 0) > 0).map((u) => g.troops[u] + ' ' + UNITS[u].name).join(', ')} <span className="muted">· returns in {dur(Math.max(0, g.leavesAt - now))}</span></span>
              <button className="btn small gold" onClick={() => act((st, t) => sendAlliesHome(st, g.id, t), 'Ally sent home', { type: 'game_action', action: 'send_allies_home', args: [g.id] })}>Send Home</button>
            </div>
          ))}
          <div className="muted" style={{ fontSize: 12 }}>Stationed allies fight alongside your garrison against incoming attacks.</div>
        </div>
      )}
      {a.playerAid.length > 0 && (
        <div className="card">
          <b>🛡️ Your troops defending allies</b>
          {a.playerAid.map((aid) => (
            <div className="row between ally-garrison-row" key={aid.id}>
              <span>{troopCount(aid.troops)} troops at <b>{aid.targetType === 'town' ? s.towns.find((t) => t.id === aid.targetId)?.name : aid.targetId}</b> ({s.towns.find((t) => t.owner === aid.ally)?.name})</span>
              <button className="btn small gold" onClick={() => act((st, t) => recallAllyReinforcement(st, aid.targetId, t), 'Reinforcements recalled', { type: 'game_action', action: 'recall_ally_reinforcement', args: [aid.targetId] })}>Recall</button>
            </div>
          ))}
        </div>
      )}

      <RallyCards s={s} now={now} act={act} focusMap={focusMap} />
      <AllianceAlertsList s={s} now={now} act={act} focusMap={focusMap} openRally={openAlliance ? (id) => openAlliance('rallies', id) : undefined} />

      <DiplomacyPanel s={s} now={now} act={act} focusMap={focusMap} />

      {allies.length > 0 && <h3 className="ally-h">🏳️ Allied Lords</h3>}
      {allies.map((r) => (
        <div className="card ally-card allied" key={r.botId}>
          <div className="row between">
            <span><span className="ally-tag">[{a.tag}]</span> <b>{r.name}</b> <span className="muted">· Castle Lv {r.castleLevel}</span></span>
            <span className="standing friendly">Ally · Trust {r.trust}</span>
          </div>
          <div className="row" style={{ marginTop: 4 }}>
            {focusMap && <button className="btn small blue" onClick={() => focusMap(r.x, r.y, r.townId)}>🗺️ Show on map</button>}
            <button className="btn small red" onClick={() => act((st, t) => dismissAlly(st, r.botId, t), 'Ally dismissed', { type: 'game_action', action: 'dismiss_ally', args: [r.botId] })}>Dismiss Ally</button>
          </div>
        </div>
      ))}

      <h3 className="ally-h">🕊️ Diplomacy</h3>
      <p className="muted" style={{ fontSize: 12, margin: '2px 0 6px' }}>Send gifts ({RES.filter((k) => GIFT_COST[k]).map((k) => GIFT_COST[k] + ' ' + k).join(', ')}) to build trust. Friendly lords accept alliance invitations. Trading at the Marketplace and defeating common enemies also improve trust; attacking a lord lowers it.</p>
      {others.slice(0, lordLimit).map((r) => (
        <div className={'card ally-card ' + r.standing.toLowerCase()} key={r.botId}>
          <div className="row between">
            <span><b>{r.name}</b> <span className="muted">· Castle Lv {r.castleLevel}</span></span>
            <span className={'standing ' + r.standing.toLowerCase()}>{r.standing} · Trust {r.trust}</span>
          </div>
          <div className="trust-bar" aria-hidden="true"><div className={'trust-fill ' + r.standing.toLowerCase()} style={{ width: r.trust + '%' }} /></div>
          <div className="row" style={{ marginTop: 4 }}>
            <button className="btn small gold" disabled={r.giftReadyIn > 0 || RES.some((k) => p.resources[k] < GIFT_COST[k])} onClick={() => act((st, t) => sendGift(st, r.botId, t), '🎁 Gift sent to ' + r.name, { type: 'game_action', action: 'send_gift', args: [r.botId] })}>🎁 {r.giftReadyIn > 0 ? 'Gift in ' + dur(r.giftReadyIn) : 'Send Gift'}</button>
            <button className="btn small" disabled={!!r.inviteWhy} title={r.inviteWhy ?? 'Invite to alliance'} onClick={() => act((st, t) => inviteToAlliance(st, r.botId, t), '🤝 ' + r.name + ' joined your alliance', { type: 'game_action', action: 'invite_ally', args: [r.botId] })}>Invite to Alliance</button>
            {focusMap && <button className="btn small blue" onClick={() => focusMap(r.x, r.y, r.townId)}>🗺️</button>}
          </div>
          {r.inviteWhy && a.founded && r.standing !== 'Friendly' && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{r.inviteWhy}</div>}
        </div>
      ))}
      {others.length > lordLimit && (
        <button className="btn small" onClick={() => setLordLimit((n) => n + RECRUIT_PAGE * 2)}>Show more lords ({others.length - lordLimit} more)</button>
      )}
    </div>
  );
}

/** Diplomacy + alliance actions shown on a rival lord's castle panel on the World Map. */
export function CastleDiplomacy({ s, now, townId, act }: { s: GameState; now: number; townId: string; act: Act }) {
  const town = s.towns.find((t) => t.id === townId);
  if (!town || town.owner === 'player') return null;
  const lvl = embassyLevel(s);
  const r = diplomacyRoster(s, now).find((x) => x.botId === town.owner);
  if (!r) return null;
  const a = allianceOf(s);
  if (lvl < 1) return <p className="muted ally-diplo-locked">🏛️ Construct the Embassy to open diplomacy with {town.name}.</p>;
  return (
    <div className={'card ally-diplo ' + (r.allied ? 'allied' : r.standing.toLowerCase())}>
      <div className="row between">
        <span>{r.allied && <span className="ally-tag">[{a.tag}]</span>} <b>{r.allied ? 'Allied lord' : 'Diplomacy'}</b></span>
        <span className={'standing ' + (r.allied ? 'friendly' : r.standing.toLowerCase())}>{r.allied ? 'Ally' : r.standing} · Trust {r.trust}</span>
      </div>
      <div className="row" style={{ marginTop: 4 }}>
        {!r.allied && <button className="btn small gold" disabled={r.giftReadyIn > 0} onClick={() => act((st, t) => sendGift(st, r.botId, t), '🎁 Gift sent to ' + r.name, { type: 'game_action', action: 'send_gift', args: [r.botId] })}>🎁 {r.giftReadyIn > 0 ? 'Gift in ' + dur(r.giftReadyIn) : 'Send Gift'}</button>}
        {!r.allied && <button className="btn small" disabled={!!r.inviteWhy} title={r.inviteWhy ?? ''} onClick={() => act((st, t) => inviteToAlliance(st, r.botId, t), '🤝 ' + r.name + ' joined your alliance', { type: 'game_action', action: 'invite_ally', args: [r.botId] })}>Invite to Alliance</button>}
        {r.allied && <button className="btn small red" onClick={() => act((st, t) => dismissAlly(st, r.botId, t), 'Ally dismissed', { type: 'game_action', action: 'dismiss_ally', args: [r.botId] })}>Dismiss Ally</button>}
      </div>
      {!r.allied && r.inviteWhy && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{r.inviteWhy}</div>}
      {!r.allied && <CastlePactActions s={s} now={now} botId={r.botId} act={act} />}
    </div>
  );
}

/** Launch Rally controls for a rival castle, landmark or Lv 5+ monster, with exact per-unit troop inputs. */
export function RallyLauncher({ s, targetId, troops, heroId, act, onLaunched }: { s: GameState; targetId: string; troops: Troops; heroId: HeroId | null; act: Act; onLaunched?: () => void }) {
  const [prep, setPrep] = useState<number>(2);
  // Starts from the squad chosen in the panel above; the player can fine-tune exact counts here.
  const [pick, setPick] = useState<Troops | null>(null);
  const a = allianceOf(s);
  const info = rallyTargetInfo(s, targetId);
  if (!info || !a.founded || a.members.length === 0) return null;
  if (info.type === 'monster' && !info.ok && info.why?.includes('Lv')) return null;
  const squad = cleanTroops(s, pick ?? troops);
  const total = troopCount(squad);
  const why = rallyBlockReason(s, targetId) ?? info.why ?? (!heroId ? 'A rally needs a hero to lead it.' : total <= 0 ? 'Choose troops for the rally.' : null);
  return (
    <div className="card rally-launch">
      <div className="row between"><b>⚔️ Launch Rally</b>
        <span className="row">Prep {[2, 5].map((m) => <button key={m} className={'btn small' + (prep === m ? '' : ' gold')} onClick={() => setPrep(m)}>{m}m</button>)}</span>
      </div>
      <div className="muted" style={{ fontSize: 12 }}>Your rally squad{heroId ? ' led by ' + HEROES[heroId].name : ''} gathers at your castle while allies march to join. The combined rally departs when the timer ends.</div>
      <RallyTroopPicker s={s} value={squad} onChange={setPick} label="Rally troops"
        extra={<>
          <button type="button" className="btn small best-squad" title="Send every troop in your castle garrison" onClick={() => setPick(shareOfGarrison(s, 1))}>⭐ Best Squad</button>
          {pick !== null && <button type="button" className="btn small gold" title="Use the squad chosen above" onClick={() => setPick(null)}>↩ Panel squad</button>}
        </>} />
      <button className="btn blue small" style={{ marginTop: 4 }} disabled={!!why} onClick={() => { const err = act((st, t) => launchRally(st, targetId, squad, heroId, prep, t), '⚔️ Rally launched with ' + fmt(total) + ' troops', { type: 'game_action', action: 'launch_rally', args: [targetId, squad, heroId, prep] }); if (!err) { playHorn(); onLaunched?.(); } }}>⚔️ Launch Rally ({fmt(total)} troops · {prep}m)</button>
      {why && <div className="muted" style={{ fontSize: 12 }}>{why}</div>}
    </div>
  );
}

/** Recall control for the player's troops stationed with an ally. */
export function AllyAidStatus({ s, targetId, act }: { s: GameState; targetId: string; act: Act }) {
  const aids = playerAidAt(s, targetId);
  if (!aids.length) return null;
  const n = aids.reduce((a, x) => a + troopCount(x.troops), 0);
  return (
    <div className="card ally-aid-status row between">
      <span>🛡️ Your reinforcements stationed here: <b>{n}</b> troops</span>
      <button className="btn small gold" onClick={() => act((st, t) => recallAllyReinforcement(st, targetId, t), 'Reinforcements recalled — heading home', { type: 'game_action', action: 'recall_ally_reinforcement', args: [targetId] })}>Recall</button>
    </div>
  );
}

export function heroFree(s: GameState, id: HeroId) { return !heroBusy(s, 'player', id); }

export const RECRUIT_PAGE = 12;
/** Recruit list order: lords in your own zone first, then by distance from your castle. */
export function sortNearbyLords<T extends { x: number; y: number }>(list: T[], p: { x: number; y: number }): T[] {
  const home = zoneAt(p.x, p.y);
  return list.slice().sort((a, b) => {
    const az = zoneAt(a.x, a.y) === home ? 0 : 1, bz = zoneAt(b.x, b.y) === home ? 0 : 1;
    if (az !== bz) return az - bz;
    return Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y);
  });
}
