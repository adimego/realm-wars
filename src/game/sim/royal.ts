import { sortReports } from './reports';
// Monarch Powers & Royal Titles.
// The lord holding the Grand Palace is the Reigning Monarch. The Monarch may grant Royal Titles to
// themselves or allied lords and proclaim kingdom-wide Royal Decrees. Everything is free (no paywalls).
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import type { GameState } from './types';
import { STANDARD_SPEED } from '../config/world';
import { grandPalace, allianceKeyOf, heldBySameAlliance } from './kingdom';

const MIN = 60_000;

export type RoyalTitleId = 'duke' | 'architect' | 'marshal' | 'warden';
export type RoyalDecreeId = 'harvest' | 'mobilization' | 'builders' | 'crown_march';

export interface RoyalBuffs {
  production: number;
  gather: number;
  build: number;
  research: number;
  train: number;
  heal: number;
  march: number;
  armyAttack: number;
  armyDefense: number;
  hunt: number;
}

export interface RoyalTitleDef { id: RoyalTitleId; name: string; icon: string; buffText: string; buffs: Partial<RoyalBuffs> }
export interface RoyalDecreeDef { id: RoyalDecreeId; name: string; icon: string; buffText: string; buffs: Partial<RoyalBuffs> }

export const ROYAL_TITLES: RoyalTitleDef[] = [
  { id: 'duke', name: 'Duke of the Realm', icon: '🛡️', buffText: '+15% Resource Production & +15% Gathering Speed', buffs: { production: 0.15, gather: 0.15 } },
  { id: 'architect', name: 'Royal Architect', icon: '📐', buffText: '+20% Construction & Research Speed', buffs: { build: 0.20, research: 0.20 } },
  { id: 'marshal', name: 'Grand Marshal', icon: '⚔️', buffText: '+12% Combat Attack/Defense & +15% Troop Training Speed', buffs: { armyAttack: 0.12, armyDefense: 0.12, train: 0.15 } },
  { id: 'warden', name: 'Warden of the Roads', icon: '🐎', buffText: '+20% March Speed & +15% Hospital Healing Speed', buffs: { march: 0.20, heal: 0.15 } },
];
export const ROYAL_TITLE_BY_ID: Record<RoyalTitleId, RoyalTitleDef> = Object.fromEntries(ROYAL_TITLES.map((t) => [t.id, t])) as Record<RoyalTitleId, RoyalTitleDef>;

export const ROYAL_DECREES: RoyalDecreeDef[] = [
  { id: 'harvest', name: 'Royal Harvest', icon: '🌾', buffText: '+35% Resource Production & Gathering Speed', buffs: { production: 0.35, gather: 0.35 } },
  { id: 'mobilization', name: 'War Mobilization', icon: '🥁', buffText: '+35% Troop Training & Hospital Healing Speed', buffs: { train: 0.35, heal: 0.35 } },
  { id: 'builders', name: 'Master Builders', icon: '🏗️', buffText: '+35% Construction & Research Speed', buffs: { build: 0.35, research: 0.35 } },
  { id: 'crown_march', name: 'March of the Crown', icon: '👑', buffText: '+25% March Speed & +15% Monster Hunt Damage', buffs: { march: 0.25, hunt: 0.15 } },
];
export const ROYAL_DECREE_BY_ID: Record<RoyalDecreeId, RoyalDecreeDef> = Object.fromEntries(ROYAL_DECREES.map((d) => [d.id, d])) as Record<RoyalDecreeId, RoyalDecreeDef>;

/** Decree duration and cooldown in game hours (at Standard speed 1 game hour = 3 real minutes). */
export const DECREE_DURATION_GAME_HOURS = 4;
export const DECREE_COOLDOWN_GAME_HOURS = 12;
export const HALL_OF_MONARCHS_CAP = 20;

export interface RoyalDecreeState {
  id: RoyalDecreeId;
  by: string;
  startedAt: number;
  endsAt: number;
  /** When the next decree may be proclaimed (startedAt + 12 game hours). */
  cooldownUntil: number;
}

export interface MonarchReign {
  /** Lord id of the monarch. */
  monarch: string;
  name: string;
  allianceTag: string;
  crownedAt: number;
  reignNumber: number;
}

export interface RoyalState {
  /** Grand Palace holder last observed (used to detect handoffs). */
  monarch: string | null;
  titles: Partial<Record<RoyalTitleId, string>>;
  decree: RoyalDecreeState | null;
  reigns: MonarchReign[];
  reignCount: number;
  /** Next time the AI monarch considers using its powers (internal). */
  aiNextAt?: number;
}

export function gameHoursMs(s: GameState, hours: number): number {
  return (hours * 60 / Math.max(1, s.speed || STANDARD_SPEED)) * MIN;
}

export function reigningMonarch(s: GameState): string | null {
  return grandPalace(s)?.owner ?? null;
}

export function lordName(s: GameState, owner: string | null): string {
  if (!owner) return 'Vacant';
  if (owner === 'player') return s.towns.find((t) => t.owner === 'player')?.name ?? 'You';
  return s.towns.find((t) => t.owner === owner)?.name ?? 'A rival lord';
}

export function allianceTagOf(s: GameState, owner: string | null): string {
  if (!owner) return '';
  const key = allianceKeyOf(s, owner);
  if (key === 'player') return s.alliance?.founded ? s.alliance.tag : '';
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  return ai ? ai.tag : '';
}

function royalReport(s: GameState, title: string, lines: string[], now: number) {
  s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title, lines });
  if (s.reports.length > 80) { sortReports(s.reports); s.reports.length = 80; }
}

function recordReign(s: GameState, r: RoyalState, monarch: string, now: number) {
  r.reignCount = (r.reignCount ?? 0) + 1;
  r.reigns.push({ monarch, name: lordName(s, monarch), allianceTag: allianceTagOf(s, monarch), crownedAt: now, reignNumber: r.reignCount });
  if (r.reigns.length > HALL_OF_MONARCHS_CAP) r.reigns.splice(0, r.reigns.length - HALL_OF_MONARCHS_CAP);
}

/** Ensure royal state exists and react to Grand Palace handoffs: titles are cleared and a new reign is logged. */
export function syncRoyal(s: GameState, now: number): RoyalState | null {
  const k = s.kingdom;
  if (!k) return null;
  let r = k.royal;
  const owner = reigningMonarch(s);
  if (!r) {
    r = { monarch: owner, titles: {}, decree: null, reigns: [], reignCount: 0 };
    k.royal = r;
    if (owner) recordReign(s, r, owner, grandPalace(s)?.capturedAt ?? now);
    return r;
  }
  if (!r.titles || typeof r.titles !== 'object') r.titles = {};
  if (!Array.isArray(r.reigns)) r.reigns = [];
  if (typeof r.reignCount !== 'number') r.reignCount = r.reigns.length;
  if (r.monarch === undefined) r.monarch = owner;
  if (r.monarch !== owner) {
    r.monarch = owner;
    r.titles = {};
    if (owner) {
      recordReign(s, r, owner, now);
      royalReport(s, '👑 A new Monarch is crowned', [lordName(s, owner) + (allianceTagOf(s, owner) ? ' [' + allianceTagOf(s, owner) + ']' : '') + ' now holds the Grand Palace (Reign #' + r.reignCount + '). Royal Titles from the previous reign have been cleared.'], now);
    }
  }
  // Drop titles held by lords who no longer exist.
  for (const t of ROYAL_TITLES) {
    const h = r.titles[t.id];
    if (h && !s.towns.some((x) => x.owner === h)) delete r.titles[t.id];
  }
  return r;
}

export function migrateRoyal(s: GameState, now: number): void { syncRoyal(s, now); }

export function royalTitleOf(s: GameState, owner: string): RoyalTitleId | null {
  const titles = s.kingdom?.royal?.titles;
  if (!titles) return null;
  for (const t of ROYAL_TITLES) if (titles[t.id] === owner) return t.id;
  return null;
}

export function titleHolder(s: GameState, id: RoyalTitleId): string | null {
  return s.kingdom?.royal?.titles?.[id] ?? null;
}

export function activeRoyalDecree(s: GameState, now: number): RoyalDecreeState | null {
  const d = s.kingdom?.royal?.decree;
  return d && now < d.endsAt && ROYAL_DECREE_BY_ID[d.id] ? d : null;
}

export function decreeCooldownLeft(s: GameState, now: number): number {
  const d = s.kingdom?.royal?.decree;
  return d ? Math.max(0, d.cooldownUntil - now) : 0;
}

const noRoyal = (): RoyalBuffs => ({ production: 0, gather: 0, build: 0, research: 0, train: 0, heal: 0, march: 0, armyAttack: 0, armyDefense: 0, hunt: 0 });

/** True when a Royal Decree proclaimed by `by` benefits `owner`: the Monarch, their alliance and lords allied with them by pact. */
export function decreeAppliesTo(s: GameState, by: string, owner: string): boolean {
  if (by === owner) return true;
  const kb = allianceKeyOf(s, by), ko = allianceKeyOf(s, owner);
  if (kb && ko && kb === ko) return true;
  return false;
}

/** Combined Royal Title (held by this lord) + active Royal Decree buffs (the Monarch's alliance and its allied pacts). */
export function royalBuffsFor(s: GameState, owner: string, now: number = s.lastTick): RoyalBuffs {
  const out = noRoyal();
  const r = s.kingdom?.royal;
  if (!r) return out;
  const titles = r.titles;
  if (titles) for (const t of ROYAL_TITLES) if (titles[t.id] === owner) for (const [k, v] of Object.entries(t.buffs)) out[k as keyof RoyalBuffs] += v ?? 0;
  const d = r.decree;
  if (d && now < d.endsAt && decreeAppliesTo(s, d.by, owner)) {
    const def = ROYAL_DECREE_BY_ID[d.id];
    if (def) for (const [k, v] of Object.entries(def.buffs)) out[k as keyof RoyalBuffs] += v ?? 0;
  }
  return out;
}

/** Lords the Monarch may grant titles to: the Monarch and every allied lord. */
export function royalTitleCandidates(s: GameState, monarch: string): string[] {
  const out = [monarch];
  for (const t of s.towns) if (t.owner !== monarch && heldBySameAlliance(s, t.owner, monarch)) out.push(t.owner);
  return out;
}

export function assignRoyalTitle(s: GameState, actorId: string, titleId: RoyalTitleId, recipientId: string, now: number): string | null {
  const r = syncRoyal(s, now);
  if (!r) return 'Kingdom not ready.';
  const def = ROYAL_TITLE_BY_ID[titleId];
  if (!def) return 'Unknown Royal Title.';
  const monarch = reigningMonarch(s);
  if (!monarch) return 'The Grand Palace is vacant — no Monarch can grant titles.';
  if (actorId !== monarch) return 'Only the Reigning Monarch can grant Royal Titles.';
  if (!s.towns.some((t) => t.owner === recipientId)) return 'That lord could not be found.';
  if (recipientId !== monarch && !heldBySameAlliance(s, recipientId, monarch)) return 'Royal Titles can only be granted to the Monarch or allied lords.';
  // A lord holds at most one title: moving them to a new title frees their old one.
  for (const t of ROYAL_TITLES) if (r.titles[t.id] === recipientId) delete r.titles[t.id];
  r.titles[titleId] = recipientId;
  if (recipientId === 'player' || actorId === 'player') {
    royalReport(s, def.icon + ' Royal Title: ' + def.name, [lordName(s, recipientId) + (recipientId === 'player' ? ' (you)' : '') + ' was granted the title ' + def.name + ' by ' + (actorId === 'player' ? 'you' : lordName(s, actorId)) + '.', def.buffText + '.'], now);
  }
  return null;
}

export function revokeRoyalTitle(s: GameState, actorId: string, titleId: RoyalTitleId, now: number = s.lastTick): string | null {
  const r = syncRoyal(s, now);
  if (!r) return 'Kingdom not ready.';
  if (!ROYAL_TITLE_BY_ID[titleId]) return 'Unknown Royal Title.';
  const monarch = reigningMonarch(s);
  if (!monarch) return 'The Grand Palace is vacant — no Monarch can revoke titles.';
  if (actorId !== monarch) return 'Only the Reigning Monarch can revoke Royal Titles.';
  if (!r.titles[titleId]) return 'That title is not currently held.';
  delete r.titles[titleId];
  return null;
}

export function activateRoyalDecree(s: GameState, actorId: string, decreeId: RoyalDecreeId, now: number): string | null {
  const r = syncRoyal(s, now);
  if (!r) return 'Kingdom not ready.';
  const def = ROYAL_DECREE_BY_ID[decreeId];
  if (!def) return 'Unknown Royal Decree.';
  const monarch = reigningMonarch(s);
  if (!monarch) return 'The Grand Palace is vacant — no Monarch can proclaim decrees.';
  if (actorId !== monarch) return 'Only the Reigning Monarch can proclaim Royal Decrees.';
  if (activeRoyalDecree(s, now)) return 'A Royal Decree is already in effect.';
  const left = decreeCooldownLeft(s, now);
  if (left > 0) return 'Royal Decrees are on cooldown.';
  r.decree = { id: decreeId, by: actorId, startedAt: now, endsAt: now + gameHoursMs(s, DECREE_DURATION_GAME_HOURS), cooldownUntil: now + gameHoursMs(s, DECREE_COOLDOWN_GAME_HOURS) };
  royalReport(s, def.icon + ' Royal Decree: ' + def.name, [lordName(s, actorId) + ', Monarch of the Realm, proclaimed ' + def.name + '.', 'For the Monarch\'s alliance and its allies, for 4 game hours: ' + def.buffText + '.'], now);
  return null;
}

export function hallOfMonarchs(s: GameState): MonarchReign[] {
  return [...(s.kingdom?.royal?.reigns ?? [])].reverse();
}

export function currentReignNumber(s: GameState): number {
  const r = s.kingdom?.royal;
  if (!r || !reigningMonarch(s)) return 0;
  return r.reignCount ?? 0;
}

/**
 * AI Monarch: an awake bot holding the Grand Palace occasionally grants titles to itself or allies and
 * proclaims a decree when one is available. Uses only public game state plus the caller's RNG.
 */
export function botConsiderRoyal(s: GameState, owner: string, now: number, rng: () => number): void {
  if (reigningMonarch(s) !== owner) return;
  const r = syncRoyal(s, now);
  if (!r) return;
  if (typeof r.aiNextAt === 'number' && now < r.aiNextAt) return;
  r.aiNextAt = now + (20 + Math.floor(rng() * 40)) * MIN;
  if (!activeRoyalDecree(s, now) && decreeCooldownLeft(s, now) <= 0 && rng() < 0.7) {
    const d = ROYAL_DECREES[Math.floor(rng() * ROYAL_DECREES.length)];
    activateRoyalDecree(s, owner, d.id, now);
  }
  if (rng() < 0.6) {
    const open = ROYAL_TITLES.filter((t) => !r.titles[t.id]);
    if (open.length) {
      const title = open[Math.floor(rng() * open.length)];
      const cands = royalTitleCandidates(s, owner).filter((c) => !royalTitleOf(s, c));
      if (cands.length) assignRoyalTitle(s, owner, title.id, cands[Math.floor(rng() * cands.length)], now);
    }
  }
}
