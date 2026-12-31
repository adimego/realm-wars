import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown, allianceChatFor, SHARED_SCOUT_REPORT_CAP,
  type MultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { validatePlayerCommand } from '../server/protocol';
import { isScoutReport, sendScout, type ScoutReport } from '../src/game/sim/scout';
import { incomingThreats, watchtowerThreatIntel } from '../src/game/sim/city';
import { newGame, troopCount } from '../src/game/sim/engine';
import type { March } from '../src/game/sim/types';
import { allianceOf } from '../src/game/sim/alliances';
import { zoneAt } from '../src/game/sim/kingdom';
import { findRelocationSpot, relocateTown } from '../src/game/sim/relocation';
import { invalidateHoldingIntel } from '../src/game/sim/intelInvalidation';
import { chapterState } from '../src/game/sim/chapters';
import { unreadReports } from '../src/game/sim/reports';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

let baseWorld: string | null = null;
function realm(): MultiplayerWorld {
  if (baseWorld) return deserializeMultiplayerWorld(baseWorld);
  const w = createMultiplayerWorld(42, T0);
  joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
  joinMultiplayerWorld(w, { userId: 'bob', lordName: 'Bob' });
  joinMultiplayerWorld(w, { userId: 'carol', lordName: 'Carol' });
  joinMultiplayerWorld(w, { userId: 'dave', lordName: 'Dave' });
  for (const id of Object.keys(w.players)) {
    const t = humanTown(w, id)!;
    t.troops = { militia: 300, archer: 120, scoutRider: 3 };
    t.buildings.embassy = 1;
    w.players[id].alliance ??= freshAllianceState();
  }
  baseWorld = serializeMultiplayerWorld(w);
  return w;
}
let allianceTemplate: ReturnType<typeof allianceOf> | null = null;
function freshAllianceState() {
  allianceTemplate ??= allianceOf(newGame(T0 + 1, 3));
  return structuredClone(allianceTemplate);
}
const cmd = (w: MultiplayerWorld, id: string, c: PlayerCommand) => applyPlayerCommand(w, id, c);
const town = (w: MultiplayerWorld, id: string) => humanTown(w, id)!;
const reports = (w: MultiplayerWorld, id: string): ScoutReport[] => projectStateForPlayer(w, id).reports.filter(isScoutReport);

function send(w: MultiplayerWorld, from: string, targetId: string) {
  // These tests cover scouting reports and privacy; place the scouter in the target's zone.
  const fromTown = town(w, from);
  const target = [...w.state.towns, ...w.state.kingdom!.gates, ...(w.state.landmarks ?? [])].find((x) => x.id === targetId);
  if (target && zoneAt(fromTown.x, fromTown.y) !== zoneAt(target.x, target.y)) {
    fromTown.x = target.x; fromTown.y = target.y + 250;
    if (zoneAt(fromTown.x, fromTown.y) !== zoneAt(target.x, target.y)) fromTown.y = target.y;
  }
  const res = cmd(w, from, { type: 'send_scout', targetId });
  expect(res).toEqual({ ok: true });
  return w.state.marches.filter((m) => m.owner === w.players[from].ownerKey && m.kind === 'scout' && m.phase === 'outbound').at(-1)!;
}
function arrive(w: MultiplayerWorld) {
  const out = w.state.marches.filter((m) => m.kind === 'scout' && m.phase === 'outbound');
  if (!out.length) return;
  const base = Math.min(...out.map((m) => m.arriveAt));
  for (const m of out) m.arriveAt = w.state.lastTick + 1000 + (m.arriveAt === base ? 0 : 500);

  const end = Math.max(...out.map((m) => m.arriveAt));
  tickMultiplayerWorld(w, (end - w.state.lastTick) / 1000);
  // Returning scouts free march slots.
  for (const m of w.state.marches) if (m.kind === 'scout' && m.phase === 'returning') m.arriveAt = w.state.lastTick + 1;
  tickMultiplayerWorld(w, 0.001);
}
function scout(w: MultiplayerWorld, from: string, targetId: string): ScoutReport {
  send(w, from, targetId);
  arrive(w);
  const r = reports(w, from)[0];
  if (!r) throw new Error('No scout report');
  return r;
}
function ally(w: MultiplayerWorld, ids: string[]) {
  expect(cmd(w, ids[0], { type: 'create_alliance', name: 'Alliance ' + ids.join(''), tag: ids[0].slice(0, 3) })).toEqual({ ok: true });
  const al = w.alliances.find((a) => a.id === w.players[ids[0]].allianceId)!;
  for (const id of ids.slice(1)) expect(cmd(w, id, { type: 'join_alliance', allianceId: al.id })).toEqual({ ok: true });
  return al;
}

describe('multiplayer scouting', () => {
  it('lets a non-first player scout another human and reports that human’s actual defenses only to the scouter', () => {
    const w = realm();
    town(w, 'bob').buildings.watchtower = 25;
    const carol = town(w, 'carol');
    carol.troops = { militia: 321, archer: 87 };
    carol.scouts = 0; // no defending scouts, so survival does not lower the tier
    carol.resources = { food: 4321, wood: 2222, stone: 1111, gold: 999 };
    const cr = w.players.carol;
    for (const h of cr.heroes) h.unlocked = false;
    cr.heroes.find((h) => h.id === 'paladin')!.unlocked = true;
    cr.heroes.find((h) => h.id === 'paladin')!.level = 7;
    cr.alliance!.embassyGarrison.push({ id: 'g1', from: w.state.bots[0].id, troops: { spearman: 40 }, arrivedAt: T0, leavesAt: T0 + 9e9 });
    w.players.dave.alliance!.playerAid.push({ id: 'aid1', ally: cr.ownerKey, targetId: carol.id, targetType: 'town', troops: { archer: 15 } });
    cr.alliance!.rallies.push({
      id: 'y1', targetId: w.players.alice.townId, targetType: 'town', prepMin: 2, startedAt: T0, departsAt: T0 + 9e9,
      troops: {}, heroId: 'warrior', joined: [], handled: [], phase: 'prep', marchId: null,
    });
    w.players.bob.alliance!.rallies.push({
      id: 'y2', targetId: carol.id, targetType: 'town', prepMin: 2, startedAt: T0, departsAt: T0 + 9e9,
      troops: {}, heroId: 'warrior', joined: [], handled: [], phase: 'prep', marchId: null,
    });

    const m = send(w, 'bob', carol.id);
    expect(m.troops).toEqual({});
    expect(m.scouts ?? 0).toBeGreaterThan(0);
    expect(troopCount(town(w, 'bob').troops)).toBe(423);
    expect(w.players.bob.chapters!.counters.scouts).toBe(1);
    expect(chapterState(projectStateForPlayer(w, 'alice')).counters.scouts).toBe(0);

    // Every human, not only the first, sees incoming scouts on the Watchtower.
    const threats = incomingThreats(projectStateForPlayer(w, 'carol'));
    expect(threats).toHaveLength(1);
    expect(threats[0].kind).toBe('scout');
    expect(watchtowerThreatIntel(4, threats[0]).attackerName).toBeNull();
    expect(watchtowerThreatIntel(5, threats[0]).attackerName).toBe('Bob');
    expect(incomingThreats(projectStateForPlayer(w, 'alice'))).toHaveLength(0);

    arrive(w);
    const rs = reports(w, 'bob');
    expect(rs).toHaveLength(1);
    const i = rs[0].scout;
    expect(i.targetId).toBe(carol.id);
    expect(i.holder).toBe('Carol');
    expect(i.tier).toBe(5);
    expect(i.hero).toBe('Lady Aurelia · Lv 7 · defending');
    expect(i.reinforcements).toBe(55);
    expect(i.garrisonTotal).toBe(321 + 87 + 55);
    expect(i.garrison).toEqual(expect.arrayContaining([
      expect.objectContaining({ unit: 'militia', count: 321 }),
      expect.objectContaining({ unit: 'spearman', count: 40 }),
      expect.objectContaining({ unit: 'archer', count: 102 }),
    ]));
    expect(i.activeRallies).toBe(1);
    for (const other of ['alice', 'carol', 'dave']) {
      expect(reports(w, other)).toHaveLength(0);
      expect(JSON.stringify(projectStateForPlayer(w, other).reports)).not.toContain('Lady Aurelia · Lv 7');
    }
    expect(w.state.towns.some((t) => t.owner === 'player')).toBe(false);
  });

  it('notifies a scouted human anonymously below Watchtower Lv 5 and by name from Lv 5', () => {
    const w = realm();
    town(w, 'carol').buildings.watchtower = 4;
    scout(w, 'bob', town(w, 'carol').id);
    let notices = projectStateForPlayer(w, 'carol').reports.filter((r) => r.title === 'Your castle was scouted');
    expect(notices).toHaveLength(1);
    expect(notices[0].lines.join(' ')).toContain('unknown scout');
    expect(JSON.stringify(notices)).not.toContain('Bob');
    expect(JSON.stringify(notices)).not.toContain(w.players.bob.ownerKey);
    expect(unreadReports(projectStateForPlayer(w, 'carol')).some((r) => r.id === notices[0].id)).toBe(true);
    expect(w.players.carol.chapters!.counters.scouts).toBe(0);

    town(w, 'carol').buildings.watchtower = 5;
    scout(w, 'bob', town(w, 'carol').id);
    notices = projectStateForPlayer(w, 'carol').reports.filter((r) => r.title === 'Your castle was scouted');
    expect(notices).toHaveLength(2);
    expect(notices[0].lines.join(' ')).toContain('Bob');
    expect(w.players.alice.reports.some((r) => r.title === 'Your castle was scouted')).toBe(false);
  });

  it('sends only tier-allowed intel and keeps other humans and bot behaviour private', () => {
    const w = realm();
    town(w, 'bob').buildings.watchtower = 1;
    town(w, 'carol').troops = { militia: 777 };
    town(w, 'carol').resources.food = 23456;
    const low = scout(w, 'bob', town(w, 'carol').id);
    for (const k of ['resources', 'garrison', 'garrisonTotal', 'hero', 'reinforcements', 'activeRallies', 'enemyPower']) {
      expect(low.scout).not.toHaveProperty(k);
    }
    // Even unexpected or stale extra fields are stripped before reaching a client.
    const stored = w.players.bob.reports.find(isScoutReport)!;
    stored.scout.resources = { food: 23456, wood: 0, stone: 0, gold: 0 };
    (stored.scout as unknown as Record<string, unknown>).personality = 'secret';
    const view = projectStateForPlayer(w, 'bob');
    const json = JSON.stringify(view);
    expect(json).not.toContain('23456');
    expect(json).not.toContain('"militia":777');
    expect(json).not.toContain('"personality":"secret"');

    const bot = w.state.towns.find((t) => t.owner === w.state.bots[0].id)!;
    town(w, 'bob').buildings.watchtower = 25;
    const br = scout(w, 'bob', bot.id);
    expect(JSON.stringify(br)).not.toMatch(/sleepStart|sleepEnd|personality|nextLoginAt|wakeOnAlert|groggy|online|schedule/i);
  });

  it('blocks scouting allies when sent and turns the scout back if the target becomes an ally in transit', () => {
    const w = realm();
    expect(cmd(w, 'bob', { type: 'send_scout', targetId: town(w, 'bob').id }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'send_scout', targetId: '' }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'send_scout', targetId: 5 }).ok).toBe(false);
    expect(cmd(w, 'bob', { type: 'send_scout', targetId: 'missing' }).ok).toBe(false);

    send(w, 'bob', town(w, 'carol').id);
    ally(w, ['bob', 'carol']);
    arrive(w);
    expect(reports(w, 'bob')).toHaveLength(0);
    expect(w.players.bob.reports[0].title).toContain('without intel');
    expect(w.players.carol.reports.some((r) => r.title === 'Your castle was scouted')).toBe(false);

    expect(cmd(w, 'bob', { type: 'send_scout', targetId: town(w, 'carol').id }).ok).toBe(false);
    expect(cmd(w, 'bob', { type: 'send_march', kind: 'scout', targetId: town(w, 'carol').id, troops: { militia: 5 } }).ok).toBe(false);

    const bot = w.state.towns.find((t) => t.owner === w.state.bots[1].id)!;
    w.players.dave.alliance!.members.push(bot.owner);
    expect(cmd(w, 'dave', { type: 'send_scout', targetId: bot.id }).ok).toBe(false);

    const gate = w.state.kingdom!.gates[0];
    gate.owner = w.players.carol.ownerKey;
    expect(cmd(w, 'bob', { type: 'send_scout', targetId: gate.id }).ok).toBe(false);
  });

  it('returns without intel when the target castle relocates, including across a save and reload', () => {
    const w = realm();
    const carol = town(w, 'carol');
    town(w, 'bob').x = carol.x; town(w, 'bob').y = carol.y;
    const original = { x: carol.x, y: carol.y };
    const m = send(w, 'bob', carol.id);
    let seed = 1;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const spot = findRelocationSpot(w.state, carol.owner, zoneAt(carol.x, carol.y), w.state.lastTick, rng);
    expect(spot).toBeTruthy();
    expect(relocateTown(w.state, carol.owner, spot!.x, spot!.y, w.state.lastTick)).toEqual({ ok: true });
    expect({ x: m.tx, y: m.ty }).toEqual(original);

    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    arrive(restored);
    expect(reports(restored, 'bob')).toHaveLength(0);
    expect(restored.players.bob.reports.some((r) => r.lines.join(' ').includes('relocated'))).toBe(true);
    expect(restored.players.carol.reports.some((r) => r.title === 'Your castle was scouted')).toBe(false);
    expect(town(restored, 'bob').troops.scoutRider).toBe(3);
  });

  it('keeps gate and landmark scouting private and clears it for everyone when ownership changes', () => {
    const w = realm();
    const bot = w.state.bots[0].id;
    const gate = w.state.kingdom!.gates[0];
    const lm = w.state.landmarks!.find((l) => l.id !== 'lm_citadel')!;
    gate.owner = bot; gate.garrison = { militia: 643 };
    lm.owner = bot; lm.garrison = { archer: 541 };

    send(w, 'alice', gate.id);
    send(w, 'bob', gate.id);
    // Simultaneous arrivals must still deliver each lord's own report.
    const [a, b] = w.state.marches.filter((m) => m.kind === 'scout');
    b.arriveAt = a.arriveAt;
    arrive(w);
    expect(reports(w, 'alice')).toHaveLength(1);
    expect(reports(w, 'bob')).toHaveLength(1);
    expect(reports(w, 'carol')).toHaveLength(0);

    scout(w, 'bob', lm.id);
    for (const id of ['alice', 'bob']) expect(projectStateForPlayer(w, id).kingdom!.gates[0].garrison).toEqual({ militia: 643 });
    const carol = projectStateForPlayer(w, 'carol');
    expect(carol.kingdom!.gates[0].scouted).toBe(false);
    expect(carol.kingdom!.gates[0].garrison).toEqual({});
    expect(carol.landmarks!.find((l) => l.id === lm.id)!.scouted).toBe(false);

    // A rival bot captures the landmark while another lord's view may be bound on the server.
    const bot2 = w.state.bots[1].id;
    const botTown = w.state.towns.find((x) => x.owner === bot2)!;
    botTown.x = lm.x; botTown.y = lm.y;
    const capture: March = {
      id: 'test_capture', owner: bot2, kind: 'capture', phase: 'outbound', fromTownId: botTown.id,
      targetId: lm.id, targetType: 'landmark', sx: botTown.x, sy: botTown.y, tx: lm.x, ty: lm.y,
      departAt: w.state.lastTick, arriveAt: w.state.lastTick + 1000, troops: { paladin: 5000 }, heroId: null,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '',
    };
    lm.garrison = { militia: 1 };
    w.state.marches.push(capture);
    tickMultiplayerWorld(w, 1);
    expect(w.state.landmarks!.find((l) => l.id === lm.id)!.owner).toBe(bot2);
    expect(w.players.bob.scouted).not.toContain(lm.id);
    expect(w.players.bob.scouted).toContain(gate.id);

    // The same bot captures the gate, clearing it for every lord.
    botTown.x = gate.x; botTown.y = gate.y;
    gate.owner = null;
    gate.garrison = {};
    w.state.marches.push({ ...structuredClone(capture), id: 'test_capture_gate', phase: 'outbound', targetId: gate.id, targetType: 'gate',
      tx: gate.x, ty: gate.y, departAt: w.state.lastTick, arriveAt: w.state.lastTick + 1000, troops: { paladin: 5000 } });
    tickMultiplayerWorld(w, 1);
    expect(w.state.kingdom!.gates[0].owner).toBe(bot2);
    expect(w.players.alice.scouted).not.toContain(gate.id);
    expect(w.players.bob.scouted).not.toContain(gate.id);
    invalidateHoldingIntel(w.state, gate.id);
    expect(w.players.alice.scouted).not.toContain(gate.id);
    expect(w.players.bob.scouted).not.toContain(gate.id);
    expect(projectStateForPlayer(w, 'alice').kingdom!.gates[0].scouted).toBe(false);
  });

  it('leaves Solo scouting unchanged', () => {
    const s = newGame(T0, 7);
    const p = s.towns.find((t) => t.owner === 'player')!;
    p.troops = { militia: 10 };
    const other = s.towns.find((t) => t.owner !== 'player')!;
    other.x = p.x; other.y = p.y;
    expect(sendScout(s, other.id, T0)).toBeNull();
    const sm = s.marches.find((m) => m.kind === 'scout')!;
    expect(sm.troops).toEqual({});
    expect(sm.scouts ?? 0).toBeGreaterThan(0);
  });
});

describe('sharing scout reports in alliance chat', () => {
  it('shares an immutable server copy with alliance members only and rejects duplicates and forgeries', () => {
    const w = realm();
    town(w, 'bob').buildings.watchtower = 5;
    const r = scout(w, 'bob', town(w, 'dave').id);
    const carols = scout(w, 'carol', town(w, 'dave').id);
    expect(cmd(w, 'bob', { type: 'share_scout_report', reportId: r.id }).ok).toBe(false);

    const al = ally(w, ['bob', 'carol']);
    ally(w, ['alice']);
    expect(cmd(w, 'bob', { type: 'share_scout_report', reportId: carols.id }).ok).toBe(false);
    expect(cmd(w, 'bob', { type: 'share_scout_report', reportId: 'made-up' }).ok).toBe(false);
    const welcome = w.players.bob.reports.find((x) => x.kind === 'info')!;
    expect(cmd(w, 'bob', { type: 'share_scout_report', reportId: welcome.id }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'share_scout_report', reportId: r.id, scout: { tier: 5 } }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'share_scout_report', reportId: r.id })).toEqual({ ok: true, command: { type: 'share_scout_report', reportId: r.id } });

    // A crafted direct command still cannot supply report content.
    const stored = w.players.bob.reports.find(isScoutReport)!;
    stored.scout.hero = 'Hidden hero should not leak';
    const forged = { type: 'share_scout_report', reportId: r.id, intel: { garrisonTotal: 99999 } } as PlayerCommand;
    expect(cmd(w, 'bob', forged)).toEqual({ ok: true });

    const chat = allianceChatFor(w, 'carol');
    const shared = chat.filter((c) => c.scout);
    expect(shared).toHaveLength(1);
    expect(shared[0].scout!.intel).toEqual(r.scout);
    expect(shared[0].scout!.intel.garrison).toBeUndefined();
    expect(shared[0].scout!.intel.hero).toBeUndefined();
    expect(allianceChatFor(w, 'alice').some((c) => c.scout)).toBe(false);
    expect(allianceChatFor(w, 'dave')).toEqual([]);

    stored.scout.targetName = 'Changed later';
    expect(allianceChatFor(w, 'carol').find((c) => c.scout)!.scout!.intel.targetName).toBe('Dave');
    expect(cmd(w, 'bob', { type: 'share_scout_report', reportId: r.id }).ok).toBe(false);

    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(allianceChatFor(restored, 'carol').filter((c) => c.scout)).toHaveLength(1);
    expect(cmd(restored, 'bob', { type: 'share_scout_report', reportId: r.id }).ok).toBe(false);

    expect(cmd(w, 'carol', { type: 'leave_alliance' }).ok).toBe(true);
    expect(allianceChatFor(w, 'carol')).toEqual([]);
    expect(al.chat.filter((c) => c.scout)).toHaveLength(1);
  });

  it('keeps alliance chat and shared reports bounded', () => {
    const w = realm();
    const al = ally(w, ['bob', 'carol']);
    const r = scout(w, 'bob', town(w, 'dave').id);
    for (let n = 0; n < SHARED_SCOUT_REPORT_CAP + 5; n++) {
      const copy = structuredClone(r);
      copy.id = 'share_' + n;
      delete copy.sharedToAlliance;
      w.players.bob.reports.unshift(copy);
      w.players.bob.reports.length = Math.min(80, w.players.bob.reports.length);
      expect(cmd(w, 'bob', { type: 'share_scout_report', reportId: copy.id }).ok).toBe(true);
    }
    expect(al.chat.filter((c) => c.scout)).toHaveLength(SHARED_SCOUT_REPORT_CAP);
    expect(al.chat.find((c) => c.scout)!.scout!.reportId).toBe('share_5');
    for (let n = 0; n < 110; n++) cmd(w, 'carol', { type: 'send_alliance_chat', text: 'message ' + n });
    expect(al.chat).toHaveLength(100);
    // A report whose chat entry aged out still cannot be reposted.
    expect(cmd(w, 'bob', { type: 'share_scout_report', reportId: 'share_24' }).ok).toBe(false);
  });
});
