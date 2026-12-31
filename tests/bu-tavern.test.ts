// Load the engine first, as the app does, to reproduce the circular-import initialization order.
import { newGame, playerTown, tick } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { tavernRewardBonusAt, getBuildingUpgradeEffects } from '../src/game/sim/city';
import { EXPEDITIONS, expeditionRewards, expeditionState, startExpedition } from '../src/game/sim/expeditions';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, tickMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function ready(level: number): GameState {
  const s = newGame(T0, 3);
  s.tutorial.active = false;
  const p = playerTown(s);
  p.buildings.tavern = level;
  p.buildings.hospital = 10;
  p.troops = { militia: 20000 };
  for (const h of s.heroes) h.unlocked = true;
  return s;
}

function heroId(s: GameState) {
  return s.heroes.find((h) => h.unlocked)!.id;
}

describe('Tavern expedition reward bonus', () => {
  it('is +4% per Tavern level', () => {
    expect(tavernRewardBonusAt(0)).toBe(0);
    expect(tavernRewardBonusAt(1)).toBeCloseTo(0.04);
    expect(tavernRewardBonusAt(5)).toBeCloseTo(0.2);
    expect(tavernRewardBonusAt(25)).toBeCloseTo(1);
  });

  it('shows the same bonus in the Tavern upgrade preview', () => {
    const s = ready(4);
    const rows = getBuildingUpgradeEffects(s, playerTown(s), 'tavern', 4, 5);
    const row = rows.find((r) => /Expedition reward bonus/.test(r.label));
    expect(row).toBeTruthy();
    expect(row!.from).toContain('16');
    expect(row!.to).toContain('20');
  });

  it('pays the Tavern bonus on a Solo first clear and half rewards on a repeat', () => {
    const s = ready(5);
    const st = EXPEDITIONS[0];
    const first = expeditionRewards(s, 1, false);
    expect(first.xp).toBe(Math.round(st.xp * 1.2));
    expect(first.materials).toBe(Math.max(1, Math.round(st.materials * 1.2)));
    const repeat = expeditionRewards(s, 1, true);
    expect(repeat.xp).toBe(Math.round(st.xp * 0.5 * 1.2));

    expect(startExpedition(s, 1, heroId(s), { militia: 3000 }, s.lastTick)).toBeNull();
    const before = s.materials;
    const end = expeditionState(s).active!.endsAt;
    tick(s, end + 1000);
    expect(expeditionState(s).cleared).toBeGreaterThanOrEqual(1);
    expect(s.materials - before).toBe(first.materials);
  });

  it('applies the same Tavern bonus in Multiplayer', () => {
    const w = createMultiplayerWorld(77, T0);
    joinMultiplayerWorld(w, { userId: 'alpha', lordName: 'Alpha' });
    tickMultiplayerWorld(w, 1);
    const view = projectStateForPlayer(w, 'alpha');
    playerTown(view).buildings.tavern = 10;
    const rw = expeditionRewards(view, 1, false);
    expect(rw.tavernBonus).toBeCloseTo(0.4);
    expect(rw.xp).toBe(Math.round(EXPEDITIONS[0].xp * 1.4));
    void applyPlayerCommand;
  });
});
