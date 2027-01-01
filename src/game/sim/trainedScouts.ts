import { sortReports } from './reports';
// Trained scouts: a cheap Watchtower unit used only for scouting and counter-scouting.
// Pure helpers + training / stationing actions. Must not import engine.ts or scout.ts (they import this module).
import { rlvl } from '../config/research';
import { SCOUT_ATTACK_PER_LEVEL, SCOUT_DEFENSE_PER_LEVEL, SCOUT_STEALTH_DEEP_LEVEL } from '../config/scoutConfig';
export { SCOUT_ATTACK_PER_LEVEL, SCOUT_DEFENSE_PER_LEVEL, SCOUT_STEALTH_DEEP_LEVEL, SCOUT_RESEARCH_MAX } from '../config/scoutConfig';
import type { GameState, Town, Res, Report } from './types';
import type { TerritoryStructure } from './territory';

const MIN = 60_000;

// ---------- numbers ----------
export const SCOUT_COST: Res = { food: 10, wood: 8, stone: 0, gold: 3 };
/** Training time per scout, in game minutes. */
export const SCOUT_TRAIN_MINUTES = 2;
export const SCOUT_FOOD_UPKEEP_PER_HOUR = 0.5;
/** Map units per game minute for a scout party (Light Rider pace). */
export const SCOUT_UNIT_SPEED = 105;
export const SCOUT_MISSION_LIMIT = 3;
/** Defending scouts fight this much harder than attacking scouts, before Watchtower and research. */
export const SCOUT_DEFENDER_EDGE = 1.35;
export const SCOUT_WATCHTOWER_DEFENSE_PER_LEVEL = 0.03;

export const scoutCapacity = (watchtower: number): number => 10 + 6 * Math.max(0, watchtower);
/** Starting stock for existing cities and new ones: small, scaled to the Watchtower. */
export const startingScouts = (watchtower: number): number => Math.min(scoutCapacity(watchtower), 4 + 2 * Math.max(0, watchtower));

export const scoutAttackMult = (level: number) => 1 + SCOUT_ATTACK_PER_LEVEL * Math.max(0, level);
export const scoutDefenseResearchMult = (level: number) => 1 + SCOUT_DEFENSE_PER_LEVEL * Math.max(0, level);
export const scoutWatchtowerDefenseMult = (watchtower: number) => 1 + SCOUT_WATCHTOWER_DEFENSE_PER_LEVEL * Math.max(0, watchtower);

export function scoutTrainCost(count: number): Res {
  return { food: SCOUT_COST.food * count, wood: SCOUT_COST.wood * count, stone: 0, gold: SCOUT_COST.gold * count };
}

export interface ScoutTrainJob { count: number; startedAt: number; endsAt: number; paid: Res }

declare module './types' {
  interface Town {
    /** Trained scouts at home. */
    scouts?: number;
    scoutQueue?: ScoutTrainJob | null;
    /** Set once the starting scout stock was granted. */
    scoutsSeeded?: boolean;
  }
  interface March {
    /** Trained scouts travelling with this march. */
    scouts?: number;
    /** Scouts sent out (for the report). */
    scoutsSent?: number;
    /** Friendly mission: station these scouts at an alliance structure. */
    scoutStation?: boolean;
    /** Scouts lost in the scout battle. */
    scoutsLost?: number;
    /** Bot scouts: the scout battle failed completely. */
    scoutFailed?: boolean;
  }
}

// Structure scout fields live on TerritoryStructure (declared in territory.ts types via intersection here).
export interface StructureScouts { scouts?: number; scoutsBy?: { owner: string; count: number }[] }
export const structureScouts = (st: TerritoryStructure): StructureScouts => st as TerritoryStructure & StructureScouts;

export const homeScouts = (t: Town | undefined): number => Math.max(0, Math.floor(t?.scouts ?? 0));

/** Give a city its starting scouts once. */
export function seedTownScouts(t: Town): boolean {
  if (t.scoutsSeeded) return false;
  t.scouts = homeScouts(t) + startingScouts(t.buildings?.watchtower ?? 0);
  t.scoutsSeeded = true;
  return true;
}

export function migrateTrainedScouts(s: GameState): number {
  let n = 0;
  for (const t of s.towns ?? []) if (seedTownScouts(t)) n++;
  return n;
}

// ---------- battle ----------
export interface ScoutBattleInput {
  sent: number;
  defenders: number;
  defenderWatchtower: number;
  attackLevel: number;
  defenseLevel: number;
}
export interface ScoutBattleResult { survivors: number; lost: number; defenderLost: number; defenderLeft: number; survivalShare: number }

/** Deterministic scout skirmish. Losses on each side are proportional to the other side's strength share. */
export function scoutBattle(i: ScoutBattleInput): ScoutBattleResult {
  const sent = Math.max(0, Math.floor(i.sent));
  const defenders = Math.max(0, Math.floor(i.defenders));
  if (sent <= 0) return { survivors: 0, lost: 0, defenderLost: 0, defenderLeft: defenders, survivalShare: 0 };
  if (defenders <= 0) return { survivors: sent, lost: 0, defenderLost: 0, defenderLeft: 0, survivalShare: 1 };
  const A = sent * scoutAttackMult(i.attackLevel);
  const D = defenders * SCOUT_DEFENDER_EDGE * scoutWatchtowerDefenseMult(i.defenderWatchtower) * scoutDefenseResearchMult(i.defenseLevel);
  const lost = Math.min(sent, Math.round(sent * D / (A + D)));
  const defenderLost = Math.min(defenders, Math.round(defenders * A / (A + D)));
  const survivors = sent - lost;
  return { survivors, lost, defenderLost, defenderLeft: defenders - defenderLost, survivalShare: survivors / sent };
}

/** Intel tier earned by the share of attacking scouts that survived; -1 means no report. */
export function scoutSurvivalTier(share: number, survivors: number): number {
  if (survivors <= 0) return -1;
  if (share < 0.25) return 0;
  if (share < 0.45) return 1;
  if (share < 0.65) return 2;
  if (share < 0.8) return 3;
  if (share < 0.95) return 4;
  return 5;
}

export const SCOUT_TIER_THRESHOLDS: { tier: number; label: string }[] = [
  { tier: 0, label: 'any survivors' },
  { tier: 1, label: '25% survived' },
  { tier: 2, label: '45% survived' },
  { tier: 3, label: '65% survived' },
  { tier: 4, label: '80% survived' },
  { tier: 5, label: '95% survived' },
];

// ---------- warnings ----------
export type ScoutWarningDetail = 'named' | 'unknown' | 'vague';
/** How much a successful scout reveals to its target. A failed attempt always names the attacker. */
export function scoutWarningDetail(targetWatchtower: number, attackerKnownLevel: number, stealth: number, failed: boolean): ScoutWarningDetail {
  if (failed) return 'named';
  if (stealth >= SCOUT_STEALTH_DEEP_LEVEL) return 'vague';
  if (stealth >= 1) return 'unknown';
  return targetWatchtower >= attackerKnownLevel ? 'named' : 'unknown';
}

export function scoutWarningLine(detail: ScoutWarningDetail, scouterName: string, failed: boolean, place = 'castle'): string {
  if (failed) return 'Scouts from ' + scouterName + ' tried to scout your ' + place + ', and your defenders caught them all.';
  if (detail === 'vague') return 'Your watchers noticed unusual movement near your ' + place + '.';
  if (detail === 'named') return 'Your ' + place + ' was scouted by ' + scouterName + '.';
  return 'Your ' + place + ' was scouted by an unknown scout.';
}

// ---------- training ----------
function townOfOwner(s: GameState, owner: string): Town | undefined { return s.towns.find((t) => t.owner === owner); }

export function scoutTrainTimeMs(s: GameState, count: number): number {
  return Math.max(1000, ((SCOUT_TRAIN_MINUTES * count) / Math.max(0.01, s.speed)) * MIN);
}

export function scoutTrainBlock(s: GameState, owner: string, count: number): string | null {
  const t = townOfOwner(s, owner);
  if (!t) return 'No town.';
  if ((t.buildings.watchtower ?? 0) < 1) return 'Build the Watchtower to train scouts.';
  if (!Number.isSafeInteger(count) || count <= 0) return 'Choose a quantity.';
  if (t.scoutQueue) return 'The Watchtower is already training scouts.';
  const cap = scoutCapacity(t.buildings.watchtower ?? 0);
  const queued = homeScouts(t);
  if (queued + count > cap) return 'Your Watchtower can support ' + cap + ' scouts. Upgrade it to train more.';
  const c = scoutTrainCost(count);
  if (t.resources.food < c.food || t.resources.wood < c.wood || t.resources.gold < c.gold) return 'Not enough resources.';
  return null;
}

export function trainScouts(s: GameState, owner: string, count: number, now: number): string | null {
  now = Math.max(now, s.lastTick);
  count = Math.floor(count);
  const why = scoutTrainBlock(s, owner, count);
  if (why) return why;
  const t = townOfOwner(s, owner)!;
  const c = scoutTrainCost(count);
  t.resources.food -= c.food; t.resources.wood -= c.wood; t.resources.gold -= c.gold;
  t.scoutQueue = { count, startedAt: now, endsAt: now + scoutTrainTimeMs(s, count), paid: c };
  return null;
}

export function cancelScoutTraining(s: GameState, owner: string): string | null {
  const t = townOfOwner(s, owner);
  if (!t?.scoutQueue) return 'No scout training in progress.';
  const c = t.scoutQueue.paid;
  t.resources.food += Math.floor(c.food / 2); t.resources.wood += Math.floor(c.wood / 2); t.resources.gold += Math.floor(c.gold / 2);
  t.scoutQueue = null;
  return null;
}

/** Finish scout training whose time has come. */
export function completeScoutTraining(t: Town, now: number): void {
  const j = t.scoutQueue;
  if (!j || j.endsAt > now) return;
  t.scouts = homeScouts(t) + j.count;
  t.scoutQueue = null;
}

export function scoutTrainingEnd(t: Town): number | null { return t.scoutQueue ? t.scoutQueue.endsAt : null; }

export function scoutUpkeep(t: Town): number {
  let n = homeScouts(t);
  return n * SCOUT_FOOD_UPKEEP_PER_HOUR;
}

export const scoutResearchLevel = (t: Town | undefined, id: 'scoutAttack' | 'scoutDefense' | 'scoutStealth') => rlvl(t?.research, id as never);

export function pushReport(s: GameState, r: Report): void {
  s.reports.unshift(r);
  if (s.reports.length > 80) { sortReports(s.reports); s.reports.length = 80; }
}
