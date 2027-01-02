import { describe, it, expect } from 'vitest';
import { newGame, tick, townOf, validateMarch } from '../src/game/sim/engine';
import {
  createMultiplayerWorld, joinMultiplayerWorld, projectStateForPlayer, applyPlayerCommand, humanTown,
  tickMultiplayerWorld, serializeMultiplayerWorld, deserializeMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { allianceOf, inviteToAlliance, diploOf } from '../src/game/sim/alliances';
import {
  declareWar, proposePeace, respondPeace, findRelation, relationOf, letIncidentGo, atWar, WAR_COOLDOWN_MS,
} from '../src/game/sim/allianceWars';
import { botInviteLogin, queueBotInvite, decideBotInvite } from '../src/game/sim/botInvites';
import { gatesOf } from '../src/game/sim/kingdom';
import { isWarTerritory, territoryColorOf } from '../src/ui/pixi/territoryBorders';
import type { GameState, March } from '../src/game/sim/types';

const T0 = Date.parse('2026-06-07T12:00:00Z');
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
  const bots = s.bots.map((b) => b.id);
  expect(bots.length).toBeGreaterThanOrEqual(8);
  for (const b of s.bots) {
    b.nextLoginAt = T0 + 10 * DAY;
    if (b.routine) { delete b.routine.inactiveFrom; delete b.routine.inactiveUntil; }
    b.lastActionAt = T0;
  }
  s.marches = [];
  s.kingdom!.aiAlliances = [
    { id: 'ai_test_a', name: 'Ravens', tag: 'RAV', members: bots.slice(0, 4), founder: bots[0], generals: [bots[1]] },
    { id: 'ai_test_b', name: 'Wolves', tag: 'WOL', members: bots.slice(4, 6), founder: bots[4] },
  ];
  const player = w ? w.players.alice.ownerKey : 'player';
  const advance = (ms: number) => { if (w) tickMultiplayerWorld(w, Math.max(0, (ms - s.lastTick) / 1000)); else tick(s, ms); };
  return { s, w, key, bots, player, advance };
}

function march(s: GameState, attacker: string, target: { id: string; x: number; y: number }, type: 'town' | 'gate' = 'town', amount = 200): March {
  const from = townOf(s, attacker)!;
  from.x = target.x + 40; from.y = target.y;
  const m: March = {
    id: 'war-test-' + (++s.nextId), owner: attacker, kind: type === 'gate' ? 'capture' : 'attack', phase: 'outbound',
    fromTownId: from.id, targetId: target.id, targetType: type, sx: from.x, sy: from.y, tx: target.x, ty: target.y,
    path: [{ x: from.x, y: from.y }, { x: target.x, y: target.y }],
    departAt: s.lastTick, arriveAt: s.lastTick + 2000, troops: { militia: amount }, heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '',
  };
  s.marches.push(m);
  return m;
}

describe.each(['solo', 'multiplayer'] as const)('%s alliance wars', (mode) => {
  it('records an incident, alerts the victim, and recovers during peace', () => {
    const f = setup(mode);
    const target = townOf(f.s, f.player)!;
    target.troops = { militia: 100 };
    const m = march(f.s, f.bots[0], target);
    f.advance(m.arriveAt);
    const r = findRelation(f.s, f.key, 'ai_test_a')!;
    expect(r).toBeTruthy();
    expect(r.incidents.length).toBe(1);
    expect(relationOf(f.s, f.key, 'ai_test_a')).toBe('Tense');
    const alert = f.s.allianceWars!.alerts.find((a) => a.kind === 'incident')!;
    expect(alert.alliance).toBe(f.key);
    expect(relationOf(f.s, f.key, 'ai_test_a', f.s.lastTick + DAY)).toBe('Neutral');
    expect(relationOf(f.s, f.key, 'ai_test_a', f.s.lastTick + 6 * DAY)).toBe('Friendly');
    if (f.w) {
      const alice = projectStateForPlayer(f.w, 'alice');
      const bob = projectStateForPlayer(f.w, 'bob');
      expect(alice.allianceWars!.alerts.some((a) => a.id === alert.id)).toBe(true);
      expect(bob.allianceWars!.alerts.some((a) => a.id === alert.id)).toBe(false);
      expect(JSON.stringify(alice)).not.toContain('"grudge"');
      expect(alice.botRelations).toBeUndefined();
      expect(applyPlayerCommand(f.w, 'alice', { type: 'game_action', action: 'dismiss_relation_alert', args: [alert.id] }).ok).toBe(true);
    } else expect(letIncidentGo(f.s, 'player', alert.id)).toBeNull();
    expect(f.s.allianceWars!.alerts.some((a) => a.id === alert.id)).toBe(false);
  });

  it('allows only leaders and Generals to declare immediate wars, without blocking other attacks', () => {
    const f = setup(mode);
    expect(declareWar(f.s, f.bots[2], 'ai_test_b')).toMatch(/leader or a General/);
    if (f.w) {
      expect(applyPlayerCommand(f.w, 'bob', { type: 'game_action', action: 'declare_alliance_war', args: ['ai_test_a'] }).ok).toBe(false);
      f.w.alliances[0].generals = [f.w.players.bob.ownerKey];
      expect(applyPlayerCommand(f.w, 'bob', { type: 'game_action', action: 'declare_alliance_war', args: ['ai_test_a'] })).toEqual({ ok: true });
    } else {
      const member = f.bots[7];
      f.s.alliance!.members.push(member);
      expect(declareWar(f.s, member, 'ai_test_a')).toMatch(/leader or a General/);
      f.s.alliance!.generals = [member];
      expect(declareWar(f.s, member, 'ai_test_a')).toBeNull();
    }
    expect(atWar(f.s, f.key, 'ai_test_a')).toBe(true);
    expect(f.s.allianceWars!.alerts.some((a) => a.kind === 'war' && a.alliance === 'ai_test_a')).toBe(true);
    expect(declareWar(f.s, f.bots[4], 'ai_test_a')).toBeNull();
    const view = f.w ? projectStateForPlayer(f.w, 'alice') : f.s;
    expect(isWarTerritory(view, 'ai_test_a')).toBe(true);
    expect(territoryColorOf(view, 'ai_test_a')).toBe('red');
    expect(isWarTerritory(view, 'ai_test_b')).toBe(false);
    const attacker = townOf(f.s, f.player)!;
    const peaceful = townOf(f.s, f.bots[4])!;
    attacker.troops = { militia: 100 };
    peaceful.x = attacker.x + 50; peaceful.y = attacker.y;
    // Validation itself only needs to show that the absence of war is not a reason to refuse.
    const why = validateMarch(view, 'player', { kind: 'attack', targetId: peaceful.id, troops: { militia: 10 }, heroId: null });
    expect(why ?? '').not.toMatch(/declare|at war/i);
    if (f.w) {
      const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(f.w));
      expect(atWar(restored.state, f.key, 'ai_test_a')).toBe(true);
    }
  });

  it('scores war battles, tags reports, and requires both sides for peace', () => {
    const f = setup(mode);
    expect(declareWar(f.s, f.player, 'ai_test_a')).toBeNull();
    const g = gatesOf(f.s)[0];
    Object.assign(g, { owner: f.bots[0], allianceHolder: 'ai_test_a', garrison: { militia: 20 }, capturedAt: T0 });
    const m = march(f.s, f.player, g, 'gate', 1000);
    f.advance(m.arriveAt);
    const r = findRelation(f.s, f.key, 'ai_test_a')!;
    const i = r.sides[0] === f.key ? 0 : 1;
    expect(r.war!.scores[i].structures).toBe(1);
    expect(r.war!.scores[i].troops).toBeGreaterThan(0);
    const reports = f.w ? f.w.players.alice.reports ?? [] : f.s.reports;
    expect(reports.some((x) => x.war)).toBe(true);

    expect(proposePeace(f.s, f.player, 'ai_test_a')).toBeNull();
    expect(atWar(f.s, f.key, 'ai_test_a')).toBe(true);
    expect(respondPeace(f.s, f.player, 'ai_test_a', true)).toMatch(/other alliance/);
    expect(respondPeace(f.s, f.bots[2], f.key, true)).toMatch(/leader or a General/);
    expect(respondPeace(f.s, f.bots[1], f.key, true)).toBeNull();
    expect(atWar(f.s, f.key, 'ai_test_a')).toBe(false);
    expect(declareWar(f.s, f.player, 'ai_test_a', f.s.lastTick + WAR_COOLDOWN_MS - 1)).toMatch(/Peace was recently/);
    expect(declareWar(f.s, f.player, 'ai_test_a', f.s.lastTick + WAR_COOLDOWN_MS)).toBeNull();
  });

  it('answers invitations only at a later login and hides the reason for declining', () => {
    const f = setup(mode);
    const bot = f.s.bots[7];
    const home = townOf(f.s, bot.id)!;
    const p = townOf(f.s, f.player)!;
    home.x = p.x + 100; home.y = p.y;
    const send = () => {
      if (f.w) {
        f.w.players.alice.alliance!.diplo.find((d) => d.botId === bot.id)!.trust = 100;
        return applyPlayerCommand(f.w, 'alice', { type: 'game_action', action: 'invite_ally', args: [bot.id] }).ok;
      }
      diploOf(f.s, bot.id).trust = 100;
      return inviteToAlliance(f.s, bot.id, f.s.lastTick) === null;
    };
    expect(send()).toBe(true);
    const members = () => f.w ? f.w.players.alice.alliance!.members : f.s.alliance!.members;
    expect(members()).not.toContain(bot.id);
    expect(f.s.botRelations!.invites!.length).toBe(1);
    expect(declareWar(f.s, f.player, 'ai_test_a')).toBeNull();
    const leader = f.s.bots[0];
    queueBotInvite(f.s, leader.id, f.key, f.player, f.s.lastTick, 'human');
    botInviteLogin(f.s, leader, f.s.lastTick + 1);
    expect(f.s.kingdom!.aiAlliances[0].members).toContain(leader.id);
    const reports = () => f.w ? f.w.players.alice.reports ?? [] : f.s.reports;
    const declined = reports().find((r) => r.title.includes('declined'))!;
    expect(declined.lines).toEqual([townOf(f.s, leader.id)!.name + ' declined your invitation.']);

    const inv = f.s.botRelations!.invites![0];
    expect(decideBotInvite(f.s, bot, inv, f.s.lastTick + 1).role).toBe('unaligned');
    bot.nextLoginAt = f.s.lastTick + 1000;
    // Advance until the scheduled login runs.
    f.advance(f.s.lastTick + 5000);
    for (let n = 0; n < 20 && f.s.botRelations!.invites!.some((i) => i.bot === bot.id); n++) {
      bot.nextLoginAt = f.s.lastTick + 1000;
      if (bot.routine) {
        bot.routine.siegePlan = { event: f.s.lastTick, attend: true, windows: [{ from: f.s.lastTick - HOUR, until: f.s.lastTick + HOUR }], logins: [], preparedAt: f.s.lastTick, staged: true };
      }
      f.advance(f.s.lastTick + 5000);
    }
    expect(f.s.botRelations!.invites!.some((i) => i.bot === bot.id)).toBe(false);
    expect(reports().some((r) => r.title.startsWith(home.name + ' joined') || r.title === home.name + ' declined your invitation')).toBe(true);

    // Other leaders of healthy alliances rarely consider leaving.
    const other = f.s.bots[4];
    for (const b of f.s.bots) b.lastActionAt = f.s.lastTick + 10 * DAY;
    const leaderDecision = decideBotInvite(f.s, leader, { id: 'later', bot: leader.id, alliance: 'ai_test_b', inviter: other.id, at: f.s.lastTick, source: 'ai' }, f.s.lastTick + 10 * DAY);
    expect(leaderDecision.chance).toBeLessThanOrEqual(0.01);
  });

  it('hands a tiny alliance to another member before its leader moves', () => {
    const f = setup(mode);
    const leader = f.s.bots[4];
    queueBotInvite(f.s, leader.id, f.key, f.player, f.s.lastTick, 'human');
    const inv = f.s.botRelations!.invites![0];
    let accepted = false;
    for (let n = 0; n < 200; n++) {
      inv.id = 'try-' + n;
      if (decideBotInvite(f.s, leader, inv, f.s.lastTick + 1).accepted) { accepted = true; break; }
    }
    expect(accepted).toBe(true);
    botInviteLogin(f.s, leader, f.s.lastTick + 1);
    expect(f.s.kingdom!.aiAlliances.find((a) => a.id === 'ai_test_b')!.founder).toBe(f.bots[5]);
    expect(f.s.kingdom!.aiAlliances.find((a) => a.id === 'ai_test_b')!.members).toEqual([f.bots[5]]);
  });
});
