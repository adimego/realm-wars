import { describe, it, expect } from 'vitest';
import { newGame, tick, townOf, validateMarch } from '../src/game/sim/engine';
import {
  createMultiplayerWorld, joinMultiplayerWorld, projectStateForPlayer, applyPlayerCommand, humanTown,
  tickMultiplayerWorld, serializeMultiplayerWorld, deserializeMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { allianceOf, inviteToAlliance, diploOf } from '../src/game/sim/alliances';
import {
  declareWar, proposePeace, beginAllianceBattle, recordAllianceBattleResult, finishAllianceBattle, beginFieldBattle, botWarLogin, inviteGrudge, respondPeace, findRelation, relationOf, declareWarBlock, relationLabel, letIncidentGo, atWar, botTruceBlocks,
} from '../src/game/sim/allianceWars';
import { botInviteLogin, queueBotInvite, decideBotInvite } from '../src/game/sim/botInvites';
import { gatesOf, palaceStatus } from '../src/game/sim/kingdom';
import { recordDiplomaticConflict } from '../src/game/sim/diplomacy';
import { isWarTerritory, territoryColorOf } from '../src/ui/pixi/territoryBorders';
import type { GameState, March } from '../src/game/sim/types';
import { routineAllowsAttack } from '../src/game/sim/botRoutine';

const T0 = Date.parse('2026-06-06T12:00:00Z');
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


  it('does not record fights during Sunday Siege or final stand as incidents', () => {
    const f = setup(mode);
    const s = f.s;
    s.createdAt = T0 - 7 * DAY;
    const at = (day: number, hour: number) => new Date(2026, 5, day, hour, 0, 0).getTime();
    const target = townOf(s, f.player)!;
    const fight = (attacker: string, victim: { id: string }, now: number) => {
      const b = beginAllianceBattle(s, victim.id, attacker, now, { militia: 100 });
      expect(b).not.toBeNull();
      recordAllianceBattleResult(s, { atkLoss: { militia: 5 }, defLoss: { militia: 10 } });
      finishAllianceBattle(s, b!, true, null);
    };
    const before = relationOf(s, f.key, 'ai_test_a', at(7, 12));
    for (const [hour, phase] of [[12, 'siege'], [21, 'final']] as const) {
      const now = at(7, hour);
      expect(palaceStatus(s, now).phase).toBe(phase);
      for (let n = 0; n < 4; n++) fight(f.bots[0], target, now);
      beginFieldBattle(s, f.bots[0], f.player, { atkLoss: { militia: 1 }, defLoss: { militia: 1 } }, now)();
      beginFieldBattle(s, f.bots[0], f.bots[7], { atkLoss: { militia: 1 }, defLoss: { militia: 1 } }, now)();
      recordDiplomaticConflict(s, f.bots[4], f.bots[0], now);
      expect(findRelation(s, f.key, 'ai_test_a')).toBeUndefined();
      expect(relationOf(s, f.key, 'ai_test_a', now)).toBe(before);
      expect((s.allianceWars?.alerts ?? []).filter((a) => a.kind === 'incident')).toEqual([]);
      expect(inviteGrudge(s, f.bots[0], 'ai_test_b', now)).toBe(0);
      expect(inviteGrudge(s, f.bots[7], 'ai_test_a', now)).toBe(0);
    }

    // Even after the event, those fights give bots no reason to declare war.
    const leader = s.bots[6];
    s.kingdom!.aiAlliances!.push({ id: 'ai_test_c', name: 'Hawks', tag: 'HWK', members: [leader.id], founder: leader.id });
    fight(f.bots[0], townOf(s, leader.id)!, at(7, 12));
    for (const when of [at(7, 13), at(7, 22), at(8, 0)]) {
      for (let n = 0; n < 30; n++) {
        s.botRelations ??= { personal: [] };
        s.botRelations.decisions = [];
        botWarLogin(s, leader, when + n * 10_000);
      }
      expect(atWar(s, 'ai_test_c', 'ai_test_a')).toBe(false);
    }

    // Manual declarations remain available, and existing wars still score battles.
    const now = at(7, 21);
    s.lastTick = now;
    if (f.w) {
      expect(applyPlayerCommand(f.w, 'alice', { type: 'game_action', action: 'declare_alliance_war', args: ['ai_test_a'] })).toEqual({ ok: true });
      f.w.alliances[0].generals = [f.w.players.bob.ownerKey];
      expect(applyPlayerCommand(f.w, 'bob', { type: 'game_action', action: 'declare_alliance_war', args: ['ai_test_b'] })).toEqual({ ok: true });
    } else {
      expect(declareWar(s, 'player', 'ai_test_a', now)).toBeNull();
      s.alliance!.members.push(f.bots[7]);
      expect(declareWar(s, f.bots[7], 'ai_test_b', now)).toMatch(/General/);
      s.alliance!.generals = [f.bots[7]];
      expect(declareWar(s, f.bots[7], 'ai_test_b', now)).toBeNull();
    }
    const war = findRelation(s, f.key, 'ai_test_a')!;
    fight(f.bots[0], target, now + 1000);
    expect(war.war).toBeTruthy();
    expect(war.war!.scores[war.sides.indexOf('ai_test_a')].troops).toBe(10);
    expect(war.incidents).toEqual([]);

    // Vanguard and ordinary days still record incidents.
    for (const when of [at(7, 3), at(8, 3)]) {
      const alerts = s.allianceWars!.alerts.length;
      fight(f.bots[4], townOf(s, f.bots[0])!, at(7, 21));
      expect(findRelation(s, 'ai_test_a', 'ai_test_b')).toBeUndefined();
      fight(f.bots[4], townOf(s, leader.id)!, when);
      expect(findRelation(s, 'ai_test_c', 'ai_test_b')!.incidents).toHaveLength(when === at(7, 3) ? 1 : 2);
      expect(s.allianceWars!.alerts.length).toBeGreaterThanOrEqual(alerts);
    }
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
    expect(declareWar(f.s, f.bots[0], f.key, f.s.lastTick)).toBeNull();
    expect(atWar(f.s, f.key, 'ai_test_a')).toBe(true);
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
    expect(reports().some((r) => r.title.startsWith(home.name + ' joined'))).toBe(false);
    const declinedInvitation = reports().some((r) => r.title === home.name + ' declined your invitation');
    expect(members().includes(bot.id) || declinedInvitation).toBe(true);
    if (members().includes(bot.id)) expect(declinedInvitation).toBe(false);

    // Other leaders of healthy alliances rarely consider leaving.
    const other = f.s.bots[4];
    for (const b of f.s.bots) b.lastActionAt = f.s.lastTick + 10 * DAY;
    const leaderDecision = decideBotInvite(f.s, leader, { id: 'later', bot: leader.id, alliance: 'ai_test_b', inviter: other.id, at: f.s.lastTick, source: 'ai' }, f.s.lastTick + 10 * DAY);
    expect(leaderDecision.chance).toBeLessThanOrEqual(0.05);
  });

  it('adds joining lords to every roster without creating join reports', () => {
    const f = setup(mode);
    const s = f.s;
    const allReports = () => [s.reports, ...(f.w ? Object.values(f.w.players).map((p) => p.reports ?? []) : [])].flat();
    const joinReports = (id: string) => {
      const name = townOf(s, id)!.name;
      return allReports().filter((r) => r.title.startsWith(name + ' joined') || r.lines.some((l) => l.includes(name + ' accepted your invitation.') || l.includes(name + ' swore to')));
    };

    const humanInvitee = s.bots[6];
    queueBotInvite(s, humanInvitee.id, f.key, f.player, s.lastTick, 'human');
    botInviteLogin(s, humanInvitee, s.lastTick + 1, true);
    expect(f.w ? f.w.players.alice.alliance!.members : s.alliance!.members).toContain(humanInvitee.id);
    expect(joinReports(humanInvitee.id)).toEqual([]);

    const aiInvitee = s.bots[7];
    queueBotInvite(s, aiInvitee.id, 'ai_test_b', f.bots[4], s.lastTick, 'ai');
    botInviteLogin(s, aiInvitee, s.lastTick + 1, true);
    expect(s.kingdom!.aiAlliances.find((a) => a.id === 'ai_test_b')!.members).toContain(aiInvitee.id);
    expect(joinReports(aiInvitee.id)).toEqual([]);

    if (f.w) {
      joinMultiplayerWorld(f.w, { userId: 'carol', lordName: 'Carol' });
      const before = new Map(Object.entries(f.w.players).map(([u, p]) => [u, new Set((p.reports ?? []).map((r) => r.id))]));
      const carol = townOf(s, f.w.players.carol.ownerKey)!;
      delete carol.starterAllianceMove;
      delete carol.allianceJoinMove;
      expect(applyPlayerCommand(f.w, 'carol', { type: 'join_alliance', allianceId: f.key })).toEqual({ ok: true });
      expect(f.w.alliances[0].members).toContain('carol');
      const view = projectStateForPlayer(f.w, 'carol');
      expect(view.reports.filter((r) => r.title === 'Free alliance move available' || r.title === 'Joined the alliance').map((r) => r.title)).toEqual(['Free alliance move available']);
      for (const u of ['alice', 'bob']) {
        const added = projectStateForPlayer(f.w, u).reports.filter((r) => !before.get(u)!.has(r.id));
        expect(added.filter((r) => r.title.includes('Carol') || r.title === 'Free alliance move available' || r.title === 'Joined the alliance')).toEqual([]);
      }
    }
  });

  it('keeps a hidden truce after peace and lets the wronged alliance respond when it is broken', () => {
    const f = setup(mode);
    const s = f.s;
    s.createdAt = T0 - 7 * DAY;
    const peace = (a: string, officerA: string, b: string, officerB: string) => {
      expect(declareWar(s, officerA, b, s.lastTick)).toBeNull();
      expect(proposePeace(s, officerA, b, s.lastTick)).toBeNull();
      expect(respondPeace(s, officerB, a, true, s.lastTick)).toBeNull();
    };
    const fight = (attacker: string, target: string) => {
      const b = beginAllianceBattle(s, target, attacker, s.lastTick, { militia: 100 });
      expect(b).not.toBeNull();
      recordAllianceBattleResult(s, { atkLoss: { militia: 5 }, defLoss: { militia: 10 } });
      finishAllianceBattle(s, b!, true, null);
    };
    peace(f.key, f.player, 'ai_test_a', f.bots[0]);
    peace('ai_test_b', f.bots[4], 'ai_test_a', f.bots[0]);

    const r = findRelation(s, f.key, 'ai_test_a')!;
    const other = findRelation(s, 'ai_test_a', 'ai_test_b')!;
    const now = s.lastTick;
    const until = r.truce!.until;
    expect(until - now).toBeGreaterThanOrEqual(24 * HOUR);
    expect(until - now).toBeLessThanOrEqual(48 * HOUR);
    const gate = gatesOf(s)[0];
    Object.assign(gate, { owner: f.player, allianceHolder: f.key, garrison: { militia: 20 }, capturedAt: now });
    const humanTownTarget = townOf(s, f.player)!;
    const botTown = townOf(s, f.bots[0])!;
    expect(botTruceBlocks(s, f.bots[1], humanTownTarget.id, now)).toBe(true);
    expect(botTruceBlocks(s, f.bots[1], gate.id, now)).toBe(true);
    expect(botTruceBlocks(s, f.bots[1], townOf(s, f.bots[4])!.id, now)).toBe(true);
    expect(botTruceBlocks(s, f.bots[1], townOf(s, f.bots[7])!.id, now)).toBe(false);
    expect(routineAllowsAttack(s, f.bots[1], gate.id, now)).toBe(false);
    expect(botTruceBlocks(s, f.bots[1], gate.id, until - 1)).toBe(true);
    expect(botTruceBlocks(s, f.bots[1], gate.id, until)).toBe(false);

    if (f.w) expect(JSON.stringify(projectStateForPlayer(f.w, 'alice'))).not.toContain('"truce"');

    // Legacy saves may still carry the old cooldown; it no longer blocks declarations.
    r.cooldownUntil = now + 48 * HOUR;
    expect(declareWarBlock(s, f.player, 'ai_test_a', now)).toBeNull();

    fight(f.player, botTown.id);
    expect(r.incidents[0].brokePeace).toBe(true);
    const alert = s.allianceWars!.alerts.find((a) => a.kind === 'incident' && a.alliance === 'ai_test_a')!;
    expect(alert.text).toContain('broke the peace and attacked your');
    expect(botTruceBlocks(s, f.bots[1], humanTownTarget.id, now)).toBe(false);
    expect(other.truce!.brokenBy).toBeUndefined();

    // A structure target uses the same wording.
    fight(f.player, townOf(s, f.bots[4])!.id);
    expect(findRelation(s, f.key, 'ai_test_b')?.incidents[0]?.brokePeace).toBeUndefined();
    Object.assign(gate, { owner: f.bots[4], allianceHolder: 'ai_test_b' });
    fight(f.bots[0], gate.id);
    expect(s.allianceWars!.alerts.find((a) => a.kind === 'incident' && a.alliance === 'ai_test_b' && a.other === 'ai_test_a')!.text)
      .toBe(relationLabel(s, 'ai_test_a') + ' broke the peace and attacked your ' + gate.name + '.');

    // The wronged side can redeclare sooner, despite the usual recovery period.
    const savedWars = structuredClone(s.allianceWars!);
    const savedMemory = s.botRelations ? structuredClone(s.botRelations) : undefined;
    let betrayed = 0, ordinary = 0;
    try {
      for (let n = 0; n < 40; n++) {
        for (const kind of ['betrayed', 'ordinary'] as const) {
          s.allianceWars = structuredClone(savedWars);
          const cr = findRelation(s, f.key, 'ai_test_a')!;
          if (kind === 'ordinary') {
            cr.truce!.until = now;
            delete cr.truce!.brokenBy;
            delete cr.truce!.brokenAt;
          }
          s.botRelations ??= { personal: [] };
          s.botRelations.decisions = [];
          botWarLogin(s, s.bots[0], now + 1 + n * 1000);
          if (atWar(s, f.key, 'ai_test_a')) {
            if (kind === 'betrayed') betrayed++; else ordinary++;
          }
        }
      }
    } finally {
      s.allianceWars = savedWars;
      if (savedMemory) s.botRelations = savedMemory; else delete s.botRelations;
    }
    expect(betrayed).toBeGreaterThan(ordinary);

    if (f.w) {
      expect(applyPlayerCommand(f.w, 'alice', { type: 'game_action', action: 'declare_alliance_war', args: ['ai_test_a'] })).toEqual({ ok: true });
    } else expect(declareWar(s, f.player, 'ai_test_a')).toBeNull();
    expect(atWar(s, f.key, 'ai_test_a')).toBe(true);
    expect(findRelation(s, f.key, 'ai_test_a')!.truce).toBeUndefined();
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
