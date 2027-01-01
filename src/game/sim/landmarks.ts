// Kingdom landmarks: capturable Shrines, Sanctums and the Sovereign Citadel, plus the realm-wide buffs they grant.
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import { holdingAllianceKey, allianceKeyOf } from './kingdom';
import { MAP_W, MAP_H, ZONE_W, ZONE_H, footprintOnBlocked, minSpacing, MAP_EDGE_MARGIN, type MapPlaceKind } from '../config/world';
import { UNIT_IDS, UNITS, type UnitId } from '../config/units';
import type { GameState, Landmark, LandmarkKey, LandmarkTier, Troops } from './types';

export interface LandmarkBuffs {
  /** Gathering speed. */
  gather: number;
  /** Resource production. */
  production: number;
  /** Construction speed. */
  build: number;
  /** Gear forge gold cost reduction. */
  forgeDiscount: number;
  /** Troop training speed. */
  train: number;
  /** Academy research speed. */
  research: number;
  armyAttack: number;
  armyDefense: number;
  /** Defense when defending your own castle. */
  garrisonDefense: number;
  hunt: number;
  march: number;
}

export interface LandmarkDef {
  key: LandmarkKey;
  id: string;
  name: string;
  tier: LandmarkTier;
  icon: string;
  buffText: string;
  buffs: Partial<LandmarkBuffs>;
  /** Preferred spot (deterministic fallback search finds the nearest open ground). */
  px: number;
  py: number;
  /** Region the landmark belongs in (distance band from the centre + quadrant / side). */
  region: (x: number, y: number) => boolean;
}

/** Elliptical distance from the map centre (edge midpoints = 1), used only to keep landmarks spread out. */
const centreDist = (x: number, y: number) => Math.hypot((x - MAP_W / 2) / (MAP_W / 2), (y - MAP_H / 2) / (MAP_H / 2));
/** Shrines sit in the middle band of the map, one per quadrant. */
const midBand = (x: number, y: number) => { const d = centreDist(x, y); return d >= 0.34 && d < 0.66; };
/** Sanctums and the Sovereign Citadel sit toward the centre. */
const nearCentre = (x: number, y: number) => centreDist(x, y) < 0.34;

const noBuffs = (): LandmarkBuffs => ({ gather: 0, production: 0, build: 0, forgeDiscount: 0, train: 0, research: 0, armyAttack: 0, armyDefense: 0, garrisonDefense: 0, hunt: 0, march: 0 });

export const LANDMARK_DEFS: LandmarkDef[] = [
  { key: 'harvest', id: 'lm_harvest', name: 'Shrine of Harvest', tier: 'shrine', icon: '🌾', buffText: '+12% Gathering Speed & Resource Production', buffs: { gather: 0.12, production: 0.12 }, px: 560, py: 520, region: (x, y) => midBand(x, y) && x < MAP_W / 2 && y < MAP_H / 2 },
  { key: 'forge', id: 'lm_forge', name: 'Shrine of the Forge', tier: 'shrine', icon: '🔨', buffText: '+10% Construction Speed & −8% Gear Forge Gold Cost', buffs: { build: 0.10, forgeDiscount: 0.08 }, px: 1840, py: 520, region: (x, y) => midBand(x, y) && x >= MAP_W / 2 && y < MAP_H / 2 },
  { key: 'valor', id: 'lm_valor', name: 'Shrine of Valor', tier: 'shrine', icon: '🛡️', buffText: '+10% Troop Training Speed', buffs: { train: 0.10 }, px: 900, py: 1340, region: (x, y) => midBand(x, y) && x < MAP_W / 2 && y >= MAP_H / 2 },
  { key: 'wisdom', id: 'lm_wisdom', name: 'Shrine of Wisdom', tier: 'shrine', icon: '📖', buffText: '+12% Academy Research Speed', buffs: { research: 0.12 }, px: 1560, py: 1120, region: (x, y) => midBand(x, y) && x >= MAP_W / 2 && y >= MAP_H / 2 },
  { key: 'iron', id: 'lm_iron', name: 'Bastion of Iron', tier: 'sanctum', icon: '🏰', buffText: '+10% Army Defense & Garrison Defense', buffs: { armyDefense: 0.10, garrisonDefense: 0.10 }, px: 1000, py: 960, region: (x, y) => nearCentre(x, y) && x < MAP_W / 2 },
  { key: 'fury', id: 'lm_fury', name: 'Sanctum of Fury', tier: 'sanctum', icon: '🔥', buffText: '+10% Army Attack & Hunt Power', buffs: { armyAttack: 0.10, hunt: 0.10 }, px: 1420, py: 940, region: (x, y) => nearCentre(x, y) && x >= MAP_W / 2 },
  { key: 'citadel', id: 'lm_citadel', name: 'The Grand Palace', tier: 'citadel', icon: '👑', buffText: '+20% All Combat Stats, +20% Resource Production, +15% Construction / Research / Training Speed, +15% March Speed, plus the weekly Monarch Chest', buffs: { armyAttack: 0.20, armyDefense: 0.20, garrisonDefense: 0.20, hunt: 0.20, march: 0.15, production: 0.20, build: 0.15, research: 0.15, train: 0.15 }, px: 1200, py: 900, region: (x, y) => nearCentre(x, y) },
  { key: 'march', id: 'lm_march', name: 'Shrine of the March', tier: 'shrine', icon: '🐎', buffText: '+10% March Speed', buffs: { march: 0.10 }, px: 400, py: 900, region: () => true },
  { key: 'plenty', id: 'lm_plenty', name: 'Shrine of Plenty', tier: 'shrine', icon: '🍇', buffText: '+10% Resource Production & Gathering Speed', buffs: { production: 0.10, gather: 0.10 }, px: 2000, py: 900, region: () => true },
];
export const LANDMARK_BY_ID: Record<string, LandmarkDef> = Object.fromEntries(LANDMARK_DEFS.map((d) => [d.id, d]));
export const LANDMARK_TIER_NAMES: Record<LandmarkTier, string> = { shrine: 'Shrine', sanctum: 'Sanctum', citadel: 'Citadel' };

export interface LandmarkTreasuryIncome { wood: number; stone: number; gold: number }

/** Hourly Alliance Treasury income paid by held landmarks (Fortress is 360w/150s/100g). */
export const LANDMARK_TREASURY_INCOME: Record<LandmarkTier, LandmarkTreasuryIncome> = {
  shrine: { wood: 300, stone: 110, gold: 320 },
  sanctum: { wood: 540, stone: 180, gold: 150 },
  citadel: { wood: 880, stone: 350, gold: 300 },
};

export function landmarkTreasuryIncome(lm: Pick<Landmark, 'id'>): LandmarkTreasuryIncome {
  return LANDMARK_TREASURY_INCOME[landmarkDef(lm).tier];
}

/** Neutral garrisons, scaled Shrine < Sanctum < Citadel. */
export const NEUTRAL_GARRISON: Record<LandmarkTier, Troops> = {
  shrine: { militia: 70, archer: 30 },
  sanctum: { militia: 120, spearman: 60, archer: 60, cavalry: 20 },
  citadel: { militia: 220, spearman: 120, archer: 110, cavalry: 60 },
};
/** Local watch that holds an owned landmark whose garrison was recalled. */
export const LOCAL_WATCH: Record<LandmarkTier, Troops> = {
  shrine: { militia: 25, archer: 10 },
  sanctum: { militia: 45, spearman: 20, archer: 20 },
  citadel: { militia: 80, spearman: 45, archer: 40, cavalry: 20 },
};
/** Real minutes between neutral garrison recovery steps. */
export const NEUTRAL_REGEN_MIN = 10;

export const troopCountOf = (t: Troops | undefined): number => (t ? UNIT_IDS.reduce((a, u) => a + (t[u] ?? 0), 0) : 0);
const clone = (t: Troops): Troops => { const o: Troops = {}; for (const u of UNIT_IDS) if ((t[u] ?? 0) > 0) o[u] = t[u]; return o; };

export function landmarkDef(lm: Pick<Landmark, 'id'>): LandmarkDef { return LANDMARK_BY_ID[lm.id] ?? LANDMARK_DEFS[0]; }

export function landmarksOf(s: GameState): Landmark[] { return Array.isArray(s.landmarks) ? s.landmarks : []; }

/** Troops that actually defend the landmark: its garrison, or the holder's local watch if the garrison was recalled. */
export function landmarkDefenders(lm: Landmark): { troops: Troops; watch: boolean } {
  if (troopCountOf(lm.garrison) > 0) return { troops: lm.garrison, watch: false };
  if (lm.owner === null) return { troops: lm.garrison, watch: false };
  return { troops: clone(LOCAL_WATCH[landmarkDef(lm).tier]), watch: true };
}

/** Simple defense power estimate (no research/hero), used for panels and bot decisions. */
export function troopsDefensePower(t: Troops): number {
  let p = 0;
  for (const u of UNIT_IDS) p += (t[u] ?? 0) * UNITS[u].defense;
  return p;
}
export function troopsAttackPower(t: Troops): number {
  let p = 0;
  for (const u of UNIT_IDS) p += (t[u] ?? 0) * UNITS[u].attack;
  return p;
}

// ---------- buffs ----------
/** Set by the kingdom module: alliance key of a lord (palace buffs are shared by the alliance). */
export let palaceAlliance: ((s: GameState, owner: string) => string | null) | null = null;
export function setPalaceAlliance(fn: (s: GameState, owner: string) => string | null) { palaceAlliance = fn; }
let benefitCheck: ((s: GameState, owner: string | null, x: number, y: number, holding?: Landmark) => boolean) | null = null;
export function setLandmarkBenefitCheck(fn: typeof benefitCheck): void { benefitCheck = fn; }
export function landmarkBenefitActive(s: GameState, lm: Landmark): boolean {
  return lm.owner !== null && (!benefitCheck || benefitCheck(s, lm.owner, lm.x, lm.y, lm));
}

export function landmarkBuffs(s: GameState, owner: string): LandmarkBuffs {
  const out = noBuffs();
  for (const lm of landmarksOf(s)) {
    if (lm.id === 'lm_citadel') {
      // The Grand Palace benefits the whole alliance that holds it.
      if (lm.owner === null) continue;
      if (lm.owner !== owner && !(holdingAllianceKey(s, lm) !== null && holdingAllianceKey(s, lm) === allianceKeyOf(s, owner))) continue;
    } else {
      // Landmark buffs are shared by every member of the holding alliance.
      if (lm.owner === null) continue;
      if (lm.owner !== owner && !(holdingAllianceKey(s, lm) !== null && holdingAllianceKey(s, lm) === allianceKeyOf(s, owner))) continue;
    }
    // Buffs apply to the holder and every member of their alliance regardless of territory connection.
    const b = landmarkDef(lm).buffs;
    for (const k of Object.keys(b) as (keyof LandmarkBuffs)[]) out[k] += b[k] ?? 0;
  }
  return out;
}

export function heldLandmarks(s: GameState, owner: string): Landmark[] {
  return landmarksOf(s).filter((lm) => lm.owner === owner);
}

/** Landmarks held by any member of the given alliance key. */
export function heldLandmarksByAlliance(
  s: GameState,
  allianceKey: string,
  keyOf?: (st: GameState, owner: string) => string | null,
): Landmark[] {
  const resolve = keyOf ?? palaceAlliance;
  if (!resolve) return [];
  void resolve;
  return landmarksOf(s).filter((lm) => lm.owner !== null && holdingAllianceKey(s, lm) === allianceKey);
}

/** Hourly Alliance Treasury income contributed by landmarks held by the given alliance key. */
export function landmarkTreasuryIncomePerHour(
  s: GameState,
  allianceKey: string,
  keyOf?: (st: GameState, owner: string) => string | null,
): LandmarkTreasuryIncome {
  const out: LandmarkTreasuryIncome = { wood: 0, stone: 0, gold: 0 };
  for (const lm of heldLandmarksByAlliance(s, allianceKey, keyOf)) {
    if (!landmarkBenefitActive(s, lm)) continue;
    const inc = landmarkTreasuryIncome(lm);
    out.wood += inc.wood;
    out.stone += inc.stone;
    out.gold += inc.gold;
  }
  return out;
}

// ---------- placement ----------
interface Occ { x: number; y: number; kind: MapPlaceKind }

function occupants(s: GameState, skip?: object): Occ[] {
  const out: Occ[] = [];
  for (const t of s.towns) out.push({ x: t.x, y: t.y, kind: 'castle' });
  for (const n of s.nodes) if (n.respawnAt === null) out.push({ x: n.x, y: n.y, kind: 'other' });
  for (const m of s.monsters) if (m.alive) out.push({ x: m.x, y: m.y, kind: 'other' });
  for (const l of landmarksOf(s)) if ((l as object) !== skip) out.push({ x: l.x, y: l.y, kind: 'other' });
  return out;
}

function landmarkFits(x: number, y: number, others: Occ[], spacingScale = 1): boolean {
  const edge = MAP_EDGE_MARGIN.other;
  if (x < edge || y < edge || x > ZONE_W - edge || y > ZONE_H - edge) return false;
  if (footprintOnBlocked(x, y, 'other')) return false;
  for (const o of others) if (Math.hypot(o.x - x, o.y - y) < minSpacing('other', o.kind) * spacingScale) return false;
  return true;
}

let landmarkCandidates: { x: number; y: number }[] | null = null;
function candidates(): { x: number; y: number }[] {
  if (!landmarkCandidates) {
    landmarkCandidates = [];
    const edge = MAP_EDGE_MARGIN.other;
    // Before the kingdom is laid out, landmarks are placed on the original single-zone map.
    for (let y = edge; y <= ZONE_H - edge; y += 20) for (let x = edge; x <= ZONE_W - edge; x += 20) {
      if (!footprintOnBlocked(x, y, 'other')) landmarkCandidates.push({ x, y });
    }
  }
  return landmarkCandidates;
}

/** Nearest open, well-spaced spot to the preferred point; relaxes spacing, then terrain-only, as a last resort. */
const byDistance = new Map<string, { x: number; y: number }[]>();
function candidatesByDistance(def: LandmarkDef): { x: number; y: number }[] {
  let pts = byDistance.get(def.id);
  if (!pts) {
    pts = [...candidates()].sort((a, b) => Math.hypot(a.x - def.px, a.y - def.py) - Math.hypot(b.x - def.px, b.y - def.py));
    byDistance.set(def.id, pts);
  }
  return pts;
}

function spotForLandmark(s: GameState, def: LandmarkDef, current?: Landmark): { x: number; y: number } {
  const others = occupants(s, current);
  if (current && landmarkFits(current.x, current.y, others)) return { x: current.x, y: current.y };
  // Fast path: the preferred spot itself, if it is on the candidate lattice and open.
  if (!current && def.region(def.px, def.py) && landmarkFits(def.px, def.py, others)) return { x: def.px, y: def.py };
  const pts = candidatesByDistance(def);
  const spaced = (p: { x: number; y: number }, scale: number) => {
    for (const o of others) if (Math.hypot(o.x - p.x, o.y - p.y) < minSpacing('other', o.kind) * scale) return false;
    return true;
  };
  // Prefer open ground inside the landmark's own region (its quadrant / side) at full spacing.
  for (const p of pts) if (def.region(p.x, p.y) && spaced(p, 1)) return { x: p.x, y: p.y };
  // If the region has no fully spaced spot, allow slightly reduced spacing inside the region before leaving it.
  for (const p of pts) if (def.region(p.x, p.y) && spaced(p, 0.8)) return { x: p.x, y: p.y };
  // Crowded maps: relax spacing inside the region, then anywhere.
  for (const scale of [0.8, 0.6]) {
    for (const p of pts) {
      if (!def.region(p.x, p.y)) continue;
      let ok = true;
      for (const o of others) if (Math.hypot(o.x - p.x, o.y - p.y) < minSpacing('other', o.kind) * scale) { ok = false; break; }
      if (ok) return { x: p.x, y: p.y };
    }
  }
  for (const scale of [1, 0.8, 0.6]) {
    // Sorted nearest-first, so the first open spot is the nearest.
    for (const p of pts) {
      let ok = true;
      for (const o of others) if (Math.hypot(o.x - p.x, o.y - p.y) < minSpacing('other', o.kind) * scale) { ok = false; break; }
      if (ok) return { x: p.x, y: p.y };
    }
  }
  return { x: def.px, y: def.py };
}

const PLACE_ORDER: Record<LandmarkTier, number> = { citadel: 0, sanctum: 1, shrine: 2 };

function freshLandmark(def: LandmarkDef, x: number, y: number): Landmark {
  const g = clone(NEUTRAL_GARRISON[def.tier]);
  return { id: def.id, key: def.key, x, y, owner: null, garrison: g, neutralMax: clone(g), regenAt: null, capturedAt: null };
}

/**
 * Make sure all 7 landmarks exist on valid open ground. Existing landmarks keep their state and only move
 * if they sit on blocked terrain or overlap another entity. Used for new games and save migration.
 */
export function ensureLandmarks(s: GameState): number {
  // In the 9-zone kingdom the kingdom module owns landmark placement (1 per outer zone + the Grand Palace).
  if (s.kingdom) return 0;
  if (!Array.isArray(s.towns) || !Array.isArray(s.nodes) || !Array.isArray(s.monsters)) return 0;
  if (!Array.isArray(s.landmarks)) s.landmarks = [];
  candidates(); // build the open-ground lattice once
  let changed = 0;
  // Drop unknown / duplicate entries from malformed saves.
  const seen = new Set<string>();
  s.landmarks = s.landmarks.filter((l) => {
    if (!l || !LANDMARK_BY_ID[l.id] || seen.has(l.id)) { changed++; return false; }
    seen.add(l.id);
    return true;
  });
  // Place the Citadel first, then the Sanctums, then the Shrines, so the inner landmarks get the centre.
  const order = [...LANDMARK_DEFS].sort((a, b) => PLACE_ORDER[a.tier] - PLACE_ORDER[b.tier]);
  for (const def of order) {
    let lm = s.landmarks.find((l) => l.id === def.id);
    if (!lm) {
      const spot = spotForLandmark(s, def);
      lm = freshLandmark(def, spot.x, spot.y);
      s.landmarks.push(lm);
      changed++;
      continue;
    }
    lm.key = def.key;
    if (!lm.garrison || typeof lm.garrison !== 'object') lm.garrison = {};
    if (!lm.neutralMax || typeof lm.neutralMax !== 'object') lm.neutralMax = clone(NEUTRAL_GARRISON[def.tier]);
    if (lm.owner === undefined) lm.owner = null;
    if (lm.regenAt === undefined) lm.regenAt = null;
    if (lm.capturedAt === undefined) lm.capturedAt = null;
    const spot = spotForLandmark(s, def, lm);
    if (spot.x !== lm.x || spot.y !== lm.y) {
      lm.x = spot.x; lm.y = spot.y; changed++;
      for (const m of s.marches ?? []) if (m.targetId === lm.id && m.phase !== 'returning') { m.tx = lm.x; m.ty = lm.y; }
    }
  }
  // Stable order: definition order.
  s.landmarks.sort((a, b) => LANDMARK_DEFS.findIndex((d) => d.id === a.id) - LANDMARK_DEFS.findIndex((d) => d.id === b.id));
  return changed;
}

export function migrateLandmarks(s: GameState): number { return ensureLandmarks(s); }

export type { UnitId };
