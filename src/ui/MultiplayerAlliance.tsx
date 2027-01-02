import { AllianceRelations, visibleRelationAlerts } from './AllianceRelations';
import { AllianceRequests, canSeeJoinRequests } from './AllianceRequests';
import { visibleJoinRequests } from '../game/sim/allianceRequests';
import { allianceResearchBadge } from './AllianceScreen';
import { allianceResearchBadgeId, isWarAlertRead } from '../game/sim/allianceWarAlerts';
import { useAllianceBadgeState, useReadVisibleAlerts } from './AllianceWarAlerts';
import { allianceRank } from '../game/sim/allianceGenerals';
import { lordPower } from '../game/sim/power';
import { canManageAllianceDevelopment } from '../game/sim/allianceGenerals';
import { AllianceRankBadge, AllianceRankButton, AllianceRankSummary } from './AllianceRanks';
import { TerritorySection } from './Territory';
import { AllianceResearchSection } from './AllianceResearch';
import { AllianceAlertsList, type Act } from './Alliance';
import { DiplomacyPanel } from './Diplomacy';
import { allianceRalliesBadge, allianceDiplomacyBadge, RalliesTab } from './AllianceScreen';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { scoutLines, type ScoutIntel } from '../game/sim/scout';
import { dur, fmt } from './format';
import type { GameState } from '../game/sim/types';
import type { AllianceChatMessage, CommandResult, PlayerCommand } from '../game/sim/multiplayer';
import type { PublicAllianceSummary } from '../../server/protocol';
import { diplomacyFeed } from '../game/sim/diplomacy';
import { playerTown } from '../game/sim/engine';
import { allianceMemberMax } from '../game/config/alliance';

type ScoutJump = (x: number, y: number, id: string | null, open: boolean) => void;

export type MpAllianceSubTab = 'members' | 'territory' | 'research' | 'diplomacy' | 'relations' | 'requests' | 'rallies' | 'chat' | 'trade';

function SharedScoutMessage({ c, now, jump, renderReport }: {
  c: AllianceChatMessage;
  now: number;
  jump?: ScoutJump;
  renderReport?: (intel: ScoutIntel, jump: ScoutJump) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const intel = c.scout!.intel;
  const ago = Math.max(0, now - intel.scoutedAt);
  const age = ago < 60_000 ? 'just now' : dur(ago) + ' ago';
  const lines = scoutLines(intel);
  return (
    <div className="shared-scout" style={{ border: '1px solid rgba(120,160,220,0.45)', borderRadius: 8, padding: 8 }}>
      <div><b>{c.lordName}:</b> {c.text}</div>
      <div className="muted">Scouted {age} · Intel tier {intel.tier}/5</div>
      {!open && <div>{lines[0]} {lines[1]} {lines[lines.length - 1]}</div>}
      <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
        <button type="button" className="btn small blue" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Hide full report' : 'View full report'}</button>
        {jump && <button type="button" className="btn small" onClick={() => jump(intel.x, intel.y, intel.targetId, false)}>🗺️ Jump to Target</button>}
      </div>
      {open && <div style={{ marginTop: 8 }}>{renderReport ? renderReport(intel, jump ?? (() => {})) : lines.map((l, i) => <div key={i}>{l}</div>)}</div>}
    </div>
  );
}

export function MultiplayerAlliancePanel({
  s,
  alliances,
  chat,
  sendCommand,
  now = s.lastTick,
  jump,
  renderReport,
  act,
  onPlaceTerritory,
  renderTradeTab,
  navigation,
}: {
  s: GameState;
  alliances: PublicAllianceSummary[];
  chat: AllianceChatMessage[];
  sendCommand: (cmd: PlayerCommand, okMsg?: string) => void | Promise<CommandResult | void>;
  now?: number;
  jump?: ScoutJump;
  renderReport?: (intel: ScoutIntel, jump: ScoutJump) => ReactNode;
  act?: Act;
  onPlaceTerritory?: (kind: import('./Territory').PlaceChoice) => void;
  /** Renders alliance shrine income and Dock tariffs inside the Trade tab. */
  renderTradeTab?: () => ReactNode;
  navigation?: { sub: MpAllianceSubTab; rallyId: string | null; token: number };
}) {
  const [sub, setSub] = useState<MpAllianceSubTab>(navigation?.sub ?? 'members');
  const navToken = navigation?.token;
  const navSub = navigation?.sub;
  useEffect(() => { if (navSub) setSub(navSub); }, [navToken, navSub]);
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [msg, setMsg] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const a = s.alliance;
  const founded = !!a?.founded;
  const feed = diplomacyFeed(s);
  const buildings = playerTown(s)?.buildings;
  const castle = buildings?.castle ?? 0;
  const embassy = buildings?.embassy ?? 0;
  const maxMembers = allianceMemberMax(s, 'player');
  const isLeader = s.mpIsAllianceLeader ?? true;
  const badgeState = useAllianceBadgeState(s);
  const activeRes = allianceResearchBadge(badgeState);
  const rBadge = allianceRalliesBadge(badgeState, now);
  const dBadge = allianceDiplomacyBadge(badgeState);
  const researchId = allianceResearchBadgeId(s);
  const chatId = (c: AllianceChatMessage) => 'tab:chat:' + (s.mpAllianceId ?? '') + ':' + c.id;
  const unreadChat = chat.filter((c) => !isWarAlertRead(badgeState, chatId(c)));
  useReadVisibleAlerts(
    sub === 'research' && researchId ? [researchId] :
    sub === 'chat' ? chat.map(chatId) : []
  );
  const requirement = embassy >= 1 ? null : castle < 5
    ? 'Upgrade your Castle to Lv 5 (now Lv ' + castle + '), then build an Embassy to found an alliance.'
    : 'Build an Embassy (Lv 1) in your City to found an alliance.';

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreateError(null);
    if (requirement) { setCreateError(requirement); return; }
    if (tag.trim() && tag.trim().length !== 3) {
      setCreateError('The alliance tag must be exactly 3 letters.');
      return;
    }
    const result = sendCommand({ type: 'create_alliance', name: name.trim() || undefined, tag: tag.trim() || undefined }, 'Alliance founded!');
    if (!result) { setName(''); setTag(''); return; }
    setCreating(true);
    void result.then((res) => {
      if (res && !res.ok) setCreateError(res.error || 'Could not found the alliance. Please try again.');
      else if (res?.ok) { setName(''); setTag(''); }
    }).catch(() => {
      setCreateError('Could not found the alliance. Check your connection and try again.');
    }).finally(() => setCreating(false));
  };

  const onChat = (e: FormEvent) => {
    e.preventDefault();
    if (!msg.trim()) return;
    sendCommand({ type: 'send_alliance_chat', text: msg.trim() });
    setMsg('');
  };

  const focusMap = jump ? (x: number, y: number, id?: string | null) => jump(x, y, id ?? null, false) : undefined;

  return (
    <div className="list-screen alliance-screen mp-alliance-screen">
      <div className="screen-pad" style={{ maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {founded ? (
          <>
            <div className="card" style={{ paddingBottom: 10 }}>
              <div className="row between" style={{ alignItems: 'center', gap: 8 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 18 }}>🤝 [{a!.tag}] {a!.name}</h2>
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    Members: {1 + (a!.members?.length ?? 0)} / {maxMembers}{isLeader ? ' · Leader' : allianceRank(s, 'player', 'player') === 'General' ? ' · General' : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn small red"
                  onClick={() => sendCommand({ type: 'leave_alliance' }, 'Left alliance.')}
                >
                  Leave
                </button>
              </div>
            </div>

            <div className="alliance-subtabs" role="tablist" aria-label="Alliance sections">
              <button type="button" role="tab" aria-selected={sub === 'members'} className={'alliance-subtab' + (sub === 'members' ? ' active' : '')} onClick={() => setSub('members')}>
                👥 Members
              </button>
              {canSeeJoinRequests(s) && (
                <button type="button" role="tab" aria-selected={sub === 'requests'} className={'alliance-subtab' + (sub === 'requests' ? ' active' : '')} onClick={() => setSub('requests')}>
                  📜 Requests{visibleJoinRequests(s, now).length > 0 && <span className="badge report-badge subtab-badge" aria-label={visibleJoinRequests(s, now).length + ' pending join requests'}>{visibleJoinRequests(s, now).length}</span>}
                </button>
              )}
              <button type="button" role="tab" aria-selected={sub === 'territory'} className={'alliance-subtab' + (sub === 'territory' ? ' active' : '')} onClick={() => setSub('territory')}>
                🗺️ Territory
              </button>
              <button type="button" role="tab" aria-selected={sub === 'research'} className={'alliance-subtab' + (sub === 'research' ? ' active' : '')} onClick={() => setSub('research')}>
                🔬 Research{activeRes ? <span className="badge report-badge subtab-badge" aria-label="active research">1</span> : null}
              </button>
              <button type="button" role="tab" aria-selected={sub === 'diplomacy'} className={'alliance-subtab' + (sub === 'diplomacy' ? ' active' : '')} onClick={() => setSub('diplomacy')}>
                🕊️ Diplomacy{dBadge > 0 ? <span className="badge report-badge subtab-badge" aria-label={dBadge + ' pending offers'}>{dBadge}</span> : null}
              </button>
              <button type="button" role="tab" aria-selected={sub === 'relations'} className={'alliance-subtab' + (sub === 'relations' ? ' active' : '')} onClick={() => setSub('relations')}>
                🛡️ Relations{visibleRelationAlerts(s).length > 0 && <span className="badge report-badge subtab-badge">{visibleRelationAlerts(s).length}</span>}
              </button>
              <button type="button" role="tab" aria-selected={sub === 'rallies'} className={'alliance-subtab' + (sub === 'rallies' ? ' active' : '')} onClick={() => setSub('rallies')}>
                ⚔️ Rallies{rBadge > 0 ? <span className="badge report-badge subtab-badge" aria-label={rBadge + ' rallies'}>{rBadge}</span> : null}
              </button>
              <button type="button" role="tab" aria-selected={sub === 'chat'} className={'alliance-subtab' + (sub === 'chat' ? ' active' : '')} onClick={() => setSub('chat')}>
                💬 Chat{unreadChat.length > 0 ? <span className="badge report-badge subtab-badge" aria-label={unreadChat.length + ' messages'}>{unreadChat.length}</span> : null}
              </button>
              {renderTradeTab && (
                <button type="button" role="tab" aria-selected={sub === 'trade'} className={'alliance-subtab' + (sub === 'trade' ? ' active' : '')} onClick={() => setSub('trade')}>
                  ⚖️ Trade
                </button>
              )}
            </div>

            {sub === 'members' && (
              <>
                <div className="card">
                  <h3 style={{ margin: '0 0 8px' }}>👥 Alliance Roster ({1 + (a!.members?.length ?? 0)} / {maxMembers})</h3>
                  <AllianceRankSummary s={s} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {s.towns
                      .filter((t) => t.owner === 'player' || (a!.members ?? []).includes(t.owner))
                      .map((t) => (
                        <div key={t.id} className="row between" style={{ padding: '7px 10px', borderRadius: 8, background: 'rgba(122,74,18,0.08)', fontSize: 13, flexWrap: 'wrap', gap: 6 }}>
                          <span>
                            <b>🏰 {t.name}</b>{t.owner === 'player' ? ' · You' : ''}
                            <span className="muted"> · Castle Lv {t.buildings.castle} · Power {fmt(lordPower(s, t.owner))}</span>
                          </span>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <AllianceRankBadge s={s} member={t.owner} />
                            <AllianceRankButton s={s} member={t.owner} name={t.name} act={act}
                              send={(member, promote) => { void sendCommand({ type: 'game_action', action: 'set_alliance_general', args: [member, promote] }, 'Alliance rank updated.'); }} />
                          </span>
                        </div>
                      ))}
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                    Research Alliance Roster in the Research tab to raise member capacity up to 10.
                  </div>
                </div>
                {act && <AllianceAlertsList s={s} now={now} act={act} focusMap={focusMap} />}
                {feed.length > 0 && (
                  <div className="card">
                    <h3 style={{ margin: '0 0 6px' }}>📜 Recent Activity</h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {feed.slice(0, 8).map((f) => (
                        <div key={f.id} style={{ fontSize: 12.5 }}>{f.text}</div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {sub === 'territory' && (
              act && onPlaceTerritory
                ? <TerritorySection s={s} now={now} act={act} focusMap={(x, y, id) => jump?.(x, y, id ?? null, false)} onPlace={onPlaceTerritory} />
                : <div className="card"><p className="muted" style={{ margin: 0 }}>Territory controls are unavailable right now.</p></div>
            )}

            {sub === 'research' && (
              <AllianceResearchSection s={s} now={now} act={act} isLeader={isLeader || canManageAllianceDevelopment(s)} onGoTerritory={() => setSub('territory')} />
            )}

            {sub === 'diplomacy' && (
              act
                ? <DiplomacyPanel s={s} now={now} act={act} focusMap={focusMap} hideRallies />
                : <div className="card"><p className="muted" style={{ margin: 0 }}>Diplomacy controls are unavailable right now.</p></div>
            )}

            {sub === 'requests' && canSeeJoinRequests(s) && (act ? <AllianceRequests s={s} now={now} act={act} /> : <div className="card" role="status">Requests are unavailable while the game reconnects.</div>)}

            {sub === 'relations' && (act ? <AllianceRelations s={s} now={now} act={act} /> : <div className="card" role="status">Relations are unavailable while the game reconnects.</div>)}

            {sub === 'rallies' && (
              act ? <RalliesTab s={s} now={now} act={act} focusMap={(x, y, id) => focusMap?.(x, y, id)}
                sub="rallies" setSub={(t) => setSub(t)} focusRallyId={navigation?.rallyId ?? null}
                goCity={() => {}} browseTargets={() => { const p = playerTown(s); jump?.(p.x, p.y, p.id, false); }} reinforce={() => {}} />
              : <div className="card diplo-card" role="status">Rallies are unavailable while the game reconnects.</div>
            )}

            {sub === 'chat' && (
              <div className="card">
                <h3 style={{ margin: '0 0 8px' }}>💬 Alliance Chat</h3>
                <div style={{ maxHeight: chat.some((c) => c.scout) ? 520 : 320, overflowY: 'auto', WebkitOverflowScrolling: 'touch', touchAction: 'pan-y', display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10, padding: '6px 0' }}>
                  {chat.length === 0 ? (
                    <div className="muted">No messages yet. Say hello to your allies!</div>
                  ) : (
                    chat.map((c) => (
                      c.scout ? <SharedScoutMessage key={c.id} c={c} now={now} jump={jump} renderReport={renderReport} /> : <div key={c.id} style={{ fontSize: 13 }}>
                        <b>{c.lordName}:</b> {c.text}
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={onChat} className="row" style={{ gap: 8 }}>
                  <input
                    type="text"
                    value={msg}
                    onChange={(e) => setMsg(e.target.value)}
                    placeholder="Write a message to your alliance..."
                    maxLength={240}
                    style={{ flex: 1 }}
                  />
                  <button type="submit" className="btn small gold">Send</button>
                </form>
              </div>
            )}

            {sub === 'trade' && renderTradeTab && renderTradeTab()}
          </>
        ) : (
          <>
            <div className="card">
              <h2 style={{ margin: '0 0 6px' }}>🤝 Multiplayer Alliances</h2>
              <p className="muted" style={{ margin: 0 }}>
                Form or join an alliance with other lords in the live realm. Starts at 5 lords and scales up to 10 with Alliance Research.
              </p>
            </div>

            <div className="card">
              <h3 style={{ margin: '0 0 8px' }}>Found a New Alliance</h3>
              <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
                Requires Castle Lv 5 and an Embassy Lv 1+.
              </p>
              {requirement && <p role="status" style={{ margin: '0 0 8px', fontWeight: 700 }}>{requirement}</p>}
              <form onSubmit={onCreate} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alliance name"
                  maxLength={24}
                  style={{ flex: '1 1 180px' }}
                />
                <input
                  type="text"
                  value={tag}
                  onChange={(e) => setTag(e.target.value.toUpperCase())}
                  placeholder="TAG (3 letters)"
                  maxLength={3}
                  style={{ width: 110 }}
                />
                <button type="submit" className="btn small gold" disabled={creating || !!requirement}>
                  {creating ? 'Founding…' : 'Found Alliance'}
                </button>
              </form>
              {createError && <p role="alert" style={{ margin: '8px 0 0', color: '#a8281c', fontWeight: 700 }}>{createError}</p>}
            </div>

            <div className="card">
              <h3 style={{ margin: '0 0 8px' }}>Realm Alliances ({alliances.length})</h3>
              <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Every lord starts with one free castle move into their alliance’s connected territory, saved until used. After that, joining an alliance gives you one free castle move into its connected territory, available for 24 hours and once every 3 days.</p>
              {alliances.length === 0 ? (
                <div className="muted">No alliances founded yet. Be the first!</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {alliances.map((al) => (
                    <div key={al.id} className="row between" style={{ alignItems: 'center', gap: 8 }}>
                      <div>
                        <b>[{al.tag}] {al.name}</b>{' '}
                        <span className="muted">({al.memberCount}/{al.maxMembers} lords)</span>
                      </div>
                      <button
                        type="button"
                        className="btn small blue"
                        disabled={al.memberCount >= al.maxMembers}
                        onClick={() => sendCommand({ type: 'join_alliance', allianceId: al.id }, 'Joined alliance!')}
                      >
                        {al.memberCount >= al.maxMembers ? 'Full' : 'Join'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
