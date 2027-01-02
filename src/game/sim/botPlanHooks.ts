import type { GameState } from './types';

/** True when the bot may attack this lord under the existing diplomatic rules. */
export const INVITE_HOOKS: { queue: null | ((s: GameState, bot: string, alliance: string, inviter: string, now: number, source: 'human' | 'ai') => void) } = { queue: null };

export const JOIN_REQUEST_HOOKS: { joined: null | ((s: GameState, owner: string) => void) } = { joined: null };

export const NAP_HOOKS: { current: null | ((s: GameState, botId: string, owner: string) => boolean) } = { current: null };

export const WAR_HOOKS: {
  allianceOf: null | ((s: GameState, lord: string) => string | null);
  forget: null | ((s: GameState, key: string, now: number) => void);
  truce?: null | ((s: GameState, bot: string, targetId: string, now: number) => boolean);
  truceLord?: null | ((s: GameState, bot: string, lord: string, now: number) => boolean);
} = { allianceOf: null, forget: null };
