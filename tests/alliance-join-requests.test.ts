import { describe, it, expect } from 'vitest';
import { newGame, townOf } from '../src/game/sim/engine';
import {
  createMultiplayerWorld, joinMultiplayerWorld, projectStateForPlayer, applyPlayerCommand, humanTown,
} from '../src/game/sim/multiplayer';
import { allianceOf } from '../src/game/sim/alliances';
import { relationAllianceOf, stableLordId } from '../src/game/sim/allianceWars';
import {
  sendJoinRequest, respondJoinRequest, visibleJoinRequests, openAllianceSlots, cleanJoinRequests,
  botJoinRequestLogin, joinRequestApprovalChance,
} from '../src/game/sim/allianceRequests';
import { activeJoinMove } from '../src/game/sim/allianceJoinMove';
import { routineDate } from '../src/game/sim/botRoutine';
import { allianceAttentionCount } from '../src/ui/AllianceScreen';
import type { GameState } from '../src/game/sim/types';

const T0 = Date.parse('2026-06-06T16:00:00Z');
const HOUR = 3600_000, DAY = 24 * HOUR;

function setup(mode: 'solo' | 'multiplayer') {
  let s: GameState;
  let key: string;
  let w: ReturnType<typeof createMultiplayerWorld> | null = null;
  if (mode === 'solo') {
    s = newGame(T0, 5);
    s.tutorial.active = false;
    key = 'player';
    const p = townOf(s, 'player')!;
    p.buildings.castle = 10; p.buildings.embassy = 3;
    const a = allianceOf(s);
    a.founded = true; a.name = 'Crown'; a.tag = 'CRW'; a.members = [];
  } else {
    w = createMultiplayerWorld(5, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
    s = w.state;
    humanTown(w, 'alice')!.buildings.embassy = 3;
    humanTown(w, 'alice')!.buildings.castle = 10;
    expect(applyPlayerCommand(w, 'alice', { type: 'create_alliance', name: 'Crown', tag: 'CRW' })).toEqual({ ok: true });
    key = w.players.alice.allianceId!;
    expect(applyPlayerCommand(w, 'bob', { type: 'join_alliance', allianceId: key })).toEqual({ ok: true });
  }
  for (const b of s.bots) {
    b.nextLoginAt = T0 + 30 * DAY;
    if (b.routine) { delete b.routine.inactiveFrom; delete b.routine.inactiveUntil; }
    b.lastActionAt = T0;
  }
  const bots = s.bots.map((b) => b.id);
  s.kingdom!.aiAlliances = [
    { id: 'ai_test_a', name: 'Ravens', tag: 'RAV', members: bots.slice(0, 3), founder: bots[0], generals: [bots[1]] },
    { id: 'ai_test_b', name: 'Wolves', tag: 'WOL', members: bots.slice(3, 8), founder: bots[3] },
  ];
  s.lastTick = T0 + DAY;
  for (const b of s.bots) b.lastActionAt = s.lastTick;
  const leader = w ? w.players.alice.ownerKey : 'player';
  return { s, w, key, bots, leader, now: s.lastTick, bot: (i: number) => s.bots.find((b) => b.id === bots[i])! };
}

describe.each(['solo', 'multiplayer'] as const)('%s alliance join requests', (mode) => {
  it('limits requests to open alliances and one pending request per lord, without reports', () => {
    const f = setup(mode);
    const reports = f.s.reports.length;
    const aliceReports = f.w?.players.alice.reports?.length ?? 0;
    expect(sendJoinRequest(f.s, f.bots[8], 'ai_test_b', f.now)).toMatch(/no open/);
    expect(sendJoinRequest(f.s, f.bots[0], f.key, f.now)).toMatch(/already in an alliance/);
    expect(sendJoinRequest(f.s, f.bots[8], f.key, f.now)).toBeNull();
    expect(sendJoinRequest(f.s, f.bots[8], 'ai_test_a', f.now)).toMatch(/pending/);
    expect(f.s.reports.length).toBe(reports);
    expect(f.w?.players.alice.reports?.length ?? 0).toBe(aliceReports);
    if (f.w) {
      const alice = projectStateForPlayer(f.w, 'alice');
      const bob = projectStateForPlayer(f.w, 'bob');
      expect(visibleJoinRequests(alice, f.now)).toHaveLength(1);
      expect(visibleJoinRequests(bob, f.now)).toHaveLength(0);
      expect(bob.allianceJoinRequests?.pending).toEqual([]);
    } else {
      expect(visibleJoinRequests(f.s, f.now)).toHaveLength(1);
      expect(allianceAttentionCount(f.s, f.now)).toBe(1);
    }
  });

  it('lets leaders and Generals approve, granting the existing join move', () => {
    const f = setup(mode);
    expect(sendJoinRequest(f.s, f.bots[8], f.key, f.now)).toBeNull();
    const id = f.s.allianceJoinRequests!.pending[0].id;
    const t = townOf(f.s, f.bots[8])!;
    delete t.starterAllianceMove;
    delete t.allianceJoinMove;
    if (f.w) {
      const cmd = { type: 'game_action' as const, action: 'respond_alliance_join_request', args: [id, true] };
      expect(applyPlayerCommand(f.w, 'bob', cmd).ok).toBe(false);
      expect(relationAllianceOf(f.s, f.bots[8])).toBeNull();
      f.w.alliances.find((a) => a.id === f.key)!.generals = [f.w.players.bob.ownerKey];
      expect(visibleJoinRequests(projectStateForPlayer(f.w, 'bob'), f.now)).toHaveLength(1);
      expect(applyPlayerCommand(f.w, 'bob', cmd)).toEqual({ ok: true });
    } else {
      expect(respondJoinRequest(f.s, f.leader, id, true, f.now)).toBeNull();
    }
    expect(relationAllianceOf(f.s, f.bots[8])).toBe(f.key);
    expect(activeJoinMove(f.s, f.bots[8], f.now)).not.toBeNull();
    expect(f.s.allianceJoinRequests!.pending).toEqual([]);

    // Queue two more requests, then fill the remaining slots.
    const extra = f.bots.slice(9);
    expect(sendJoinRequest(f.s, extra[0], f.key, f.now)).toBeNull();
    const waiting = f.s.allianceJoinRequests!.pending[0].id;
    let i = 1;
    while (openAllianceSlots(f.s, f.key) > 0) {
      const filler = extra[i++];
      expect(sendJoinRequest(f.s, filler, f.key, f.now)).toBeNull();
      const req = f.s.allianceJoinRequests!.pending.find((r) => r.lord === filler)!;
      expect(respondJoinRequest(f.s, f.leader, req.id, true, f.now)).toBeNull();
    }
    expect(respondJoinRequest(f.s, f.leader, waiting, true, f.now)).toMatch(/no open/);
    expect(relationAllianceOf(f.s, extra[0])).toBeNull();
    expect(sendJoinRequest(f.s, extra[i], f.key, f.now)).toMatch(/no open/);
  });

  it('refuses approval when the alliance has filled up', () => {
    const f = setup(mode);
    expect(sendJoinRequest(f.s, f.bots[8], 'ai_test_a', f.now)).toBeNull();
    const id = f.s.allianceJoinRequests!.pending[0].id;
    expect(respondJoinRequest(f.s, f.bots[2], id, true, f.now + 1)).toMatch(/leader or a General/);
    f.s.kingdom!.aiAlliances[0].members.push(f.bots[9], f.bots[10]);
    expect(respondJoinRequest(f.s, f.bots[1], id, true, f.now + 1)).toMatch(/no open/);
    expect(relationAllianceOf(f.s, f.bots[8])).toBeNull();
    expect(respondJoinRequest(f.s, f.bots[1], id, false, f.now + 1)).toBeNull();
    expect(f.s.allianceJoinRequests!.declined).toEqual([
      { lord: f.bots[8], alliance: 'ai_test_a', at: f.now + 1, status: 'declined' },
    ]);
  });

  it('expires requests after 24 hours and removes lords who joined elsewhere', () => {
    const f = setup(mode);
    sendJoinRequest(f.s, f.bots[8], f.key, f.now);
    const id = f.s.allianceJoinRequests!.pending[0].id;
    expect(respondJoinRequest(f.s, f.leader, id, true, f.now + DAY)).toBeNull();
    expect(relationAllianceOf(f.s, f.bots[8])).toBeNull();
    expect(f.s.allianceJoinRequests!.pending).toEqual([]);

    expect(sendJoinRequest(f.s, f.bots[8], f.key, f.now + DAY)).toBeNull();
    f.s.kingdom!.aiAlliances[0].members.push(f.bots[8]);
    expect(sendJoinRequest(f.s, f.bots[9], 'ai_test_a', f.now + DAY)).toBeNull();
    cleanJoinRequests(f.s, f.now + DAY);
    expect(f.s.allianceJoinRequests!.pending.map((r) => r.lord)).toEqual([f.bots[9]]);
  });

  it('bot officers decide only at their next login and consider activity and incidents', () => {
    const f = setup(mode);
    // Nobody in the destination decides until an officer logs in.
    sendJoinRequest(f.s, f.bots[8], 'ai_test_a', f.now);
    const r = f.s.allianceJoinRequests!.pending[0];
    const base = joinRequestApprovalChance(f.s, r, f.now);
    f.bot(8).lastActionAt = f.now - 3 * DAY;
    expect(joinRequestApprovalChance(f.s, r, f.now)).toBeLessThan(base);
    f.bot(8).lastActionAt = f.now;
    f.s.diplomaticConflicts = [{ attacker: f.bots[8], defender: f.bots[0], at: f.now - HOUR }];
    expect(joinRequestApprovalChance(f.s, r, f.now)).toBeLessThan(base);
    f.s.diplomaticConflicts = [];

    botJoinRequestLogin(f.s, f.bot(2), f.now + HOUR);
    expect(f.s.allianceJoinRequests!.pending).toHaveLength(1);
    botJoinRequestLogin(f.s, f.bot(1), f.now + HOUR);
    expect(f.s.allianceJoinRequests!.pending).toHaveLength(0);
  });

  it('unaligned bots occasionally request open alliances during daytime and respect decline cooldowns', () => {
    const f = setup(mode);
    const b = f.bot(8);
    expect(b.routine).toBeDefined();
    const home = townOf(f.s, b.id)!;
    for (const t of f.s.towns) if (t !== home) { t.x = home.x + 50; t.y = home.y + 50; }
    if (f.s.territory) f.s.territory.alliances = [];
    let sent = 0;
    const times: number[] = [];
    const start = f.now;
    for (let h = 1; h <= 24 * 40; h += 2) {
      const now = start + h * HOUR;
      f.s.lastTick = now;
      for (const x of f.s.bots) x.lastActionAt = now;
      const before = f.s.allianceJoinRequests?.pending.length ?? 0;
      botJoinRequestLogin(f.s, b, now);
      const pending = f.s.allianceJoinRequests?.pending ?? [];
      if (pending.length > before) {
        sent++;
        times.push(now);
        const hour = routineDate(b.routine!, now).getHours();
        expect(hour).toBeGreaterThanOrEqual(8);
        expect(hour).toBeLessThan(23);
        const r = pending[0];
        expect(r.alliance).not.toBe('ai_test_b');
        const a = r.alliance === 'ai_test_a' ? f.bots[0] : f.leader;
        expect(respondJoinRequest(f.s, stableLordId(f.s, a), r.id, false, now)).toBeNull();
      }
    }
    expect(sent).toBeGreaterThan(0);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(DAY);
    // Only two alliances were open, and each declined request blocks that alliance for three days.
    const declined = f.s.allianceJoinRequests!.declined;
    expect(declined.every((d) => d.status === 'declined')).toBe(true);
  });
});
