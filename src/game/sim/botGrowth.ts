import { botPace, routineRoll, routineAllowsGrowth } from './botRoutine';
import { battleCasualties } from './tierCasualties';
// SECRET bot growth: hidden "drive" trait and efficient, human-like development for driven bots.
// Nothing here is shown to players; the hidden state is stripped before the world is sent to clients.
import type { GameState, Town, Res, Troops, BotMind } from './types';
import { BUILDINGS, BUILDING_IDS, type BuildingId } from '../config/buildings';
import { RESEARCH_IDS, type ResearchId } from '../config/heroes';
import { UNITS, UNIT_IDS } from '../config/units';
import {
  storageCap, buildingCost, researchCost, researchLockReason, buildQueueLockReason,
  upgradeBuilding, startResearch, trainTroops, marchSlots, heroBusy,
} from './engine';
import { unitUnlocked, SYSTEM_TRADE_RATE, BOUNTIES, bountyRewards } from './city';
import { isAllianceKey } from './humanAlliances';
import { allianceKeyOf, zoneAt, zoneById, gatesOf, towersOf, PROMISED_LAND, GRAND_PALACE_ID } from './kingdom';
import { allianceTerritory, connectedStructures, isTerritoryTouchingTarget } from './territory';
import { vassalsOfOwner } from './vassals';
import { landmarksOf } from './landmarks';
import { CHAPTERS, CHAPTER_OBJECTIVES } from './chapters';
import { EXPEDITIONS, expeditionSlotsAt, expeditionTierTavernReq, expeditionDurationMultAt, expeditionSquadPower, expeditionEnemyPower } from './expeditions';
import { tavernRewardBonusAt } from './city';
import { botHeroOf, progressBotHero } from './heroesGear';
import { botPickGatherNode } from './botBrain';
import { startMarch } from './engine';

const MIN = 60_000;
const RES_KEYS: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];

export type BotDrive = 'ambitious' | 'steady' | 'casual';

export interface BotGrowthRecord {
  drive: BotDrive;
  /** Hidden speedup minutes earned the same way players earn them (hunts, quests, chapters, expeditions). */
  speedups: number;
  quests: string[];
  claimed: string[];
  chests: number[];
  counters: { upgrades: number; trained: number; gathers: number; hunts: number; researched: number; scouts?: number; rallies?: number; castleWins?: number; palaceFights?: number };
  /** Set once existing progress has been recorded as already settled (no retroactive rewards). */
  seeded?: boolean;
  expedition?: { stage: number; endsAt: number; troops: Troops; hero: boolean } | null;
  expCleared?: number;
  expReadyAt?: number[];
  /** Follow-up checks left in the current play session. */
  session?: number;
  lastClaimAt?: number;
  followUp?: boolean;
  bountyReadyAt?: number[];
}

declare module './types' {
  interface GameState {
    /** SECRET bot development traits and progress; stripped from client views. */
    botGrowth?: Record<string, BotGrowthRecord>;
  }
}

interface GrowthState { botGrowth?: Record<string, BotGrowthRecord> }

export const DRIVE_SHARE = { ambitious: 0.28, steady: 0.45 } as const;

function hash32(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0; h ^= h >>> 15;
  return h >>> 0;
}

/** Deterministic drive from the world seed and bot id, so it never changes across saves.
 * Each group of 25 consecutive bots gets 7 ambitious, 11 steady and 7 casual lords. */
const driveBlocks = new Map<string, BotDrive[]>();
export function driveFor(seed: number, botId: string): BotDrive {
  const m = /^bot(\d+)$/.exec(botId);
  if (m) {
    const n = Math.max(0, Number(m[1]) - 1);
    const block = Math.floor(n / 25);
    const key = seed + ':' + block;
    let list = driveBlocks.get(key);
    if (!list) {
      list = [...Array<BotDrive>(7).fill('ambitious'), ...Array<BotDrive>(11).fill('steady'), ...Array<BotDrive>(7).fill('casual')];
      // Partial final groups still need a fair mix, so spread the tiers through the list first.
      const spread: BotDrive[] = [];
      const counts = { ambitious: 0, steady: 0, casual: 0 };
      for (let k = 1; k <= 25; k++) {
        const tiers: BotDrive[] = ['ambitious', 'steady', 'casual'];
        const target = { ambitious: 7, steady: 11, casual: 7 };
        tiers.sort((a, b) => (target[b] * k / 25 - counts[b]) - (target[a] * k / 25 - counts[a]));
        spread.push(tiers[0]); counts[tiers[0]]++;
      }
      list = spread;
      for (let start = 0; start < 25; start += 5) {
        const end = Math.min(25, start + 5);
        for (let k = end - 1; k > start; k--) {
          const j = start + hash32(key + ':' + k + ':drive') % (k - start + 1);
          [list[k], list[j]] = [list[j], list[k]];
        }
      }
      if (driveBlocks.size > 500) driveBlocks.clear();
      driveBlocks.set(key, list);
    }
    return list[n % 25];
  }
  const x = hash32(seed + ':' + botId + ':drive') / 4294967296;
  if (x < DRIVE_SHARE.ambitious) return 'ambitious';
  if (x < DRIVE_SHARE.ambitious + DRIVE_SHARE.steady) return 'steady';
  return 'casual';
}

function growth(s: GameState): Record<string, BotGrowthRecord> {
  const g = s as GameState & GrowthState;
  return (g.botGrowth ??= {});
}

export function botGrowthOf(s: GameState, botId: string): BotGrowthRecord {
  const all = growth(s);
  let r = all[botId];
  if (!r) {
    r = all[botId] = { drive: driveFor(s.seed, botId), speedups: 0, quests: [], claimed: [], chests: [], counters: { upgrades: 0, trained: 0, gathers: 0, hunts: 0, researched: 0 } };
  }
  return r;
}

export function botDriveOf(s: GameState, botId: string): BotDrive {
  return botGrowthOf(s, botId).drive;
}

/** Remove hidden growth state before a state is shown to players. */
export function hideBotGrowth(view: object): void {
  delete (view as { botGrowth?: unknown }).botGrowth;
}

// ---------- hidden development pace ----------
// Ambitious lords aim for an active player's pace. Between Castle upgrades, lords develop
// their economy, army and research instead. This only changes choices, never costs or timers.
const DAY = 24 * 60 * MIN;
const CASTLE_PACE: [number, number][] = [
  [0, 3], [0.5, 6.5], [1, 8.3], [2, 10.6], [3, 11.9], [5, 14.6], [7, 16], [9, 17.2],
];
export function botCastlePace(s: GameState, owner: string, drive: BotDrive, now: number): number {
  const days = Math.max(0, (now - s.createdAt) / DAY);
  let base = CASTLE_PACE[CASTLE_PACE.length - 1][1];
  for (let i = 1; i < CASTLE_PACE.length; i++) {
    const [d1, l1] = CASTLE_PACE[i];
    if (days <= d1) {
      const [d0, l0] = CASTLE_PACE[i - 1];
      base = l0 + (l1 - l0) * (days - d0) / (d1 - d0);
      break;
    }
  }
  if (days > 9) base += (days - 9) * 0.5;
  const gap = Math.min(1, days / 1.5);
  const persona = s.bots.find((b) => b.id === owner)?.routine?.persona;
  if (persona) {
    // Middle ground between the December 31 pace and the slower daily-routine build.
    const curve: [number, number][] = [[0, 3.5], [0.5, 6.5], [1, 8], [2, 10.5], [3, 12], [4, 13], [5, 13.4], [7, 14.2], [9.5, 14.8], [12, 16.3]];
    let target = curve[curve.length - 1][1];
    for (let i = 1; i < curve.length; i++) {
      const [a, x] = curve[i - 1], [b, y] = curve[i];
      if (days <= b) { target = x + (y - x) * (days - a) / (b - a); break; }
    }
    if (days > 12) target += (days - 12) * 0.4;
    const spread = Math.min(1, Math.max(0, (days - 1) / 6));
    const behind = persona === 'dedicated' ? 0 : persona === 'regular' ? 1.6 * spread + 0.5 * gap : 4 * spread + 0.7 * gap;
    const v = (hash32(s.seed + ':' + owner + ':pace') / 4294967296 - 0.5) * 0.8;
    return Math.max(2, Math.min(BUILDINGS.castle.maxLevel, Math.floor(target - behind + v)));
  }
  const offset = drive === 'ambitious' ? 0 : drive === 'steady' ? 2.5 * gap : 5.2 * gap;
  const variation = (hash32(s.seed + ':' + owner + ':pace') / 4294967296 - 0.5) * 0.8;
  return Math.max(2, Math.min(BUILDINGS.castle.maxLevel, Math.floor(base - offset + variation)));
}

export function botMayUpgradeCastle(s: GameState, owner: string, t: Town, now: number): boolean {
  if (owner.startsWith('bot') && !routineAllowsGrowth(s, owner, true)) return false;
  const r = botGrowthOf(s, owner);
  let projected = t.buildings.castle;
  for (const j of t.buildQueue) if (j.building === 'castle') projected = Math.max(projected, j.toLevel);
  if (t.buildNext?.building === 'castle') projected = Math.max(projected, t.buildNext.toLevel);
  return projected < botCastlePace(s, owner, r.drive, now);
}

const townOfBot = (s: GameState, id: string) => s.towns.find((t) => t.owner === id);
const isBotId = (s: GameState, id: string) => s.bots.some((b) => b.id === id);
const troopCount = (t: Troops | undefined) => UNIT_IDS.reduce((a, u) => a + (t?.[u] ?? 0), 0);

// ---------- progress counters (quests) ----------
export function noteBotProgress(s: GameState, owner: string, kind: keyof BotGrowthRecord['counters'], n = 1): void {
  if (!owner.startsWith('bot') || !isBotId(s, owner)) return;
  const r = botGrowthOf(s, owner);
  ensureSeeded(s, owner, r);
  r.counters[kind] = (r.counters[kind] ?? 0) + n;
}

function ensureSeeded(s: GameState, owner: string, r: BotGrowthRecord) {
  if (r.seeded) return;
  const t = townOfBot(s, owner);
  if (t) seedRecord(s, owner, t, r);
}

/** Separate roll so casual bots' existing random sequence stays unchanged. */
export function botHuntRoll(key: string): number { return hash32('hunt:' + key) / 4294967296; }

/** Hidden: driven bots earn the same hunt speedups players do. */
export function noteBotHuntWin(s: GameState, owner: string, level: number, boss: boolean, firstKill: boolean, roll: number): void {
  if (!owner.startsWith('bot') || !isBotId(s, owner)) return;
  const r = botGrowthOf(s, owner);
  ensureSeeded(s, owner, r);
  r.counters.hunts++;
  if (r.drive === 'casual') return;
  const sp = boss ? (firstKill ? 60 : 30) + 2 * level : roll < Math.min(0.9, 0.35 + 0.05 * level) ? 5 * Math.ceil(level / 2) : 0;
  r.speedups += sp;
}

function grant(s: GameState, t: Town, r: BotGrowthRecord, speedups: number, res: Partial<Res>, heroXp: number) {
  r.speedups += speedups;
  for (const k of RES_KEYS) t.resources[k] += res[k] ?? 0;
  // Hero XP from chapters/expeditions advances the rival hero organically, within its Castle caps.
  for (let i = 0; i < Math.min(6, Math.floor(heroXp / 50)); i++) progressBotHero(s, t.owner);
}

// ---------- chapters ----------
function chapterProgress(s: GameState, owner: string, t: Town, r: BotGrowthRecord, id: string): number {
  const cc = r.counters;
  if (id === 'c1_castle') return t.buildings.castle ?? 0;
  if (id === 'c1_economy') return Math.max(t.buildings.farm ?? 0, t.buildings.lumber ?? 0, t.buildings.quarry ?? 0, t.buildings.goldmine ?? 0);
  if (id === 'c1_train') return cc.trained;
  if (id === 'c1_hunt') return cc.hunts;
  if (id === 'c2_embassy') return t.buildings.embassy ?? 0;
  if (id === 'c2_research') return Math.max(cc.researched, Object.values(t.research ?? {}).reduce((a: number, v) => a + (v ?? 0), 0));
  if (id === 'c4_stage') return typeof t.lastRelocatedAt === 'number' ? 1 : 0;
  if (id === 'c5_rally') return r.counters.rallies ?? 0;
  const key = allianceKeyOf(s, owner);
  if (id === 'c2_alliance') return isAllianceKey(s, key) ? 1 : 0;
  const terr = allianceTerritory(s, key);
  const gates = gatesOf(s);
  const side = (o: string | null) => !!o && (o === owner || (!!key && allianceKeyOf(s, o) === key));
  const c = r.counters;
  switch (id) {
    case 'c1_castle': return t.buildings.castle ?? 0;
    case 'c1_economy': return Math.max(t.buildings.farm ?? 0, t.buildings.lumber ?? 0, t.buildings.quarry ?? 0, t.buildings.goldmine ?? 0);
    case 'c1_train': return c.trained;
    case 'c1_hunt': return c.hunts;
    case 'c2_embassy': return t.buildings.embassy ?? 0;
    case 'c2_alliance': return isAllianceKey(s, key) ? 1 : 0;
    case 'c2_scout': return Math.max(c.scouts ?? 0, s.bots.find((b) => b.id === owner)?.war?.intel.length ? 1 : 0);
    case 'c2_research': return Math.max(c.researched, Object.values(t.research ?? {}).reduce((a: number, v) => a + (v ?? 0), 0));
    case 'c3_fortress': return terr?.structures.some((x) => x.kind === 'fortress') ? 1 : 0;
    case 'c3_watchpost': return terr?.structures.some((x) => x.kind === 'watchpost') ? 1 : 0;
    case 'c3_link': return connectedStructures(s, allianceKeyOf(s, owner) ?? owner).some((st) => gates.some((g) => isTerritoryTouchingTarget(s, allianceKeyOf(s, owner), g.x, g.y)) || landmarksOf(s).some((l) => isTerritoryTouchingTarget(s, allianceKeyOf(s, owner), l.x, l.y)) || st.linkedGateId) ? 1 : 0;
    case 'c4_gate_link': return gates.some((g) => isTerritoryTouchingTarget(s, allianceKeyOf(s, owner), g.x, g.y)) || (terr?.structures.some((x) => x.linkedGateId) ?? false) || gates.some((g) => side(g.owner)) ? 1 : 0;
    case 'c4_gate': return gates.some((g) => side(g.owner)) ? 1 : 0;
    case 'c4_stage': return typeof t.lastRelocatedAt === 'number' ? 1 : 0;
    case 'c5_landmark': return landmarksOf(s).some((l) => l.id !== GRAND_PALACE_ID && side(l.owner)) ? 1 : 0;
    case 'c5_vassal': return Math.max(c.castleWins ?? 0, vassalsOfOwner(s, owner).length > 0 ? 1 : 0);
    case 'c5_rally': return c.rallies ?? 0;
    case 'c6_center': {
      const center = (x: number, y: number) => zoneById(zoneAt(x, y)).ring === 'center' || zoneAt(x, y) === PROMISED_LAND;
      return center(t.x, t.y) || vassalsOfOwner(s, owner).some((v) => center(v.x, v.y)) || connectedStructures(s, allianceKeyOf(s, owner) ?? owner).some((st) => center(st.x, st.y)) ? 1 : 0;
    }
    case 'c6_palace': {
      const towers = towersOf(s);
      const palace = landmarksOf(s).find((l) => l.id === GRAND_PALACE_ID);
      return (c.palaceFights ?? 0) > 0 || towers.some((x) => side(x.owner)) || (!!palace && side(palace.owner)) ? 1 : 0;
    }
    case 'c6_power': {
      const bh = botHeroOf(s, owner);
      const epic = !!bh && Object.values(bh.gear ?? {}).some((x) => (x ?? 0) >= 4);
      const t4 = UNIT_IDS.some((u) => UNITS[u].tier >= 4 && ((t.troops[u] ?? 0) > 0 || (t.wounded?.[u] ?? 0) > 0)) || (t.buildings.barracks ?? 0) >= 15;
      return epic || t4 ? 1 : 0;
    }
  }
  return 0;
}

function seedRecord(s: GameState, owner: string, t: Town, r: BotGrowthRecord) {
  if (r.seeded) return;
  r.seeded = true;
  for (const o of CHAPTER_OBJECTIVES) if (chapterProgress(s, owner, t, r, o.id) >= o.goal && !r.claimed.includes(o.id)) r.claimed.push(o.id);
  // The completed objectives were just recorded; avoid repeating expensive territory checks.
  for (const ch of CHAPTERS) if (!r.chests.includes(ch.n) && CHAPTER_OBJECTIVES.filter((o) => o.chapter === ch.n).every((o) => r.claimed.includes(o.id))) r.chests.push(ch.n);
  r.expCleared = 0;
}

// Chapters replaced the old starter quests for players, so bots claim Chapters too.
function claimRewards(s: GameState, owner: string, t: Town, r: BotGrowthRecord) {
  for (const ch of CHAPTERS) {
    if (r.chests.includes(ch.n)) continue;
    let complete = true;
    for (const o of CHAPTER_OBJECTIVES) {
      if (o.chapter !== ch.n) continue;
      const claimed = r.claimed.includes(o.id);
      if (claimed) {
        // A completed chapter unlock stays earned for later chapters; the chest itself needs every objective.
        if (chapterProgress(s, owner, t, r, o.id) < o.goal) complete = false;
        continue;
      }
      if (chapterProgress(s, owner, t, r, o.id) < o.goal) { complete = false; continue; }
      {
        r.claimed.push(o.id);
        grant(s, t, r, o.reward.speedups, o.reward.resources, o.reward.heroXp);
      }
    }
    if (!complete) break;
    r.chests.push(ch.n);
    grant(s, t, r, ch.chest.speedups, ch.chest.resources, ch.chest.heroXp);
  }
}

function claimBounties(s: GameState, owner: string, t: Town, r: BotGrowthRecord, now: number) {
  if ((t.buildings.tavern ?? 0) > 0 && botHeroOf(s, owner)) {
    const ready = (r.bountyReadyAt ??= [0, 0, 0]);
    for (const b of BOUNTIES) {
      if ((ready[b.id] ?? 0) > now) continue;
      if (r.drive === 'steady' && (now / MIN + b.id * 30) % 120 >= 60) continue;
      const rw = bountyRewards(t.buildings.tavern ?? 0, b.id);
      grant(s, t, r, rw.speedups, rw.reward, rw.xp);
      ready[b.id] = now + b.cooldownMin * MIN;
    }
  }
}

// ---------- speedups ----------
function useBotSpeedups(t: Town, r: BotGrowthRecord, now: number, drive: BotDrive, rnd: () => number) {
  if (r.speedups < 1) return;
  const jobs: { startedAt: number; endsAt: number }[] = [];
  if (t.buildQueue[0]) jobs.push(t.buildQueue[0]);
  if (t.researchQueue[0]) jobs.push(t.researchQueue[0]);
  // Prefer the longest remaining job (usually the Castle).
  jobs.sort((a, b) => b.endsAt - a.endsAt);
  const j = jobs[0];
  if (!j) return;
  const left = (j.endsAt - now) / MIN;
  const threshold = drive === 'ambitious' ? 15 : 30;
  if (left < threshold) return;
  // Use speedups the way a player does: on long jobs, and not always.
  if (rnd() > (drive === 'ambitious' ? 0.6 : 0.35)) return;
  const use = Math.min(Math.floor(r.speedups), Math.floor(left * (drive === 'ambitious' ? 0.6 : 0.4)));
  if (use < 1) return;
  r.speedups -= use;
  j.endsAt -= use * MIN;
  j.startedAt -= use * MIN;
}

// ---------- economy ----------
/** Hold back part of the next Castle upgrade's cost, but spend freely before resources overflow. */
function reserveFor(t: Town, drive: BotDrive, holding = false): Res {
  const c = nextGoalCost(t);
  const out: Res = { food: 0, wood: 0, stone: 0, gold: 0 };
  if (holding || !c || t.buildQueue.some((j) => j.building === 'castle')) return out;
  const cap = storageCap(t);
  const f = drive === 'ambitious' ? 0.25 : 0.5;
  for (const k of RES_KEYS) out[k] = Math.min(c[k] ?? 0, cap * 0.6) * f * (t.resources[k] >= cap * 0.85 ? 0.5 : 1);
  return out;
}

function nextGoalCost(t: Town): Partial<Res> | null {
  if (t.buildings.castle < BUILDINGS.castle.maxLevel) return buildingCost('castle', t.buildings.castle + 1);
  return null;
}

/** Convert surplus resources into the one blocking the next Castle upgrade, at the normal system rate. */
function balanceForCastle(t: Town, drive: BotDrive) {
  if ((t.buildings.marketplace ?? 0) <= 0) return;
  const cost = nextGoalCost(t);
  if (!cost) return;
  const cap = storageCap(t);
  for (let guard = 0; guard < 6; guard++) {
    const lacking = RES_KEYS.filter((k) => t.resources[k] < (cost[k] ?? 0));
    if (!lacking.length) return;
    const need = lacking.sort((a, b) => ((cost[b] ?? 0) - t.resources[b]) - ((cost[a] ?? 0) - t.resources[a]))[0];
    const short = (cost[need] ?? 0) - t.resources[need];
    // Give from the resource with the most to spare above its own Castle requirement.
    const givers = RES_KEYS.filter((k) => k !== need && t.resources[k] - (cost[k] ?? 0) > Math.max(200, cap * 0.45))
      .sort((a, b) => (t.resources[b] - (cost[b] ?? 0)) - (t.resources[a] - (cost[a] ?? 0)));
    const give = givers[0];
    if (!give) return;
    const spare = t.resources[give] - (cost[give] ?? 0);
    const want = Math.ceil(short / SYSTEM_TRADE_RATE);
    const amount = Math.min(spare * (drive === 'ambitious' ? 0.5 : 0.3), Math.max(want, 0), cap);
    if (amount < 40) return;
    const receive = Math.floor(amount * SYSTEM_TRADE_RATE);
    if (receive <= 0) return;
    t.resources[give] -= Math.floor(amount);
    t.resources[need] += receive;
  }
}

// ---------- build order ----------
const PRODUCERS: BuildingId[] = ['farm', 'lumber', 'quarry', 'goldmine'];

function buildCandidates(t: Town, queued: boolean): BuildingId[] {
  return BUILDING_IDS.filter((id) => buildQueueLockReason(t, id, queued) === null);
}

function pickBuild(t: Town, queued: boolean, rnd: () => number, castleAllowed: boolean, drive: BotDrive): BuildingId | null {
  const opts = buildCandidates(t, queued).filter((id) => castleAllowed || id !== 'castle');
  const lvl = (id: BuildingId) => (t.buildings[id] ?? 0) + (queued && t.buildQueue[0]?.building === id ? 1 : 0);
  const aff = opts.filter((id) => afford(t.resources, buildingCost(id, lvl(id) + 1)));
  if (!aff.length) return null;
  const castle = t.buildings.castle;
  const cap = storageCap(t);
  const castleCost = nextGoalCost(t);
  const foodShort = t.resources.food < Math.max(cap * 0.15, (castleCost?.food ?? 0));
  // Embassy first once the Castle opens it, so alliances form naturally.
  if (castle >= 5 && (t.buildings.embassy ?? 0) < 1 && aff.includes('embassy')) return 'embassy';
  if (castle >= 5 && !castleAllowed && drive === 'ambitious' && (t.buildings.embassy ?? 0) < 5 && aff.includes('embassy') && rnd() < 0.25) return 'embassy';
  const queuedCastle = queued && t.buildQueue.some((j) => j.building === 'castle');
  const core = Math.min(t.buildings.farm ?? 0, t.buildings.lumber ?? 0);
  if (drive === 'ambitious' && castleAllowed && !queuedCastle && core >= castle - 3 && aff.includes('castle') && castleCost && RES_KEYS.every((k) => (castleCost[k] ?? 0) <= cap) && rnd() < 0.8) return 'castle';
  if (core < castle - 1) {
    const lag = core === (t.buildings.farm ?? 0) ? 'farm' : 'lumber';
    if (aff.includes(lag)) return lag;
  }
  if (aff.includes('castle') && !queuedCastle) {
    // Castle unlocks the rest of the city, but a lord still spreads some time across other buildings.
    if (!castleCost || RES_KEYS.every((k) => (castleCost[k] ?? 0) <= cap)) {
      if (castle < 3 || rnd() < (drive === 'ambitious' ? 0.85 : 0.7)) return 'castle';
    }
  }
  if (castleCost && aff.includes('warehouse') && RES_KEYS.some((k) => (castleCost[k] ?? 0) > cap)) return 'warehouse';
  if ((t.buildings.academy ?? 0) < 1 && aff.includes('academy')) return 'academy';
  if (foodShort && aff.includes('farm') && (t.buildings.farm ?? 0) <= castle) return 'farm';
  if ((t.buildings.warehouse ?? 0) < 1 && aff.includes('warehouse')) return 'warehouse';
  if ((t.buildings.barracks ?? 0) < 1 && aff.includes('barracks')) return 'barracks';
  if (castle >= 5 && (t.buildings.marketplace ?? 0) < 1 && aff.includes('marketplace')) return 'marketplace';
  if (castle >= 3 && (t.buildings.tavern ?? 0) < 1 && aff.includes('tavern')) return 'tavern';
  if (!castleAllowed) {
    // Holding the Castle: strengthen the military and research buildings that support it.
    const support: BuildingId[] = ['barracks', 'academy', 'tavern', 'herohall'];
    const lag = support.filter((id) => aff.includes(id) && (t.buildings[id] ?? 0) < castle - 2)
      .sort((a, b) => (t.buildings[a] ?? 0) - (t.buildings[b] ?? 0))[0];
    if (lag && rnd() < 0.5) return lag;
  }
  const fullest = Math.max(...RES_KEYS.map((k) => t.resources[k])) / Math.max(1, cap);
  if (aff.includes('warehouse') && (t.buildings.warehouse ?? 0) < castle && fullest >= 0.85) return 'warehouse';
  // Production next: the producer of the scarcest resource, kept near the Castle level.
  const scarcest = [...RES_KEYS].sort((a, b) => t.resources[a] / Math.max(1, cap) - t.resources[b] / Math.max(1, cap))[0];
  const prodOf: Record<string, BuildingId> = { food: 'farm', wood: 'lumber', stone: 'quarry', gold: 'goldmine' };
  const prod = prodOf[scarcest];
  if (aff.includes(prod) && (t.buildings[prod] ?? 0) < castle) return prod;
  const laggingProd = PRODUCERS.filter((p) => aff.includes(p) && (t.buildings[p] ?? 0) < castle - 1).sort((a, b) => (t.buildings[a] ?? 0) - (t.buildings[b] ?? 0))[0];
  if (laggingProd) return laggingProd;
  if (aff.includes('academy') && (t.buildings.academy ?? 0) < castle - 1) return 'academy';
  if (aff.includes('warehouse') && (t.buildings.warehouse ?? 0) < castle - 1) return 'warehouse';
  // Otherwise a sensible spread, lightly random.
  const pool = aff.filter((id) => id !== 'castle');
  if (!pool.length) return aff[0];
  pool.sort((a, b) => (t.buildings[a] ?? 0) - (t.buildings[b] ?? 0));
  const top = pool.slice(0, Math.min(3, pool.length));
  return top[Math.floor(rnd() * top.length)];
}

function manageBuild(s: GameState, b: BotMind, t: Town, drive: BotDrive, now: number, rnd: () => number) {
  const cap = storageCap(t);
  const pressure = RES_KEYS.some((k) => t.resources[k] >= cap * 0.85);
  for (let slot = 0; slot < 2; slot++) {
    const active = t.buildQueue.length > 0;
    if (active && t.buildNext) return;
    const chance = drive === 'ambitious' ? (active ? 0.65 : 0.95) : (active ? 0.25 : 0.65);
    if (!(pressure && drive === 'ambitious') && rnd() >= chance) return;
    const pick = pickBuild(t, active, rnd, botMayUpgradeCastle(s, b.id, t, now), drive);
    if (!pick) return;
    if (upgradeBuilding(s, b.id, pick, now) !== null) return;
  }
}

const RESEARCH_ORDER: ResearchId[] = ['farming', 'forestry', 'masonry', 'architecture', 'logistics', 'drills', 'fletching', 'armor'];
function manageResearch(s: GameState, b: BotMind, t: Town, drive: BotDrive, now: number, rnd: () => number) {
  if ((t.buildings.academy ?? 0) <= 0) return;
  const holding = !botMayUpgradeCastle(s, b.id, t, now);
  const reserve = reserveFor(t, drive, holding);
  for (let slot = 0; slot < 2; slot++) {
    const chance = drive === 'ambitious' ? (t.researchQueue.length ? 0.7 : 0.95) : (t.researchQueue.length ? 0.25 : 0.65);
    if (t.researchQueue.length > 0 && t.researchNext) return;
    if (rnd() >= chance) return;
    const open = RESEARCH_IDS.filter((id) => researchLockReason(t, id) === null && !(t.researchQueue.some((j) => j.research === id)) && t.researchNext?.research !== id);
    const aff = open.filter((id) => {
      const c = researchCost(id, (t.research[id] ?? 0) + 1, t);
      return RES_KEYS.every((k) => c[k] <= 0 || (t.resources[k] >= c[k] && t.resources[k] - c[k] >= reserve[k] * (drive === 'ambitious' ? 0.15 : 0.4)));
    });
    if (!aff.length) return;
    // Economy research first while it lags, then the lowest level available.
    aff.sort((a, c) => {
      const pa = RESEARCH_ORDER.indexOf(a), pc = RESEARCH_ORDER.indexOf(c);
      const la = (t.research[a] ?? 0) + (pa >= 0 && pa < 5 ? -1.5 : 0);
      const lc = (t.research[c] ?? 0) + (pc >= 0 && pc < 5 ? -1.5 : 0);
      return la - lc;
    });
    if (startResearch(s, b.id, aff[0], now) !== null) return;
  }
}

function manageTraining(s: GameState, b: BotMind, t: Town, drive: BotDrive, now: number) {
  if (t.trainQueue.length > 0 && t.trainNext) return;
  if ((t.buildings.barracks ?? 0) <= 0) return;
  const holding = !botMayUpgradeCastle(s, b.id, t, now);
  const reserve = reserveFor(t, drive, holding);
  const away = (s as GrowthState).botGrowth?.[b.id]?.expedition?.troops;
  const army = troopCount(t.troops) + troopCount(away) + s.marches.reduce((a, m) => a + (m.owner === b.id ? troopCount(m.troops) : 0), 0);
  const cap = storageCap(t);
  // Steady lords maintain a moderate army and only train past it to spend down storage.
  if (drive === 'steady' && army >= Math.max(120, t.buildings.castle * (holding ? 36 : 28)) && t.resources.food < cap * 0.8) return;
  // Keep enough troops for several gathering parties before saving hard for the Castle.
  const small = army < Math.max(60, t.buildings.castle * 12);
  const keep = small ? 0.25 : 0.8;
  const opts = UNIT_IDS.filter((u) => unitUnlocked(t, u) && !UNITS[u].siege);
  opts.sort((a, c) => UNITS[c].tier - UNITS[a].tier || (UNITS[c].attack + UNITS[c].defense) - (UNITS[a].attack + UNITS[a].defense));
  for (const u of opts) {
    let n = drive === 'ambitious' ? 45 : 20;
    for (const k of RES_KEYS) {
      const each = UNITS[u].cost[k] ?? 0;
      if (each > 0) n = Math.min(n, Math.floor((t.resources[k] - reserve[k] * keep) / each));
    }
    if (n >= 3) { trainTroops(s, b.id, u, n, now); return; }
  }
}
const afford = (have: Res, cost: Partial<Res>, mult = 1) => { return RES_KEYS.every((k) => have[k] >= (cost[k] ?? 0) * mult); }

// ---------- expeditions ----------
function processBotExpeditionReturn(s: GameState, t: Town, r: BotGrowthRecord, now: number) {
  const e = r.expedition;
  if (!e || e.endsAt > now) return;
  r.expedition = null;
  const st = EXPEDITIONS[e.stage - 1];
  if (!st) { for (const u of UNIT_IDS) t.troops[u] = (t.troops[u] ?? 0) + (e.troops[u] ?? 0); return; }
  const ap = expeditionSquadPower(s, e.stage, e.troops, null);
  const dp = Math.max(1, expeditionEnemyPower(st));
  const win = ap > dp * 1.05;
  const lossFrac = win ? 0.08 : 0.4;
  const expeditionLosses = battleCasualties(e.troops, lossFrac);
  for (const u of UNIT_IDS) {
    const n = e.troops[u] ?? 0;
    if (!n) continue;
    const lost = expeditionLosses[u] ?? 0;
    const wounded = Math.round(lost * 0.75);
    t.troops[u] = (t.troops[u] ?? 0) + (n - lost);
    if (wounded > 0) t.wounded[u] = (t.wounded[u] ?? 0) + wounded;
  }
  if (!win) return;
  const cleared = r.expCleared ?? 0;
  const repeat = e.stage <= cleared;
  const share = (repeat ? 0.5 : 1) * (1 + tavernRewardBonusAt(t.buildings.tavern ?? 0));
  const reward: Partial<Res> = {};
  for (const k of RES_KEYS) reward[k] = Math.round((st.reward[k] ?? 0) * share);
  grant(s, t, r, Math.round(st.speedups * share), reward, Math.round(st.xp * share));
  if (!repeat) r.expCleared = e.stage;
  (r.expReadyAt ??= [])[e.stage - 1] = now + 4 * 60 * MIN;
}

function startBotExpedition(s: GameState, t: Town, r: BotGrowthRecord, now: number) {
  if ((t.buildings.tavern ?? 0) <= 0 || r.expedition) return;
  const bh = botHeroOf(s, t.owner);
  if (!bh || heroBusy(s, t.owner, bh.archetype)) return;
  const cleared = r.expCleared ?? 0;
  let stage = Math.min(EXPEDITIONS.length, cleared + 1);
  if (stage <= cleared && ((r.expReadyAt ?? [])[stage - 1] ?? 0) > now) return;
  if ((t.buildings.tavern ?? 0) < expeditionTierTavernReq(stage)) stage = cleared;
  if (stage < 1) return;
  if (stage <= cleared && ((r.expReadyAt ?? [])[stage - 1] ?? 0) > now) return;
  const send: Troops = {};
  for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * 0.5); if (c > 0 && !UNITS[u].siege) send[u] = c; }
  if (troopCount(send) < 5) return;
  if (expeditionSquadPower(s, stage, send, null) < expeditionEnemyPower(EXPEDITIONS[stage - 1]) * 1.2) return;
  for (const u of UNIT_IDS) if (send[u]) t.troops[u] = (t.troops[u] ?? 0) - send[u]!;
  r.expedition = { stage, endsAt: now + Math.round(EXPEDITIONS[stage - 1].minutes * MIN * expeditionDurationMultAt(t.buildings.tavern ?? 0)), troops: send, hero: true };
}
void expeditionSlotsAt;

// ---------- gathering ----------
function keepGathering(s: GameState, b: BotMind, t: Town, drive: BotDrive, now: number, rnd: () => number, dist: (ax: number, ay: number, bx: number, by: number) => number) {
  const slots = marchSlots(s, b.id);
  const out = s.marches.filter((m) => m.owner === b.id && m.phase !== 'returning');
  const hunting = out.some((m) => m.kind === 'hunt');
  const want = drive === 'ambitious' ? (hunting ? slots : Math.max(1, slots - (rnd() < 0.5 ? 1 : 0))) : Math.max(1, Math.min(2, slots - 1));
  let gathers = out.filter((m) => m.kind === 'gather').length;
  let busy = out.length + s.sieges.filter((g) => g.attacker === b.id).length;
  const cap = storageCap(t);
  for (let guard = 0; guard < 3 && busy < slots && gathers < want; guard++) {
    if (troopCount(t.troops) < 12) return;
    const n = botPickGatherNode(s, b.id, t, s.nodes, cap, b.personality, rnd(), dist);
    if (!n) return;
    const send: Troops = {};
    const share = 0.3;
    for (const u of UNIT_IDS) { const c = Math.floor((t.troops[u] ?? 0) * share); if (c > 0 && UNITS[u].siege === 0) send[u] = c; }
    if (troopCount(send) <= 0) return;
    if (startMarch(s, b.id, { kind: 'gather', targetId: n.id, troops: send, heroId: null }, now) !== null) return;
    gathers++; busy++;
  }
}

// ---------- main turn ----------
let scoutHook: ((s: GameState, b: BotMind, target: Town, now: number) => boolean) | null = null;
export function setBotGrowthScout(fn: (s: GameState, b: BotMind, target: Town, now: number) => boolean): void { scoutHook = fn; }

export interface GrowthHooks { dist: (ax: number, ay: number, bx: number, by: number) => number; rand: () => number }

/** Called from botAct: only for an awake bot on one of its logins. Returns true if the driven logic handled development. */
export function botGrowthTurn(s: GameState, b: BotMind, now: number, h: GrowthHooks): boolean {
  const r = botGrowthOf(s, b.id);
  const t = townOfBot(s, b.id);
  if (!t) return false;
  seedRecord(s, b.id, t, r);
  const persona = b.routine?.persona;
  const drive: BotDrive = !persona ? r.drive
    : persona === 'casual' && routineRoll(b, now, 'casual-development') < 0.35 ? 'steady' : 'ambitious';
  if (drive === 'casual') return false;
  if (now - (r.lastClaimAt ?? -Infinity) >= (drive === 'ambitious' ? 60 : 120) * MIN) {
    r.lastClaimAt = now;
    claimRewards(s, b.id, t, r);
    if (r.chests.includes(1) && !r.claimed.includes('c2_scout') && scoutHook) {
      const near = s.towns.filter((x) => x.owner !== b.id).sort((a, c) => h.dist(a.x, a.y, t.x, t.y) - h.dist(c.x, c.y, t.x, t.y));
      if (near[0]) scoutHook(s, b, near[0], now);
    }
  }
  // Bounties are cheap to collect; the more expensive territory-based chapter checks are throttled above.
  if (drive === 'ambitious' || r.lastClaimAt === now) claimBounties(s, b.id, t, r, now);
  if (botMayUpgradeCastle(s, b.id, t, now)) balanceForCastle(t, drive);
  manageBuild(s, b, t, drive, now, h.rand);
  // Ambitious lords grow their army alongside the city before spending the rest on research.
  if (drive === 'ambitious' || !botMayUpgradeCastle(s, b.id, t, now)) {
    manageTraining(s, b, t, drive, now);
    manageResearch(s, b, t, drive, now, h.rand);
  } else {
    manageResearch(s, b, t, drive, now, h.rand);
    manageTraining(s, b, t, drive, now);
  }
  if (!b.routine || (!botPace(s, b.id).power && !botPace(s, b.id).castle && routineRoll(b, now, 'speedup') < (b.routine.persona === 'dedicated' ? 1 : b.routine.persona === 'regular' ? 0.75 : 0.45))
      || ((botPace(s, b.id).power || botPace(s, b.id).castle) && routineRoll(b, now, 'capped-speedup') < 0.2)) {
    useBotSpeedups(t, r, now, drive, h.rand);
  }
  if (drive === 'ambitious' ? h.rand() < 0.3 : h.rand() < 0.12) startBotExpedition(s, t, r, now);
  keepGathering(s, b, t, drive, now, h.rand, h.dist);
  return true;
}

/** Collect claimed rewards without building, researching or using speedups. */
export function botQuickCollect(s: GameState, b: BotMind, now: number): void {
  const t = townOfBot(s, b.id);
  if (!t) return;
  const r = botGrowthOf(s, b.id);
  seedRecord(s, b.id, t, r);
  if (now - (r.lastClaimAt ?? -Infinity) >= 120 * MIN) {
    r.lastClaimAt = now;
    claimRewards(s, b.id, t, r);
  }
  claimBounties(s, b.id, t, r, now);
}

/** Casual lords keep a smaller army and only train beyond it when food storage is nearly full. */
export function botCasualArmyFull(s: GameState, owner: string, t: Town): boolean {
  if (troopCount(t.troops) < Math.max(80, t.buildings.castle * 20)) return false;
  if (t.resources.food >= storageCap(t) * 0.9) return false;
  let army = troopCount(t.troops);
  for (const m of s.marches) if (m.owner === owner) army += troopCount(m.troops);
  return army >= Math.max(80, t.buildings.castle * 20);
}

/** Expedition returns happen on time like players', even if the bot is away. */
export function processBotGrowth(s: GameState, now: number): void {
  const all = (s as GameState & GrowthState).botGrowth;
  if (!all) return;
  for (const id in all) {
    const r = all[id];
    if (!r.expedition || r.expedition.endsAt > now) continue;
    const t = townOfBot(s, id);
    if (t) processBotExpeditionReturn(s, t, r, now);
  }
}

/** Session follow-ups: ambitious bots occasionally check their city once more during a login. */
export function botSessionNext(s: GameState, b: BotMind, now: number, rnd: () => number): number | null {
  const r = botGrowthOf(s, b.id);
  if (r.drive !== 'ambitious') { r.session = 0; return null; }
  if ((r.session ?? 0) > 0) {
    r.session = (r.session ?? 0) - 1;
    r.followUp = true;
    return now + (5 + rnd() * 8) * MIN;
  }
  if (rnd() < 0.2) {
    r.session = 1;
    r.followUp = true;
    return now + (5 + rnd() * 8) * MIN;
  }
  return null;
}

export function botDrivenLoginScale(s: GameState, b: BotMind): number {
  const d = botDriveOf(s, b.id);
  return d === 'ambitious' ? 1 : d === 'steady' ? 1.35 : 1.8;
}

/** Within a play session a driven bot only checks its city; other activity waits for a new login. */
export function takeBotFollowUp(s: GameState, botId: string): boolean {
  const r = (s as GrowthState).botGrowth?.[botId];
  if (!r?.followUp) return false;
  r.followUp = false;
  return r.drive !== 'casual';
}

export function botOnExpeditionHero(s: GameState, owner: string): boolean {
  return !!(s as GrowthState).botGrowth?.[owner]?.expedition;
}
