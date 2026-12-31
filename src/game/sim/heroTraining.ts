// Training Arena (Hero Hall): idle heroes train for XP per hour. Also holds the passive hero XP bonus,
// which moved here from the Hero Monument, and the hidden rival-bot use of the arena.
import type { GameState, Hero, Town } from './types';
import type { HeroId } from '../config/heroes';
import { heroXpForLevel } from '../config/heroes';
import { heroHallXpMult } from '../config/progression';
import { scoutWorld, switchScoutPerspective } from './multiplayerScout';
import { progressBotHero } from './heroesGear';

const HOUR = 3_600_000;
/** Player heroes stop levelling at 60 (the existing hard cap). */
export const PLAYER_HERO_LEVEL_CAP = 60;

export interface TrainingAssignment { heroId: HeroId; since: number; settledAt: number }

declare module './types' {
  interface GameState {
    /** Hidden rival Training Arena state, by bot owner. Never projected to players. */
    botArena?: Record<string, { since?: number; credit: number }>;
  }
  interface CityFeatures {
    /** Heroes assigned to the Training Arena. */
    training?: TrainingAssignment[];
    /** Passive hero XP bonus kept from before the bonus moved to the Hero Hall (never lowers a lord's bonus). */
    heroXpBonusFloor?: number;
  }
}

const lvl = (t: Town | undefined, b: 'herohall' | 'heroMonument') => Math.max(0, t?.buildings?.[b] ?? 0);
const playerTownOf = (s: GameState) => s.towns.find((t) => t.owner === 'player');

/** Former Hero Monument XP aura: +4% per level plus +2% at Lv 5/10/15/20/25. Kept for migration and the merged Hall bonus. */
export function legacyMonumentXpBonusAt(level: number): number {
  const l = Math.max(0, level);
  let m = 0;
  for (const k of [5, 10, 15, 20, 25]) if (l >= k) m++;
  return 0.04 * l + 0.02 * m;
}

/** Hero Hall passive hero XP bonus: the former Monument aura curve, plus the Hall's own +5% at Lv 22 and 25. */
export function heroHallXpBonusAt(level: number): number {
  return legacyMonumentXpBonusAt(level) + (heroHallXpMult(level) - 1);
}

/** Effective passive hero XP bonus for the bound lord: the Hall bonus, or the saved pre-move bonus if higher. */
export function heroXpBonus(s: GameState): number {
  return Math.max(heroHallXpBonusAt(lvl(playerTownOf(s), 'herohall')), s.city?.heroXpBonusFloor ?? 0);
}

/** Training slots: 1 from Lv 1, 2 from Lv 10, 3 from Lv 20. */
export function trainingSlotsAt(level: number): number {
  const l = Math.max(0, level);
  if (l <= 0) return 0;
  return 1 + (l >= 10 ? 1 : 0) + (l >= 20 ? 1 : 0);
}

/** Base training XP per hour before the passive hero XP bonus: grows steadily and steps up at Lv 10 and 20. */
export function trainingXpPerHourAt(level: number): number {
  const l = Math.max(0, level);
  if (l <= 0) return 0;
  return 10 + 4 * l + (l >= 10 ? 10 : 0) + (l >= 20 ? 20 : 0);
}

export function trainingXpPerHour(s: GameState): number {
  return Math.round(trainingXpPerHourAt(lvl(playerTownOf(s), 'herohall')) * (1 + heroXpBonus(s)));
}

export function trainingList(s: GameState): TrainingAssignment[] {
  const list = s.city?.training;
  return Array.isArray(list) ? list : [];
}

export function heroTraining(s: GameState, heroId: HeroId): boolean {
  return trainingList(s).some((a) => a.heroId === heroId);
}

function addTrainingXp(h: Hero, xp: number): void {
  if (h.level >= PLAYER_HERO_LEVEL_CAP) { h.xp = 0; return; }
  h.xp += xp;
  while (h.level < PLAYER_HERO_LEVEL_CAP && h.xp >= heroXpForLevel(h.level)) {
    h.xp -= heroXpForLevel(h.level);
    h.level++;
  }
  if (h.level >= PLAYER_HERO_LEVEL_CAP) h.xp = 0;
}

/** Credit training XP up to the given time. Continuous: partial hours count. */
export function settleTraining(s: GameState, now: number): void {
  const list = s.city?.training;
  if (!Array.isArray(list) || !list.length) return;
  const rate = trainingXpPerHour(s);
  for (const a of list) {
    if (!Number.isFinite(a.settledAt)) a.settledAt = Number.isFinite(a.since) ? a.since : now;
    const dt = now - a.settledAt;
    if (dt <= 0) continue;
    const h = s.heroes.find((x) => x.id === a.heroId);
    if (h && h.unlocked) addTrainingXp(h, (rate * dt) / HOUR);
    a.settledAt = now;
  }
}

export function startHeroTraining(s: GameState, heroId: HeroId, now: number, busy: (s: GameState, id: HeroId) => boolean): string | null {
  now = Math.max(now, s.lastTick);
  const hall = lvl(playerTownOf(s), 'herohall');
  if (hall <= 0) return 'Build the Hero Hall to train heroes.';
  const h = s.heroes.find((x) => x.id === heroId);
  if (!h || !h.unlocked) return 'Choose an unlocked hero to train.';
  if (heroTraining(s, heroId)) return 'That hero is already training.';
  if (busy(s, heroId)) return 'That hero is busy.';
  if (h.level >= PLAYER_HERO_LEVEL_CAP) return 'That hero has reached the maximum level.';
  settleTraining(s, now);
  const list = trainingList(s);
  if (list.length >= trainingSlotsAt(hall)) return 'All training slots are in use.';
  s.city!.training = [...list, { heroId, since: now, settledAt: now }];
  return null;
}

/** Instant recall; XP earned so far is kept. */
export function recallHeroTraining(s: GameState, heroId: HeroId, now: number): string | null {
  now = Math.max(now, s.lastTick);
  if (!heroTraining(s, heroId)) return 'That hero is not training.';
  settleTraining(s, now);
  s.city!.training = trainingList(s).filter((a) => a.heroId !== heroId);
  return null;
}

/** Drop assignments for heroes that are no longer unlocked or valid. */
export function normalizeTraining(s: GameState): void {
  const c = s.city;
  if (!c || c.training === undefined) return;
  if (!Array.isArray(c.training)) { c.training = []; return; }
  c.training = c.training.filter((a) => a && typeof a.heroId === 'string' && s.heroes?.some((h) => h.id === a.heroId && h.unlocked));
}

// ======================= other lords and rival bots =======================

/** Multiplayer: settle Training Arena XP for every lord that is not currently bound as 'player'. */
export function settleOtherTraining(s: GameState, now: number): void {
  const w = scoutWorld(s);
  if (!w) return;
  for (const id of Object.keys(w.players)) {
    if (w.bound === id) continue;
    if (!w.players[id].city?.training?.length) continue;
    const previous = w.bound ?? null;
    switchScoutPerspective(s, id);
    try { settleTraining(s, now); }
    finally { switchScoutPerspective(s, previous); }
  }
}

/** Hidden: real hours of arena training that equal one organic rival-hero improvement. */
export const BOT_ARENA_HOURS_PER_STEP = 6;

/**
 * Hidden rival behaviour: a rival whose Hero Hall stands and whose hero is idle trains it in the arena.
 * Arena credit slowly advances the same organic improvement its actions give, within the Castle-based caps.
 * A hero that marches leaves the arena (see botMarchHeroId), so bot marches are unchanged.
 */
export function processBotArena(s: GameState, now: number): void {
  if (!s.botHeroes?.length) return;
  const arena = (s.botArena ??= {});
  for (const bh of s.botHeroes) {
    const town = s.towns.find((t) => t.owner === bh.owner);
    const hall = town?.buildings.herohall ?? 0;
    const busy = s.marches.some((m) => m.owner === bh.owner && m.heroId === bh.archetype) || s.sieges.some((g) => g.attacker === bh.owner && g.heroId === bh.archetype);
    const st = (arena[bh.owner] ??= { credit: 0 });
    if (!town || hall <= 0 || busy) { st.since = undefined; continue; }
    if (st.since === undefined || !Number.isFinite(st.since) || st.since > now) { st.since = now; continue; }
    const hours = (now - st.since) / HOUR;
    st.since = now;
    // Higher Hero Halls train faster, mirroring the player rate curve.
    st.credit += hours * (trainingXpPerHourAt(hall) / trainingXpPerHourAt(1)) / BOT_ARENA_HOURS_PER_STEP;
    let guard = 0;
    while (st.credit >= 1 && guard++ < 50) {
      st.credit -= 1;
      for (let i = 0; i < 3; i++) progressBotHero(s, bh.owner);
    }
  }
}

/** Remove hidden arena state before a state is shown to players. */
export function hideBotArena<T extends { botArena?: unknown }>(view: T): void {
  delete view.botArena;
}
