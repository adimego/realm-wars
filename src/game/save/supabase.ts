import { createClient } from '@supabase/supabase-js';
import { browserStorage } from './browserStorage';

/**
 * Realm Wars Supabase project (public frontend config).
 * Only the PUBLISHABLE key belongs here — never a service_role or secret key.
 * VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY override these at build time.
 */
export const DEFAULT_SUPABASE_URL = 'https://vwehtgqpwijfhaxfyini.supabase.co';
export const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_BI-Ltv0xO6dkodyc5aOkeQ_nHiwTCqL';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
export const SUPABASE_URL: string = env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
export const SUPABASE_PUBLISHABLE_KEY: string = env.VITE_SUPABASE_PUBLISHABLE_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY;

export const CLOUD_TABLE = 'game_saves';

export interface CloudUser { id: string; email: string | null; identities?: unknown[] }
export interface CloudSession { user: CloudUser; accessToken?: string }

export interface CloudSaveRow {
  user_id: string;
  save_data: unknown;
  save_version: number;
  castle_level: number;
  lord_name: string;
  created_at?: string;
  updated_at?: string;
}

export type CloudSaveUpsert = Pick<CloudSaveRow, 'user_id' | 'save_data' | 'save_version' | 'castle_level' | 'lord_name'>;

export interface AuthResult {
  user: CloudUser | null;
  session: CloudSession | null;
  error: string | null;
}

/** Minimal surface of supabase-js the game uses, so tests can inject a mock. */
export interface CloudBackend {
  signUp(email: string, password: string, emailRedirectTo: string): Promise<AuthResult>;
  signInWithPassword(email: string, password: string): Promise<AuthResult>;
  signOut(): Promise<{ error: string | null }>;
  getSession(): Promise<CloudSession | null>;
  getConnectionSession?(): Promise<CloudSession | null>;
  refreshSession?(): Promise<CloudSession | null>;
  onAuthStateChange(cb: (event: string, session: CloudSession | null) => void): () => void;
  /** Returns the row, null when none exists. Throws on network / permission errors. */
  fetchSave(userId: string): Promise<CloudSaveRow | null>;
  /** Upserts the row (onConflict user_id). Throws on network / permission errors. */
  upsertSave(row: CloudSaveUpsert): Promise<void>;
}

type AnyClient = ReturnType<typeof createClient>;

function toUser(u: { id: string; email?: string | null } | null | undefined): CloudUser | null {
  return u ? { id: u.id, email: u.email ?? null } : null;
}
function toSession(s: { user: { id: string; email?: string | null }; access_token?: string } | null | undefined): CloudSession | null {
  const user = toUser(s?.user);
  return user ? { user, accessToken: s?.access_token } : null;
}

export function wrapSupabaseClient(client: AnyClient): CloudBackend {
  return {
    async signUp(email, password, emailRedirectTo) {
      const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo } });
      return { user: data?.user ? { ...toUser(data.user)!, identities: (data.user as { identities?: unknown[] }).identities } as CloudUser : null, session: toSession(data?.session), error: error ? error.message : null };
    },
    async signInWithPassword(email, password) {
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      return { user: data?.user ? { ...toUser(data.user)!, identities: (data.user as { identities?: unknown[] }).identities } as CloudUser : null, session: toSession(data?.session), error: error ? error.message : null };
    },
    async signOut() {
      const { error } = await client.auth.signOut();
      return { error: error ? error.message : null };
    },
    async getSession() {
      const { data } = await client.auth.getSession();
      return toSession(data?.session);
    },
    async getConnectionSession() {
      const { data, error } = await client.auth.getSession();
      if (error && !data?.session) throw error;
      return toSession(data?.session);
    },
    async refreshSession() {
      const { data, error } = await client.auth.refreshSession();
      if (error && !data?.session) {
        const status = (error as { status?: number }).status;
        if (!status || status >= 500 || status === 429) throw error;
        return null;
      }
      return toSession(data?.session);
    },
    onAuthStateChange(cb) {
      const { data } = client.auth.onAuthStateChange((event, session) => cb(event, toSession(session)));
      return () => data.subscription.unsubscribe();
    },
    async fetchSave(userId) {
      const { data, error } = await client
        .from(CLOUD_TABLE)
        .select('user_id, save_data, save_version, castle_level, lord_name, created_at, updated_at')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as CloudSaveRow | null) ?? null;
    },
    async upsertSave(row) {
      const { error } = await client.from(CLOUD_TABLE).upsert(row as never, { onConflict: 'user_id' });
      if (error) throw new Error(error.message);
    },
  };
}

let cached: CloudBackend | null = null;

/** Lazily create the shared browser client (session persisted in localStorage, auto-refreshed). */
export function getCloudBackend(): CloudBackend {
  if (!cached) {
    cached = wrapSupabaseClient(createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, ...(typeof window !== 'undefined' ? { storage: browserStorage() } : {}) },
    }));
  }
  return cached;
}

/** Where confirmation emails should send the player back to (GitHub Pages base path included). */
export function emailRedirectUrl(): string {
  if (typeof window === 'undefined') return '';
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return window.location.origin + base;
}
