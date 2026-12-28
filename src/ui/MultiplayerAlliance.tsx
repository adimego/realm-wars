import { useState, type FormEvent } from 'react';
import type { GameState } from '../game/sim/types';
import type { AllianceChatMessage, PlayerCommand } from '../game/sim/multiplayer';
import type { PublicAllianceSummary } from '../../server/protocol';
import { diplomacyFeed } from '../game/sim/diplomacy';

export function MultiplayerAlliancePanel({
  s,
  alliances,
  chat,
  sendCommand,
}: {
  s: GameState;
  alliances: PublicAllianceSummary[];
  chat: AllianceChatMessage[];
  sendCommand: (cmd: PlayerCommand, okMsg?: string) => void;
}) {
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [msg, setMsg] = useState('');
  const a = s.alliance;
  const founded = !!a?.founded;
  const feed = diplomacyFeed(s);

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    sendCommand({ type: 'create_alliance', name: name.trim() || undefined, tag: tag.trim() || undefined }, 'Alliance founded!');
    setName('');
    setTag('');
  };

  const onChat = (e: FormEvent) => {
    e.preventDefault();
    if (!msg.trim()) return;
    sendCommand({ type: 'send_alliance_chat', text: msg.trim() });
    setMsg('');
  };

  return (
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

          <div className="card">
            <h3 style={{ margin: '0 0 8px' }}>💬 Alliance Chat</h3>
            <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10, padding: '6px 0' }}>
              {chat.length === 0 ? (
                <div className="muted">No messages yet. Say hello to your allies!</div>
              ) : (
                chat.map((c) => (
                  <div key={c.id} style={{ fontSize: 13 }}>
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
                onChange={(e) => setTag(e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 4))}
                placeholder="TAG"
                maxLength={4}
                style={{ width: 90 }}
              />
              <button type="submit" className="btn gold">Found Alliance</button>
            </form>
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
            {feed.slice(0, 20).map((f) => (
              <div key={f.id} style={{ fontSize: 13 }} className="muted">
                {f.text}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
