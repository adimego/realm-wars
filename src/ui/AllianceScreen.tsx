import { AllianceRelations, visibleRelationAlerts } from './AllianceRelations';
import { AllianceRequests, canSeeJoinRequests } from './AllianceRequests';
import { visibleJoinRequests } from '../game/sim/allianceRequests';
import { allianceResearchBadgeId, diplomacyBadgeId, isWarAlertRead, rallyBadgeId, visibleAllianceRallies, warAlerts } from '../game/sim/allianceWarAlerts';
import { useAllianceBadgeState, useReadVisibleAlerts } from './AllianceWarAlerts';
import { AllianceRankBadge, AllianceRankButton, AllianceRankSummary } from './AllianceRanks';
import { lordPower } from '../game/sim/power';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameState } from '../game/sim/types';
import { playerTown, troopCount, zoneAt, zoneLabel } from '../game/sim/engine';
import {
  allianceOf, embassyLevel, embassyAllySlots, diplomacyRoster, createAlliance, sendGift, inviteToAlliance,
  dismissAlly, leaveAlliance, embassyGarrisonPop, activeRallies, rallyTargetInfo, rallyCombinedTroops,
  cancelRally, alliedRallyCombined, isAlly,
  DEFAULT_ALLIANCE_NAME, DEFAULT_ALLIANCE_TAG,
} from '../game/sim/alliances';
import { embassyGarrisonCap } from '../game/sim/city';
import { rallyRoom, rallyLeaderCapacity } from '../game/sim/embassy';
import { sendAllyResources, ALLY_RESOURCE_GIFT } from '../game/sim/scout';
import type { Act, FocusMap } from './Alliance';
import { RequestReinforcementsButton, AllianceAlertsList, sortNearbyLords, RECRUIT_PAGE } from './Alliance';
import { DiplomacyPanel } from './Diplomacy';
import { RallyJoinControls, rallyJoinMarches } from './RallyJoin';
import { dur, fmt } from './format';
import { LordLink, AllianceLink, type ProfileNav } from './Profiles';
import { allianceKeyOf } from '../game/sim/kingdom';
import { TerritorySection } from './Territory';
import { AllianceResearchSection } from './AllianceResearch';

import { AllianceTradeTab } from './AllianceTrade';

export type AllianceSubTab = 'members' | 'territory' | 'research' | 'trade' | 'rallies' | 'diplomacy' | 'relations' | 'requests';

/** Alliance features open at Castle Lv 5 (when the Embassy can be built), or earlier if already built/founded. */
export function allianceUnlocked(s: GameState): boolean {
  const p = playerTown(s);
  return p.buildings.castle >= 5 || (p.buildings.embassy ?? 0) > 0 || !!s.alliance?.founded;
}

export type RallyListKind = 'allied' | 'mine' | 'incoming';
export interface RallyListEntry { id: string; kind: RallyListKind; status: 'Gathering' | 'Marching' | 'Incoming'; joinable: boolean }

/**
 * Single source of truth for the Rallies sub-tab: every rally card rendered there
 * (allied rallies you can join or joined, rallies you launched, incoming enemy rallies).
 */
export function allianceRallyList(s: GameState, now: number): RallyListEntry[] {
  const out: RallyListEntry[] = [];
  const visible = visibleAllianceRallies(s);
  for (const r of visible.allied) {
    const joined = r.joined.some((j) => j.owner === 'player')
      || !!rallyJoinMarches(s, r.id);
    out.push({ id: r.id, kind: 'allied', status: r.phase === 'prep' ? 'Gathering' : 'Marching', joinable: r.phase === 'prep' && r.departsAt > now && !joined });
  }
  for (const r of activeRallies(s)) out.push({ id: r.id, kind: 'mine', status: r.phase === 'prep' ? 'Gathering' : 'Marching', joinable: false });
  for (const r of visible.incoming) out.push({ id: r.id, kind: 'incoming', status: 'Incoming', joinable: false });
  return out;
}

/** Rallies sub-tab badge: rallies not yet viewed by this player. */
export function allianceRalliesBadge(s: GameState, now: number): number {
  return allianceUnlocked(s) ? new Set(allianceRallyList(s, now).map((r) => rallyBadgeId(r.id)).filter((id) => !isWarAlertRead(s, id))).size : 0;
}

/** Diplomacy sub-tab badge: incoming pact offers not yet viewed. */
export function allianceDiplomacyBadge(s: GameState): number {
  if (!allianceUnlocked(s)) return 0;
  return (s.alliance?.pactProposals ?? []).filter((p) => p.direction === 'incoming' && !isWarAlertRead(s, diplomacyBadgeId(p.id))).length;
}

export function allianceResearchBadge(s: GameState): number {
  const id = allianceResearchBadgeId(s);
  return id && !isWarAlertRead(s, id) ? 1 : 0;
}

/** Alliance nav badge: Rallies badge + Diplomacy badge. */
export function allianceAttentionCount(s: GameState, now: number): number {
  return allianceRalliesBadge(s, now) + allianceDiplomacyBadge(s) + visibleJoinRequests(s, now).length;
}

export interface AllianceScreenProps {
  s: GameState; now: number; act: Act; focusMap: FocusMap;
  sub: AllianceSubTab; setSub: (t: AllianceSubTab) => void;
  focusRallyId: string | null;
  goCity: () => void;
  browseTargets: () => void;
  reinforce: (townId: string) => void;
  nav?: ProfileNav;
  onPlaceTerritory?: (kind: import('./Territory').PlaceChoice) => void;
}

export function AllianceScreen(props: AllianceScreenProps) {
  const { s, sub, setSub, goCity } = props;
  const badgeState = useAllianceBadgeState(s);
  const researchId = allianceResearchBadgeId(s);
  useReadVisibleAlerts(sub === 'research' && allianceUnlocked(s) && s.alliance?.founded && researchId ? [researchId] : []);
  if (!allianceUnlocked(s)) {
    return (
      <div className="list-screen alliance-screen">
        <div className="card alliance-lock">
          <div className="alliance-lock-icon">🔒</div>
          <h2>Alliance</h2>
          <p>Unlocks at Castle Lv 5 — Build your Embassy to form alliances, join rallies, and negotiate pacts.</p>
          <button className="btn" onClick={goCity}>🏰 Go to City View</button>
        </div>
      </div>
    );
  }
  const rallyBadge = allianceRalliesBadge(badgeState, props.now);
  const diploBadge = allianceDiplomacyBadge(badgeState);
  const activeRes = allianceResearchBadge(badgeState) > 0;
  const requestCount = visibleJoinRequests(s, props.now).length;
  return (
    <div className="list-screen alliance-screen">
      <div className="alliance-subtabs" role="tablist" aria-label="Alliance sections">
        {([['members', '👥 Members'], ...(canSeeJoinRequests(s) ? [['requests', '📜 Requests'] as [AllianceSubTab, string]] : []), ['territory', '🗺️ Territory'], ['research', '🔬 Research'], ['trade', '⚖️ Trade'], ['rallies', '⚔️ Rallies'], ['diplomacy', '🕊️ Diplomacy'], ['relations', '🛡️ Relations']] as [AllianceSubTab, string][]).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={sub === id} className={'alliance-subtab' + (sub === id ? ' active' : '')} onClick={() => setSub(id)}>
            {id === 'requests' && requestCount > 0 && <span className="badge report-badge subtab-badge" aria-label={requestCount + ' pending join requests'}>{requestCount}</span>}
            {label}{id === 'research' && activeRes && <span className="badge report-badge subtab-badge" aria-label="active research">1</span>}
            {id === 'rallies' && rallyBadge > 0 && <span className="badge report-badge subtab-badge" aria-label={rallyBadge + ' rallies'}>{rallyBadge}</span>}
            {id === 'relations' && visibleRelationAlerts(s).length > 0 && <span className="badge report-badge subtab-badge">{visibleRelationAlerts(s).length}</span>}
            {id === 'diplomacy' && diploBadge > 0 && <span className="badge report-badge subtab-badge" aria-label={diploBadge + ' pending offers'}>{diploBadge}</span>}
          </button>
        ))}
      </div>
      {sub === 'members' && <MembersTab {...props} />}
      {sub === 'territory' && <TerritoryTab {...props} />}
      {sub === 'research' && <ResearchTab {...props} />}
      {sub === 'trade' && <AllianceTradeTab s={s} now={props.now} act={props.act} isLeader={!s.multiplayer || (s.mpIsAllianceLeader ?? true)} focusMap={(x, y, id) => props.focusMap(x, y, id ?? null)} />}
      {sub === 'rallies' && <RalliesTab {...props} />}
      {sub === 'diplomacy' && <DiplomacyTab {...props} />}
      {sub === 'requests' && <AllianceRequests s={s} now={props.now} act={props.act} />}
      {sub === 'relations' && <AllianceRelations s={s} now={props.now} act={props.act} />}
    </div>
  );
}


function MembersTab({ s, now, act, focusMap, reinforce, nav }: AllianceScreenProps) {
  const a = allianceOf(s);
  const lvl = embassyLevel(s);
  const slots = embassyAllySlots(lvl, s);
  const roster = diplomacyRoster(s, now);
  const allies = roster.filter((r) => r.allied);
  const p = playerTown(s);
  const others = sortNearbyLords(roster.filter((r) => !r.allied), p);
  const [lordLimit, setLordLimit] = useState(RECRUIT_PAGE);
  const [name, setName] = useState(a.name);
  const [tag, setTag] = useState(a.tag);
  const market = (p.buildings.marketplace ?? 0) > 0;
  const heldGates = (s.kingdom?.gates ?? []).filter((g) => g.owner === 'player' || (g.owner && isAlly(s, g.owner))).length;
  const heldLandmarks = (s.landmarks ?? []).filter((l) => l.owner === 'player' || (l.owner && isAlly(s, l.owner))).length;
  const totalPower = lordPower(s, 'player') + allies.reduce((x, r) => x + lordPower(s, r.botId), 0);
  const myMarches = s.marches.filter((m) => m.owner === 'player' && m.phase !== 'returning').length;

  return (
    <div className="alliance-members">
      {!a.founded ? (
        <FoundCard s={s} act={act} lvl={lvl} name={name} tag={tag} setName={setName} setTag={setTag} />
      ) : (
        <div className="card ally-head alliance-overview">
          <div className="row between">
            <span><AllianceLink akey="player" nav={nav} className="profile-head-link"><span className="ally-tag">[{a.tag}]</span> <b>{a.name}</b></AllianceLink></span>
            <span className="muted">Embassy Lv {lvl}</span>
          </div>
          <div className="alliance-stats">
            <div><small>Members</small><b>{allies.length + 1}/{slots + 1}</b></div>
            <div><small>Total power</small><b>{fmt(totalPower)}</b></div>
            <div><small>Gates held</small><b>{heldGates}</b></div>
            <div><small>Landmarks</small><b>{heldLandmarks}</b></div>
            <div><small>Open slots</small><b>{Math.max(0, slots - allies.length)}</b></div>
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            <RequestReinforcementsButton s={s} now={now} act={act} small />
            <button className="btn small red" onClick={() => { if (confirm('Disband your alliance? All allies will leave.')) act((st, t) => leaveAlliance(st, t), 'Alliance disbanded'); }}>Disband</button>
          </div>
          {Math.max(0, slots - allies.length) > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Invite Friendly lords below to fill {Math.max(0, slots - allies.length)} open ally slot{slots - allies.length === 1 ? '' : 's'}.</div>}
        </div>
      )}


      <h3 className="ally-h">👥 Roster</h3>
      <AllianceRankSummary s={s} />
      <div className="card ally-card allied member-card">
        <div className="row between">
          <span>{a.founded && <span className="ally-tag mine">[{a.tag}]</span>} <LordLink owner="player" nav={nav}><b>{p.name}</b></LordLink> <span className="muted">· You · Castle Lv {p.buildings.castle}</span></span>
          <span className="standing friendly">Leader</span>
        </div>
        <div className="muted member-meta">Power {fmt(lordPower(s, 'player'))} · {zoneLabel(zoneAt(p.x, p.y))} · {myMarches} march{myMarches === 1 ? '' : 'es'} out · Embassy garrison {fmt(embassyGarrisonPop(s))}/{fmt(embassyGarrisonCap(lvl))} pop</div>
      </div>
      {allies.map((r) => {
        const marches = s.marches.filter((m) => m.owner === r.botId && m.phase !== 'returning').length;
        return (
          <div className="card ally-card allied member-card" key={r.botId}>
            <div className="row between">
              <span><span className="ally-tag">[{a.tag}]</span> <LordLink owner={r.botId} nav={nav}><b>{r.name}</b></LordLink> <span className="muted">· Castle Lv {r.castleLevel}</span></span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><AllianceRankBadge s={s} member={r.botId} /><span className="standing friendly">Ally · Trust {r.trust}</span></span>
            </div>
            <div className="muted member-meta">Power {fmt(lordPower(s, r.botId))} · {zoneLabel(zoneAt(r.x, r.y))} · {marches > 0 ? marches + ' march' + (marches === 1 ? '' : 'es') + ' on the map' : 'No marches out'}</div>
            <div className="row member-actions">
              <button className="btn small blue" onClick={() => focusMap(r.x, r.y, r.townId)}>🗺️ Jump to Castle</button>
              <AllianceRankButton s={s} member={r.botId} name={r.name} act={act} />
              <button className="btn small" onClick={() => reinforce(r.townId)}>🛡️ Reinforce</button>
              <button className="btn small gold" disabled={!market} title={market ? 'Send ' + ALLY_RESOURCE_GIFT + ' of each resource' : 'Build the Marketplace to send resources'} onClick={() => act((st, t) => sendAllyResources(st, r.botId, t), '🎁 Resources sent to ' + r.name, { type: 'game_action', action: 'send_ally_resources', args: [r.botId] })}>🎁 Send Resources</button>
              <button className="btn small red" onClick={() => act((st, t) => dismissAlly(st, r.botId, t), 'Ally dismissed', { type: 'game_action', action: 'dismiss_ally', args: [r.botId] })}>Dismiss</button>
            </div>
            {!market && <div className="muted" style={{ fontSize: 12 }}>Build the Marketplace to send resources to allies.</div>}
          </div>
        );
      })}
      {a.founded && allies.length === 0 && <p className="muted">No allied lords yet. Send gifts to neighbouring lords until they are Friendly, then invite them.</p>}

      <h3 className="ally-h">🕊️ Nearby Lords · Recruit</h3>
      <p className="muted" style={{ fontSize: 12, margin: '2px 0 6px' }}>Send gifts to build trust. Friendly lords accept alliance invitations.</p>
      {(s.kingdom?.aiAlliances.length ?? 0) === 0 && <p className="muted" style={{ fontSize: 12, margin: '2px 0 6px' }}>No rival alliances have formed yet. Lords begin founding alliances once they reach Castle Lv 5 and build an Embassy.</p>}
      {others.slice(0, lordLimit).map((r) => (
        <div className={'card ally-card ' + r.standing.toLowerCase()} key={r.botId}>
          <div className="row between">
            <span><LordLink owner={r.botId} nav={nav}><b>{r.name}</b></LordLink>{" "}
            {(() => { const k = allianceKeyOf(s, r.botId); const ai = s.kingdom?.aiAlliances.find((x) => x.id === k); return ai ? <AllianceLink akey={ai.id} nav={nav}><span className="ally-tag rival">[{ai.tag}]</span></AllianceLink> : null; })()}{" "}
            <span className="muted">· Castle Lv {r.castleLevel} · {zoneLabel(zoneAt(r.x, r.y))}</span></span>
            <span className={'standing ' + r.standing.toLowerCase()}>{r.standing} · Trust {r.trust}</span>
          </div>
          <div className="trust-bar" aria-hidden="true"><div className={'trust-fill ' + r.standing.toLowerCase()} style={{ width: r.trust + '%' }} /></div>
          <div className="row" style={{ marginTop: 4 }}>
            <button className="btn small gold" disabled={r.giftReadyIn > 0} onClick={() => act((st, t) => sendGift(st, r.botId, t), '🎁 Gift sent to ' + r.name, { type: 'game_action', action: 'send_gift', args: [r.botId] })}>🎁 {r.giftReadyIn > 0 ? 'Gift in ' + dur(r.giftReadyIn) : 'Send Gift'}</button>
            <button className="btn small" disabled={!!r.inviteWhy} title={r.inviteWhy ?? 'Invite to alliance'} onClick={() => act((st, t) => inviteToAlliance(st, r.botId, t), '✉️ Invitation sent to ' + r.name, { type: 'game_action', action: 'invite_ally', args: [r.botId] })}>Invite to Alliance</button>
            <button className="btn small blue" onClick={() => focusMap(r.x, r.y, r.townId)}>🗺️</button>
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

function FoundCard({ act, lvl, name, tag, setName, setTag }: { s: GameState; act: Act; lvl: number; name: string; tag: string; setName: (v: string) => void; setTag: (v: string) => void }) {
  return (
    <div className="card">
      <b>Found your Alliance</b>
      {lvl < 1 ? <p className="muted">Construct the Embassy in your city to found an alliance and invite lords.</p> : (
        <>
          <div className="row ally-name-row" style={{ margin: '6px 0' }}>
            <input aria-label="Alliance name" className="ally-input" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder={DEFAULT_ALLIANCE_NAME} />
            <input aria-label="Alliance tag" className="ally-input tag" value={tag} maxLength={3} onChange={(e) => setTag(e.target.value.toUpperCase())} placeholder={DEFAULT_ALLIANCE_TAG} />
          </div>
          <button className="btn" onClick={() => act((st, t) => createAlliance(st, name, tag, t), '🤝 Alliance founded')}>Found Alliance</button>
        </>
      )}
    </div>
  );
}

export function RalliesTab({ s, now, act, focusMap, focusRallyId, browseTargets, nav }: AllianceScreenProps) {
  const { allied, mine, incoming: counters } = visibleAllianceRallies(s);
  const shownRallies = new Set([...allied, ...mine, ...counters].map((r) => r.id));
  useReadVisibleAlerts([
    ...[...shownRallies].map(rallyBadgeId),
    ...warAlerts(s).filter((a) => a.rallyId && shownRallies.has(a.rallyId)).map((a) => a.id),
  ]);
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  useEffect(() => {
    if (!focusRallyId) return;
    const el = refs.current[focusRallyId];
    if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); el.classList.add('rally-focus'); }
  }, [focusRallyId, allied.length]);
  const a = allianceOf(s);

  return (
    <div className="alliance-rallies">
      <div className="row between" style={{ marginBottom: 6 }}>
        <h3 className="ally-h" style={{ margin: 0 }}>⚔️ Allied Rallies</h3>
        <button className="btn small blue" onClick={browseTargets}>🗺️ Browse Targets / Launch Rally</button>
      </div>
      {!a.founded || a.members.length === 0 ? <p className="muted diplo-note">{s.multiplayer ? 'Join or invite allies on the Members tab to rally together.' : 'Invite allies on the Members tab to rally together.'}</p> : null}
      {allied.length === 0 && <p className="muted diplo-note">No allied rallies right now. Allied lords call rallies you can join here.</p>}
      {focusRallyId && ![...allied, ...mine, ...counters].some((r) => r.id === focusRallyId) && <div className="card diplo-card" role="status">That rally has ended or is no longer available.</div>}
      {allied.map((r) => {
        const info = rallyTargetInfo(s, r.targetId);
        const leader = s.towns.find((t) => t.owner === r.leaderId);
        const combined = troopCount(alliedRallyCombined(r));
        const capacity = Math.max(combined, troopCount(r.troops) * (1 + Math.max(1, a.members.length)));
        return (
          <div data-rally-card={r.id} className={'card diplo-card allied-rally rally-join-card' + (focusRallyId === r.id ? ' rally-focus' : '')} key={r.id} data-rally={r.id} ref={(el) => { refs.current[r.id] = el; }}>
            <div className="diplo-line"><b><span className={'rally-status st-' + (r.phase === 'prep' ? 'gathering' : 'marching')}>{r.phase === 'prep' ? 'Gathering' : 'Marching'}</span> 🏳️ {leader ? <LordLink owner={leader.owner} nav={nav}>{leader.name}</LordLink> : 'Ally'}'s rally → <RallyTargetLink s={s} targetId={r.targetId} nav={nav}>{info?.name ?? 'Target'}</RallyTargetLink></b><span className="diplo-timer">{r.phase === 'prep' ? 'Departs in ' + dur(Math.max(0, r.departsAt - now)) : 'Marching'}</span></div>
            <div className="muted diplo-msg">Leader: <b>{leader ? <LordLink owner={leader.owner} nav={nav}>{leader.name}</LordLink> : 'Ally'}</b> · Target: <b><RallyTargetLink s={s} targetId={r.targetId} nav={nav}>{info?.name ?? 'Target'}</RallyTargetLink></b></div>
            <div className="rally-fill" aria-label={'Rally troops ' + combined + ' of ' + capacity}>
              <div className="rally-fill-bar"><div className="rally-fill-inner" style={{ width: Math.min(100, Math.round((combined / Math.max(1, capacity)) * 100)) + '%' }} /></div>
              <span className="muted">{fmt(combined)} / {fmt(capacity)} troops</span>
            </div>
            <div className="muted diplo-msg">Joined: {leader?.name ?? 'Leader'} ({fmt(troopCount(r.troops))}){r.joined.length ? ', ' + r.joined.map((j) => (j.owner === 'player' ? 'You' : s.towns.find((t) => t.owner === j.owner)?.name ?? 'Ally') + ' (' + fmt(troopCount(j.troops)) + ')').join(', ') : ''}</div>
            <RallyJoinControls s={s} r={r} now={now} act={act} />
            {info && <div className="row diplo-actions"><button className="btn small blue" onClick={() => focusMap(info.x, info.y, r.targetId)}>🗺️ Jump to Target</button></div>}
          </div>
        );
      })}

      <h3 className="ally-h">🛡️ Your Rallies</h3>
      {mine.length === 0 && <p className="muted diplo-note">You have no active rallies. Use Browse Targets to pick a rival castle, gate or landmark and launch one.</p>}
      {mine.map((r) => {
        const info = rallyTargetInfo(s, r.targetId);
        return (
          <div className="card diplo-card" data-rally-card={r.id} key={r.id}>
            <div className="diplo-line"><b><span className={'rally-status st-' + (r.phase === 'prep' ? 'gathering' : 'marching')}>{r.phase === 'prep' ? 'Gathering' : 'Marching'}</span> Your rally → <RallyTargetLink s={s} targetId={r.targetId} nav={nav}>{info?.name ?? 'Target'}</RallyTargetLink></b><span className="diplo-timer">{r.phase === 'prep' ? 'Departs in ' + dur(Math.max(0, r.departsAt - now)) : 'Marching'}</span></div>
            <div className="muted diplo-msg">Combined {fmt(troopCount(rallyCombinedTroops(r)))} troops · Allied lords joined: {r.joined.length ? r.joined.map((j) => (s.towns.find((t) => t.owner === j.owner)?.name ?? 'Ally') + ' (' + troopCount(j.troops) + ')').join(', ') : 'none yet'}</div>
            {r.phase === 'prep' && <div className="muted diplo-msg">Allied joining capacity: {fmt(rallyLeaderCapacity(s, 'player') - rallyRoom(s, r, 'player'))}/{fmt(rallyLeaderCapacity(s, 'player'))} pop, including troops on the way</div>}
            <div className="row diplo-actions">
              {info && <button className="btn small blue" onClick={() => focusMap(info.x, info.y, r.targetId)}>🗺️ Jump to Target</button>}
              {r.phase === 'prep' && <button className="btn small red" onClick={() => act((st, t) => cancelRally(st, r.id, t), 'Rally cancelled', { type: 'game_action', action: 'cancel_rally', args: [r.id] })}>Cancel Rally</button>}
            </div>
          </div>
        );
      })}

      <h3 className="ally-h">🔥 Incoming Enemy Rallies</h3>
      {counters.length === 0 && <p className="muted diplo-note">No enemy rallies are gathering against your alliance.</p>}
      {counters.map((r) => {
        const info = rallyTargetInfo(s, r.targetId);
        return (
          <div className="card diplo-card counter" data-rally-card={r.id} key={r.id}>
            <div className="diplo-line"><b><span className="rally-status st-incoming">Incoming</span> 🔥 Enemy rally → <RallyTargetLink s={s} targetId={r.targetId} nav={nav}>{info?.name ?? 'Target'}</RallyTargetLink></b><span className="diplo-timer">{r.phase === 'prep' ? 'Departs in ' + dur(Math.max(0, r.departsAt - now)) : 'Marching'}</span></div>
            <div className="muted diplo-msg">Led by {s.towns.some((t) => t.owner === r.leaderId) ? <LordLink owner={r.leaderId} nav={nav}>{s.towns.find((t) => t.owner === r.leaderId)!.name}</LordLink> : 'a rival'} · {fmt(troopCount(alliedRallyCombined(r)))} troops{r.joined.length ? ' · ' + r.joined.length + ' contingent' + (r.joined.length > 1 ? 's' : '') + ' joined' : ''}</div>
            {info && <div className="row diplo-actions"><button className="btn small blue" onClick={() => focusMap(info.x, info.y, r.targetId)}>🗺️ Jump to Target</button></div>}
          </div>
        );
      })}
      <AllianceAlertsList s={s} now={now} act={act} focusMap={focusMap} />
    </div>
  );
}

function TerritoryTab({ s, now, act, focusMap, onPlaceTerritory, setSub }: AllianceScreenProps) {
  if (!s.alliance?.founded) return <p className="muted">🗺️ Found your alliance in the <button className="btn small" onClick={() => setSub('members')}>👥 Members</button> tab to claim Alliance Territory and use the Alliance Treasury.</p>;
  return <TerritorySection s={s} now={now} act={act} focusMap={(x, y, id) => focusMap(x, y, id ?? null)} onPlace={onPlaceTerritory ?? (() => {})} />;
}

function ResearchTab({ s, now, act, setSub }: AllianceScreenProps) {
  if (!s.alliance?.founded) return <p className="muted">🔬 Found your alliance in the <button className="btn small" onClick={() => setSub('members')}>👥 Members</button> tab to start Alliance Research.</p>;
  return <AllianceResearchSection s={s} now={now} act={act} isLeader={true} onGoTerritory={() => setSub('territory')} />;
}

function DiplomacyTab({ s, now, act, focusMap, nav }: AllianceScreenProps) {
  if (embassyLevel(s) < 1) return <p className="muted">🏛️ Construct the Embassy to conduct diplomacy.</p>;
  return <DiplomacyPanel s={s} now={now} act={act} focusMap={focusMap} hideRallies nav={nav} />;
}

/** Rally target name: links to the target lord's profile (castles) — landmarks/gates/monsters stay plain text. */
export function RallyTargetLink({ s, targetId, nav, children }: { s: GameState; targetId: string; nav?: ProfileNav; children: ReactNode }) {
  const town = s.towns.find((t) => t.id === targetId);
  if (!town || !nav) return <>{children}</>;
  return <LordLink owner={town.owner} nav={nav}>{children}</LordLink>;
}
