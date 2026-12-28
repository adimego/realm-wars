import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  deserializeMultiplayerWorld,
  serializeMultiplayerWorld,
  type MultiplayerWorld,
} from '../src/game/sim/multiplayer';

export interface VerifiedUser {
  userId: string;
  email: string | null;
}

export interface WorldStore {
  loadWorld(): Promise<MultiplayerWorld | null>;
  saveWorld(world: MultiplayerWorld): Promise<void>;
}

export interface TokenVerifier {
  verifyToken(token: string): Promise<VerifiedUser | null>;
}

export const MULTIPLAYER_WORLDS_TABLE = 'multiplayer_worlds';

export interface StoreConfig {
  supabaseUrl: string;
  serviceRoleKey?: string;
  publishableKey?: string;
  realmStoreUrl?: string;
  realmStoreKey?: string;
  worldId?: string;
}

export class SupabaseWorldStore implements WorldStore, TokenVerifier {
  private authClient: SupabaseClient;
  private dbClient: SupabaseClient | null;
  private realmStoreUrl: string | null;
  private realmStoreKey: string | null;
  private worldId: string;

  constructor(cfg: StoreConfig) {
    const supabaseUrl = cfg.supabaseUrl;
    const authKey = cfg.serviceRoleKey || cfg.publishableKey || '';
    if (!supabaseUrl || !authKey) {
      throw new Error('SUPABASE_URL and either SUPABASE_SERVICE_ROLE_KEY or SUPABASE_PUBLISHABLE_KEY are required.');
    }
    this.worldId = cfg.worldId || 'main';
    this.authClient = createClient(supabaseUrl, authKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    if (cfg.serviceRoleKey) {
      this.dbClient = this.authClient;
      this.realmStoreUrl = null;
      this.realmStoreKey = null;
    } else if (cfg.realmStoreUrl && cfg.realmStoreKey) {
      this.dbClient = null;
      this.realmStoreUrl = cfg.realmStoreUrl;
      this.realmStoreKey = cfg.realmStoreKey;
    } else {
      throw new Error('Either SUPABASE_SERVICE_ROLE_KEY or REALM_STORE_URL + REALM_STORE_KEY is required.');
    }
  }

  async verifyToken(token: string): Promise<VerifiedUser | null> {
    try {
      const { data, error } = await this.authClient.auth.getUser(token);
      if (error || !data?.user?.id) return null;
      return { userId: data.user.id, email: data.user.email ?? null };
    } catch {
      return null;
    }
  }

  async loadWorld(): Promise<MultiplayerWorld | null> {
    if (this.dbClient) {
      const { data, error } = await this.dbClient
        .from(MULTIPLAYER_WORLDS_TABLE)
        .select('world')
        .eq('id', this.worldId)
        .maybeSingle();
      if (error) throw new Error('Failed to load multiplayer world: ' + error.message);
      if (!data?.world) return null;
      const raw = typeof data.world === 'string' ? data.world : JSON.stringify(data.world);
      return deserializeMultiplayerWorld(raw);
    }

    const url = new URL(this.realmStoreUrl!);
    url.searchParams.set('id', this.worldId);
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: { 'x-realm-key': this.realmStoreKey! },
    });
    if (!res.ok) throw new Error('Failed to load multiplayer world: HTTP ' + res.status);
    const body = (await res.json()) as { world?: unknown };
    if (!body?.world) return null;
    const raw = typeof body.world === 'string' ? body.world : JSON.stringify(body.world);
    return deserializeMultiplayerWorld(raw);
  }

  async saveWorld(world: MultiplayerWorld): Promise<void> {
    const serialized = serializeMultiplayerWorld(world);
    const payload = JSON.parse(serialized) as unknown;
    if (this.dbClient) {
      const { error } = await this.dbClient
        .from(MULTIPLAYER_WORLDS_TABLE)
        .upsert(
          { id: this.worldId, world: payload, updated_at: new Date().toISOString() },
          { onConflict: 'id' },
        );
      if (error) throw new Error('Failed to save multiplayer world: ' + error.message);
      return;
    }

    const url = new URL(this.realmStoreUrl!);
    url.searchParams.set('id', this.worldId);
    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-realm-key': this.realmStoreKey!,
      },
      body: JSON.stringify({ id: this.worldId, world: payload }),
    });
    if (!res.ok) throw new Error('Failed to save multiplayer world: HTTP ' + res.status);
  }
}
