import type { GameState, Report } from './types';

/**
 * Unread-report tracking for the Reports nav badge.
 * `reportsSeenIds` holds the ids of reports the player has viewed. Saves made before this field
 * existed are migrated by treating every report already present as seen, so old reports are not
 * suddenly flagged unread (reports that arrive during the offline catch-up afterwards are new).
 */
export function migrateReportsSeen(s: GameState): void {
  sortReports(s.reports);
  if (!Array.isArray(s.reportsSeenIds)) s.reportsSeenIds = s.reports.map((r) => r.id);
}

export function unreadReports(s: GameState): Report[] {
  if (!Array.isArray(s.reportsSeenIds)) return [];
  const seen = new Set(s.reportsSeenIds);
  return s.reports.filter((r) => !seen.has(r.id));
}

export function unreadReportCount(s: GameState): number {
  return unreadReports(s).length;
}

/** Mark every current report as read. Returns true if anything changed. */
export function markReportsSeen(s: GameState): boolean {
  const ids = s.reports.map((r) => r.id);
  const prev = s.reportsSeenIds;
  if (Array.isArray(prev) && prev.length === ids.length && prev.every((id, i) => id === ids[i])) return false;
  s.reportsSeenIds = ids;
  return true;
}

/** Validate the report ids sent by a multiplayer client when marking reports as seen. */
export function validReportIds(ids: unknown): ids is string[] {
  return Array.isArray(ids) && ids.length <= 100 &&
    ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 80);
}

/** Keep reports newest first, including reports that older saves appended to the end. */
export function sortReports(list: Report[] | undefined): void {
  if (!Array.isArray(list) || list.length < 2) return;
  const key = (r: Report) => /^r[0-9a-z]+$/.test(r.id) ? parseInt(r.id.slice(1), 36) : -1;
  list.sort((a, b) => {
    const t = (b.at ?? 0) - (a.at ?? 0);
    if (t) return t;
    const x = key(a), y = key(b);
    return x >= 0 && y >= 0 ? y - x : 0;
  });
}
