// Beginner tutorial state machine. Pure functions over GameState.
import type { GameState, TutorialState } from './types';
import { playerTown, troopCount } from './engine';

export const TUTORIAL_STEPS = 7;

export const TUTORIAL_REWARD = { food: 120, wood: 120, stone: 100, gold: 50, speedupMin: 15 };

export type TutorialScreen = 'city' | 'map' | 'army' | 'heroes' | 'quests' | 'reports' | 'alliance';

export function freshTutorial(): TutorialState {
  return { active: true, step: 0, completed: false, rewardClaimed: false, replay: false, markBuild: 0, markTrain: 0, markGather: 0, markHunt: 0, markBarracks: 0 };
}

/** Existing saves made before the tutorial: treat as finished so returning players are not interrupted. */
export function completedTutorial(): TutorialState {
  return { active: false, step: TUTORIAL_STEPS, completed: true, rewardClaimed: true, replay: false, markBuild: 0, markTrain: 0, markGather: 0, markHunt: 0, markBarracks: 0 };
}

export function migrateTutorial(s: GameState): void {
  const t = s.tutorial as Partial<TutorialState> | undefined;
  if (!t || typeof t !== 'object') { s.tutorial = completedTutorial(); return; }
  const base = completedTutorial();
  s.tutorial = {
    ...base, ...t,
    active: !!t.active,
    step: Math.max(0, Math.min(TUTORIAL_STEPS, Math.floor(Number(t.step) || 0))),
  };
}

// ---------- progress signals (count actions started OR finished) ----------
const playerMarches = (s: GameState, kind: 'gather' | 'hunt') => s.marches.filter((m) => m.owner === 'player' && m.kind === kind).length;
export function buildSignal(s: GameState): number { return s.stats.upgrades + playerTown(s).buildQueue.length; }
export function trainSignal(s: GameState): number { return s.stats.trained + playerTown(s).trainQueue.reduce((a, j) => a + j.count, 0); }
export function gatherSignal(s: GameState): number { return s.stats.gathers + playerMarches(s, 'gather'); }
export function huntSignal(s: GameState): number { return s.stats.hunts + playerMarches(s, 'hunt'); }

function captureMarks(s: GameState): void {
  const t = s.tutorial;
  t.markBuild = buildSignal(s);
  t.markTrain = trainSignal(s);
  t.markGather = gatherSignal(s);
  t.markHunt = huntSignal(s);
  t.markBarracks = playerTown(s).buildings.barracks;
}

function goTo(s: GameState, step: number): void {
  s.tutorial.step = Math.min(TUTORIAL_STEPS, step);
  captureMarks(s);
}

/** Move to the next step (Let's Go / Next). Does nothing on the final step, which finishes via finishTutorial. */
export function advanceTutorial(s: GameState): void {
  if (!s.tutorial.active) return;
  if (s.tutorial.step >= TUTORIAL_STEPS - 1) return;
  goTo(s, s.tutorial.step + 1);
}

export function skipTutorial(s: GameState): void {
  s.tutorial.active = false;
  s.tutorial.completed = true;
  s.tutorial.step = TUTORIAL_STEPS;
}

/** Replay from the menu. Keeps rewardClaimed so the starter gift is never granted twice. */
export function restartTutorial(s: GameState): void {
  s.tutorial.active = true;
  s.tutorial.completed = false;
  s.tutorial.replay = true;
  goTo(s, 0);
}

/** Finish step 6. Grants the starter gift once. Returns true if the gift was granted now. */
export function finishTutorial(s: GameState): boolean {
  const t = s.tutorial;
  let granted = false;
  if (!t.rewardClaimed) {
    const p = playerTown(s);
    p.resources.food += TUTORIAL_REWARD.food;
    p.resources.wood += TUTORIAL_REWARD.wood;
    p.resources.stone += TUTORIAL_REWARD.stone;
    p.resources.gold += TUTORIAL_REWARD.gold;
    s.speedups += TUTORIAL_REWARD.speedupMin;
    t.rewardClaimed = true;
    granted = true;
  }
  t.active = false;
  t.completed = true;
  t.step = TUTORIAL_STEPS;
  return granted;
}

/** True when step 1 is about building the Barracks (fresh game) rather than upgrading any building. */
export function stepOneIsBarracks(s: GameState): boolean {
  return s.tutorial.markBarracks < 1;
}

/**
 * Auto-advance the tutorial based on what the player has done. Call after actions, on tab changes and on ticks.
 * Returns true if the step changed.
 */
export function syncTutorialProgress(s: GameState, screen?: TutorialScreen): boolean {
  const t = s.tutorial;
  if (!t || !t.active) return false;
  const p = playerTown(s);
  const before = t.step;
  switch (t.step) {
    case 1: {
      const barracksQueued = p.buildQueue.some((j) => j.building === 'barracks');
      if (t.markBarracks < 1) {
        if (barracksQueued || p.buildings.barracks >= 1) goTo(s, 2);
      } else if (buildSignal(s) > t.markBuild) goTo(s, 2);
      break;
    }
    case 2:
      if (trainSignal(s) > t.markTrain) goTo(s, 3);
      break;
    case 3:
      if (screen === 'map') goTo(s, 4);
      break;
    case 4:
      if (gatherSignal(s) > t.markGather) goTo(s, 5);
      break;
    case 5:
      if (huntSignal(s) > t.markHunt) goTo(s, 6);
      break;
  }
  return t.step !== before;
}

/** Whether the banner should offer a fallback Next button so the step can never soft-lock. */
export function tutorialNextAvailable(s: GameState): boolean {
  const t = s.tutorial;
  if (!t.active) return false;
  const p = playerTown(s);
  if (t.step === 1) return t.replay || p.buildQueue.length > 0;
  if (t.step === 2) {
    if (t.replay || p.trainQueue.length > 0) return true;
    if (p.buildings.barracks < 1 && !p.buildQueue.some((j) => j.building === 'barracks')) return true;
    return false;
  }
  if (t.step === 4) return t.replay || troopCount(p.troops) === 0;
  if (t.step === 5) {
    if (t.replay || troopCount(p.troops) === 0) return true;
    // Hunts need a hero: if every unlocked hero is away marching, offer Next so the step cannot stall.
    const unlocked = s.heroes.filter((h) => h.unlocked);
    const busy = (id: string) => s.marches.some((m) => m.owner === 'player' && m.heroId === id);
    return unlocked.length > 0 && unlocked.every((h) => busy(h.id));
  }
  return false;
}

/** Nearest available resource node to the player's castle. */
export function nearestResourceNode(s: GameState) {
  const p = playerTown(s);
  let best: GameState['nodes'][number] | null = null;
  for (const n of s.nodes) {
    if (n.respawnAt !== null) continue;
    if (!best || Math.hypot(n.x - p.x, n.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y)) best = n;
  }
  return best;
}

/** Nearest living Tier 1 (Lv 1-5, non-boss) monster to the player's castle. */
export function nearestTier1Monster(s: GameState) {
  const p = playerTown(s);
  let best: GameState['monsters'][number] | null = null;
  const tier1 = s.monsters.filter((m) => m.alive && !m.boss && (m.tier ?? (m.level <= 5 ? 1 : 2)) === 1);
  const pool = tier1.length ? tier1 : s.monsters.filter((m) => m.alive && !m.boss);
  for (const m of pool) {
    if (!best || Math.hypot(m.x - p.x, m.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y)) best = m;
  }
  return best;
}
