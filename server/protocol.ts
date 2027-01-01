import { HERO_IDS } from '../src/game/config/heroes';
import type { Delta } from '../src/game/net/stateDelta';
import { validWarAlertIds } from '../src/game/sim/allianceWarAlerts';
import type { GameState } from '../src/game/sim/types';
import type { RankingView } from '../src/game/sim/rankings';
import { allowedPushEndpoint, parsePushSubscription, PUSH_CATEGORIES, type PushCategory, type PushSummary } from '../src/game/sim/pushShared';
import { validReportIds } from '../src/game/sim/reports';
import { parseExpeditionCommand } from '../src/game/sim/expeditionCommand';
import { parseGameAction } from '../src/game/sim/gameAction';
import { isPalacePreviewCommand, PALACE_PREVIEW_DISABLED, type AllianceChatMessage, type PlayerCommand } from '../src/game/sim/multiplayer';

export const MAX_WS_PAYLOAD_BYTES = 16 * 1024;

export type ClientMessage =
  | { type: 'auth'; token: string; lordName?: string; deltas?: boolean }
  | { type: 'command'; id?: string; command: PlayerCommand }
  | { type: 'ping'; t?: number }
  | { type: 'presence'; visible: boolean };

export type ServerMessage =
  | { type: 'welcome'; userId: string; lordName: string; serverTime: number; onlineCount: number }
  | { type: 'delta'; seq: number; base: number; d: Delta; serverTime: number }
  | { type: 'state'; state: GameState; allianceChat: AllianceChatMessage[]; alliances: PublicAllianceSummary[]; onlineCount: number; serverTime: number; push?: PushSummary; rankings?: RankingView }
  | { type: 'ack'; id?: string; ok: boolean; error?: string }
  | { type: 'error'; error: string; code?: string }
  | { type: 'pong'; t?: number; serverTime: number };

export interface PublicAllianceSummary {
  id: string;
  name: string;
  tag: string;
  leaderId: string;
  memberCount: number;
  maxMembers: number;
}

const MARCH_KINDS = new Set(['gather', 'hunt', 'attack', 'scout', 'capture', 'reinforce', 'rally', 'siege']);
const SPEEDUP_TARGETS = new Set(['build', 'train', 'heal', 'research']);

export function validatePlayerCommand(raw: unknown): { ok: true; command: PlayerCommand } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Command must be an object.' };
  }
  const c = raw as Record<string, unknown>;
  if (typeof c.type !== 'string') return { ok: false, error: 'Missing command type.' };
  if (isPalacePreviewCommand(c.type)) return { ok: false, error: PALACE_PREVIEW_DISABLED };

  switch (c.type) {
    case 'upgrade_building':
      if (typeof c.building !== 'string' || !c.building) return { ok: false, error: 'Invalid building.' };
      return { ok: true, command: { type: 'upgrade_building', building: c.building as never } };

    case 'train_troops':
      if (typeof c.unit !== 'string' || !c.unit) return { ok: false, error: 'Invalid unit.' };
      if (typeof c.count !== 'number' || !Number.isInteger(c.count) || c.count <= 0 || c.count > 100_000) {
        return { ok: false, error: 'Invalid troop count.' };
      }
      return { ok: true, command: { type: 'train_troops', unit: c.unit as never, count: c.count } };

    case 'start_research':
      if (typeof c.research !== 'string' || !c.research) return { ok: false, error: 'Invalid research.' };
      return { ok: true, command: { type: 'start_research', research: c.research as never } };

    case 'send_march': {
      if (typeof c.kind !== 'string' || !MARCH_KINDS.has(c.kind)) return { ok: false, error: 'Invalid march kind.' };
      if (typeof c.targetId !== 'string' || !c.targetId || c.targetId.length > 80) return { ok: false, error: 'Invalid targetId.' };
      if (!c.troops || typeof c.troops !== 'object' || Array.isArray(c.troops)) return { ok: false, error: 'Invalid troops.' };
      const troops: Record<string, number> = {};
      for (const [k, v] of Object.entries(c.troops as Record<string, unknown>)) {
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 1_000_000) {
          return { ok: false, error: 'Invalid troop quantity.' };
        }
        if (v > 0) troops[k] = v;
      }
      if (c.heroId !== undefined && c.heroId !== null && (typeof c.heroId !== 'string' || !(HERO_IDS as readonly string[]).includes(c.heroId))) return { ok: false, error: 'Invalid hero.' };
      const heroId = c.heroId ?? null;
      return {
        ok: true,
        command: { type: 'send_march', kind: c.kind as never, targetId: c.targetId, troops: troops as never, heroId: heroId as never },
      };
    }

    case 'start_expedition':
      return parseExpeditionCommand(c);

    case 'send_scout':
      if (typeof c.targetId !== 'string' || !c.targetId.trim() || c.targetId.length > 80) return { ok: false, error: 'Invalid targetId.' };
      if (c.count !== undefined && (typeof c.count !== 'number' || !Number.isSafeInteger(c.count) || c.count <= 0 || c.count > 10_000)) return { ok: false, error: 'Invalid scout count.' };
      if (Object.keys(c).some((k) => k !== 'type' && k !== 'targetId' && k !== 'count')) return { ok: false, error: 'Unexpected scout fields.' };
      return { ok: true, command: c.count === undefined ? { type: 'send_scout', targetId: c.targetId } : { type: 'send_scout', targetId: c.targetId, count: c.count } };

    case 'share_scout_report':
      if (typeof c.reportId !== 'string' || !c.reportId.trim() || c.reportId.length > 80) return { ok: false, error: 'Invalid report id.' };
      if (Object.keys(c).some((k) => k !== 'type' && k !== 'reportId')) return { ok: false, error: 'Only a report id can be shared.' };
      return { ok: true, command: { type: 'share_scout_report', reportId: c.reportId } };

    case 'push_subscribe': {
      const subscription = parsePushSubscription(c.subscription);
      if (!subscription) return { ok: false, error: 'Invalid or unsupported push subscription.' };
      return { ok: true, command: { type: 'push_subscribe', subscription } };
    }
    case 'push_unsubscribe':
      if (!allowedPushEndpoint(c.endpoint)) return { ok: false, error: 'Invalid push subscription.' };
      return { ok: true, command: { type: 'push_unsubscribe', endpoint: c.endpoint } };
    case 'push_preferences':
      if (typeof c.category !== 'string' || !(PUSH_CATEGORIES as string[]).includes(c.category) || typeof c.enabled !== 'boolean') {
        return { ok: false, error: 'Invalid notification preference.' };
      }
      return { ok: true, command: { type: 'push_preferences', category: c.category as PushCategory, enabled: c.enabled } };
    case 'push_unsubscribe_all':
      return { ok: true, command: { type: 'push_unsubscribe_all' } };
    case 'push_test':
      return { ok: true, command: { type: 'push_test' } };

    case 'recall_march':
      if (typeof c.marchId !== 'string' || !c.marchId || c.marchId.length > 80) return { ok: false, error: 'Invalid marchId.' };
      return { ok: true, command: { type: 'recall_march', marchId: c.marchId } };

    case 'mark_war_alerts_read':
      if (!validWarAlertIds(c.alertIds)) return { ok: false, error: 'Invalid alliance alert ids.' };
      return { ok: true, command: { type: 'mark_war_alerts_read', alertIds: [...c.alertIds] } };
    case 'mark_reports_seen':
      if (!validReportIds(c.reportIds)) return { ok: false, error: 'Invalid report ids.' };
      return { ok: true, command: { type: 'mark_reports_seen', reportIds: [...c.reportIds] } };

    case 'heal_wounded':
      return { ok: true, command: { type: 'heal_wounded' } };

    case 'claim_quest':
      if (typeof c.questId !== 'string' || !c.questId || c.questId.length > 80) return { ok: false, error: 'Invalid questId.' };
      return { ok: true, command: { type: 'claim_quest', questId: c.questId } };

    case 'claim_chapter_objective':
      if (typeof c.objectiveId !== 'string' || !c.objectiveId || c.objectiveId.length > 80) return { ok: false, error: 'Invalid objectiveId.' };
      return { ok: true, command: { type: 'claim_chapter_objective', objectiveId: c.objectiveId } };

    case 'claim_chapter_chest':
      if (typeof c.chapter !== 'number' || !Number.isInteger(c.chapter) || c.chapter < 1 || c.chapter > 100) {
        return { ok: false, error: 'Invalid chapter.' };
      }
      return { ok: true, command: { type: 'claim_chapter_chest', chapter: c.chapter } };

    case 'use_speedup':
      if (typeof c.target !== 'string' || !SPEEDUP_TARGETS.has(c.target)) return { ok: false, error: 'Invalid speedup target.' };
      if (typeof c.minutes !== 'number' || !Number.isFinite(c.minutes) || c.minutes <= 0 || c.minutes > 1440) {
        return { ok: false, error: 'Invalid speedup minutes.' };
      }
      return { ok: true, command: { type: 'use_speedup', target: c.target as never, minutes: c.minutes } };

    case 'unlock_hero':
      if (typeof c.heroId !== 'string' || !c.heroId) return { ok: false, error: 'Invalid heroId.' };
      return { ok: true, command: { type: 'unlock_hero', heroId: c.heroId as never } };

    case 'rename_lord':
      if (typeof c.name !== 'string' || c.name.length > 64) return { ok: false, error: 'Invalid lord name.' };
      return { ok: true, command: { type: 'rename_lord', name: c.name } };

    case 'create_alliance': {
      const name = typeof c.name === 'string' ? c.name.slice(0, 40) : undefined;
      const tag = typeof c.tag === 'string' ? c.tag.slice(0, 8) : undefined;
      return { ok: true, command: { type: 'create_alliance', name, tag } };
    }

    case 'join_alliance':
      if (typeof c.allianceId !== 'string' || !c.allianceId || c.allianceId.length > 80) return { ok: false, error: 'Invalid allianceId.' };
      return { ok: true, command: { type: 'join_alliance', allianceId: c.allianceId } };

    case 'leave_alliance':
      return { ok: true, command: { type: 'leave_alliance' } };

    case 'send_alliance_chat':
      if (typeof c.text !== 'string' || c.text.length > 500) return { ok: false, error: 'Invalid chat message.' };
      return { ok: true, command: { type: 'send_alliance_chat', text: c.text } };

    case 'game_action': {
      const parsed = parseGameAction(c);
      return parsed.ok ? { ok: true, command: parsed.command } : { ok: false, error: parsed.error };
    }
    default:
      return { ok: false, error: 'Unknown command type.' };
  }
}

export function parseClientMessage(rawText: string): { ok: true; message: ClientMessage } | { ok: false; error: string } {
  if (typeof rawText !== 'string' || rawText.length > MAX_WS_PAYLOAD_BYTES) {
    return { ok: false, error: 'Message too large.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Malformed JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Message must be a JSON object.' };
  }
  const m = parsed as Record<string, unknown>;
  if (m.type === 'presence') {
    if (typeof m.visible !== 'boolean') return { ok: false, error: 'Invalid presence.' };
    return { ok: true, message: { type: 'presence', visible: m.visible } };
  }
  if (m.type === 'ping') {
    const t = typeof m.t === 'number' && Number.isFinite(m.t) ? m.t : undefined;
    return { ok: true, message: { type: 'ping', t } };
  }
  if (m.type === 'auth') {
    if (typeof m.token !== 'string' || !m.token.trim() || m.token.length > 4096) {
      return { ok: false, error: 'Missing or invalid auth token.' };
    }
    const lordName = typeof m.lordName === 'string' ? m.lordName.slice(0, 40) : undefined;
    if (m.deltas === true) return { ok: true, message: { type: 'auth', token: m.token.trim(), lordName, deltas: true } };
    return { ok: true, message: { type: 'auth', token: m.token.trim(), lordName } };
  }
  if (m.type === 'command') {
    const id = typeof m.id === 'string' ? m.id.slice(0, 64) : undefined;
    const v = validatePlayerCommand(m.command);
    if (!v.ok) return { ok: false, error: v.error };
    return { ok: true, message: { type: 'command', id, command: v.command } };
  }
  return { ok: false, error: 'Unknown message type.' };
}
