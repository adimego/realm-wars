import { useEffect, useState } from 'react';
import type { MpSnapshot } from '../game/net/mpClient';

export function RecoveryNotice({ text, retry }: { text: string; retry: () => void }) {
  return (
    <div className="recovery-notice" role="status" aria-live="polite">
      <span>{text}</span>
      <button type="button" className="btn small gold" onClick={retry}>Retry</button>
    </div>
  );
}

export function ConnectionNotice({ snap, retry }: { snap: MpSnapshot | null; retry: () => void }) {
  const status = snap?.status;
  const lost = !!status && status !== 'connected' && status !== 'idle';
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!lost) { setVisible(false); return; }
    const timer = setTimeout(() => setVisible(true), 1500);
    return () => clearTimeout(timer);
  }, [lost]);
  if (!lost || (!visible && status !== 'error')) return null;
  return <RecoveryNotice text={status === 'error' ? (snap?.error || 'Connection lost.') : 'Reconnecting…'} retry={retry} />;
}
