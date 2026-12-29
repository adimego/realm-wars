import type { GameState } from '../game/sim/types';
import {
  playerProfile, allianceProfile, profileRefForKey, allianceRefOf, type ProfileRef, type DiploRelation,
} from '../game/sim/profiles';
import { proposeNap, respondNapProposal, withdrawNapProposal, breakNap } from '../game/sim/alliances';
import { castleTierArt, asset } from './assets';
import { dur, fmt } from './format';
import type { Act } from './Alliance';

export type { ProfileRef };
export { profileRefForKey };

export interface ProfileNav {
  open: (ref: ProfileRef) => void;
}

const REL_CLASS: Record<DiploRelation, string> = {
  You: 'you', 'Your Alliance': 'you', Ally: 'ally', NAP: 'nap', Friendly: 'friendly', Neutral: 'neutral', Hostile: 'hostile',
};

export function RelationPill({ relation, detail }: { relation: DiploRelation; detail?: string | null }) {
  const label = relation === 'Hostile' ? 'Hostile' : relation;
  return <span className={'profile-rel rel-' + REL_CLASS[relation]}>{label}{detail ? <small> · {detail}</small> : null}</span>;
}

/** Inline clickable lord name. */
export function LordLink({ owner, nav, children, className }: { owner: string; nav?: ProfileNav; children?: React.ReactNode; className?: string }) {
  if (!nav) return <>{children}</>;
  return (
    <button type="button" className={'profile-link lord-link' + (className ? ' ' + className : '')} onClick={(e) => { e.stopPropagation(); nav.open({ kind: 'player', owner }); }} aria-label="View lord profile">
      {children}<span className="profile-chev" aria-hidden="true">›</span>
    </button>
  );
}

/** Inline clickable alliance tag/name. */
export function AllianceLink({ akey, nav, children, className }: { akey: string; nav?: ProfileNav; children?: React.ReactNode; className?: string }) {
  if (!nav) return <>{children}</>;
  return (
    <button type="button" className={'profile-link alliance-link' + (className ? ' ' + className : '')} onClick={(e) => { e.stopPropagation(); nav.open({ kind: 'alliance', key: akey }); }} aria-label="View alliance profile">
      {children}<span className="profile-chev" aria-hidden="true">›</span>
    </button>
  );
}

/** Clickable diplomacy key: alliance profile for alliances, player profile for independent lords. */
export function KeyLink({ s, akey, nav, children, className }: { s: GameState; akey: string; nav?: ProfileNav; children?: React.ReactNode; className?: string }) {
  if (!nav) return <>{children}</>;
  const ref = profileRefForKey(s, akey);
  return (
    <button type="button" className={'profile-link ' + (ref.kind === 'alliance' ? 'alliance-link' : 'lord-link') + (className ? ' ' + className : '')} onClick={(e) => { e.stopPropagation(); nav.open(ref); }} aria-label={ref.kind === 'alliance' ? 'View alliance profile' : 'View lord profile'}>
      {children}<span className="profile-chev" aria-hidden="true">›</span>
    </button>
  );
}

export interface ProfileOverlayProps {
  s: GameState;
  now: number;
  stack: ProfileRef[];
  act: Act;
  back: () => void;
  close: () => void;
  push: (ref: ProfileRef) => void;
  viewOnMap: (x: number, y: number, id: string) => void;
  castleActions: (townId: string) => void;
  reinforce: (townId: string) => void;
}

export function ProfileOverlay(p: ProfileOverlayProps) {
  const top = p.stack[p.stack.length - 1];
  if (!top) return null;
  const canBack = p.stack.length > 1;
  return (
    <div className="panel-back profile-back" onClick={p.close}>
      <div className="panel profile-sheet" role="dialog" aria-modal="true" aria-label={top.kind === 'player' ? 'Lord profile' : 'Alliance profile'} onClick={(e) => e.stopPropagation()}>
        <div className="panel-head profile-head">
          {canBack
            ? <button type="button" className="profile-backbtn" onClick={p.back} aria-label="Back">‹ Back</button>
            : <span className="profile-kind">{top.kind === 'player' ? '👤 Lord Profile' : '🛡️ Alliance Profile'}</span>}
          {canBack && <span className="profile-kind">{top.kind === 'player' ? '👤 Lord Profile' : '🛡️ Alliance Profile'}</span>}
          <button className="close" onClick={p.close} aria-label="Close profile">✕</button>
        </div>
        <div className="panel-body">
          {top.kind === 'player' ? <PlayerProfileBody {...p} owner={top.owner} /> : <AllianceProfileBody {...p} akey={top.key} />}
        </div>
      </div>
    </div>
  );
}

function PlayerProfileBody(p: ProfileOverlayProps & { owner: string }) {
  const { s, now, owner } = p;
  const vm = playerProfile(s, owner, now);
  if (!vm) return <p className="muted">This lord's castle is no longer on the map.</p>;
  const rival = !vm.isSelf && !vm.isAlly;
  return (
    <div className="profile-body player-profile">
      <div className="profile-hero">
        <img className="profile-castle-art" src={asset(castleTierArt(vm.castleLevel))} alt="" />
        <div className="profile-hero-text">
          <div className="profile-name">{vm.isSelf ? 'You · ' : ''}{vm.name}</div>
          <div className="profile-titles">
            {vm.monarch && <span className="royal-badge monarch">👑 Reigning Monarch</span>}
            {vm.royalTitle && <span className="royal-badge">{vm.royalTitle}</span>}
          </div>
          <div className="profile-alliance-row">
            {vm.alliance
              ? <AllianceLink akey={vm.alliance.key} nav={{ open: p.push }} className="profile-alliance-pill"><span className="profile-banner" style={{ background: vm.alliance.color }} aria-hidden="true" />{vm.alliance.label}</AllianceLink>
              : <span className="profile-no-alliance">No Alliance</span>}
          </div>
        </div>
      </div>

      <div className="profile-stats">
        <div><small>Castle</small><b>{vm.castleName}</b></div>
        <div className="profile-stat-wide"><small>Location</small><b className="profile-coords">({vm.x}, {vm.y})</b><span className="profile-zone">{vm.zone}</span></div>
        <div><small>Castle Lv</small><b>{vm.castleLevel}</b></div>
        <div><small>Walls Lv</small><b>{vm.wallsLevel}</b></div>
        <div><small>Power</small><b>{fmt(vm.power)}</b></div>
      </div>
      {!vm.powerIncludesTroops && <div className="muted profile-note">Power is based on the public Castle level. Scout this castle to learn its garrison strength.</div>}

      <div className="profile-relation-row">
        <span className="muted">Diplomatic standing</span>
        <RelationPill relation={vm.relation} detail={vm.relationDetail} />
      </div>

      <div className="row profile-actions">
        <button type="button" className="btn small blue" onClick={() => p.viewOnMap(vm.mapX, vm.mapY, vm.townId)}>🗺️ View on Map</button>
        {!vm.isSelf && <button type="button" className="btn small" onClick={() => p.castleActions(vm.townId)}>🏰 Castle Actions</button>}
        {vm.isAlly && <button type="button" className="btn small" onClick={() => p.reinforce(vm.townId)}>🛡️ Reinforce</button>}
        {vm.alliance && <button type="button" className="btn small gold" onClick={() => p.push({ kind: 'alliance', key: vm.alliance!.key })}>🛡️ Alliance</button>}
      </div>
      {rival && <div className="muted profile-note">Castle Actions opens this castle's panel on the map, with Scout, Attack and Rally.</div>}
    </div>
  );
}

function AllianceProfileBody(p: ProfileOverlayProps & { akey: string }) {
  const { s, now, akey } = p;
  const vm = allianceProfile(s, akey, now);
  if (!vm) return <p className="muted">This alliance no longer exists.</p>;
  const d = vm.diplo;
  const cd = d.kind === 'propose' ? d.cooldownUntil - now : 0;
  return (
    <div className="profile-body alliance-profile">
      <div className="profile-hero">
        <div className="profile-banner-big" style={{ background: vm.color }} aria-hidden="true">{vm.tag || '🏳️'}</div>
        <div className="profile-hero-text">
          <div className="profile-name">{vm.name}</div>
          <div className="profile-titles">
            {vm.tag && <span className="ally-tag">[{vm.tag}]</span>}
            {vm.independent && <span className="muted">Independent lord</span>}
            {vm.key === 'player' && !vm.founded && <span className="muted">No alliance founded yet</span>}
          </div>
          {vm.leader && (
            <div className="profile-alliance-row">
              <span className="muted">Leader: </span>
              <LordLink owner={vm.leader.owner} nav={{ open: p.push }}>{vm.leader.owner === 'player' ? 'You · ' + vm.leader.name : vm.leader.name}</LordLink>
            </div>
          )}
        </div>
      </div>

      <div className="profile-stats">
        <div><small>Members</small><b>{vm.memberCount}</b></div>
        <div><small>Total power</small><b>{fmt(vm.totalPower)}</b></div>
        <div><small>Gates</small><b>{vm.holdings.filter((h) => h.kind === 'gate').length}</b></div>
        <div><small>Landmarks</small><b>{vm.holdings.filter((h) => h.kind !== 'gate').length}</b></div>
      </div>

      <div className="profile-relation-row">
        <span className="muted">Relation</span>
        <RelationPill relation={vm.relation} detail={vm.key === 'player' || vm.relationDetail?.startsWith(vm.relation) ? (vm.trust !== null && vm.key !== 'player' ? 'Trust ' + vm.trust : null) : vm.relationDetail} />
        {vm.inCoalitionAgainstYou && <span className="diplo-coalition-tag">🛡️ In coalition against you</span>}
      </div>

      {vm.key !== 'player' && vm.embassyReady && d.kind !== 'none' && (
        <div className="row profile-actions profile-diplo">
          {d.kind === 'incoming' && <>
            <span className="muted">Offered a Non-Aggression Pact</span>
            <button className="btn small" onClick={() => p.act((st, t) => respondNapProposal(st, d.proposalId, true, t), '🕊️ Pact accepted', { type: 'game_action', action: 'respond_nap', args: [d.proposalId, true] })}>Accept</button>
            <button className="btn small red" onClick={() => p.act((st, t) => respondNapProposal(st, d.proposalId, false, t), 'Proposal declined', { type: 'game_action', action: 'respond_nap', args: [d.proposalId, false] })}>Decline</button>
          </>}
          {d.kind === 'outgoing' && <>
            <span className="muted">Pact proposal sent · awaiting reply</span>
            <button className="btn small gold" onClick={() => p.act((st, t) => withdrawNapProposal(st, d.proposalId, t), 'Proposal withdrawn', { type: 'game_action', action: 'withdraw_nap', args: [d.proposalId] })}>Withdraw</button>
          </>}
          {d.kind === 'pact' && <>
            <span className="diplo-pact-badge">🕊️ Pact · {dur(Math.max(0, d.expiresAt - now))} left</span>
            {d.renewalPending
              ? <span className="muted">Renewal sent · awaiting reply</span>
              : <button className="btn small blue" onClick={() => p.act((st, t) => proposeNap(st, 'player', vm.key, t), '✉️ Renewal offered', { type: 'game_action', action: 'propose_nap', args: [vm.key] })}>Renew Pact</button>}
            <button className="btn small red" onClick={() => { if (confirm('Break the Non-Aggression Pact with ' + vm.label + '? Trust will fall.')) p.act((st, t) => breakNap(st, 'player', d.pactId, t), 'Pact broken', { type: 'game_action', action: 'break_nap', args: [d.pactId] }); }}>Break Pact</button>
          </>}
          {d.kind === 'propose' && (
            <button className="btn small blue" disabled={cd > 0} onClick={() => p.act((st, t) => proposeNap(st, 'player', vm.key, t), '✉️ Pact proposed to ' + vm.label, { type: 'game_action', action: 'propose_nap', args: [vm.key] })}>
              🕊️ {cd > 0 ? 'Envoys refused · ' + dur(cd) : 'Propose NAP'}
            </button>
          )}
        </div>
      )}

      {vm.holdings.length > 0 && <>
        <h3 className="ally-h">🏰 Holdings</h3>
        <div className="profile-holdings">
          {vm.holdings.map((h) => (
            <button type="button" key={h.id} className="profile-holding" onClick={() => p.viewOnMap(h.x, h.y, h.id)}>
              <span>{h.kind === 'gate' ? '⛩' : h.kind === 'tower' ? '🗼' : '🏛️'} {h.name}</span><span className="profile-chev" aria-hidden="true">🗺️</span>
            </button>
          ))}
        </div>
      </>}

      <h3 className="ally-h">👥 Members</h3>
      <div className="profile-roster">
        {vm.members.map((m) => (
          <button type="button" key={m.owner} className="profile-member" onClick={() => p.push({ kind: 'player', owner: m.owner })}>
            <span className="profile-member-main">
              <b>{m.owner === 'player' ? 'You · ' + m.name : m.name}</b>
              <small className="muted">Castle Lv {m.castleLevel} · Power {fmt(m.power)}{m.royalTitle ? ' · ' + m.royalTitle : ''}</small>
            </span>
            <span className={'profile-role' + (m.role === 'Leader' ? ' leader' : '')}>{m.role}</span>
            <span className="profile-chev" aria-hidden="true">›</span>
          </button>
        ))}
        {vm.members.length === 0 && <p className="muted">No members.</p>}
      </div>
    </div>
  );
}


/** Holder of a landmark / gate / tower: clickable lord name plus clickable alliance tag. */
export function HolderLinks({ s, owner, nav }: { s: GameState; owner: string; nav?: ProfileNav }) {
  const name = owner === 'player' ? 'You' : s.towns.find((t) => t.owner === owner)?.name ?? 'Rival lord';
  const al = allianceRefOf(s, owner);
  return (
    <span className="holder-links">
      {al && <AllianceLink akey={al.key} nav={nav}><span className="ally-tag">[{al.tag}]</span></AllianceLink>}
      {al && ' '}
      <LordLink owner={owner} nav={nav}>{name}</LordLink>
    </span>
  );
}
