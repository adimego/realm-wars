import { useEffect, useState } from 'react';
import type { CommandResult, PlayerCommand } from '../game/sim/multiplayer';
import { PUSH_MAX_DEVICES, type PushCategory } from '../game/sim/pushShared';
import type { MpSnapshot } from '../game/net/mpClient';
import { VAPID_PUBLIC_KEY } from '../game/config/push';

const STORAGE_KEY = 'realm-wars-push-device';
const CATEGORIES: { id: PushCategory; label: string }[] = [
  { id: 'alliedRallies', label: 'Allied rallies' },
  { id: 'allyAttacks', label: 'Attacks on allies' },
  { id: 'structures', label: 'Attacks on alliance structures' },
  { id: 'attacks', label: 'Attacks on my castle and their results' },
  { id: 'scouting', label: 'When my castle is scouted' },
  { id: 'buildings', label: 'Finished building upgrades' },
];

function readLocal(userId: string | null): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as { userId?: string; endpoint?: string } | null;
    return v && v.userId === userId && typeof v.endpoint === 'string' ? v.endpoint : null;
  } catch { return null; }
}
function writeLocal(userId: string | null, endpoint: string | null): void {
  try {
    if (endpoint && userId) localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, endpoint }));
    else if (readLocal(userId)) localStorage.removeItem(STORAGE_KEY);
  } catch { /* storage unavailable */ }
}

function needsHomeScreen(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const s = key.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - s.length % 4) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register('/realm-wars/sw.js', { scope: '/realm-wars/', updateViaCache: 'none' });
  if (reg.active) return reg;
  const worker = reg.installing ?? reg.waiting;
  if (worker) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Notifications took too long to start. Please try again.')), 8000);
      const check = () => {
        if (worker.state === 'activated') { clearTimeout(timer); resolve(); }
        else if (worker.state === 'redundant') { clearTimeout(timer); reject(new Error('Could not start notifications. Please try again.')); }
      };
      worker.addEventListener('statechange', check);
      check();
    });
  }
  return reg;
}

export function PushNotificationSettings({ snap, send }: {
  snap: MpSnapshot | null;
  send: (command: PlayerCommand) => Promise<CommandResult>;
}) {
  const info = snap?.push;
  const userId = snap?.userId ?? null;
  const [iosInstall] = useState(needsHomeScreen);
  const supported = typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator &&
    'PushManager' in window && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermission>(() => 'Notification' in window ? Notification.permission : 'default');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const devices = info?.devices ?? 0;
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      if (!supported) return;
      try {
        const reg = await navigator.serviceWorker.getRegistration('/realm-wars/');
        const sub = await reg?.pushManager.getSubscription();
        if (cancelled) return;
        const local = readLocal(userId);
        setPermission(Notification.permission);
        setEnabled(Boolean(sub && local === sub.endpoint && devices > 0 && Notification.permission === 'granted'));
      } catch {
        if (!cancelled) setEnabled(false);
      }
    };
    void check();
    return () => { cancelled = true; };
  }, [supported, userId, devices, busy]);

  const enable = () => {
    if (!info?.publicKey || busy) return;
    const publicKey = info.publicKey ?? VAPID_PUBLIC_KEY;
    setBusy(true);
    setMessage('');
    // Request permission directly inside the tap handler (required by Safari).
    let request: Promise<NotificationPermission>;
    try { request = Notification.requestPermission(); }
    catch {
      setBusy(false);
      setMessage('Could not request notification permission.');
      return;
    }
    void (async () => {
      try {
        const result = await request;
        setPermission(result);
        if (result !== 'granted') {
          if (result !== 'denied') setMessage('Notifications remain off.');
          return;
        }
        const reg = await registration();
        const key = decodeKey(publicKey);
        let sub = await reg.pushManager.getSubscription();
        if (sub) {
          const old = sub.options.applicationServerKey;
          const current = old ? new Uint8Array(old) : null;
          if (current && (current.length !== key.length || current.some((v, i) => v !== key[i]))) {
            await sub.unsubscribe();
            sub = null;
          }
        }
        const created = !sub;
        sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        const json = sub.toJSON();
        const res = await send({
          type: 'push_subscribe',
          subscription: { endpoint: sub.endpoint, keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' } },
        });
        if (!res.ok) {
          if (created) await sub.unsubscribe().catch(() => false);
          setMessage(res.error);
          return;
        }
        writeLocal(userId, sub.endpoint);
        setEnabled(true);
        setMessage('Notifications enabled on this device.');
      } catch (e) {
        setMessage(e instanceof Error ? e.message : 'Could not enable notifications.');
      } finally {
        setBusy(false);
      }
    })();
  };

  const disable = async () => {
    setBusy(true);
    setMessage('');
    try {
      const reg = await navigator.serviceWorker.getRegistration('/realm-wars/');
      const sub = await reg?.pushManager.getSubscription();
      const endpoint = sub?.endpoint ?? readLocal(userId);
      if (endpoint) {
        const res = await send({ type: 'push_unsubscribe', endpoint });
        if (!res.ok) { setMessage(res.error); return; }
      }
      await sub?.unsubscribe().catch(() => false);
      writeLocal(userId, null);
      setEnabled(false);
      setMessage('Notifications turned off on this device.');
    } catch {
      setMessage('Could not turn off notifications. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const run = async (command: PlayerCommand, success = '') => {
    setBusy(true);
    setMessage('');
    try {
      const res = await send(command);
      setMessage(res.ok ? success : res.error);
      if (res.ok && command.type === 'push_unsubscribe_all') {
        if (supported) {
          const reg = await navigator.serviceWorker.getRegistration('/realm-wars/');
          const sub = await reg?.pushManager.getSubscription();
          await sub?.unsubscribe().catch(() => false);
        }
        writeLocal(userId, null);
        setEnabled(false);
      }
    } catch {
      setMessage('Could not update notifications. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const connected = snap?.status === 'connected';
  let notice = null;
  if (iosInstall) {
    notice = <p>Notifications on iPhone or iPad require iOS 16.4 or later and the game installed on your Home Screen. Tap <b>Share</b> in Safari, choose <b>Add to Home Screen</b>, then open Realm Wars from your Home Screen and enable notifications here.</p>;
  } else if (!supported) {
    notice = <p className="muted">This browser does not support push notifications. On iPhone or iPad, use iOS 16.4 or later: tap <b>Share</b>, choose <b>Add to Home Screen</b>, and open Realm Wars from your Home Screen.</p>;
  } else if (!info?.enabled || !info.publicKey) {
    notice = <p className="muted">Notifications are currently unavailable on this server.</p>;
  } else if (permission === 'denied') {
    notice = <p>Notifications are blocked. Allow notifications for Realm Wars in your browser or device settings, then reopen Settings.</p>;
  }
  const usable = supported && !iosInstall && Boolean(info?.enabled && info.publicKey) && permission !== 'denied';
  const checked = usable && enabled;

  return (
    <section className="card" style={{ margin: '12px 0', padding: 10 }}>
      <h3 style={{ margin: '0 0 8px' }}>Notifications</h3>
      <button type="button" className={'btn' + (checked ? ' gold' : '')} role="switch" aria-checked={checked}
        style={{ width: '100%' }}
        disabled={!usable || busy || !connected} onClick={() => { if (enabled) void disable(); else enable(); }}>
        {checked ? '🔔 Notifications on this device: On' : '🔕 Notifications on this device: Off'}
      </button>
      {notice}
      {info?.enabled && (
        <>
          <p className="muted">Alerts are sent when you are away from the game. Up to {PUSH_MAX_DEVICES} devices per player ({devices} enabled).</p>
          <div style={{ display: 'grid', gap: 6, margin: '8px 0' }}>
            {CATEGORIES.map((c) => (
              <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={info.preferences[c.id] !== false} disabled={busy || !connected}
                  onChange={(e) => { void run({ type: 'push_preferences', category: c.id, enabled: e.target.checked }); }} />
                {c.label}
              </label>
            ))}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn small" disabled={busy || !connected || !enabled}
              onClick={() => { void run({ type: 'push_test' }, 'Test notification sent.'); }}>Send test notification</button>
            {(devices > 1 || permission === 'denied' && devices > 0) && (
              <button type="button" className="btn small" disabled={busy || !connected}
                onClick={() => { void run({ type: 'push_unsubscribe_all' }, 'Notifications turned off on all devices.'); }}>Turn off on all devices</button>
            )}
          </div>
        </>
      )}
      {message && <p role="status" style={{ margin: '8px 0 0' }}>{message}</p>}
    </section>
  );
}

export function SoloNotificationSettings() {
  return (
    <section className="card" style={{ margin: '12px 0', padding: 10 }}>
      <h3 style={{ margin: '0 0 8px' }}>Notifications</h3>
      <p className="muted" style={{ margin: 0 }}>Solo shows alliance alerts inside the game. Push notifications while the game is closed are available in Multiplayer.</p>
    </section>
  );
}
