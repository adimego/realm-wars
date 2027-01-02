import { useState, useSyncExternalStore, type FormEvent } from 'react';
import type { CloudSaveManager, CloudSnapshot, SyncStatus } from '../game/save/cloudSave';

export function useCloudSnapshot(manager: CloudSaveManager): CloudSnapshot {
  return useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getSnapshot);
}

function fmtTime(t: number | null): string {
  if (!t) return '—';
  const d = new Date(t);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function syncLabel(s: CloudSnapshot): string {
  switch (s.status) {
    case 'saving': return 'Saving Solo game to cloud…';
    case 'saved': return 'Solo cloud save synced ' + fmtTime(s.lastSyncedAt);
    case 'offline': return 'Offline — Solo save on this device';
    case 'error': return 'Solo cloud sync problem — saved on this device';
    default: return s.lastSyncedAt ? 'Solo cloud save synced ' + fmtTime(s.lastSyncedAt) : 'Solo cloud save not synced yet';
  }
}

function syncIcon(status: SyncStatus, conflict: boolean): string {
  if (conflict) return '⚠️';
  if (status === 'saving') return '⏳';
  if (status === 'offline') return '📴';
  if (status === 'error') return '⚠️';
  if (status === 'saved') return '☁️✓';
  return '☁️';
}

/** Top-bar pill: "Sign In" when signed out, a compact cloud status when signed in. */
export function AccountButton({ manager, open }: { manager: CloudSaveManager; open: () => void }) {
  const s = useCloudSnapshot(manager);
  if (!s.user) {
    return (
      <button type="button" className="iconbtn account-btn" onClick={open} title="Sign in to sync your Solo save across phone & desktop" aria-label="Sign In">
        <span aria-hidden="true">👤</span><span className="account-btn-label"> Sign In</span>
      </button>
    );
  }
  const label = s.conflict ? 'Choose save' : syncLabel(s);
  return (
    <button type="button" className={'iconbtn account-btn signed-in status-' + s.status + (s.conflict ? ' conflict' : '')} onClick={open} title={'Account · ' + label} aria-label={'Account, ' + label}>
      <span aria-hidden="true">{syncIcon(s.status, !!s.conflict)}</span>
    </button>
  );
}

function SaveCard({ title, icon, lordName, castleLevel, savedAt }: { title: string; icon: string; lordName: string; castleLevel: number; savedAt: number | null }) {
  return (
    <div className="account-save-card">
      <div className="account-save-title">{icon} {title}</div>
      <div><b>{lordName}</b></div>
      <div>Castle Lv {castleLevel}</div>
      <div className="muted">Saved {fmtTime(savedAt)}</div>
    </div>
  );
}

export function AccountModal({ manager, close, localSummary }: {
  manager: CloudSaveManager;
  close: () => void;
  localSummary: () => { lordName: string; castleLevel: number; savedAt: number | null };
}) {
  const s = useCloudSnapshot(manager);
  const [tab, setTab] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const validate = (): string | null => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Enter a valid email address.';
    if (!password) return 'Enter your password.';
    if (tab === 'signup' && password.length < 6) return 'Password must be at least 6 characters.';
    if (tab === 'signup' && password !== confirmPw) return 'Passwords do not match.';
    return null;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const err = validate();
    setLocalError(err);
    if (err) return;
    if (tab === 'signin') await manager.signIn(email, password);
    else {
      const r = await manager.signUp(email, password);
      if (r === 'confirm') { setTab('signin'); setPassword(''); setConfirmPw(''); }
    }
    setPassword('');
    setConfirmPw('');
  };

  const local = localSummary();

  return (
    <div className="panel-back account-back" onClick={close}>
      <div className="panel account-panel" role="dialog" aria-modal="true" aria-label="Account" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2>{s.user ? '☁️ Account & Solo Cloud Save' : '👤 Account'}</h2>
          <button className="close" onClick={close} aria-label="Close">✕</button>
        </div>
        <div className="panel-body account-body">
          {s.conflict && s.user && (
            <div className="account-conflict" role="alert">
              <h3>Which Solo save do you want to keep?</h3>
              <p>Your Solo save on this device and your Solo cloud save are different. Choose one to keep and replace the other.</p>
              <p>This only affects your Solo kingdom. Your Multiplayer lord is saved on the server and isn't affected.</p>
              <div className="account-save-cards">
                <SaveCard title="Solo save on this device" icon="📱" {...s.conflict.local} />
                <SaveCard title="Solo cloud save" icon="☁️" {...s.conflict.cloud} />
              </div>
              <div className="row account-actions">
                <button className="btn gold" disabled={s.busy} onClick={() => void manager.chooseCloud()}>Use Cloud Save</button>
                <button className="btn blue" disabled={s.busy} onClick={() => void manager.chooseLocal()}>Use Device Save</button>
              </div>
            </div>
          )}

          {!s.user ? (
            <>
              <div className="account-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={tab === 'signin'} className={'tab' + (tab === 'signin' ? ' active' : '')} onClick={() => { setTab('signin'); setLocalError(null); manager.clearMessages(); }}>Sign In</button>
                <button type="button" role="tab" aria-selected={tab === 'signup'} className={'tab' + (tab === 'signup' ? ' active' : '')} onClick={() => { setTab('signup'); setLocalError(null); manager.clearMessages(); }}>Create Account</button>
              </div>
              {s.pendingEmail && <div className="account-note ok" role="status">📬 Check your email to confirm your account, then sign in. ({s.pendingEmail})</div>}
              <form className="account-form" onSubmit={submit} noValidate>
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
                <button type="submit" className="btn gold account-submit" disabled={s.busy}>
                  {s.busy ? 'Please wait…' : tab === 'signin' ? 'Sign In' : 'Create Account'}
                </button>
              </form>
              <p className="muted account-hint">Your Solo save stays on this device. Sign in to keep a Solo cloud save and play across your phone &amp; desktop.</p>
              <p className="muted account-local">Solo save on this device: <b>{local.lordName}</b> · Castle Lv {local.castleLevel}</p>
            </>
          ) : (
            <>
              <div className="account-signed">
                <div className="account-email">Signed in as <b>{s.user.email ?? 'your account'}</b></div>
                <div className={'account-sync status-' + s.status}>{syncIcon(s.status, !!s.conflict)} {syncLabel(s)}</div>
              </div>
              <div className="account-save-cards">
                <SaveCard title="Solo save on this device" icon="📱" {...local} />
                <SaveCard title="Solo cloud save" icon="☁️" lordName={s.cloudInfo?.lordName ?? '—'} castleLevel={s.cloudInfo?.castleLevel ?? 1} savedAt={s.cloudInfo?.savedAt ?? s.lastSyncedAt} />
              </div>
              {s.error && <div className="account-note err" role="alert">{s.error}</div>}
              {s.message && !s.error && <div className="account-note ok" role="status">{s.message}</div>}
              {!s.conflict && (
                <div className="row account-actions">
                  <button className="btn gold" disabled={s.busy} onClick={() => void manager.saveNow()}>Save to Cloud</button>
                  <button className="btn blue" disabled={s.busy} onClick={() => { if (confirm('Replace the Solo save on this device with your Solo cloud save?')) void manager.reloadFromCloud(); }}>Load Cloud Save</button>
                </div>
              )}
              <div className="row account-actions">
                <button className="btn red" disabled={s.busy} onClick={() => void manager.signOut()}>Sign Out</button>
              </div>
              <p className="muted account-hint">Signing out keeps your Solo save on this device. Solo cloud syncing pauses until you sign back in.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
