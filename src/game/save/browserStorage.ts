import type { StorageLike } from './save';

export interface BrowserStorage extends StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStorage(): BrowserStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.has(key) ? data.get(key)! : null,
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
}

let fallback: BrowserStorage | null = null;

/** Private and in-app browsers can deny access to localStorage entirely. */
export function browserStorage(): BrowserStorage {
  if (fallback) return fallback;
  try {
    const storage = window.localStorage;
    storage.getItem('realm-wars-storage-check');
    return storage;
  } catch {
    fallback = memoryStorage();
    return fallback;
  }
}
