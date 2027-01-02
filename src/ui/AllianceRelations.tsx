import { useState } from 'react';
import type { GameState } from '../game/sim/types';
import {
  relationAlliances, relationAllianceOf, findRelation, relationOf, isRelationOfficer, relationLabel,
  declareWar, declareWarBlock, letIncidentGo, proposePeace, respondPeace, stableLordId,
  type Relation, type RelationAlert, type AllianceRelation,
} from '../game/sim/allianceWars';
import type { Act } from './Alliance';
import { dur, fmt } from './format';
import './allianceRelations.css';

const COLORS: Record<Relation, string> = { Friendly: '#2f7d32', Neutral: '#6b6258', Tense: '#a85d00', War: '#b3261e' };

function send(act: Act, action: string, args: (string | boolean)[], fn: (s: GameState, now: number) => string | null, ok: string) {
  act(fn, ok, { type: 'game_action', action, args });
}
function declare(act: Act, s: GameState, other: string) {
  send(act, 'declare_alliance_war', [other], (st, t) => declareWar(st, 'player', other, t), '⚔️ War declared on ' + relationLabel(s, other));
}
function peace(act: Act, other: string) {
  send(act, 'propose_alliance_peace', [other], (st, t) => proposePeace(st, 'player', other, t), '🕊️ Peace offered');
}
function answer(act: Act, other: string, accept: boolean, ok: string) {
  send(act, 'respond_alliance_peace', [other, accept], (st, t) => respondPeace(st, 'player', other, accept, t), ok);
}

export function visibleRelationAlerts(s: GameState): RelationAlert[] {
  if (!s.allianceWars) return [];
  const mine = relationAllianceOf(s, 'player');
  if (!mine) return [];
  const officer = isRelationOfficer(s, 'player');
  return s.allianceWars.alerts.filter((a) => a.alliance === mine &&
    (officer || a.kind === 'war' || a.kind === 'peaceEnded'));
}

function lord(s: GameState, id: string): string {
  return s.towns.find((t) => stableLordId(s, t.owner) === stableLordId(s, id))?.name ?? 'A lord';
}

export function RelationAlertCard({ s, now, act, alert, close }: { s: GameState; now: number; act: Act; alert: RelationAlert; close?: () => void }) {
  const officer = isRelationOfficer(s, 'player');
  const other = relationLabel(s, alert.other);
  const r = findRelation(s, alert.alliance, alert.other);
  const title = alert.kind === 'incident' ? '⚠️ Incident with ' + other
    : alert.kind === 'war' ? '⚔️ War declared by ' + other
    : alert.kind === 'peace' ? '🕊️ Peace offer from ' + other
    : '🕊️ Peace with ' + other;
  const dismiss = () => {
    if (close) { close(); return; }
    send(act, 'dismiss_relation_alert', [alert.id], (st, t) => letIncidentGo(st, 'player', alert.id, t), '');
  };
  const block = declareWarBlock(s, 'player', alert.other, now);
  return (
    <div className={'card relation-alert relation-' + alert.kind} role="alert" aria-label={title}>
      <div className="row between" style={{ gap: 8 }}>
        <b>{title}</b>
        <span className="muted" style={{ fontSize: 12 }}>{dur(Math.max(0, now - alert.at))} ago</span>
      </div>
      <div style={{ marginTop: 6 }}>{alert.text}</div>
      {alert.kind === 'peace' && r && <Score s={s} r={r} mine={alert.alliance} other={alert.other} now={now} />}
      <div className="relation-actions">
        {alert.kind === 'incident' && officer && (
          <>
            <button type="button" className="btn small red" disabled={!!block} title={block ?? undefined} onClick={() => declare(act, s, alert.other)}>⚔️ Declare War</button>
            <button type="button" className="btn small" onClick={() => send(act, 'dismiss_relation_alert', [alert.id], (st, t) => letIncidentGo(st, 'player', alert.id, t), 'Incident let go')}>Let It Go</button>
            {block && <span className="muted" style={{ fontSize: 12 }}>{block}</span>}
          </>
        )}
        {alert.kind === 'peace' && officer && (
          <>
            <button type="button" className="btn small blue" onClick={() => answer(act, alert.other, true, '🕊️ Peace agreed')}>Accept Peace</button>
            <button type="button" className="btn small" onClick={() => answer(act, alert.other, false, 'Peace offer declined')}>Decline</button>
          </>
        )}
        {(alert.kind === 'war' || alert.kind === 'peaceEnded') && (
          <button type="button" className="btn small" onClick={dismiss}>Dismiss</button>
        )}
        {close && alert.kind !== 'war' && alert.kind !== 'peaceEnded' && (
          <button type="button" className="btn small relation-later" onClick={close}>Later</button>
        )}
      </div>
    </div>
  );
}

export function RelationAlertBanner({ s, now, act, hidden = false }: { s: GameState; now: number; act: Act; hidden?: boolean }) {
  const [closed, setClosed] = useState<string[]>([]);
  if (hidden || !s.allianceWars) return null;
  const alerts = visibleRelationAlerts(s).filter((a) => !closed.includes(a.id + ':' + a.at));
  const priority = { war: 0, peace: 1, incident: 2, peaceEnded: 3 };
  const current = [...alerts].sort((a, b) => priority[a.kind] - priority[b.kind] || b.at - a.at)[0];
  if (!current) return null;
  return (
    <div className="relation-banner">
      <RelationAlertCard s={s} now={now} act={act} alert={current} close={() => setClosed((c) => [...c, current.id + ':' + current.at])} />
      {alerts.length > 1 && <div className="relation-more">+{alerts.length - 1} more in Alliance → Relations</div>}
    </div>
  );
}

function days(start: number, now: number): string {
  const d = Math.max(0, now - start) / 86_400_000;
  return d < 1 ? d.toFixed(1) : String(Math.floor(d * 10) / 10);
}

function Score({ s, r, mine, other, now }: { s: GameState; r: AllianceRelation; mine: string; other: string; now: number }) {
  if (!r.war) return null;
  const i = r.sides[0] === mine ? 0 : 1;
  const a = r.war.scores[i], b = r.war.scores[i === 0 ? 1 : 0];
  return (
    <div className="relation-score">
      <table>
        <thead><tr><th>War score</th><th>{relationLabel(s, mine)}</th><th>{relationLabel(s, other)}</th></tr></thead>
        <tbody>
          <tr><td>Structures taken</td><td>{fmt(a.structures)}</td><td>{fmt(b.structures)}</td></tr>
          <tr><td>Troops defeated</td><td>{fmt(a.troops)}</td><td>{fmt(b.troops)}</td></tr>
        </tbody>
      </table>
      <div className="relation-days">Days at war: <b>{days(r.war.startedAt, now)}</b></div>
    </div>
  );
}

export function AllianceRelations({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const mine = relationAllianceOf(s, 'player');
  if (!mine) return <div className="card"><p style={{ margin: 0 }}>Found an alliance to see your relations with other alliances.</p></div>;
  const officer = isRelationOfficer(s, 'player');
  const alerts = visibleRelationAlerts(s);
  const order: Record<Relation, number> = { War: 0, Tense: 1, Neutral: 2, Friendly: 3 };
  const rows = relationAlliances(s).filter((a) => a.key !== mine).map((a) => ({
    a, relation: relationOf(s, mine, a.key, now), r: findRelation(s, mine, a.key),
  })).sort((x, y) => order[x.relation] - order[y.relation] ||
    (y.r?.lastIncidentAt ?? y.r?.war?.startedAt ?? 0) - (x.r?.lastIncidentAt ?? x.r?.war?.startedAt ?? 0) ||
    x.a.name.localeCompare(y.a.name));
  return (
    <div className="alliance-relations">
      <div className="card">
        <h3 style={{ margin: '0 0 6px' }}>🛡️ Alliance Relations</h3>
        <div className="muted" style={{ fontSize: 13 }}>
          Attacks between alliances worsen relations, which recover slowly during peace. Only the leader and Generals can declare war or negotiate peace.
          War gives no combat bonus.
          {!officer && ' Your leader and Generals speak for the alliance.'}
        </div>
      </div>
      {alerts.length > 0 && <div className="relation-list">{alerts.map((a) => <RelationAlertCard key={a.id} s={s} now={now} act={act} alert={a} />)}</div>}
      <div className="relation-list">
        {rows.map(({ a, relation, r }) => {
          const block = declareWarBlock(s, 'player', a.key, now);
          const last = r?.incidents[0];
          return (
            <div className={'card relation-card' + (relation === 'War' ? ' at-war' : '')} key={a.key}>
              <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div><b>{a.label}</b><div className="muted" style={{ fontSize: 12 }}>{a.members.length} members</div></div>
                <span className="relation-badge" style={{ background: COLORS[relation] }}>{relation}</span>
              </div>
              {r?.war && <Score s={s} r={r} mine={mine} other={a.key} now={now} />}
              {last && <div className="relation-incident">Last incident: {lord(s, last.attacker)} attacked {last.target} · {dur(Math.max(0, now - last.at))} ago</div>}
              {r?.cooldownUntil && r.cooldownUntil > now && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>War can be declared again in {dur(r.cooldownUntil - now)}.</div>}
              {officer && (
                <div className="relation-actions">
                  {!r?.war && <button type="button" className="btn small red" disabled={!!block} title={block ?? undefined} onClick={() => declare(act, s, a.key)}>⚔️ Declare War</button>}
                  {r?.war && !r.war.peace && <button type="button" className="btn small blue" onClick={() => peace(act, a.key)}>🕊️ Propose Peace</button>}
                  {r?.war?.peace?.by === mine && (
                    <>
                      <span className="muted" style={{ fontSize: 12 }}>Peace offered. Waiting for {a.label} to accept.</span>
                      <button type="button" className="btn small" onClick={() => answer(act, a.key, false, 'Peace offer withdrawn')}>Withdraw</button>
                    </>
                  )}
                  {r?.war?.peace && r.war.peace.by !== mine && (
                    <>
                      <button type="button" className="btn small blue" onClick={() => answer(act, a.key, true, '🕊️ Peace agreed')}>Accept Peace</button>
                      <button type="button" className="btn small" onClick={() => answer(act, a.key, false, 'Peace offer declined')}>Decline Peace</button>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!rows.length && <div className="card muted">There are no other alliances yet.</div>}
      </div>
    </div>
  );
}
