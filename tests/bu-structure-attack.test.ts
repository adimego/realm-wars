// Load the engine first, as the app does, to reproduce the circular-import initialization order.
import { newGame, playerTown, startMarch, validateMarch, zoneAt } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, tickMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function enemyStructure(s: GameState) {
  seedLegacyRivalAlliances(s);
  const all = s.territory!.alliances.filter((a) => a.allianceKey !== 'player').flatMap((a) => a.structures);
  const st = all.find((x) => x.status === 'intact')!;
  const p = playerTown(s);
  st.x = p.x + 300; st.y = p.y + 120; st.zone = zoneAt(st.x, st.y);
  p.troops = { militia: 5000 };
  return st;
}

describe('direct attacks on enemy alliance structures', () => {
  it('validates and starts a Solo attack on an enemy Fortress or Watchpost without throwing', () => {
    const s = newGame(T0, 5);
    s.tutorial.active = false;
    const st = enemyStructure(s);
    expect(() => validateMarch(s, 'player', { kind: 'attack', targetId: st.id, troops: { militia: 500 }, heroId: null })).not.toThrow();
    expect(validateMarch(s, 'player', { kind: 'attack', targetId: st.id, troops: { militia: 500 }, heroId: null })).toBeNull();
    expect(startMarch(s, 'player', { kind: 'attack', targetId: st.id, troops: { militia: 500 }, heroId: null }, s.lastTick)).toBeNull();
    const m = s.marches.find((x) => x.targetId === st.id && x.owner === 'player')!;
    expect(m).toBeTruthy();
    expect(m.targetType).toBe('territory');
    expect(m.kind).toBe('attack');
  });

  it('still refuses an attack on the player\'s own castle', () => {
    const s = newGame(T0, 5);
    s.tutorial.active = false;
    const p = playerTown(s);
    p.troops = { militia: 500 };
    expect(validateMarch(s, 'player', { kind: 'attack', targetId: p.id, troops: { militia: 100 }, heroId: null })).toBe('You cannot attack your own castle.');
  });

  it('accepts a Multiplayer attack command on an enemy alliance structure', () => {
    const w = createMultiplayerWorld(4242, T0);
    joinMultiplayerWorld(w, { userId: 'alpha', lordName: 'Alpha' });
    tickMultiplayerWorld(w, 1);
    const view = projectStateForPlayer(w, 'alpha');
    seedLegacyRivalAlliances(w.state);
    const all = w.state.territory!.alliances.filter((a) => a.allianceKey !== 'player' && !a.allianceKey.startsWith('mpa_')).flatMap((a) => a.structures);
    const st = all.find((x) => x.status === 'intact');
    expect(st).toBeTruthy();
    const me = w.state.towns.find((t) => t.id === w.players.alpha.townId)!;
    st!.x = me.x + 300; st!.y = me.y + 120; st!.zone = zoneAt(st!.x, st!.y);
    me.troops = { militia: 5000 };
    void view;
    const res = applyPlayerCommand(w, 'alpha', { type: 'send_march', kind: 'attack', targetId: st!.id, troops: { militia: 500 }, heroId: null });
    expect(res.ok).toBe(true);
    expect(w.state.marches.some((m) => m.targetId === st!.id && m.kind === 'attack')).toBe(true);
  });
});
