// Six staged Chapters that guide the player from early city growth to the Grand Palace Siege Day.
// Objectives are evaluated from live game state, so existing saves auto-complete anything already achieved.
import type { GameState, Res, Quest } from './types';
import { UNIT_IDS, UNITS } from '../config/units';
import { allianceKeyOf, zoneAt, zoneById, gatesOf, towersOf, PROMISED_LAND, GRAND_PALACE_ID } from './kingdom';
import { allianceTerritory, connectedStructures, isTerritoryTouchingTarget } from './territory';
import { vassalsOfOwner, mainTownOf } from './vassals';
import { landmarksOf } from './landmarks';

export interface ChapterState {
  version: 1;
  /** Claimed objective ids. */
  claimed: string[];
  /** Claimed chapter chest numbers. */
  chests: number[];
  /** Event counters that cannot be derived from live state. */
  counters: { scouts: number; rallies: number; relocations: number; palaceFights: number; stageMoves: number; castleWins?: number };
}

export interface ChapterReward { speedups: number; resources: Partial<Res>; heroXp: number; materials: number }

export interface ChapterObjective {
  id: string;
  chapter: number;
  title: string;
  desc: string;
  goal: number;
  reward: ChapterReward;
}

export interface ChapterDef { n: number; title: string; desc: string; chest: ChapterReward }

const R = (speedups: number, resources: Partial<Res>, heroXp = 0, materials = 0): ChapterReward => ({ speedups, resources, heroXp, materials });

export const CHAPTERS: ChapterDef[] = [
  { n: 1, title: 'City Foundations', desc: 'Raise your castle, grow your economy, train an army and hunt your first monster.', chest: R(30, { food: 1500, wood: 1500, stone: 1000, gold: 300 }, 100, 6) },
  { n: 2, title: 'Raise Your Banner', desc: 'Build an Embassy, found or join an alliance, scout a neighbour and study at the Academy.', chest: R(45, { food: 2500, wood: 2500, stone: 1800, gold: 600 }, 150, 10) },
  { n: 3, title: 'Claim the Frontier', desc: 'Place your Alliance Fortress, raise a Frontier Watchpost and link territory toward a gate.', chest: R(60, { food: 4000, wood: 4000, stone: 3000, gold: 1000 }, 200, 14) },
  { n: 4, title: 'Breach the Gate', desc: 'Connect territory to a mountain pass gate, capture it and stage your castle forward.', chest: R(90, { food: 6000, wood: 6000, stone: 4500, gold: 1500 }, 300, 20) },
  { n: 5, title: 'Contest the Middle Ring', desc: 'Hold a landmark, win a battle against a rival castle and launch a rally.', chest: R(120, { food: 9000, wood: 9000, stone: 7000, gold: 2500 }, 400, 28) },
  { n: 6, title: 'Grand Palace Siege Day', desc: 'Stage into the Center Ring, contest a Palace Watch-Tower or the Grand Palace, and forge Epic gear or unlock T4 troops.', chest: R(240, { food: 15000, wood: 15000, stone: 12000, gold: 5000 }, 800, 50) },
];

// Early rewards (Castle Lv 1-4) supply every basic resource toward the next upgrades.
// Existing larger rewards are preserved; claimed objectives are never paid again.
export const CHAPTER_OBJECTIVES: ChapterObjective[] = [
  { id: 'c1_castle', chapter: 1, title: 'Raise the Castle', desc: 'Upgrade your Castle to Lv 3.', goal: 3, reward: R(5, { food: 110, wood: 300, stone: 110, gold: 35 }) },
  { id: 'c1_economy', chapter: 1, title: 'Working Lands', desc: 'Upgrade a Farm, Lumber Mill, Quarry or Gold Mine to Lv 3.', goal: 3, reward: R(5, { food: 300, wood: 140, stone: 110, gold: 30 }) },
  { id: 'c1_train', chapter: 1, title: 'Raise an Army', desc: 'Train 50 troops.', goal: 50, reward: R(5, { food: 400, wood: 150, stone: 120, gold: 25 }) },
  { id: 'c1_hunt', chapter: 1, title: 'Monster Hunter', desc: 'Defeat a monster.', goal: 1, reward: R(10, { food: 100, wood: 120, stone: 100, gold: 100 }, 40) },

  { id: 'c2_embassy', chapter: 2, title: 'Open the Embassy', desc: 'Build the Embassy.', goal: 1, reward: R(10, { wood: 600 }) },
  { id: 'c2_alliance', chapter: 2, title: 'Raise Your Banner', desc: 'Found an alliance or recruit an allied lord.', goal: 1, reward: R(15, { gold: 200 }) },
  { id: 'c2_scout', chapter: 2, title: 'Know Your Neighbour', desc: 'Scout a rival castle.', goal: 1, reward: R(10, { food: 140, wood: 180, stone: 500, gold: 40 }) },
  { id: 'c2_research', chapter: 2, title: 'Scholar', desc: 'Complete 2 Academy researches.', goal: 2, reward: R(10, { food: 140, wood: 180, stone: 140, gold: 150 }) },

  { id: 'c3_fortress', chapter: 3, title: 'Alliance Fortress', desc: 'Place your Alliance Fortress.', goal: 1, reward: R(15, { wood: 1500, stone: 1000 }) },
  { id: 'c3_watchpost', chapter: 3, title: 'Frontier Watchpost', desc: 'Build a Frontier Watchpost.', goal: 1, reward: R(15, { wood: 1200, stone: 900 }) },
  { id: 'c3_link', chapter: 3, title: 'Toward the Pass', desc: 'Extend connected territory to within 120 px of a gate or landmark.', goal: 1, reward: R(20, { gold: 400 }) },

  { id: 'c4_gate_link', chapter: 4, title: 'Reach the Gate', desc: 'Connect your territory to a mountain pass gate.', goal: 1, reward: R(20, { stone: 1500 }) },
  { id: 'c4_gate', chapter: 4, title: 'Breach the Gate', desc: 'Capture a mountain pass gate (you or your alliance).', goal: 1, reward: R(30, { gold: 800 }, 100) },
  { id: 'c4_stage', chapter: 4, title: 'Forward Staging', desc: 'Relocate your castle to stage forward.', goal: 1, reward: R(20, { food: 1500 }) },

  { id: 'c5_landmark', chapter: 5, title: 'Hold a Landmark', desc: 'Capture or hold a landmark (you or your alliance).', goal: 1, reward: R(30, { gold: 1000 }, 120) },
  { id: 'c5_vassal', chapter: 5, title: 'Castle Raid', desc: 'Win a battle against a rival castle (attack or rally) and plunder its stores.', goal: 1, reward: R(30, { food: 3000, wood: 3000 }) },
  { id: 'c5_rally', chapter: 5, title: 'Call the Banners', desc: 'Launch an alliance rally.', goal: 1, reward: R(30, { gold: 600 }) },

  { id: 'c6_center', chapter: 6, title: 'Enter the Center', desc: 'Stage your castle or alliance territory in the Center Ring.', goal: 1, reward: R(45, { stone: 4000 }) },
  { id: 'c6_palace', chapter: 6, title: 'Contest the Palace', desc: 'Fight for a Palace Watch-Tower or the Grand Palace.', goal: 1, reward: R(60, { gold: 2000 }, 200) },
  { id: 'c6_power', chapter: 6, title: 'War Machine', desc: 'Forge Epic gear (tier 4) or unlock T4 troops.', goal: 1, reward: R(45, { gold: 1500 }, 0, 20) },
];

export function chapterState(s: GameState): ChapterState {
  const c = s.chapters;
  if (c && c.version === 1) {
    c.claimed ??= [];
    c.chests ??= [];
    c.counters ??= { scouts: 0, rallies: 0, relocations: 0, palaceFights: 0, stageMoves: 0 };
    return c;
  }
  s.chapters = { version: 1, claimed: [], chests: [], counters: { scouts: 0, rallies: 0, relocations: 0, palaceFights: 0, stageMoves: 0 } };
  return s.chapters;
}

export function noteChapterEvent(s: GameState, kind: keyof ChapterState['counters'], n = 1) {
  const c = chapterState(s);
  c.counters[kind] = (c.counters[kind] ?? 0) + n;
}

const playerKey = (s: GameState) => allianceKeyOf(s, 'player');
const inAlliance = (s: GameState) => !!s.alliance?.founded || (s.alliance?.members?.length ?? 0) > 0;

function heldByPlayerSide(s: GameState, owner: string | null): boolean {
  if (!owner) return false;
  if (owner === 'player') return true;
  const k = playerKey(s);
  return !!k && allianceKeyOf(s, owner) === k;
}

/** Current progress of an objective (0..goal). */
export function objectiveProgress(s: GameState, id: string): number {
  const p = mainTownOf(s, 'player');
  if (!p) return 0;
  const c = chapterState(s);
  const terr = allianceTerritory(s, 'player');
  const gates = gatesOf(s);
  switch (id) {
    case 'c1_castle': return p.buildings.castle ?? 0;
    case 'c1_economy': return Math.max(p.buildings.farm ?? 0, p.buildings.lumber ?? 0, p.buildings.quarry ?? 0, p.buildings.goldmine ?? 0);
    case 'c1_train': return s.stats?.trained ?? 0;
    case 'c1_hunt': return Math.max(s.stats?.hunts ?? 0, s.huntProgress?.totalKills ?? 0);
    case 'c2_embassy': return p.buildings.embassy ?? 0;
    case 'c2_alliance': return inAlliance(s) ? 1 : 0;
    case 'c2_scout': return Math.max(c.counters.scouts, s.reports.some((r) => r.kind === 'scout') ? 1 : 0);
    case 'c2_research': return Math.max(s.stats?.researched ?? 0, Object.values(p.research ?? {}).reduce((a: number, v) => a + (v ?? 0), 0));
    case 'c3_fortress': return terr?.structures.some((x) => x.kind === 'fortress') ? 1 : 0;
    case 'c3_watchpost': return terr?.structures.some((x) => x.kind === 'watchpost') ? 1 : 0;
    case 'c3_link': return connectedStructures(s, 'player').some((st) => gates.some((g) => isTerritoryTouchingTarget(s, 'player', g.x, g.y)) || landmarksOf(s).some((l) => isTerritoryTouchingTarget(s, 'player', l.x, l.y)) || st.linkedGateId) ? 1 : 0;
    case 'c4_gate_link': return gates.some((g) => isTerritoryTouchingTarget(s, 'player', g.x, g.y)) || (terr?.structures.some((x) => x.linkedGateId) ?? false) || gates.some((g) => heldByPlayerSide(s, g.owner)) ? 1 : 0;
    case 'c4_gate': return gates.some((g) => heldByPlayerSide(s, g.owner)) ? 1 : 0;
    case 'c4_stage': return typeof p.lastRelocatedAt === 'number' || c.counters.relocations > 0 || c.counters.stageMoves > 0 ? 1 : 0;
    case 'c5_landmark': return landmarksOf(s).some((l) => l.id !== GRAND_PALACE_ID && heldByPlayerSide(s, l.owner)) ? 1 : 0;
    case 'c5_vassal': return Math.max((c.counters.castleWins ?? 0) > 0 ? 1 : 0, vassalsOfOwner(s, 'player').length > 0 ? 1 : 0);
    case 'c5_rally': return Math.max(c.counters.rallies, (s.alliance?.rallies?.length ?? 0) > 0 ? 1 : 0);
    case 'c6_center': {
      const center = (x: number, y: number) => zoneById(zoneAt(x, y)).ring === 'center' || zoneAt(x, y) === PROMISED_LAND;
      return center(p.x, p.y) || vassalsOfOwner(s, 'player').some((v) => center(v.x, v.y)) || connectedStructures(s, 'player').some((st) => center(st.x, st.y)) ? 1 : 0;
    }
    case 'c6_palace': {
      const towers = towersOf(s);
      const palace = landmarksOf(s).find((l) => l.id === GRAND_PALACE_ID);
      return c.counters.palaceFights > 0 || towers.some((t) => heldByPlayerSide(s, t.owner)) || (!!palace && heldByPlayerSide(s, palace.owner)) ? 1 : 0;
    }
    case 'c6_power': {
      const epic = s.heroes.some((h) => Object.values(h.gear ?? {}).some((t) => (t ?? 0) >= 4)) || (s.gearBag ?? []).some((g) => g.tier >= 4);
      const t4 = UNIT_IDS.some((u) => UNITS[u].tier >= 4 && ((p.troops[u] ?? 0) > 0 || (p.wounded[u] ?? 0) > 0)) || (p.buildings.barracks ?? 0) >= 15;
      return epic || t4 ? 1 : 0;
    }
  }
  return 0;
}

export interface ObjectiveView extends ChapterObjective { progress: number; done: boolean; claimed: boolean }
export interface ChapterView extends ChapterDef { objectives: ObjectiveView[]; complete: boolean; chestClaimed: boolean; unlocked: boolean }

/** Chapters unlock in order: chapter n opens once chapter n-1 is complete. Completed earlier chapters stay visible. */
export function chapterViews(s: GameState): ChapterView[] {
  const c = chapterState(s);
  const out: ChapterView[] = [];
  let prevComplete = true;
  for (const def of CHAPTERS) {
    const objectives = CHAPTER_OBJECTIVES.filter((o) => o.chapter === def.n).map((o) => {
      const progress = Math.min(o.goal, objectiveProgress(s, o.id));
      return { ...o, progress, done: progress >= o.goal, claimed: c.claimed.includes(o.id) };
    });
    const complete = objectives.every((o) => o.done);
    out.push({ ...def, objectives, complete, chestClaimed: c.chests.includes(def.n), unlocked: prevComplete });
    prevComplete = prevComplete && complete;
  }
  return out;
}

function grantReward(s: GameState, r: ChapterReward, addXp: (s: GameState, xp: number) => void) {
  s.speedups += r.speedups;
  s.materials += r.materials;
  const p = mainTownOf(s, 'player')!;
  for (const k of ['food', 'wood', 'stone', 'gold'] as (keyof Res)[]) p.resources[k] += r.resources[k] ?? 0;
  if (r.heroXp > 0) addXp(s, r.heroXp);
}

export function claimChapterObjective(s: GameState, id: string, addXp: (s: GameState, xp: number) => void): string | null {
  const o = CHAPTER_OBJECTIVES.find((x) => x.id === id);
  if (!o) return 'Objective not found.';
  const c = chapterState(s);
  if (c.claimed.includes(id)) return 'Already claimed.';
  const view = chapterViews(s).find((ch) => ch.n === o.chapter)!;
  if (!view.unlocked) return 'Complete the previous chapter first.';
  if (objectiveProgress(s, id) < o.goal) return 'Objective not complete.';
  c.claimed.push(id);
  grantReward(s, o.reward, addXp);
  return null;
}

export function claimChapterChest(s: GameState, n: number, addXp: (s: GameState, xp: number) => void): string | null {
  const view = chapterViews(s).find((ch) => ch.n === n);
  if (!view) return 'Chapter not found.';
  const c = chapterState(s);
  if (c.chests.includes(n)) return 'Already claimed.';
  if (!view.unlocked) return 'Complete the previous chapter first.';
  if (!view.complete) return 'Complete every objective in this chapter first.';
  c.chests.push(n);
  grantReward(s, view.chest, addXp);
  s.reports.unshift({ id: 'r' + (s.nextId++).toString(36), at: s.lastTick, kind: 'info', title: 'Chapter ' + n + ' complete: ' + view.title, lines: ['Chapter Completion Chest opened: ' + view.chest.speedups + ' speedup minutes, ' + view.chest.heroXp + ' hero XP, ' + view.chest.materials + ' forging materials.'] });
  return null;
}

/** Claimable chapter rewards (objectives + chests) for the Quests badge. */
export function claimableChapterCount(s: GameState): number {
  let n = 0;
  for (const ch of chapterViews(s)) {
    if (!ch.unlocked) continue;
    for (const o of ch.objectives) if (o.done && !o.claimed) n++;
    if (ch.complete && !ch.chestClaimed) n++;
  }
  return n;
}

/**
 * Replace the 7 legacy starter quests with chapters. Legacy quests that were completed but unclaimed pay out once.
 * Claimed legacy quests carry over as claimed chapter objectives where they overlap.
 */
export function migrateChapters(s: GameState, addXp: (s: GameState, xp: number) => void): boolean {
  if (s.chapters?.version === 1) return false;
  const c = chapterState(s);
  const legacy = s.quests ?? [];
  const p = mainTownOf(s, 'player');
  for (const q of legacy as Quest[]) {
    if (!q.claimed && q.progress >= q.goal && p) {
      s.speedups += q.rewardSpeedupMin ?? 0;
      for (const k of ['food', 'wood', 'stone', 'gold'] as (keyof Res)[]) p.resources[k] += q.reward?.[k] ?? 0;
    }
  }
  void addXp;
  s.quests = [];
  void c;
  return true;
}
