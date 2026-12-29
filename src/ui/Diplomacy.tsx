import { useState } from 'react';
import type { GameState, Troops } from '../game/sim/types';
import { troopCount } from '../game/sim/engine';
import {
  embassyLevel, activeRallies, rallyTargetInfo, rallyCombinedTroops,
  ensureDiplomacy, rivalAllianceRows, rivalAllianceName, proposeNap, respondNapProposal, withdrawNapProposal, breakNap,
  diplomacyFeed, activeAlliedRallies, joinAlliedRally, alliedRallyCombined, activeCoalitions, activeCounterRallies,
} from '../game/sim/alliances';
import { allianceKeyOf, allianceNameOf } from '../game/sim/kingdom';
import type { Act, FocusMap } from './Alliance';
import { dur, fmt } from './format';
import { RallyTroopPicker, cleanTroops, shareOfGarrison } from './RallyTroops';
import { KeyLink, LordLink, type ProfileNav } from './Profiles';

const FEED_ICON: Record<string, string> = { pact: '🕊️', proposal: '✉️', rally: '⚔️', coalition: '🛡️', counter: '🔥' };

/** Embassy: Non-Aggression Pacts, Joint Rallies, rival coalitions and the Diplomacy feed. */
export function DiplomacyPanel({ s, now, act, focusMap, hideRallies, nav }: { s: GameState; now: number; act: Act; focusMap?: FocusMap; hideRallies?: boolean; nav?: ProfileNav }) {
  ensureDiplomacy(s);
  const lvl = embassyLevel(s);
  const rows = rivalAllianceRows(s, now);
  const pacts = rows.filter((r) => r.pact);
  const incoming = (s.alliance?.pactProposals ?? []).filter((p) => p.direction === 'incoming');
  const rivals = rows.filter((r) => !r.pact);
  const allied = activeAlliedRallies(s);
  const mine = activeRallies(s);
  const coalitions = activeCoalitions(s, now);
  const counters = activeCounterRallies(s);
  const feed = diplomacyFeed(s);
  const [picks, setPicks] = useState<Record<string, Troops>>({});
  if (lvl < 1) return null;

  return (
    <div className="diplo-panel">
      <h3 className="ally-h">🕊️ Non-Aggression Pacts</h3>
      <p className="muted diplo-note">A pact lasts 24 game hours and can be renewed. While it holds, neither side attacks or raids the other. Breaking a pact early costs trust.</p>

      {incoming.length > 0 && <div className="diplo-sub">Incoming proposals</div>}
      {incoming.map((p) => (
        <div className="card diplo-card incoming" key={p.id}>
          <div className="diplo-line"><b><KeyLink s={s} akey={p.otherKey} nav={nav}>{rivalAllianceName(s, p.otherKey)}</KeyLink></b> <span className="muted">· offer expires in {dur(Math.max(0, p.expiresAt - now))}</span></div>
          <div className="muted diplo-msg">{p.message}</div>
          <div className="row diplo-actions">
            <button className="btn small" onClick={() => act((st, t) => respondNapProposal(st, p.id, true, t), '🕊️ Pact accepted', { type: 'game_action', action: 'respond_nap', args: [p.id, true] })}>Accept</button>
            <button className="btn small red" onClick={() => act((st, t) => respondNapProposal(st, p.id, false, t), 'Proposal declined', { type: 'game_action', action: 'respond_nap', args: [p.id, false] })}>Decline</button>
          </div>
        </div>
      ))}

      {pacts.length > 0 && <div className="diplo-sub">Active pacts</div>}
      {pacts.map((r) => (
        <div className="card diplo-card pact" key={r.key}>
          <div className="diplo-line"><b>🕊️ <KeyLink s={s} akey={r.key} nav={nav}>{r.name}</KeyLink></b> <span className="diplo-timer">{dur(Math.max(0, r.pact!.expiresAt - now))} left</span></div>
          <div className="muted diplo-msg">{r.standing} · Trust {r.trust} · {r.members.length} lord{r.members.length === 1 ? '' : 's'}</div>
          <div className="row diplo-actions">
            {r.outgoing
              ? <span className="muted">Renewal sent · awaiting reply</span>
              : <button className="btn small blue" onClick={() => act((st, t) => proposeNap(st, 'player', r.key, t), '✉️ Renewal offered', { type: 'game_action', action: 'propose_nap', args: [r.key] })}>Renew Pact</button>}
            <button className="btn small red" onClick={() => { if (confirm('Break the Non-Aggression Pact with ' + r.name + '? Trust will fall.')) act((st, t) => breakNap(st, 'player', r.pact!.id, t), 'Pact broken', { type: 'game_action', action: 'break_nap', args: [r.pact!.id] }); }}>Break Pact</button>
          </div>
        </div>
      ))}
      {!pacts.length && !incoming.length && <p className="muted diplo-note">No active pacts yet.</p>}

      <div className="diplo-sub">Rival alliances</div>
      {(s.kingdom?.aiAlliances.length ?? 0) === 0 && <p className="muted diplo-note">No rival alliances have formed yet. Lords begin founding alliances once they reach Castle Lv 5 and build an Embassy.</p>}
      {rivals.map((r) => {
        const cd = r.cooldownUntil - now;
        return (
          <div className="card diplo-card" key={r.key}>
            <div className="diplo-line">
              <b><KeyLink s={s} akey={r.key} nav={nav}>{r.name}</KeyLink></b>
              <span className={'standing ' + r.standing.toLowerCase()}>{r.standing} · Trust {r.trust}</span>
            </div>
            <div className="muted diplo-msg">
              {r.members.length > 1 || r.members[0] !== r.key ? r.members.map((id, i) => <span key={id}>{i > 0 ? ', ' : ''}<LordLink owner={id} nav={nav}>{s.towns.find((t) => t.owner === id)?.name ?? 'Lord'}</LordLink></span>) : 'Independent lord'}
              {r.inCoalitionAgainstYou && <span className="diplo-coalition-tag"> · 🛡️ In coalition against you</span>}
            </div>
            <div className="row diplo-actions">
              {r.outgoing ? (
                <>
                  <span className="muted">Proposal sent · awaiting reply</span>
                  <button className="btn small gold" onClick={() => act((st, t) => withdrawNapProposal(st, r.outgoing!.id, t), 'Proposal withdrawn', { type: 'game_action', action: 'withdraw_nap', args: [r.outgoing!.id] })}>Withdraw</button>
                </>
              ) : r.incoming ? (
                <span className="muted">They offered a pact · answer above</span>
              ) : (
                <button className="btn small blue" disabled={cd > 0} onClick={() => act((st, t) => proposeNap(st, 'player', r.key, t), '✉️ Pact proposed to ' + r.name, { type: 'game_action', action: 'propose_nap', args: [r.key] })}>
                  🕊️ {cd > 0 ? 'Envoys refused · ' + dur(cd) : 'Propose NAP'}
                </button>
              )}
            </div>
          </div>
        );
      })}

      {!hideRallies && <h3 className="ally-h">⚔️ Joint Rallies</h3>}
      {!hideRallies && mine.length === 0 && allied.length === 0 && <p className="muted diplo-note">No joint rallies right now. Launch a rally from a rival castle, gate or landmark; allied lords may call their own rallies for you to join.</p>}
      {!hideRallies && mine.map((r) => {
        const info = rallyTargetInfo(s, r.targetId);
        return (
          <div className="card diplo-card" key={r.id}>
            <div className="diplo-line"><b>Your rally → {info?.name ?? 'Target'}</b><span className="diplo-timer">{r.phase === 'prep' ? 'Departs in ' + dur(Math.max(0, r.departsAt - now)) : 'Marching'}</span></div>
            <div className="muted diplo-msg">
              Combined {fmt(troopCount(rallyCombinedTroops(r)))} troops · Allied lords joined: {r.joined.length ? r.joined.map((j) => (s.towns.find((t) => t.owner === j.owner)?.name ?? 'Ally') + ' (' + troopCount(j.troops) + ')').join(', ') : 'none yet'}
            </div>
          </div>
        );
      })}
      {!hideRallies && allied.map((r) => {
        const info = rallyTargetInfo(s, r.targetId);
        const leader = s.towns.find((t) => t.owner === r.leaderId);
        const youJoined = r.joined.some((j) => j.owner === 'player');
        const inbound = s.marches.some((m) => m.owner === 'player' && m.allianceRole === 'alliedRallyJoin' && m.rallyId === r.id);
        const send = cleanTroops(s, picks[r.id] ?? shareOfGarrison(s, 0.5));
        const sendTotal = troopCount(send);
        return (
          <div className="card diplo-card allied-rally" key={r.id}>
            <div className="diplo-line"><b>🏳️ {leader ? <LordLink owner={leader.owner} nav={nav}>{leader.name}</LordLink> : 'Ally'}'s rally → {info?.name ?? 'Target'}</b><span className="diplo-timer">{r.phase === 'prep' ? 'Departs in ' + dur(Math.max(0, r.departsAt - now)) : 'Marching'}</span></div>
            <div className="muted diplo-msg">
              Combined {fmt(troopCount(alliedRallyCombined(r)))} troops{r.joined.length ? ' · Joined: ' + r.joined.map((j) => (j.owner === 'player' ? 'You' : s.towns.find((t) => t.owner === j.owner)?.name ?? 'Ally') + ' (' + troopCount(j.troops) + ')').join(', ') : ''}
            </div>
            {r.phase === 'prep' && !youJoined && !inbound && (
              <div className="diplo-join">
                <RallyTroopPicker s={s} value={send} onChange={(t) => setPicks((prev) => ({ ...prev, [r.id]: t }))} label="Troops to send to the rally" />
                <div className="row diplo-actions">
                  <button className="btn small" disabled={sendTotal <= 0} onClick={() => act((st, t) => joinAlliedRally(st, r.id, send, null, t), '⚔️ Contingent of ' + fmt(sendTotal) + ' marching to join the rally', { type: 'game_action', action: 'join_allied_rally', args: [r.id, send, null] })}>⚔️ Join Rally ({fmt(sendTotal)})</button>
                </div>
              </div>
            )}
            {inbound && <div className="muted diplo-msg">Your contingent is marching to {leader?.name ?? 'your ally'}'s castle.</div>}
            {youJoined && <div className="diplo-msg">✅ You joined this rally.</div>}
            {focusMap && info && <div className="row diplo-actions"><button className="btn small blue" onClick={() => focusMap(info.x, info.y, r.targetId)}>🗺️ Target</button></div>}
          </div>
        );
      })}

      {(coalitions.length > 0 || counters.length > 0) && <h3 className="ally-h">🛡️ Rival Coalitions</h3>}
      {coalitions.map((c) => (
        <div className="card diplo-card coalition" key={c.id}>
          <div className="diplo-line"><b>Defense Coalition against {c.againstKey === 'player' ? 'your alliance' : allianceNameOf(s, c.againstKey)}</b><span className="diplo-timer">{dur(Math.max(0, c.expiresAt - now))} left</span></div>
          <div className="muted diplo-msg">{c.againstKey === 'player' ? 'Your alliance' : allianceNameOf(s, c.againstKey)} {c.reason} ({c.targetName}). Members: {c.members.map((k, i) => <span key={k}>{i > 0 ? ', ' : ''}<KeyLink s={s} akey={k} nav={nav}>{rivalAllianceName(s, k)}</KeyLink></span>)}.</div>
        </div>
      ))}
      {counters.map((r) => {
        const info = rallyTargetInfo(s, r.targetId);
        return (
          <div className="card diplo-card counter" key={r.id}>
            <div className="diplo-line"><b>🔥 Counter-rally → {info?.name ?? 'Target'}</b><span className="diplo-timer">{r.phase === 'prep' ? 'Departs in ' + dur(Math.max(0, r.departsAt - now)) : 'Marching'}</span></div>
            <div className="muted diplo-msg">Led by {s.towns.some((t) => t.owner === r.leaderId) ? <LordLink owner={r.leaderId} nav={nav}>{s.towns.find((t) => t.owner === r.leaderId)!.name}</LordLink> : 'a rival'} (<KeyLink s={s} akey={allianceKeyOf(s, r.leaderId) ?? r.leaderId} nav={nav}>{allianceNameOf(s, allianceKeyOf(s, r.leaderId))}</KeyLink>){r.joined.length ? ' · ' + r.joined.length + ' contingent' + (r.joined.length > 1 ? 's' : '') + ' joined' : ''}</div>
          </div>
        );
      })}

      <h3 className="ally-h">📜 Diplomacy Feed</h3>
      {feed.length === 0 ? <p className="muted diplo-note">No diplomatic news yet.</p> : (
        <div className="diplo-feed">
          {feed.map((f) => (
            <div className="diplo-feed-row" key={f.id}>
              <span className="diplo-feed-icon">{FEED_ICON[f.kind] ?? '•'}</span>
              <span className="diplo-feed-text">{f.text}</span>
              <span className="muted diplo-feed-time">{dur(Math.max(0, now - f.at))} ago</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Pact status and actions for a rival lord's castle panel. */
export function CastlePactActions({ s, now, botId, act }: { s: GameState; now: number; botId: string; act: Act }) {
  if (embassyLevel(s) < 1) return null;
  const key = allianceKeyOf(s, botId);
  if (!key || key === 'player') return null;
  const row = rivalAllianceRows(s, now).find((r) => r.key === key);
  if (!row) return null;
  const cd = row.cooldownUntil - now;
  return (
    <div className="castle-pact">
      {row.pact ? (
        <div className="row diplo-actions">
          <span className="diplo-pact-badge">🕊️ Pact · {dur(Math.max(0, row.pact.expiresAt - now))} left</span>
          <button className="btn small red" onClick={() => { if (confirm('Break the Non-Aggression Pact with ' + row.name + '? Trust will fall.')) act((st, t) => breakNap(st, 'player', row.pact!.id, t), 'Pact broken', { type: 'game_action', action: 'break_nap', args: [row.pact!.id] }); }}>Break Pact</button>
        </div>
      ) : row.incoming ? (
        <div className="row diplo-actions">
          <span className="muted">{row.name} offered a pact</span>
          <button className="btn small" onClick={() => act((st, t) => respondNapProposal(st, row.incoming!.id, true, t), '🕊️ Pact accepted', { type: 'game_action', action: 'respond_nap', args: [row.incoming!.id, true] })}>Accept</button>
          <button className="btn small red" onClick={() => act((st, t) => respondNapProposal(st, row.incoming!.id, false, t), 'Proposal declined', { type: 'game_action', action: 'respond_nap', args: [row.incoming!.id, false] })}>Decline</button>
        </div>
      ) : row.outgoing ? (
        <div className="muted">Pact proposal sent to {row.name} · awaiting reply</div>
      ) : (
        <div className="row diplo-actions">
          <button className="btn small blue" disabled={cd > 0} onClick={() => act((st, t) => proposeNap(st, 'player', key, t), '✉️ Pact proposed to ' + row.name, { type: 'game_action', action: 'propose_nap', args: [key] })}>🕊️ {cd > 0 ? 'Envoys refused · ' + dur(cd) : 'Propose NAP'}</button>
          {row.inCoalitionAgainstYou && <span className="diplo-coalition-tag">🛡️ In coalition against you</span>}
        </div>
      )}
    </div>
  );
}
