// Alliance membership limits. Pure data, imported by both Solo and Multiplayer.

/** Player alliances hold 5 lords from the start, counting the leader. */
export const ALLIANCE_MEMBER_MAX_DEFAULT = 5;
/** Later alliance research may raise a player alliance up to this many lords. */
export const ALLIANCE_MEMBER_MAX_CAP = 10;
/** Bot-run alliances stay at 5 lords. */
export const BOT_ALLIANCE_MEMBER_MAX = 5;

/**
 * Maximum lords in a player alliance, including the leader.
 * state and allianceKey are accepted so a later phase can raise this with alliance research (up to 10).
 * Bot-run alliances should use botAllianceMemberMax instead.
 */
export function allianceMemberMax(_state?: unknown, _allianceKey?: string | null): number {
  return ALLIANCE_MEMBER_MAX_DEFAULT;
}

/** Maximum lords in a bot-run alliance. Always 5. */
export function botAllianceMemberMax(): number {
  return BOT_ALLIANCE_MEMBER_MAX;
}
