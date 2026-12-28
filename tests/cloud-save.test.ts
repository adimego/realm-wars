import { describe, it, expect, beforeEach, vi } from 'vitest';
import { newGame, tick } from '../src/game/sim/engine';
import { SAVE_KEY, serialize, saveGame, loadGame, type StorageLike } from '../src/game/save/save';
import { CloudSaveManager, isUntouchedStarter, parseCloudSave, buildCloudRow, CLOUD_LINK_KEY } from '../src/game/save/cloudSave';
import type { AuthResult, CloudBackend, CloudSaveRow, CloudSaveUpsert, CloudSession } from '../src/game/save/supabase';
import type { GameState } from '../src/game/sim/types';

const T0 = Date.UTC(2026, 11, 28, 12, 0, 0);

function memStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

class MockBackend implements CloudBackend {
  users = new Map<string, { id: string; password: string; confirmed: boolean }>();
  rows = new Map<string, CloudSaveRow>();
  session: CloudSession | null = null;
  confirmEmail = false;
  offline = false;
  listeners: ((event: string, s: CloudSession | null) => void)[] = [];
  upserts: CloudSaveUpsert[] = [];
  signUpRedirects: string[] = [];
  clock = T0;

  private emit(event: string) { for (const l of this.listeners) l(event, this.session); }
  private guard() { if (this.offline) throw new TypeError('Failed to fetch'); }

  async signUp(email: string, password: string, redirect: string): Promise<AuthResult> {
    this.guard();
    this.signUpRedirects.push(redirect);
    if (this.users.has(email)) return { user: { id: 'x', email, identities: [] }, session: null, error: null };
    const id = 'user-' + (this.users.size + 1);
    this.users.set(email, { id, password, confirmed: !this.confirmEmail });
    if (this.confirmEmail) return { user: { id, email, identities: [{}] }, session: null, error: null };
    this.session = { user: { id, email } };
    this.emit('SIGNED_IN');
    return { user: { id, email }, session: this.session, error: null };
  }
  async signInWithPassword(email: string, password: string): Promise<AuthResult> {
    this.guard();
    const u = this.users.get(email);
    if (!u || u.password !== password) return { user: null, session: null, error: 'Invalid login credentials' };
    if (!u.confirmed) return { user: null, session: null, error: 'Email not confirmed' };
    this.session = { user: { id: u.id, email } };
    this.emit('SIGNED_IN');
    return { user: { id: u.id, email }, session: this.session, error: null };
  }
  async signOut() { this.session = null; this.emit('SIGNED_OUT'); return { error: null }; }
  async getSession() { return this.session; }
  onAuthStateChange(cb: (event: string, s: CloudSession | null) => void) { this.listeners.push(cb); return () => { this.listeners = this.listeners.filter((l) => l !== cb); }; }
  async fetchSave(userId: string) { this.guard(); return this.rows.get(userId) ?? null; }
  async upsertSave(row: CloudSaveUpsert) {
    this.guard();
    this.upserts.push(row);
    this.clock += 1000;
    const prev = this.rows.get(row.user_id);
    this.rows.set(row.user_id, { ...row, created_at: prev?.created_at ?? new Date(this.clock).toISOString(), updated_at: new Date(this.clock).toISOString() });
  }
  addUser(email: string, password: string, id: string) { this.users.set(email, { id, password, confirmed: true }); }
  seedCloud(userId: string, s: GameState, updatedAt = new Date(T0 - 3600_000).toISOString()) {
    this.rows.set(userId, { ...buildCloudRow(userId, s), created_at: updatedAt, updated_at: updatedAt });
  }
}

function progressed(level: number, name = 'My Castle', seed = 99): GameState {
  const s = newGame(T0 - 7200_000, seed);
  const p = s.towns.find((t) => t.owner === 'player')!;
  p.buildings.castle = level;
  p.name = name;
  s.stats.upgrades = level;
  tick(s, T0 - 3600_000);
  return s;
}

function setup(opts: { local?: GameState | null; online?: boolean } = {}) {
  const storage = memStorage();
  if (opts.local) saveGame(storage, opts.local);
  const backend = new MockBackend();
  let state = loadGame(storage, T0).state;
  const applied: GameState[] = [];
  const notes: string[] = [];
  let online = opts.online ?? true;
  const manager = new CloudSaveManager({
    backend, storage,
    getState: () => state,
    applyState: (s) => { state = s; applied.push(s); },
    notify: (m) => notes.push(m),
    now: () => T0,
    isOnline: () => online,
    syncDelayMs: 18000,
    redirectTo: () => 'https://adimego.github.io/realm-wars/',
  });
  return {
    storage, backend, manager, applied, notes,
    get state() { return state; },
    set state(s: GameState) { state = s; },
    setOnline(v: boolean) { online = v; },
  };
}

const castle = (s: GameState) => s.towns.find((t) => t.owner === 'player')!.buildings.castle;

beforeEach(() => { vi.useRealTimers(); });

describe('untouched starter detection', () => {
  it('treats a fresh game as untouched and a progressed game as progressed', () => {
    expect(isUntouchedStarter(newGame(T0, 1))).toBe(true);
    const later = newGame(T0, 1);
    tick(later, T0 + 600_000);
    expect(isUntouchedStarter(later)).toBe(true);
    expect(isUntouchedStarter(progressed(3))).toBe(false);
  });
});

describe('auth', () => {
  it('sign-up with instant session signs in and uploads the local game when no cloud save exists', async () => {
    const ctx = setup({ local: progressed(4) });
    await ctx.manager.start();
    const r = await ctx.manager.signUp('a@example.com', 'secret1');
    expect(r).toBe('signed-in');
    expect(ctx.backend.signUpRedirects[0]).toBe('https://adimego.github.io/realm-wars/');
    expect(ctx.manager.getSnapshot().user?.email).toBe('a@example.com');
    expect(ctx.backend.rows.size).toBe(1);
    expect(castle(parseCloudSave([...ctx.backend.rows.values()][0].save_data, T0)!)).toBe(4);
  });

  it('sign-up needing email confirmation reports pending confirmation without a session', async () => {
    const ctx = setup();
    ctx.backend.confirmEmail = true;
    await ctx.manager.start();
    const r = await ctx.manager.signUp('b@example.com', 'secret1');
    expect(r).toBe('confirm');
    const snap = ctx.manager.getSnapshot();
    expect(snap.user).toBeNull();
    expect(snap.pendingEmail).toBe('b@example.com');
    expect(snap.message).toMatch(/Check your email to confirm your account, then sign in/);
    expect(ctx.backend.rows.size).toBe(0);
    // Cannot sign in until confirmed.
    expect(await ctx.manager.signIn('b@example.com', 'secret1')).toBe(false);
    expect(ctx.manager.getSnapshot().error).toMatch(/confirm your email/i);
  });

  it('sign-in with wrong password shows a friendly error', async () => {
    const ctx = setup();
    ctx.backend.addUser('c@example.com', 'right-pw', 'u-c');
    await ctx.manager.start();
    expect(await ctx.manager.signIn('c@example.com', 'wrong')).toBe(false);
    expect(ctx.manager.getSnapshot().error).toBe('Wrong email or password.');
    expect(ctx.manager.getSnapshot().user).toBeNull();
  });

  it('sign-out keeps the local game and stops cloud syncing', async () => {
    vi.useFakeTimers();
    const ctx = setup({ local: progressed(5) });
    ctx.backend.addUser('d@example.com', 'pw123456', 'u-d');
    await ctx.manager.start();
    await ctx.manager.signIn('d@example.com', 'pw123456');
    await ctx.manager.signOut();
    expect(ctx.manager.getSnapshot().user).toBeNull();
    expect(castle(ctx.state)).toBe(5);
    expect(castle(loadGame(ctx.storage, T0).state)).toBe(5);
    const before = ctx.backend.upserts.length;
    ctx.state = progressed(6);
    saveGame(ctx.storage, ctx.state);
    ctx.manager.markDirty();
    await vi.advanceTimersByTimeAsync(60000);
    expect(ctx.backend.upserts.length).toBe(before);
    expect(ctx.storage.getItem(CLOUD_LINK_KEY)).toBeNull();
  });
});

describe('sign-in conflict handling', () => {
  it('first sign-in with no cloud save uploads the local save', async () => {
    const ctx = setup({ local: progressed(3) });
    ctx.backend.addUser('e@example.com', 'pw123456', 'u-e');
    await ctx.manager.start();
    expect(await ctx.manager.signIn('e@example.com', 'pw123456')).toBe(true);
    const row = ctx.backend.rows.get('u-e')!;
    expect(row).toBeTruthy();
    expect(row.castle_level).toBe(3);
    expect(ctx.notes.some((n) => /uploaded/i.test(n))).toBe(true);
    expect(ctx.manager.getSnapshot().status).toBe('saved');
  });

  it('sign-in with an untouched local starter save auto-loads the cloud save', async () => {
    const ctx = setup();
    expect(isUntouchedStarter(ctx.state)).toBe(true);
    ctx.backend.addUser('f@example.com', 'pw123456', 'u-f');
    ctx.backend.seedCloud('u-f', progressed(7, 'Lord Cloud'));
    await ctx.manager.start();
    await ctx.manager.signIn('f@example.com', 'pw123456');
    expect(ctx.manager.getSnapshot().conflict).toBeNull();
    expect(castle(ctx.state)).toBe(7);
    expect(ctx.state.towns.find((t) => t.owner === 'player')!.name).toBe('Lord Cloud');
    expect(castle(loadGame(ctx.storage, T0).state)).toBe(7);
  });

  it('both progressed: shows a conflict and "Load Cloud Save" loads the cloud', async () => {
    const ctx = setup({ local: progressed(4, 'Local Lord', 5) });
    ctx.backend.addUser('g@example.com', 'pw123456', 'u-g');
    ctx.backend.seedCloud('u-g', progressed(9, 'Cloud Lord', 6));
    await ctx.manager.start();
    await ctx.manager.signIn('g@example.com', 'pw123456');
    const c = ctx.manager.getSnapshot().conflict!;
    expect(c).toBeTruthy();
    expect(c.local).toMatchObject({ lordName: 'Local Lord', castleLevel: 4 });
    expect(c.cloud).toMatchObject({ lordName: 'Cloud Lord', castleLevel: 9 });
    expect(c.cloud.savedAt).toBe(T0 - 3600_000);
    // Nothing overwritten while waiting.
    expect(castle(ctx.state)).toBe(4);
    expect(ctx.backend.upserts.length).toBe(0);
    await ctx.manager.chooseCloud();
    expect(ctx.manager.getSnapshot().conflict).toBeNull();
    expect(castle(ctx.state)).toBe(9);
    expect(castle(loadGame(ctx.storage, T0).state)).toBe(9);
  });

  it('both progressed: "Keep Local & Overwrite Cloud" pushes the local save', async () => {
    const ctx = setup({ local: progressed(4, 'Local Lord', 5) });
    ctx.backend.addUser('h@example.com', 'pw123456', 'u-h');
    ctx.backend.seedCloud('u-h', progressed(9, 'Cloud Lord', 6));
    await ctx.manager.start();
    await ctx.manager.signIn('h@example.com', 'pw123456');
    expect(ctx.manager.getSnapshot().conflict).toBeTruthy();
    await ctx.manager.chooseLocal();
    expect(ctx.manager.getSnapshot().conflict).toBeNull();
    expect(castle(ctx.state)).toBe(4);
    const row = ctx.backend.rows.get('u-h')!;
    expect(row.castle_level).toBe(4);
    expect(row.lord_name).toBe('Local Lord');
  });

  it('restored session on the same device does not re-prompt and picks up a newer cloud save when local is untouched', async () => {
    const storage = memStorage();
    const backend = new MockBackend();
    backend.addUser('i@example.com', 'pw123456', 'u-i');
    backend.session = { user: { id: 'u-i', email: 'i@example.com' } };
    storage.setItem(CLOUD_LINK_KEY, JSON.stringify({ userId: 'u-i', lastSyncedAt: T0 - 1000, cloudUpdatedAt: new Date(T0 - 7200_000).toISOString() }));
    backend.seedCloud('u-i', progressed(8), new Date(T0 - 60_000).toISOString());
    let state = newGame(T0, 3);
    const m = new CloudSaveManager({ backend, storage, getState: () => state, applyState: (s) => { state = s; }, now: () => T0, isOnline: () => true });
    await m.start();
    expect(m.getSnapshot().conflict).toBeNull();
    expect(castle(state)).toBe(8);
  });
});

describe('cloud payload and migration', () => {
  it('payload populates castle_level, lord_name, save_version and save_data', () => {
    const s = progressed(6, 'Sir Test');
    const row = buildCloudRow('u-1', s);
    expect(row.user_id).toBe('u-1');
    expect(row.castle_level).toBe(6);
    expect(row.lord_name).toBe('Sir Test');
    expect(row.save_version).toBe(1);
    expect((row.save_data as GameState).version).toBe(1);
    expect(JSON.parse(serialize(s))).toEqual(row.save_data);
  });

  it('loads and migrates an older cloud save cleanly', async () => {
    const old = progressed(5) as GameState & Record<string, unknown>;
    // Simulate a save made before later migrations.
    delete old.alliance;
    delete old.landmarks;
    delete old.researchTreeV2;
    delete old.overhaulV1;
    delete old.city;
    const parsed = parseCloudSave(JSON.parse(JSON.stringify(old)), T0);
    expect(parsed).toBeTruthy();
    expect(parsed!.kingdom).toBeTruthy();
    expect(parsed!.city).toBeTruthy();
    expect(castle(parsed!)).toBe(5);
    expect(parseCloudSave({ garbage: true }, T0)).toBeNull();
    expect(parseCloudSave(null, T0)).toBeNull();
  });
});

describe('auto-sync and offline fallback', () => {
  it('debounces cloud sync ~18s after local changes and saves locally right away', async () => {
    vi.useFakeTimers();
    const ctx = setup({ local: progressed(3) });
    ctx.backend.addUser('j@example.com', 'pw123456', 'u-j');
    await ctx.manager.start();
    await ctx.manager.signIn('j@example.com', 'pw123456');
    const before = ctx.backend.upserts.length;
    ctx.state = progressed(4);
    saveGame(ctx.storage, ctx.state);
    ctx.manager.markDirty();
    ctx.manager.markDirty();
    expect(castle(loadGame(ctx.storage, T0).state)).toBe(4);
    await vi.advanceTimersByTimeAsync(17000);
    expect(ctx.backend.upserts.length).toBe(before);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ctx.backend.upserts.length).toBe(before + 1);
    expect(ctx.backend.rows.get('u-j')!.castle_level).toBe(4);
    expect(ctx.manager.getSnapshot().status).toBe('saved');
  });

  it('flush (page hide) pushes pending changes immediately', async () => {
    vi.useFakeTimers();
    const ctx = setup({ local: progressed(3) });
    ctx.backend.addUser('k@example.com', 'pw123456', 'u-k');
    await ctx.manager.start();
    await ctx.manager.signIn('k@example.com', 'pw123456');
    const before = ctx.backend.upserts.length;
    ctx.state = progressed(5);
    ctx.manager.markDirty();
    ctx.manager.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.backend.upserts.length).toBe(before + 1);
  });

  it('offline / network failure falls back to localStorage without crashing', async () => {
    vi.useFakeTimers();
    const ctx = setup({ local: progressed(3) });
    ctx.backend.addUser('l@example.com', 'pw123456', 'u-l');
    await ctx.manager.start();
    await ctx.manager.signIn('l@example.com', 'pw123456');
    ctx.setOnline(false);
    ctx.state = progressed(6);
    saveGame(ctx.storage, ctx.state);
    ctx.manager.markDirty();
    await vi.advanceTimersByTimeAsync(20000);
    expect(ctx.manager.getSnapshot().status).toBe('offline');
    expect(ctx.manager.getSnapshot().error).toBeNull();
    expect(castle(loadGame(ctx.storage, T0).state)).toBe(6);
    expect(ctx.storage.getItem(SAVE_KEY)).toBeTruthy();
    // Manual save while offline reports offline, local stays intact.
    expect(await ctx.manager.saveNow()).toBe(false);
    expect(ctx.manager.getSnapshot().status).toBe('offline');
    // Back online: syncs.
    ctx.setOnline(true);
    ctx.manager.onOnline();
    await vi.advanceTimersByTimeAsync(10);
    expect(ctx.backend.rows.get('u-l')!.castle_level).toBe(6);
    expect(ctx.manager.getSnapshot().status).toBe('saved');
  });

  it('network error thrown by the backend is treated as offline', async () => {
    const ctx = setup({ local: progressed(3) });
    ctx.backend.addUser('m@example.com', 'pw123456', 'u-m');
    await ctx.manager.start();
    await ctx.manager.signIn('m@example.com', 'pw123456');
    ctx.backend.offline = true;
    ctx.state = progressed(4);
    expect(await ctx.manager.saveNow()).toBe(false);
    expect(ctx.manager.getSnapshot().status).toBe('offline');
    expect(await ctx.manager.reloadFromCloud()).toBe(false);
    expect(castle(ctx.state)).toBe(4);
  });

  it('signing in while the network is down fails gracefully and keeps local play working', async () => {
    const ctx = setup({ local: progressed(3) });
    ctx.backend.addUser('n@example.com', 'pw123456', 'u-n');
    ctx.backend.offline = true;
    await ctx.manager.start();
    await ctx.manager.signIn('n@example.com', 'pw123456');
    expect(ctx.manager.getSnapshot().user).toBeNull();
    expect(ctx.manager.getSnapshot().error).toMatch(/connection/i);
    expect(castle(ctx.state)).toBe(3);
  });
});
