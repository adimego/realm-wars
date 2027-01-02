import { inviteAndAccept } from './helpers/accepted-invite';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';

// Multiplayer migration tests can be slow on shared CI runners.
vi.setConfig({ testTimeout: 60_000 });
import { newGame, playerTown, townOf } from '../src/game/sim/engine';
import { allianceOf, freshAlliance, diploOf, createAlliance } from '../src/game/sim/alliances';
import {
  ensureDiplomacy, diplomacyBotTurn, diplomacyProcess, proposeNap, respondNapProposal,
  ensureBotOffers, recordDiplomaticConflict, napProtects, pushFeed,
  BOT_OFFER_MIN_GAP_MS, BOT_OFFER_EXPIRY_MS, BOT_OFFER_DECLINE_MS, MAX_PENDING_BOT_OFFERS,
} from '../src/game/sim/diplomacy';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, humanTown,
  projectStateForPlayer, applyPlayerCommand, migrateMultiplayerWorld, routeDiplomacyFeeds, serializeMultiplayerWorld, deserializeMultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { loadGame, SAVE_KEY } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';
import type { NapProposal } from '../src/game/sim/allianceTypes';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const H = 3_600_000;

function setup(moveBots = true) {
  const s = newGame(T0, 42);
  s.tutorial.active = false;
  const p = playerTown(s);
  p.buildings.embassy = 2;
  p.buildings.castle = 5;
  p.troops = { militia: 500 };
  allianceOf(s);
  for (const b of s.bots) {
    b.sleepStart = 3; b.sleepEnd = 3.01; b.groggyWakeAt = null;
    b.nextLoginAt = T0 + 100 * H;
    const t = townOf(s, b.id);
    if (t) { if (moveBots) { t.x = p.x + 20000; t.y = p.y + 20000; } t.buildings.castle = 5; t.troops = { militia: 500 }; }
    diploOf(s, b.id).trust = 65;
  }
  s.kingdom!.aiAlliances = [];
  s.marches = [];
  ensureBotOffers(s, T0);
  return s;
}
function near(s: GameState, id: string, trust = 65, dx = 10) {
  const p = playerTown(s), t = townOf(s, id)!;
  t.x = p.x + dx; t.y = p.y;
  diploOf(s, id).trust = trust;
  return t;
}
const incoming = (s: GameState) => (s.alliance?.pactProposals ?? []).filter((p) => p.direction === 'incoming');
function act(s: GameState, id: string, at: number) {
  s.lastTick = at;
  diplomacyBotTurn(s, id, at);
}
function old(s: GameState, key: string, direction: NapProposal['direction'] = 'incoming'): NapProposal {
  const p: NapProposal = { id: 'old_' + key, otherKey: key, direction, createdAt: T0, expiresAt: T0 + H, renew: false, message: direction === 'incoming' ? townOf(s, key)!.name + ' sends envoys: "Let us keep peace between our banners."' : 'You offered a Non-Aggression Pact.' };
  ensureDiplomacy(s).pactProposals!.push(p);
  return p;
}

describe('strategic bot offers', () => {
  it('requires nearby, comparable, non-hostile lords and gives an in-world reason', () => {
    const s = setup();
    act(s, 'bot1', T0);
    expect(incoming(s)).toHaveLength(0);

    const weak = near(s, 'bot1');
    weak.troops = {}; weak.buildings.castle = 1;
    act(s, 'bot1', T0);
    expect(incoming(s)).toHaveLength(0);

    near(s, 'bot2', 20);
    act(s, 'bot2', T0);
    expect(incoming(s)).toHaveLength(0);

    near(s, 'bot3', 45);
    const sleeping = s.bots.find((b) => b.id === 'bot3')!;
    sleeping.sleepStart = 0; sleeping.sleepEnd = 23.99;
    act(s, 'bot3', T0);
    expect(incoming(s)).toHaveLength(0);
    sleeping.sleepStart = 3; sleeping.sleepEnd = 3.01;

    act(s, 'bot3', T0);
    expect(incoming(s)).toHaveLength(1);
    const offer = incoming(s)[0];
    expect(offer.reason).toBe('neighbors');
    expect(offer.message).toContain('neighbouring realms');
    expect(offer.expiresAt - offer.createdAt).toBe(BOT_OFFER_EXPIRY_MS);
    expect(offer.message).not.toMatch(/sleep|asleep|awake|personality|steward|raider|castellan|claimant/i);
  });

  it('offers peace because of a shared enemy or pressure from another lord', () => {
    const s = setup();
    near(s, 'bot1', 45);
    recordDiplomaticConflict(s, 'player', 'bot9', T0);
    recordDiplomaticConflict(s, 'bot9', 'bot1', T0);
    act(s, 'bot1', T0);
    expect(incoming(s)[0]?.reason).toBe('shared_enemy');
    expect(incoming(s)[0].message).toContain(townOf(s, 'bot9')!.name);

    const s2 = setup();
    const t = near(s2, 'bot2', 45);
    // Still well below the player's army, but strong enough under the full power score to seek its protection.
    t.troops = { militia: 200 };
    recordDiplomaticConflict(s2, 'bot9', 'bot2', T0);
    act(s2, 'bot2', T0);
    expect(incoming(s2)[0]?.reason).toBe('protection');

    const s3 = setup();
    near(s3, 'bot3', 70);
    recordDiplomaticConflict(s3, 'player', 'bot3', T0);
    act(s3, 'bot3', T0);
    expect(incoming(s3)).toHaveLength(0);
  });

  it('limits frequency and pending offers, and remembers a decline across an AI alliance', () => {
    const s = setup();
    near(s, 'bot1', 65); near(s, 'bot2', 65); near(s, 'bot4', 65); near(s, 'bot5', 65);
    s.kingdom!.aiAlliances.push({ id: 'ai_test', name: 'Test League', tag: 'TST', members: ['bot1', 'bot2'] });
    act(s, 'bot1', T0);
    expect(incoming(s)).toHaveLength(1);
    const first = incoming(s)[0];
    for (const b of ['bot2', 'bot4', 'bot5']) act(s, b, T0 + H);
    expect(incoming(s)).toHaveLength(1);
    expect(s.alliance!.botOffers!.nextAt).toBeGreaterThanOrEqual(T0 + BOT_OFFER_MIN_GAP_MS);

    expect(respondNapProposal(s, first.id, false, T0 + H)).toBeNull();
    const sender = first.otherKey;
    const blocked = sender === 'ai_test' ? ['bot1', 'bot2'] : [sender];
    for (let h = 6; h <= 24; h += 6) {
      for (const id of blocked) act(s, id, T0 + h * H);
    }
    expect(incoming(s)).toHaveLength(0);

    // The player can still approach the same lord, and recruit another friendly lord.
    expect(proposeNap(s, 'player', sender, s.lastTick)).toBeNull();
    createAlliance(s);
    const recruit = blocked.includes('bot5') ? 'bot4' : 'bot5';
    expect(inviteAndAccept(s, recruit, s.lastTick)).toBeNull();

    const t1 = T0 + BOT_OFFER_DECLINE_MS + 2 * H;
    act(s, blocked[blocked.length - 1], t1);
    expect(incoming(s).length).toBeLessThanOrEqual(MAX_PENDING_BOT_OFFERS);
  });

  it('never exceeds two pending offers and expires ignored offers with a cooldown', () => {
    const s = setup();
    near(s, 'bot1'); near(s, 'bot2'); near(s, 'bot3');
    old(s, 'bot8', 'incoming');
    old(s, 'bot9', 'incoming');
    s.alliance!.pactProposals!.forEach((p) => { p.expiresAt = T0 + 10 * H; });
    act(s, 'bot1', T0);
    expect(incoming(s)).toHaveLength(2);

    const s2 = setup();
    near(s2, 'bot1');
    act(s2, 'bot1', T0);
    expect(incoming(s2)).toHaveLength(1);
    diplomacyProcess(s2, T0 + BOT_OFFER_EXPIRY_MS);
    expect(incoming(s2)).toHaveLength(0);
    act(s2, 'bot1', T0 + 6 * H);
    expect(incoming(s2)).toHaveLength(0);
    act(s2, 'bot1', T0 + 16 * H);
    expect(incoming(s2)).toHaveLength(1);
  });

  it('does not repeat pending offers from members of one AI alliance', () => {
    const s = setup();
    near(s, 'bot1'); near(s, 'bot2');
    s.kingdom!.aiAlliances.push({ id: 'ai_test', name: 'Test League', tag: 'TST', members: ['bot1', 'bot2'] });
    act(s, 'bot1', T0);
    expect(incoming(s).map((p) => p.otherKey)).toEqual(['ai_test']);
    expect(incoming(s)[0].message).toContain('all our banners');
    // Even if the global timer and sender cooldown were reset, the alliance itself is already pending.
    s.alliance!.botOffers = { nextAt: 0, cooldowns: {} };
    act(s, 'bot2', T0 + 10 * 60_000);
    expect(incoming(s)).toHaveLength(1);
  });

  it('trims an old solo save to the best distinct offers and keeps player proposals', () => {
    const s = setup(false);
    for (const d of s.alliance!.diplo) d.trust = 10;
    const p = playerTown(s);
    // Keep original map positions so loading does not have to repair overlapping castles.
    const nearest = s.bots.map((b) => townOf(s, b.id)!).filter(Boolean)
      .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    const ids = nearest.slice(0, 4).map((town) => town.owner);
    const far = nearest[nearest.length - 1].owner;
    diploOf(s, ids[0]).trust = 45;
    diploOf(s, ids[1]).trust = 90;
    diploOf(s, ids[2]).trust = 45;
    diploOf(s, ids[3]).trust = 45;
    diploOf(s, far).trust = 90;
    recordDiplomaticConflict(s, 'player', far, T0);
    recordDiplomaticConflict(s, far, ids[2], T0);
    for (const id of [...ids, far]) {
      const offer = old(s, id);
      pushFeed(s, 'proposal', offer.message, T0);
      s.reports.unshift({ id: 'rep_' + id, at: T0, kind: 'info', title: 'Pact offered by ' + townOf(s, id)!.name, lines: [offer.message] });
    }
    old(s, 'bot11', 'outgoing');
    old(s, 'bot12', 'outgoing');
    old(s, 'bot13', 'outgoing');
    delete s.alliance!.botOffers;
    const store = new Map<string, string>([[SAVE_KEY, JSON.stringify(s)]]);
    const loaded = loadGame({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) }, T0).state;
    expect(incoming(loaded)).toHaveLength(2);
    expect(incoming(loaded).some((offer) => offer.otherKey === ids[2] && offer.reason === 'shared_enemy')).toBe(true);
    expect(incoming(loaded).some((offer) => offer.otherKey === far)).toBe(false);
    expect(incoming(loaded).every((offer) => ids.includes(offer.otherKey))).toBe(true);
    expect(loaded.alliance!.pactProposals!.filter((p) => p.direction === 'outgoing')).toHaveLength(3);
    expect(loaded.reports.filter((r) => r.title.startsWith('Pact offered by '))).toHaveLength(2);
    expect(ensureBotOffers(loaded, T0)).toBe(false);
    expect(loaded.alliance!.botOffers!.nextAt).toBe(T0 + BOT_OFFER_MIN_GAP_MS);
  });
});

describe('strategic offers in multiplayer', () => {
  function realm() {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
    joinMultiplayerWorld(w, { userId: 'carol', lordName: 'Carol' });
    for (const id of Object.keys(w.players)) humanTown(w, id)!.buildings.embassy = 1;
    tickMultiplayerWorld(w, 1);
    for (const p of Object.values(w.players)) {
      if (!p.alliance) {
        // Initialize through a normal player command if this human has never been bound.
        applyPlayerCommand(w, p.userId, { type: 'game_action', action: 'respond_nap', args: ['none', true] } as never);
      }
      if (!w.players[p.userId].alliance) p.alliance = { ...freshAlliance(w.state), pacts: [], pactProposals: [], napCooldowns: {}, diplomacyFeed: [], alliedRallies: [], coalitions: [], counterRallies: [], botOffers: { nextAt: 0, cooldowns: {} } };
    }
    w.state.kingdom!.aiAlliances = [];
    for (const b of w.state.bots) { b.nextLoginAt = T0 + 100 * H; b.sleepStart = 3; b.sleepEnd = 3.01; b.groggyWakeAt = null; }
    return w;
  }
  function place(w: ReturnType<typeof realm>, botId: string, human: string) {
    const h = humanTown(w, human)!;
    const t = w.state.towns.find((x) => x.owner === botId)!;
    t.x = h.x + 10; t.y = h.y;
    t.buildings.castle = 5; h.buildings.castle = 5;
    t.troops = { militia: 500 }; h.troops = { militia: 500 };
    const a = w.players[human].alliance!;
    const d = a.diplo.find((x) => x.botId === botId);
    if (d) d.trust = 80; else a.diplo.push({ botId, trust: 80, giftReadyAt: 0, gifts: 0 });
    return t;
  }

  it('sends private offers to every human and answers offers from every human', () => {
    const w = realm();
    // Move unrelated bots away so only the chosen neighbour can offer.
    for (const b of w.state.bots) {
      const t = w.state.towns.find((x) => x.owner === b.id);
      if (t) { t.x += 30000; t.y += 30000; }
    }
    place(w, 'bot1', 'bob');
    const b = w.state.bots.find((x) => x.id === 'bot1')!;
    b.nextLoginAt = w.state.lastTick + 1000;
    tickMultiplayerWorld(w, 2);
    expect(w.players.alice.alliance!.pactProposals!).toHaveLength(0);
    const offers = w.players.bob.alliance!.pactProposals!.filter((p) => p.direction === 'incoming');
    expect(offers).toHaveLength(1);
    expect(offers[0].otherKey).toBe('bot1');
    expect(w.players.alice.alliance!.diplomacyFeed!.some((f) => f.kind === 'proposal')).toBe(false);
    expect(w.players.carol.alliance!.diplomacyFeed!.some((f) => f.kind === 'proposal')).toBe(false);

    b.nextLoginAt = w.state.lastTick + 1000;
    tickMultiplayerWorld(w, 2);
    expect(w.players.bob.alliance!.pactProposals!.filter((p) => p.direction === 'incoming')).toHaveLength(1);

    recordDiplomaticConflict(w.state, 'bot2', 'bot3', w.state.lastTick);
    const view = projectStateForPlayer(w, 'bob');
    expect(view.diplomaticConflicts).toBeUndefined();
    expect(view.alliance!.botOffers).toBeUndefined();
    expect(view.alliance!.pactProposals![0].reason).toBe('good_relations');

    expect(applyPlayerCommand(w, 'bob', { type: 'game_action', action: 'respond_nap', args: [offers[0].id, true] } as never).ok).toBe(true);
    expect(w.players.bob.alliance!.pacts!).toHaveLength(1);
    expect(napProtects(w.state, 'bot1', w.players.bob.ownerKey, w.state.lastTick)).toBe(true);

    place(w, 'bot2', 'carol');
    expect(applyPlayerCommand(w, 'carol', { type: 'game_action', action: 'propose_nap', args: ['bot2'] } as never).ok).toBe(true);
    const b2 = w.state.bots.find((x) => x.id === 'bot2')!;
    b2.nextLoginAt = w.state.lastTick + 30_000;
    tickMultiplayerWorld(w, 31);
    expect(w.players.carol.alliance!.pacts!.some((p) => p.otherKey === 'bot2')).toBe(true);
  });

  it('migrates every human backlog and does not share proposal notices with unrelated humans', () => {
    const w = realm();
    for (const [i, id] of ['alice', 'bob', 'carol'].entries()) {
      const a = w.players[id].alliance!;
      for (let j = 0; j < 5; j++) {
        const bot = 'bot' + (i * 10 + j + 1);
        place(w, bot, id);
        a.pactProposals!.push({ id: id + j, otherKey: bot, direction: 'incoming', createdAt: w.state.lastTick, expiresAt: w.state.lastTick + H, renew: false, message: 'offer' });
      }
      delete a.botOffers;
    }
    const loaded = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(loaded, loaded.state.lastTick);
    for (const id of ['alice', 'bob', 'carol']) {
      expect(loaded.players[id].alliance!.pactProposals!.filter((p) => p.direction === 'incoming')).toHaveLength(2);
    }

    loaded.players.alice.allianceId = 'shared';
    loaded.players.bob.allianceId = 'shared';
    const before = new Map(Object.keys(loaded.players).map((id) => [id, new Set(loaded.players[id].alliance!.diplomacyFeed!.map((f) => f.id))]));
    loaded.players.alice.alliance!.diplomacyFeed!.unshift({ id: 'private_offer', at: T0, kind: 'proposal', text: 'Brightgate sends envoys: "Peace between neighbours."' });
    routeDiplomacyFeeds(loaded, Object.keys(loaded.players), before);
    expect(loaded.players.bob.alliance!.diplomacyFeed!.some((f) => f.id === 'private_offer')).toBe(true);
    expect(loaded.players.carol.alliance!.diplomacyFeed!.some((f) => f.id === 'private_offer')).toBe(false);
  });
});
