import type { GameState } from '../sim/types';
import type { RankingView } from '../sim/rankings';
import type { PushSummary } from '../sim/pushShared';
import type { AllianceChatMessage, CommandResult, PlayerCommand } from '../sim/multiplayer';
import type { PublicAllianceSummary, ServerMessage } from '../../../server/protocol';
import { applyDelta, deltaPayloadOf, type Delta } from './stateDelta';

export type MpStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error';

export interface MpSnapshot {
  status: MpStatus;
  serverUrl: string;
  userId: string | null;
  lordName: string | null;
  state: GameState | null;
  allianceChat: AllianceChatMessage[];
  alliances: PublicAllianceSummary[];
  onlineCount: number;
  serverTime: number;
  error: string | null;
  push?: PushSummary;
  rankings?: RankingView;
}

export interface MpClientOptions {
  serverUrl: string;
  getAccessToken: () => Promise<string | null>;
  lordName?: string;
  onUpdate: (snap: MpSnapshot) => void;
}

export class MultiplayerClient {
  private opts: MpClientOptions;
  private ws: WebSocket | null = null;
  private closed = false;
  private retryDelayMs = 1000;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Map<string, { resolve: (r: CommandResult) => void; timer: ReturnType<typeof setTimeout> }>();
  private reqSeq = 1;
  private snap: MpSnapshot;
  /** The last full-or-reconstructed state message payload and its sequence number (delta updates). */
  private lastPayload: Record<string, unknown> | null = null;
  private lastSeq = 0;

  constructor(opts: MpClientOptions) {
    this.opts = opts;
    this.snap = {
      status: 'idle',
      serverUrl: opts.serverUrl,
      userId: null,
      lordName: null,
      state: null,
      allianceChat: [],
      alliances: [],
      onlineCount: 0,
      serverTime: Date.now(),
      error: null,
    };
  }

  getSnapshot(): MpSnapshot {
    return this.snap;
  }

  private emit(patch: Partial<MpSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    this.opts.onUpdate(this.snap);
  }

  private sendPresence = (): void => {
    if (typeof document === 'undefined' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'presence', visible: document.visibilityState !== 'hidden' }));
  };

  private onPageHide = (): void => {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.snap.status === 'connected') {
      this.ws.send(JSON.stringify({ type: 'presence', visible: false }));
    }
  };

  private onVisibility = (): void => {
    if (this.snap.status === 'connected') this.sendPresence();
  };

  private removeVisibilityListeners(): void {
    if (typeof document === 'undefined') return;
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('pageshow', this.onVisibility);
  }

  start(): void {
    this.closed = false;
    this.retryDelayMs = 1000;
    if (typeof document !== 'undefined') {
      this.removeVisibilityListeners();
      document.addEventListener('visibilitychange', this.onVisibility);
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('pageshow', this.onVisibility);
    }
    void this.connect(false);
  }

  disconnect(): void {
    this.closed = true;
    this.removeVisibilityListeners();
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: 'Disconnected.' });
    }
    this.pending.clear();
    if (this.ws) {
      try { this.ws.close(1000, 'Leaving multiplayer'); } catch { /* ignore */ }
      this.ws = null;
    }
    this.emit({ status: 'disconnected', error: null });
  }

  private async connect(isReconnect: boolean): Promise<void> {
    if (this.closed) return;
    this.emit({ status: isReconnect ? 'reconnecting' : 'connecting', error: null });

    const token = await this.opts.getAccessToken();
    if (this.closed) return;
    if (!token) {
      this.emit({ status: 'error', error: 'Sign in required to connect to the Multiplayer Realm.' });
      return;
    }

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.opts.serverUrl);
    } catch (e) {
      this.emit({ status: 'error', error: e instanceof Error ? e.message : 'Invalid server URL.' });
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.closed || this.ws !== ws) return;
      this.lastPayload = null;
      this.lastSeq = 0;
      ws.send(JSON.stringify({
        type: 'auth',
        token,
        lordName: this.opts.lordName,
        deltas: true,
      }));
    };

    ws.onmessage = (ev) => {
      if (this.closed || this.ws !== ws) return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      const framed = msg as unknown as { type: string; seq?: number; base?: number; d?: Delta };
      if (framed.type === 'delta') {
        // Apply only if this delta follows the state we currently hold; otherwise reconnect for a full state.
        if (!this.lastPayload || framed.base !== this.lastSeq || !framed.d) {
          try { ws.close(4000, 'State resync'); } catch { /* ignore */ }
          return;
        }
        const next = applyDelta(this.lastPayload, framed.d) as Record<string, unknown>;
        this.lastPayload = next;
        this.lastSeq = framed.seq ?? this.lastSeq + 1;
        msg = { type: 'state', ...next } as unknown as ServerMessage;
      } else if (msg.type === 'state') {
        this.lastPayload = deltaPayloadOf(msg as unknown as Record<string, unknown>);
        this.lastSeq = framed.seq ?? 0;
      }
      if (msg.type === 'welcome') {
        this.retryDelayMs = 1000;
        this.sendPresence();
        this.emit({
          status: 'connected',
          userId: msg.userId,
          lordName: msg.lordName,
          onlineCount: msg.onlineCount,
          serverTime: msg.serverTime,
          error: null,
        });
      } else if (msg.type === 'state') {
        this.emit({
          status: 'connected',
          state: msg.state,
          allianceChat: msg.allianceChat ?? [],
          alliances: msg.alliances ?? [],
          onlineCount: msg.onlineCount ?? this.snap.onlineCount,
          serverTime: msg.serverTime ?? Date.now(),
          error: null,
          push: msg.push,
          rankings: msg.rankings ?? this.snap.rankings,
        });
      } else if (msg.type === 'ack') {
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          p.resolve(msg.ok ? { ok: true } : { ok: false, error: msg.error || 'Command rejected.' });
        }
      } else if (msg.type === 'error') {
        if (msg.code === 'AUTH_FAILED') {
          this.closed = true;
          this.emit({ status: 'error', error: msg.error || 'Authentication failed.' });
        } else {
          this.emit({ error: msg.error });
        }
      }
    };

    ws.onclose = (ev) => {
      if (this.ws === ws) this.ws = null;
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.resolve({ ok: false, error: 'Connection lost.' });
      }
      this.pending.clear();
      if (this.closed) return;
      if (ev.code === 4003) {
        this.emit({ status: 'error', error: 'Session expired — please sign in again.' });
        return;
      }
      const delay = this.retryDelayMs;
      this.retryDelayMs = Math.min(15_000, this.retryDelayMs * 2);
      this.emit({ status: 'reconnecting', error: null });
      this.retryTimer = setTimeout(() => { void this.connect(true); }, delay);
    };

    ws.onerror = () => {
      // onclose will handle reconnect
    };
  }

  sendCommand(command: PlayerCommand): Promise<CommandResult> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, error: 'Not connected to the server.' });
    }
    const id = 'cmd_' + (this.reqSeq++);
    return new Promise<CommandResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: 'Server did not respond in time.' });
      }, command.type === 'push_test' ? 20_000 : 10_000);
      this.pending.set(id, { resolve, timer });
      try {
        this.ws!.send(JSON.stringify({ type: 'command', id, command }));
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: 'Failed to send command.' });
      }
    });
  }
}
