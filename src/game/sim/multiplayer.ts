import { migrateBotRoutines, setHumanPresence } from './botRoutine';
import { grantJoinMove, reconcileJoinMoves, joinMoveTimeLeft, JOIN_MOVE_COOLDOWN_MS, grantStarterAllianceMove, migrateStarterAllianceMoves } from './allianceJoinMove';
import { multiplayerAllianceReadIds, multiplayerIncomingRallies } from './pushAllianceView';
import { migrateAllianceHoldings } from './allianceHoldings';
import { holdsForLord } from './kingdom';
import { allianceReadIds, retainedWarAlertReads, sameAlertIds, validWarAlertIds, type EnemyRally } from './allianceWarAlerts';
import { hideBotGrowth } from './botGrowth';
import { UNITS } from '../config/units';
import { unitUnlocked, unitLockText } from './city';
import { migrateWallDurability } from './wallDurability';
import { crossZoneBlock } from './kingdom';
import { attachRankingsWorld, migrateWorldRankings, refreshRankings } from './rankings';
import { attachPowerWorld, powerTotals } from './power';
// Multi-human simulation foundation for the persistent Multiplayer Realm (Step 1).
//
// The shared world is an ordinary GameState run by the same pure engine as Solo mode. The engine is written around one
// human lord whose owner id is 'player', so every human is stored under a stable owner key ('mp:<userId>') and is
// temporarily "bound" as 'player' (with that lord's private data swapped in) whenever the engine must act or report
// from that lord's point of view. Between calls the stored world never contains a 'player' owner.
import type { BuildingId } from '../config/buildings';
import type { UnitId } from '../config/units';
import type { HeroId, ResearchId } from '../config/heroes';
import { ENERGY, MAP_SPACING } from '../config/world';
import { heroHallEnergy } from '../config/progression';
import type { GameState, Town, Hero, Quest, Report, HuntProgress, CityFeatures, TutorialState, MarchKind, Troops, BotMind } from './types';
import type { AllianceState } from './allianceTypes';
import { migrateTerritoryV2, migrateGateWatchposts, attachFortressMoveWorld, type AllianceTerritory } from './territory';
import { cleanupAutoSeededTerritory } from './mpTerritoryCleanup';
import {
  reconcileMarchRoutes, newGame, tick, upgradeBuilding, trainTroops, startResearch, startMarch, claimQuest,
  healWounded, recallMarch, useSpeedup, unlockHero, grantChapterXp,
  sanitizeMapPlacement, migrateMonsterRoster, migrateResearchTree, migrateHuntProgress,
  ensureProgressiveApexBosses, migrateMonsterRoam, migrateHeroesGear, migrateLandmarks,
  migrateAlliances, migrateKingdom, migrateRoyal, migrateTrade, migrateOverhaul, migrateCastleSieges,
  type MarchRequest, type SpeedupTarget,
} from './engine';
import { migrateCityBuildings } from './city';
import { hideBotArena } from './heroTraining';
import { migrateReportsSeen, sortReports, validReportIds } from './reports';
import { migrateTrainedScouts, seedTownScouts } from './trainedScouts';
import { migrateTutorial, syncTutorialProgress, completedTutorial } from './tutorial';
import { claimChapterObjective, claimChapterChest, type ChapterState } from './chapters';
import { createAlliance, leaveAlliance, allianceOf } from './alliances';
import {   zoneAt, zoneBounds, OUTER_ZONE_IDS, tooCloseToGate, gatesOf, towersOf,
  footprintNearBlocked, CASTLE_TERRAIN_MARGIN, topUpMapResources,
} from './kingdom';
import { relocationTerrainReason } from './relocation';
import { landmarksOf } from './landmarks';
import { sendScout, isScoutReport, scoutTargetFacts, type ScoutIntel } from './scout';
import { startExpedition, normalizeExpeditionCooldowns } from './expeditions';
import { parseExpeditionCommand, type ExpeditionCommand } from './expeditionCommand';
import { ensureBotOffers } from './diplomacy';
import { attachScoutWorld, privateAlliance, mpScoutBlock, tierLimitedIntel } from './multiplayerScout';
import { attachHumanAlliances, publicHumanAlliances } from './humanAlliances';
import type { PlayerPush, PushCategory, PushDevice } from './pushShared';
import { humanAllyRalliesFor } from './mpAlliance';
import { deriveWarAlerts, type ExtraAllianceRallies } from './allianceWarAlerts';
import { parseGameAction, runGameAction, type GameActionCommand } from './gameAction';
import { dropRetiredEmbassyActions } from './legacyEmbassy';
import { foreignGarrisonRows, returnAidForLeaver, sharedAllianceSize } from './mpReinforce';

export const MULTIPLAYER_VERSION = 1;
/** Human castles keep at least this many px from every Mountain Pass Gate (stricter than the 340 px solo rule). */
export const MP_GATE_CLEARANCE = 342;
export const MP_OWNER_PREFIX = 'mp:';
import { allianceMemberMax } from '../config/alliance';
export { allianceMemberMax };
export const ALLIANCE_MAX_MEMBERS = allianceMemberMax();
const HOST_KEY = 'mp:__host__';

export interface AllianceChatMessage {
  id: string; userId: string; lordName: string; text: string; at: number;
  /** Immutable server-copied scout report. */
  scout?: { reportId: string; intel: ScoutIntel };
}
const ALLIANCE_CHAT_CAP = 100;
export const SHARED_SCOUT_REPORT_CAP = 20;

function appendAllianceChat(al: MultiplayerAlliance, message: AllianceChatMessage): void {
  al.chat.push(message);
  let shared = al.chat.filter((c) => c.scout).length;
  if (shared > SHARED_SCOUT_REPORT_CAP) {
    al.chat = al.chat.filter((c) => {
      if (c.scout && shared > SHARED_SCOUT_REPORT_CAP) { shared--; return false; }
      return true;
    });
  }
  if (al.chat.length > ALLIANCE_CHAT_CAP) al.chat.splice(0, al.chat.length - ALLIANCE_CHAT_CAP);
}

/** A player-founded alliance in the shared realm. */
export interface MultiplayerAlliance {
  id: string;
  name: string;
  tag: string;
  leaderId: string;
  /** Human userIds. */
  members: string[];
  /** Stable owner keys or allied lord ids appointed as Generals. */
  generals?: string[];
  chat: AllianceChatMessage[];
  createdAt: number;
}

/** Everything the engine keeps per human lord rather than per town. */
interface LordPrivate {
  heroes: Hero[];
  energy: number;
  energyUpdatedAt: number;
  quests: Quest[];
  reports: Report[];
  reportsSeenIds?: string[];
  speedups: number;
  materials: number;
  medals: number;
  gearBag?: GameState['gearBag'];
  tutorial: TutorialState;
  huntProgress?: HuntProgress;
  city?: CityFeatures;
  stats: GameState['stats'];
  alliance?: AllianceState;
  chapters?: GameState['chapters'];
  /** Ids of landmarks / gates / towers this lord has scouted. */
  scouted: string[];
}

export interface HumanPlayerRecord extends LordPrivate {
  /** This player's read alliance alerts. Kept only on the player record and never shared with other lords. */
  warAlertsRead?: string[];
  userId: string;
  lordName: string;
  /** Stable owner key of this lord's castle in the shared world. */
  ownerKey: string;
  townId: string;
  joinedAt: number;
  allianceId: string | null;
}

export interface MultiplayerWorld {
  version: 1;
  seed: number;
  createdAt: number;
  state: GameState;
  players: Record<string, HumanPlayerRecord>;
  alliances: MultiplayerAlliance[];
  nextSeq: number;
  /** Private data of the neutral host lord that stands in for 'player' while the realm has no humans. */
  host: LordPrivate;
  hostTown: Town | null;
  /** userId currently bound as 'player' (transient; normally null between calls). */
  bound?: string | null;
  /** Server-only push subscriptions and preferences, by user id. Never projected to clients. */
  push?: Record<string, PlayerPush>;
  /** Transient: alliance member ids lent to the bound lord from fellow human members. Never serialized. */
  lent?: string[];
  /** Set once existing players have been excused from the guided tutorial. */
  mpTutorialReady?: boolean;
  /** Set once automatically seeded human alliance territory has been cleaned up. */
  mpTerritoryCleanupV1?: boolean;
}

type Ext = GameState;

const clone = <T,>(v: T): T => structuredClone(v);

/** Replace exact string values (and object keys) using `map`, throughout a JSON-like tree. */
function remap(value: unknown, map: Record<string, string>): void {
  const mk = Object.keys(map);
  if (mk.length === 2 && Object.prototype.hasOwnProperty.call(map, mk[0]) && Object.prototype.hasOwnProperty.call(map, mk[1])) {
    remapTwo(value, map, mk[0], mk[1], map[mk[0]], map[mk[1]]);
    return;
  }
  remapGeneric(value, map);
}

/** Same traversal as remapGeneric, specialized for the two ids used when binding a lord. */
function remapTwo(value: unknown, map: Record<string, string>, a: string, b: string, av: string, bv: string): void {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const v = value[i];
      if (typeof v === 'string') {
        if (v === a) value[i] = av;
        else if (v === b) value[i] = bv;
      } else if (v && typeof v === 'object') remapTwo(v, map, a, b, av, bv);
    }
    return;
  }
  if (!value || typeof value !== 'object') return;
  const obj = value as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (k === 'botGrowth' && Array.isArray(obj.towns) && Array.isArray(obj.bots)) continue;
    const v = obj[k];
    if (typeof v === 'string') {
      if (v === a) obj[k] = av;
      else if (v === b) obj[k] = bv;
    } else if (v && typeof v === 'object') remapTwo(v, map, a, b, av, bv);
    if (k === a || k === b) {
      const m = k === a ? av : bv;
      if (m !== undefined && m !== k) { obj[m] = obj[k]; delete obj[k]; }
    }
  }
}

function remapGeneric(value: unknown, map: Record<string, string>): void {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const v = value[i];
      if (typeof v === 'string') { if (map[v] !== undefined) value[i] = map[v]; }
      else if (v && typeof v === 'object') remapGeneric(v, map);
    }
    return;
  }
  if (!value || typeof value !== 'object') return;
  const obj = value as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    // Hidden bot development records contain only bot IDs, chapter IDs, troops and counters.
    if (k === 'botGrowth' && Array.isArray(obj.towns) && Array.isArray(obj.bots)) continue;
    const v = obj[k];
    if (typeof v === 'string') { if (map[v] !== undefined) obj[k] = map[v]; }
    else if (v && typeof v === 'object') remapGeneric(v, map);
    if (map[k] !== undefined && map[k] !== k) { obj[map[k]] = obj[k]; delete obj[k]; }
  }
}

/** Copy the world for one viewer without first copying data that every projection removes. */
function cloneProjection(s: GameState): GameState {
  const src = s as unknown as Record<string, unknown>;
  const hidden = src.bots;
  const omitted = ['botLifeCheckedAt', 'botRelations', 'botGrowth', 'botRoutineV1', 'botHumanPresence', 'botRallyTimes', 'botArena', 'botCastleLimits', 'diplomaticConflicts', 'rankings'].filter((k) => Object.prototype.hasOwnProperty.call(src, k));
  const saved = omitted.map((k) => src[k]);
  let view: GameState;
  try {
    src.bots = Array.isArray(hidden) ? [] : hidden;
    for (const k of omitted) src[k] = undefined;
    view = clone(s);
  } finally {
    src.bots = hidden;
    omitted.forEach((k, i) => { src[k] = saved[i]; });
  }
  if (Array.isArray(hidden)) view.bots = redactBots(hidden as GameState['bots']);
  return view;
}

function scoutables(s: GameState): { id: string; scouted?: boolean }[] {
  return [...(s.landmarks ?? []), ...gatesOf(s), ...towersOf(s), ...(s.trade?.docks ?? [])];
}

function takePrivate(s: GameState): LordPrivate {
  const p: LordPrivate = {
    heroes: s.heroes, energy: s.energy, energyUpdatedAt: s.energyUpdatedAt, quests: s.quests, reports: s.reports,
    speedups: s.speedups, materials: s.materials, medals: s.medals, tutorial: s.tutorial, stats: s.stats,
    scouted: scoutables(s).filter((x) => x.scouted).map((x) => x.id),
  };
  if (s.reportsSeenIds) p.reportsSeenIds = s.reportsSeenIds;
  if (s.gearBag) p.gearBag = s.gearBag;
  if (s.huntProgress) p.huntProgress = s.huntProgress;
  if (s.city) p.city = s.city;
  if (s.alliance) p.alliance = s.alliance;
  if ((s as Ext).chapters) p.chapters = (s as Ext).chapters;
  return p;
}

function putPrivate(s: GameState, p: LordPrivate): void {
  s.heroes = p.heroes; s.energy = p.energy; s.energyUpdatedAt = p.energyUpdatedAt; s.quests = p.quests; s.reports = p.reports;
  s.speedups = p.speedups; s.materials = p.materials; s.medals = p.medals; s.tutorial = p.tutorial; s.stats = p.stats;
  if (p.reportsSeenIds) s.reportsSeenIds = p.reportsSeenIds; else delete s.reportsSeenIds;
  if (p.gearBag) s.gearBag = p.gearBag; else delete s.gearBag;
  if (p.huntProgress) s.huntProgress = p.huntProgress; else delete s.huntProgress;
  if (p.city) s.city = p.city; else delete s.city;
  if (p.alliance) s.alliance = p.alliance; else delete s.alliance;
  if (p.chapters) (s as Ext).chapters = p.chapters; else delete (s as Ext).chapters;
  const seen = new Set(p.scouted ?? []);
  for (const x of scoutables(s)) x.scouted = seen.has(x.id);
}

function detachPrivate(s: GameState): void {
  s.heroes = []; s.quests = []; s.reports = [];
  delete s.reportsSeenIds; delete s.gearBag; delete s.huntProgress; delete s.city; delete s.alliance;
  delete (s as Ext).chapters;
}

/** Every human lord's own castle is immune to vassalage, whichever lord is bound as 'player'. */
function clearHumanVassalage(w: MultiplayerWorld): void {
  const keys = new Set(Object.values(w.players).map((p) => p.ownerKey));
  for (const t of w.state.towns) {
    if (!keys.has(t.owner) && t.owner !== 'player') continue;
    if (t.owner === 'player' && (!w.bound || !w.players[w.bound])) continue;
    if (t.vassalOf || t.vassalSince !== undefined || t.tributeAt !== undefined) { delete t.vassalOf; delete t.vassalSince; delete t.tributeAt; }
  }
}

function boundId(w: MultiplayerWorld): string | null {
  if (w.bound) return w.bound;
  return null;
}

/** Remove whoever is 'player' from the engine view, restoring stable owner keys. */
function unbind(w: MultiplayerWorld): void {
  const s = w.state;
  const cur = boundId(w);
  const hasPlayer = s.towns.some((t) => t.owner === 'player');
  if (!hasPlayer && !w.bound) { w.bound = null; return; }
  if (cur !== null && w.players[cur]) releaseLentMembers(w);
  const priv = takePrivate(s);
  if (cur === null) {
    w.host = priv;
    const hostTown = s.towns.find((t) => t.owner === 'player');
    if (hostTown) { hostTown.owner = HOST_KEY; w.hostTown = hostTown; s.towns = s.towns.filter((t) => t !== hostTown); }
  } else if (w.players[cur]) {
    const rec = w.players[cur];
    Object.assign(rec, priv);
    remap(s, { player: rec.ownerKey, town_player: rec.townId });
    stabilizeTerritoryKeys(w);
  }
  // The previous lord's private data stays referenced by `s` until the next bind; detach it so the next
  // lord's id remapping can never rewrite another lord's reports, heroes, quests or alliance records.
  detachPrivate(s);
  w.bound = null;
}

function bind(w: MultiplayerWorld, userId: string | null): void {
  const s = w.state;
  attachScoutWorld(w, { switchTo: (id) => { unbind(w); bind(w, id); } });
  attachHumanAlliances(w);
  attachPowerWorld(w);
  attachRankingsWorld(w);
  attachFortressMoveWorld(s, {
    alliances: () => {
      const out = [];
      for (const p of Object.values(w.players)) {
        const a = privateAlliance(w, p);
        if (a) out.push(a);
      }
      if (w.bound && w.host?.alliance) out.push(w.host.alliance);
      return out;
    },
    isLeader: () => {
      const al = sharedAllianceOf(w, boundId(w));
      return !al || al.leaderId === boundId(w);
    },
  });
  if (boundId(w) === userId && s.towns.some((t) => t.owner === 'player')) return;
  unbind(w);
  if (userId === null) {
    if (w.hostTown) { w.hostTown.owner = 'player'; w.hostTown.id = 'town_player'; s.towns.push(w.hostTown); }
    putPrivate(s, clone(w.host));
  } else {
    const rec = w.players[userId];
    remap(s, { [rec.ownerKey]: 'player', [rec.townId]: 'town_player' });
    putPrivate(s, clone(rec));
  }
  w.bound = userId;
  if (userId !== null) lendAllianceMembers(w, userId);
  bindTerritoryKeys(w, userId);
}

/** Run `fn` with `userId` installed as the engine's 'player', then restore the stable shared layout. */
function withPlayer<T>(w: MultiplayerWorld, userId: string, fn: (s: GameState) => T): T {
  bind(w, userId);
  try { return fn(w.state); } finally { unbind(w); }
}


// ---------- shared human alliances inside the engine ----------
function sharedAllianceOf(w: MultiplayerWorld, userId: string | null | undefined): MultiplayerAlliance | undefined {
  if (!userId) return undefined;
  const rec = w.players[userId];
  if (!rec?.allianceId) return undefined;
  const al = w.alliances.find((x) => x.id === rec.allianceId);
  return al && al.members.includes(userId) ? al : undefined;
}

/** Stable territory key of a human lord while nobody is bound: their shared alliance id, else their owner key. */
function stableTerritoryKey(w: MultiplayerWorld, userId: string): string {
  return sharedAllianceOf(w, userId)?.id ?? w.players[userId].ownerKey;
}

function userOfOwnerKey(w: MultiplayerWorld, key: string): string | undefined {
  for (const p of Object.values(w.players)) if (p.ownerKey === key) return p.userId;
  return undefined;
}

/** While a human is bound, fellow human members (and AI lords they recruited) count as that lord's allies. */
function lendAllianceMembers(w: MultiplayerWorld, userId: string): void {
  w.lent = [];
  const al = sharedAllianceOf(w, userId);
  const s = w.state;
  if (!al || !s.alliance) return;
  const a = s.alliance;
  a.founded = true; a.name = al.name; a.tag = al.tag;
  const lend = (id: string) => { if (id !== 'player' && !a.members.includes(id)) { a.members.push(id); w.lent!.push(id); } };
  for (const m of al.members) {
    if (m === userId || !w.players[m]) continue;
    lend(w.players[m].ownerKey);
    for (const bot of w.players[m].alliance?.members ?? []) if (!bot.startsWith(MP_OWNER_PREFIX)) lend(bot);
  }
}

function releaseLentMembers(w: MultiplayerWorld): void {
  const lent = w.lent;
  w.lent = [];
  if (!lent?.length || !w.state.alliance) return;
  const set = new Set(lent);
  w.state.alliance.members = w.state.alliance.members.filter((m) => !set.has(m));
}

/** Unbound layout: territory of allied humans is keyed by the shared alliance id. */
function stabilizeTerritoryKeys(w: MultiplayerWorld): void {
  const list = w.state.territory?.alliances;
  if (!list) return;
  for (const a of list) {
    const uid = userOfOwnerKey(w, a.allianceKey);
    if (!uid) continue;
    const key = stableTerritoryKey(w, uid);
    if (key === a.allianceKey) continue;
    const existing = list.find((x) => x !== a && x.allianceKey === key);
    if (existing) mergeTerritory(existing, a);
    else a.allianceKey = key;
  }
  w.state.territory!.alliances = list.filter((a) => !(a as { merged?: boolean }).merged);
  normalizeStructureKeys(w);
}

/** Structures belong to the alliance territory that contains them, not to the lord who happened to build them. */
function normalizeStructureKeys(w: MultiplayerWorld): void {
  for (const a of w.state.territory?.alliances ?? []) {
    if (a.allianceKey !== 'player' && !w.alliances.some((al) => al.id === a.allianceKey) && !userOfOwnerKey(w, a.allianceKey)) continue;
    for (const st of a.structures) if (st.allianceKey !== a.allianceKey) st.allianceKey = a.allianceKey;
  }
}

function mergeTerritory(into: AllianceTerritory, from: AllianceTerritory): void {
  into.structures.push(...from.structures.filter((st) => !into.structures.some((x) => x.id === st.id)));
  into.treasury = into.treasury ?? { wood: 0, stone: 0, gold: 0 };
  for (const k of ['wood', 'stone', 'gold'] as const) into.treasury[k] += from.treasury?.[k] ?? 0;
  into.breaches = [...(into.breaches ?? []), ...(from.breaches ?? [])];
  if (from.research) {
    into.research = into.research ?? {};
    for (const [k, v] of Object.entries(from.research) as [keyof NonNullable<AllianceTerritory['research']>, number][]) {
      into.research[k] = Math.max(into.research[k] ?? 0, v ?? 0);
    }
  }
  if (!into.activeResearch && from.activeResearch) into.activeResearch = from.activeResearch;
  if (from.researchFeed?.length) {
    const merged = [...(into.researchFeed ?? []), ...from.researchFeed];
    merged.sort((a, b) => b.at - a.at);
    into.researchFeed = merged.slice(0, 20);
  }
  if (from.fortressMove) {
    if (!into.fortressMove && into.structures.some((st) => st.id === from.fortressMove!.fromId)) into.fortressMove = from.fortressMove;
    else for (const k of ['wood', 'stone', 'gold'] as const) into.treasury[k] += from.fortressMove.paid[k];
  }
  if (from.fortressMoveReadyAt !== undefined) into.fortressMoveReadyAt = Math.max(into.fortressMoveReadyAt ?? 0, from.fortressMoveReadyAt);
  (from as { merged?: boolean }).merged = true;
}

/** Bound layout: the bound lord's alliance territory is keyed 'player', as the Solo engine expects. */
function bindTerritoryKeys(w: MultiplayerWorld, userId: string | null): void {
  try { bindOwnTerritoryKeys(w, userId); } finally { normalizeStructureKeys(w); }
}

function bindOwnTerritoryKeys(w: MultiplayerWorld, userId: string | null): void {
  const list = w.state.territory?.alliances;
  if (!list || userId === null || !w.players[userId]) return;
  const key = stableTerritoryKey(w, userId);
  const al = sharedAllianceOf(w, userId);
  const legacy = new Set((al?.members ?? []).map((m) => w.players[m]?.ownerKey).filter((k): k is string => !!k));
  for (const a of list) if (a.allianceKey !== key && legacy.has(a.allianceKey)) {
    const target = list.find((x) => x !== a && x.allianceKey === key);
    if (target) mergeTerritory(target, a); else a.allianceKey = key;
  }
  w.state.territory!.alliances = list.filter((a) => !(a as { merged?: boolean }).merged);
  const mine = w.state.territory!.alliances.find((a) => a.allianceKey === key);
  if (!mine) return;
  const clash = w.state.territory!.alliances.find((a) => a !== mine && a.allianceKey === 'player');
  if (clash) { mergeTerritory(mine, clash); w.state.territory!.alliances = w.state.territory!.alliances.filter((a) => !(a as { merged?: boolean }).merged); }
  mine.allianceKey = 'player';
}

// ---------- world creation ----------
export function createMultiplayerWorld(seed = Math.floor(Math.random() * 1e9), now = Date.now()): MultiplayerWorld {
  const s = newGame(now, seed);
  s.multiplayer = true;
  s.botHumanPresence = [];
  for (const b of s.bots) if (b.routine) b.routine.timeZone = 'America/New_York';
  const hostTown = s.towns.find((t) => t.owner === 'player')!;
  const host = takePrivate(s);
  s.towns = s.towns.filter((t) => t !== hostTown);
  hostTown.owner = HOST_KEY;
  hostTown.id = 'town_host';
  return {
    version: 1, seed: s.seed, createdAt: now, state: s, players: {}, alliances: [], nextSeq: 1,
    host, hostTown, bound: null, mpTerritoryCleanupV1: true,
  };
}

function ownerKeyFor(userId: string): string { return MP_OWNER_PREFIX + userId; }

function cleanLordName(name: string | undefined, fallback: string): string {
  const n = (name ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);
  return n || fallback;
}

interface Occ { x: number; y: number; castle: boolean }

function occupants(s: GameState): Occ[] {
  const out: Occ[] = [];
  for (const t of s.towns) out.push({ x: t.x, y: t.y, castle: true });
  for (const n of s.nodes) if (n.respawnAt === null) out.push({ x: n.x, y: n.y, castle: false });
  for (const m of s.monsters) if (m.alive) out.push({ x: m.x, y: m.y, castle: false });
  for (const l of landmarksOf(s)) out.push({ x: l.x, y: l.y, castle: false });
  for (const g of gatesOf(s)) out.push({ x: g.x, y: g.y, castle: false });
  for (const t of towersOf(s)) out.push({ x: t.x, y: t.y, castle: false });
  for (const d of s.trade?.docks ?? []) out.push({ x: d.x, y: d.y, castle: false });
  for (const a of s.territory?.alliances ?? []) for (const st of a.structures) out.push({ x: st.x, y: st.y, castle: false });
  return out;
}

function spawnSpotOk(x: number, y: number, occ: Occ[], zone: number): boolean {
  if (zoneAt(x, y) !== zone) return false;
  if (relocationTerrainReason(x, y)) return false;
  if (tooCloseToGate(x, y, 'castle', MP_GATE_CLEARANCE)) return false;
  if (footprintNearBlocked(x, y, 'castle', CASTLE_TERRAIN_MARGIN)) return false;
  for (const o of occ) {
    const need = o.castle ? MAP_SPACING.castleCastle : MAP_SPACING.castleOther;
    if (Math.hypot(o.x - x, o.y - y) < need) return false;
  }
  return true;
}

function findSpawnSpot(w: MultiplayerWorld): { x: number; y: number } | null {
  const s = w.state;
  const occ = occupants(s);
  const humansPerZone = new Map<number, number>();
  for (const p of Object.values(w.players)) {
    const t = s.towns.find((x) => x.id === p.townId);
    if (t) { const z = zoneAt(t.x, t.y); humansPerZone.set(z, (humansPerZone.get(z) ?? 0) + 1); }
  }
  const zones = [...OUTER_ZONE_IDS].sort((a, b) => (humansPerZone.get(a) ?? 0) - (humansPerZone.get(b) ?? 0) || ((a + w.seed) % 8) - ((b + w.seed) % 8));
  for (const zone of zones) {
    const b = zoneBounds(zone);
    const cands: { x: number; y: number }[] = [];
    for (let y = b.y0 + 120; y <= b.y1 - 120; y += 30) {
      for (let x = b.x0 + 120; x <= b.x1 - 120; x += 30) if (spawnSpotOk(x, y, occ, zone)) cands.push({ x, y });
    }
    if (!cands.length) continue;
    // Spread newcomers out: prefer the candidate farthest from existing castles.
    let best = cands[0], bestD = -1;
    const step = Math.max(1, Math.floor(cands.length / 500));
    for (let i = 0; i < cands.length; i += step) {
      const c = cands[i];
      let d = Infinity;
      for (const o of occ) if (o.castle) d = Math.min(d, Math.hypot(o.x - c.x, o.y - c.y));
      if (d > bestD) { bestD = d; best = c; }
    }
    return best;
  }
  return null;
}

function freshChapters(): ChapterState {
  return { version: 1, claimed: [], chests: [], counters: { scouts: 0, rallies: 0, relocations: 0, palaceFights: 0, stageMoves: 0 } };
}

export function removeMultiplayerPlayer(world: MultiplayerWorld, userId: string): boolean {
  const rec = world.players[userId];
  if (!rec) return false;
  unbind(world);
  const s = world.state;
  s.towns = s.towns.filter((t) => t.id !== rec.townId && t.owner !== rec.ownerKey);
  s.marches = s.marches.filter((m) => m.owner !== rec.ownerKey);
  if (rec.allianceId) {
    const al = world.alliances.find((x) => x.id === rec.allianceId);
    if (al) {
      al.members = al.members.filter((m) => m !== userId);
      if (!al.members.length) world.alliances = world.alliances.filter((x) => x !== al);
      else if (al.leaderId === userId) al.leaderId = al.members[0];
    }
  }
  delete world.players[userId];
  if (s.botHumanPresence) s.botHumanPresence = s.botHumanPresence.filter((p) => p.owner !== rec.ownerKey);
  if (world.push) delete world.push[userId];
  return true;
}

/** A multiplayer world stays frozen until its first human player joins. */
export function isMultiplayerWorldPaused(world: MultiplayerWorld): boolean {
  return Object.keys(world.players).length === 0;
}

/** Move every absolute simulation timestamp forward by the time spent paused. */
function shiftPausedWorldTime(world: MultiplayerWorld, now: number): void {
  const delta = now - world.state.lastTick;
  if (delta <= 0) return;
  const seen = new WeakSet<object>();
  const isTimestamp = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 1_000_000_000_000 && v < 10_000_000_000_000;
  const excluded = new Set(['seed', 'rngState', 'nextId', 'nextSeq']);
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    const obj = v as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (excluded.has(k)) continue;
      const x = obj[k];
      if (isTimestamp(x)) obj[k] = x + delta;
      else if (x && typeof x === 'object') walk(x);
    }
  };
  walk(world);
  world.state.lastTick = now;
}

export function joinMultiplayerWorld(world: MultiplayerWorld, opts: { userId: string; lordName?: string; now?: number }): HumanPlayerRecord {
  const userId = String(opts?.userId ?? '').trim();
  if (!userId) throw new Error('A userId is required to join the realm.');
  if (world.players[userId]) return world.players[userId];
  unbind(world);
  const spot = findSpawnSpot(world);
  if (!spot) throw new Error('No open ground left in the outer zones.');
  if (isMultiplayerWorldPaused(world) && opts.now !== undefined) shiftPausedWorldTime(world, opts.now);
  const s = world.state;
  const seq = world.nextSeq++;
  const buildings = { ...(world.hostTown?.buildings ?? {}) } as Town['buildings'];
  for (const k of Object.keys(buildings) as BuildingId[]) buildings[k] = 0;
  buildings.castle = 1; buildings.farm = 1; buildings.lumber = 1; buildings.quarry = 1;
  const town: Town = {
    id: 'town_mp_' + seq, owner: ownerKeyFor(userId), name: cleanLordName(opts.lordName, 'Lord ' + seq),
    x: spot.x, y: spot.y, buildings,
    resources: { food: 400, wood: 400, stone: 320, gold: 160 }, troops: { militia: 40, archer: 10 }, wounded: {},
    buildQueue: [], trainQueue: [], healQueue: [], researchQueue: [], research: {}, siegeId: null,
  };
  seedTownScouts(town);
  grantStarterAllianceMove(town, s.lastTick);
  s.towns.push(town);
  const priv = clone(world.host);
  priv.reports = [];
  priv.reportsSeenIds = [];
  priv.scouted = [];
  priv.energyUpdatedAt = s.lastTick;
  priv.stats = { hunts: 0, gathers: 0, upgrades: 0, trained: 0, researched: 0 };
  priv.quests = (priv.quests ?? []).map((q) => ({ ...q, progress: 0, claimed: false }));
  priv.chapters = freshChapters();
  if (priv.alliance) {
    priv.alliance = {
      ...priv.alliance, founded: false, members: [], embassyGarrison: [], playerAid: [], rallies: [], alerts: [], call: null,
      pacts: [], pactProposals: [], diplomacyFeed: [], alliedRallies: [],
    };
  }
  world.players[userId] = {
    ...priv, userId, lordName: town.name, ownerKey: town.owner, townId: town.id, joinedAt: s.lastTick, allianceId: null,
  };
  setHumanPresence(s, town.owner, s.lastTick, false);
  withPlayer(world, userId, (st) => {
    st.reports = [{ id: 'r_welcome_' + seq, at: st.lastTick, kind: 'info', title: 'Welcome to the Multiplayer Realm', lines: ['Build up your castle, gather, hunt and meet the other lords of the realm.'] }];
    st.reportsSeenIds = st.reports.map((r) => r.id);
  });
  return world.players[userId];
}

// ---------- ticking ----------
interface Snap {
  builds: number; research: number;
  trainJobs: { unit: string; count: number; endsAt: number }[];
  gatherMarches: Map<string, boolean>;
}

const sumVals = (o: Record<string, number | undefined>) => Object.values(o).reduce((a: number, v) => a + (v ?? 0), 0);

function snap(s: GameState, ownerKey: string, t: Town): Snap {
  const gatherMarches = new Map<string, boolean>();
  for (const m of s.marches) if (m.owner === ownerKey && m.kind === 'gather') gatherMarches.set(m.id, m.phase === 'returning');
  const trainJobs = [...t.trainQueue, ...(t.trainNext ? [{ unit: t.trainNext.unit, count: t.trainNext.count, endsAt: Infinity }] : [])]
    .map((j) => ({ unit: j.unit as string, count: j.count, endsAt: (j as { endsAt: number }).endsAt }));
  return { builds: sumVals(t.buildings), research: sumVals(t.research as Record<string, number>), trainJobs, gatherMarches };
}

function bumpQuest(p: LordPrivate, track: Quest['track'], n = 1) {
  for (const q of p.quests) if (q.track === track) q.progress = Math.min(q.goal, q.progress + n);
}

function nextHumanMarchEvent(w: MultiplayerWorld, ids: string[], target: number): { at: number; userId: string } | null {
  const s = w.state;
  const ownerToUser = new Map(ids.map((id) => [w.players[id].ownerKey, id]));
  let best: { at: number; userId: string } | null = null;
  for (const m of s.marches) {
    const uid = ownerToUser.get(m.owner);
    if (!uid) continue;
    const at = m.phase === 'gathering' ? m.gatherDoneAt : m.phase === 'besieging' ? null : m.arriveAt;
    if (at === null || at === undefined || at > target) continue;
    if (!best || at < best.at) best = { at, userId: uid };
  }
  return best;
}

/**
 * Advance the shared realm by `dtSeconds` of real time: every human castle (production, queues, energy, marches),
 * all AI bots, organic AI alliances, diplomacy, territory and the Grand Palace Siege.
 */
export function tickMultiplayerWorld(world: MultiplayerWorld, dtSeconds: number): void {
  if (isMultiplayerWorldPaused(world)) return;
  unbind(world);
  if (!world.state.botRoutineV1) migrateBotRoutines(world.state);
  clearHumanVassalage(world);
  const s = world.state;
  const ids = Object.keys(world.players);
  const target = s.lastTick + Math.max(0, dtSeconds) * 1000;
  if (target <= s.lastTick) return;
  const start = s.lastTick;
  const prevFeedIds = new Map<string, Set<string>>();
  for (const id of ids) {
    const feed = world.players[id].alliance?.diplomacyFeed ?? [];
    prevFeedIds.set(id, new Set(feed.map((e) => e.id)));
  }
  const before = new Map<string, Snap>();
  for (const id of ids) {
    const rec = world.players[id];
    const t = s.towns.find((x) => x.id === rec.townId);
    if (t) before.set(id, snap(s, rec.ownerKey, t));
  }
  const energyBefore = new Map(ids.map((id) => [id, world.players[id].energy]));
  const boundMs = new Map<string, number>();
  let lastBound: string | null = null;
  const runTo = (to: number, who: string) => {
    if (to <= s.lastTick) { bind(world, who); tick(s, to); return; }
    bind(world, who);
    const from = s.lastTick;
    tick(s, to);
    boundMs.set(who, (boundMs.get(who) ?? 0) + (s.lastTick - from));
    lastBound = who;
  };
  let guard = 0;
  while (s.lastTick < target && guard++ < 200_000) {
    const next = nextHumanMarchEvent(world, ids, target);
    if (!next) break;
    if (next.at - 1 > s.lastTick) runTo(next.at - 1, ids[0]);
    runTo(Math.max(next.at, s.lastTick), next.userId);
    unbind(world);
  }
  if (s.lastTick < target) runTo(target, ids[0]);
  unbind(world);
  routeDiplomacyFeeds(world, ids, prevFeedIds);
  const elapsed = s.lastTick - start;

  for (const id of ids) {
    const rec = world.players[id];
    const t = s.towns.find((x) => x.id === rec.townId);
    const b = before.get(id);
    if (!t || !b) continue;
    if (id !== lastBound || ids.length > 1) {
      // Quest credit for completions that happened while another lord was the engine's 'player'.
      if (id !== lastBound) {
        const a = snap(s, rec.ownerKey, t);
        const up = Math.max(0, a.builds - b.builds);
        if (up) { bumpQuest(rec, 'upgrade', up); rec.stats.upgrades += up; }
        const rs = Math.max(0, a.research - b.research);
        if (rs) { bumpQuest(rec, 'research', rs); rec.stats.researched += rs; }
        const stillQueued = new Map<string, number>();
        for (const j of a.trainJobs) stillQueued.set(j.unit + '@' + j.count, (stillQueued.get(j.unit + '@' + j.count) ?? 0) + 1);
        for (const j of b.trainJobs) {
          const k = j.unit + '@' + j.count;
          const left = stillQueued.get(k) ?? 0;
          if (left > 0) { stillQueued.set(k, left - 1); continue; }
          bumpQuest(rec, 'train', j.count); rec.stats.trained += j.count;
        }
        let gathers = 0;
        for (const [mid, wasReturning] of b.gatherMarches) {
          if (!s.marches.some((m) => m.id === mid) && wasReturning) gathers++;
        }
        if (gathers) { bumpQuest(rec, 'gather', gathers); rec.stats.gathers += gathers; }
      }
    }
    // Energy: the engine regenerated it only while this lord was bound.
    const e0 = energyBefore.get(id) ?? rec.energy;
    const missing = elapsed - (boundMs.get(id) ?? 0);
    if (missing > 0 && e0 < rec.energy + 1e9) {
      const emax = ENERGY.baseMax + heroHallEnergy(t.buildings.herohall);
      if (rec.energy < emax) rec.energy = Math.min(emax, rec.energy + missing / (ENERGY.regenRealMinutes * 60_000) * (t.buildings.herohall >= 24 ? 1.10 : 1));
    }
    rec.energyUpdatedAt = s.lastTick;
  }
  for (const id of ids) {
    if (world.players[id].tutorial?.active) withPlayer(world, id, (s) => { syncTutorialProgress(s); });
  }
  reconcileJoinMoves(world.state, world.state.lastTick);
  attachRankingsWorld(world);
  refreshRankings(world.state, world.state.lastTick);
  pruneMultiplayerWarAlertsRead(world);
}

const MP_DIPLOMACY_FEED_CAP = 30;

function isRealmWideDiplomacyEntry(entry: { kind: string; text: string }): boolean {
  if (entry.kind === 'coalition' || entry.kind === 'counter') return true;
  // Proposals and pacts belong to their recipient and that lord's alliance.
  if (entry.kind === 'proposal' || entry.kind === 'pact') return false;
  return !/\b(you|your)\b/i.test(entry.text);
}

export function routeDiplomacyFeeds(world: MultiplayerWorld, ids: string[], prevFeedIds: Map<string, Set<string>>): void {
  if (ids.length <= 1) return;
  for (const srcId of ids) {
    const src = world.players[srcId];
    const srcFeed = src.alliance?.diplomacyFeed;
    if (!srcFeed?.length) continue;
    const prev = prevFeedIds.get(srcId) ?? new Set<string>();
    const fresh = srcFeed.filter((e) => !prev.has(e.id));
    if (!fresh.length) continue;
    const srcAl = src.allianceId ? world.alliances.find((a) => a.id === src.allianceId) : undefined;
    const srcLabel = srcAl ? '[' + srcAl.tag + '] ' + srcAl.name : src.lordName;
    for (const entry of fresh) {
      const realmWide = isRealmWideDiplomacyEntry(entry);
      for (const dstId of ids) {
        if (dstId === srcId) continue;
        const dst = world.players[dstId];
        const sameAlliance = !!src.allianceId && dst.allianceId === src.allianceId;
        if (!realmWide && !sameAlliance) continue;
        if (!dst.alliance) continue;
        if (!Array.isArray(dst.alliance.diplomacyFeed)) dst.alliance.diplomacyFeed = [];
        if (dst.alliance.diplomacyFeed.some((e) => e.id === entry.id)) continue;
        const text = sameAlliance
          ? entry.text
          : entry.text.replace(/\byour alliance\b/gi, srcLabel);
        dst.alliance.diplomacyFeed.unshift({ ...entry, text });
        dst.alliance.diplomacyFeed.sort((a, b) => b.at - a.at);
        if (dst.alliance.diplomacyFeed.length > MP_DIPLOMACY_FEED_CAP) {
          dst.alliance.diplomacyFeed.length = MP_DIPLOMACY_FEED_CAP;
        }
      }
    }
  }
}

// ---------- commands ----------
export type PlayerCommand =
  | { type: 'upgrade_building'; building: BuildingId }
  | { type: 'train_troops'; unit: UnitId; count: number }
  | { type: 'start_research'; research: ResearchId }
  | { type: 'send_march'; kind: MarchKind; targetId: string; troops: Troops; heroId?: HeroId | null }
  | { type: 'push_subscribe'; subscription: Omit<PushDevice, 'addedAt'> }
  | { type: 'push_unsubscribe'; endpoint: string }
  | { type: 'push_preferences'; category: PushCategory; enabled: boolean }
  | { type: 'push_test' }
  | { type: 'push_unsubscribe_all' }
  | ExpeditionCommand
  | { type: 'send_scout'; targetId: string; count?: number }
  | { type: 'share_scout_report'; reportId: string }
  | { type: 'recall_march'; marchId: string }
  | { type: 'heal_wounded' }
  | { type: 'create_alliance'; name?: string; tag?: string }
  | { type: 'join_alliance'; allianceId: string }
  | { type: 'leave_alliance' }
  | { type: 'send_alliance_chat'; text: string }
  | { type: 'rename_lord'; name: string }
  | { type: 'claim_quest'; questId: string }
  | { type: 'claim_chapter_objective'; objectiveId: string }
  | { type: 'claim_chapter_chest'; chapter: number }
  | { type: 'use_speedup'; target: SpeedupTarget; minutes: number }
  | { type: 'unlock_hero'; heroId: HeroId }
  | { type: 'mark_reports_seen'; reportIds: string[] }
  | { type: 'mark_war_alerts_read'; alertIds: string[] }
  | GameActionCommand;

export type CommandResult = { ok: true } | { ok: false; error: string };

const ok: CommandResult = { ok: true };
const fail = (error: string): CommandResult => ({ ok: false, error });
const fromErr = (e: string | null): CommandResult => (e ? fail(e) : ok);

function syncAllianceView(world: MultiplayerWorld, userId: string, s: GameState): void {
  const rec = world.players[userId];
  const shared = rec.allianceId ? world.alliances.find((x) => x.id === rec.allianceId) : undefined;
  if (!shared) return;
  const a = allianceOf(s);
  a.founded = true; a.name = shared.name; a.tag = shared.tag;
}

/** Authoritative destination lookup for server-side march, scout and rally validation. */
function serverMarchTarget(s: GameState, id: string): { x: number; y: number } | undefined {
  return [...s.towns, ...s.nodes, ...s.monsters, ...gatesOf(s), ...towersOf(s), ...landmarksOf(s),
    ...(s.trade?.docks ?? []), ...(s.territory?.alliances.flatMap((a) => a.structures) ?? [])].find((x) => x.id === id);
}

export const PALACE_PREVIEW_DISABLED = 'Starting or advancing the Sunday Siege manually is only available in Solo mode.';

/** Solo debug controls, including common naming variants, are never accepted by the shared realm. */
export function isPalacePreviewCommand(type: string): boolean {
  const t = type.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return [
    'startpalacepreview', 'advancepalacepreview', 'palacepreview',
    'startsundaysiege', 'startsundaysiegenow', 'advancesundaysiege',
    'startsiegepreview', 'advancesiegepreview', 'startsundaysiegepreview', 'advancesundaysiegepreview',
  ].includes(t);
}

function playerPushRecord(world: MultiplayerWorld, userId: string) {
  return world.push && Object.prototype.hasOwnProperty.call(world.push, userId) ? world.push[userId] : undefined;
}

/** Remove read state for alerts whose march or rally ended, or that the player can no longer see. */
export function pruneMultiplayerWarAlertsRead(world: MultiplayerWorld): void {
  for (const rec of Object.values(world.players)) {
    if (!rec.warAlertsRead) continue;
    const active = multiplayerAllianceReadIds(world, rec.userId);
    const next = retainedWarAlertReads(rec.warAlertsRead, active);
    if (!sameAlertIds(rec.warAlertsRead, next)) {
      if (next.length) rec.warAlertsRead = next; else delete rec.warAlertsRead;
    }
  }
}

export function applyPlayerCommand(world: MultiplayerWorld, userId: string, command: PlayerCommand): CommandResult {
  if (!userId || !world.players[userId]) return fail('Unknown player.');
  if (!command || typeof command !== 'object' || typeof (command as { type?: unknown }).type !== 'string') return fail('Invalid command.');
  if (isPalacePreviewCommand((command as { type: string }).type)) return fail(PALACE_PREVIEW_DISABLED);
  unbind(world);
  const rec = world.players[userId];
  const now = world.state.lastTick;
  try {
    const result = applyPlayerCommandInner(world, userId, command, rec, now);
    if (result.ok && (command.type === 'join_alliance' || command.type === 'leave_alliance' || command.type === 'create_alliance' || command.type === 'game_action')) {
      if (!world.bound) reconcileJoinMoves(world.state, now);
    }
    if (rec.tutorial?.active) withPlayer(world, userId, (s) => { syncTutorialProgress(s); });
    if (command.type !== 'mark_war_alerts_read') pruneMultiplayerWarAlertsRead(world);
    return result;
  } catch (e) {
    unbind(world);
    return fail(e instanceof Error ? e.message : 'Command failed.');
  }
}

function applyPlayerCommandInner(world: MultiplayerWorld, userId: string, command: PlayerCommand, rec: HumanPlayerRecord, now: number): CommandResult {
  try {
    switch (command.type) {
      case 'upgrade_building':
        if (typeof command.building !== 'string') return fail('Choose a building.');
        return withPlayer(world, userId, (s) => fromErr(upgradeBuilding(s, 'player', command.building, now)));
      case 'train_troops':
        if (typeof command.unit !== 'string' || !Object.prototype.hasOwnProperty.call(UNITS, command.unit) || !Number.isFinite(command.count)) return fail('Choose troops to train.');
        return withPlayer(world, userId, (s) => {
          const t = s.towns.find((x) => x.owner === 'player');
          if (!t) return fail('No town.');
          if (!unitUnlocked(t, command.unit)) return fail(unitLockText(command.unit, t) + '.');
          return fromErr(trainTroops(s, 'player', command.unit, command.count, now));
        });
      case 'start_research':
        if (typeof command.research !== 'string') return fail('Choose a research.');
        return withPlayer(world, userId, (s) => fromErr(startResearch(s, 'player', command.research, now)));
      case 'start_expedition': {
        const parsed = parseExpeditionCommand(command);
        if (!parsed.ok) return fail(parsed.error);
        const c = parsed.command;
        return withPlayer(world, userId, (s) => fromErr(startExpedition(s, c.stage, c.heroId, c.troops, now)));
      }
      case 'send_scout': {
        const targetId = command.targetId;
        if (typeof targetId !== 'string' || !targetId || targetId.length > 80) return fail('Invalid target.');
        if (world.players[userId] && targetId === rec.townId) return fail('You cannot scout your own holding.');
        const count = command.count;
        if (count !== undefined && (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0 || count > 10_000)) return fail('Invalid scout count.');
        return withPlayer(world, userId, (s) => {
          const facts = scoutTargetFacts(s, targetId);
          const block = facts ? crossZoneBlock(s, 'player', facts.x, facts.y, targetId) : null;
          return block ? fail(block.message) : fromErr(sendScout(s, targetId, now, undefined, count));
        });
      }
      case 'share_scout_report': {
        const al = rec.allianceId ? world.alliances.find((x) => x.id === rec.allianceId) : undefined;
        if (!al || !al.members.includes(userId)) return fail('Join an alliance to share scout reports.');
        if (typeof command.reportId !== 'string' || !command.reportId || command.reportId.length > 80) return fail('Invalid report.');
        const report = rec.reports.find((r) => r.id === command.reportId);
        if (!report || !isScoutReport(report)) return fail('Scout report not found.');
        if (report.sharedToAlliance === al.id || al.chat.some((c) => c.userId === userId && c.scout?.reportId === report.id)) {
          return fail('This scout report is already shared with your alliance.');
        }
        const intel = tierLimitedIntel(report.scout);
        if (intel.targetId === 'town_player') intel.targetId = rec.townId;
        appendAllianceChat(al, {
          id: 'c_' + world.nextSeq++, userId, lordName: rec.lordName,
          text: '🔭 Shared a scout report: ' + intel.targetName, at: now,
          scout: { reportId: report.id, intel },
        });
        report.sharedToAlliance = al.id;
        return ok;
      }
      case 'send_march': {
        if (typeof command.targetId !== 'string' || !command.troops || typeof command.troops !== 'object') return fail('Invalid march.');
        const req: MarchRequest = { kind: command.kind, targetId: command.targetId, troops: { ...command.troops }, heroId: command.heroId ?? null };
        return withPlayer(world, userId, (s) => {
          const target = s.towns.find((t) => t.id === command.targetId);
          if (target && target.owner === 'player') return fail('You cannot march against your own castle.');
          if (command.kind === 'scout') {
            // Legacy scout marches obey the same rules; the server still chooses the one-troop scout party.
            const facts = scoutTargetFacts(s, command.targetId);
            const blocked = facts ? mpScoutBlock(s, facts.owner) : null;
            if (blocked) return fail(blocked);
            return fromErr(sendScout(s, command.targetId, now));
          }
          const destination = serverMarchTarget(s, command.targetId);
          const block = destination ? crossZoneBlock(s, 'player', destination.x, destination.y, command.targetId) : null;
          if (block) return fail(block.message);
          return fromErr(startMarch(s, 'player', req, now));
        });
      }
      case 'recall_march':
        return withPlayer(world, userId, (s) => {
          const m = s.marches.find((x) => x.id === command.marchId);
          if (!m || m.owner !== 'player') return fail('That march is not yours.');
          return fromErr(recallMarch(s, 'player', command.marchId, now));
        });
      case 'heal_wounded':
        return withPlayer(world, userId, (s) => fromErr(healWounded(s, 'player', now)));
      case 'claim_quest':
        if (typeof command.questId !== 'string') return fail('Quest not found.');
        return withPlayer(world, userId, (s) => fromErr(claimQuest(s, command.questId)));
      case 'claim_chapter_objective':
        if (typeof command.objectiveId !== 'string') return fail('Objective not found.');
        return withPlayer(world, userId, (s) => fromErr(claimChapterObjective(s, command.objectiveId, (st, xp) => grantChapterXp(st, xp))));
      case 'claim_chapter_chest':
        if (!Number.isInteger(command.chapter)) return fail('Chapter not found.');
        return withPlayer(world, userId, (s) => fromErr(claimChapterChest(s, command.chapter, (st, xp) => grantChapterXp(st, xp))));
      case 'use_speedup':
        if (typeof command.target !== 'string' || !Number.isFinite(command.minutes) || command.minutes <= 0) return fail('Invalid speedup.');
        return withPlayer(world, userId, (s) => fromErr(useSpeedup(s, command.target, command.minutes, now)));
      case 'unlock_hero':
        if (typeof command.heroId !== 'string') return fail('Choose a hero.');
        return withPlayer(world, userId, (s) => fromErr(unlockHero(s, command.heroId)));
      case 'mark_reports_seen': {
        if (!validReportIds(command.reportIds)) return fail('Invalid report ids.');
        const requested = new Set(command.reportIds);
        const previous = new Set(Array.isArray(rec.reportsSeenIds) ? rec.reportsSeenIds : rec.reports.map((r) => r.id));
        // Only this authenticated player's own reports can be marked; unknown or trimmed ids are ignored.
        rec.reportsSeenIds = rec.reports.filter((r) => previous.has(r.id) || requested.has(r.id)).map((r) => r.id);
        return ok;
      }
      case 'mark_war_alerts_read': {
        if (!validWarAlertIds(command.alertIds)) return fail('Invalid alliance alert ids.');
        const active = multiplayerAllianceReadIds(world, userId);
        const next = retainedWarAlertReads(rec.warAlertsRead, active, command.alertIds);
        if (next.length) rec.warAlertsRead = next; else delete rec.warAlertsRead;
        // Drop pushes that have not been delivered yet. Already delivered pushes are left alone.
        const pending = playerPushRecord(world, userId)?.alliance;
        if (pending) {
          const read = new Set(next);
          pending.pending = pending.pending.filter((id) => !read.has(id));
          if (pending.delayed) pending.delayed = pending.delayed.filter((id) => !read.has(id));
        }
        return ok;
      }
      case 'rename_lord': {
        const name = cleanLordName(command.name, '');
        if (!name) return fail('Enter a lord name.');
        rec.lordName = name;
        const t = world.state.towns.find((x) => x.id === rec.townId);
        if (t) t.name = name;
        for (const al of world.alliances) for (const c of al.chat) if (c.userId === userId) c.lordName = name;
        return ok;
      }
      case 'create_alliance': {
        if (rec.allianceId) return fail('You are already in an alliance.');
        const tag = (command.tag ?? '').replace(/[^a-zA-Z]/g, '').toUpperCase();
        if (tag && world.alliances.some((a) => a.tag === tag)) return fail('That alliance tag is already taken.');
        return withPlayer(world, userId, (s) => {
          const err = createAlliance(s, command.name, command.tag, now);
          if (err) return fail(err);
          const a = allianceOf(s);
          const al: MultiplayerAlliance = { id: 'mpa_' + world.nextSeq++, name: a.name, tag: a.tag, leaderId: userId, members: [userId], chat: [], createdAt: now };
          world.alliances.push(al);
          rec.allianceId = al.id;
          return ok;
        });
      }
      case 'join_alliance': {
        const al = world.alliances.find((x) => x.id === command.allianceId);
        if (!al) return fail('Alliance not found.');
        if (rec.allianceId === al.id) return fail('You are already in this alliance.');
        if (rec.allianceId) return fail('Leave your current alliance first.');
        if (sharedAllianceSize(world, al.id) >= allianceMemberMax(world, al.id)) return fail('That alliance is full.');
        if (al.generals) al.generals = al.generals.filter((m) => m !== rec.ownerKey);
        rec.allianceId = al.id;
        al.members.push(userId);
        appendAllianceChat(al, { id: 'c_' + world.nextSeq++, userId, lordName: rec.lordName, text: rec.lordName + ' joined the alliance.', at: now });
        withPlayer(world, userId, (s) => {
          syncAllianceView(world, userId, s);
          const granted = grantJoinMove(s, 'player', now);
          const move = s.towns.find((t) => t.owner === 'player')?.allianceJoinMove;
          if (granted) {
            s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: 'Free alliance move available',
              lines: ['You have one free castle move into your alliance’s connected territory.', 'Open your castle and choose Relocate Castle within 24 hours. This move works regardless of who holds the gates.'] });
            sortReports(s.reports);
            if (s.reports.length > 200) s.reports.length = 200;
          } else if (s.towns.find((t) => t.owner === 'player')?.starterAllianceMove?.available) {
            s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: 'Free alliance move available',
              lines: ['You still have your starting free castle move into your alliance’s connected territory.', 'Open your castle and choose Relocate Castle whenever you want to use it. This move works regardless of who holds the gates.'] });
            sortReports(s.reports);
            if (s.reports.length > 200) s.reports.length = 200;
          } else if (move) {
            s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: 'Joined the alliance',
              lines: ['Your next free alliance move will be available when you join an alliance after ' + joinMoveTimeLeft(move.grantedAt + JOIN_MOVE_COOLDOWN_MS - now) + '.'] });
            sortReports(s.reports);
            if (s.reports.length > 200) s.reports.length = 200;
          }
        });
        return ok;
      }
      case 'leave_alliance': {
        if (!rec.allianceId) return fail('You have no alliance.');
        const al = world.alliances.find((x) => x.id === rec.allianceId);
        rec.allianceId = null;
        const former = al ? [...al.members] : [userId];
        if (al) {
          al.members = al.members.filter((m) => m !== userId);
          if (al.generals) al.generals = al.generals.filter((m) => m !== rec.ownerKey && m !== world.players[al.leaderId]?.ownerKey);
          if (!al.members.length) world.alliances = world.alliances.filter((x) => x !== al);
          else if (al.leaderId === userId) al.leaderId = al.members[0];
        }
        withPlayer(world, userId, (s) => { if (s.alliance?.founded) leaveAlliance(s, now); });
        unbind(world);
        returnAidForLeaver(world, userId, former, now);
        return ok;
      }
      case 'send_alliance_chat': {
        const al = rec.allianceId ? world.alliances.find((x) => x.id === rec.allianceId) : undefined;
        if (!al) return fail('Join an alliance to chat.');
        const text = String(command.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
        if (!text) return fail('Enter a message.');
        appendAllianceChat(al, { id: 'c_' + world.nextSeq++, userId, lordName: rec.lordName, text, at: now });
        return ok;
      }
      case 'game_action': {
        const parsed = parseGameAction(command);
        if (!parsed.ok) return fail(parsed.error);
        const shared = rec.allianceId ? world.alliances.find((x) => x.id === rec.allianceId) : undefined;
        const ctx = { userId, isLeader: !shared || shared.leaderId === userId, inSharedAlliance: !!shared };
        if (parsed.command.action === 'rename_alliance' && shared) {
          const wantTag = String(parsed.command.args[1] ?? '').replace(/[^a-zA-Z]/g, '').toUpperCase();
          if (world.alliances.some((x) => x !== shared && x.tag === wantTag)) return fail('That alliance tag is already taken.');
        }
        const result = withPlayer(world, userId, (s) => {
          if (parsed.command.action === 'launch_rally' || parsed.command.action === 'station_scouts') {
            const targetId = String(parsed.command.args[0] ?? '');
            const destination = serverMarchTarget(s, targetId);
            const block = destination ? crossZoneBlock(s, 'player', destination.x, destination.y, targetId) : null;
            if (block) return fail(block.message);
          }
          return fromErr(runGameAction(s, parsed.command, s.lastTick, ctx));
        });
        if (result.ok && parsed.command.action === 'rename_alliance' && shared) {
          const a = rec.alliance;
          if (a) {
            const tag = a.tag;
            shared.name = a.name; shared.tag = tag;
          }
        }
        return result;
      }
      default:
        return fail('Unknown command.');
    }
  } catch (e) {
    unbind(world);
    return fail(e instanceof Error ? e.message : 'Command failed.');
  }
}

// ---------- projection ----------
const ZERO = () => ({ food: 0, wood: 0, stone: 0, gold: 0 });

function hideTownPrivate(t: Town): void {
  t.resources = ZERO();
  t.troops = {};
  t.wounded = {};
  t.buildQueue = []; t.trainQueue = []; t.healQueue = []; t.researchQueue = [];
  t.buildNext = null; t.trainNext = null; t.researchNext = null;
  t.research = {};
  // Scout counts are private: only the owner sees them, others learn them only through scout reports.
  delete t.scouts; delete t.scoutQueue; delete t.scoutsSeeded;
  delete t.grandfatheredUnits;
}

function redactBots(bots: BotMind[]): BotMind[] {
  return bots.map((b) => ({ id: b.id, personality: 'steward', sleepStart: 0, sleepEnd: 0, wakeOnAlert: 0, nextLoginAt: 0, groggyWakeAt: null, pendingAlerts: [], lastActionAt: 0 }));
}

/**
 * A GameState from `userId`'s point of view, ready for the existing React + PixiJS UI: the viewer is 'player',
 * other humans appear as fellow lords, and private data of other lords plus secret bot minds are removed.
 */
export function projectStateForPlayer(world: MultiplayerWorld, userId: string): GameState {
  if (!world.players[userId]) throw new Error('Unknown player.');
  unbind(world);
  return withPlayer(world, userId, (s) => {
    const view = cloneProjection(s);
  delete view.rankings;
    {
      // Aggregate power is public, as in Rankings. Private troops and resources remain hidden.
      const owned = powerTotals(s);
      const powers: Record<string, number> = {};
      for (const t of s.towns) powers[t.owner] = owned.get(t.owner) ?? 0;
      view.mpPower = powers;
    }
    const humanKeys = new Set(Object.values(world.players).map((p) => p.ownerKey));
    for (const t of view.towns) {
      if (t.owner === 'player') continue;
      delete t.allianceJoinMove;
      delete t.starterAllianceMove;
      // Other humans never reveal private stores, queues or garrisons. Bot towns keep the same public fields solo mode shows.
      if (humanKeys.has(t.owner)) hideTownPrivate(t);
    }
    // Public human/AI flag for map colouring: only a boolean, derived from the realm's player entries.
    for (const t of view.towns) t.isHuman = t.owner === 'player' || humanKeys.has(t.owner);
    view.bots = redactBots(view.bots);
    hideBotArena(view);
    hideBotGrowth(view);
    delete view.botCastleLimits;
    delete view.botRoutineV1;
    delete view.botHumanPresence;
    delete view.botRallyTimes;
    delete view.diplomaticConflicts;
    delete view.botRelations;
    delete view.botLifeCheckedAt;
    if (view.allianceWars) projectAllianceWars(s, view);
    projectJoinRequests(s, view);
    {
      const viewer = world.players[userId];
      const sharedAlliance = viewer.allianceId ? world.alliances.find((x) => x.id === viewer.allianceId && x.members.includes(userId)) : undefined;
      view.mpAllianceId = sharedAlliance?.id ?? null;
      view.mpAlliances = publicHumanAlliances(world);
      for (const al of view.mpAlliances) {
        if (al.generals) al.generals = al.generals.map((m) => m === viewer.ownerKey ? 'player' : m);
      }
      for (const ai of view.kingdom?.aiAlliances ?? []) {
        delete ai.nextGeneralAt;
        delete ai.generalSince;
      }
      for (const a of view.territory?.alliances ?? []) {
        if (a.allianceKey === 'player' || world.alliances.some((al) => al.id === a.allianceKey)) {
          for (const st of a.structures) st.allianceKey = a.allianceKey;
        }
      }
      view.mpIsAllianceLeader = !sharedAlliance || sharedAlliance.leaderId === userId;
      view.mpTownId = viewer.townId;
      // Rival-held gates, towers and landmarks reveal their garrison only to lords who scouted them.
      const holdLandmarks = view.landmarks ?? [];
      for (const lm of holdLandmarks) {
        if (lm.owner && lm.owner !== 'player' && !holdsForLord(view, lm, 'player') && !lm.scouted) lm.garrison = {};
      }
      for (const sh of [...gatesOf(view), ...towersOf(view), ...(view.trade?.docks ?? [])]) delete sh.pooledContributors;
      for (const a of view.territory?.alliances ?? []) for (const st of a.structures) delete st.burnReportTo;
      for (const sh of [...gatesOf(view), ...towersOf(view)]) {
        if (sh.owner && sh.owner !== 'player' && !holdsForLord(view, sh, 'player') && !sh.scouted) sh.garrison = {};
      }
      view.reports = view.reports.map((r) => isScoutReport(r) ? { ...r, scout: tierLimitedIntel(r.scout) } : r);
    }
    if (view.kingdom?.aiPolitics) view.kingdom.aiPolitics = { nextFoundAt: 0 };
    if (view.alliance) {
      const a = view.alliance as AllianceState;
      delete a.botOffers;
      delete a.diploAiNextAt; delete a.alliedRallyNextAt; delete a.counterNextAt;
      const rec = world.players[userId];
      const shared = rec.allianceId ? world.alliances.find((x) => x.id === rec.allianceId) : undefined;
      const humanRallies = humanAllyRalliesFor(world, userId);
      if (humanRallies.length) a.alliedRallies = [...(a.alliedRallies ?? []), ...humanRallies.filter((r) => !(a.alliedRallies ?? []).some((x) => x.id === r.id))];
      // Human allies' reinforcements stationed at this castle show up as Embassy garrison rows the host can send home.
      const foreignRows = foreignGarrisonRows(world, userId, s.lastTick);
      if (foreignRows.length) a.embassyGarrison = [...a.embassyGarrison, ...foreignRows];
      if (shared) {
        a.founded = true; a.name = shared.name; a.tag = shared.tag;
        for (const m of shared.members) {
          if (m === userId) continue;
          const key = world.players[m]?.ownerKey;
          if (key && !a.members.includes(key)) a.members.push(key);
        }
      }
    }
    // Scout counts of every other city, bots included, stay private.
    for (const t of view.towns) if (t.owner !== 'player') { delete t.scouts; delete t.scoutQueue; delete t.scoutsSeeded; }
    // Other lords' scout parties and stationed scouts stay hidden; your alliance sees its own stationed scouts.
    for (const m of view.marches) {
      if (m.owner === 'player') continue;
      delete m.scouts; delete m.scoutsSent; delete m.scoutsLost; delete m.scoutFailed;
    }
    for (const al of view.territory?.alliances ?? []) {
      delete al.aiNextAt;
      delete al.aiResearchNextAt;
      if (al.allianceKey === 'player') continue;
      for (const st of al.structures) { const x = st as typeof st & { scouts?: number; scoutsBy?: unknown }; delete x.scouts; delete x.scoutsBy; }
    }
    if (view.trade) {
      delete view.trade.botNextAt;
      view.trade.deliveries = view.trade.deliveries.filter((d) => d.recipient === 'player');
      view.trade.history = view.trade.history.filter((h) => h.seller === 'player' || h.buyer === 'player');
      view.trade.dailyVolume = view.trade.dailyVolume?.['player'] ? { player: view.trade.dailyVolume['player'] } : {};
      for (const dk of view.trade.docks ?? []) {
        if (dk.owner && dk.owner !== 'player' && !holdsForLord(view, dk, 'player') && !dk.scouted) dk.garrison = {};
      }
    }
        view.towns = view.towns.filter((t) => t.owner !== HOST_KEY);
    delete view.mpWarAlerts;
    {
      const viewer = world.players[userId];
      const shared = sharedAllianceOf(world, userId);
      const extra: ExtraAllianceRallies[] = [];
      const toViewer = (v: string) => v === viewer.ownerKey ? 'player' : v === viewer.townId ? 'town_player' : v;
      if (shared) for (const uid of shared.members) {
        if (uid === userId) continue;
        const p = world.players[uid];
        if (!p || p.allianceId !== shared.id || !p.alliance) continue;
        extra.push({ leader: p.ownerKey, rallies: p.alliance.rallies, alliedRallies: p.alliance.alliedRallies, id: toViewer });
      }
      if (view.alliance) {
        const incoming = multiplayerIncomingRallies(world, userId);
        if (incoming.length) {
          const existing = view.alliance.counterRallies ?? [];
          const ids = new Set(existing.map((r) => r.id));
          view.alliance.counterRallies = [
            ...existing,
            ...incoming.filter((r) => !ids.has(r.id)).map((r: EnemyRally) => ({ ...r, coalitionId: '' })),
          ];
        }
      }
      delete view.mpAllianceChatBadgeIds;
      if (shared) view.mpAllianceChatBadgeIds = shared.chat.map((c) => 'tab:chat:' + shared.id + ':' + c.id);
      view.mpWarAlerts = deriveWarAlerts(view, extra);
      const read = retainedWarAlertReads(viewer.warAlertsRead, allianceReadIds(view));
      if (read.length) view.warAlertsRead = read; else delete view.warAlertsRead;
    }
    return view;
  });
}

// ---------- persistence ----------
export function serializeMultiplayerWorld(world: MultiplayerWorld): string {
  unbind(world);
  pruneMultiplayerWarAlertsRead(world);
  return JSON.stringify({
    version: MULTIPLAYER_VERSION, seed: world.seed, createdAt: world.createdAt, state: world.state, players: world.players,
    alliances: world.alliances, nextSeq: world.nextSeq, host: world.host, hostTown: world.hostTown, bound: null,
    ...(world.push ? { push: world.push } : {}),
    ...(world.mpTutorialReady ? { mpTutorialReady: true } : {}),
    ...(world.mpTerritoryCleanupV1 ? { mpTerritoryCleanupV1: true } : {}),
    ...(world.rankings ? { rankings: world.rankings } : {}),
  });
}

/**
 * Safely migrate a restored multiplayer snapshot through the same schema migrations solo saves use,
 * and top up per-zone gathering nodes and monsters if current game config targets increased.
 */
/**
 * Repair one-sided alliance membership records. Both sides were written when a lord joined; never move a lord
 * out of a valid alliance and never restore someone from orphaned structures alone (they may have left on purpose).
 */
export function migrateMultiplayerMembership(world: MultiplayerWorld): { restored: string[]; structures: number } {
  unbind(world);
  attachHumanAlliances(world);
  const restored: string[] = [];
  const valid = (uid: string, id: string | null | undefined) => {
    const al = id ? world.alliances.find((a) => a.id === id) : undefined;
    return !!al && al.members.includes(uid);
  };
  for (const [uid, rec] of Object.entries(world.players)) {
    if (!valid(uid, rec.allianceId)) {
      const own = rec.allianceId ? world.alliances.find((a) => a.id === rec.allianceId) : undefined;
      const listed = world.alliances.filter((a) => a.members.includes(uid));
      const target = own ?? (listed.length === 1 ? listed[0] : undefined);
      if (target) {
        rec.allianceId = target.id;
        if (!target.members.includes(uid)) target.members.push(uid);
        restored.push(uid);
      }
    }
    const shared = sharedAllianceOf(world, uid);
    if (shared && rec.alliance && (!rec.alliance.founded || rec.alliance.name !== shared.name || rec.alliance.tag !== shared.tag)) {
      rec.alliance.founded = true; rec.alliance.name = shared.name; rec.alliance.tag = shared.tag;
    }
  }
  for (const al of world.alliances) {
    if (!al.members.includes(al.leaderId) || !world.players[al.leaderId]) {
      const next = al.members.find((uid) => world.players[uid] && world.players[uid].allianceId === al.id);
      if (next) al.leaderId = next;
    }
  }
  let structures = 0;
  for (const a of world.state.territory?.alliances ?? []) {
    if (world.alliances.some((al) => al.id === a.allianceKey)) {
      structures += a.structures.filter((st) => st.allianceKey !== a.allianceKey).length;
    }
    // Preserve recorded gate control across the old individual-holder representation; these are not new captures.
    for (const g of world.state.kingdom?.gates ?? []) {
      const prev = a.gateHolders?.[g.id];
      if (!prev || !g.owner || prev !== g.owner) continue;
      const uid = userOfOwnerKey(world, g.owner);
      const al = uid ? sharedAllianceOf(world, uid) : undefined;
      if (al) a.gateHolders![g.id] = al.id;
    }
  }
  stabilizeTerritoryKeys(world);
  return { restored, structures };
}

export function migrateMultiplayerWorld(world: MultiplayerWorld, now = Date.now()): { addedNodes: number; addedMonsters: number } {
  let topped = { addedNodes: 0, addedMonsters: 0 };
  unbind(world);
  migrateMultiplayerMembership(world);
  clearHumanVassalage(world);
  if (!world.mpTerritoryCleanupV1) {
    stabilizeTerritoryKeys(world);
    cleanupAutoSeededTerritory(world);
    world.mpTerritoryCleanupV1 = true;
  }
  // 1. Run solo-compatible migrations on the shared world state (bound to neutral host).
  bind(world, null);
  try {
    const s = world.state;
    migrateReportsSeen(s);
    migrateTrainedScouts(s);
    migrateCastleSieges(s);
  migrateWallDurability(s);
    migrateOverhaul(s);
    migrateMonsterRoster(s);
    migrateHuntProgress(s);
    ensureProgressiveApexBosses(s, now, false);
    migrateTutorial(s);
    migrateCityBuildings(s);
    migrateResearchTree(s);
    migrateMonsterRoam(s, now);
    migrateHeroesGear(s);
    migrateLandmarks(s);
    migrateAlliances(s);
    migrateKingdom(s, now);
    migrateRoyal(s, now);
    // Grandfather existing territory before placing waterfront Docks.
    migrateTerritoryV2(s);
    migrateTrade(s, now);
    sanitizeMapPlacement(s, world.hostTown ?? undefined);
    migrateHeroesGear(s);
    // Top up while the host castle is still part of s.towns, so new spawns keep 300 px from it.
    topped = topUpMapResources(s, now);
  } finally {
    unbind(world);
  }

  migrateGateWatchposts(world.state);
  migrateAllianceHoldings(world.state);
  if (world.state.territory) world.state.territory.gateRingsV1 = true;

  // 2. Ensure every human player's private data has current schema fields.
  for (const userId of Object.keys(world.players)) {
    const rec = world.players[userId];
    if (!rec.chapters || rec.chapters.version !== 1) rec.chapters = freshChapters();
    if (!rec.stats) rec.stats = { hunts: 0, gathers: 0, upgrades: 0, trained: 0, researched: 0 };
    if (!Array.isArray(rec.scouted)) rec.scouted = [];
    if (!Array.isArray(rec.reports)) rec.reports = [];
    if (!Array.isArray(rec.reportsSeenIds)) rec.reportsSeenIds = rec.reports.map((r) => r.id);
    normalizeExpeditionCooldowns(rec);
    withPlayer(world, userId, (st) => {
      if (st.alliance) ensureBotOffers(st, st.lastTick);
      migrateCityBuildings(st);
      migrateResearchTree(st);
      migrateHeroesGear(st);
      migrateReportsSeen(st);
    });
  }
  if (!world.mpTutorialReady) {
    // Guided tutorial arrives in multiplayer: only lords still at the very start are offered it.
    for (const rec of Object.values(world.players)) {
      const t = world.state.towns.find((x) => x.id === rec.townId);
      const st = rec.stats ?? { hunts: 0, gathers: 0, upgrades: 0, trained: 0, researched: 0 };
      const progressed = !t || t.buildings.castle > 1 || st.upgrades > 0 || st.trained > 0 || st.gathers > 0 || st.hunts > 0 || st.researched > 0;
      if (progressed || !rec.tutorial) rec.tutorial = completedTutorial();
    }
    world.mpTutorialReady = true;
  } else {
    for (const rec of Object.values(world.players)) if (!rec.tutorial) rec.tutorial = completedTutorial();
  }
  stabilizeTerritoryKeys(world);
  unbind(world);
  bind(world, null);
  try {
    reconcileMarchRoutes(world.state, world.state.lastTick);
  } finally {
    unbind(world);
  }
  attachPowerWorld(world);
  migrateWorldRankings(world);
  if (!world.rankings?.snapshot) refreshRankings(world.state, world.state.lastTick);
  migrateStarterAllianceMoves(world.state, world.state.lastTick);
  migrateBotRoutines(world.state);

  return topped;
}

export function deserializeMultiplayerWorld(json: string): MultiplayerWorld {
  const raw = JSON.parse(json) as MultiplayerWorld;
  if (!raw || raw.version !== 1 || !raw.state || !Array.isArray(raw.state.towns) || !raw.players || typeof raw.players !== 'object') throw new Error('Invalid multiplayer world.');
  dropRetiredEmbassyActions(raw, raw.state, raw.state.city, raw.state.alliance, ...Object.values(raw.players), ...Object.values(raw.players).map((p) => (p as unknown as { city?: unknown }).city));
  const w: MultiplayerWorld = {
    version: 1, seed: raw.seed, createdAt: raw.createdAt, state: raw.state, players: raw.players,
    alliances: raw.alliances ?? [], nextSeq: raw.nextSeq ?? 1, host: raw.host, hostTown: raw.hostTown ?? null, bound: null,
  };
  if (raw.mpTutorialReady) w.mpTutorialReady = true;
  if (raw.mpTerritoryCleanupV1) w.mpTerritoryCleanupV1 = true;
  if (raw.push && typeof raw.push === 'object') w.push = raw.push;
  w.state.multiplayer = true;
  if (raw.rankings !== undefined) w.rankings = raw.rankings;
  attachHumanAlliances(w);
  attachRankingsWorld(w);
  attachPowerWorld(w);
  for (const rec of Object.values(w.players)) {
    if (!rec.chapters || rec.chapters.version !== 1) rec.chapters = freshChapters();
    sortReports(rec.reports);
  }
  sortReports(w.state.reports);
  unbind(w);
  return w;
}

export function humanTown(world: MultiplayerWorld, userId: string): Town | undefined {
  const rec = world.players[userId];
  if (!rec) return undefined;
  unbind(world);
  return world.state.towns.find((t) => t.id === rec.townId);
}

export function allianceChatFor(world: MultiplayerWorld, userId: string): AllianceChatMessage[] {
  const rec = world.players[userId];
  const al = rec?.allianceId ? world.alliances.find((x) => x.id === rec.allianceId) : undefined;
  if (!al || !al.members.includes(userId)) return [];
  return al.chat.map((c) => {
    const base = { id: c.id, userId: c.userId, lordName: c.lordName, text: c.text, at: c.at };
    return c.scout ? { ...base, scout: { reportId: c.scout.reportId, intel: tierLimitedIntel(c.scout.intel) } } : base;
  });
}

import { projectAllianceWars } from './allianceWars';
import { projectJoinRequests } from './allianceRequests';
