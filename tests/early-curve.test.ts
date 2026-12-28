import { describe, it, expect } from 'vitest';
import { newGame, tick, playerTown, storageCap, grantChapterXp, CHAPTER_OBJECTIVES, chapterViews, chapterState, claimChapterObjective } from '../src/game/sim/engine';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown } from '../src/game/sim/multiplayer';
import type { GameState, Res } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const KEYS: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];
const EARLY = ['c1_castle', 'c1_economy', 'c1_train', 'c1_hunt', 'c2_scout', 'c2_research'];
const reward = (id: string) => CHAPTER_OBJECTIVES.find((o) => o.id === id)!.reward.resources;

function completeEarly(s: GameState) {
  const town = playerTown(s);
  town.buildings.castle = 3;
  town.buildings.farm = 3;
  s.stats.trained = 50;
  s.stats.hunts = 1;
  s.stats.researched = 2;
  chapterState(s).counters.scouts = 1;
}

describe('early chapter resource rewards', () => {
  it('gives every Castle Lv 1-4 chapter objective food, wood, stone and gold', () => {
    for (const id of EARLY) for (const k of KEYS) expect(reward(id)[k] ?? 0, id + ' ' + k).toBeGreaterThan(0);
    expect(CHAPTER_OBJECTIVES.filter((o) => o.chapter === 1).every((o) => EARLY.includes(o.id))).toBe(true);
  });

  it('pays each reward once through the claim flow and allows overflow like other chapter rewards', () => {
    const s = newGame(T0, 7);
    tick(s, T0 + 1000);
    const p = playerTown(s);
    expect(claimChapterObjective(s, 'c1_castle', grantChapterXp)).toMatch(/not complete/i);
    completeEarly(s);
    const cap = storageCap(p);
    for (const k of KEYS) p.resources[k] = cap;
    for (const id of EARLY) {
      const before = { ...p.resources };
      expect(claimChapterObjective(s, id, grantChapterXp)).toBeNull();
      for (const k of KEYS) expect(p.resources[k]).toBe(before[k] + (reward(id)[k] ?? 0));
      const after = { ...p.resources };
      expect(claimChapterObjective(s, id, grantChapterXp)).toMatch(/Already claimed/);
      expect(p.resources).toEqual(after);
    }
    for (const k of KEYS) expect(p.resources[k]).toBeGreaterThan(cap);
  });

  it('keeps existing saves compatible without retroactively paying claimed objectives', () => {
    const s = newGame(T0, 7);
    tick(s, T0 + 1000);
    completeEarly(s);
    chapterState(s).claimed = ['c1_castle', 'c1_hunt'];
    const m = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
    saveGame(storage, s);
    const loaded = loadGame(storage, s.lastTick).state;
    const p = playerTown(loaded);
    expect(chapterState(loaded).claimed).toEqual(['c1_castle', 'c1_hunt']);
    const before = { ...p.resources };
    expect(before).toEqual(playerTown(s).resources);
    expect(claimChapterObjective(loaded, 'c1_castle', grantChapterXp)).toMatch(/Already claimed/);
    expect(p.resources).toEqual(before);
    expect(claimChapterObjective(loaded, 'c1_economy', grantChapterXp)).toBeNull();
    for (const k of KEYS) expect(p.resources[k]).toBe(before[k] + (reward('c1_economy')[k] ?? 0));
  });

  it('pays each multiplayer lord independently and preserves claims across server saves', () => {
    let w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
    for (const id of ['alice', 'bob']) {
      const rec = w.players[id];
      humanTown(w, id)!.buildings.castle = 3;
      humanTown(w, id)!.buildings.farm = 3;
      rec.stats.trained = 50;
      rec.stats.hunts = 1;
    }
    w.players.bob.chapters!.claimed.push('c1_castle');
    w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));

    for (const id of ['c1_castle', 'c1_economy', 'c1_train', 'c1_hunt']) {
      const beforeA = { ...humanTown(w, 'alice')!.resources };
      const beforeB = { ...humanTown(w, 'bob')!.resources };
      expect(chapterViews(projectStateForPlayer(w, 'alice'))[0].objectives.find((o) => o.id === id)!.reward.resources).toEqual(reward(id));
      expect(applyPlayerCommand(w, 'alice', { type: 'claim_chapter_objective', objectiveId: id }).ok).toBe(true);
      for (const k of KEYS) {
        expect(humanTown(w, 'alice')!.resources[k]).toBe(beforeA[k] + (reward(id)[k] ?? 0));
        expect(humanTown(w, 'bob')!.resources[k]).toBe(beforeB[k]);
      }
      expect(applyPlayerCommand(w, 'alice', { type: 'claim_chapter_objective', objectiveId: id }).ok).toBe(false);
      const bob = applyPlayerCommand(w, 'bob', { type: 'claim_chapter_objective', objectiveId: id });
      expect(bob.ok).toBe(id !== 'c1_castle');
      for (const k of KEYS) expect(humanTown(w, 'bob')!.resources[k]).toBe(beforeB[k] + (id === 'c1_castle' ? 0 : reward(id)[k] ?? 0));
    }
  });
});
