import type { GameState } from '../sim/types';
import { playerTown } from '../sim/engine';
import { loadGame, saveGame, serialize, deserialize, SAVE_KEY, type StorageLike } from './save';
import type { CloudBackend, CloudSaveRow, CloudSession, CloudUser } from './supabase';

/** Remembers which account this device's local save was last reconciled with. */
export const CLOUD_LINK_KEY = 'realm-wars-cloud-link-v1';
export const CLOUD_SYNC_DELAY_MS = 18000;

export type SyncStatus = 'idle' | 'saving' | 'saved' | 'error' | 'offline';

export interface SaveSummary {
  lordName: string;
  castleLevel: number;
  /** Epoch ms of the last save, when known. */
  savedAt: number | null;
}

export interface CloudConflict {
  local: SaveSummary;
  cloud: SaveSummary;
}

export interface CloudSnapshot {
  ready: boolean;
  user: CloudUser | null;
  status: SyncStatus;
  lastSyncedAt: number | null;
  cloudInfo: SaveSummary | null;
  conflict: CloudConflict | null;
  /** Email awaiting confirmation after sign-up (no session yet). */
  pendingEmail: string | null;
  busy: boolean;
  message: string | null;
  error: string | null;
}

export interface CloudSaveOptions {
  backend: CloudBackend;
  storage: StorageLike;
  getState: () => GameState;
  applyState: (s: GameState) => void;
  notify?: (msg: string) => void;
  now?: () => number;
  isOnline?: () => boolean;
  syncDelayMs?: number;
  redirectTo?: () => string;
  /** False while the Solo game has not been loaded yet (start menu shown first). */
  isSoloLoaded?: () => boolean;
}

interface CloudLink { userId: string; lastSyncedAt: number | null; cloudUpdatedAt: string | null }

const STARTER_BUILDINGS: Record<string, number> = {
  castle: 1, farm: 1, lumber: 1, quarry: 1, goldmine: 0, barracks: 0, hospital: 0, academy: 0, herohall: 0, walls: 0,
  warehouse: 0, watchtower: 0, marketplace: 0, smithy: 0, tavern: 0, embassy: 0, siegeWorkshop: 0, heroMonument: 0,
};

/** True for a brand-new, untouched Lv 1 starter game (no upgrades, marches, training or other progress). */
export function isUntouchedStarter(s: GameState): boolean {
  const p = playerTown(s);
  if (!p) return true;
  if (p.name !== 'My Castle') return false;
  for (const [k, v] of Object.entries(STARTER_BUILDINGS)) {
    if (((p.buildings as Record<string, number>)[k] ?? 0) !== v) return false;
  }
  for (const [k, v] of Object.entries(p.buildings as Record<string, number>)) {
    if (!(k in STARTER_BUILDINGS) && (v ?? 0) > 0) return false;
  }
  if (p.buildQueue.length || p.trainQueue.length || p.healQueue.length || p.researchQueue.length) return false;
  if (p.buildNext || p.trainNext || p.researchNext) return false;
  if (Object.values(p.research ?? {}).some((n) => (n ?? 0) > 0)) return false;
  const st = s.stats;
  if (st && (st.hunts || st.gathers || st.upgrades || st.trained || st.researched)) return false;
  if ((s.marches ?? []).some((m) => m.owner === 'player')) return false;
  // One hero is unlocked from the start; any extra unlocked hero, level or XP is progress.
  const heroes = s.heroes ?? [];
  if (heroes.filter((h) => h.unlocked).length > 1 || heroes.some((h) => h.level > 1 || h.xp > 0)) return false;
  if ((s.gearBag ?? []).length > 0 || (s.materials ?? 0) > 0 || (s.medals ?? 0) > 0) return false;
  const t = s.tutorial;
  if (t && (t.step > 0 || t.completed || t.rewardClaimed)) return false;
  return true;
}

export function summarizeState(s: GameState, savedAt: number | null): SaveSummary {
  const p = playerTown(s);
  return { lordName: p?.name ?? 'My Castle', castleLevel: p?.buildings.castle ?? 1, savedAt };
}

/** The stored JSON text of a cloud save_data payload (stored as an object or as text). */
function rawSaveOf(saveData: unknown): string | null {
  if (typeof saveData === 'string') return saveData;
  if (saveData && typeof saveData === 'object') return JSON.stringify(saveData);
  return null;
}

/** This device's stored Solo save, parsed but not migrated or simulated; null if there is none or it is unreadable. */
function readStoredLocal(storage: StorageLike): { state: GameState } | null {
  try {
    const raw = storage.getItem(SAVE_KEY);
    const s = raw ? deserialize(raw) : null;
    return s ? { state: s } : null;
  } catch {
    return null;
  }
}

/** Parse + migrate a cloud save_data payload through the same pipeline as a local load. */
export function parseCloudSave(saveData: unknown, now: number): GameState | null {
  let raw: string | null = null;
  if (typeof saveData === 'string') raw = saveData;
  else if (saveData && typeof saveData === 'object') raw = JSON.stringify(saveData);
  if (!raw) return null;
  let stored: string | null = raw;
  const mem: StorageLike = {
    getItem: (k) => (k === SAVE_KEY ? stored : null),
    setItem: () => {},
    removeItem: () => { stored = null; },
  };
  const loaded = loadGame(mem, now);
  return loaded.fresh ? null : loaded.state;
}

export function buildCloudRow(userId: string, s: GameState) {
  const p = playerTown(s);
  return {
    user_id: userId,
    save_data: JSON.parse(serialize(s)) as unknown,
    save_version: typeof s.version === 'number' ? s.version : 1,
    castle_level: p?.buildings.castle ?? 1,
    lord_name: p?.name ?? '',
  };
}

function isNetworkError(e: unknown): boolean {
  const msg = (e instanceof Error ? e.message : String(e ?? '')).toLowerCase();
  return msg.includes('fetch') || msg.includes('network') || msg.includes('offline') || msg.includes('timeout') || msg.includes('load failed');
}

function friendlyAuthError(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes('invalid login')) return 'Wrong email or password.';
  if (m.includes('not confirmed')) return 'Please confirm your email first — check your inbox for the confirmation link.';
  if (m.includes('already registered')) return 'An account with this email already exists. Try signing in instead.';
  if (m.includes('fetch') || m.includes('network')) return 'Could not reach the cloud. Check your connection and try again.';
  return msg;
}

export class CloudSaveManager {
  private o: CloudSaveOptions;
  private snap: CloudSnapshot = {
    ready: false, user: null, status: 'idle', lastSyncedAt: null, cloudInfo: null, conflict: null,
    pendingEmail: null, busy: false, message: null, error: null,
  };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private pushing: Promise<boolean> | null = null;
  private reconciling: Promise<void> | null = null;
  private unsub: (() => void) | null = null;
  private link: CloudLink | null = null;
  private started = false;

  constructor(opts: CloudSaveOptions) {
    this.o = opts;
    this.link = this.readLink();
  }

  private now() { return this.o.now ? this.o.now() : Date.now(); }
  private online() { return this.o.isOnline ? this.o.isOnline() : (typeof navigator === 'undefined' || navigator.onLine !== false); }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;

  async getAccessToken(): Promise<string | null> {
    try {
      const sess = await this.o.backend.getSession();
      return sess?.accessToken ?? null;
    } catch {
      return null;
    }
  }

  private set(patch: Partial<CloudSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Connection attempts retry temporary session errors instead of treating them as a sign-out. */
  async getConnectionToken(refresh = false): Promise<string | null> {
    const b = this.o.backend;
    const session = refresh && b.refreshSession ? await b.refreshSession()
      : b.getConnectionSession ? await b.getConnectionSession() : await b.getSession();
    return session?.accessToken ?? null;
  }

  private readLink(): CloudLink | null {
    try {
      const raw = this.o.storage.getItem(CLOUD_LINK_KEY);
      if (!raw) return null;
      const v = JSON.parse(raw) as CloudLink;
      return v && typeof v.userId === 'string' ? v : null;
    } catch { return null; }
  }
  private writeLink(link: CloudLink | null) {
    this.link = link;
    try {
      if (link) this.o.storage.setItem(CLOUD_LINK_KEY, JSON.stringify(link));
      else this.o.storage.removeItem(CLOUD_LINK_KEY);
    } catch { /* storage unavailable */ }
  }

  /** Restore any persisted session and listen for auth changes. Safe to call once. */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.unsub = this.o.backend.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || (!session && event !== 'INITIAL_SESSION')) {
        if (this.snap.user) this.handleSignedOut();
        return;
      }
      if (session && (!this.snap.user || this.snap.user.id !== session.user.id)) {
        void this.handleSignedIn(session);
      } else if (session && this.snap.user) {
        this.set({ user: session.user });
      }
    });
    try {
      const session = await this.o.backend.getSession();
      if (session) await this.handleSignedIn(session);
    } catch { /* offline: stay local */ }
    this.set({ ready: true });
  }

  dispose() {
    this.unsub?.();
    this.unsub = null;
    this.clearTimer();
  }

  private clearTimer() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  private async handleSignedIn(session: CloudSession): Promise<void> {
    if (this.reconciling) await this.reconciling;
    if (this.snap.user?.id === session.user.id) { this.set({ user: session.user }); return; }
    this.set({ user: session.user, pendingEmail: null, error: null, message: null });
    this.reconciling = this.reconcile(session.user).finally(() => { this.reconciling = null; });
    await this.reconciling;
  }

  private handleSignedOut() {
    this.clearTimer();
    this.dirty = false;
    this.writeLink(null);
    this.set({ user: null, status: 'idle', conflict: null, cloudInfo: null, lastSyncedAt: null, message: 'Signed out. Your Solo save stays on this device.' });
  }

  private rowSummary(row: CloudSaveRow, state: GameState | null): SaveSummary {
    const t = row.updated_at ? Date.parse(row.updated_at) : NaN;
    const savedAt = Number.isFinite(t) ? t : null;
    if (state) return summarizeState(state, savedAt);
    return { lordName: row.lord_name || 'My Castle', castleLevel: row.castle_level ?? 1, savedAt };
  }

  /** Decide what happens to local vs cloud progress right after signing in. */
  private async reconcile(user: CloudUser): Promise<void> {
    let row: CloudSaveRow | null;
    try {
      row = await this.o.backend.fetchSave(user.id);
    } catch (e) {
      this.set({ status: !this.online() || isNetworkError(e) ? 'offline' : 'error' });
      return;
    }
    const now = this.now();
    // Before the Solo game is loaded, judge this device's save from its stored form (no simulation).
    const soloLoaded = this.o.isSoloLoaded ? this.o.isSoloLoaded() : true;
    const stored = soloLoaded ? null : readStoredLocal(this.o.storage);
    const local = soloLoaded ? this.o.getState() : stored?.state ?? null;
    const localIsStarter = !soloLoaded && !stored ? true : isUntouchedStarter(local!);
    const localSummary = (st: GameState | null): SaveSummary =>
      st ? summarizeState(st, st.lastTick ?? null) : { lordName: 'My Castle', castleLevel: 1, savedAt: null };
    if (!row) {
      this.writeLink({ userId: user.id, lastSyncedAt: null, cloudUpdatedAt: null });
      const ok = await this.push('Uploaded your Solo save from this device to your Solo cloud save.');
      if (ok) this.o.notify?.('☁️ No Solo cloud save yet — your Solo save from this device was uploaded.');
      return;
    }
    const cloudRaw = rawSaveOf(row.save_data);
    const cloudReadable = cloudRaw !== null && deserialize(cloudRaw) !== null;
    // Simulate the cloud save only when it will be applied or its progress has to be judged.
    let cloudParsed: GameState | null | undefined;
    const cloudState = (): GameState | null => {
      if (cloudParsed === undefined) cloudParsed = cloudReadable ? parseCloudSave(row!.save_data, now) : null;
      return cloudParsed;
    };
    const cloudInfo: SaveSummary = {
      lordName: row.lord_name || (cloudRaw ? deserialize(cloudRaw)?.towns.find((t) => t.owner === 'player')?.name : '') || 'My Castle',
      castleLevel: row.castle_level ?? (cloudRaw ? deserialize(cloudRaw)?.towns.find((t) => t.owner === 'player')?.buildings.castle : 0) ?? 1,
      savedAt: row.updated_at && Number.isFinite(Date.parse(row.updated_at)) ? Date.parse(row.updated_at) : null,
    };
    this.set({ cloudInfo });
    if (!cloudReadable) {
      // Unreadable cloud save: never overwrite it automatically.
      this.writeLink({ userId: user.id, lastSyncedAt: null, cloudUpdatedAt: row.updated_at ?? null });
      this.set({ status: 'error', error: 'Your Solo cloud save could not be read. Use "Save to Cloud" to replace it with your Solo save from this device.' });
      return;
    }
    const linked = this.link?.userId === user.id;
    if (linked) {
      // Same account as last time on this device.
      const cloudChangedElsewhere = !!this.link?.cloudUpdatedAt && !!row.updated_at && row.updated_at !== this.link.cloudUpdatedAt;
      if (cloudChangedElsewhere && !localIsStarter) {
        this.set({ conflict: { local: localSummary(local), cloud: cloudInfo }, status: 'idle' });
        return;
      }
      if (cloudChangedElsewhere || localIsStarter) {
        this.applyCloud(cloudState(), row, cloudRaw);
        return;
      }
      this.writeLink({ userId: user.id, lastSyncedAt: this.link?.lastSyncedAt ?? null, cloudUpdatedAt: row.updated_at ?? null });
      this.set({ status: this.link?.lastSyncedAt ? 'saved' : 'idle', lastSyncedAt: this.link?.lastSyncedAt ?? null });
      this.markDirty();
      return;
    }
    // Fresh sign-in on this device.
    if (localIsStarter) {
      this.applyCloud(cloudState(), row, cloudRaw);
      this.o.notify?.('☁️ Solo cloud save loaded.');
      return;
    }
    if (isUntouchedStarter(deserialize(cloudRaw!)!)) {
      this.writeLink({ userId: user.id, lastSyncedAt: null, cloudUpdatedAt: row.updated_at ?? null });
      await this.push('Saved your Solo save from this device to your Solo cloud save.');
      return;
    }
    this.set({ conflict: { local: localSummary(local), cloud: cloudInfo }, status: 'idle' });
  }

  private applyCloud(state: GameState | null, row: CloudSaveRow | null, rawCloud?: string | null) {
    if (!state && rawCloud && this.o.isSoloLoaded && !this.o.isSoloLoaded()) {
      // The Solo game is not loaded yet: keep the cloud save as stored; entering Solo Kingdom loads,
      // migrates and catches it up exactly as loading this cloud save would.
      // If local storage is unavailable, fall through and load the cloud save into memory.
      let stored = true;
      try { this.o.storage.setItem(SAVE_KEY, rawCloud); } catch { stored = false; }
      if (stored) {
        const user0 = this.snap.user;
        if (user0) this.writeLink({ userId: user0.id, lastSyncedAt: this.now(), cloudUpdatedAt: row?.updated_at ?? null });
        this.dirty = false;
        this.clearTimer();
        this.set({ status: 'saved', lastSyncedAt: this.now(), conflict: null, message: 'Solo cloud save loaded.' });
        return;
      }
    }
    if (!state) state = rawCloud ? parseCloudSave(rawCloud, this.now()) : null;
    if (!state) {
      this.set({ status: 'error', error: 'Your Solo cloud save could not be read. Use "Save to Cloud" to replace it with your Solo save from this device.' });
      return;
    }
    this.o.applyState(state);
    try { saveGame(this.o.storage, state); } catch { /* ignore */ }
    const user = this.snap.user;
    if (user) this.writeLink({ userId: user.id, lastSyncedAt: this.now(), cloudUpdatedAt: row?.updated_at ?? null });
    this.dirty = false;
    this.clearTimer();
    this.set({ status: 'saved', lastSyncedAt: this.now(), conflict: null, cloudInfo: this.rowSummary(row ?? { user_id: '', save_data: null, save_version: 1, castle_level: 1, lord_name: '' }, state), message: 'Solo cloud save loaded.' });
  }

  /** Conflict choice: replace this device's game with the cloud save. */
  async chooseCloud(): Promise<void> {
    const user = this.snap.user;
    if (!user) return;
    this.set({ busy: true });
    try {
      const row = await this.o.backend.fetchSave(user.id);
      const state = row ? parseCloudSave(row.save_data, this.now()) : null;
      if (!row || !state) { this.set({ error: 'Could not load the Solo cloud save. Try again.' }); return; }
      this.applyCloud(state, row);
      this.o.notify?.('☁️ Solo cloud save loaded.');
    } catch (e) {
      this.set({ status: !this.online() || isNetworkError(e) ? 'offline' : 'error', error: 'Could not reach your Solo cloud save. Your Solo save on this device is unchanged.' });
    } finally {
      this.set({ busy: false });
    }
  }

  /** Conflict choice: keep this device's game and overwrite the cloud save. */
  async chooseLocal(): Promise<void> {
    const user = this.snap.user;
    if (!user) return;
    this.set({ busy: true, conflict: null });
    this.writeLink({ userId: user.id, lastSyncedAt: this.link?.lastSyncedAt ?? null, cloudUpdatedAt: this.link?.cloudUpdatedAt ?? null });
    await this.push('Solo cloud save updated with your Solo save from this device.');
    this.set({ busy: false });
  }

  /** Call whenever the local game was saved; schedules a debounced cloud sync. */
  markDirty() {
    if (!this.snap.user || this.snap.conflict) return;
    if (this.link?.userId !== this.snap.user.id) return; // reconciliation not finished
    this.dirty = true;
    if (this.timer) return; // throttle: first change starts the window
    const delay = this.o.syncDelayMs ?? CLOUD_SYNC_DELAY_MS;
    this.timer = setTimeout(() => { this.timer = null; if (this.dirty) void this.push(); }, delay);
  }

  /** Best-effort sync when the page is hidden or closing. */
  flush() {
    if (!this.snap.user || !this.dirty || this.snap.conflict) return;
    this.clearTimer();
    void this.push();
  }

  private async push(successMessage?: string): Promise<boolean> {
    const user = this.snap.user;
    if (!user) return false;
    if (this.pushing) await this.pushing;
    if (this.snap.user?.id !== user.id) return false;
    if (!this.online()) { this.dirty = true; this.set({ status: 'offline' }); return false; }
    this.pushing = (async () => {
      this.set({ status: 'saving' });
      const state = this.o.getState();
      try { saveGame(this.o.storage, state); } catch { /* local save best effort */ }
      try {
        await this.o.backend.upsertSave(buildCloudRow(user.id, state));
        const at = this.now();
        this.dirty = false;
        this.writeLink({ userId: user.id, lastSyncedAt: at, cloudUpdatedAt: this.link?.cloudUpdatedAt ?? null });
        this.set({ status: 'saved', lastSyncedAt: at, cloudInfo: summarizeState(state, at), error: null, message: successMessage ?? this.snap.message });
        // Remember the server's updated_at so we can tell when another device saves later.
        try {
          const row = await this.o.backend.fetchSave(user.id);
          if (row?.updated_at && this.link?.userId === user.id) this.writeLink({ ...this.link, cloudUpdatedAt: row.updated_at });
        } catch { /* non-critical */ }
        return true;
      } catch (e) {
        this.dirty = true;
        const offline = !this.online() || isNetworkError(e);
        this.set({ status: offline ? 'offline' : 'error', error: offline ? null : (e instanceof Error ? e.message : 'Solo cloud save failed.') });
        return false;
      }
    })();
    try { return await this.pushing; } finally { this.pushing = null; }
  }

  /** Manual "Save to Cloud Now". */
  async saveNow(): Promise<boolean> {
    if (!this.snap.user) return false;
    if (this.snap.conflict) { this.set({ message: 'Choose which Solo save to keep first.' }); return false; }
    this.set({ busy: true });
    this.clearTimer();
    if (this.link?.userId !== this.snap.user.id) this.writeLink({ userId: this.snap.user.id, lastSyncedAt: null, cloudUpdatedAt: null });
    const ok = await this.push();
    this.set({ busy: false, message: ok ? 'Solo cloud save updated.' : this.snap.status === 'offline' ? 'Offline — your Solo save is on this device. Your Solo cloud save will sync when you are back online.' : 'Solo cloud save failed. Your Solo save is still on this device.' });
    return ok;
  }

  /** Manual "Reload from Cloud". */
  async reloadFromCloud(): Promise<boolean> {
    const user = this.snap.user;
    if (!user) return false;
    this.set({ busy: true, error: null });
    try {
      const row = await this.o.backend.fetchSave(user.id);
      if (!row) { this.set({ message: 'No Solo cloud save yet.' }); return false; }
      const state = parseCloudSave(row.save_data, this.now());
      if (!state) { this.set({ error: 'Your Solo cloud save could not be read.' }); return false; }
      this.applyCloud(state, row);
      this.set({ message: 'Solo cloud save loaded.' });
      return true;
    } catch (e) {
      const offline = !this.online() || isNetworkError(e);
      this.set({ status: offline ? 'offline' : 'error', error: 'Could not reach your Solo cloud save. Your Solo save on this device is unchanged.' });
      return false;
    } finally {
      this.set({ busy: false });
    }
  }

  /** Retry after coming back online. */
  onOnline() {
    if (this.snap.user && !this.snap.conflict) {
      if (this.link?.userId !== this.snap.user.id) void this.reconcile(this.snap.user);
      else if (this.dirty || this.snap.status === 'offline') void this.push();
    }
  }

  async signIn(email: string, password: string): Promise<boolean> {
    this.set({ busy: true, error: null, message: null });
    try {
      const res = await this.o.backend.signInWithPassword(email.trim(), password);
      if (res.error || !res.session) {
        this.set({ error: friendlyAuthError(res.error ?? 'Sign-in failed.') });
        return false;
      }
      await this.handleSignedIn(res.session);
      return true;
    } catch (e) {
      this.set({ error: friendlyAuthError(e instanceof Error ? e.message : 'Sign-in failed.') });
      return false;
    } finally {
      this.set({ busy: false });
    }
  }

  /** Returns 'signed-in', 'confirm' (check email) or 'error'. */
  async signUp(email: string, password: string): Promise<'signed-in' | 'confirm' | 'error'> {
    this.set({ busy: true, error: null, message: null, pendingEmail: null });
    try {
      const redirect = this.o.redirectTo ? this.o.redirectTo() : '';
      const res = await this.o.backend.signUp(email.trim(), password, redirect);
      if (res.error) {
        this.set({ error: friendlyAuthError(res.error) });
        return 'error';
      }
      if (res.session) {
        await this.handleSignedIn(res.session);
        return 'signed-in';
      }
      if (res.user) {
        // Supabase returns an obfuscated user with no identities when the email is already registered.
        const identities = res.user.identities;
        if (Array.isArray(identities) && identities.length === 0) {
          this.set({ error: 'An account with this email already exists. Try signing in instead.' });
          return 'error';
        }
        this.set({ pendingEmail: email.trim(), message: 'Check your email to confirm your account, then sign in.' });
        return 'confirm';
      }
      this.set({ error: 'Could not create the account. Please try again.' });
      return 'error';
    } catch (e) {
      this.set({ error: friendlyAuthError(e instanceof Error ? e.message : 'Sign-up failed.') });
      return 'error';
    } finally {
      this.set({ busy: false });
    }
  }

  async signOut(): Promise<void> {
    this.set({ busy: true });
    // Push any unsynced progress before leaving, best effort.
    if (this.snap.user && this.dirty && !this.snap.conflict) { this.clearTimer(); await this.push(); }
    try { await this.o.backend.signOut(); } catch { /* clear locally anyway */ }
    if (this.snap.user) this.handleSignedOut();
    this.set({ busy: false });
  }

  clearMessages() { this.set({ error: null, message: null }); }
}
