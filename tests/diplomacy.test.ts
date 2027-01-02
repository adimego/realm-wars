import { inviteAndAccept } from './helpers/accepted-invite';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { seedLegacyRivalAlliances } from './legacyAlliances';
import { describe, it, expect, vi } from 'vitest';
import { newGame, tick, startMarch, playerTown, townOf, MIN } from '../src/game/sim/engine';
import {
  allianceOf, createAlliance, diploOf, launchRally,
  proposeNap, respondNapProposal, breakNap, activePactWith, rivalAllianceKeys, membersOfAllianceKey,
  ensureDiplomacy, startAlliedRally, joinAlliedRally, noteHoldingCaptured, migrateAlliances,
  diplomacyVisibleText, rivalAllianceRows,
} from '../src/game/sim/alliances';
import { allianceKeyOf, gatesOf } from '../src/game/sim/kingdom';
import { grantAssaultRights } from './assault';
import { loadGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function setup(embassy = 4) {
  const s = newGame(T0, 42);
  s.tutorial.active = false;
  const p = playerTown(s);
  p.buildings.embassy = embassy;
  p.troops = { militia: 600, spearman: 200, archer: 300 };
  p.resources = { food: 50000, wood: 50000, stone: 50000, gold: 50000 };
  for (const h of s.heroes) h.unlocked = true;
  allianceOf(s);
  return s;
}
function wake(s: GameState, id: string, loginInMs = 30_000) {
  const b = s.bots.find((x) => x.id === id)!;
  b.sleepStart = 3; b.sleepEnd = 3.01;
  b.groggyWakeAt = null;
  b.nextLoginAt = s.lastTick + loginInMs;
  return b;
}
function sleep(s: GameState, id: string) {
  const b = s.bots.find((x) => x.id === id)!;
  b.sleepStart = 0; b.sleepEnd = 23.99;
  b.groggyWakeAt = null;
  b.nextLoginAt = s.lastTick + 30_000;
  return b;
}
function advance(s: GameState, ms: number) {
  const end = s.lastTick + ms;
  while (s.lastTick < end) tick(s, Math.min(end, s.lastTick + 30_000));
}
function foundWithAllies(s: GameState, ids: string[]) {
  createAlliance(s);
  for (const id of ids) { diploOf(s, id).trust = 80; inviteAndAccept(s, id, s.lastTick); }
}
function rivalKey(s: GameState, notAllied = true) {
  const keys = rivalAllianceKeys(s);
  void notAllied;
  return keys[0];
}
function sign(s: GameState, key: string) {
  const a = ensureDiplomacy(s);
  a.pacts!.push({ id: 'n_test', otherKey: key, startedAt: s.lastTick, expiresAt: s.lastTick + 1e9, by: 'player' });
}

describe('non-aggression pacts', () => {
  it('player proposal is answered by the rival alliance: accept or decline', () => {
    const s = setup();
    const key = rivalKey(s);
    for (const id of membersOfAllianceKey(s, key)) { wake(s, id); diploOf(s, id).trust = 75; }
    expect(proposeNap(s, 'player', key, T0)).toBeNull();
    expect(s.alliance!.pactProposals!.some((p) => p.otherKey === key && p.direction === 'outgoing')).toBe(true);
    advance(s, 20 * MIN);
    expect(activePactWith(s, key, s.lastTick)).toBeTruthy();
    expect(s.alliance!.diplomacyFeed!.some((f) => /signed/.test(f.text))).toBe(true);

    const s2 = setup();
    const key2 = rivalKey(s2);
    for (const id of membersOfAllianceKey(s2, key2)) { wake(s2, id); diploOf(s2, id).trust = 5; townOf(s2, id)!.troops = { militia: 5000 }; }
    playerTown(s2).troops = { militia: 10 };
    expect(proposeNap(s2, 'player', key2, T0)).toBeNull();
    advance(s2, 20 * MIN);
    expect(activePactWith(s2, key2, s2.lastTick)).toBeFalsy();
    expect(s2.alliance!.diplomacyFeed!.some((f) => /declines/.test(f.text))).toBe(true);
  });

  it('incoming AI proposal can be accepted or declined by the player', () => {
    const s = setup();
    const a = ensureDiplomacy(s);
    const key = rivalKey(s);
    a.pactProposals!.push({ id: 'p_in', otherKey: key, direction: 'incoming', createdAt: T0, expiresAt: T0 + 1e9, renew: false, message: 'offer' });
    expect(respondNapProposal(s, 'p_in', true, T0)).toBeNull();
    expect(activePactWith(s, key, T0)).toBeTruthy();

    const s2 = setup();
    const a2 = ensureDiplomacy(s2);
    a2.pactProposals!.push({ id: 'p_in2', otherKey: key, direction: 'incoming', createdAt: T0, expiresAt: T0 + 1e9, renew: false, message: 'offer' });
    expect(respondNapProposal(s2, 'p_in2', false, T0)).toBeNull();
    expect(activePactWith(s2, key, T0)).toBeFalsy();
    expect(s2.alliance!.pactProposals!.length).toBe(0);
  });

  it('active NAP blocks player attacks until broken, and breaking costs trust and adds a cooldown', () => {
    const s = setup();
    const key = rivalKey(s);
    sign(s, key);
    const member = membersOfAllianceKey(s, key)[0];
    const target = townOf(s, member)!;
    const err = startMarch(s, 'player', { kind: 'attack', targetId: target.id, troops: { militia: 50 }, heroId: null }, T0);
    expect(err).toMatch(/Non-Aggression Pact/);
    const pact = activePactWith(s, key, T0)!;
    const before = diploOf(s, member).trust;
    expect(breakNap(s, 'player', pact.id, T0)).toBeNull();
    expect(activePactWith(s, key, T0)).toBeFalsy();
    expect(diploOf(s, member).trust).toBe(before - 15);
    expect(proposeNap(s, 'player', key, T0)).toMatch(/broken pact/);
    expect(startMarch(s, 'player', { kind: 'attack', targetId: target.id, troops: { militia: 50 }, heroId: null }, T0)).toBeNull();
  });

  it('AI bots do not attack lords protected by an active NAP', () => {
    const s = setup();
    const key = rivalKey(s);
    sign(s, key);
    s.createdAt = T0 - 10 * 60 * MIN;
    const members = membersOfAllianceKey(s, key);
    for (const b of s.bots) wake(s, b.id, 1000);
    const p = playerTown(s);
    for (const id of members) { const t = townOf(s, id)!; t.x = p.x + 200; t.y = p.y + 100; t.troops = { militia: 800, spearman: 300 }; }
    p.troops = { militia: 5 };
    advance(s, 90 * MIN);
    const hostile = s.marches.filter((m) => members.includes(m.owner) && m.targetId === p.id && (m.kind === 'attack' || m.kind === 'siege'));
    expect(hostile.length).toBe(0);
    expect(s.reports.some((r) => /attacked My Castle|besieging/i.test(r.title) && members.some((id) => r.lines.join(' ').includes(townOf(s, id)?.name ?? '#')))).toBe(false);
  });

  it('NAPs expire after 24 game hours', () => {
    const s = setup();
    const key = rivalKey(s);
    const a = ensureDiplomacy(s);
    // 24 game hours at Standard speed (20x) = 72 real minutes.
    a.pacts!.push({ id: 'n_exp', otherKey: key, startedAt: T0, expiresAt: T0 + 72 * MIN, by: 'player' });
    advance(s, 60 * MIN);
    expect(activePactWith(s, key, s.lastTick)).toBeTruthy();
    advance(s, 15 * MIN);
    expect(activePactWith(s, key, s.lastTick)).toBeFalsy();
    expect(s.alliance!.diplomacyFeed!.some((f) => /expired/.test(f.text))).toBe(true);
  });
});

describe('joint rallies', () => {
  it('awake allied bots join the player rally with real marches; sleeping allies do not', () => {
    const s = setup();
    foundWithAllies(s, ['bot1', 'bot2']);
    wake(s, 'bot1');
    sleep(s, 'bot2');
    const target = townOf(s, 'bot6')!;
    expect(launchRally(s, target.id, { militia: 300, archer: 100 }, 'warrior', 5, T0)).toBeNull();
    let sawMarch = false;
    for (let i = 0; i < 200 && s.alliance!.rallies[0]?.phase === 'prep'; i++) {
      advance(s, 30_000);
      if (s.marches.some((m) => m.allianceRole === 'rallyJoin' && m.owner === 'bot1')) sawMarch = true;
    }
    expect(sawMarch).toBe(true);
    expect(s.alliance!.rallies[0].joined.some((j) => j.owner === 'bot1')).toBe(true);
    expect(s.alliance!.rallies[0].joined.some((j) => j.owner === 'bot2')).toBe(false);
  });

  it('player can join an allied bot rally by marching a contingent to the leader', () => {
    const s = setup();
    foundWithAllies(s, ['bot1', 'bot2']);
    for (const b of s.bots) sleep(s, b.id);
    expect(startAlliedRally(s, 'bot1', null, T0)).toBeNull();
    const r = s.alliance!.alliedRallies![0];
    for (const g of s.kingdom!.gates) if (g.id !== r.targetId) g.owner = 'player';
    expect(joinAlliedRally(s, r.id, { militia: 100 }, null, T0)).toBeNull();
    const m = s.marches.find((x) => x.owner === 'player' && x.allianceRole === 'alliedRallyJoin');
    expect(m).toBeTruthy();
    expect(playerTown(s).troops.militia).toBe(500);
    for (let i = 0; i < 300; i++) {
      advance(s, 30_000);
      const rr = s.alliance!.alliedRallies!.find((x) => x.id === r.id);
      if (!rr || rr.joined.some((j) => j.owner === 'player') || rr.phase === 'marching') break;
    }
    const rr = s.alliance!.alliedRallies!.find((x) => x.id === r.id);
    const joined = rr?.joined.some((j) => j.owner === 'player') || s.marches.some((x) => x.allianceRole === 'alliedRally' && (x.rallyAllies ?? []).some((j) => j.owner === 'player'));
    expect(joined).toBe(true);
  });
});

describe('rival coalitions', () => {
  it('capturing a gate forms a Defense Coalition and rivals launch counter-rallies', () => {
    const s = setup();
    seedLegacyRivalAlliances(s);
    for (const b of s.bots) wake(s, b.id, 1000);
    const gate = gatesOf(s)[0];
    gate.owner = 'player';
    gate.garrison = { militia: 40 };
    noteHoldingCaptured(s, 'player', gate.id, T0);
    // Gates are alliance objectives: rival alliances need connected territory reaching them to counter-rally.
    for (const ai of s.kingdom?.aiAlliances ?? []) grantAssaultRights(s, ai.members[0]);
    const c = s.alliance!.coalitions!.find((x) => x.againstKey === 'player');
    expect(c).toBeTruthy();
    expect(c!.members.length).toBeGreaterThan(0);
    expect(s.alliance!.diplomacyFeed!.some((f) => /Defense Coalition/.test(f.text))).toBe(true);
    for (const b of s.bots) townOf(s, b.id)!.troops = { militia: 900, spearman: 300, archer: 200 };
    let counter = false;
    for (let i = 0; i < 240 && !counter; i++) {
      advance(s, 30_000);
      counter = (s.alliance!.counterRallies ?? []).length > 0 || s.marches.some((m) => m.allianceRole === 'counterRally') || s.alliance!.diplomacyFeed!.some((f) => /Counter-rally/.test(f.text));
    }
    expect(counter).toBe(true);
  });
});

describe('diplomacy migration & secrecy', () => {
  it('old saves without diplomacy fields load safely', () => {
    const s = setup();
    const raw = JSON.parse(JSON.stringify(s));
    delete raw.alliance.pacts;
    const store = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) };
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const loaded = loadGame(storage, T0 + MIN).state;
    expect(Array.isArray(loaded.alliance!.pacts)).toBe(true);
    expect(Array.isArray(loaded.alliance!.pactProposals)).toBe(true);
    expect(Array.isArray(loaded.alliance!.diplomacyFeed)).toBe(true);
    expect(migrateAlliances(loaded)).toBe(false);
  });

  it('diplomacy text never reveals bot schedules or personalities', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    const key = rivalKey(s);
    sign(s, key);
    for (const b of s.bots) wake(s, b.id, 1000);
    const gate = gatesOf(s)[0];
    gate.owner = 'player';
    noteHoldingCaptured(s, 'player', gate.id, T0);
    advance(s, 60 * MIN);
    const text = diplomacyVisibleText(s, s.lastTick) + s.reports.map((r) => r.title + r.lines.join(' ')).join('\n') + rivalAllianceRows(s, s.lastTick).map((r) => r.name + r.standing).join(' ');
    expect(text).not.toMatch(/sleep|asleep|awake|personality|steward|raider|castellan|claimant|active hours/i);
    void allianceKeyOf;
  });
});
