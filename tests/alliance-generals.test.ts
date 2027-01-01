import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newGame, playerTown } from '../src/game/sim/engine';
import { createAlliance, dismissAlly, leaveAlliance } from '../src/game/sim/alliances';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, humanTown,
  serializeMultiplayerWorld, deserializeMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import {
  allianceTerritory, territoryState, startAllianceResearch, canPlaceFortress, placeFortress,
} from '../src/game/sim/territory';
import { ALLIANCE_GENERAL_CAP, allianceGenerals, allianceRank, processBotGenerals, setAllianceGeneral } from '../src/game/sim/allianceGenerals';
import { allianceProfile } from '../src/game/sim/profiles';
import { ALLIANCE_RESEARCH_IDS } from '../src/game/config/allianceResearch';
import { MAP_W, MAP_H } from '../src/game/config/world';
import { AllianceScreen } from '../src/ui/AllianceScreen';
import { MultiplayerAlliancePanel } from '../src/ui/MultiplayerAlliance';
import type { GameState } from '../src/game/sim/types';
import { seedLegacyRivalAlliances } from './legacyAlliances';

const T0 = new Date(2026, 5, 1, 12).getTime();
const HOUR = 3_600_000;

function fund(s: GameState, key = 'player') {
  const ts = territoryState(s);
  let a = ts.alliances.find((x) => x.allianceKey === key);
  if (!a) { a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: T0, breaches: [] }; ts.alliances.push(a); }
  a.treasury = { wood: 1000000, stone: 1000000, gold: 1000000 };
  return a;
}

function solo() {
  const s = newGame(T0, 42);
  s.tutorial.active = false;
  playerTown(s).buildings.embassy = 4;
  playerTown(s).buildings.castle = 10;
  expect(createAlliance(s, 'Test Pact', 'TST', T0)).toBeNull();
  const members = s.bots.slice(-3).map((b) => b.id);
  s.alliance!.members.push(...members);
  fund(s);
  return { s, members };
}

describe('alliance Generals', () => {
  it('lets the Solo leader promote and demote up to two Generals and clears ranks when members leave', () => {
    const { s, members } = solo();
    expect(ALLIANCE_GENERAL_CAP).toBe(2);
    expect(setAllianceGeneral(s, members[0], members[1], true)).toContain('Only the alliance leader');
    expect(setAllianceGeneral(s, 'player', 'player', true)).not.toBeNull();
    expect(setAllianceGeneral(s, 'player', s.bots[0].id, true)).not.toBeNull();
    expect(setAllianceGeneral(s, 'player', members[0], true)).toBeNull();
    expect(setAllianceGeneral(s, 'player', members[1], true)).toBeNull();
    expect(setAllianceGeneral(s, 'player', members[2], true)).toContain('at most 2');
    expect(allianceProfile(s, 'player', T0)!.members.find((m) => m.owner === members[0])!.role).toBe('General');

    const html = renderToStaticMarkup(createElement(AllianceScreen, {
      s, now: T0, sub: 'members', setSub: () => {}, act: () => null, focusMap: () => {}, reinforce: () => {},
      nav: { open: () => {} },
    } as any));
    expect(html).toContain('>General</span>');
    expect(html).toContain('Demote to Member');

    expect(setAllianceGeneral(s, members[0], members[1], false)).not.toBeNull();
    expect(setAllianceGeneral(s, 'player', members[1], false)).toBeNull();
    expect(allianceRank(s, members[1])).toBe('Member');
    expect(dismissAlly(s, members[0], T0)).toBeNull();
    s.alliance!.members.push(members[0]);
    expect(allianceRank(s, members[0])).toBe('Member');

    expect(setAllianceGeneral(s, 'player', members[0], true)).toBeNull();
    const restored = JSON.parse(JSON.stringify(s)) as GameState;
    expect(allianceGenerals(restored, 'player')).toEqual([members[0]]);
    expect(leaveAlliance(s, T0)).toBeNull();
    expect(s.alliance!.generals ?? []).toEqual([]);
  });

  it('validates Multiplayer promotion on the server and limits Generals to research and construction', () => {
    let w = createMultiplayerWorld(42, T0);
    for (const id of ['leader', 'general', 'member', 'fourth']) joinMultiplayerWorld(w, { userId: id, lordName: id });
    for (const id of Object.keys(w.players)) humanTown(w, id)!.buildings.embassy = 4;
    expect(applyPlayerCommand(w, 'leader', { type: 'create_alliance', name: 'First', tag: 'FST' })).toEqual({ ok: true });
    for (const id of ['general', 'member', 'fourth']) expect(applyPlayerCommand(w, id, { type: 'join_alliance', allianceId: w.players.leader.allianceId! })).toEqual({ ok: true });
    const owner = (id: string) => w.players[id].ownerKey;
    const rank = (actor: string, target: string, promote: unknown = true) =>
      applyPlayerCommand(w, actor, { type: 'game_action', action: 'set_alliance_general', args: [owner(target), promote] } as any);
    const action = (actor: string, name: string, args: unknown[] = []) =>
      applyPlayerCommand(w, actor, { type: 'game_action', action: name, args } as any);

    fund(w.state, w.players.leader.allianceId!);
    // Remove any starting fortress so construction can be tested from scratch.
    for (const a of w.state.territory!.alliances) if (a.allianceKey === w.players.leader.allianceId || a.allianceKey === 'player') a.structures = [];

    let spot: { x: number; y: number } | null = null;
    expect(rank('member', 'general')).toMatchObject({ ok: false });
    expect(rank('leader', 'general', 'yes')).toMatchObject({ ok: false });

    // Find a location using the leader's projected view.
    const leaderView = projectStateForPlayer(w, 'leader');
    for (const a of leaderView.territory?.alliances ?? []) if (a.allianceKey === 'player') a.structures = [];
    for (let y = 200; y < MAP_H && !spot; y += 200) for (let x = 200; x < MAP_W; x += 200) {
      if (canPlaceFortress(leaderView, 'player', x, y).ok) { spot = { x, y }; break; }
    }
    expect(spot).not.toBeNull();

    const research = ALLIANCE_RESEARCH_IDS[0];
    expect(action('general', 'start_alliance_research', [research])).toMatchObject({ ok: false });
    expect(action('general', 'place_structure', ['fortress', spot!.x, spot!.y])).toMatchObject({ ok: false });

    expect(rank('leader', 'general')).toEqual({ ok: true });
    expect(rank('leader', 'fourth')).toEqual({ ok: true });
    expect(rank('leader', 'member')).toMatchObject({ ok: false });
    expect(rank('general', 'member')).toMatchObject({ ok: false });
    expect(rank('general', 'fourth', false)).toMatchObject({ ok: false });

    w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    const g = projectStateForPlayer(w, 'general');
    expect(allianceRank(g, 'player')).toBe('General');
    expect(g.mpIsAllianceLeader).toBe(false);
    const profile = allianceProfile(g, 'player', g.lastTick)!;
    expect(profile.members.find((m) => m.owner === owner('leader'))!.role).toBe('Leader');
    expect(profile.members.find((m) => m.owner === 'player')!.role).toBe('General');
    const html = renderToStaticMarkup(createElement(MultiplayerAlliancePanel, {
      s: g, alliances: [], chat: [], sendCommand: () => {}, act: () => null,
    } as any));
    expect(html).toContain('>General</span>');
    expect(html).not.toContain('Promote to General');

    expect(action('general', 'rename_alliance', ['Taken', 'TKN'])).toMatchObject({ ok: false });
    expect(action('general', 'dismiss_ally', [owner('member')])).toMatchObject({ ok: false });
    expect(action('general', 'move_fortress', [spot!.x, spot!.y])).toMatchObject({ ok: false });
    expect(action('general', 'alliance_decree', ['war'])).toMatchObject({ ok: false });

    expect(action('general', 'place_structure', ['fortress', spot!.x, spot!.y])).toEqual({ ok: true });
    expect(action('general', 'start_alliance_research', [research])).toEqual({ ok: true });
    const alId = w.players.leader.allianceId!;
    fund(w.state, alId);
    const fort = allianceTerritory(w.state, alId)!.structures.find((x) => x.kind === 'watchpost' || x.kind === 'fortress')!;
    expect(fort.placedBy).toBe(owner('general'));
    expect(action('general', 'demolish_structure', [fort.id])).toMatchObject({ ok: false });

    const direct = projectStateForPlayer(w, 'member');
    expect(placeFortress(direct, 'player', spot!.x, spot!.y, T0)).toContain('Only the alliance leader or a General');
    expect(startAllianceResearch(direct, 'player', research, T0)).toContain('Only the alliance leader or a General');

    expect(rank('leader', 'general', false)).toEqual({ ok: true });
    expect(allianceRank(projectStateForPlayer(w, 'general'), 'player')).toBe('Member');
    expect(rank('leader', 'general')).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'general', { type: 'leave_alliance' })).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'general', { type: 'join_alliance', allianceId: alId })).toEqual({ ok: true });
    expect(allianceRank(projectStateForPlayer(w, 'general'), 'player')).toBe('Member');
    expect(w.alliances.find((a) => a.id === alId)!.leaderId).toBe('leader');
  });

  it('lets rival alliance leaders promote active strong members gradually, respecting the cap', () => {
    const s = newGame(T0, 42);
    seedLegacyRivalAlliances(s, true);
    const ai = s.kingdom!.aiAlliances[0];
    ai.founder = ai.members[0];
    const awake = () => true;
    const candidates = ai.members.slice(1);
    const strongest = candidates[0];
    s.towns.find((t) => t.owner === strongest)!.troops = { royalLancer: 100000 } as any;
    for (const b of s.bots) b.lastActionAt = T0;

    processBotGenerals(s, T0, awake);
    expect(ai.generals ?? []).toEqual([]);
    processBotGenerals(s, T0 + HOUR, awake);
    expect(ai.generals ?? []).toEqual([]);

    const firstDue = ai.nextGeneralAt!;
    processBotGenerals(s, firstDue, () => false);
    expect(ai.generals ?? []).toEqual([]);

    let first: string | undefined;
    for (let h = 2; h <= 120; h++) {
      const now = T0 + h * HOUR;
      for (const b of s.bots) b.lastActionAt = now;
      const before = ai.generals?.length ?? 0;
      processBotGenerals(s, now, awake);
      const after = ai.generals?.length ?? 0;
      expect(after - before).toBeLessThanOrEqual(1);
      expect(after).toBeLessThanOrEqual(ALLIANCE_GENERAL_CAP);
      if (!first && after) first = ai.generals![0];
    }
    expect(first).toBeTruthy();
    expect(ai.generals).toContain(strongest);
    expect(ai.generals).not.toContain(ai.founder);
    expect(allianceProfile(s, ai.id, T0)!.members.some((m) => m.role === 'General')).toBe(true);

    const gone = ai.generals![0];
    ai.members = ai.members.filter((m) => m !== gone);
    processBotGenerals(s, T0 + 121 * HOUR, awake);
    expect(ai.generals).not.toContain(gone);
  });
});
