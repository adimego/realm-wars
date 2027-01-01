import { setHumanPresence } from '../src/game/sim/botRoutine';
import {
  allianceMemberMax,
  allianceChatFor,
  applyPlayerCommand,
  createMultiplayerWorld,
  isMultiplayerWorldPaused,
  joinMultiplayerWorld,
  migrateMultiplayerWorld,
  projectStateForPlayer,
  tickMultiplayerWorld,
  type MultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { parseClientMessage, type PublicAllianceSummary, type ServerMessage } from './protocol';
import { CommandRateLimiter } from './rateLimit';
import type { RankingSnapshot, RankingView } from '../src/game/sim/rankings';
import { rankingsForPlayer } from '../src/game/sim/rankings';
import { PushService, type PushOptions } from './push';
import { sharedAllianceSize } from '../src/game/sim/mpReinforce';
import { PushDetector, playerPush, setPushPreference, subscribePush, unsubscribePush } from '../src/game/sim/pushNotifications';
import { defaultPushPreferences, type PushSummary } from '../src/game/sim/pushShared';
import type { TokenVerifier, WorldStore } from './store';
import { deltaPayloadOf, diffValue } from '../src/game/net/stateDelta';

export interface ClientSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  readonly readyState: number;
}

const WS_OPEN = 1;

interface ConnState {
  socket: ClientSocket;
  userId: string | null;
  limiter: CommandRateLimiter;
  connectedAt: number;
  authTimer: ReturnType<typeof setTimeout> | null;
  dirty: boolean;
  hidden?: boolean;
  /** Client asked for delta updates. */
  deltas?: boolean;
  /** Sequence number of the last state (full or delta) sent on this connection. */
  seq?: number;
  /** A JSON-normalized snapshot of the last state sent, for computing the next delta. */
  lastPayload?: Record<string, unknown>;
  rankingsSent?: RankingSnapshot;
  rankingsViewerAlliance?: string | null;
}

export interface RealmServerOptions {
  store: WorldStore;
  verifier: TokenVerifier;
  worldId?: string;
  tickMs?: number;
  snapshotMs?: number;
  authTimeoutMs?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  now?: () => number;
  log?: (msg: string) => void;
  push?: PushOptions;
}

export class MultiplayerRealmServer {
  private opts: RealmServerOptions;
  private world: MultiplayerWorld;
  private conns = new Map<ClientSocket, ConnState>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private snapTimer: ReturnType<typeof setInterval> | null = null;
  private saving: Promise<void> | null = null;
  private startedAt: number;
  private lastTickWall: number;
  private worldDirty = false;
  private push: PushService | null = null;
  private pushDetector: PushDetector | null = null;

  constructor(world: MultiplayerWorld, opts: RealmServerOptions) {
    this.world = world;
    this.opts = opts;
    this.startedAt = this.now();
    this.lastTickWall = this.now();
    if (opts.push) {
      this.push = new PushService(world, opts.push, () => { this.worldDirty = true; }, (msg) => this.log(msg));
      this.pushDetector = new PushDetector(world);
    }
  }

  private flushPush(): void {
    if (!this.push || !this.pushDetector) return;
    try {
      const active = new Set<string>();
      for (const c of this.conns.values()) if (c.userId && !c.hidden && c.socket.readyState === WS_OPEN) active.add(c.userId);
      const notifications = this.pushDetector.collect(this.now(), (id) => active.has(id));
      for (const n of notifications) void this.push.send(n.userId, n.payload);
    } catch {
      this.log('Push notification detection failed.');
    }
  }

  private pushSummary(userId: string): PushSummary {
    if (this.push) return this.push.summary(userId);
    const pp = playerPush(this.world, userId);
    return { enabled: false, publicKey: null, preferences: { ...defaultPushPreferences(), ...pp?.preferences }, devices: pp?.devices.length ?? 0 };
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  private log(msg: string): void {
    if (this.opts.log) this.opts.log(msg);
  }

  static async boot(opts: RealmServerOptions): Promise<MultiplayerRealmServer> {
    const existing = await opts.store.loadWorld();
    const now = opts.now ? opts.now() : Date.now();
    let world: MultiplayerWorld;
    if (existing) {
      world = existing;
      const paused = isMultiplayerWorldPaused(world);
      const needsTerritoryCleanup = !world.mpTerritoryCleanupV1;
      const needsStarterMoves = !world.state.starterAllianceMovesV1;
      const needsBotRoutines = !world.state.botRoutineV1 || world.state.bots.some((b) => !!b.routine && (b.routine.scheduleVersion !== 2 || b.routine.tactician === undefined));
      const mig = migrateMultiplayerWorld(world, paused ? world.state.lastTick : now);
      if ((mig.addedNodes > 0 || mig.addedMonsters > 0) && opts.log) {
        opts.log(`Config top-up on boot: +${mig.addedNodes} nodes, +${mig.addedMonsters} monsters`);
      }
      // Connections do not survive a server restart.
      for (const p of world.state.botHumanPresence ?? []) p.online = false;
      const gapSec = Math.max(0, (now - world.state.lastTick) / 1000);
      // Cap offline catch-up to 24h on boot so a long outage doesn't stall startup.
      if (!paused && gapSec > 1) tickMultiplayerWorld(world, Math.min(gapSec, 86_400));
      if (needsTerritoryCleanup || needsStarterMoves || needsBotRoutines) {
        await opts.store.saveWorld(world);
      }
    } else {
      world = createMultiplayerWorld(undefined, now);
      await opts.store.saveWorld(world);
    }
    return new MultiplayerRealmServer(world, opts);
  }

  getWorld(): MultiplayerWorld {
    return this.world;
  }

  onlineUserCount(): number {
    const users = new Set<string>();
    for (const c of this.conns.values()) if (c.userId) users.add(c.userId);
    return users.size;
  }

  getHealth() {
    const mem = typeof process !== 'undefined' && process.memoryUsage ? process.memoryUsage() : null;
    return {
      ok: true,
      pushEnabled: this.push !== null,
      worldId: this.opts.worldId ?? 'main',
      players: Object.keys(this.world.players).length,
      paused: isMultiplayerWorldPaused(this.world),
      online: this.onlineUserCount(),
      uptimeSec: Math.floor((this.now() - this.startedAt) / 1000),
      lastTick: this.world.state.lastTick,
      rssMb: mem ? Math.round((mem.rss / (1024 * 1024)) * 10) / 10 : null,
      heapUsedMb: mem ? Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10 : null,
    };
  }

  startLoops(): void {
    const tickMs = this.opts.tickMs ?? 1000;
    const snapshotMs = this.opts.snapshotMs ?? 60_000;
    this.lastTickWall = this.now();
    this.tickTimer = setInterval(() => this.stepTick(), tickMs);
    this.snapTimer = setInterval(() => { void this.saveSnapshot(); }, snapshotMs);
  }

  stopLoops(): void {
    if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }
    if (this.snapTimer) { clearInterval(this.snapTimer); this.snapTimer = null; }
    for (const c of this.conns.values()) {
      if (c.authTimer) { clearTimeout(c.authTimer); c.authTimer = null; }
    }
  }

  private syncHumanPresence(): void {
    const s = this.world.state;
    for (const rec of Object.values(this.world.players)) {
      let online = false;
      for (const c of this.conns.values()) {
        if (c.userId === rec.userId && !c.hidden) { online = true; break; }
      }
      const owner = this.world.bound === rec.userId ? 'player' : rec.ownerKey;
      const p = s.botHumanPresence?.find((x) => x.owner === owner);
      if (online) {
        if (!p || !p.online) setHumanPresence(s, owner, s.lastTick, true);
        else if (s.lastTick - p.seenAt >= 60_000) p.seenAt = s.lastTick;
      } else if (p?.online) {
        setHumanPresence(s, owner, s.lastTick, false);
      } else if (!p) {
        setHumanPresence(s, owner, s.lastTick, false);
      }
    }
  }

  stepTick(): void {
    const t = this.now();
    if (isMultiplayerWorldPaused(this.world)) {
      this.lastTickWall = t;
      return;
    }
    this.syncHumanPresence();
    const dtSec = Math.max(0, Math.min(30, (t - this.lastTickWall) / 1000));
    this.lastTickWall = t;
    if (dtSec > 0) {
      tickMultiplayerWorld(this.world, dtSec);
      this.syncHumanPresence();
      this.worldDirty = true;
      this.flushPush();
    }
    this.broadcastStates();
  }

  async saveSnapshot(force = false): Promise<void> {
    if (!force && !this.worldDirty) return;
    if (this.saving) {
      await this.saving;
      if (!force && !this.worldDirty) return;
    }
    this.worldDirty = false;
    this.saving = this.opts.store.saveWorld(this.world).catch((err) => {
      this.worldDirty = true;
      this.log('Snapshot save failed: ' + (err instanceof Error ? err.message : String(err)));
    }).finally(() => {
      this.saving = null;
    });
    await this.saving;
  }

  handleConnect(socket: ClientSocket): void {
    const timeoutMs = this.opts.authTimeoutMs ?? 10_000;
    const state: ConnState = {
      socket,
      userId: null,
      limiter: new CommandRateLimiter(
        this.opts.rateLimitMax ?? 15,
        this.opts.rateLimitWindowMs ?? 10_000,
        () => this.now(),
      ),
      connectedAt: this.now(),
      authTimer: timeoutMs > 0 ? setTimeout(() => {
        if (!state.userId) {
          this.send(socket, { type: 'error', code: 'AUTH_TIMEOUT', error: 'Authentication timed out.' });
          socket.close(4001, 'Auth timeout');
          this.conns.delete(socket);
        }
      }, timeoutMs) : null,
      dirty: false,
    };
    this.conns.set(socket, state);
  }

  handleDisconnect(socket: ClientSocket): void {
    const state = this.conns.get(socket);
    if (state?.authTimer) clearTimeout(state.authTimer);
    this.conns.delete(socket);
    if (state?.userId) this.syncHumanPresence();
  }

  async handleRawMessage(socket: ClientSocket, rawText: string): Promise<void> {
    const conn = this.conns.get(socket);
    if (!conn) return;
    const parsed = parseClientMessage(rawText);
    if (!parsed.ok) {
      this.send(socket, { type: 'error', code: 'BAD_MESSAGE', error: parsed.error });
      return;
    }
    const msg = parsed.message;

    if (msg.type === 'presence') {
      if (conn.userId) {
        const wasHidden = !!conn.hidden;
        conn.hidden = !msg.visible;
        this.syncHumanPresence();
        // A tab that becomes visible again gets the latest state straight away.
        if (wasHidden && !conn.hidden && conn.dirty) this.pushStateTo(conn);
      }
      return;
    }

    if (msg.type === 'ping') {
      this.send(socket, { type: 'pong', t: msg.t, serverTime: this.now() });
      return;
    }

    if (msg.type === 'auth') {
      const verified = await this.opts.verifier.verifyToken(msg.token);
      if (!this.conns.has(socket)) return; // closed while verifying
      if (!verified) {
        this.send(socket, { type: 'error', code: 'AUTH_FAILED', error: 'Invalid or expired session token.' });
        socket.close(4003, 'Unauthorized');
        this.conns.delete(socket);
        return;
      }
      if (conn.authTimer) { clearTimeout(conn.authTimer); conn.authTimer = null; }
      conn.userId = verified.userId;
      conn.deltas = msg.deltas === true;
      conn.seq = 0;
      conn.lastPayload = undefined;
      conn.rankingsSent = undefined;
      const fallbackName = verified.email ? verified.email.split('@')[0] : undefined;
      const firstPlayer = isMultiplayerWorldPaused(this.world);
      const joinedAt = this.now();
      const rec = joinMultiplayerWorld(this.world, {
        userId: verified.userId,
        lordName: msg.lordName || fallbackName,
        now: joinedAt,
      });
      if (firstPlayer) this.lastTickWall = joinedAt;
      this.syncHumanPresence();
      this.worldDirty = true;
      this.send(socket, {
        type: 'welcome',
        userId: verified.userId,
        lordName: rec.lordName,
        serverTime: this.now(),
        onlineCount: this.onlineUserCount(),
      });
      this.pushStateTo(conn);
      return;
    }

    if (msg.type === 'command') {
      if (!conn.userId) {
        this.send(socket, { type: 'ack', id: msg.id, ok: false, error: 'Authenticate first.' });
        return;
      }
      if (!conn.limiter.allow()) {
        this.send(socket, { type: 'ack', id: msg.id, ok: false, error: 'Too many commands — slow down.' });
        return;
      }
      const command = msg.command;
      let res: ReturnType<typeof applyPlayerCommand>;
      if (command.type === 'push_subscribe' || command.type === 'push_unsubscribe' || command.type === 'push_unsubscribe_all' || command.type === 'push_preferences' || command.type === 'push_test') {
        const userId = conn.userId;
        if (!this.world.players[userId]) res = { ok: false, error: 'Unknown player.' };
        else if (command.type === 'push_unsubscribe_all') { const pp = playerPush(this.world, userId); if (pp) pp.devices = []; res = { ok: true }; }
        else if (command.type === 'push_unsubscribe') { unsubscribePush(this.world, userId, command.endpoint); res = { ok: true }; }
        else if (!this.push) res = { ok: false, error: 'Notifications are not available on this server.' };
        else if (command.type === 'push_subscribe') {
          const error = subscribePush(this.world, userId, command.subscription, this.now());
          res = error ? { ok: false, error } : { ok: true };
        } else if (command.type === 'push_preferences') {
          const error = setPushPreference(this.world, userId, command.category, command.enabled);
          res = error ? { ok: false, error } : { ok: true };
        } else res = await this.push.test(userId, this.now());
      } else {
        res = applyPlayerCommand(this.world, conn.userId, command);
        if (res.ok) this.flushPush();
      }
      this.send(socket, { type: 'ack', id: msg.id, ok: res.ok, error: res.ok ? undefined : res.error });
      if (res.ok) {
        this.worldDirty = true;
        this.pushStateTo(conn);
        for (const other of this.conns.values()) {
          if (other !== conn && other.userId) other.dirty = true;
        }
      }
    }
  }

  private publicAlliances(): PublicAllianceSummary[] {
    return this.world.alliances.map((a) => ({
      id: a.id,
      name: a.name,
      tag: a.tag,
      leaderId: a.leaderId,
      memberCount: sharedAllianceSize(this.world, a.id),
      maxMembers: allianceMemberMax(this.world, a.id),
    }));
  }

  private pushStateTo(conn: ConnState): void {
    if (!conn.userId || conn.socket.readyState !== WS_OPEN) return;
    // Hidden tabs get no state updates; the newest state is sent when the tab is visible again.
    if (conn.hidden) { conn.dirty = true; return; }
    const projected = projectStateForPlayer(this.world, conn.userId);
    const chat = allianceChatFor(this.world, conn.userId);
    conn.dirty = false;
    let rankings: RankingView | undefined;
    const snapshot = this.world.rankings?.snapshot;
    const viewerAlliance = projected.mpAllianceId ?? null;
    if (snapshot && (conn.rankingsSent !== snapshot || conn.rankingsViewerAlliance !== viewerAlliance)) {
      rankings = rankingsForPlayer(this.world, conn.userId);
      conn.rankingsSent = snapshot;
      conn.rankingsViewerAlliance = viewerAlliance;
    }
    const full = {
      ...(rankings ? { rankings } : {}),
      type: 'state' as const,
      state: projected,
      allianceChat: chat,
      alliances: this.publicAlliances(),
      onlineCount: this.onlineUserCount(),
      serverTime: this.now(),
      push: this.pushSummary(conn.userId),
    };
    if (!conn.deltas) {
      this.send(conn.socket, full);
      return;
    }
    const payload = deltaPayloadOf(full as unknown as Record<string, unknown>);
    const json = JSON.stringify(payload);
    // Keep a normalized snapshot so the next tick compares against exactly what was sent.
    const current = JSON.parse(json) as Record<string, unknown>;
    const seq = (conn.seq ?? 0) + 1;
    const prev = conn.lastPayload;
    conn.seq = seq;
    conn.lastPayload = current;
    if (prev !== undefined && seq > 1) {
      // Rankings are only included when they changed; keep the previous ones otherwise.
      if (current.rankings === undefined && prev.rankings !== undefined) current.rankings = prev.rankings;
      const d = diffValue(prev, current);
      const deltaJson = JSON.stringify({ type: 'delta', seq, base: seq - 1, d: d ?? { t: 'o' }, serverTime: full.serverTime });
      if (deltaJson.length < json.length) {
        this.sendRaw(conn.socket, deltaJson);
        return;
      }
    }
    this.sendRaw(conn.socket, '{"type":"state","seq":' + seq + ',' + json.slice(1));
  }

  private sendRaw(socket: ClientSocket, text: string): void {
    if (socket.readyState !== WS_OPEN) return;
    try {
      socket.send(text);
    } catch {
      /* ignore write-after-close */
    }
  }

  private broadcastStates(): void {
    for (const conn of this.conns.values()) {
      if (conn.userId) this.pushStateTo(conn);
    }
  }

  private send(socket: ClientSocket, msg: ServerMessage): void {
    if (socket.readyState !== WS_OPEN) return;
    try {
      socket.send(JSON.stringify(msg));
    } catch {
      /* ignore write-after-close */
    }
  }
}
