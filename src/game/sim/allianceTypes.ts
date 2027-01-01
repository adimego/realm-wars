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

export type RallyTargetType = 'town' | 'landmark' | 'monster' | 'gate' | 'tower' | 'dock' | 'territory';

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
  /** Members appointed as Generals by the alliance leader. */
  generals?: string[];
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
  /** Deeper diplomacy (all absent in saves made before it). */
  pacts?: NapPact[];
  pactProposals?: NapProposal[];
  /** Rival alliance key -> time until which new NAP proposals are refused after a broken pact. */
  napCooldowns?: Record<string, number>;
  diplomacyFeed?: DiplomacyFeedEntry[];
  alliedRallies?: AlliedRally[];
  coalitions?: DefenseCoalition[];
  counterRallies?: CounterRally[];
  /** Internal cadence timers (never shown to the player). */
  botOffers?: { nextAt: number; cooldowns: Record<string, number> };
  diploAiNextAt?: number;
  alliedRallyNextAt?: number;
  counterNextAt?: number;
}

export type MarchAllianceRole = 'embassy' | 'rallyJoin' | 'rally' | 'allyHelp' | 'alliedRallyJoin' | 'alliedRally' | 'counterJoin' | 'counterRally';

export interface RallyContributor { owner: string; name: string; troops: number; share: number }

export type { Res, Troops };

// ---------- deeper diplomacy: NAPs, allied rallies, rival coalitions ----------

/** An active Non-Aggression Pact between the player's alliance and a rival alliance. */
export interface NapPact {
  id: string;
  /** Rival alliance key (AI alliance id or lone lord id). */
  otherKey: string;
  startedAt: number;
  expiresAt: number;
  /** Who offered the pact. */
  by: 'player' | 'ai';
}

export interface NapProposal {
  id: string;
  otherKey: string;
  direction: 'incoming' | 'outgoing';
  createdAt: number;
  expiresAt: number;
  /** True when this renews an already active pact. */
  renew: boolean;
  message: string;
  /** Public in-world reason for a bot-initiated offer. */
  reason?: 'shared_enemy' | 'protection' | 'good_relations' | 'neighbors';
}

export interface DiplomacyFeedEntry {
  id: string;
  at: number;
  kind: 'pact' | 'proposal' | 'rally' | 'coalition' | 'counter';
  text: string;
}

/** A rally led by an allied lord that the player (and other allies) can join. */
export interface AlliedRally {
  id: string;
  leaderId: string;
  targetId: string;
  targetType: RallyTargetType;
  startedAt: number;
  departsAt: number;
  troops: Troops;
  heroId: HeroId | null;
  joined: RallyJoin[];
  handled: string[];
  phase: 'prep' | 'marching';
  marchId: string | null;
}

/** Temporary Defense Coalition of rival AI alliances against a surging alliance. */
export interface DefenseCoalition {
  id: string;
  againstKey: string;
  members: string[];
  formedAt: number;
  expiresAt: number;
  targetId: string;
  targetName: string;
  reason: string;
}

/** A coordinated counter-rally by a coalition member against the surging alliance's holding. */
export interface CounterRally {
  id: string;
  coalitionId: string;
  leaderId: string;
  targetId: string;
  targetType: RallyTargetType;
  startedAt: number;
  departsAt: number;
  troops: Troops;
  heroId: HeroId | null;
  joined: RallyJoin[];
  handled: string[];
  phase: 'prep' | 'marching';
  marchId: string | null;
}
