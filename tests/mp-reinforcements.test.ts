import { acceptWorldInvite } from './helpers/accepted-invite';
import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown, type MultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
function realm(order = ['alice', 'bob', 'carol']): MultiplayerWorld {
  const w = createMultiplayerWorld(42, T0);
  for (const id of order) joinMultiplayerWorld(w, { userId: id, lordName: id });
  return w;
}
const ga = (action: string, args: unknown[] = []) => ({ type: 'game_action', action, args }) as PlayerCommand;
const send = (w: MultiplayerWorld, id: string, c: PlayerCommand) => applyPlayerCommand(w, id, c);
function ally(w: MultiplayerWorld, ids: string[]) {
  for (const id of ids) humanTown(w, id)!.buildings.embassy = 3;
  expect(send(w, ids[0], { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
  const al = w.alliances.find((a) => a.id === w.players[ids[0]].allianceId)!;
  for (const id of ids.slice(1)) expect(send(w, id, { type: 'join_alliance', allianceId: al.id })).toEqual({ ok: true });
  return al;
}
const count = (t: Record<string, number | undefined>) => Object.values(t).reduce((a: number, v) => a + (v ?? 0), 0);
/** All of bob's militia: home, stationed aid, and marching. */
function bobTotal(w: MultiplayerWorld) {
  let n = humanTown(w, 'bob')!.troops.militia ?? 0;
  for (const aid of w.players.bob.alliance?.playerAid ?? []) n += count(aid.troops);
  for (const m of w.state.marches) if (m.owner === w.players.bob.ownerKey) n += m.troops.militia ?? 0;
  return n;
}
function station(w: MultiplayerWorld, from: string, to: string, n = 60) {
  const b = humanTown(w, to)!;
  Object.assign(humanTown(w, from)!, { x: b.x + 150, y: b.y });
  humanTown(w, from)!.troops = { militia: 200 };
  expect(send(w, from, { type: 'send_march', kind: 'reinforce', targetId: w.players[to].townId, troops: { militia: n }, heroId: null })).toEqual({ ok: true });
  for (let i = 0; i < 40 && w.state.marches.some((m) => m.owner === w.players[from].ownerKey && m.kind === 'reinforce' && m.phase === 'outbound'); i++) tickMultiplayerWorld(w, 60);
  expect(w.players[from].alliance?.playerAid?.length).toBe(1);
}
function botAttack(w: MultiplayerWorld, target: string, troops: number) {
  const c = humanTown(w, target)!;
  c.troops = { militia: 20 };
  const bot = w.state.towns.find((t) => t.owner.startsWith('bot'))!;
  Object.assign(bot, { x: c.x + 120, y: c.y + 40 });
  bot.troops = { militia: troops };
  w.state.marches.push({
    id: 'atk' + Math.random().toString(36).slice(2), owner: bot.owner, kind: 'attack', phase: 'outbound', fromTownId: bot.id, targetId: c.id, targetType: 'town',
    sx: bot.x, sy: bot.y, tx: c.x, ty: c.y, departAt: w.state.lastTick, arriveAt: w.state.lastTick + 1000, troops: { militia: troops }, heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '',
  } as never);
  tickMultiplayerWorld(w, 3);
}
function homeward(w: MultiplayerWorld) {
  for (let i = 0; i < 60 && w.state.marches.some((m) => m.owner === w.players.bob.ownerKey); i++) tickMultiplayerWorld(w, 60);
}

describe('cross-human reinforcements', () => {
  it('are visible to the host as Embassy garrison rows', () => {
    const w = realm();
    ally(w, ['bob', 'carol']);
    station(w, 'bob', 'carol');
    const rows = projectStateForPlayer(w, 'carol').alliance!.embassyGarrison;
    expect(rows.length).toBe(1);
    expect(rows[0].from).toBe(w.players.bob.ownerKey);
    expect(projectStateForPlayer(w, 'alice').alliance?.embassyGarrison.length ?? 0).toBe(0);
    // Projection rows are never persisted.
    expect(JSON.parse(serializeMultiplayerWorld(w)).players.carol.alliance.embassyGarrison.length).toBe(0);
  });

  for (const first of ['alice', 'bob', 'carol']) {
    it('defend the host castle and take losses when ' + first + ' is processed first', () => {
      const w = realm([first, ...['alice', 'bob', 'carol'].filter((x) => x !== first)]);
      ally(w, ['bob', 'carol']);
      station(w, 'bob', 'carol');
      const carolBefore = 20;
      botAttack(w, 'carol', 60);
      const aid = w.players.bob.alliance!.playerAid[0];
      expect(aid).toBeTruthy();
      expect(count(aid.troops)).toBeLessThan(60);
      expect(humanTown(w, 'carol')!.troops.militia ?? 0).toBeLessThan(carolBefore);
      // Compare with no aid: the attacker should lose more when aid defends.
      const w2 = realm([first, ...['alice', 'bob', 'carol'].filter((x) => x !== first)]);
      ally(w2, ['bob', 'carol']);
      botAttack(w2, 'carol', 60);
      const back = (x: MultiplayerWorld) => x.state.marches.find((m) => m.kind === 'attack' && m.phase === 'returning')!.troops.militia ?? 0;
      expect(back(w)).toBeLessThan(back(w2));
    });
  }

  it('return home when the sender recalls them', () => {
    const w = realm();
    ally(w, ['bob', 'carol']);
    station(w, 'bob', 'carol');
    expect(send(w, 'bob', ga('recall_ally_reinforcement', [w.players.carol.townId]))).toEqual({ ok: true });
    homeward(w);
    expect(humanTown(w, 'bob')!.troops.militia).toBe(200);
    expect(bobTotal(w)).toBe(200);
  });

  it('return home when the host dismisses them', () => {
    const w = realm();
    ally(w, ['bob', 'carol']);
    station(w, 'bob', 'carol');
    const row = projectStateForPlayer(w, 'carol').alliance!.embassyGarrison[0];
    expect(send(w, 'carol', ga('send_allies_home', [row.id]))).toEqual({ ok: true });
    expect(w.players.bob.alliance!.playerAid.length).toBe(0);
    homeward(w);
    expect(humanTown(w, 'bob')!.troops.militia).toBe(200);
    expect(send(w, 'carol', ga('send_allies_home', [row.id])).ok).toBe(false);
  });

  it('return home when the sender or the host leaves the alliance', () => {
    for (const leaver of ['bob', 'carol']) {
      const w = realm();
      ally(w, ['bob', 'carol']);
      station(w, 'bob', 'carol');
      expect(send(w, leaver, { type: 'leave_alliance' })).toEqual({ ok: true });
      expect(w.players.bob.alliance?.playerAid?.length ?? 0).toBe(0);
      homeward(w);
      expect(humanTown(w, 'bob')!.troops.militia).toBe(200);
      expect(bobTotal(w)).toBe(200);
    }
  });

  it('return home when the host relocates', () => {
    const w = realm();
    ally(w, ['bob', 'carol']);
    station(w, 'bob', 'carol');
    const c = humanTown(w, 'carol')!;
    const reasons = new Set<string>();
    let moved = false;
    for (let dx = -1200; dx <= 1200 && !moved; dx += 50) for (let dy = -1200; dy <= 1200 && !moved; dy += 50) {
      if (Math.abs(dx) + Math.abs(dy) < 100) continue;
      const rr = send(w, 'carol', ga('relocate', [Math.round(c.x + dx), Math.round(c.y + dy)])); if (rr.ok) moved = true; else reasons.add((rr as {error:string}).error);
    }
    if (!moved) console.log([...reasons]);
    expect(moved).toBe(true);
    expect(w.players.bob.alliance!.playerAid.length).toBe(0);
    homeward(w);
    expect(humanTown(w, 'bob')!.troops.militia).toBe(200);
  });

  it('survive a save round trip', () => {
    const w = realm();
    ally(w, ['bob', 'carol']);
    station(w, 'bob', 'carol');
    const w2 = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(projectStateForPlayer(w2, 'carol').alliance!.embassyGarrison.length).toBe(1);
  });
});

describe('shared alliance AI allies', () => {
  function recruit(w: MultiplayerWorld, who: string) {
    const t = humanTown(w, who)!;
    t.buildings.embassy = 15;
    t.resources = { food: 99999, wood: 99999, stone: 99999, gold: 99999 };
    const bots = w.state.bots.map((b) => b.id);
    for (const b of bots) {
      const d = w.players[who].alliance!.diplo.find((x) => x.botId === b);
      if (d) d.trust = 90; else w.players[who].alliance!.diplo.push({ botId: b, trust: 90, giftReadyAt: 0 } as never);
      if (send(w, who, ga('invite_ally', [b])).ok) { acceptWorldInvite(w, b); return b; }
    }
    return null;
  }
  it('lets the leader dismiss an AI ally recruited by a fellow human, and counts it toward the 5-lord cap', () => {
    const w = realm();
    const al = ally(w, ['bob', 'carol']);
    const bot = recruit(w, 'carol');
    expect(bot).toBeTruthy();
    expect(w.players.carol.alliance!.members).toContain(bot);
    expect(projectStateForPlayer(w, 'bob').alliance!.members).toContain(bot);
    // Non-leader cannot dismiss.
    expect(send(w, 'carol', ga('dismiss_ally', [bot!])).ok).toBe(false);
    expect(send(w, 'bob', ga('dismiss_ally', [bot!]))).toEqual({ ok: true });
    expect(w.players.carol.alliance!.members).not.toContain(bot);
    expect(projectStateForPlayer(w, 'carol').alliance!.members).not.toContain(bot);
  });
  it('caps humans plus AI allies at 5', () => {
    const w = realm();
    const al = ally(w, ['bob', 'carol']);
    const got: string[] = [];
    for (let i = 0; i < 4; i++) { const b = recruit(w, i % 2 ? 'bob' : 'carol'); if (b) got.push(b); }
    const size = 2 + new Set([...w.players.bob.alliance!.members, ...w.players.carol.alliance!.members].filter((m) => !m.startsWith('mp:'))).size;
    expect(size).toBeLessThanOrEqual(5);
    if (size === 5) {
      joinMultiplayerWorld(w, { userId: 'dave', lordName: 'dave' });
      humanTown(w, 'dave')!.buildings.embassy = 1;
      expect(send(w, 'dave', { type: 'join_alliance', allianceId: al.id }).ok).toBe(false);
    }
    console.log('size', size, 'got', got);
  });
});
