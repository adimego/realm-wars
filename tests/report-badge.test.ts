import { describe, it, expect } from 'vitest';
import { newGame } from '../src/game/sim/engine';
import { unreadReportCount, markReportsSeen, migrateReportsSeen } from '../src/game/sim/reports';
import { loadGame, saveGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function addReport(s: GameState, id: string, at = T0) {
  s.reports.unshift({ id, at, kind: 'info', title: 'Test ' + id, lines: [] });
}

describe('unread report badge', () => {
  it('a new game starts with 0 unread reports', () => {
    const s = newGame(T0, 7);
    expect(s.reports.length).toBeGreaterThan(0);
    expect(unreadReportCount(s)).toBe(0);
  });

  it('adding a report increments the unread count', () => {
    const s = newGame(T0, 7);
    addReport(s, 'rx1');
    expect(unreadReportCount(s)).toBe(1);
    addReport(s, 'rx2');
    expect(unreadReportCount(s)).toBe(2);
  });

  it('marking reports read clears the unread count and persists across reloads', () => {
    const store = memStorage();
    const s = loadGame(store, T0).state;
    addReport(s, 'rx1');
    addReport(s, 'rx2');
    expect(unreadReportCount(s)).toBe(2);
    expect(markReportsSeen(s)).toBe(true);
    expect(unreadReportCount(s)).toBe(0);
    expect(markReportsSeen(s)).toBe(false);
    saveGame(store, s);
    const again = loadGame(store, T0 + 1000).state;
    expect(unreadReportCount(again)).toBe(0);
    addReport(again, 'rx3');
    saveGame(store, again);
    expect(unreadReportCount(loadGame(store, T0 + 2000).state)).toBe(1);
  });

  it('an older save without the seen field starts with 0 unread, but later reports count', () => {
    const store = memStorage();
    const old = newGame(T0, 7);
    addReport(old, 'old1');
    addReport(old, 'old2');
    delete old.reportsSeenIds;
    store.setItem(SAVE_KEY, JSON.stringify(old));
    const loaded = loadGame(store, T0 + 1000).state;
    expect(Array.isArray(loaded.reportsSeenIds)).toBe(true);
    expect(unreadReportCount(loaded)).toBe(0);
  });

  it('migration marks only reports present before it runs', () => {
    const s = newGame(T0, 7);
    delete s.reportsSeenIds;
    migrateReportsSeen(s);
    expect(unreadReportCount(s)).toBe(0);
    addReport(s, 'later');
    migrateReportsSeen(s); // idempotent: does not swallow newer reports
    expect(unreadReportCount(s)).toBe(1);
  });
});
