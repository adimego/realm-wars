import { inviteAndAccept } from './helpers/accepted-invite';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import { newGame, playerTown, townOf } from '../src/game/sim/engine';
import {
  allianceOf, createAlliance, diploOf, launchRally,
  ensureDiplomacy, startAlliedRally, joinAlliedRally, validateExactTroops,
} from '../src/game/sim/alliances';
import type { Troops } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function setup() {
  const s = newGame(T0, 42);
  s.tutorial.active = false;
  const p = playerTown(s);
  p.buildings.embassy = 4;
  p.troops = { militia: 600, spearman: 200, archer: 300 };
  for (const h of s.heroes) h.unlocked = true;
  allianceOf(s);
  createAlliance(s);
  for (const id of ['bot1', 'bot2']) { diploOf(s, id).trust = 80; inviteAndAccept(s, id, s.lastTick); }
  return s;
}

describe('launching a rally with exact troop counts', () => {
  it('commits exactly the chosen per-unit counts from the home garrison', () => {
    const s = setup();
    const target = townOf(s, 'bot6')!;
    expect(launchRally(s, target.id, { militia: 137, spearman: 42, archer: 9 }, 'warrior', 2, T0)).toBeNull();
    const r = s.alliance!.rallies[0];
    expect(r.troops).toEqual({ militia: 137, spearman: 42, archer: 9 });
    expect(playerTown(s).troops).toMatchObject({ militia: 463, spearman: 158, archer: 291 });
  });

  it('rejects zero troops, negative, fractional and over-garrison counts without changing the garrison', () => {
    const s = setup();
    const target = townOf(s, 'bot6')!;
    const before = { ...playerTown(s).troops };
    expect(launchRally(s, target.id, {}, 'warrior', 2, T0)).toMatch(/at least one troop/);
    expect(launchRally(s, target.id, { militia: 0, archer: 0 }, 'warrior', 2, T0)).toMatch(/at least one troop/);
    expect(launchRally(s, target.id, { militia: -5, archer: 10 }, 'warrior', 2, T0)).toMatch(/negative/);
    expect(launchRally(s, target.id, { militia: 10.5 }, 'warrior', 2, T0)).toMatch(/whole numbers/);
    expect(launchRally(s, target.id, { militia: 601 }, 'warrior', 2, T0)).toMatch(/Not enough Militia/);
    expect(launchRally(s, target.id, { spearman: 201 }, 'warrior', 2, T0)).toMatch(/Not enough/);
    expect(launchRally(s, target.id, { cavalry: 1 } as Troops, 'warrior', 2, T0)).toMatch(/Not enough|Unknown/);
    expect(s.alliance!.rallies.length).toBe(0);
    expect(playerTown(s).troops).toEqual(before);
  });
});

describe('joining an Allied Rally with exact troop counts', () => {
  function withAlliedRally() {
    const s = setup();
    for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 23.99; b.groggyWakeAt = null; }
    expect(startAlliedRally(s, 'bot1', null, T0)).toBeNull();
    ensureDiplomacy(s);
    return { s, r: s.alliance!.alliedRallies![0] };
  }

  it('sends exactly the chosen per-unit counts on the join march', () => {
    const { s, r } = withAlliedRally();
    townOf(s, r.leaderId)!.buildings.embassy = 5;
    expect(joinAlliedRally(s, r.id, { militia: 123, spearman: 7, archer: 250 }, null, T0)).toBeNull();
    const m = s.marches.find((x) => x.owner === 'player' && x.allianceRole === 'alliedRallyJoin' && x.rallyId === r.id);
    expect(m).toBeTruthy();
    expect(m!.troops).toEqual({ militia: 123, spearman: 7, archer: 250 });
    expect(playerTown(s).troops).toMatchObject({ militia: 477, spearman: 193, archer: 50 });
  });

  it('rejects zero troops, negative, fractional and over-garrison counts', () => {
    const { s, r } = withAlliedRally();
    const before = { ...playerTown(s).troops };
    expect(joinAlliedRally(s, r.id, {}, null, T0)).toMatch(/at least one troop/);
    expect(joinAlliedRally(s, r.id, { militia: 0 }, null, T0)).toMatch(/at least one troop/);
    expect(joinAlliedRally(s, r.id, { militia: -1 }, null, T0)).toMatch(/negative/);
    expect(joinAlliedRally(s, r.id, { archer: 2.5 }, null, T0)).toMatch(/whole numbers/);
    expect(joinAlliedRally(s, r.id, { archer: 301 }, null, T0)).toMatch(/Not enough/);
    expect(joinAlliedRally(s, r.id, { militia: 50, spearman: 999 }, null, T0)).toMatch(/Not enough/);
    expect(s.marches.some((x) => x.owner === 'player' && x.allianceRole === 'alliedRallyJoin')).toBe(false);
    expect(playerTown(s).troops).toEqual(before);
  });

  it('validateExactTroops accepts exact counts up to the garrison', () => {
    const avail: Troops = { militia: 10 };
    expect(validateExactTroops({ militia: 10 }, avail)).toBeNull();
    expect(validateExactTroops({ militia: 11 }, avail)).toMatch(/Not enough/);
    expect(validateExactTroops({ militia: NaN }, avail)).toMatch(/whole numbers/);
  });
});

