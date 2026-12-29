import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_WS_PAYLOAD_BYTES } from './protocol';
import { MultiplayerRealmServer } from './handler';
import { SupabaseWorldStore } from './store';
import { pushOptionsFromEnv } from './push';

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY ?? '';
const REALM_STORE_URL = process.env.REALM_STORE_URL ?? '';
const REALM_STORE_KEY = process.env.REALM_STORE_KEY ?? '';
const WORLD_ID = process.env.WORLD_ID ?? 'main';

async function main() {
  const store = new SupabaseWorldStore({
    supabaseUrl: SUPABASE_URL,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY || undefined,
    publishableKey: SUPABASE_PUBLISHABLE_KEY || undefined,
    realmStoreUrl: REALM_STORE_URL || undefined,
    realmStoreKey: REALM_STORE_KEY || undefined,
    worldId: WORLD_ID,
  });
  const realm = await MultiplayerRealmServer.boot({
    store,
    verifier: store,
    worldId: WORLD_ID,
    tickMs: 1000,
    snapshotMs: 60_000,
    log: (msg) => console.log('[realm]', msg),
    push: pushOptionsFromEnv(),
  });

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (url === '/health' || url === '/') {
      const body = JSON.stringify(realm.getHealth());
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(body);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const wss = new WebSocketServer({ server, maxPayload: MAX_WS_PAYLOAD_BYTES });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on('connection', (ws) => {
    alive.set(ws, true);
    ws.on('pong', () => { alive.set(ws, true); });
    realm.handleConnect(ws);

    ws.on('message', (data) => {
      const text = typeof data === 'string' ? data : data.toString('utf8');
      void realm.handleRawMessage(ws, text);
    });

    ws.on('close', () => {
      realm.handleDisconnect(ws);
    });

    ws.on('error', () => {
      realm.handleDisconnect(ws);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        realm.handleDisconnect(ws);
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      try { ws.ping(); } catch { /* ignore */ }
    }
  }, 30_000);

  realm.startLoops();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('[realm] Received', signal, '— saving snapshot and shutting down...');
    clearInterval(heartbeat);
    realm.stopLoops();
    for (const ws of wss.clients) {
      try { ws.close(1001, 'Server restarting'); } catch { /* ignore */ }
    }
    try {
      await realm.saveSnapshot(true);
      console.log('[realm] Final snapshot saved.');
    } catch (err) {
      console.error('[realm] Final snapshot error:', err);
    }
    wss.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.on('SIGINT', () => { void shutdown('SIGINT'); });

  server.listen(PORT, HOST, () => {
    console.log(`[realm] Listening on http://${HOST}:${PORT} (world=${WORLD_ID}, players=${Object.keys(realm.getWorld().players).length})`);
  });
}

main().catch((err) => {
  console.error('[realm] Fatal startup error:', err);
  process.exit(1);
});
