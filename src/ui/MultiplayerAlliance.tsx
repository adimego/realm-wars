import { TerritorySection } from './Territory';
import { RallyCards, AllianceAlertsList, type Act } from './Alliance';
import { DiplomacyPanel } from './Diplomacy';
import { useState, type FormEvent, type ReactNode } from 'react';
import { scoutLines, type ScoutIntel } from '../game/sim/scout';
import { dur } from './format';

type ScoutJump = (x: number, y: number, id: string | null, open: boolean) => void;

function SharedScoutMessage({ c, now, jump, renderReport }: {
  c: AllianceChatMessage;
  now: number;
  jump?: ScoutJump;
  renderReport?: (intel: ScoutIntel, jump: ScoutJump) => ReactNode;
  act?: Act;
  onPlaceTerritory?: (kind: 'fortress' | 'watchpost') => void;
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
import type { GameState } from '../game/sim/types';
import type { AllianceChatMessage, CommandResult, PlayerCommand } from '../game/sim/multiplayer';
import type { PublicAllianceSummary } from '../../server/protocol';
import { diplomacyFeed } from '../game/sim/diplomacy';
import { playerTown } from '../game/sim/engine';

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
}: {
  s: GameState;
  alliances: PublicAllianceSummary[];
  chat: AllianceChatMessage[];
  sendCommand: (cmd: PlayerCommand, okMsg?: string) => void | Promise<CommandResult | void>;
  now?: number;
  jump?: ScoutJump;
  renderReport?: (intel: ScoutIntel, jump: ScoutJump) => ReactNode;
  act?: Act;
  onPlaceTerritory?: (kind: 'fortress' | 'watchpost') => void;
}) {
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

  return (
    <div className="list-screen alliance-screen mp-alliance-screen">
    <div className="screen-pad" style={{ maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card">
        <h2 style={{ margin: '0 0 6px' }}>🤝 Multiplayer Alliances</h2>
        <p className="muted" style={{ margin: 0 }}>
          Form or join an alliance with other human lords in the live realm. Up to 5 lords per alliance.
        </p>
      </div>

      {founded ? (
        <>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 style={{ margin: 0 }}>[{a!.tag}] {a!.name}</h3>
                <div className="muted" style={{ fontSize: 13 }}>
                  Members: {1 + (a!.members?.length ?? 0)} / 5
                </div>
              </div>
              <button
                type="button"
                className="btn small red"
                onClick={() => sendCommand({ type: 'leave_alliance' }, 'Left alliance.')}
              >
                Leave Alliance
              </button>
            </div>
            <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {s.towns
                .filter((t) => t.owner === 'player' || (a!.members ?? []).includes(t.owner))
                .map((t) => (
                  <span key={t.id} className="pill" style={{ padding: '4px 10px', borderRadius: 999, background: 'rgba(255,255,255,0.08)', fontSize: 13 }}>
                    🏰 {t.name} (Lv {t.buildings.castle})
                  </span>
                ))}
            </div>
          </div>

          {act && <RallyCards s={s} now={now} act={act} />}
          {act && <AllianceAlertsList s={s} now={now} act={act} focusMap={jump ? (x, y, id) => jump(x, y, id ?? null, false) : undefined} />}
          {act && onPlaceTerritory && <TerritorySection s={s} now={now} act={act} focusMap={(x, y, id) => jump?.(x, y, id ?? null, false)} onPlace={onPlaceTerritory} />}
          {act && <DiplomacyPanel s={s} now={now} act={act} />}
          <div className="card">
            <h3 style={{ margin: '0 0 8px' }}>💬 Alliance Chat</h3>
            <div style={{ maxHeight: chat.some((c) => c.scout) ? 520 : 220, overflowY: 'auto', WebkitOverflowScrolling: 'touch', touchAction: 'pan-y', display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10, padding: '6px 0' }}>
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
        </>
      ) : (
        <>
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
                onChange={(e) => setTag(e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 3))}
                placeholder="TAG"
                aria-label="Alliance tag (3 letters)"
                maxLength={3}
                style={{ width: 90 }}
              />
              <button type="submit" className="btn gold" disabled={!!requirement || creating}>{creating ? 'Founding…' : 'Found Alliance'}</button>
            </form>
            {createError && <p role="alert" style={{ color: '#a32020', margin: '8px 0 0', fontWeight: 700 }}>{createError}</p>}
          </div>

          <div className="card">
            <h3 style={{ margin: '0 0 8px' }}>Player Alliances ({alliances.length})</h3>
            {alliances.length === 0 ? (
              <div className="muted">No player alliances have been founded yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {alliances.map((al) => (
                  <div key={al.id} className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <b>[{al.tag}] {al.name}</b>{' '}
                      <span className="muted">({al.memberCount}/{al.maxMembers} lords)</span>
                    </div>
                    <button
                      type="button"
                      className="btn small"
                      disabled={al.memberCount >= al.maxMembers}
                      onClick={() => sendCommand({ type: 'join_alliance', allianceId: al.id }, 'Joined ' + al.name + '!')}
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

      {feed.length > 0 && (
        <div className="card">
          <h3 style={{ margin: '0 0 8px' }}>📯 Realm Diplomacy Feed</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflowWrap: 'anywhere' }}>
            {feed.slice(0, 20).map((f) => (
              <div key={f.id} style={{ fontSize: 13 }} className="muted">
                {f.text}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
    </div>
  );
}
