import { inviteAndAccept } from './helpers/accepted-invite';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import { newGame, tick, playerTown, townOf, troopCount, startMarch, crossZoneBlock } from '../src/game/sim/engine';
import { botCastleRaid, botIntel, botJoinCastleRally, planBotAttack, processBotWarFollowUps } from '../src/game/sim/botTactics';
import { createAlliance, diploOf, allianceOf } from '../src/game/sim/alliances';
import { ensureDiplomacy, startAlliedRally } from '../src/game/sim/diplomacy';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown,
} from '../src/game/sim/multiplayer';
import { deserialize } from '../src/game/save/save';
import { setPushRecorder, type PushGameEvent } from '../src/game/sim/pushShared';
import type { GameState, Town } from '../src/game/sim/types';
import type { MultiplayerWorld } from '../src/game/sim/multiplayer';
import { attachScoutWorld } from '../src/game/sim/multiplayerScout';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const MIN = 60_000;

function solo() {
  const s = newGame(T0, 7);
  s.createdAt = T0 - 3 * 60 * MIN;
  s.marches = [];
  s.kingdom && (s.kingdom.aiAlliances = []);
  for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 0; b.nextLoginAt = T0 + 100 * 60 * MIN; b.personality = 'raider'; }
  const b = s.bots[0];
  const home = townOf(s, b.id)!;
  home.troops = { militia: 200 };
  const p = playerTown(s);
  // Put every other castle out of the bot's raid range.
  for (const t of s.towns) if (t !== home && t !== p) { t.x += 100_000; t.y += 100_000; }
  p.troops = { militia: 40 };
  if (s.kingdom) {
    // Keep the target in the same zone.
    p.x = home.x + 30; p.y = home.y;
  }
  return { s, b, home, p };
}

function finishMarch(s: GameState, id: string) {
  const m = s.marches.find((x) => x.id === id);
  if (!m) throw new Error('missing march');
  const at = m.arriveAt;
  tick(s, Math.max(s.lastTick + 1, at));
}
function completeScout(s: GameState, botId: string) {
  const m = s.marches.find((x) => x.owner === botId && x.kind === 'scout' && x.phase === 'outbound')!;
  expect(m).toBeTruthy();
  finishMarch(s, m.id);
  finishMarch(s, m.id);
  const b = s.bots.find((x) => x.id === botId)!;
  if (b.war?.pending?.decideAt) tick(s, b.war.pending.decideAt);
  return m;
}
const attacks = (s: GameState, owner?: string) => s.marches.filter((m) => m.kind === 'attack' && m.phase === 'outbound' && (!owner || m.owner === owner));
const notices = (s: GameState) => s.reports.filter((r) => r.title === 'Your castle was scouted');

describe('strategic bot castle attacks', () => {
  it('scouts with trained scouts, notifies the player, then attacks with enough troops and keeps a reserve', () => {
    const { s, b, home, p } = solo();
    expect(crossZoneBlock(s, b.id, p.x, p.y, p.id)).toBeFalsy();
    expect(botCastleRaid(s, b, s.lastTick)).toBe(true);
    expect(attacks(s)).toHaveLength(0);
    const sc = s.marches.find((m) => m.owner === b.id && m.kind === 'scout')!;
    expect(troopCount(sc.troops)).toBe(0);
    expect(sc.scouts ?? 0).toBeGreaterThan(0);
    expect(notices(s)).toHaveLength(0);
    finishMarch(s, sc.id);
    expect(notices(s)).toHaveLength(1);
    expect(notices(s)[0].lines[0]).toContain('unknown scout');
    expect(botIntel(s, b, p, s.lastTick)).toBeTruthy();
    finishMarch(s, sc.id);
    tick(s, b.war!.pending!.decideAt!);
    const a = attacks(s, b.id);
    expect(a).toHaveLength(1);
    expect(a[0].targetId).toBe(p.id);
    expect(troopCount(a[0].troops)).toBeGreaterThan(40);
    expect(troopCount(a[0].troops)).toBeLessThan(150);
    expect(troopCount(home.troops)).toBeGreaterThanOrEqual(40);
    finishMarch(s, a[0].id);
    expect(troopCount(p.troops)).toBeLessThan(40);
  });

  it('does not attack a much stronger castle and remembers that intel', () => {
    const { s, b, p } = solo();
    townOf(s, b.id)!.troops = { militia: 24 };
    p.troops = { militia: 120 };
    botCastleRaid(s, b, s.lastTick);
    completeScout(s, b.id);
    expect(attacks(s)).toHaveLength(0);
    for (let n = 0; n < 3; n++) expect(botCastleRaid(s, b, s.lastTick)).toBe(false);
    expect(s.marches.filter((m) => m.kind === 'scout')).toHaveLength(0);
    expect(notices(s)).toHaveLength(1);
  });

  it('decides from stored intel and limits repeated scouting of one human by different bots', () => {
    const { s, b, home, p } = solo();
    p.troops = { militia: 300 };
    botCastleRaid(s, b, s.lastTick);
    completeScout(s, b.id);
    const second = s.bots[1];
    const h2 = townOf(s, second.id)!;
    h2.x = home.x; h2.y = home.y + 20; h2.troops = { militia: 200 };
    botCastleRaid(s, second, s.lastTick);
    expect(s.marches.some((m) => m.owner === second.id && m.targetId === p.id)).toBe(false);
    expect(notices(s)).toHaveLength(1);
    // The player weakened, but the first bot still remembers the strong defense.
    h2.x += 100000;
    p.troops = { militia: 10 };
    expect(botCastleRaid(s, b, s.lastTick)).toBe(false);
    expect(attacks(s)).toHaveLength(0);
  });

  it('prefers nearby rich targets and lets aggressive bots accept thinner margins', () => {
    const { s, b, home, p } = solo();
    const other = s.towns.find((t) => t.owner === s.bots[2].id)!;
    other.x = home.x; other.y = home.y + 900;
    delete s.kingdom;
    botCastleRaid(s, b, s.lastTick);
    const sc = s.marches.find((m) => m.owner === b.id && m.kind === 'scout')!;
    expect(sc.targetId).toBe(p.id);
    s.marches = []; delete b.war!.pending;
    const base = {
      owner: p.owner, x: p.x, y: p.y, at: s.lastTick, tier: 5, troops: { militia: 60 },
      defenseBonus: 0, rallyDefense: 600, loot: 0,
    };
    b.war!.intel = [
      { ...base, targetId: p.id, x: p.x, y: p.y, loot: 3000 },
      { ...base, targetId: other.id, owner: other.owner, x: other.x, y: other.y, loot: 0 },
    ];
    expect(botCastleRaid(s, b, s.lastTick)).toBe(true);
    expect(attacks(s, b.id)[0].targetId).toBe(p.id);

    s.marches = [];
    home.troops = { militia: 100 };
    // Find an army that only an aggressive bot will send.
    let differed = false;
    for (let n = 40; n <= 140; n++) {
      const i = { ...base, targetId: p.id, troops: { militia: n } };
      b.personality = 'raider';
      const aggressive = planBotAttack(s, b, p, i);
      const saved = b.personality;
      b.personality = 'castellan';
      const cautious = planBotAttack(s, b, p, i);
      b.personality = saved;
      if (aggressive && !cautious) { differed = true; break; }
    }
    expect(differed).toBe(true);
  });

  it('avoids a castle after a defeat and prevents several bots from attacking the same castle together', () => {
    const { s, b, home, p } = solo();
    botCastleRaid(s, b, s.lastTick);
    completeScout(s, b.id);
    const a = attacks(s, b.id)[0];
    expect(a).toBeTruthy();

    const second = s.bots[1];
    const h2 = townOf(s, second.id)!;
    h2.x = home.x; h2.y = home.y + 20; h2.troops = { militia: 200 };
    second.war = { intel: structuredClone(b.war!.intel), avoid: [] };
    botCastleRaid(s, second, s.lastTick);
    expect(s.marches.some((m) => m.owner === second.id && m.targetId === p.id)).toBe(false);
    expect(attacks(s)).toHaveLength(1);

    // Defender brings home a much larger army before the attack lands.
    p.troops = { militia: 500 };
    finishMarch(s, a.id);
    expect(b.war!.avoid.some((x) => x.targetId === p.id && x.until > s.lastTick)).toBe(true);
    s.marches = [];
    home.troops = { militia: 1000 };
    h2.x += 100000;
    p.troops = { militia: 10 };
    delete s.botCastleLimits;
    expect(botCastleRaid(s, b, s.lastTick + 1)).toBe(false);
  });

  it('records revenge after being attacked and still scouts before retaliating', () => {
    const { s, b, home, p } = solo();
    b.war = undefined;
    p.troops = { militia: 30 };
    expect(startMarch(s, 'player', { kind: 'attack', targetId: home.id, troops: { militia: 5 }, heroId: null }, s.lastTick)).toBeNull();
    const m = attacks(s, 'player')[0];
    finishMarch(s, m.id);
    expect(b.war?.revenge?.targetId).toBe(p.id);
    s.marches = [];
    botCastleRaid(s, b, s.lastTick);
    expect(attacks(s, b.id)).toHaveLength(0);
    expect(s.marches.some((x) => x.owner === b.id && x.kind === 'scout' && x.targetId === p.id)).toBe(true);
  });

  it('scouts for allied rallies and calls off or declines hopeless castle rallies', () => {
    const { s, b, home, p } = solo();
    p.buildings.castle = 5; p.buildings.embassy = 1;
    createAlliance(s, 'Test', 'TST', T0);
    diploOf(s, b.id).trust = 80;
    inviteAndAccept(s, b.id, T0);
    const enemy: Town = s.towns.find((t) => t.owner === s.bots[2].id)!;
    enemy.x = home.x + 20; enemy.y = home.y;
    enemy.troops = { militia: 500 };
    const a = ensureDiplomacy(s);
    expect(allianceOf(s).members).toContain(b.id);
    expect(startAlliedRally(s, b.id, enemy.id, s.lastTick)).toBeNull();
    const r = a.alliedRallies![0];
    expect(s.marches.some((m) => m.owner === b.id && m.kind === 'scout' && m.targetId === enemy.id)).toBe(true);
    const sc = s.marches.find((m) => m.kind === 'scout')!;
    tick(s, Math.max(sc.arriveAt, r.departsAt) + 2000);
    expect(attacks(s, b.id)).toHaveLength(0);
    expect(s.alliance!.alliedRallies!.filter((x) => x.id === r.id && x.phase === 'prep')).toHaveLength(0);

    const helper = s.bots[1];
    townOf(s, helper.id)!.troops = { militia: 50 };
    helper.war = { intel: structuredClone(b.war!.intel), avoid: [] };
    expect(botJoinCastleRally(s, helper.id, 'none', enemy.id, b.id, { militia: 50 }, { militia: 10 }, s.lastTick)).toBe(false);
  });

  it('waits until awake and loads existing saves without bot war memory', () => {
    const { s, b } = solo();
    const old = deserialize(JSON.stringify(s))!;
    expect(old).toBeTruthy();
    expect(old.bots[0].war).toBeUndefined();
    tick(old, old.lastTick + 1000);

    botCastleRaid(s, b, s.lastTick);
    const sc = s.marches.find((m) => m.kind === 'scout')!;
    finishMarch(s, sc.id); finishMarch(s, sc.id);
    b.sleepStart = 0; b.sleepEnd = 24;
    s.lastTick = b.war!.pending!.decideAt!;
    processBotWarFollowUps(s, s.lastTick);
    expect(attacks(s, b.id)).toHaveLength(0);
  });

  it('scouts and attacks every human in multiplayer while keeping bot intel secret', () => {
    const base = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(base, { userId: 'alice', lordName: 'Alice' });
    joinMultiplayerWorld(base, { userId: 'bob', lordName: 'Bob' });
    const saved = serializeMultiplayerWorld(base);

    for (const who of ['alice', 'bob']) {
      const w = deserializeMultiplayerWorld(saved);
      const s = w.state;
      s.createdAt = T0 - 3 * 60 * MIN;
      s.marches = [];
      delete s.kingdom;
      for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 0; b.nextLoginAt = T0 + 100 * 60 * MIN; }
      const bot = s.bots[0], other = s.bots[1];
      const home = townOf(s, bot.id)!;
      home.troops = { militia: 200 };
      const target = humanTown(w, who)!;
      for (const t of s.towns) if (t !== home && t !== target) { t.x += 100_000; t.y += 100_000; }
      target.x = home.x + 30; target.y = home.y;
      target.troops = { militia: 20 };
      target.buildings.watchtower = who === 'bob' ? 5 : 0;

      // An allied bot must not target this human, whichever human is bound.
      const h2 = townOf(s, other.id)!;
      w.players[who].alliance ??= structuredClone(allianceOf(newGame(T0, 3)));
      w.players[who].alliance!.members.push(other.id);
      h2.x = home.x; h2.y = home.y + 10; h2.troops = { militia: 200 };

      const w2 = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
      tickMultiplayerWorld(w2, 0.01);
      const st = w2.state;
      const b = st.bots.find((x) => x.id === bot.id)!;
      const ally = st.bots.find((x) => x.id === other.id)!;
      const events: PushGameEvent[] = [];
      setPushRecorder(st, (e) => events.push(e));

      expect(bindAndRun(w2, () => {
        botCastleRaid(st, ally, st.lastTick);
          expect(st.marches.some((m) => m.owner === ally.id && (m.targetId === 'town_player' || m.targetId === w2.players[who].townId))).toBe(false);
          st.marches = st.marches.filter((m) => m.owner !== ally.id);
        return botCastleRaid(st, b, st.lastTick);
      })).toBe(true);

      let scoutSeen = false;
      for (let i = 0; i < 100; i++) {
        tickMultiplayerWorld(w2, 10);
        if (st.marches.some((m) => m.owner === b.id && m.kind === 'scout')) scoutSeen = true;
        if (st.marches.some((m) => m.owner === b.id && m.kind === 'attack')) break;
      }
      expect(scoutSeen).toBe(true);
      const report = projectStateForPlayer(w2, who).reports.find((r) => r.title === 'Your castle was scouted');
      expect(report).toBeTruthy();
      expect(report!.lines[0]).toBe(who === 'bob' ? 'Your castle was scouted by ' + home.name + '.' : 'Your castle was scouted by an unknown scout.');
      const someone = who === 'bob' ? 'alice' : 'bob';
      expect(projectStateForPlayer(w2, someone).reports.some((r) => r.title === 'Your castle was scouted')).toBe(false);
      expect(events.some((e) => e.type === 'scouting')).toBe(true);
      const view = projectStateForPlayer(w2, someone);
      expect(JSON.stringify(view)).not.toContain('"war"');
      expect(view.botCastleLimits).toBeUndefined();
      const attack = st.marches.find((m) => m.owner === b.id && m.kind === 'attack');
      expect(attack?.targetId).toBe(w2.players[who].townId);
      expect(deserializeMultiplayerWorld(serializeMultiplayerWorld(w2)).state.bots.find((x) => x.id === b.id)!.war!.intel.length).toBe(1);
    }
  });
});

/** Bind the first human like a server tick, run the bot decision, then restore the shared layout. */
function bindAndRun<T>(w: MultiplayerWorld, fn: () => T): T {
  const s = w.state;
  const alice = w.players.alice;
  const remap = (v: unknown, map: Record<string, string>): void => {
    if (Array.isArray(v)) { v.forEach((x, i) => { if (typeof x === 'string' && map[x]) v[i] = map[x]; else remap(x, map); }); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      if (typeof o[k] === 'string' && map[o[k] as string]) o[k] = map[o[k] as string];
      else remap(o[k], map);
      if (map[k]) { o[map[k]] = o[k]; delete o[k]; }
    }
  };
  remap(s, { [alice.ownerKey]: 'player', [alice.townId]: 'town_player' });
  w.bound = 'alice';
  s.heroes = alice.heroes; s.reports = alice.reports; s.alliance = alice.alliance;
  s.city = alice.city;
  attachScoutWorld(w, { switchTo: () => { throw new Error('unexpected perspective switch'); } });
  try { return fn(); }
  finally {
    remap(s, { player: alice.ownerKey, town_player: alice.townId });
    w.bound = null;
    s.heroes = []; s.reports = []; delete s.alliance; delete s.city;
  }
}
