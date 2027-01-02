import type { BuildingId } from '../config/buildings';
import type { UnitId } from '../config/units';
import type { HeroId, GearSlot, ResearchId } from '../config/heroes';
import type { Personality } from '../config/ai';
import type { NodeKind } from '../config/world';
import type { UnitClass } from '../config/units';
import type { AllianceState, MarchAllianceRole } from './allianceTypes';

export interface Point { x: number; y: number }
export interface Res { food: number; wood: number; stone: number; gold: number }
export type Troops = Partial<Record<UnitId, number>>;

export type OwnerId = string; // 'player' or bot id

export interface BuildJob { building: BuildingId; toLevel: number; startedAt: number; endsAt: number; paid?: Res; queued?: boolean }
export interface QueuedTrainJob { unit: UnitId; count: number; paid?: Res }
export interface QueuedResearchJob { research: ResearchId; toLevel: number; paid?: Res }
export interface TrainJob { unit: UnitId; count: number; startedAt: number; endsAt: number; paid?: Res }
export interface HealJob { troops: Troops; startedAt: number; endsAt: number }
export interface ResearchJob { research: ResearchId; toLevel: number; startedAt: number; endsAt: number; paid?: Res }

export interface Town {
  id: string;
  owner: OwnerId;
  name: string;
  x: number;
  y: number;
  buildings: Record<BuildingId, number>;
  resources: Res;
  troops: Troops;
  wounded: Troops;
  buildQueue: BuildJob[];
  trainQueue: TrainJob[];
  healQueue: HealJob[];
  researchQueue: ResearchJob[];
  research: Partial<Record<ResearchId, number>>;
  /** Siege currently underway against this town, if any. */
  siegeId: string | null;
  /** 1+1 queues: the single "Next up" job waiting behind the active one (building / training / research). */
  buildNext?: BuildJob | null;
  trainNext?: QueuedTrainJob | null;
  researchNext?: QueuedResearchJob | null;
  /** Troop tiers grandfathered for saves made before the every-5-levels tier gates (units this town could already train). */
  grandfatheredUnits?: UnitId[];
  /** When this castle last relocated (absent if it never relocated). */
  lastRelocatedAt?: number;
  /** Multiplayer projection only: true when this castle belongs to a real (human) player. Never stored. */
  isHuman?: boolean;
}

/** SECRET bot mind. Never expose to the UI. */
export interface BotMind {
  id: string;
  personality: Personality;
  /** Local wall-clock hours [0..24). */
  sleepStart: number;
  sleepEnd: number;
  wakeOnAlert: number;
  nextLoginAt: number;
  groggyWakeAt: number | null;
  pendingAlerts: string[];
  lastActionAt: number;
  /** SECRET scouting memory and war plans; absent in older saves. */
  war?: BotWarMemory;
}

export interface BotIntel {
  targetId: string;
  owner: string;
  x: number;
  y: number;
  at: number;
  tier: number;
  troops: Troops;
  defenseBonus: number;
  research?: Partial<Record<ResearchId, number>>;
  classDefense?: Partial<Record<UnitClass, number>>;
  t5?: number;
  rallyDefense: number;
  loot?: number;
}

export interface BotWarMemory {
  intel: BotIntel[];
  avoid: { targetId: string; until: number }[];
  pending?: { marchId: string; targetId: string; purpose: 'raid' | 'rally' | 'join'; rallyId?: string; decideAt?: number };
  revenge?: { targetId: string; until: number };
  /** Failed trained-scout attempts per target (never shown). */
  scoutFails?: Record<string, number>;
}

export interface Hero {
  id: HeroId;
  unlocked: boolean;
  level: number;
  xp: number;
  /** Equipped rarity tier per slot: 0 = empty, 1 = Common ... 5 = Legendary. Older saves only had weapon/armor/boots. */
  gear: Record<GearSlot, number>;
  medals: number;
  /** Skill levels by skill id (1-5). Absent in saves made before hero skills. */
  skills?: Record<string, number>;
}

/** An unequipped gear piece in the player's gear bag. */
export interface GearItem { id: string; slot: GearSlot; tier: number }

/**
 * A rival bot lord's hero. Public progression only (name, level, skills, gear) — never any part of the secret BotMind.
 */
export interface BotHero {
  owner: string;
  name: string;
  /** Which hero archetype's skills this rival hero uses. */
  archetype: HeroId;
  level: number;
  skills: Record<string, number>;
  gear: Record<GearSlot, number>;
  /** Bot actions counted toward the next organic hero improvement. */
  progress: number;
}

export interface Node {
  id: string;
  kind: NodeKind;
  tier: number;
  x: number;
  y: number;
  amount: number;
  maxAmount: number;
  gathererMarchId: string | null;
  respawnAt: number | null;
}

export interface Monster {
  id: string;
  kind: string;
  name: string;
  art: string;
  level: number;
  boss: boolean;
  /** Monster tier 1-3 (absent in saves made before the tiered roster). */
  tier?: 1 | 2 | 3;
  /** Times this monster has been defeated (used for Named Apex Boss first-kill rewards). */
  kills?: number;
  x: number;
  y: number;
  power: number;
  alive: boolean;
  respawnAt: number | null;
  /** When this living monster next wanders off to a new spot on the map (absent in saves made before roaming). */
  roamAt?: number;
}

export type MarchKind = 'gather' | 'hunt' | 'attack' | 'siege' | 'reinforce' | 'scout' | 'capture';
export type MarchPhase = 'outbound' | 'gathering' | 'returning' | 'besieging';

export interface March {
  id: string;
  owner: OwnerId;
  kind: MarchKind;
  phase: MarchPhase;
  fromTownId: string;
  targetId: string;
  targetType: 'node' | 'monster' | 'town' | 'landmark' | 'gate' | 'tower' | 'dock' | 'territory';
  sx: number; sy: number; // start
  tx: number; ty: number; // end
  /** Terrain-valid, gate-routed polyline waypoints from (sx,sy) to (tx,ty). */
  path?: Point[];
  departAt: number;
  arriveAt: number;
  troops: Troops;
  heroId: HeroId | null;
  cargo: Res;
  gatherStartAt: number | null;
  gatherDoneAt: number | null;
  /** For return legs, where the march is heading home. */
  label: string;
  /** Alliance purpose of this march (absent for ordinary marches). */
  allianceRole?: MarchAllianceRole;
  /** Rally this march belongs to (ally joining, or the combined rally march). */
  rallyId?: string;
  /** Multiplayer scout: the target castle moved after this march departed. */
  scoutTargetMoved?: boolean;
  /** Allied contingents carried by a combined rally march. */
  rallyAllies?: { owner: string; troops: Troops }[];
}

export interface Siege {
  id: string;
  attacker: OwnerId;
  attackerMarchId: string;
  targetTownId: string;
  startedAt: number;
  endsAt: number;
  troops: Troops;
  heroId: HeroId | null;
  relief: { owner: OwnerId; troops: Troops }[];
  alertedAt: number;
  /** Allied contingents that joined a rally which turned into this siege (returned when it ends). */
  rallyAllies?: { owner: OwnerId; troops: Troops }[];
}

/** Per-unit casualty row of a battle report breakdown. */
export interface BattleCasualtyRow { unit: UnitId; sent: number; survived: number; wounded: number; lost: number }

/** A hero's public contribution to a battle (name, level, skill and gear bonus %). */
export interface BattleHeroImpact {
  side: 'attacker' | 'defender';
  name: string;
  level: number;
  /** Combat skill bonus contributed, in percent (e.g. 9 = +9%). */
  skillPct: number;
  /** Gear bonus contributed, in percent. */
  gearPct: number;
  /** Hero level / base hero bonus, in percent. */
  basePct: number;
  /** True for the player's own hero. */
  mine: boolean;
}

/** Structured breakdown of a battle, hunt, siege, landmark fight or rally (absent in older reports). */
export interface BattleDetail {
  version: 1;
  battle: 'hunt' | 'attack' | 'siege' | 'sally' | 'landmark' | 'rally';
  attackerName: string;
  defenderName: string;
  attackerPower: number;
  defenderPower: number;
  /** Which side the player fought on. */
  playerSide: 'attacker' | 'defender';
  attackerTroops: Troops;
  defenderTroops: Troops;
  counters: {
    /** Army counter advantage of each side, in percent. */
    attackerPct: number;
    defenderPct: number;
    text: string;
    tone: 'good' | 'bad' | 'neutral';
  };
  heroes: BattleHeroImpact[];
  defense: {
    wallsLevel: number;
    wallsPct: number;
    watchtowerLevel: number;
    watchtowerPct: number;
    researchPct: number;
    /** Allied / stationed reinforcement troops defending (Embassy garrison or relief). */
    alliedTroops: number;
    /** Home garrison hero defense bonus, in percent. */
    garrisonHeroPct: number;
    landmarkAttackPct: number;
    landmarkDefensePct: number;
    /** Landmark fortification bonus for the defenders, in percent. */
    landmarkFortPct: number;
    /** Wall durability after siege damage in this battle (absent when no siege engines hit and the wall was intact). */
    wall?: { kind: string; label: string; damage: number; before: number; after: number; max: number; breached: boolean };
  };
  attackerCasualties: BattleCasualtyRow[];
  defenderCasualties: BattleCasualtyRow[];
  notes: string[];
  loot?: Res;
}

export interface Report {
  id: string;
  at: number;
  kind: 'hunt' | 'battle' | 'gather' | 'siege' | 'info' | 'scout';
  title: string;
  lines: string[];
  win?: boolean;
  /** Detailed battle breakdown (absent in reports saved before battle polish). */
  battleDetail?: BattleDetail;
  /** Alliance structure this defense report concerns. */
  structureId?: string;
  /** Multiplayer: alliance this scout report was last shared with. */
  sharedToAlliance?: string;
}

export interface Speedup { minutes: number; count: number }

export interface Quest {
  id: string;
  title: string;
  desc: string;
  goal: number;
  progress: number;
  claimed: boolean;
  rewardSpeedupMin: number;
  reward: Partial<Res>;
  track: 'upgrade' | 'train' | 'gather' | 'hunt' | 'research' | 'hero';
}

export interface TutorialState {
  active: boolean;
  step: number;
  completed: boolean;
  rewardClaimed: boolean;
  /** True when started from the menu's Replay Tutorial (enables fallback Next buttons). */
  replay: boolean;
  /** Progress markers captured when the current step began, so only NEW actions advance it. */
  markBuild: number;
  markTrain: number;
  markGather: number;
  markHunt: number;
  /** Barracks level when the current step began (step 1 asks to build it when it was 0). */
  markBarracks: number;
}

/** The player's own hunt victories, which drive how monster levels scale on the world map. */
export interface HuntProgress {
  totalKills: number;
  killsByLevel: Record<number, number>;
  highestDefeatedLevel: number;
}

/** Player city features tied to the extra city buildings (absent in older saves). */
export interface CityFeatures {
  /** When each of the 3 Tavern bounties becomes available again (real ms). */
  bountyReadyAt: number[];
  /** Retired Marketplace daily conversion timer; removed during save migration. */
  freeTradeAt?: number;
  /** Retired data retained only for reading older saves; ignored by the game. */
  embassyAid?: { build?: string; research?: string; train?: string };
  /** Highest Hero Stage Trial cleared (0-5). */
  trialsCleared: number;
  /** When each trial stage was last won (for the daily repeat reward). */
  trialDailyAt: number[];
}

export type LandmarkKey = 'harvest' | 'forge' | 'valor' | 'wisdom' | 'iron' | 'fury' | 'citadel' | 'march' | 'plenty';
export type LandmarkTier = 'shrine' | 'sanctum' | 'citadel';

/** A capturable neutral landmark (Shrine, Sanctum or the Sovereign Citadel). */
export interface Landmark {
  id: string;
  key: LandmarkKey;
  x: number;
  y: number;
  /** null = Neutral; otherwise 'player' or a bot id. The lord whose troops garrison it. */
  owner: string | null;
  /** Alliance (or solo lord) the capture attached to; see allianceHoldings.ts. */
  allianceHolder?: string | null;
  /** Troops stationed by the holder (or the Neutral Garrison while neutral). */
  garrison: Troops;
  /** Neutral garrison at full strength (regen target while neutral). */
  neutralMax: Troops;
  /** When a weakened neutral garrison next recovers some troops. */
  regenAt: number | null;
  capturedAt: number | null;
  /** Rival-held garrisons stay hidden until the player scouts them. */
  scouted?: boolean;
}

import type { KingdomState } from './kingdom';
import type { TradeState } from './trade';

export interface GameState {
  /** Shared online realm: solo-only debug controls are disabled. */
  multiplayer?: boolean;
  /** Multiplayer projection only: the viewer's shared player alliance. Never stored. */
  mpAllianceId?: string | null;
  /** Multiplayer projection only: whether the viewer leads their shared player alliance. Never stored. */
  mpIsAllianceLeader?: boolean;
  /** Multiplayer projection only: the viewer's stable castle id. Never stored. */
  mpTownId?: string;
  /** 9-zone kingdom: gates, Palace Watch-Towers, rival AI alliances and the Grand Palace event (absent in older saves). */
  kingdom?: KingdomState;
  /** Player Marketplace and alliance-owned Docks (absent in older saves). */
  trade?: TradeState;
  /** AI alliance, diplomacy, allied garrisons and rallies (absent in saves made before alliances). */
  alliance?: AllianceState;
  /** Capturable landmarks (absent in saves made before kingdom landmarks). */
  landmarks?: Landmark[];
  /** Set once the research tree migration ran (older saves are migrated on load). */
  researchTreeV2?: boolean;
  /** Set once the progression & economy overhaul migration ran. */
  overhaulV1?: boolean;
  /** City building features (absent in saves made before the 8 extra buildings). */
  city?: CityFeatures;
  version: 1;
  /** Player hunt victories (absent in saves made before hunt-scaled monster spawning). */
  huntProgress?: HuntProgress;
  tutorial: TutorialState;
  seed: number;
  rngState: number;
  createdAt: number;
  lastTick: number;
  speed: number;
  nextId: number;
  towns: Town[];
  bots: BotMind[];
  /** SECRET limits on bot scouting and repeated bot attacks. Never projected to clients. */
  botCastleLimits?: { targetId: string; scoutAt?: number; attackAt?: number }[];
  /** SECRET recent conflicts used to decide diplomatic offers. Never projected to clients. */
  diplomaticConflicts?: { attacker: string; defender: string; at: number; sundaySiege?: boolean }[];
  heroes: Hero[];
  energy: number;
  energyUpdatedAt: number;
  nodes: Node[];
  monsters: Monster[];
  marches: March[];
  sieges: Siege[];
  reports: Report[];
  /** Ids of reports the player has already viewed on the Reports screen (unread badge tracking). */
  reportsSeenIds?: string[];
  speedups: number; // total speedup minutes in inventory
  materials: number;
  medals: number;
  /** Unequipped gear pieces (absent in older saves). */
  gearBag?: GearItem[];
  /** Rival bot lords' heroes (absent in older saves). */
  botHeroes?: BotHero[];
  quests: Quest[];
  stats: { hunts: number; gathers: number; upgrades: number; trained: number; researched: number };
}
