import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MultiplayerClient, MP_CONNECT_TIMEOUT_MS, MP_RESUME_TIMEOUT_MS } from '../src/game/net/mpClient';

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: { type: string; [k: string]: unknown }[] = [];
  onopen: null | (() => void) = null;
  onmessage: null | ((e: { data: string }) => void) = null;
  onclose: null | ((e: { code: number }) => void) = null;
  onerror: null | (() => void) = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  receive(msg: unknown) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  close() {
    // Simulate a mobile socket whose closing handshake never completes.
    this.readyState = 2;
  }
  world(value = 1) {
    this.receive({ type: 'welcome', userId: 'u', lordName: 'Lord', onlineCount: 1, serverTime: Date.now() });
    this.receive({ type: 'state', seq: 1, state: { value }, allianceChat: [], alliances: [], onlineCount: 1, serverTime: Date.now() });
  }
}

class FakeDocument extends EventTarget { visibilityState: 'visible' | 'hidden' = 'visible'; }

let doc: FakeDocument;
let win: EventTarget;
let client: MultiplayerClient | null = null;
const last = () => FakeSocket.all[FakeSocket.all.length - 1];
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  doc = new FakeDocument(); win = new EventTarget();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
});
afterEach(() => {
  client?.disconnect(); client = null;
  vi.useRealTimers(); vi.unstubAllGlobals();
});

async function start(extra: Partial<ConstructorParameters<typeof MultiplayerClient>[0]> = {}) {
  client = new MultiplayerClient({ serverUrl: 'ws://local', getAccessToken: async () => 'token', onUpdate: () => {}, ...extra });
  client.start();
  await flush();
  return client;
}
async function connectWorld() {
  const ws = last(); ws.open(); ws.world(); await flush(); return ws;
}
function visibility(v: 'visible' | 'hidden') {
  doc.visibilityState = v;
  doc.dispatchEvent(new Event('visibilitychange'));
}

describe('Multiplayer connection recovery', () => {
  it('times out a stalled first world fetch and reconnects without waiting for the old socket to close', async () => {
    const c = await start();
    const first = last(); first.open();
    await vi.advanceTimersByTimeAsync(MP_CONNECT_TIMEOUT_MS);
    expect(c.getSnapshot().status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(2);
    await connectWorld();
    expect(c.getSnapshot().status).toBe('connected');
    expect(c.getSnapshot().state).toEqual({ value: 1 });
  });

  it('recovers when reading the session never finishes and ignores the late result', async () => {
    let release!: (t: string) => void;
    let calls = 0;
    const c = await start({ getAccessToken: () => ++calls === 1 ? new Promise<string>((r) => { release = r; }) : Promise.resolve('fresh') });
    await vi.advanceTimersByTimeAsync(MP_CONNECT_TIMEOUT_MS + 1000);
    await connectWorld();
    release('old'); await flush();
    expect(FakeSocket.all).toHaveLength(1);
    expect(last().sent[0]).toMatchObject({ type: 'auth', token: 'fresh' });
    expect(c.getSnapshot().status).toBe('connected');
  });

  it('resyncs with a full world and the current token after a long time in the background', async () => {
    let token = 'first';
    const c = await start({ getAccessToken: async () => token });
    await connectWorld();
    visibility('hidden');
    token = 'renewed';
    await vi.advanceTimersByTimeAsync(60_000);
    visibility('visible'); await flush();
    expect(FakeSocket.all).toHaveLength(2);
    expect(last().sent).toHaveLength(0);
    last().open();
    expect(last().sent[0]).toMatchObject({ type: 'auth', token: 'renewed' });
    last().world(2);
    expect(c.getSnapshot().state).toEqual({ value: 2 });
  });

  it('checks a short resume and replaces an unresponsive connection', async () => {
    await start();
    const ws = await connectWorld();
    visibility('hidden'); visibility('visible');
    expect(ws.sent.some((m) => m.type === 'ping')).toBe(true);
    ws.receive({ type: 'pong', t: Date.now() });
    await vi.advanceTimersByTimeAsync(MP_RESUME_TIMEOUT_MS);
    expect(FakeSocket.all).toHaveLength(1);

    visibility('hidden'); visibility('visible');
    await vi.advanceTimersByTimeAsync(MP_RESUME_TIMEOUT_MS);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('refreshes a rejected session once and supports manual retry', async () => {
    const refresh = vi.fn(async () => 'new-token');
    const c = await start({ refreshAccessToken: refresh });
    last().open();
    last().receive({ type: 'error', code: 'AUTH_FAILED', error: 'Invalid or expired session token.' });
    await vi.advanceTimersByTimeAsync(1000);
    last().open();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(last().sent[0]).toMatchObject({ type: 'auth', token: 'new-token' });
    last().receive({ type: 'error', code: 'AUTH_FAILED', error: 'Authentication failed.' });
    expect(c.getSnapshot().status).toBe('error');
    c.retry(); await flush();
    await connectWorld();
    expect(c.getSnapshot().status).toBe('connected');
    c.disconnect();
    const count = FakeSocket.all.length;
    win.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(count);
  });
});

describe('blocked browser storage', () => {
  it('keeps one in-memory store for the session when localStorage is inaccessible', async () => {
    vi.resetModules();
    Object.defineProperty(win, 'localStorage', { get() { throw new Error('SecurityError'); } });
    const { browserStorage } = await import('../src/game/save/browserStorage');
    const a = browserStorage();
    a.setItem('save', 'kingdom');
    expect(browserStorage().getItem('save')).toBe('kingdom');
    a.removeItem('save');
    expect(browserStorage().getItem('save')).toBeNull();
  });
});

describe('older browser polyfills', () => {
  it('installs missing cloning and array helpers with cycles and common object types preserved', async () => {
    const nativeClone = globalThis.structuredClone;
    try {
      Object.defineProperty(globalThis, 'structuredClone', { value: undefined, configurable: true, writable: true });
      vi.resetModules();
      await import('../src/polyfills');
      const input: Record<string, unknown> = { date: new Date(1000), map: new Map([['a', [1, 2]]]), set: new Set([3]) };
      input.self = input;
      const out = structuredClone(input);
      expect(out).not.toBe(input);
      expect(out.self).toBe(out);
      expect(out.date).toEqual(input.date);
      expect(out.map).toEqual(input.map);
      expect(out.set).toEqual(input.set);
    } finally {
      Object.defineProperty(globalThis, 'structuredClone', { value: nativeClone, configurable: true, writable: true });
    }
  });
});
