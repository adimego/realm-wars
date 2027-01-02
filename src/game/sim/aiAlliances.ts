import { botRoutineStatus, botInactive } from './botRoutine';
import { grantJoinMove } from './allianceJoinMove';
import { sortReports } from './reports';
// Organic rival alliances: AI lords found, join and grow alliances during play on the same rules as the player
// (Castle Lv 5+ and Embassy Lv 1+), then raise their Alliance Fortress with the real construction timer.
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import type { GameState, Town, BotMind, Troops } from './types';
import { zoneAt, allianceKeyOf, holdingAllianceKey, tooCloseToGate, GATE_CLEARANCE, type AiAlliance } from './kingdom';
import { allHoldings, stableAllianceOfLord } from './allianceHoldings';
import { humanAllianceKeyOf, humanAllianceWorld } from './humanAlliances';
import {
  allianceTerritory, territoryState, placeFortress, canPlaceFortress, spotOpenForFortress, radiusOf, projects,
} from './territory';

const MIN = 60_000;
/** Same unlock as the player: the Embassy can be built from Castle Lv 5, and alliances need Embassy Lv 1. */
export const AI_ALLIANCE_CASTLE_REQ = 5;
export const AI_ALLIANCE_EMBASSY_REQ = 1;
/** Rival alliances start with 5 member slots and gradually unlock more, up to the same maximum as human alliances. */
import { botAllianceMemberMax } from '../config/alliance';
import { allianceMemberCapBonus } from '../config/allianceResearch';
export const AI_ALLIANCE_MEMBER_CAP = botAllianceMemberMax();
export const AI_ALLIANCE_MEMBER_MAX = 10;
/** Enough separate alliances for competition, without flooding the kingdom. */
export const AI_ALLIANCE_KINGDOM_CAP = 20;
export const AI_ALLIANCE_PER_ZONE_CAP = 3;
/** Kingdom-wide gap between two organic foundings (real minutes), so alliances do not all appear at once. */
const FOUND_GAP_MIN = 45;
const FOUND_GAP_SPREAD_MIN = 75;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const AI_ALLIANCE_INACTIVE_MS = 3 * DAY;
/** Per-alliance gap between recruitment decisions (real minutes). */
const RECRUIT_GAP_MIN = 20;
const RECRUIT_GAP_SPREAD_MIN = 40;
/** Chance an eligible lord acts on a founding / joining opportunity on a given visit. */
const JOIN_CHANCE = 0.6;
/** A lone founder raises a Fortress once its stores are comfortable; otherwise the alliance waits for a second member. */
const SOLO_FORTRESS_STORES = 3000;

const NAME_POOL: { name: string; tag: string }[] = [
  { name: 'Frost Legion', tag: 'FRL' },
  { name: 'Sunsworn Pact', tag: 'SUN' },
  { name: 'Ember Covenant', tag: 'EMB' },
  { name: 'Emerald Wardens', tag: 'EMW' },
  { name: 'Iron Banner', tag: 'IRB' },
  { name: 'Silver Stag Order', tag: 'SSO' },
  { name: 'Raven Concord', tag: 'RAV' },
  { name: 'Golden Lion Compact', tag: 'GLC' },
  { name: 'Stormcrow Brotherhood', tag: 'SCB' },
  { name: 'Oakenshield League', tag: 'OAK' },
  { name: 'Crimson Lance', tag: 'CRL' },
  { name: 'Wolfguard', tag: 'WLF' },
  { name: 'Ashen Rose', tag: 'ASH' },
  { name: 'Thornwall Union', tag: 'THW' },
  { name: 'Moonlit Court', tag: 'MLC' },
  { name: 'Greyhaven Accord', tag: 'GRH' },
];
const FALLBACK_A = ['High', 'Black', 'White', 'Red', 'North', 'Stone', 'Dawn', 'Dusk', 'Grim', 'Bright'];
const FALLBACK_B = ['guard', 'march', 'keep', 'vale', 'hold', 'crest', 'moor', 'spire'];

function arand(s: GameState): number {
  let t = (s.rngState = (s.rngState + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const townOfBot = (s: GameState, id: string) => current ? current.towns.get(id) : s.towns.find((t) => t.owner === id);
const mindOf = (s: GameState, id: string) => current ? current.minds.get(id) : s.bots.find((b) => b.id === id);

function isBot(s: GameState, id: string): boolean {
  return id !== 'player' && !id.startsWith('mp:') && mindOf(s, id) !== undefined;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** A stable minority of lords prefer to remain independent. */
export function botPrefersSolo(s: GameState, id: string): boolean {
  return hash('independent:' + (s.seed ?? 0) + ':' + id) < 0.14;
}

/** Personality camps: warlike lords (raider, claimant) and builders / stewards (steward, castellan) band together. */
function campOf(p: BotMind['personality'] | undefined): 'war' | 'build' {
  return p === 'raider' || p === 'claimant' ? 'war' : 'build';
}

function isPlayerAlly(s: GameState, id: string): boolean {
  return !!s.alliance?.members.includes(id) || (!!s.multiplayer && !!humanAllianceKeyOf(s, id));
}

function inAiAlliance(s: GameState, id: string): boolean {
  return current ? current.members.has(id) : (s.kingdom?.aiAlliances ?? []).some((a) => a.members.includes(id));
}

/** Castle Lv 5+ and Embassy Lv 1+ (completed levels, not queued). */
export function aiAllianceReady(t: Town | undefined): boolean {
  return !!t && t.buildings.castle >= AI_ALLIANCE_CASTLE_REQ && (t.buildings.embassy ?? 0) >= AI_ALLIANCE_EMBASSY_REQ;
}

/** A bot that may found or join a rival alliance: a real bot lord, not the player's ally, not already in a rival alliance, Embassy-ready. */
export function canBotJoinAiAlliance(s: GameState, id: string): boolean {
  if (!isBot(s, id)) return false;

  if (isPlayerAlly(s, id) || inAiAlliance(s, id)) return false;
  return aiAllianceReady(townOfBot(s, id));
}

function pickIdentity(s: GameState): { name: string; tag: string } {
  const usedNames = new Set<string>();
  const usedTags = new Set<string>();
  for (const a of s.kingdom?.aiAlliances ?? []) { usedNames.add(a.name.toLowerCase()); usedTags.add(a.tag.toUpperCase()); }
  if (s.alliance?.founded) { usedNames.add(s.alliance.name.toLowerCase()); usedTags.add(s.alliance.tag.toUpperCase()); }
  const free = NAME_POOL.filter((d) => !usedNames.has(d.name.toLowerCase()) && !usedTags.has(d.tag));
  if (free.length) return { ...free[Math.floor(arand(s) * free.length)] };
  for (let tries = 0; tries < 200; tries++) {
    const a = FALLBACK_A[Math.floor(arand(s) * FALLBACK_A.length)], b = FALLBACK_B[Math.floor(arand(s) * FALLBACK_B.length)];
    const name = a + b;
    const tag = (a[0] + b[0] + b[b.length - 1]).toUpperCase();
    if (!usedNames.has(name.toLowerCase()) && !usedTags.has(tag)) return { name, tag };
  }
  let n = (s.kingdom?.aiAlliances.length ?? 0) + 1;
  while (usedTags.has(('A' + String(n).padStart(2, '0')).slice(0, 3))) n++;
  return { name: 'Free Company ' + n, tag: ('X' + String(n).padStart(2, '0')).slice(0, 3) };
}

interface SocialPolitics {
  startedAt: number;
  nextDecision: Record<string, number>;
  invites: Record<string, { alliance: string; readyAt: number; expiresAt: number }>;
  growth: Record<string, { capacity: number; nextExpandAt: number; nextPruneAt: number; nextMergeAt: number }>;
  mergers: Record<string, { small: string; readyAt: number; expiresAt: number }>;
  refused: Record<string, number>;
  cooldown: Record<string, number>;
  sequence: number;
  lastMergeAt: number;
}
declare module './kingdom' {
  interface AiPolitics { social?: SocialPolitics }
}

interface Index {
  towns: Map<string, Town>;
  minds: Map<string, BotMind>;
  zones: Map<string, number>;
  members: Map<string, AiAlliance>;
  humans: Set<string>;
  assets: Map<string, { territory: number; structures: number; score: number; zones: Set<number> }>;
}
let current: Index | null = null;

function buildIndex(s: GameState): Index {
  const towns = new Map(s.towns.map((t) => [t.owner, t]));
  const zones = new Map<string, number>();
  for (const [id, t] of towns) zones.set(id, zoneAt(t.x, t.y));
  const members = new Map<string, AiAlliance>();
  for (const a of s.kingdom?.aiAlliances ?? []) for (const m of a.members) members.set(m, a);
  return { towns, minds: new Map(s.bots.map((b) => [b.id, b])), zones, members, humans: new Set(), assets: new Map() };
}

function politics(s: GameState, now: number): SocialPolitics {
  const k = s.kingdom!;
  k.aiPolitics ??= { nextFoundAt: 0 };
  k.aiPolitics.social ??= {
    startedAt: now, nextDecision: {}, invites: {}, growth: {}, mergers: {}, refused: {}, cooldown: {},
    sequence: k.aiAlliances.length, lastMergeAt: 0,
  };
  return k.aiPolitics.social;
}

const pair = (a: string, b: string) => a < b ? a + '|' + b : b + '|' + a;

function awake(b: BotMind | undefined, now: number): boolean {
  if (!b) return false;
  const d = new Date(now);
  const h = d.getHours() + d.getMinutes() / 60;
  const sleeping = b.sleepStart <= b.sleepEnd ? h >= b.sleepStart && h < b.sleepEnd : h >= b.sleepStart || h < b.sleepEnd;
  if (b.routine) return botRoutineStatus(b, now) === 'free';
  return !sleeping || (b.groggyWakeAt !== null && now >= b.groggyWakeAt);
}

function inactive(b: BotMind | undefined, now: number): boolean {
  return !!b && Number.isFinite(b.lastActionAt) && b.lastActionAt > 0 && now - b.lastActionAt >= AI_ALLIANCE_INACTIVE_MS;
}

function strength(s: GameState, id: string): number {
  const t = townOfBot(s, id);
  if (!t) return 0;
  let troops = 0;
  for (const n of Object.values(t.troops ?? {})) troops += n ?? 0;
  return (t.buildings.castle ?? 0) * 1000 + (t.buildings.embassy ?? 0) * 150 + Math.log1p(Math.max(0, troops)) * 100;
}
function leader(ai: AiAlliance): string {
  return ai.founder && ai.members.includes(ai.founder) ? ai.founder : ai.members[0];
}
function botOnly(s: GameState, ai: AiAlliance): boolean {
  return ai.members.every((m) => isBot(s, m) && !isPlayerAlly(s, m));
}
function ambitious(s: GameState, id: string): boolean {
  const g = (s as GameState & { botGrowth?: Record<string, { drive: string }> }).botGrowth?.[id];
  const p = mindOf(s, id)?.personality;
  if (g) return g.drive === 'ambitious';
  return p === 'claimant' || p === 'raider' || p === 'castellan';
}

export function aiAllianceCapacity(s: GameState, ai: AiAlliance): number {
  const unlocked = s.kingdom?.aiPolitics?.social?.growth[ai.id]?.capacity ?? AI_ALLIANCE_MEMBER_CAP;
  const researched = AI_ALLIANCE_MEMBER_CAP + allianceMemberCapBonus(allianceTerritory(s, ai.id)?.research);
  return Math.min(AI_ALLIANCE_MEMBER_MAX, Math.max(AI_ALLIANCE_MEMBER_CAP, unlocked, researched));
}
function growthOf(s: GameState, ai: AiAlliance, now: number) {
  const p = politics(s, now);
  return p.growth[ai.id] ??= {
    capacity: Math.min(AI_ALLIANCE_MEMBER_MAX, Math.max(AI_ALLIANCE_MEMBER_CAP, ai.members.length)),
    nextExpandAt: now + (20 + arand(s) * 16) * HOUR,
    nextPruneAt: now + (3 + arand(s) * 6) * HOUR,
    nextMergeAt: now + (24 + arand(s) * 12) * HOUR,
  };
}

function zoneOfBot(s: GameState, id: string): number {
  if (current) return current.zones.get(id) ?? -1;
  const t = townOfBot(s, id);
  return t ? zoneAt(t.x, t.y) : -1;
}
function adjacent(s: GameState, a: number, b: number): boolean {
  if (a < 0 || b < 0) return false;
  if (a === b) return true;
  return (s.kingdom?.gates ?? []).some((g) => (g.a === a && g.b === b) || (g.a === b && g.b === a));
}

/** Public holdings attract recruits: connected land, large structures and captured landmarks. */
function assetsOf(s: GameState, ai: AiAlliance) {
  const cached = current?.assets.get(ai.id);
  if (cached) return cached;
  const out = { territory: 0, structures: 0, score: 0, zones: new Set<number>() };
  for (const st of allianceTerritory(s, ai.id)?.structures ?? []) {
    if (!projects(st)) continue;
    out.structures++;
    out.territory += Math.PI * radiusOf(st) ** 2;
    out.zones.add(st.zone ?? zoneAt(st.x, st.y));
  }
  for (const raw of allHoldings(s)) {
    const h = raw as typeof raw & { x?: number; y?: number; id?: string };
    if (h.owner !== null && holdingAllianceKey(s, h) === ai.id) {
      out.structures++;
      out.territory += Math.PI * (h.id === 'lm_citadel' ? 600 : 360) ** 2;
      if (typeof h.x === 'number' && typeof h.y === 'number') out.zones.add(zoneAt(h.x, h.y));
    }
  }
  out.score = Math.min(45, out.territory / (Math.PI * 300 ** 2) * 5) + Math.min(35, out.structures * 3);
  current?.assets.set(ai.id, out);
  return out;
}

function allianceCamp(s: GameState, ai: AiAlliance): 'war' | 'build' {
  let war = 0, build = 0;
  for (const m of ai.members) (campOf(mindOf(s, m)?.personality) === 'war' ? war++ : build++);
  return war > build ? 'war' : 'build';
}
function localAlliance(s: GameState, ai: AiAlliance, z: number): boolean {
  return ai.homeZone === z || ai.members.some((m) => zoneOfBot(s, m) === z);
}
function nearbyAlliance(s: GameState, ai: AiAlliance, z: number): boolean {
  if (localAlliance(s, ai, z)) return true;
  const a = assetsOf(s, ai);
  if (a.zones.has(z)) return true;
  if (typeof ai.homeZone === 'number' && adjacent(s, ai.homeZone, z)) return true;
  return ai.members.some((m) => adjacent(s, zoneOfBot(s, m), z));
}

function eligible(s: GameState, id: string, now: number): boolean {
  if (!canBotJoinAiAlliance(s, id) || botPrefersSolo(s, id)) return false;
  if (botInactive(mindOf(s, id), now) || inactive(mindOf(s, id), now)) return false;
  return (s.kingdom?.aiPolitics?.social?.cooldown[id] ?? 0) <= now;
}

export function aiAllianceChoiceScore(s: GameState, ai: AiAlliance, id: string): number {
  const z = zoneOfBot(s, id);
  const same = localAlliance(s, ai, z);
  let score = same ? 65 : 25;
  if (allianceCamp(s, ai) === campOf(mindOf(s, id)?.personality)) score += 20;
  score += assetsOf(s, ai).score;
  const cap = aiAllianceCapacity(s, ai);
  // Prefer a balanced realm: leave some room for competing alliances.
  score -= Math.max(0, ai.members.length - 6) * 3;
  if (ai.members.length >= cap) score -= 1000;
  return score;
}

function alliancesFor(s: GameState, id: string): AiAlliance[] {
  const z = zoneOfBot(s, id);
  return (s.kingdom?.aiAlliances ?? [])
    .filter((ai) => ai.members.length > 0 && ai.members.length < aiAllianceCapacity(s, ai) && botOnly(s, ai) && nearbyAlliance(s, ai, z))
    .map((ai) => ({ ai, score: aiAllianceChoiceScore(s, ai, id) }))
    .sort((a, b) => b.score - a.score || a.ai.id.localeCompare(b.ai.id))
    .map((x) => x.ai);
}

function report(s: GameState, title: string, lines: string[], at: number) {
  s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at, kind: 'info', title, lines });
  sortReports(s.reports);
  if (s.reports.length > 200) s.reports.length = 200;
}
function lordName(s: GameState, id: string): string {
  return townOfBot(s, id)?.name ?? 'A rival lord';
}

function attachPersonalHoldings(s: GameState, ids: string[]) {
  const set = new Set(ids);
  for (const h of allHoldings(s)) {
    if (h.owner && (set.has(h.owner) || (h.allianceHolder && set.has(h.allianceHolder)))) {
      const stored = h.allianceHolder;
      if (stored == null || stored === h.owner || set.has(stored)) h.allianceHolder = stableAllianceOfLord(s, stored && set.has(stored) ? stored : h.owner);
    }
  }
}

function join(s: GameState, ai: AiAlliance, id: string, now: number) {
  ai.members.push(id);
  grantJoinMove(s, id, now);
  current?.members.set(id, ai);
  delete politics(s, now).invites[id];
  attachPersonalHoldings(s, [id]);
  report(s, lordName(s, id) + ' joined [' + ai.tag + '] ' + ai.name, [lordName(s, id) + ' swore to [' + ai.tag + '] ' + ai.name + ' (' + ai.members.length + ' / ' + aiAllianceCapacity(s, ai) + ' members).'], now);
}

function found(s: GameState, id: string, now: number): AiAlliance {
  const k = s.kingdom!;
  const p = politics(s, now);
  const ident = pickIdentity(s);
  let n = Math.max(k.aiAlliances.length, p.sequence) + 1;
  let aid = 'ai_org_' + n;
  while (k.aiAlliances.some((a) => a.id === aid) || s.territory?.alliances.some((a) => a.allianceKey === aid)) aid = 'ai_org_' + ++n;
  p.sequence = n;
  const ai: AiAlliance = {
    id: aid, name: ident.name, tag: ident.tag, members: [id], organic: true, foundedAt: now,
    homeZone: zoneOfBot(s, id), founder: id, nextRecruitAt: now + (RECRUIT_GAP_MIN + arand(s) * RECRUIT_GAP_SPREAD_MIN) * MIN,
  };
  k.aiAlliances.push(ai);
  current?.members.set(id, ai);
  k.aiPolitics!.nextFoundAt = now + (FOUND_GAP_MIN + arand(s) * FOUND_GAP_SPREAD_MIN) * MIN;
  growthOf(s, ai, now);
  const ts = territoryState(s);
  if (!ts.alliances.some((a) => a.allianceKey === ai.id)) ts.alliances.push({ allianceKey: ai.id, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: now, breaches: [] });
  attachPersonalHoldings(s, [id]);
  delete p.invites[id];
  report(s, 'New rival alliance: [' + ai.tag + '] ' + ai.name, [lordName(s, id) + ' founded [' + ai.tag + '] ' + ai.name + '.'], now);
  return ai;
}

function zoneHasRoomForAlliance(s: GameState, z: number): boolean {
  const k = s.kingdom!;
  if (k.aiAlliances.length >= AI_ALLIANCE_KINGDOM_CAP) return false;
  return k.aiAlliances.filter((a) => a.homeZone === z).length < AI_ALLIANCE_PER_ZONE_CAP;
}

function hostile(s: GameState, a: AiAlliance, b: AiAlliance, now: number): boolean {
  for (const c of s.diplomaticConflicts ?? []) {
    if (now - c.at > 2 * DAY) continue;
    if ((a.members.includes(c.attacker) && b.members.includes(c.defender)) ||
        (b.members.includes(c.attacker) && a.members.includes(c.defender))) return true;
  }
  // Avoid merging while either side is marching against the other side's city.
  for (const m of s.marches) {
    if (m.phase !== 'outbound' || (m.kind !== 'attack' && m.kind !== 'siege')) continue;
    if (!a.members.includes(m.owner) && !b.members.includes(m.owner)) continue;
    const target = s.towns.find((t) => t.id === m.targetId)?.owner;
    if (!target) continue;
    if ((a.members.includes(m.owner) && b.members.includes(target)) || (b.members.includes(m.owner) && a.members.includes(target))) return true;
  }
  return false;
}

function rivals(a: AiAlliance, b: AiAlliance): boolean {
  return hash('rivals:' + pair(a.id, b.id)) < 0.25;
}

function minimumAlliances(s: GameState): number {
  return Math.max(2, Math.min(10, Math.floor(s.bots.length / 12)));
}

function canMerge(s: GameState, big: AiAlliance, small: AiAlliance, now: number): boolean {
  if (big.id === small.id || !big.members.length || !small.members.length) return false;
  if (!botOnly(s, big) || !botOnly(s, small)) return false;
  if (small.members.length >= big.members.length || small.members.length > 4) return false;
  const cap = aiAllianceCapacity(s, big);
  if (cap <= AI_ALLIANCE_MEMBER_CAP) return false;
  if (big.members.length + small.members.length > Math.min(cap, AI_ALLIANCE_MEMBER_MAX)) return false;
  if (s.kingdom!.aiAlliances.length <= minimumAlliances(s)) return false;
  if (now - (small.foundedAt ?? 0) < DAY || now - (big.foundedAt ?? 0) < DAY) return false;
  const zones = new Set<number>(small.members.map((m) => zoneOfBot(s, m)));
  if (typeof small.homeZone === 'number') zones.add(small.homeZone);
  if (![...zones].some((z) => nearbyAlliance(s, big, z))) return false;
  if (hostile(s, big, small, now)) return false;
  return true;
}

/** Transfer the absorbed alliance's land, treasury and holdings; the stronger leader's alliance survives. */
function merge(s: GameState, a: AiAlliance, b: AiAlliance, now: number) {
  const p = politics(s, now);
  const la = leader(a), lb = leader(b);
  const sa = strength(s, la), sb = strength(s, lb);
  const winner = sa > sb || (sa === sb && a.members.length >= b.members.length) ? a : b;
  const loser = winner === a ? b : a;
  const from = loser.id, to = winner.id;
  const ts = territoryState(s);
  let dest = ts.alliances.find((x) => x.allianceKey === to);
  if (!dest) {
    dest = { allianceKey: to, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: now, breaches: [] };
    ts.alliances.push(dest);
  }
  const source = ts.alliances.find((x) => x.allianceKey === from);
  if (source) {
    for (const key of ['wood', 'stone', 'gold'] as const) dest.treasury[key] = (dest.treasury[key] ?? 0) + (source.treasury[key] ?? 0);
    for (const st of source.structures) { st.allianceKey = to; dest.structures.push(st); }
    dest.breaches.push(...source.breaches);
    for (const [id, level] of Object.entries(source.research ?? {})) {
      const research = (dest.research ??= {}) as Record<string, number>;
      research[id] = Math.max(research[id] ?? 0, level ?? 0);
    }
    if (source.activeResearch) {
      if (!dest.activeResearch) dest.activeResearch = source.activeResearch;
      else {
        // Both are already researching: keep the paid research by completing the absorbed project.
        const research = (dest.research ??= {}) as Record<string, number>;
        research[source.activeResearch.id] = Math.max(research[source.activeResearch.id] ?? 0, source.activeResearch.targetLevel);
      }
    }
    if (source.fortressMove && !dest.fortressMove) dest.fortressMove = source.fortressMove;
    dest.warBannerUntil = Math.max(dest.warBannerUntil ?? 0, source.warBannerUntil ?? 0) || undefined;
    dest.harvestUntil = Math.max(dest.harvestUntil ?? 0, source.harvestUntil ?? 0) || undefined;
    ts.alliances = ts.alliances.filter((x) => x !== source);
  }
  for (const h of allHoldings(s)) if (h.owner !== null && holdingAllianceKey(s, h) === from) h.allianceHolder = to;
  const capacity = Math.min(AI_ALLIANCE_MEMBER_MAX, Math.max(aiAllianceCapacity(s, a), aiAllianceCapacity(s, b), a.members.length + b.members.length));
  winner.members.push(...loser.members.filter((m) => !winner.members.includes(m)));
  for (const t of s.towns) {
    if (t.allianceJoinMove?.available && t.allianceJoinMove.alliance === 'alliance:' + from && loser.members.includes(t.owner)) {
      t.allianceJoinMove.alliance = 'alliance:' + to;
    }
  }
  winner.founder = leader(winner);
  const wg = growthOf(s, winner, now);
  wg.capacity = capacity;
  wg.nextMergeAt = now + (12 + arand(s) * 12) * HOUR;

  // Keep diplomatic references pointing at the surviving alliance.
  const alliances = [s.alliance, ...Object.values(humanAllianceWorld(s)?.players ?? {}).map((pl) => pl.alliance)].filter(Boolean) as Record<string, any>[];
  for (const al of new Set(alliances)) {
    for (const field of ['pacts', 'pactProposals']) {
      if (Array.isArray(al[field])) for (const item of al[field]) if (item?.otherKey === from) item.otherKey = to;
    }
    if (Array.isArray(al.coalitions)) for (const c of al.coalitions) {
      if (c.againstKey === from) c.againstKey = to;
      if (Array.isArray(c.members)) c.members = [...new Set(c.members.map((m: string) => m === from ? to : m))];
      if (Array.isArray(c.members)) c.members = c.members.filter((m: string) => m !== c.againstKey);
    }
  }
  for (const tariff of Object.values((s.trade as unknown as { gateTariffs?: Record<string, { alliance?: string }> } | undefined)?.gateTariffs ?? {})) {
    if (tariff.alliance === from) tariff.alliance = to;
  }
  for (const t of ts.alliances) if (t.gateHolders) for (const [g, key] of Object.entries(t.gateHolders)) if (key === from) t.gateHolders[g] = to;
  s.kingdom!.aiAlliances = s.kingdom!.aiAlliances.filter((x) => x !== loser);
  for (const m of winner.members) current?.members.set(m, winner);
  delete p.growth[from];
  for (const [key, proposal] of Object.entries(p.mergers)) {
    if (key === from || key === to || proposal.small === from || proposal.small === to || key === a.id || proposal.small === a.id) delete p.mergers[key];
  }
  for (const [, inv] of Object.entries(p.invites)) if (inv.alliance === from) inv.alliance = to;
  p.lastMergeAt = now;
  current?.assets.clear();
  report(s, '[' + loser.tag + '] ' + loser.name + ' joined [' + winner.tag + '] ' + winner.name,
    [loser.name + ' and ' + winner.name + ' united under ' + lordName(s, winner.founder!) + '. Their territory and holdings now belong to ' + winner.name + '.'], now);
}

function returnStationedTroops(s: GameState, ai: AiAlliance, id: string) {
  const home = townOfBot(s, id);
  if (!home) return;
  for (const st of allianceTerritory(s, ai.id)?.structures ?? []) {
    const own = st.garrisonBy?.find((g) => g.owner === id);
    if (!own) continue;
    for (const [u, count] of Object.entries(own.troops)) {
      const unit = u as keyof Troops;
      const n = Math.min(count ?? 0, st.garrison[unit] ?? 0);
      if (n <= 0) continue;
      st.garrison[unit] = (st.garrison[unit] ?? 0) - n;
      if (!st.garrison[unit]) delete st.garrison[unit];
      home.troops[unit] = (home.troops[unit] ?? 0) + n;
    }
    st.garrisonBy = st.garrisonBy.filter((g) => g !== own);
  }
}

function prune(s: GameState, ai: AiAlliance, botId: string, now: number) {
  let removed = 0;
  for (const id of [...ai.members]) {
    if (id === botId || !isBot(s, id) || isPlayerAlly(s, id)) continue;
    const member = mindOf(s, id);
    if (!inactive(member, now)) continue;
    // Lords taking a planned break keep their place and return to the same alliance.
    if (botInactive(member, now)) continue;
    const returned = member?.routine?.inactiveReturnedAt;
    if (returned !== undefined && now - returned < 3 * DAY) continue;
    returnStationedTroops(s, ai, id);
    ai.members = ai.members.filter((m) => m !== id);
    current?.members.delete(id);
    politics(s, now).cooldown[id] = now + DAY;
    removed++;
    report(s, lordName(s, id) + ' left [' + ai.tag + '] ' + ai.name, [lordName(s, id) + ' was removed from ' + ai.name + ' after a long absence.'], now);
  }
  if (removed && (!ai.founder || !ai.members.includes(ai.founder))) {
    ai.founder = [...ai.members].sort((a, b) => Number(botInactive(mindOf(s, a), now)) - Number(botInactive(mindOf(s, b), now)) || strength(s, b) - strength(s, a))[0];
  }
}

/** Manage an awake member's alliance: expand, prune, propose or accept mergers, and invite recruits. */
function manageAlliance(s: GameState, ai: AiAlliance, botId: string, now: number) {
  const p = politics(s, now);
  const g = growthOf(s, ai, now);
  if (now >= g.nextPruneAt) {
    g.nextPruneAt = now + (6 + arand(s) * 8) * HOUR;
    prune(s, ai, botId, now);
  }
  const pending = p.mergers[ai.id];
  if (pending) {
    if (now > pending.expiresAt) delete p.mergers[ai.id];
    else {
      const small = s.kingdom!.aiAlliances.find((a) => a.id === pending.small);
      if (!small) delete p.mergers[ai.id];
      else if (now >= pending.readyAt && (botId === leader(ai) || inactive(mindOf(s, leader(ai)), now))) {
        delete p.mergers[ai.id];
        if (now - p.lastMergeAt >= 4 * HOUR && canMerge(s, ai, small, now) && !rivals(ai, small)) {
          const tt = allianceTerritory(s, ai.id), st = allianceTerritory(s, small.id);
          if (tt?.fortressMove && st?.fortressMove) return;
          merge(s, ai, small, now);
          return;
        }
      }
    }
  }
  if (now >= g.nextExpandAt) {
    g.nextExpandAt = now + (10 + arand(s) * 14) * HOUR;
    const level = allianceTerritory(s, ai.id)?.research?.member_capacity ?? 0;
    if (g.capacity < AI_ALLIANCE_MEMBER_MAX && (ai.members.length >= g.capacity - 1 || level > 0)) {
      g.capacity = Math.min(AI_ALLIANCE_MEMBER_MAX, Math.max(g.capacity + 1 + (arand(s) < 0.5 ? 1 : 0), AI_ALLIANCE_MEMBER_CAP + level));
    }
  }
  for (const [bigId, proposal] of Object.entries(p.mergers)) if (now > proposal.expiresAt) delete p.mergers[bigId];

  if (now >= g.nextMergeAt) {
    g.nextMergeAt = now + (5 + arand(s) * 8) * HOUR;
    if (now - p.lastMergeAt >= 4 * HOUR) {
      const candidates: { big: AiAlliance; small: AiAlliance }[] = [];
      for (const other of s.kingdom!.aiAlliances) {
        if (canMerge(s, ai, other, now)) candidates.push({ big: ai, small: other });
        else if (canMerge(s, other, ai, now)) candidates.push({ big: other, small: ai });
      }
      candidates.sort((x, y) => {
        const fx = allianceCamp(s, x.big) === allianceCamp(s, x.small) ? 1 : 0;
        const fy = allianceCamp(s, y.big) === allianceCamp(s, y.small) ? 1 : 0;
        return fy - fx || (assetsOf(s, y.big).score - assetsOf(s, x.big).score);
      });
      for (const { big, small } of candidates) {
        const key = pair(big.id, small.id);
        if ((p.refused[key] ?? 0) > now || p.mergers[big.id]) continue;
        if (Object.values(p.mergers).some((m) => m.small === small.id || m.small === big.id) || p.mergers[small.id]) continue;
        if (rivals(big, small) || (allianceCamp(s, big) !== allianceCamp(s, small) && arand(s) < 0.65)) {
          p.refused[key] = now + DAY * (1 + arand(s) * 2);
          continue;
        }
        // The bigger alliance's leader answers on a later visit; only a proposal from the smaller leader is needed.
        p.mergers[big.id] = { small: small.id, readyAt: now + (60 + arand(s) * 180) * MIN, expiresAt: now + 2 * DAY };
        break;
      }
    }
  }
  recruit(s, ai, botId, now);
}

function recruit(s: GameState, ai: AiAlliance, botId: string, now: number) {
  const cap = aiAllianceCapacity(s, ai);
  if (ai.members.length >= cap || !botOnly(s, ai)) return;
  if (typeof ai.nextRecruitAt === 'number' && now < ai.nextRecruitAt) return;
  const p = politics(s, now);
  for (const [id, inv] of Object.entries(p.invites)) if (inv.expiresAt <= now || current?.members.has(id)) delete p.invites[id];
  const pending = (s.botRelations?.invites ?? []);
  const outstanding = Object.values(p.invites).filter((inv) => inv.alliance === ai.id).length + pending.filter((inv) => inv.alliance === ai.id).length;
  const room = Math.min(2, cap - ai.members.length - outstanding);
  ai.nextRecruitAt = now + (RECRUIT_GAP_MIN + arand(s) * RECRUIT_GAP_SPREAD_MIN) * MIN;
  if (room <= 0) return;
  const me = townOfBot(s, botId);
  const camp = allianceCamp(s, ai);
  const cands: { id: string; score: number }[] = [];
  for (const b of s.bots) {
    if (p.invites[b.id] || pending.some((inv) => inv.bot === b.id)) continue;
    if (!eligible(s, b.id, now)) {
      // Occasionally invite a lord from another nearby alliance.
      const other = current?.members.get(b.id) ?? s.kingdom?.aiAlliances.find((a) => a.members.includes(b.id));
      if (!other || other.id === ai.id || !aiAllianceReady(townOfBot(s, b.id)) || isPlayerAlly(s, b.id)) continue;
      if (botInactive(b, now) || hash('switch-invite:' + ai.id + ':' + b.id + ':' + Math.floor(now / (12 * HOUR))) > 0.12) continue;
    }
    const z = zoneOfBot(s, b.id);
    if (!nearbyAlliance(s, ai, z)) continue;
    const t = townOfBot(s, b.id);
    let score = localAlliance(s, ai, z) ? 100 : 40;
    if (campOf(b.personality) === camp) score += 30;
    score += Math.min(30, strength(s, b.id) / 1000);
    if (me && t) score -= Math.min(20, Math.hypot(me.x - t.x, me.y - t.y) / 1000);
    cands.push({ id: b.id, score });
  }
  cands.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  let sent = 0;
  for (const c of cands) {
    if (sent >= room) break;
    if (campOf(mindOf(s, c.id)?.personality) !== camp && arand(s) < 0.35) continue;
    if (INVITE_HOOKS.queue) INVITE_HOOKS.queue(s, c.id, ai.id, botId, now, 'ai');
    else p.invites[c.id] = { alliance: ai.id, readyAt: now + (20 + arand(s) * 100) * MIN, expiresAt: now + DAY };
    sent++;
  }
}

/**
 * Decisions happen only during an awake lord's irregular visit. Invitations and mergers are answered
 * by the other side during a later visit.
 */
export function botConsiderAlliance(s: GameState, botId: string, now: number): void {
  const k = s.kingdom;
  if (!k || !isBot(s, botId) || isPlayerAlly(s, botId)) return;
  if (!Array.isArray(k.aiAlliances)) k.aiAlliances = [];
  const b = mindOf(s, botId)!;
  if (!awake(b, now)) return;
  const p = politics(s, now);
  const next = p.nextDecision[botId];
  if (next === undefined || now < p.startedAt) {
    p.nextDecision[botId] = now + (15 + arand(s) * 75) * MIN;
    return;
  }
  if (now < next) return;
  p.nextDecision[botId] = now + (20 + arand(s) * 55) * MIN;
  const previous = current;
  current = buildIndex(s);
  try {
    const key = allianceKeyOf(s, botId);
    const mine = k.aiAlliances.find((a) => a.id === key);
    if (mine) { manageAlliance(s, mine, botId, now); return; }
    if (!eligible(s, botId, now)) { delete p.invites[botId]; return; }

    const inv = p.invites[botId];
    const options = alliancesFor(s, botId);
    const z = zoneOfBot(s, botId);
    const openLocal = options.some((ai) => localAlliance(s, ai, z));

    // Found when this zone has several unaligned lords and no local alliance with room.
    if (!openLocal && (!k.aiPolitics || now >= k.aiPolitics.nextFoundAt) && zoneHasRoomForAlliance(s, z)) {
      const peers = s.bots.filter((other) => zoneOfBot(s, other.id) === z && eligible(s, other.id, now)).map((x) => x.id);
      if (peers.length >= 3) {
        const driven = peers.filter((id) => ambitious(s, id));
        const candidates = driven.length ? driven : peers;
        candidates.sort((a, c) => strength(s, c) - strength(s, a) || a.localeCompare(c));
        // Only the selected founder can found, during their own login.
        if (candidates[0] === botId) {
          if (arand(s) < 0.7) found(s, botId, now);
          return;
        }
      }
    }

    if (inv) {
      if (inv.expiresAt <= now) { delete p.invites[botId]; return; }
      if (now < inv.readyAt) return;
      delete p.invites[botId];
      if (INVITE_HOOKS.queue) INVITE_HOOKS.queue(s, botId, inv.alliance, botId, now, 'ai');
      else if (options.length && arand(s) < 0.9) join(s, options[0], botId, now);
      return;
    }
    // After some time unaligned, a lord may approach an open alliance on its own.
    if (options.length && arand(s) < JOIN_CHANCE * 0.5) {
      if (INVITE_HOOKS.queue) INVITE_HOOKS.queue(s, botId, options[0].id, leader(options[0]), now, 'ai');
      else p.invites[botId] = { alliance: options[0].id, readyAt: now + (30 + arand(s) * 120) * MIN, expiresAt: now + DAY };
    }
  } finally {
    current = previous;
  }
}

/**
 * Organic Fortress: an organically founded rival alliance raises its Alliance Fortress as a construction site
 * (real build timer; allied builders speed it up) once its founder is Embassy-ready and the alliance has a second
 * member or the founder has comfortable stores. Legacy alliances are untouched.
 */
export function botConsiderOrganicFortress(s: GameState, botId: string, now: number): void {
  const ai = s.kingdom?.aiAlliances.find((a) => a.members.includes(botId));
  if (!ai || !ai.organic) return;
  const a = allianceTerritory(s, ai.id);
  if (a?.structures.some((x) => x.kind === 'fortress')) return;
  const founder = townOfBot(s, ai.founder ?? ai.members[0]);
  const readyMember = ai.members.some((m) => aiAllianceReady(townOfBot(s, m)));
  if (!aiAllianceReady(founder) && !readyMember) return;
  if (ai.members.length < 2) {
    if (!founder) return;
    const stores = founder.resources.wood + founder.resources.stone + founder.resources.gold;
    if (stores < SOLO_FORTRESS_STORES) return;
  }
  const spot = organicFortressSpot(s, ai, founder ?? townOfBot(s, botId));
  if (!spot) return;
  placeFortress(s, botId, spot.x, spot.y, now);
}

function organicFortressSpot(s: GameState, ai: AiAlliance, anchor: Town | undefined): { x: number; y: number } | null {
  if (!anchor) return null;
  const zone = typeof ai.homeZone === 'number' ? ai.homeZone : zoneAt(anchor.x, anchor.y);
  const cx = anchor.x;
  for (const r of [300, 380, 460, 540, 240, 620, 700, 800]) {
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2 + 0.13;
      const x = Math.round(cx + Math.cos(ang) * r), y = Math.round(anchor.y + Math.sin(ang) * r);
      if (tooCloseToGate(x, y, 'castle', GATE_CLEARANCE.castle)) continue;
      if (!spotOpenForFortress(s, x, y, zone)) continue;
      if (!canPlaceFortress(s, ai.members[0], x, y).ok) continue;
      return { x, y };
    }
  }
  return null;
}

import { INVITE_HOOKS } from './botPlanHooks';
