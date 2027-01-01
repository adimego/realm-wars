import { describe, it, expect } from 'vitest';
import { newGame, playerTown, townOf, tick } from '../src/game/sim/engine';
import { allianceOf, joinAlliedRally } from '../src/game/sim/alliances';
import { diplomacyOnArrive } from '../src/game/sim/diplomacy';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, humanTown,
  projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import type { Rally } from '../src/game/sim/allianceTypes';
import {
  allianceEmbassyBonus, embassyBonusContribution, embassyGarrisonCap, embassyRallyCap,
  embassyPop, splitEmbassyTroops, rallyRoom, EMBASSY_ALLIANCE_BONUS_CAP,
} from '../src/game/sim/embassy';
import { getBuildingUpgradeEffects } from '../src/game/sim/city';
import { territoryMarchMult, embassyRallyMarchMult } from '../src/game/sim/territory';
import { attachHoldingToAlliance } from '../src/game/sim/allianceHoldings';
import { loadGame, SAVE_KEY } from '../src/game/save/save';
import { parseGameAction, runGameAction } from '../src/game/sim/gameAction';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
function mp(kind: 'bot' | 'human') {
  const w = createMultiplayerWorld(42, T0);
  for (const id of ['leader', 'member', 'third', 'enemy']) {
    joinMultiplayerWorld(w, { userId: id, lordName: id });
    const t = humanTown(w, id)!;
    t.buildings.castle = 6; t.buildings.embassy = 3; t.troops = { militia: 100, spearman: 20 };
    w.players[id].tutorial.active = false;
    for (const h of w.players[id].heroes) h.unlocked = true;
  }
  expect(applyPlayerCommand(w, 'leader', { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
  const al = w.alliances.find((a) => a.id === w.players.leader.allianceId)!;
  for (const id of ['member', 'third']) expect(applyPlayerCommand(w, id, { type: 'join_alliance', allianceId: al.id })).toEqual({ ok: true });
  expect(applyPlayerCommand(w, 'enemy', { type: 'create_alliance', name: 'Rivals', tag: 'RIV' })).toEqual({ ok: true });
  w.state.marches = [];
  const bot = w.state.bots[0].id;
  for (const ai of w.state.kingdom!.aiAlliances) ai.members = ai.members.filter((m) => m !== bot);
  w.players.leader.alliance!.members.push(bot);
  const base = humanTown(w, 'leader')!;
  const bt = townOf(w.state, bot)!;
  Object.assign(bt, { x: base.x + 80, y: base.y });
  Object.assign(humanTown(w, 'member')!, { x: base.x + 120, y: base.y });
  Object.assign(humanTown(w, 'third')!, { x: base.x + 160, y: base.y });
  const target = humanTown(w, 'enemy')!;
  const r: Rally = {
    id: 'join-test', targetId: target.id, targetType: 'town', prepMin: 5, startedAt: T0, departsAt: T0 + 300_000,
    troops: { militia: 50 }, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null,
  };
  const stored = w.players.leader.alliance!;
  if (kind === 'bot') stored.alliedRallies = [{ ...r, leaderId: bot }];
  else stored.rallies = [r];
  const canonical = (world = w) => kind === 'bot' ? world.players.leader.alliance!.alliedRallies![0] : world.players.leader.alliance!.rallies[0];
  return { w, r, bot, canonical };
}
const join = (troops: Record<string, number> = { militia: 30 }, hero: string | null = 'warrior') =>
  ({ type: 'game_action', action: 'join_allied_rally', args: ['join-test', troops, hero] }) as PlayerCommand;


function solo(level = 1) {
  const s = newGame(T0, 42);
  s.tutorial.active = false;
  s.marches = [];
  const a = allianceOf(s);
  a.founded = true; a.members = ['bot1', 'bot2'];
  for (const ai of s.kingdom!.aiAlliances) ai.members = ai.members.filter((m) => m !== 'bot1' && m !== 'bot2');
  const p = playerTown(s), l = townOf(s, 'bot1')!;
  p.troops = { militia: 2000, cavalry: 100 }; p.buildings.embassy = level;
  l.buildings.embassy = level;
  l.x = p.x + 100; l.y = p.y;
  const target = townOf(s, 'bot6')!;
  const r: Rally = {
    id: 'solo-own', targetId: target.id, targetType: 'town', prepMin: 5, startedAt: T0, departsAt: T0 + 900_000,
    troops: { militia: 50 }, heroId: null, joined: [], handled: ['bot1', 'bot2'], phase: 'prep', marchId: null,
  };
  a.rallies = [r];
  a.alliedRallies = [{ ...structuredClone(r), id: 'solo-bot', leaderId: 'bot1' }];
  return { s, a, p, l, r };
}

function incoming(s: ReturnType<typeof solo>['s'], id: string, owner: string, target: string, role: any, rallyId: string, troops: Record<string, number>) {
  const from = townOf(s, owner)!, to = s.towns.find((t) => t.id === target)!;
  const m: any = {
    id, owner, kind: 'reinforce', phase: 'outbound', fromTownId: from.id, targetId: target, targetType: 'town',
    sx: from.x, sy: from.y, tx: to.x, ty: to.y, departAt: s.lastTick - 1000, arriveAt: s.lastTick + 1000,
    troops, heroId: null, cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null,
    label: '', allianceRole: role, rallyId,
  };
  s.marches.push(m);
  return m;
}

function fort(s: any, key: string, t: any) {
  s.territory = { version: 2, alliances: [] };
  for (const g of s.kingdom?.gates ?? []) { g.owner = null; delete g.allianceHolder; }
  for (const h of [...(s.landmarks ?? []), ...(s.trade?.docks ?? [])]) { h.owner = null; delete h.allianceHolder; }
  const sh = s.landmarks.find((l: any) => l.id === 'lm_harvest');
  sh.owner = key; sh.capturedAt = s.lastTick;
  attachHoldingToAlliance(s, sh, key);
  t.x = sh.x; t.y = sh.y;
}

describe('Embassy rework', () => {
  it('grows at every level without reducing previous reinforcement capacity', () => {
    const { s, p } = solo();
    expect([1, 5, 10, 15, 20, 25].map(embassyGarrisonCap)).toEqual([100, 350, 750, 1150, 1650, 2600]);
    expect([1, 5, 10, 15, 20, 25].map(embassyRallyCap)).toEqual([300, 750, 1200, 1700, 2300, 3000]);
    for (let l = 1; l <= 25; l++) {
      const old = 50 * l + (l >= 10 ? 100 : 0) + (l >= 20 ? 100 : 0) + (l >= 21 ? 150 : 0) + (l >= 23 ? 200 : 0) + (l >= 25 ? 300 : 0);
      expect(embassyGarrisonCap(l)).toBeGreaterThanOrEqual(old);
      expect(embassyGarrisonCap(l)).toBeGreaterThan(embassyGarrisonCap(l - 1));
      expect(embassyRallyCap(l)).toBeGreaterThan(embassyRallyCap(l - 1));
    }
    const fx = getBuildingUpgradeEffects(s, p, 'embassy', 1, 5);
    expect(fx.map((e) => e.label)).toEqual(['Reinforcement capacity', 'Rally joining capacity', 'Alliance march bonus', 'Allied lord slots']);
    expect(fx[2]).toMatchObject({ from: '+0.1%', to: '+0.5%' });
    const [acc, rest] = splitEmbassyTroops({ militia: 101, cavalry: 40, ram: 7 }, 100);
    expect(embassyPop(acc)).toBeLessThanOrEqual(100);
    for (const [u, n] of Object.entries({ militia: 101, cavalry: 40, ram: 7 })) {
      expect(((acc as any)[u] ?? 0) + ((rest as any)[u] ?? 0)).toBe(n);
    }
  });

  it('limits reinforcements to the receiving Embassy and returns excess troops', () => {
    const { s, a, p, l } = solo(1);
    const before = l.troops.militia ?? 0;
    incoming(s, 'rein', 'bot1', p.id, 'embassy', '', { militia: 150 });
    tick(s, T0 + 1000);
    expect(embassyPop(a.embassyGarrison[0].troops)).toBe(100);
    expect((l.troops.militia ?? 0) - before).toBe(50);
  });

  it('limits Solo rallies led by either the player or an allied lord and returns overflow', () => {
    const { s, a, p, l } = solo(1);
    const botRally = a.alliedRallies![0];
    botRally.joined = [{ owner: 'bot2', troops: { militia: 280 }, heroId: null }];
    expect(joinAlliedRally(s, botRally.id, { militia: 21 }, null, T0)).toMatch(/room for only 20/);
    expect(p.troops.militia).toBe(2000);
    expect(joinAlliedRally(s, botRally.id, { militia: 20 }, null, T0)).toBeNull();
    const jm = s.marches.find((m) => m.rallyId === botRally.id)!;
    // Legacy in-flight troops can exceed the limit on arrival; the excess returns home.
    jm.troops = { militia: 45 };
    s.marches = s.marches.filter((m) => m.id !== jm.id);
    s.marches.push(jm);
    expect(diplomacyOnArrive(s, jm, T0 + 1000)).toBe(true);
    expect(botRally.joined.reduce((n, j) => n + embassyPop(j.troops), 0)).toBe(300);
    expect(s.marches.some((m) => m.owner === 'player' && m.phase === 'returning' && m.troops.militia === 25)).toBe(true);

    incoming(s, 'own-join', 'bot1', p.id, 'rallyJoin', 'solo-own', { militia: 400 });
    tick(s, T0 + 2000);
    expect(a.rallies[0].joined.reduce((n, j) => n + embassyPop(j.troops), 0)).toBe(300);
    expect(s.marches.some((m) => m.owner === l.owner && m.phase === 'returning' && m.troops.militia === 100)).toBe(true);
  });

  it.each(['human', 'bot'] as const)('uses the %s leader Embassy for Multiplayer rallies', (kind) => {
    const { w, bot, canonical } = mp(kind);
    const leader = kind === 'human' ? humanTown(w, 'leader')! : townOf(w.state, bot)!;
    leader.buildings.embassy = 1;
    humanTown(w, 'member')!.troops = { militia: 400 };
    humanTown(w, 'third')!.troops = { militia: 400 };
    expect(applyPlayerCommand(w, 'member', join({ militia: 301 }, null)).ok).toBe(false);
    expect(applyPlayerCommand(w, 'member', join({ militia: 200 }, null))).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'third', join({ militia: 101 }, null)).ok).toBe(false);
    leader.buildings.embassy = 5;
    expect(applyPlayerCommand(w, 'third', join({ militia: 200 }, null))).toEqual({ ok: true });
    // If capacity changes while troops are travelling, arrival still enforces it.
    leader.buildings.embassy = 1;
    for (const m of w.state.marches) if (m.rallyId === 'join-test') m.arriveAt = w.state.lastTick + 1000;
    tickMultiplayerWorld(w, 2);
    expect(canonical().joined.reduce((n, j) => n + embassyPop(j.troops), 0)).toBe(300);
    expect(rallyRoom(projectStateForPlayer(w, 'member'), canonical(), kind === 'human' ? w.players.leader.ownerKey : bot)).toBe(0);
    const returned = w.state.marches.filter((m) => m.phase === 'returning' && m.label === 'Rally contingent returning')
      .reduce((n, m) => n + embassyPop(m.troops), 0);
    expect(returned).toBe(100);
  });

  it('adds every alliance member contribution in Solo and Multiplayer and caps the bonus', () => {
    const { s, a, p } = solo(5);
    townOf(s, 'bot2')!.buildings.embassy = 10;
    fort(s, 'player', p);
    expect(allianceEmbassyBonus(s, 'player')).toBeCloseTo(0.02);
    expect(territoryMarchMult(s, 'bot1', p.x, p.y, p.x, p.y)).toBeCloseTo(1.12);
    expect(embassyRallyMarchMult(s, 'player', p.x, p.y, p.x, p.y)).toBeCloseTo(1.02);
    expect(territoryMarchMult(s, 'player', p.x + 2000, p.y, p.x + 2000, p.y)).toBe(1);
    for (const id of ['player', 'bot1', 'bot2']) townOf(s, id)!.buildings.embassy = 25;
    expect(allianceEmbassyBonus(s, 'player')).toBe(EMBASSY_ALLIANCE_BONUS_CAP);
    a.members = ['bot2'];
    p.buildings.embassy = 1;
    expect(allianceEmbassyBonus(s, 'player')).toBeCloseTo(0.001 + embassyBonusContribution(25));
    expect(allianceEmbassyBonus(s, 'bot1')).toBe(0);

    const { w, bot } = mp('human');
    humanTown(w, 'leader')!.buildings.embassy = 5;
    humanTown(w, 'member')!.buildings.embassy = 10;
    humanTown(w, 'third')!.buildings.embassy = 2;
    townOf(w.state, bot)!.buildings.embassy = 3;
    expect(allianceEmbassyBonus(w.state, w.players.leader.ownerKey)).toBeCloseTo(0.02);
    for (const id of ['leader', 'member', 'third']) {
      expect(allianceEmbassyBonus(projectStateForPlayer(w, id), 'player')).toBeCloseTo(0.02);
    }
    expect(allianceEmbassyBonus(projectStateForPlayer(w, 'enemy'), w.players.leader.ownerKey)).toBeCloseTo(0.02);
  });

  it('loads old Solo saves and Multiplayer worlds and ignores retired Embassy actions', () => {
    const { s, p } = solo(3);
    s.city = { bountyReadyAt: [0, 0, 0], trialsCleared: 0, trialDailyAt: [0, 0, 0, 0], embassyAid: { build: 'old' } } as any;
    (s as any).pendingActions = [{ type: 'game_action', action: 'embassy_aid', args: ['build'] }, { type: 'other' }];
    const data = new Map([[SAVE_KEY, JSON.stringify(s)]]);
    const loaded = loadGame({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } }, T0).state;
    expect(playerTown(loaded).buildings.embassy).toBe(3);
    expect((loaded as any).pendingActions).toEqual([{ type: 'other' }]);
    const parsed = parseGameAction({ type: 'game_action', action: 'embassy_aid', args: ['train'] });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(runGameAction(s, parsed.command, T0, { userId: 'x', isLeader: true, inSharedAlliance: false })).toBeNull();
    expect(p.troops.militia).toBe(2000);

    const { w } = mp('human');
    (w.players.leader as any).city = { bountyReadyAt: [0, 0, 0], embassyAid: { research: 'old' }, trialsCleared: 0, trialDailyAt: [] };
    (w.state as any).queuedActions = [{ type: 'game_action', action: 'embassy_aid', args: ['research'] }];
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect((restored.state as any).queuedActions).toEqual([]);
    expect(applyPlayerCommand(restored, 'leader', { type: 'game_action', action: 'embassy_aid', args: ['research'] } as PlayerCommand)).toEqual({ ok: true });
  });
});
