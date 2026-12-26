// AI Alliances, reinforcements and rallies — shared types.
import type { HeroId } from '../config/heroes';
import type { Res, Troops } from './types';

export type Standing = 'Friendly' | 'Neutral' | 'Hostile';

/** Public diplomatic record with one bot lord. Contains nothing from the secret bot mind. */
export interface DiploRecord {
  botId: string;
  /** 0-100. Friendly >= 60, Hostile < 30, otherwise Neutral. */
  trust: number;
  giftReadyAt: number;
  gifts: number;
}

/** Allied bot troops stationed in the player's Embassy. */
export interface EmbassyGarrison {
  id: string;
  from: string;
  troops: Troops;
  arrivedAt: number;
  leavesAt: number;
}

/** The player's troops stationed to defend an allied castle or allied-held landmark. */
export interface PlayerAid {
  id: string;
  ally: string;
  targetId: string;
  targetType: 'town' | 'landmark';
  troops: Troops;
}

export interface ReinforceCall {
  id: string;
  at: number;
  expiresAt: number;
  /** Allies that have already answered (or declined) this call. */
  handled: string[];
}

export interface RallyJoin {
  owner: string;
  troops: Troops;
  heroId: HeroId | null;
}

export type RallyTargetType = 'town' | 'landmark' | 'monster' | 'gate' | 'tower';

export interface Rally {
  id: string;
  targetId: string;
  targetType: RallyTargetType;
  prepMin: number;
  startedAt: number;
  departsAt: number;
  troops: Troops;
  heroId: HeroId | null;
  joined: RallyJoin[];
  /** Allies that already answered the rally call (joined or declined). */
  handled: string[];
  phase: 'prep' | 'marching';
  marchId: string | null;
}

export interface AllianceAlert {
  id: string;
  at: number;
  targetId: string;
  targetType: 'town' | 'landmark';
  x: number;
  y: number;
  title: string;
  text: string;
}

export interface AllianceState {
  founded: boolean;
  name: string;
  tag: string;
  /** Allied bot ids. */
  members: string[];
  diplo: DiploRecord[];
  embassyGarrison: EmbassyGarrison[];
  playerAid: PlayerAid[];
  reinforceReadyAt: number;
  call: ReinforceCall | null;
  rallies: Rally[];
  alerts: AllianceAlert[];
}

export type MarchAllianceRole = 'embassy' | 'rallyJoin' | 'rally' | 'allyHelp';

export interface RallyContributor { owner: string; name: string; troops: number; share: number }

export type { Res, Troops };
