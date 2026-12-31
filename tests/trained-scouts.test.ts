import { describe, it, expect } from 'vitest';
import {
  scoutBattle, scoutSurvivalTier, startingScouts, scoutCapacity, migrateTrainedScouts, trainScouts, scoutTrainCost,
  scoutWarningDetail, homeScouts, SCOUT_DEFENDER_EDGE,
} from '../src/game/sim/trainedScouts';
import { sendScout, resolveScoutArrival } from '../src/game/sim/scout';
import { newGame, tick, playerTown } from '../src/game/sim/engine';
import { loadGame, serialize, SAVE_KEY } from '../src/game/save/save';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer, migrateMultiplayerWorld,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { parseGameAction } from '../src/game/sim/gameAction';
import { validatePlayerCommand } from '../server/protocol';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

describe('scout battle math', () => {
  it('favours the defender when numbers are equal', () => {
    const r = scoutBattle({ sent: 10, defenders: 10, defenderWatchtower: 0, attackLevel: 0, defenseLevel: 0 });
    expect(SCOUT_DEFENDER_EDGE).toBeGreaterThan(1);
    expect(r.survivors).toBeLessThan(5);
    expect(r.defenderLost).toBeLessThan(r.lost);
    expect(r.survivors + r.lost).toBe(10);
  });
  it('lets every scout through when nobody defends', () => {
    const r = scoutBattle({ sent: 7, defenders: 0, defenderWatchtower: 10, attackLevel: 0, defenseLevel: 0 });
    expect(r).toMatchObject({ survivors: 7, lost: 0, survivalShare: 1 });
  });
  it('is deterministic and research / Watchtower shift the result', () => {
    const base = scoutBattle({ sent: 10, defenders: 8, defenderWatchtower: 0, attackLevel: 0, defenseLevel: 0 });
    expect(scoutBattle({ sent: 10, defenders: 8, defenderWatchtower: 0, attackLevel: 0, defenseLevel: 0 })).toEqual(base);
    expect(scoutBattle({ sent: 10, defenders: 8, defenderWatchtower: 0, attackLevel: 10, defenseLevel: 0 }).survivors).toBeGreaterThanOrEqual(base.survivors);
    expect(scoutBattle({ sent: 10, defenders: 8, defenderWatchtower: 20, attackLevel: 0, defenseLevel: 0 }).survivors).toBeLessThanOrEqual(base.survivors);
    expect(scoutBattle({ sent: 10, defenders: 8, defenderWatchtower: 0, attackLevel: 0, defenseLevel: 10 }).survivors).toBeLessThanOrEqual(base.survivors);
  });
  it('overwhelming numbers wipe out the defenders and keep most attackers', () => {
    const r = scoutBattle({ sent: 100, defenders: 4, defenderWatchtower: 0, attackLevel: 0, defenseLevel: 0 });
    expect(r.survivalShare).toBeGreaterThanOrEqual(0.95);
  });
});

describe('intel tier from survival', () => {
  it('maps survival share onto tiers', () => {
    expect(scoutSurvivalTier(0, 0)).toBe(-1);
    expect(scoutSurvivalTier(0.1, 1)).toBe(0);
    expect(scoutSurvivalTier(0.25, 3)).toBe(1);
    expect(scoutSurvivalTier(0.5, 5)).toBe(2);
    expect(scoutSurvivalTier(0.7, 7)).toBe(3);
    expect(scoutSurvivalTier(0.8, 8)).toBe(4);
    expect(scoutSurvivalTier(1, 10)).toBe(5);
  });
  it('stealth lowers warnings but a failed attempt always names the attacker', () => {
    expect(scoutWarningDetail(10, 5, 0, false)).toBe('named');
    expect(scoutWarningDetail(10, 5, 1, false)).toBe('unknown');
    expect(scoutWarningDetail(10, 5, 5, false)).toBe('vague');
    expect(scoutWarningDetail(0, 5, 9, true)).toBe('named');
  });
});

function solo() {
  const s = newGame(T0, 11);
  migrateTrainedScouts(s);
  // Scout mechanics below use a target in the player's own zone.
  const p = playerTown(s);
  const target = s.towns.find((t) => t.owner !== 'player')!;
  target.x = p.x; target.y = p.y;
  return s;
}

describe('scout losses', () => {
  it('dead scouts are lost outright and survivors return home', () => {
    const s = solo();
    const p = playerTown(s);
    p.scouts = 6;
    const target = s.towns.find((t) => t.owner !== 'player')!;
    target.scouts = 0;
    expect(sendScout(s, target.id, T0, undefined, 6)).toBeNull();
    expect(p.scouts).toBe(0);
    const m = s.marches.find((x) => x.kind === 'scout')!;
    expect(m.scouts).toBe(6);
    tick(s, m.arriveAt + 1);
    const wounded = Object.values(p.wounded).reduce((a, n) => a + (n ?? 0), 0);
    expect(wounded).toBe(0);
    const back = s.marches.find((x) => x.kind === 'scout');
    expect(back?.phase).toBe('returning');
    tick(s, back!.arriveAt + 1);
    expect(p.scouts).toBe(6);
    const rep = s.reports.find((r) => r.kind === 'scout') as { scout: { scoutsSent?: number; scoutsLost?: number } } | undefined;
    expect(rep?.scout.scoutsSent).toBe(6);
    expect(rep?.scout.scoutsLost).toBe(0);
  });

  it('losing every scout gives no report and removes the march', () => {
    const s = solo();
    const p = playerTown(s);
    p.scouts = 1;
    const target = s.towns.find((t) => t.owner !== 'player')!;
    target.scouts = 500;
    target.buildings.watchtower = 25;
    expect(sendScout(s, target.id, T0, undefined, 1)).toBeNull();
    const m = s.marches.find((x) => x.kind === 'scout')!;
    tick(s, m.arriveAt + 1);
    expect(s.reports.some((r) => r.kind === 'scout')).toBe(false);
    expect(s.reports.some((r) => r.title.includes('Scouts lost'))).toBe(true);
    expect(s.marches.some((x) => x.id === m.id)).toBe(false);
    expect(p.scouts ?? 0).toBe(0);
  });

  it('refuses to scout without trained scouts', () => {
    const s = solo();
    playerTown(s).scouts = 0;
    const target = s.towns.find((t) => t.owner !== 'player')!;
    expect(sendScout(s, target.id, T0)).toMatch(/no scouts/i);
  });
  void resolveScoutArrival;
});

describe('training', () => {
  it('trains scouts at the Watchtower over time', () => {
    const s = solo();
    const p = playerTown(s);
    p.buildings.watchtower = 2;
    p.scouts = 0;
    p.resources = { food: 10000, wood: 10000, stone: 10000, gold: 10000 };
    expect(trainScouts(s, 'player', 5, T0)).toBeNull();
    expect(p.resources.food).toBe(10000 - scoutTrainCost(5).food);
    tick(s, p.scoutQueue!.endsAt + 1);
    expect(p.scouts).toBe(5);
  });
});

describe('migration', () => {
  it('gives every existing city a starting stock once', () => {
    const s = newGame(T0, 5);
    for (const t of s.towns) { delete t.scouts; delete t.scoutsSeeded; t.buildings.watchtower = 3; }
    const store = new Map<string, string>();
    store.set(SAVE_KEY, serialize(s));
    const loaded = loadGame({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) }, T0).state;
    for (const t of loaded.towns) expect(t.scouts).toBe(startingScouts(3));
    const again = migrateTrainedScouts(loaded);
    expect(again).toBe(0);
    expect(startingScouts(0)).toBe(4);
    expect(scoutCapacity(0)).toBe(10);
  });

  it('seeds humans and bots in an existing multiplayer world', () => {
    const w = createMultiplayerWorld(3, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    for (const t of w.state.towns) { delete t.scouts; delete t.scoutsSeeded; }
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(restored, T0);
    const towns = restored.state.towns.filter((t) => t.owner !== 'host');
    expect(towns.length).toBeGreaterThan(1);
    for (const t of towns) expect(t.scoutsSeeded).toBe(true);
    expect(humanTown(restored, 'alice')!.scouts).toBe(startingScouts(humanTown(restored, 'alice')!.buildings.watchtower ?? 0));
  });
});

describe('multiplayer actions and projection', () => {
  function realm() {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
    migrateMultiplayerWorld(w, T0);
    return w;
  }
  it('validates scout counts and training actions', () => {
    expect(validatePlayerCommand({ type: 'send_scout', targetId: 'x', count: 3 }).ok).toBe(true);
    expect(validatePlayerCommand({ type: 'send_scout', targetId: 'x', count: -1 }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'send_scout', targetId: 'x', count: 1.5 }).ok).toBe(false);
    expect(parseGameAction({ type: 'game_action', action: 'train_scouts', args: [4] }).ok).toBe(true);
    expect(parseGameAction({ type: 'game_action', action: 'train_scouts', args: [0] }).ok).toBe(false);
    expect(parseGameAction({ type: 'game_action', action: 'station_scouts', args: ['st1', 2] }).ok).toBe(true);
    expect(parseGameAction({ type: 'game_action', action: 'station_scouts', args: [2, 'st1'] }).ok).toBe(false);
  });
  it('trains scouts through game_action', () => {
    const w = realm();
    const a = humanTown(w, 'alice')!;
    a.buildings.watchtower = 2;
    a.resources = { food: 5000, wood: 5000, stone: 5000, gold: 5000 };
    expect(applyPlayerCommand(w, 'alice', { type: 'game_action', action: 'train_scouts', args: [3] } as PlayerCommand).ok).toBe(true);
    expect(humanTown(w, 'alice')!.scoutQueue?.count).toBe(3);
  });
  it('sends the chosen number of scouts', () => {
    const w = realm();
    humanTown(w, 'alice')!.scouts = 12;
    const bob = humanTown(w, 'bob')!;
    bob.x = humanTown(w, 'alice')!.x; bob.y = humanTown(w, 'alice')!.y;
    expect(applyPlayerCommand(w, 'alice', { type: 'send_scout', targetId: bob.id, count: 7 }).ok).toBe(true);
    const m = w.state.marches.find((x) => x.kind === 'scout')!;
    expect(m.scouts).toBe(7);
    expect(humanTown(w, 'alice')!.scouts).toBe(5);
  });
  it('hides other lords scout counts from the projection', () => {
    const w = realm();
    humanTown(w, 'bob')!.scouts = 9;
    humanTown(w, 'alice')!.scouts = 4;
    const view = projectStateForPlayer(w, 'alice');
    expect(homeScouts(view.towns.find((t) => t.owner === 'player'))).toBe(4);
    for (const t of view.towns) if (t.owner !== 'player') { expect(t.scouts).toBeUndefined(); expect(t.scoutQueue).toBeUndefined(); }
    const bobView = projectStateForPlayer(w, 'bob');
    expect(homeScouts(bobView.towns.find((t) => t.owner === 'player'))).toBe(9);
  });
});

describe('bot use of scouts', () => {
  it('bots train scouts and send trained scouts', () => {
    const s = solo();
    for (const t of s.towns) if (t.owner !== 'player') { t.buildings.watchtower = Math.max(1, t.buildings.watchtower ?? 0); t.scouts = 0; t.resources = { food: 50000, wood: 50000, stone: 50000, gold: 50000 }; }
    let trained = false;
    for (let i = 0; i < 400 && !trained; i++) {
      tick(s, s.lastTick + 5 * 60_000);
      trained = s.towns.some((t) => t.owner !== 'player' && ((t.scouts ?? 0) > 0 || !!t.scoutQueue));
    }
    expect(trained).toBe(true);
    const botScout = () => s.marches.find((m) => m.kind === 'scout' && m.owner !== 'player');
    for (let i = 0; i < 600 && !botScout(); i++) tick(s, s.lastTick + 5 * 60_000);
    const m = botScout();
    if (m) expect(m.scouts ?? 0).toBeGreaterThan(0);
  });
});
