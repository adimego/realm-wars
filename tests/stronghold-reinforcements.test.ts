import { describe, it, expect } from 'vitest';
import { newGame, playerTown, tick, troopCount } from '../src/game/sim/engine';
import { createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, humanTown } from '../src/game/sim/multiplayer';
import { allianceOf } from '../src/game/sim/alliances';
import { gatesOf, holdsForLord } from '../src/game/sim/kingdom';
import { landmarksOf } from '../src/game/sim/landmarks';
import type { GameState, March } from '../src/game/sim/types';

const T0 = Date.parse('2026-06-07T12:00:00Z');

function setup(mode: 'solo' | 'multiplayer') {
  let s: GameState;
  let owner: string;
  let key: string;
  let ally: string;
  let advance: (ms: number) => void;
  let reports: () => { title: string; lines: string[] }[];
  if (mode === 'solo') {
    s = newGame(T0, 5);
    s.tutorial.active = false;
    owner = 'player';
    key = 'player';
    ally = s.bots[0].id;
    for (const ai of s.kingdom!.aiAlliances) ai.members = ai.members.filter((id) => id !== ally);
    const a = allianceOf(s);
    a.founded = true;
    a.members = [ally];
    advance = (ms) => tick(s, ms);
    reports = () => s.reports;
  } else {
    const w = createMultiplayerWorld(5, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
    s = w.state;
    humanTown(w, 'alice')!.buildings.embassy = 3;
    humanTown(w, 'bob')!.buildings.embassy = 3;
    expect(applyPlayerCommand(w, 'alice', { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
    key = w.players.alice.allianceId!;
    expect(applyPlayerCommand(w, 'bob', { type: 'join_alliance', allianceId: key })).toEqual({ ok: true });
    owner = w.players.bob.ownerKey;
    ally = w.players.alice.ownerKey;
    advance = (ms) => tickMultiplayerWorld(w, Math.max(0, (ms - s.lastTick) / 1000));
    reports = () => w.players.bob.reports ?? [];
  }
  for (const b of s.bots) b.nextLoginAt = T0 + 24 * 3600_000;
  s.marches = [];
  const home = s.towns.find((t) => t.owner === owner)!;

  function send(target: { id: string; x: number; y: number }, type: March['targetType'], amount = 40): March {
    home.x = target.x + 60;
    home.y = target.y;
    home.troops = { militia: (home.troops.militia ?? 0) + amount };
    home.troops.militia! -= amount;
    const m: March = {
      id: 'test-' + (++s.nextId), owner, kind: 'reinforce', phase: 'outbound', fromTownId: home.id,
      targetId: target.id, targetType: type, sx: home.x, sy: home.y, tx: target.x, ty: target.y,
      path: [{ x: home.x, y: home.y }, { x: target.x, y: target.y }],
      departAt: s.lastTick, arriveAt: s.lastTick + 2000, troops: { militia: amount }, heroId: null,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '',
    };
    s.marches.push(m);
    return m;
  }
  return { s, owner, key, ally, home, advance, reports, send };
}

describe.each(['solo', 'multiplayer'] as const)('%s stronghold reinforcements', (mode) => {
  it.each(['gate', 'tower', 'dock'] as const)('joins a friendly %s and records the contribution', (kind) => {
    const f = setup(mode);
    const target = kind === 'gate' ? gatesOf(f.s)[0] : kind === 'tower' ? f.s.kingdom!.towers[0] : f.s.trade!.docks[0];
    expect(target).toBeTruthy();
    Object.assign(target, { owner: f.ally, allianceHolder: f.key, garrison: { militia: 10 }, capturedAt: T0 });
    delete target.pooledContributors;
    const m = f.send(target, kind);
    expect(holdsForLord(f.s, target, f.owner)).toBe(true);
    f.advance(m.arriveAt);
    expect(target.garrison).toEqual({ militia: 50 });
    expect(target.pooledContributors?.shares.find((x) => x.owner === f.owner)?.troops).toEqual({ militia: 40 });
    expect(f.reports().some((r) => r.title === 'Reinforced: ' + target.name)).toBe(false);
  });

  it.each(['gate', 'tower', 'dock'] as const)('returns intact without a report when the %s is lost in transit', (kind) => {
    const f = setup(mode);
    const target = kind === 'gate' ? gatesOf(f.s)[0] : kind === 'tower' ? f.s.kingdom!.towers[0] : f.s.trade!.docks[0];
    Object.assign(target, { owner: f.ally, allianceHolder: f.key, garrison: { militia: 10 }, capturedAt: T0 });
    delete target.pooledContributors;
    const before = f.home.troops.militia ?? 0;
    const m = f.send(target, kind);
    const enemy = f.s.bots.find((b) => b.id !== f.ally)!;
    Object.assign(target, { owner: enemy.id, allianceHolder: enemy.id, garrison: { militia: 25 }, capturedAt: T0 + 500 });
    f.advance(m.arriveAt);
    expect(target.garrison).toEqual({ militia: 25 });
    expect(target.owner).toBe(enemy.id);
    expect(m.phase).toBe('returning');
    expect(m.troops).toEqual({ militia: 40 });
    expect(f.reports().some((r) => r.title === 'Reinforcements returning: ' + target.name)).toBe(false);
    f.advance(m.arriveAt);
    expect(f.s.marches.includes(m)).toBe(false);
    expect(f.home.troops.militia ?? 0).toBe(before + 40);
  });

  it('still reinforces landmarks and returns from allied towns as before', () => {
    const f = setup(mode);
    const lm = landmarksOf(f.s).find((l) => l.id !== 'lm_citadel')!;
    Object.assign(lm, { owner: f.ally, allianceHolder: f.key, garrison: { militia: 12 } });
    const a = f.send(lm, 'landmark', 30);
    f.advance(a.arriveAt);
    expect(troopCount(lm.garrison)).toBe(42);

    const own = f.send(f.home, 'town', 15);
    own.tx = f.home.x; own.ty = f.home.y; own.sx = f.home.x; own.sy = f.home.y;
    own.path = [{ x: f.home.x, y: f.home.y }, { x: f.home.x, y: f.home.y }];
    const before = f.home.troops.militia ?? 0;
    f.advance(own.arriveAt);
    expect(f.home.troops.militia ?? 0).toBe(before + 15);
  });
});

describe('solo allied town reinforcement', () => {
  it('keeps the existing behavior for a reinforcement sent to another lord', () => {
    const f = setup('solo');
    const bot = f.s.towns.find((t) => t.owner === f.ally)!;
    const start = bot.troops.militia ?? 0;
    const m = f.send(bot, 'town', 20);
    f.advance(m.arriveAt);
    expect(bot.troops.militia ?? 0).toBe(start);
    expect(m.phase).toBe('returning');
    expect(m.troops).toEqual({ militia: 20 });
    expect(playerTown(f.s)).toBe(f.home);
  });
});
