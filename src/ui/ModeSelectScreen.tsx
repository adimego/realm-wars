import { browserStorage } from '../game/save/browserStorage';
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import type { CloudSaveManager } from '../game/save/cloudSave';
import { SAVE_KEY, deserialize } from '../game/save/save';

export const MP_SERVER_URL_KEY = 'realm-wars-mp-server-url';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
export const DEFAULT_MULTIPLAYER_SERVER_URL = 'wss://realm-wars-server.fly.dev';
export const ENV_MULTIPLAYER_SERVER_URL: string = (env.VITE_MULTIPLAYER_SERVER_URL ?? '').trim();

function useCloud(manager: CloudSaveManager) {
  return useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getSnapshot);
}

export interface SoloSummary { lordName: string; castleLevel: number; exists: boolean }

/** Summary of the Solo save on this device, without creating or modifying it. */
export function readSoloSummary(storage: Pick<Storage, 'getItem'>): SoloSummary {
  try {
    const raw = storage.getItem(SAVE_KEY);
    const s = raw ? deserialize(raw) : null;
    const t = s?.towns.find((x) => x.owner === 'player');
    if (s && t) return { lordName: t.name, castleLevel: t.buildings.castle, exists: true };
  } catch { /* storage unavailable */ }
  return { lordName: 'My Castle', castleLevel: 1, exists: false };
}

function AccountSection({ manager }: { manager: CloudSaveManager }) {
  const s = useCloud(manager);
  const [tab, setTab] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  if (s.user) {
    return (
      <section className="mode-card mode-account" aria-label="Account">
        <div className="mode-account-row">
          <div>
            <div className="mode-kicker">Signed in</div>
            <div className="account-email"><b>{s.user.email ?? 'Your account'}</b></div>
            <div className="muted mode-small">Your Solo cloud save syncs while you are signed in.</div>
          </div>
          <button type="button" className="btn small" disabled={s.busy} onClick={() => void manager.signOut()}>Sign Out</button>
        </div>
      </section>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    let err: string | null = null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) err = 'Enter a valid email address.';
    else if (!password) err = 'Enter your password.';
    else if (tab === 'signup' && password.length < 6) err = 'Password must be at least 6 characters.';
    else if (tab === 'signup' && password !== confirmPw) err = 'Passwords do not match.';
    setLocalError(err);
    if (err) return;
    if (tab === 'signin') await manager.signIn(email, password);
    else {
      const r = await manager.signUp(email, password);
      if (r === 'confirm') { setTab('signin'); setConfirmPw(''); }
    }
    setPassword('');
  };

  return (
    <section className="mode-card mode-account" aria-label="Account">
      <div className="account-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'signin'} className={'tab' + (tab === 'signin' ? ' active' : '')} onClick={() => { setTab('signin'); setLocalError(null); manager.clearMessages(); }}>Sign In</button>
        <button type="button" role="tab" aria-selected={tab === 'signup'} className={'tab' + (tab === 'signup' ? ' active' : '')} onClick={() => { setTab('signup'); setLocalError(null); manager.clearMessages(); }}>Create Account</button>
      </div>
      {s.pendingEmail && <div className="account-note ok" role="status">📬 Check your email to confirm your account, then sign in. ({s.pendingEmail})</div>}
      <form className="account-form mode-form" onSubmit={submit} noValidate>
        <label>Email
          <input type="email" name="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </label>
        <label>Password
          <input type="password" name="password" autoComplete={tab === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={tab === 'signup' ? 'At least 6 characters' : 'Your password'} />
        </label>
        {tab === 'signup' && (
          <label>Confirm password
            <input type="password" name="confirm" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
          </label>
        )}
        {(localError || s.error) && <div className="account-note err" role="alert">{localError ?? s.error}</div>}
        <button type="submit" className="btn gold account-submit" disabled={s.busy}>{tab === 'signin' ? 'Sign In' : 'Create Account'}</button>
      </form>
      <p className="muted mode-small">Solo Kingdom can also be played as a guest without signing in — your Solo save stays on this device.</p>
    </section>
  );
}

export function ModeSelectScreen({ manager, enterSolo, enterMultiplayer }: { manager: CloudSaveManager; enterSolo: () => void; enterMultiplayer: (serverUrl: string) => void }) {
  const s = useCloud(manager);
  const [solo] = useState(() => readSoloSummary(browserStorage()));
  const [showServer, setShowServer] = useState(false);
  const [customUrl, setCustomUrl] = useState(() => { try { return localStorage.getItem(MP_SERVER_URL_KEY) ?? ''; } catch { return ''; } });
  const serverUrl = customUrl.trim() || ENV_MULTIPLAYER_SERVER_URL || DEFAULT_MULTIPLAYER_SERVER_URL;
  const cloud = s.cloudInfo;

  const saveUrl = (v: string) => {
    setCustomUrl(v);
    try { if (v.trim()) localStorage.setItem(MP_SERVER_URL_KEY, v.trim()); else localStorage.removeItem(MP_SERVER_URL_KEY); } catch { /* ignore */ }
  };

  return (
    <div className="mode-screen">
      <div className="mode-wrap">
        <header className="mode-hero">
          <div className="mode-crest" aria-hidden="true">⚔️</div>
          <h1>Realm Wars</h1>
          <p>Choose your path, lord.</p>
        </header>

        <AccountSection manager={manager} />

        <div className="mode-cards">
          <section className="mode-card mode-choice" aria-label="Solo Kingdom">
            <div className="mode-choice-icon" aria-hidden="true">🏰</div>
            <h2>Solo Kingdom</h2>
            <p>Your own realm against rival lords. Play as a guest or sign in to sync your Solo cloud save across devices.</p>
            <div className="mode-summary">
              {solo.exists
                ? <>Solo save on this device: <b>{solo.lordName}</b> · Castle Lv {solo.castleLevel}</>
                : <>No Solo save on this device — start a fresh realm.</>}
              {cloud && s.user && <div className="muted mode-small">☁️ Solo cloud save: <b>{cloud.lordName}</b> · Castle Lv {cloud.castleLevel}</div>}
            </div>
            <button type="button" className="btn gold mode-primary" onClick={enterSolo}>Enter Solo Kingdom</button>
          </section>

          <section className="mode-card mode-choice" aria-label="Multiplayer Realm">
            <div className="mode-choice-icon" aria-hidden="true">🌍</div>
            <h2>Multiplayer Realm</h2>
            <p>A shared, persistent online kingdom where many lords live, ally and compete together.</p>
            {!s.user ? (
              <div className="mode-status" role="status">🔒 Sign in to join the Multiplayer Realm.</div>
            ) : !serverUrl ? (
              <div className="mode-status" role="status">🛠️ Persistent server setup coming next — ready to connect once hosted.</div>
            ) : (
              <>
                <div className="mode-summary">🌐 Live server: <span className="mode-url">{serverUrl}</span></div>
                <button type="button" className="btn gold mode-primary" onClick={() => enterMultiplayer(serverUrl)}>Enter Multiplayer Realm</button>
              </>
            )}
            <button type="button" className="mode-link" onClick={() => setShowServer((v) => !v)} aria-expanded={showServer}>Server URL</button>
            {showServer && (
              <label className="mode-server">Custom server URL (testing / self-hosting)
                <input type="url" value={customUrl} onChange={(e) => saveUrl(e.target.value)} placeholder={ENV_MULTIPLAYER_SERVER_URL || DEFAULT_MULTIPLAYER_SERVER_URL} />
              </label>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
