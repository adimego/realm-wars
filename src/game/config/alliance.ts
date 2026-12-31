// Alliance membership limits. Pure data, imported by both Solo and Multiplayer.
import { allianceMemberCapBonus, allianceResearchLevelsFromState } from './allianceResearch';

/** Player alliances hold 5 lords from the start, counting the leader. */
export const ALLIANCE_MEMBER_MAX_DEFAULT = 5;
/** Alliance Roster research raises a player alliance up to this many lords. */
export const ALLIANCE_MEMBER_MAX_CAP = 10;
/** Bot-run alliances stay at 5 lords. */
export const BOT_ALLIANCE_MEMBER_MAX = 5;

/**
 * Maximum lords in a player alliance, including the leader.
 * Scales from 5 up to 10 via the Alliance Roster (`member_capacity`) alliance research.
 * Accepts either a GameState or a MultiplayerWorld.
 * Bot-run alliances should use botAllianceMemberMax instead.
 */
export function allianceMemberMax(state?: unknown, allianceKey?: string | null): number {
  if (!state) return ALLIANCE_MEMBER_MAX_DEFAULT;
  const levels = allianceResearchLevelsFromState(state, allianceKey);
  const bonus = allianceMemberCapBonus(levels);
  return Math.min(ALLIANCE_MEMBER_MAX_CAP, ALLIANCE_MEMBER_MAX_DEFAULT + bonus);
}

/** Maximum lords in a bot-run alliance. Always 5. */
export function botAllianceMemberMax(): number {
  return BOT_ALLIANCE_MEMBER_MAX;
}
