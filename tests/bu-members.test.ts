import { inviteAndAccept } from './helpers/accepted-invite';
// Load the engine first, as the app does, to reproduce the circular-import initialization order.
import { newGame, playerTown } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { allianceMemberMax, botAllianceMemberMax } from '../src/game/config/alliance';
import { embassyAllySlots, ENDGAME_PERKS } from '../src/game/sim/city';
import { createAlliance, allianceOf } from '../src/game/sim/alliances';
import { diploOf } from '../src/game/sim/alliances';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand,
} from '../src/game/sim/multiplayer';
import { AI_ALLIANCE_MEMBER_CAP } from '../src/game/sim/aiAlliances';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

describe('alliance member limit', () => {
  it('defaults to 5 lords including the leader, and bot alliances stay at 5', () => {
    expect(allianceMemberMax()).toBe(5);
    expect(botAllianceMemberMax()).toBe(5);
    expect(AI_ALLIANCE_MEMBER_CAP).toBe(5);
    expect(embassyAllySlots(0)).toBe(0);
    expect(embassyAllySlots(1)).toBe(4);
    expect(embassyAllySlots(24)).toBe(4);
    expect(ENDGAME_PERKS.embassy?.[24]).toMatch(/Reinforcement cap/);
  });

  it('lets a Solo alliance invite 4 allies from Embassy level 1', () => {
    const s = newGame(T0, 4);
    s.tutorial.active = false;
    const p = playerTown(s);
    p.buildings.embassy = 1;
    p.buildings.castle = Math.max(p.buildings.castle, 6);
    expect(createAlliance(s, 'Five', 'FIV', s.lastTick)).toBeNull();
    const bots = s.towns.filter((t) => t.owner !== 'player').map((t) => t.owner);
    expect(bots.length).toBeGreaterThanOrEqual(5);
    for (const id of bots.slice(0, 4)) {
      diploOf(s, id).trust = 100;
      expect(inviteAndAccept(s, id, s.lastTick)).toBeNull();
    }
    expect(allianceOf(s).members.length).toBe(4);
    diploOf(s, bots[4]).trust = 100;
    expect(inviteAndAccept(s, bots[4], s.lastTick)).toMatch(/full/);
  });

  it('lets a Multiplayer alliance hold 5 lords and rejects the sixth', () => {
    const w = createMultiplayerWorld(9, T0);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (const id of ids) {
      joinMultiplayerWorld(w, { userId: id, lordName: id.toUpperCase() });
      const town = w.state.towns.find((t) => t.id === w.players[id].townId)!;
      town.buildings.castle = 5;
      town.buildings.embassy = 1;
    }
    const created = applyPlayerCommand(w, 'a', { type: 'create_alliance', name: 'Five', tag: 'FIV' });
    expect(created.ok).toBe(true);
    const al = w.alliances.find((x) => x.members.includes('a'))!;
    for (const id of ['b', 'c', 'd', 'e']) {
      expect(applyPlayerCommand(w, id, { type: 'join_alliance', allianceId: al.id }).ok).toBe(true);
    }
    expect(al.members.length).toBe(5);
    const sixth = applyPlayerCommand(w, 'f', { type: 'join_alliance', allianceId: al.id });
    expect(sixth.ok).toBe(false);
    expect(al.members.length).toBe(5);
  });
});
