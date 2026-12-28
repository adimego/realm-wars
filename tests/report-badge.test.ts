import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, type PlayerCommand } from '../src/game/sim/multiplayer';
import { parseClientMessage } from '../server/protocol';
import { describe, it, expect } from 'vitest';
import { newGame } from '../src/game/sim/engine';
import { unreadReports, unreadReportCount, markReportsSeen, migrateReportsSeen } from '../src/game/sim/reports';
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

describe('multiplayer unread report badge', () => {
  it('marks only the requesting player\'s viewed reports as seen and persists across snapshots and reloads', () => {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
    w.players.alice.reports.unshift(
      { id: 'alice2', at: T0, kind: 'info', title: 'Alice 2', lines: [] },
      { id: 'alice1', at: T0, kind: 'info', title: 'Alice 1', lines: [] },
    );
    w.players.bob.reports.unshift({ id: 'bob1', at: T0, kind: 'info', title: 'Bob 1', lines: [] });
    const bobBefore = structuredClone(w.players.bob);
    expect(unreadReportCount(projectStateForPlayer(w, 'alice'))).toBe(2);

    const parsed = parseClientMessage(JSON.stringify({
      type: 'command', id: '1',
      command: { type: 'mark_reports_seen', reportIds: ['alice1', 'bob1'], userId: 'bob' },
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.message.type !== 'command') throw new Error('Expected a command');
    expect(applyPlayerCommand(w, 'alice', parsed.message.command)).toEqual({ ok: true });

    // A report that arrived after the client viewed the page stays unread.
    expect(unreadReports(projectStateForPlayer(w, 'alice')).map((r) => r.id)).toEqual(['alice2']);
    expect(w.players.bob).toEqual(bobBefore);

    expect(applyPlayerCommand(w, 'alice', { type: 'mark_reports_seen', reportIds: ['alice2'] })).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'alice', { type: 'mark_reports_seen', reportIds: ['alice2'] })).toEqual({ ok: true });
    expect(unreadReportCount(projectStateForPlayer(w, 'alice'))).toBe(0);

    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(unreadReportCount(projectStateForPlayer(restored, 'alice'))).toBe(0);
    expect(unreadReports(projectStateForPlayer(restored, 'bob')).map((r) => r.id)).toEqual(['bob1']);
    restored.players.alice.reports.unshift({ id: 'alice3', at: T0, kind: 'info', title: 'Alice 3', lines: [] });
    expect(unreadReports(projectStateForPlayer(restored, 'alice')).map((r) => r.id)).toEqual(['alice3']);
  });

  it('rejects invalid mark-read commands and unknown players', () => {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    w.players.alice.reports.unshift({ id: 'alice1', at: T0, kind: 'info', title: 'Alice 1', lines: [] });
    for (const reportIds of [undefined, 'alice1', [1], [''], ['x'.repeat(81)], Array(101).fill('alice1')]) {
      const command = { type: 'mark_reports_seen', reportIds };
      expect(parseClientMessage(JSON.stringify({ type: 'command', command })).ok).toBe(false);
      expect(applyPlayerCommand(w, 'alice', command as unknown as PlayerCommand).ok).toBe(false);
    }
    expect(applyPlayerCommand(w, 'nobody', { type: 'mark_reports_seen', reportIds: ['alice1'] }).ok).toBe(false);
    expect(unreadReportCount(projectStateForPlayer(w, 'alice'))).toBe(1);
  });
});
