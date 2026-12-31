// Organic rival alliances: AI lords found, join and grow alliances during play on the same rules as the player
// (Castle Lv 5+ and Embassy Lv 1+), then raise their Alliance Fortress with the real construction timer.
// Pure TypeScript, no React. Must not import engine.ts (engine imports this module).
import type { GameState, Town, BotMind } from './types';
import { zoneAt, reachableZones, allianceKeyOf, type AiAlliance } from './kingdom';
import {
  allianceTerritory, territoryState, placeFortress, canPlaceFortress, spotOpenForFortress,
} from './territory';

const MIN = 60_000;
/** Same unlock as the player: the Embassy can be built from Castle Lv 5, and alliances need Embassy Lv 1. */
export const AI_ALLIANCE_CASTLE_REQ = 5;
export const AI_ALLIANCE_EMBASSY_REQ = 1;
/** Rival alliances hold at most 5 lords (same cap as the player's alliance). */
import { botAllianceMemberMax } from '../config/alliance';
export const AI_ALLIANCE_MEMBER_CAP = botAllianceMemberMax();
/** At most this many rival alliances kingdom-wide, and at most one founded per zone, so alliances consolidate. */
export const AI_ALLIANCE_KINGDOM_CAP = 8;
export const AI_ALLIANCE_PER_ZONE_CAP = 1;
/** Kingdom-wide gap between two organic foundings (real minutes), so alliances do not all appear at once. */
const FOUND_GAP_MIN = 45;
const FOUND_GAP_SPREAD_MIN = 75;
/** Per-alliance gap between recruitment decisions (real minutes). */
const RECRUIT_GAP_MIN = 20;
const RECRUIT_GAP_SPREAD_MIN = 40;
/** Chance an eligible lord acts on a founding / joining opportunity on a given visit. */
const FOUND_CHANCE = 0.35;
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

const townOfBot = (s: GameState, id: string) => s.towns.find((t) => t.owner === id);
const mindOf = (s: GameState, id: string) => s.bots.find((b) => b.id === id);

/** Personality camps: warlike lords (raider, claimant) and builders / stewards (steward, castellan) band together. */
function campOf(p: BotMind['personality'] | undefined): 'war' | 'build' {
  return p === 'raider' || p === 'claimant' ? 'war' : 'build';
}

function isPlayerAlly(s: GameState, id: string): boolean {
  return !!s.alliance?.members.includes(id);
}

function inAiAlliance(s: GameState, id: string): boolean {
  return (s.kingdom?.aiAlliances ?? []).some((a) => a.members.includes(id));
}

/** Castle Lv 5+ and Embassy Lv 1+ (completed levels, not queued). */
export function aiAllianceReady(t: Town | undefined): boolean {
  return !!t && t.buildings.castle >= AI_ALLIANCE_CASTLE_REQ && (t.buildings.embassy ?? 0) >= AI_ALLIANCE_EMBASSY_REQ;
}

/** A bot that may found or join a rival alliance: a real bot lord, not the player's ally, not already in a rival alliance, Embassy-ready. */
export function canBotJoinAiAlliance(s: GameState, id: string): boolean {
  if (id === 'player' || !mindOf(s, id)) return false;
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

function zoneOfBot(s: GameState, id: string): number {
  const t = townOfBot(s, id);
  return t ? zoneAt(t.x, t.y) : -1;
}

/** Zones an alliance can recruit from: its members' zones, plus zones reached through gates its members hold. */
function allianceZones(s: GameState, ai: AiAlliance): Set<number> {
  const zones = new Set<number>();
  if (typeof ai.homeZone === 'number') zones.add(ai.homeZone);
  for (const m of ai.members) {
    const z = zoneOfBot(s, m);
    if (z < 0) continue;
    zones.add(z);
    for (const r of reachableZones(s, m, z)) zones.add(r);
  }
  return zones;
}

function allianceCamp(s: GameState, ai: AiAlliance): 'war' | 'build' {
  let war = 0, build = 0;
  for (const m of ai.members) (campOf(mindOf(s, m)?.personality) === 'war' ? war++ : build++);
  return war > build ? 'war' : 'build';
}

/** Open rival alliances with room, ranked for a candidate: same zone first, then reachable zones, compatible camp first, fuller first. */
function alliancesFor(s: GameState, id: string): AiAlliance[] {
  const z = zoneOfBot(s, id);
  const camp = campOf(mindOf(s, id)?.personality);
  const scored: { ai: AiAlliance; score: number }[] = [];
  for (const ai of s.kingdom?.aiAlliances ?? []) {
    if (ai.members.length === 0 || ai.members.length >= AI_ALLIANCE_MEMBER_CAP) continue;
    const zones = allianceZones(s, ai);
    const sameZone = ai.members.some((m) => zoneOfBot(s, m) === z) || ai.homeZone === z;
    if (!sameZone && !zones.has(z)) continue;
    let score = sameZone ? 100 : 40;
    if (allianceCamp(s, ai) === camp) score += 30;
    score += ai.members.length * 3;
    scored.push({ ai, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((x) => x.ai);
}

function report(s: GameState, title: string, lines: string[], at: number) {
  s.reports.push({ id: 'r' + (s.nextId++).toString(36), at, kind: 'info', title, lines });
  if (s.reports.length > 200) s.reports.splice(0, s.reports.length - 200);
}

function lordName(s: GameState, id: string): string {
  return townOfBot(s, id)?.name ?? 'A rival lord';
}

function join(s: GameState, ai: AiAlliance, id: string, now: number) {
  ai.members.push(id);
  ai.nextRecruitAt = now + (RECRUIT_GAP_MIN + arand(s) * RECRUIT_GAP_SPREAD_MIN) * MIN;
  report(s, lordName(s, id) + ' joined [' + ai.tag + '] ' + ai.name, [lordName(s, id) + ' swore to [' + ai.tag + '] ' + ai.name + ' (' + ai.members.length + ' / ' + AI_ALLIANCE_MEMBER_CAP + ' members).'], now);
}

function found(s: GameState, id: string, now: number): AiAlliance {
  const k = s.kingdom!;
  const ident = pickIdentity(s);
  let n = k.aiAlliances.length + 1;
  let aid = 'ai_org_' + n;
  while (k.aiAlliances.some((a) => a.id === aid)) aid = 'ai_org_' + ++n;
  const ai: AiAlliance = {
    id: aid, name: ident.name, tag: ident.tag, members: [id], organic: true, foundedAt: now,
    homeZone: zoneOfBot(s, id), founder: id, nextRecruitAt: now + (RECRUIT_GAP_MIN + arand(s) * RECRUIT_GAP_SPREAD_MIN) * MIN,
  };
  k.aiAlliances.push(ai);
  k.aiPolitics = { nextFoundAt: now + (FOUND_GAP_MIN + arand(s) * FOUND_GAP_SPREAD_MIN) * MIN };
  const ts = territoryState(s);
  if (!ts.alliances.some((a) => a.allianceKey === ai.id)) ts.alliances.push({ allianceKey: ai.id, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: now, breaches: [] });
  report(s, 'New rival alliance: [' + ai.tag + '] ' + ai.name, [lordName(s, id) + ' founded [' + ai.tag + '] ' + ai.name + '.'], now);
  return ai;
}

function zoneHasRoomForAlliance(s: GameState, z: number): boolean {
  const k = s.kingdom!;
  if (k.aiAlliances.length >= AI_ALLIANCE_KINGDOM_CAP) return false;
  const foundedHere = k.aiAlliances.filter((a) => a.homeZone === z || a.members.some((m) => zoneOfBot(s, m) === z)).length;
  return foundedHere < AI_ALLIANCE_PER_ZONE_CAP;
}

/** Nearby peers: Embassy-ready lords, or growing lords (Castle Lv 3+) who will be ready soon, in the same zone. */
function nearbyPeers(s: GameState, id: string): number {
  const z = zoneOfBot(s, id);
  let n = 0;
  for (const b of s.bots) {
    if (b.id === id || isPlayerAlly(s, b.id)) continue;
    const t = townOfBot(s, b.id);
    if (!t || zoneAt(t.x, t.y) !== z) continue;
    if (aiAllianceReady(t) || t.buildings.castle >= 3) n++;
  }
  return n;
}

/**
 * Organic alliance decisions for one awake bot, called from that bot's own visit.
 * Unaffiliated Embassy-ready lords join a fitting open alliance or found one; alliance members recruit compatible neighbours.
 */
export function botConsiderAlliance(s: GameState, botId: string, now: number): void {
  const k = s.kingdom;
  if (!k) return;
  if (!Array.isArray(k.aiAlliances)) k.aiAlliances = [];
  const key = allianceKeyOf(s, botId);
  const mine = k.aiAlliances.find((a) => a.id === key);
  if (mine) { recruit(s, mine, botId, now); return; }
  if (!canBotJoinAiAlliance(s, botId)) return;

  const options = alliancesFor(s, botId);
  if (options.length) {
    if (arand(s) < JOIN_CHANCE) join(s, options[0], botId, now);
    return;
  }
  // No open compatible alliance in reach: consider founding.
  if (k.aiPolitics && now < k.aiPolitics.nextFoundAt) return;
  const z = zoneOfBot(s, botId);
  if (!zoneHasRoomForAlliance(s, z)) return;
  if (nearbyPeers(s, botId) < 1) return;
  if (arand(s) >= FOUND_CHANCE) return;
  found(s, botId, now);
}

/** An awake member looks for compatible unaffiliated Embassy-ready neighbours to invite (never the player's allies). */
function recruit(s: GameState, ai: AiAlliance, botId: string, now: number) {
  if (ai.members.length >= AI_ALLIANCE_MEMBER_CAP) return;
  if (typeof ai.nextRecruitAt === 'number' && now < ai.nextRecruitAt) return;
  const zones = allianceZones(s, ai);
  const memberZones = new Set(ai.members.map((m) => zoneOfBot(s, m)));
  if (typeof ai.homeZone === 'number') memberZones.add(ai.homeZone);
  const camp = allianceCamp(s, ai);
  const cands: { id: string; score: number }[] = [];
  for (const b of s.bots) {
    if (!canBotJoinAiAlliance(s, b.id)) continue;
    const z = zoneOfBot(s, b.id);
    const same = memberZones.has(z);
    if (!same && !zones.has(z)) continue;
    let score = same ? 100 : 40;
    if (campOf(b.personality) === camp) score += 30;
    const me = townOfBot(s, botId), t = townOfBot(s, b.id);
    if (me && t) score -= Math.hypot(me.x - t.x, me.y - t.y) / 1000;
    cands.push({ id: b.id, score });
  }
  ai.nextRecruitAt = now + (RECRUIT_GAP_MIN + arand(s) * RECRUIT_GAP_SPREAD_MIN) * MIN;
  if (!cands.length) return;
  cands.sort((a, b) => b.score - a.score);
  // Compatible lords accept readily; others only when nobody compatible is around.
  const best = cands[0];
  const compatible = campOf(mindOf(s, best.id)?.personality) === camp;
  if (!compatible && arand(s) < 0.5) return;
  join(s, ai, best.id, now);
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
      if (!spotOpenForFortress(s, x, y, zone)) continue;
      if (!canPlaceFortress(s, ai.members[0], x, y).ok) continue;
      return { x, y };
    }
  }
  return null;
}
