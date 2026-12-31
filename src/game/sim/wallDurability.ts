import { UNITS, UNIT_IDS, type UnitId } from '../config/units';
import { researchUnitAttackMult } from '../config/research';
import type { GameState, Town, Troops } from './types';
import type { TerritoryStructure } from './territory';
import { landmarkDef } from './landmarks';
import { strongholdById } from './kingdom';

/**
 * Wall durability. Castle Walls and alliance structures (Fortress, Watchposts, Shrines and other landmarks,
 * Docks, gates, Palace Watch-Towers) have a durability pool. Each siege engine in an attacking army deals a
 * fixed amount of wall damage at the start of the battle, so the wall bonus in that same battle is reduced by
 * the damage just dealt, and the damage stays until the wall slowly repairs itself.
 *
 * Damage is stored as "missing durability" plus the time it was last updated, so repairs are computed lazily
 * on read: no per-tick work. Missing fields mean full durability (saves from before this feature).
 */
export interface WallState { wallMissing?: number; wallAt?: number }

const HOUR = 3_600_000;
/** A fully breached wall repairs itself completely in this much real time (linear). */
export const WALL_FULL_REPAIR_MS = 5 * HOUR;
/** Wall damage dealt by one point of siege weight, before tier factor and attacker bonuses. */
export const WALL_DAMAGE_PER_WEIGHT = 16;
/** Tier factor: higher-tier engines hit walls harder per point of siege weight. */
export const SIEGE_TIER_FACTOR: Record<number, number> = { 1: 1, 2: 1.5, 3: 1.5, 4: 1.75, 5: 2 };

declare module './types' {
  interface Town { wallMissing?: number; wallAt?: number }
  interface Landmark { wallMissing?: number; wallAt?: number }
}
declare module './territory' {
  interface TerritoryStructure { wallMissing?: number; wallAt?: number }
}
declare module './kingdom' {
  interface StrongholdLike { wallMissing?: number; wallAt?: number }
}
declare module './trade' {
  interface Dock { wallMissing?: number; wallAt?: number }
}

/** Castle wall durability by Walls level: 600 + 180·L + 30·L². */
export function castleWallDurability(level: number): number {
  const l = Math.max(0, level);
  return 600 + 180 * l + 30 * l * l;
}

export type WallTargetKind = 'town' | 'fortress' | 'watchpost' | 'shrine' | 'sanctum' | 'citadel' | 'gate' | 'dock' | 'tower';

/** Structure durability by type (structures have no levels). */
export const STRUCTURE_DURABILITY: Record<Exclude<WallTargetKind, 'town'>, number> = {
  watchpost: 3960, dock: 3960, gate: 7080, tower: 7080, shrine: 5400, sanctum: 10050, citadel: 19080, fortress: 11160,
};

export interface WallTarget {
  obj: WallState;
  kind: WallTargetKind;
  name: string;
  max: number;
  /** Label of the fortification component that durability scales (for reports). */
  fortLabel: string;
}

export function castleWallTarget(town: Town): WallTarget {
  return { obj: town, kind: 'town', name: town.name, max: castleWallDurability(town.buildings.walls ?? 0), fortLabel: 'Walls' };
}

export function structureWallTarget(st: TerritoryStructure): WallTarget {
  return { obj: st, kind: st.kind, name: st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost', max: STRUCTURE_DURABILITY[st.kind], fortLabel: 'Fortification' };
}

/** Find the wall target for any battle target id (castle town id, structure, landmark, gate, dock, tower). */
export function wallTargetById(s: GameState, id: string): WallTarget | null {
  const town = s.towns.find((t) => t.id === id);
  if (town) return castleWallTarget(town);
  for (const a of s.territory?.alliances ?? []) {
    const st = a.structures.find((x) => x.id === id);
    if (st) return structureWallTarget(st);
  }
  const lm = (s.landmarks ?? []).find((l) => l.id === id);
  if (lm) {
    const tier = landmarkDef(lm).tier as 'shrine' | 'sanctum' | 'citadel';
    return { obj: lm, kind: tier, name: landmarkDef(lm).name, max: STRUCTURE_DURABILITY[tier] ?? STRUCTURE_DURABILITY.shrine, fortLabel: 'Fortification' };
  }
  const sh = strongholdById(s, id);
  if (sh) return { obj: sh.sh, kind: sh.kind, name: sh.sh.name, max: STRUCTURE_DURABILITY[sh.kind], fortLabel: 'Fortification' };
  return null;
}

/** Missing durability right now, after passive repair since the last update. */
export function wallMissingNow(t: WallTarget, now: number): number {
  const missing = t.obj.wallMissing ?? 0;
  if (!(missing > 0)) return 0;
  const at = t.obj.wallAt ?? now;
  const repaired = t.max * Math.max(0, now - at) / WALL_FULL_REPAIR_MS;
  return Math.max(0, Math.min(t.max, missing - repaired));
}

export function wallDurabilityNow(t: WallTarget, now: number): number {
  return Math.max(0, t.max - wallMissingNow(t, now));
}

/** Remaining share of the fortification bonus, 0..1. */
export function wallIntegrity(t: WallTarget, now: number): number {
  return t.max > 0 ? wallDurabilityNow(t, now) / t.max : 1;
}

/** Milliseconds until fully repaired. */
export function wallRepairRemainingMs(t: WallTarget, now: number): number {
  return WALL_FULL_REPAIR_MS * wallMissingNow(t, now) / Math.max(1, t.max);
}

export interface SiegeSource { owner: string; troops: Troops; heroSiege?: number }

/** Wall damage of one siege engine of this type, before attacker bonuses. */
export function engineWallDamage(u: UnitId): number {
  const d = UNITS[u];
  if (d.unitClass !== 'siege' || !(d.siege > 0)) return 0;
  return d.siege * (SIEGE_TIER_FACTOR[d.tier] ?? 1) * WALL_DAMAGE_PER_WEIGHT;
}

/** Attacker multiplier: Siege Workshop +4%/level, Siege Engineering, hero Siege Breaker skill and shield gear. */
export function siegeWallMult(s: GameState, src: SiegeSource): number {
  const town = s.towns.find((t) => t.owner === src.owner);
  const workshop = 0.04 * (town?.buildings.siegeWorkshop ?? 0);
  const research = town ? researchUnitAttackMult(town.research, 'ram') - 1 : 0;
  return Math.max(0, 1 + workshop + research + (src.heroSiege ?? 0));
}

/** Total wall damage of the siege engines in one or more contingents (each engine counts on its own). */
export function siegeWallDamage(s: GameState, sources: SiegeSource[]): number {
  let total = 0;
  for (const src of sources) {
    let base = 0;
    for (const u of UNIT_IDS) { const n = src.troops[u] ?? 0; if (n > 0) base += n * engineWallDamage(u); }
    if (base > 0) total += base * siegeWallMult(s, src);
  }
  return total;
}

export interface WallHit {
  kind: WallTargetKind;
  name: string;
  fortLabel: string;
  max: number;
  /** Durability before this attack (after passive repair). */
  before: number;
  /** Durability after this attack. */
  after: number;
  /** Wall damage dealt by this attack (capped at the durability that was left). */
  damage: number;
  /** Integrity used for this battle's fortification bonus (after the damage). */
  integrity: number;
  breached: boolean;
}

/**
 * Apply the wall damage of an attacking army at the start of a battle.
 * Returns the hit (null when the army has no siege engines and the wall is undamaged, so nothing changes).
 */
export function strikeWall(s: GameState, targetId: string, sources: SiegeSource[], now: number): WallHit | null {
  const t = wallTargetById(s, targetId);
  if (!t) return null;
  const dmg = siegeWallDamage(s, sources);
  const missing = wallMissingNow(t, now);
  if (!(dmg > 0) && !(missing > 0)) return null;
  const before = t.max - missing;
  const dealt = Math.min(before, dmg);
  const after = before - dealt;
  if (dmg > 0) {
    t.obj.wallMissing = t.max - after;
    t.obj.wallAt = now;
  } else if (missing !== (t.obj.wallMissing ?? 0)) {
    // Compact repaired damage so stored values stay current.
    t.obj.wallMissing = missing;
    t.obj.wallAt = now;
  }
  return {
    kind: t.kind, name: t.name, fortLabel: t.fortLabel, max: t.max,
    before: Math.round(before), after: Math.round(after), damage: Math.round(dealt),
    integrity: t.max > 0 ? after / t.max : 1, breached: after <= 0,
  };
}

/** Integrity of a target without changing it (for estimates and panels). */
export function wallIntegrityById(s: GameState, id: string, now: number): number {
  const t = wallTargetById(s, id);
  return t ? wallIntegrity(t, now) : 1;
}

const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');

/** Battle-report lines describing wall damage. */
export function wallHitLines(hit: WallHit | null): string[] {
  if (!hit) return [];
  const what = hit.kind === 'town' ? 'Walls' : 'Fortifications';
  const out: string[] = [];
  if (hit.damage > 0) out.push(`Wall damage dealt: ${fmtN(hit.damage)}.`);
  out.push(`${what} durability: ${fmtN(hit.after)} / ${fmtN(hit.max)}${hit.breached ? ' — breached! The fortification bonus is gone until it is repaired.' : ` (${Math.round(hit.integrity * 100)}%).`}`);
  return out;
}

/** Detail fields for the structured battle report. */
export function wallHitDetail(hit: WallHit | null) {
  if (!hit) return undefined;
  return { kind: hit.kind, label: hit.kind === 'town' ? 'Walls' : 'Fortifications', damage: hit.damage, before: hit.before, after: hit.after, max: hit.max, breached: hit.breached };
}

/**
 * Bots attacking a castle or structure bring every siege engine they have at home (instead of the usual share),
 * so their engines get used where they matter. Only changes the composition of a march they already decided on.
 */
export function bringSiegeEngines(home: Town | undefined, send: Troops): Troops {
  if (!home) return send;
  for (const u of UNIT_IDS) {
    if (UNITS[u].unitClass !== 'siege') continue;
    const have = home.troops[u] ?? 0;
    if (have > (send[u] ?? 0)) send[u] = have;
  }
  return send;
}

/** Existing castles and structures start at full durability (missing fields already mean full; this normalizes bad values). */
export function migrateWallDurability(s: GameState): void {
  const fix = (o: WallState) => {
    if (o.wallMissing !== undefined && !(typeof o.wallMissing === 'number' && o.wallMissing >= 0)) { delete o.wallMissing; delete o.wallAt; }
    if (o.wallAt !== undefined && typeof o.wallAt !== 'number') delete o.wallAt;
  };
  for (const t of s.towns ?? []) fix(t);
  for (const a of s.territory?.alliances ?? []) for (const st of a.structures) fix(st);
  for (const l of s.landmarks ?? []) fix(l);
  const k = s.kingdom as unknown as { gates?: WallState[]; towers?: WallState[] } | undefined;
  for (const g of k?.gates ?? []) fix(g);
  for (const tw of k?.towers ?? []) fix(tw);
  for (const d of s.trade?.docks ?? []) fix(d);
}

// ---------- structure combat bridge (avoids a territory <-> engine import cycle) ----------
let pendingStructureSiege: { owner: string; troops: Troops }[] | null = null;
let lastStructureWallHit: WallHit | null = null;
let pendingStructureNow: number | null = null;
export function setPendingStructureNow(now: number | null): void { pendingStructureNow = now; }
export function structureNow(fallback: number): number { const n = pendingStructureNow; pendingStructureNow = null; return n ?? fallback; }
export function setPendingStructureSiege(list: { owner: string; troops: Troops }[] | null): void { pendingStructureSiege = list; }
export function recordStructureWallHit(h: WallHit | null): void { lastStructureWallHit = h; }
export function takeStructureWallHit(): WallHit | null { const h = lastStructureWallHit; lastStructureWallHit = null; return h; }
/** Siege sources for a structure attack: the leader plus any rally contingents set by the caller. */
export function structureSiegeSources(_s: GameState, attacker: string, atk: Troops, heroSiege: number): SiegeSource[] {
  const allies = pendingStructureSiege;
  pendingStructureSiege = null;
  if (!allies || !allies.length) return [{ owner: attacker, troops: atk, heroSiege }];
  const lead: Troops = { ...atk };
  for (const j of allies) for (const u of UNIT_IDS) if (j.troops[u]) lead[u] = Math.max(0, (lead[u] ?? 0) - j.troops[u]!);
  return [{ owner: attacker, troops: lead, heroSiege }, ...allies.map((j) => ({ owner: j.owner, troops: j.troops }))];
}
