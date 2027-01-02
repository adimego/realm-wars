import '../src/game/sim/engine';
import { botInviteLogin, decideBotInvite } from '../src/game/sim/botInvites';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import { newGame, playerTown, zoneAt, botIsAsleep } from '../src/game/sim/engine';
import {
  botConsiderAlliance, botPrefersSolo, aiAllianceCapacity, aiAllianceChoiceScore,
  AI_ALLIANCE_KINGDOM_CAP, AI_ALLIANCE_MEMBER_MAX, canBotJoinAiAlliance,
} from '../src/game/sim/aiAlliances';
import { territoryState, previewStructure, allianceTerritory } from '../src/game/sim/territory';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, humanTown, projectStateForPlayer } from '../src/game/sim/multiplayer';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 10, 0, 0).getTime();
const H = 3600000;
const MINUTE = 60000;
const town = (s: GameState, id: string) => s.towns.find((t) => t.owner === id)!;

function prepare(s: GameState) {
  s.kingdom!.aiAlliances = [];
  if (s.territory) s.territory.alliances = s.territory.alliances.filter((a) => !a.allianceKey.startsWith('ai_'));
  delete s.kingdom!.aiPolitics;
  const anchor = s.towns.find((t) => t.owner === s.bots[0].id)!;
  for (const b of s.bots) {
    const t = town(s, b.id);
    t.x = anchor.x; t.y = anchor.y;
    t.buildings.castle = 5; t.buildings.embassy = 1;
    b.personality = 'steward'; b.sleepStart = 0; b.sleepEnd = 0;
    b.lastActionAt = T0; b.groggyWakeAt = null;
  }
  return s;
}
function run(s: GameState, from: number, to: number, resolveInvites = false) {
  for (let now = from; now <= to; now += H / 2) {
    for (const b of s.bots) {
      if (botIsAsleep(b, now)) { botConsiderAlliance(s, b.id, now); continue; }
      b.lastActionAt = now;
      if (resolveInvites) botInviteLogin(s, b, now);
      botConsiderAlliance(s, b.id, now);
    }
  }
}
function add(s: GameState, id: string, members: string[]) {
  const t = town(s, members[0]);
  const a = { id, name: 'Alliance ' + id, tag: id.slice(-3).toUpperCase(), members: [...members], founder: members[0], homeZone: zoneAt(t.x, t.y), organic: true, foundedAt: T0 - 72 * H };
  s.kingdom!.aiAlliances.push(a);
  territoryState(s).alliances.push({ allianceKey: id, treasury: { wood: 100, stone: 50, gold: 20 }, structures: [], incomeAt: T0, breaches: [] });
  return a;
}
const social = (s: GameState) => s.bots.filter((b) => !botPrefersSolo(s, b.id)).map((b) => b.id);

describe('smarter rival alliance formation', () => {
  it('founds gradually with an ambitious leader, recruits later, and leaves independent lords solo', () => {
    const s = prepare(newGame(T0, 11));
    for (const b of s.bots) botConsiderAlliance(s, b.id, T0);
    expect(s.kingdom!.aiAlliances).toHaveLength(0);
    const ids = social(s);
    const leader = ids[0];
    town(s, leader).buildings.castle = 30;
    const growth = (s as any).botGrowth ??= {};
    for (const id of ids) growth[id] = { ...(growth[id] ?? {}), drive: id === leader ? 'ambitious' : 'steady' };
    run(s, T0 + H / 2, T0 + 4 * 24 * H, true);
    const ais = s.kingdom!.aiAlliances;
    expect(ais.length).toBeGreaterThan(0);
    expect(ais[0].founder).toBe(leader);
    expect(ais.some((a) => a.members.length > 1)).toBe(true);
    expect(ais.length).toBeLessThanOrEqual(AI_ALLIANCE_KINGDOM_CAP);
    const members = ais.flatMap((a) => a.members);
    expect(new Set(members).size).toBe(members.length);
    for (const b of s.bots) if (botPrefersSolo(s, b.id)) expect(members).not.toContain(b.id);
    for (const a of ais) expect(a.members.length).toBeLessThanOrEqual(AI_ALLIANCE_MEMBER_MAX);
  });

  it('values held territory and structures when choosing an alliance', () => {
    const s = prepare(newGame(T0, 11));
    const ids = social(s);
    const a = add(s, 'ai_test_a', [ids[0]]);
    const b = add(s, 'ai_test_b', [ids[1]]);
    const before = aiAllianceChoiceScore(s, a, ids[2]);
    const t = town(s, ids[0]);
    const st = previewStructure(a.id, 'fortress', t.x, t.y);
    st.status = 'intact';
    allianceTerritory(s, a.id)!.structures.push(st);
    expect(aiAllianceChoiceScore(s, a, ids[2])).toBeGreaterThan(before);
    expect(aiAllianceChoiceScore(s, a, ids[2])).toBeGreaterThan(aiAllianceChoiceScore(s, b, ids[2]));
  });

  it('invites recruits who accept only on a later waking visit', () => {
    let tested = false;
    for (let attempt = 0; attempt < 20 && !tested; attempt++) {
      const s = prepare(newGame(T0, 11));
      const ids = social(s);
      const a = add(s, 'ai_test_a', [ids[0]]);
      botConsiderAlliance(s, ids[0], T0);
      let now = T0 + 2 * H + attempt * MINUTE;
      botConsiderAlliance(s, ids[0], now);
      const invite = s.botRelations?.invites?.[0];
      expect(invite).toBeTruthy();
      const recruit = invite!.bot;
      expect(a.members).toEqual([ids[0]]);
      botConsiderAlliance(s, recruit, now);
      expect(a.members).not.toContain(recruit);
      const mind = s.bots.find((b) => b.id === recruit)!;
      now += 6 * H;
      mind.sleepStart = 0; mind.sleepEnd = 24;
      botConsiderAlliance(s, recruit, now);
      expect(a.members).not.toContain(recruit);
      expect(s.botRelations!.invites).toContain(invite);
      if (!decideBotInvite(s, mind, invite!, now).accepted) continue;
      mind.sleepEnd = 0;
      mind.groggyWakeAt = null;
      mind.nextLoginAt = now;
      botInviteLogin(s, mind, now);
      expect(s.kingdom!.aiAlliances.some((x) => x.members.includes(recruit))).toBe(true);
      expect(s.reports.filter((r) => r.title.startsWith(town(s, recruit).name + ' joined'))).toEqual([]);
      tested = true;
    }
    expect(tested).toBe(true);
  });

  it('prunes long-inactive bot members, returns their troops and preserves humans', () => {
    const s = prepare(newGame(T0, 11));
    const ids = social(s);
    const a = add(s, 'ai_test_a', [ids[0], ids[1], ids[2]]);
    const t = town(s, ids[1]);
    const st = previewStructure(a.id, 'watchpost', t.x, t.y);
    st.garrison = { militia: 20 };
    st.garrisonBy = [{ owner: ids[0], troops: { militia: 20 } }];
    allianceTerritory(s, a.id)!.structures.push(st);
    botConsiderAlliance(s, ids[2], T0);
    botConsiderAlliance(s, ids[2], T0 + 2 * H);
    const now = T0 + 4 * 24 * H;
    s.bots.find((b) => b.id === ids[1])!.lastActionAt = now;
    s.bots.find((b) => b.id === ids[2])!.lastActionAt = now;
    const before = town(s, ids[0]).troops.militia ?? 0;
    botConsiderAlliance(s, ids[2], now);
    expect(a.members).toEqual([ids[1], ids[2]]);
    expect(a.members).toContain(a.founder);
    expect(town(s, ids[0]).troops.militia ?? 0).toBe(before + 20);
    a.members.push('player');
    const snapshot = JSON.stringify(a.members);
    botConsiderAlliance(s, 'player', now + H);
    botConsiderAlliance(s, ids[2], now + 24 * H);
    expect(JSON.stringify(a.members)).toBe(snapshot);
  });

  it('merges a friendly smaller alliance after slots unlock, transferring its assets to the stronger leader\'s alliance', () => {
    let merged = 0, refused = 0;
    for (let scenario = 0; scenario < 12 && (merged < 1 || refused < 1); scenario++) {
      const s = prepare(newGame(T0, 11));
      // A small population keeps the minimum number of competing alliances at two.
      s.bots = s.bots.filter((b) => social(s).slice(0, 10).includes(b.id));
      const ids = social(s);
      const big = add(s, 'ai_test_big' + scenario, ids.slice(0, 5));
      const small = add(s, 'ai_test_small' + scenario, ids.slice(5, 7));
      // Enough separate alliances to preserve competition; use the minimum for small populations.
      add(s, 'ai_test_c', [ids[7], 'player']);
      add(s, 'ai_test_d', [ids[8], 'player']);
      add(s, 'ai_test_e', [ids[9], 'player']);
      town(s, small.founder).buildings.castle = 25;
      const t = town(s, small.founder);
      const st = previewStructure(small.id, 'fortress', t.x, t.y);
      st.status = 'intact';
      allianceTerritory(s, small.id)!.structures.push(st);
      const gate = s.kingdom!.gates[0];
      gate.owner = small.founder; gate.allianceHolder = small.id;
      for (const b of s.bots) if (!s.kingdom!.aiAlliances.some((a) => a.members.includes(b.id))) town(s, b.id).buildings.embassy = 0;
      for (const b of s.bots) botConsiderAlliance(s, b.id, T0);
      const p = s.kingdom!.aiPolitics!.social!;
      for (const a of s.kingdom!.aiAlliances) {
        p.growth[a.id] = { capacity: a === big ? 10 : 5, nextExpandAt: T0 + 100 * H, nextPruneAt: T0 + 100 * H, nextMergeAt: a === big ? T0 : T0 + 100 * H };
      }
      // Nothing changes on the visit that proposes the merger.
      botConsiderAlliance(s, big.founder, T0 + 2 * H);
      expect(s.kingdom!.aiAlliances).toContain(small);
      const proposed = !!p.mergers[big.id];
      if (!proposed) { refused++; continue; }
      run(s, T0 + 2.5 * H, T0 + 8 * H);
      expect(s.kingdom!.aiAlliances.some((a) => a.id === big.id)).toBe(false);
      const survivor = s.kingdom!.aiAlliances.find((a) => a.id === small.id)!;
      expect(survivor.name).toBe('Alliance ' + small.id);
      expect(survivor.founder).toBe(small.founder);
      expect(survivor.members).toHaveLength(7);
      expect(gate.allianceHolder).toBe(small.id);
      expect(st.allianceKey).toBe(small.id);
      expect(allianceTerritory(s, small.id)!.treasury.wood).toBe(200);
      expect(allianceTerritory(s, big.id)).toBeFalsy();
      merged++;
    }
    expect(merged).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });

  it('keeps Multiplayer human alliances untouched and hides internal alliance decisions', () => {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'One' });
    joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Two' });
    humanTown(w, 'u1')!.buildings.castle = 10;
    humanTown(w, 'u1')!.buildings.embassy = 3;
    expect(applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
    const s = w.state;
    prepare(s);
    const humanBot = s.bots[0].id;
    w.players.u1.alliance!.members.push(humanBot);
    const humanBefore = structuredClone(w.alliances);
    run(s, T0, T0 + 48 * H);
    expect(w.alliances).toEqual(humanBefore);
    const members = s.kingdom!.aiAlliances.flatMap((a) => a.members);
    expect(members.length).toBeGreaterThan(0);
    expect(members.some((m) => m === 'player' || m.startsWith('mp:'))).toBe(false);
    expect(canBotJoinAiAlliance(s, 'player')).toBe(false);
    expect(projectStateForPlayer(w, 'u1').kingdom!.aiPolitics).toEqual({ nextFoundAt: 0 });
    void playerTown;
  }, 60000);
});
