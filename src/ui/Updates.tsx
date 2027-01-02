import { useEffect, useSyncExternalStore } from 'react';
import { PATCH_NOTES, PATCH_NOTE_GROUPS } from '../game/config/patchNotes';

export const UPDATES_VIEWED_KEY = 'realm-wars-updates-viewed';

const listeners = new Set<() => void>();
let memoryId: string | null = null;
let storageFailed = false;

function lastViewed(): string | null {
  if (storageFailed) return memoryId;
  try {
    return window.localStorage.getItem(UPDATES_VIEWED_KEY);
  } catch {
    return memoryId;
  }
}

function hasUnreadUpdates(): boolean {
  return PATCH_NOTES.length > 0 && lastViewed() !== PATCH_NOTES[0].id;
}

export function markUpdatesViewed() {
  const latest = PATCH_NOTES[0];
  if (!latest) return;
  memoryId = latest.id;
  try {
    window.localStorage.setItem(UPDATES_VIEWED_KEY, latest.id);
    storageFailed = false;
  } catch {
    storageFailed = true;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === UPDATES_VIEWED_KEY || e.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function useUnreadUpdates(): boolean {
  return useSyncExternalStore(subscribe, hasUnreadUpdates, () => false);
}

export function UpdatesDot() {
  const unread = useUnreadUpdates();
  if (!unread) return null;
  return <span className="updates-dot" role="img" aria-label="New update" />;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return MONTHS[month - 1] + ' ' + day + ', ' + year;
}

export function Updates() {
  useEffect(() => {
    markUpdatesViewed();
  }, []);

  return (
    <div className="updates-list">
      {PATCH_NOTES.map((release, i) => (
        <details className="updates-release" key={release.id} open={i === 0}>
          <summary>
            <span className="updates-heading">
              <b>{release.name}{release.version ? ' · v' + release.version : ''}</b>
              <span className="updates-meta">
                <time dateTime={release.date}>{formatDate(release.date)}</time>
                {i === 0 && <span className="updates-latest">Latest</span>}
              </span>
            </span>
            <span className="updates-chevron" aria-hidden="true">▾</span>
          </summary>
          <div className="updates-body">
            {release.summary && <p className="updates-summary">{release.summary}</p>}
            {PATCH_NOTE_GROUPS.map((group) => {
              const items = release.notes[group];
              if (!items?.length) return null;
              return (
                <section key={group} className={'updates-group updates-' + group.toLowerCase().replace(/\s+/g, '-')}>
                  <h4>{group}</h4>
                  <ul>{items.map((item, j) => <li key={j}>{item}</li>)}</ul>
                </section>
              );
            })}
          </div>
        </details>
      ))}
    </div>
  );
}
