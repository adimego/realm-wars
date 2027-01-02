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
  /** Connection attempts that failed in a row; the UI offers Retry when this grows. */
  connectionFailures?: number;
}

export interface MpClientOptions {
  serverUrl: string;
  getAccessToken: () => Promise<string | null>;
  lordName?: string;
  /** Force a session refresh after the server rejects an expired token. */
  refreshAccessToken?: () => Promise<string | null>;
  /** Distinguishes a temporary session lookup failure from being signed out. */
  getConnectionToken?: () => Promise<string | null>;
  onUpdate: (snap: MpSnapshot) => void;
}

export const MP_CONNECT_TIMEOUT_MS = 20_000;
export const MP_RESUME_TIMEOUT_MS = 5_000;
const MP_HEARTBEAT_MS = 30_000;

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
  private generation = 0;
  private connecting = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private hiddenAt: number | null = null;
  private failures = 0;
  private authFailures = 0;
  private forceRefresh = false;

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
    try { this.ws.send(JSON.stringify({ type: 'presence', visible: document.visibilityState !== 'hidden' })); }
    catch { this.failConnection(); }
  };

  private onPageHide = (): void => {
    if (this.hiddenAt === null) this.hiddenAt = Date.now();
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.snap.status === 'connected') {
      try { this.ws.send(JSON.stringify({ type: 'presence', visible: false })); } catch { /* reconnect on resume */ }
    }
  };

  private onVisibility = (ev?: Event): void => {
    if (this.closed) return;
    if (document.visibilityState === 'hidden') {
      if (this.hiddenAt === null) this.hiddenAt = Date.now();
      this.sendPresence();
      return;
    }
    const persisted = !!ev && (ev as PageTransitionEvent).persisted;
    const away = this.hiddenAt === null ? 0 : Date.now() - this.hiddenAt;
    this.hiddenAt = null;
    if (this.snap.status === 'error') {
      // A user who returns after the network comes back can recover; signed-out errors stay visible.
      return;
    }
    if (persisted || away >= MP_HEARTBEAT_MS) {
      this.restart();
      return;
    }
    this.resume();
  };

  private onOnline = (): void => {
    if (this.closed) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (this.snap.status === 'error') {
      if (this.snap.error === 'Sign in required to connect to the Multiplayer Realm.') this.restart();
      return;
    }
    this.resume();
  };

  private resume(): void {
    if (this.closed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.snap.status === 'connected' && !this.connecting) {
      if (this.probeTimer) return;
      this.sendPresence();
      this.probe(MP_RESUME_TIMEOUT_MS);
      return;
    }
    if (this.connecting) {
      // Resume gets a fresh chance if the previous attempt began before the phone slept.
      if (Date.now() - this.lastAttemptAt >= MP_CONNECT_TIMEOUT_MS) this.restart();
      return;
    }
    this.restart();
  }

  private lastAttemptAt = 0;

  private probe(timeout: number): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.probeTimer) return;
    this.probeTimer = setTimeout(() => {
      this.probeTimer = null;
      if (!this.closed && this.ws === ws) this.restart();
    }, timeout);
    try {
      ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
    } catch {
      this.restart();
    }
  }

  private clearTimers(): void {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.connectTimer) { clearTimeout(this.connectTimer); this.connectTimer = null; }
    if (this.probeTimer) { clearTimeout(this.probeTimer); this.probeTimer = null; }
  }

  private failPending(error: string): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error });
    }
    this.pending.clear();
  }

  /** Mobile sockets can remain half-open; never wait for a closing handshake. */
  private dropSocket(): void {
    this.generation++;
    this.connecting = false;
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null; ws.onmessage = null; ws.onclose = null; ws.onerror = null;
      try { ws.close(1000, 'Leaving connection'); } catch { /* ignore */ }
    }
  }

  private restart(): void {
    this.clearTimers();
    this.dropSocket();
    this.failPending('Connection lost.');
    this.closed = false;
    void this.connect(true);
  }

  /** Manual retry keeps the current account and the last displayed world. */
  retry(): void {
    this.authFailures = 0;
    this.retryDelayMs = 1000;
    this.restart();
  }

  private scheduleRetry(): void {
    if (this.closed || this.retryTimer) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(15_000, this.retryDelayMs * 2);
    this.emit({ status: 'reconnecting', error: null, connectionFailures: this.failures });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect(true);
    }, delay);
  }

  private failConnection(): void {
    if (this.closed) return;
    this.dropSocket();
    this.failPending('Connection lost.');
    this.failures++;
    this.scheduleRetry();
  }

  private authenticationFailed(message: string): void {
    this.dropSocket();
    this.failPending('Connection lost.');
    this.authFailures++;
    if (this.authFailures <= 1 && this.opts.refreshAccessToken) {
      this.forceRefresh = true;
      this.failures++;
      this.scheduleRetry();
      return;
    }
    this.closed = true;
    this.emit({ status: 'error', error: message });
  }

  private removeVisibilityListeners(): void {
    if (typeof document === 'undefined') return;
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('pageshow', this.onVisibility);
    window.removeEventListener('online', this.onOnline);
    document.removeEventListener('resume', this.onVisibility);
  }

  start(): void {
    this.closed = false;
    this.retryDelayMs = 1000;
    if (typeof document !== 'undefined') {
      this.removeVisibilityListeners();
      document.addEventListener('visibilitychange', this.onVisibility);
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('pageshow', this.onVisibility);
      window.addEventListener('online', this.onOnline);
      document.addEventListener('resume', this.onVisibility);
    }
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      if (this.closed || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
      if (this.snap.status === 'connected' && !this.connecting) this.probe(10_000);
    }, MP_HEARTBEAT_MS);
    void this.connect(false);
  }

  disconnect(): void {
    this.closed = true;
    this.removeVisibilityListeners();
    if (this.heartbeat) { clearInterval(this.heartbeat); this.heartbeat = null; }
    this.dropSocket();
    this.failPending('Disconnected.');
    this.emit({ status: 'disconnected', error: null });
  }

  private async connect(isReconnect: boolean): Promise<void> {
    if (this.closed) return;
    const generation = ++this.generation;
    this.connecting = true;
    this.lastAttemptAt = Date.now();
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (!this.closed && generation === this.generation) this.failConnection();
    }, MP_CONNECT_TIMEOUT_MS);
    this.emit({ status: isReconnect ? 'reconnecting' : 'connecting', error: null, connectionFailures: this.failures });
    if (this.closed || generation !== this.generation) return;

    let token: string | null;
    try {
      const get = this.forceRefresh && this.opts.refreshAccessToken
        ? this.opts.refreshAccessToken
        : this.opts.getConnectionToken ?? this.opts.getAccessToken;
      this.forceRefresh = false;
      token = await get();
    } catch {
      if (!this.closed && generation === this.generation) this.failConnection();
      return;
    }
    if (this.closed || generation !== this.generation) return;
    if (!token) {
      this.dropSocket();
      this.emit({ status: 'error', error: 'Sign in required to connect to the Multiplayer Realm.' });
      return;
    }

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.opts.serverUrl);
    } catch (e) {
      this.dropSocket();
      this.emit({ status: 'error', error: e instanceof Error ? e.message : 'Invalid server URL.' });
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.closed || this.ws !== ws) return;
      this.lastPayload = null;
      this.lastSeq = 0;
      try {
        ws.send(JSON.stringify({
          type: 'auth',
          token,
          lordName: this.opts.lordName,
          deltas: true,
        }));
      } catch { this.failConnection(); }
    };

    ws.onmessage = (ev) => {
      if (this.closed || this.ws !== ws) return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      if (this.probeTimer && (msg as unknown as { type: string })?.type === 'pong') {
        clearTimeout(this.probeTimer); this.probeTimer = null;
      }
      if (!msg || typeof msg !== 'object') return;
      const framed = msg as unknown as { type: string; seq?: number; base?: number; d?: Delta };
      if (framed.type === 'delta') {
        // Apply only if this delta follows the state we currently hold; otherwise reconnect for a full state.
        if (!this.lastPayload || framed.base !== this.lastSeq || !framed.d) {
          this.failConnection();
          return;
        }
        let next: Record<string, unknown>;
        try { next = applyDelta(this.lastPayload, framed.d) as Record<string, unknown>; }
        catch { this.failConnection(); return; }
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
        if (this.connectTimer) { clearTimeout(this.connectTimer); this.connectTimer = null; }
        this.connecting = false;
        this.failures = 0;
        this.authFailures = 0;
        this.retryDelayMs = 1000;
        this.emit({
          status: 'connected',
          connectionFailures: 0,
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
          this.authenticationFailed(msg.error || 'Authentication failed.');        } else {
          this.emit({ error: msg.error });
        }
      }
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.failPending('Connection lost.');
      if (this.closed) return;
      if (ev.code === 4003) {
        this.authenticationFailed('Session expired — please sign in again.');
        return;
      }
      this.failConnection();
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
