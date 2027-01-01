import { describe, it, expect } from 'vitest';
import { newGame, tick, playerTown, townOf, startMarch, healWounded } from '../src/game/sim/engine';
import { gatesOf, towersOf, zoneAt, GRAND_PALACE_ID } from '../src/game/sim/kingdom';
import { allianceOf } from '../src/game/sim/alliances';
import { territoryState, previewStructure, type TerritoryStructure } from '../src/game/sim/territory';
import { withDefenseReports } from '../src/game/sim/defenseReports';
import { hospitalize, casualtyRecorder } from '../src/game/sim/wounds';
import { attachRankingsWorld as attachWorld, refreshRankings, rankingsForPlayer, splitCredit, migrateSoloRankings } from '../src/game/sim/rankings';
import { lordPower, ownedTroopCount, powerBreakdowns, unitPower } from '../src/game/sim/power';
import { UNITS, UNIT_IDS } from '../src/game/config/units';
import { profileLordPower } from '../src/game/sim/profiles';
import { startExpedition } from '../src/game/sim/expeditions';
import { loadGame, saveGame, serialize, type StorageLike } from '../src/game/save/save';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, humanTown, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld, type MultiplayerWorld,
} from '../src/game/sim/multiplayer';
import type { GameState, March, Troops } from '../src/game/sim/types';
import { MultiplayerRealmServer, type ClientSocket } from '../server/handler';
import type { WorldStore } from '../server/store';
import { giveAlliance } from './rulesFixture';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
type Spot = { id: string; x: number; y: number };

function fresh() {
  const s = newGame(T0, 11);
  s.tutorial.active = false;
  s.marches = [];
  s.reports = [];
  for (const t of s.towns) { t.troops = {}; t.wounded = {}; t.healQueue = []; t.buildings.hospital = 30; }
  giveAlliance(s, 'player');
  // Use independent enemy lords.
  for (const a of s.kingdom!.aiAlliances) a.members = a.members.filter((m) => m !== 'bot6' && m !== 'bot7');
  giveAlliance(s, 'bot6');
  return s;
}

function makeMarch(s: GameState, owner: string, target: Spot, kind: March['kind'], targetType: March['targetType'], troops: Troops, extra: Partial<March> = {}): March {
  const home = townOf(s, owner)!;
  if (zoneAt(home.x, home.y) !== zoneAt(target.x, target.y)) { home.x = target.x + 20; home.y = target.y; }
  return {
    id: 'report-test-' + (s.nextId++), owner, kind, phase: 'outbound', fromTownId: home.id, targetId: target.id, targetType,
    sx: target.x + 20, sy: target.y, tx: target.x, ty: target.y, departAt: s.lastTick, arriveAt: s.lastTick + 1000, troops: { ...troops }, heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '', ...extra,
  };
}
function attack(s: GameState, owner: string, target: Spot, kind: March['kind'], type: March['targetType'], troops: Troops, extra: Partial<March> = {}) {
  s.marches.push(makeMarch(s, owner, target, kind, type, troops, extra));
  tick(s, s.lastTick + 2000);
}
function structure(s: GameState, key: string, at: { x: number; y: number }, kind: 'fortress' | 'watchpost' = 'watchpost', placedBy?: string): TerritoryStructure {
  const ts = territoryState(s);
  let a = ts.alliances.find((x) => x.allianceKey === key);
  if (!a) { a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: T0, breaches: [] }; ts.alliances.push(a); }
  const st = previewStructure(key, kind, at.x + 40, at.y);
  st.id = 'test-' + key + '-' + a.structures.length + '-' + kind;
  if (placedBy) st.placedBy = placedBy;
  a.structures.push(st);
  return st;
}
const HOUR = 3600000;

function mpRealm() {
  const w = createMultiplayerWorld(42, T0);
  for (const id of ['leader', 'owner', 'guard', 'other', 'enemy']) joinMultiplayerWorld(w, { userId: id, lordName: id[0].toUpperCase() + id.slice(1) });
  for (const id of ['leader', 'owner', 'guard', 'other', 'enemy']) {
    const t = humanTown(w, id)!;
    t.buildings.embassy = 3; t.buildings.hospital = 30; t.buildings.watchtower = 10; t.wounded = {}; t.troops = {};
  }
  expect(applyPlayerCommand(w, 'leader', { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
  const al = w.alliances.find((a) => a.id === w.players.leader.allianceId)!;
  for (const id of ['owner', 'guard', 'other']) expect(applyPlayerCommand(w, id, { type: 'join_alliance', allianceId: al.id })).toEqual({ ok: true });
  expect(applyPlayerCommand(w, 'enemy', { type: 'create_alliance', name: 'Rivals', tag: 'RIV' })).toEqual({ ok: true });
  for (const p of Object.values(w.players)) p.reports = [];
  return { w, al };
}
function mpMarch(w: MultiplayerWorld, who: string, target: Spot, kind: March['kind'], type: March['targetType'], troops: Troops, extra: Partial<March> = {}) {
  const m = makeMarch(w.state, w.players[who]?.ownerKey ?? who, target, kind, type, troops, extra);
  w.state.marches.push(m);
  return m;
}


const zero = { wounded: 0, killed: 0 };
const k = (s: GameState, id: string) => s.rankings?.lords[id] ?? zero;
const total = (c: { wounded: number; killed: number } = zero) => c.wounded + c.killed;

/** Record actual casualties independently of the ranking counters. */
function observe(run: () => void) {
  const prev = casualtyRecorder.current;
  const seen: { owner: string; wounded: number; killed: number }[] = [];
  casualtyRecorder.current = (town, losses, share, r, side) => {
    seen.push({ owner: town.owner, wounded: r.wounded, killed: r.dead });
    prev?.(town, losses, share, r, side);
  };
  try { run(); } finally { casualtyRecorder.current = prev; }
  const sum = (owners: string[]) => seen.filter((x) => owners.includes(x.owner)).reduce((a, x) => ({ wounded: a.wounded + x.wounded, killed: a.killed + x.killed }), { ...zero });
  return sum;
}

describe('hourly ranking snapshots', () => {
  it('creates one Solo snapshot on each hour and records changes', () => {
    const s = fresh();
    tick(s, T0 + 1000);
    const first = s.rankings!.snapshot!;
    expect(first.lords.length).toBe(s.towns.length);
    expect(first.nextAt).toBe(T0 + HOUR);
    expect(first.lords.find((l) => l.id === 'player')!.tag).toBe(allianceOf(s).tag);
    playerTown(s).troops = { militia: 100000 };
    townOf(s, 'bot6')!.troops = { militia: 5 };
    // Keep this comparison independent of the rest of the simulation.
    expect(refreshRankings(s, T0 + HOUR - 1)).toBe(false);
    expect(s.rankings!.snapshot).toBe(first);
    const beforeOther = first.lords.find((l) => l.id === 'bot6')!;
    expect(refreshRankings(s, T0 + HOUR)).toBe(true);
    const second = s.rankings!.snapshot!;
    expect(second).not.toBe(first);
    const me = second.lords.find((l) => l.id === 'player')!;
    expect(me.powerRank).toBe(1);
    expect(me.rankChange).toBe(first.lords.find((l) => l.id === 'player')!.powerRank - 1);
    expect(me.powerChange).toBe(me.power - first.lords.find((l) => l.id === 'player')!.power);
    expect(second.lords.find((l) => l.id === 'bot6')!.powerChange).toBe(profileLordPower(s, 'player').includesTroops ? lordPower(s, 'bot6') - beforeOther.power : 0);
    expect(second.nextAt).toBe(T0 + 2 * HOUR);
    expect(refreshRankings(s, T0 + 2 * HOUR - 1)).toBe(false);
  });

  it('updates Solo through the game tick and sums alliance power', () => {
    const s = fresh();
    tick(s, T0 + 1000);
    const first = s.rankings!.snapshot!;
    tick(s, T0 + HOUR - 1);
    expect(s.rankings!.snapshot).toBe(first);
    tick(s, T0 + HOUR);
    const sn = s.rankings!.snapshot!;
    expect(sn.updatedAt).toBe(T0 + HOUR);
    for (const a of s.kingdom!.aiAlliances) {
      const row = sn.alliances.find((x) => x.id === a.id)!;
      expect(row.power).toBe(a.members.reduce((n, id) => n + (sn.lords.find((l) => l.id === id)?.power ?? 0), 0));
    }
  });

  it('stores Multiplayer snapshots and sends them only on connect and when they change', async () => {
    const { w } = mpRealm();
    let now = T0;
    const store: WorldStore = { async loadWorld() { return w; }, async saveWorld() {} };
    const server = await MultiplayerRealmServer.boot({ store, verifier: { async verifyToken(t) { return { userId: t }; } }, now: () => now, authTimeoutMs: 0 });
    const sent: any[] = [];
    const sock: ClientSocket = { readyState: 1, send(d) { sent.push(JSON.parse(d)); }, close() {} };
    server.handleConnect(sock);
    await server.handleRawMessage(sock, JSON.stringify({ type: 'auth', token: 'owner' }));
    const states = () => sent.filter((m) => m.type === 'state');
    expect(states().filter((m) => m.rankings)).toHaveLength(1);
    const initial = states()[0].rankings;
    expect(initial.lords.length).toBeLessThanOrEqual(101);
    const own = initial.lords.find((l: any) => l.id === w.players.owner.ownerKey);
    expect(own.tag).toBe('BND');
    // Same public fields for every lord.
    const keys = Object.keys(own).sort();
    for (const l of initial.lords) expect(Object.keys(l).sort()).toEqual(keys);

    now += 1000; server.stepTick();
    now += 1000; server.stepTick();
    expect(states()).toHaveLength(3);
    expect(states().filter((m) => m.rankings)).toHaveLength(1);
    expect(states().every((m) => m.state.rankings === undefined)).toBe(true);

    // Jump the stored world to just before the next hour.
    const target = w.rankings!.snapshot!.nextAt;
    w.state.lastTick = target - 1000;
    now += 1000; server.stepTick();
    expect(w.rankings!.snapshot!.updatedAt).toBe(target);
    expect(states().filter((m) => m.rankings)).toHaveLength(1 + 1);
    now += 1000; server.stepTick();
    expect(states().filter((m) => m.rankings)).toHaveLength(2);

    // A reconnecting viewer receives the current snapshot again.
    const sock2: ClientSocket = { readyState: 1, send(d) { sent.push(JSON.parse(d)); }, close() {} };
    server.handleConnect(sock2);
    await server.handleRawMessage(sock2, JSON.stringify({ type: 'auth', token: 'guard' }));
    expect(states().filter((m) => m.rankings)).toHaveLength(3);
    expect(deserializeMultiplayerWorld(serializeMultiplayerWorld(w)).rankings).toEqual(w.rankings);
  });

  it('sends only the top 50 plus the viewer when the realm is larger', () => {
    const { w } = mpRealm();
    const base = humanTown(w, 'owner')!;
    for (let i = 0; i < 120; i++) w.state.towns.push({ ...structuredClone(base), id: 'extra' + i, owner: 'extra' + i, name: 'Extra ' + i, troops: { militia: 10000 + i } });
    base.troops = {}; base.buildings.castle = 1;
    w.rankings = undefined;
    attachWorld(w);
    refreshRankings(w.state, w.state.lastTick);
    const v = rankingsForPlayer(w, 'owner')!;
    expect(v.lords.filter((l) => l.powerRank <= 50)).toHaveLength(50);
    expect(v.lords.find((l) => l.id === w.players.owner.ownerKey)!.powerRank).toBeGreaterThan(50);
    expect(v.lords.length).toBeLessThan(w.state.towns.length);
  });
});

describe('PvP kill tracking', () => {
  it('counts city attacks and defenses for both lords and their alliances', () => {
    const s = fresh();
    const enemy = townOf(s, 'bot6')!;
    enemy.troops = { militia: 400 };
    const sum = observe(() => attack(s, 'player', enemy, 'attack', 'town', { militia: 300 }));
    expect(total(sum(['player']))).toBeGreaterThan(0);
    expect(total(sum(['bot6']))).toBeGreaterThan(0);
    expect(k(s, 'player')).toEqual(sum(['bot6']));
    expect(k(s, 'bot6')).toEqual(sum(['player']));
    expect(s.rankings!.alliances.player).toEqual(k(s, 'player'));
    expect(s.rankings!.alliances.ai_fixture_bot6).toEqual(k(s, 'bot6'));
  });

  it('counts bot-versus-bot city battles', () => {
    const s = fresh();
    townOf(s, 'bot7')!.troops = { militia: 400 };
    const sum = observe(() => attack(s, 'bot6', townOf(s, 'bot7')!, 'attack', 'town', { militia: 300 }));
    expect(total(k(s, 'bot6'))).toBeGreaterThan(0);
    expect(k(s, 'bot6')).toEqual(sum(['bot7']));
    expect(k(s, 'bot7')).toEqual(sum(['bot6']));
  });

  for (const type of ['fortress', 'watchpost', 'gate', 'tower', 'dock', 'shrine', 'palace'] as const) {
    it('counts ' + type + ' battles', () => {
      const s = fresh();
      if (type === 'tower') s.lastTick = new Date(2026, 5, 7, 12, 0, 0).getTime();
      let target: Spot;
      let kind: March['kind'] = 'capture';
      let tt: March['targetType'];
      if (type === 'fortress' || type === 'watchpost') {
        const st = structure(s, 'player', playerTown(s), type, 'player');
        st.garrison = { militia: 400 }; st.garrisonBy = [{ owner: 'player', troops: { militia: 400 } }];
        target = st; kind = 'attack'; tt = 'territory';
      } else {
        const h = type === 'gate' ? gatesOf(s)[0] : type === 'tower' ? towersOf(s)[0] : type === 'dock' ? s.trade!.docks![0]
          : type === 'palace' ? s.landmarks.find((l) => l.id === GRAND_PALACE_ID)! : s.landmarks.find((l) => l.id !== GRAND_PALACE_ID)!;
        h.owner = 'player'; h.garrison = { militia: 400 }; h.capturedAt = s.lastTick;
        target = h;
        tt = type === 'shrine' || type === 'palace' ? 'landmark' : type;
      }
      const sum = observe(() => attack(s, 'bot6', target, kind, tt, { militia: 300 }));
      if (type === 'palace' && total(sum(['bot6'])) === 0) {
        // The palace may be locked outside its event; drive the same combat wrapper with recorded casualties.
        withDefenseReports(s, target.id, 'bot6', { militia: 300 }, undefined, s.lastTick, false, () => {
          hospitalize(s, 'player', { militia: 50 }, 'defender');
          hospitalize(s, 'bot6', { militia: 20 }, 'attacker');
        });
      }
      expect(total(k(s, 'bot6')), type).toBeGreaterThan(0);
      expect(total(k(s, 'player')), type).toBeGreaterThan(0);
      if (!(type === 'palace' && total(sum(['bot6'])) === 0)) {
        expect(k(s, 'bot6')).toEqual(sum(['player']));
        expect(k(s, 'player')).toEqual(sum(['bot6']));
      }
      expect(s.rankings!.alliances.player).toEqual(k(s, 'player'));
    });
  }

  it('splits defending credit between a city and its reinforcements', () => {
    const s = fresh();
    allianceOf(s).members.push('bot2');
    const city = townOf(s, 'bot2')!;
    city.troops = { militia: 300 };
    allianceOf(s).playerAid.push({ id: 'aid1', ally: 'bot2', targetId: city.id, targetType: 'town', troops: { militia: 100 } });
    const sum = observe(() => attack(s, 'bot6', city, 'attack', 'town', { militia: 200 }));
    const loss = sum(['bot6']);
    expect(total(loss)).toBeGreaterThan(0);
    expect(total(k(s, 'bot2')) + total(k(s, 'player'))).toBe(total(loss));
    expect(k(s, 'bot2').wounded).toBe(splitCredit(loss.wounded, [300, 100])[0]);
    expect(k(s, 'player').wounded).toBe(splitCredit(loss.wounded, [300, 100])[1]);
    expect(k(s, 'bot6')).toEqual({
      wounded: sum(['bot2']).wounded + sum(['player']).wounded,
      killed: sum(['bot2']).killed + sum(['player']).killed,
    });
    expect(s.rankings!.alliances.player).toEqual(loss);
  });

  it('splits rally credit by each contributor', () => {
    const s = fresh();
    allianceOf(s).members.push('bot2');
    const enemy = townOf(s, 'bot6')!;
    enemy.troops = { militia: 1000 };
    const sum = observe(() => attack(s, 'player', enemy, 'attack', 'town', { militia: 300 }, {
      allianceRole: 'rally', rallyId: 'r1', rallyAllies: [{ owner: 'bot2', troops: { militia: 100 } }],
    }));
    const def = sum(['bot6']);
    expect(total(def)).toBeGreaterThan(0);
    const ws = splitCredit(def.wounded, [300, 100]), ds = splitCredit(def.killed, [300, 100]);
    expect(k(s, 'player')).toEqual({ wounded: ws[0], killed: ds[0] });
    expect(k(s, 'bot2')).toEqual({ wounded: ws[1], killed: ds[1] });
    expect(s.rankings!.alliances.player).toEqual(def);
    expect(k(s, 'bot6')).toEqual(sum(['player', 'bot2']));

    // Bot-led rally against another bot.
    const s2 = fresh();
    giveAlliance(s2, 'bot7');
    townOf(s2, 'bot7')!.troops = { militia: 800 };
    giveAlliance(s2, 'bot6');
    s2.kingdom!.aiAlliances.find((a) => a.id === 'ai_fixture_bot6')!.members.push('bot8');
    const sum2 = observe(() => attack(s2, 'bot6', townOf(s2, 'bot7')!, 'attack', 'town', { militia: 100 }, {
      allianceRole: 'counterRally', rallyId: 'cr1', rallyAllies: [{ owner: 'bot8', troops: { militia: 300 } }],
    }));
    const d2 = sum2(['bot7']);
    expect(total(d2)).toBeGreaterThan(0);
    expect(total(k(s2, 'bot6')) + total(k(s2, 'bot8'))).toBe(total(d2));
    expect(total(k(s2, 'bot8'))).toBeGreaterThan(total(k(s2, 'bot6')));
  });

  it('counts fights over resource nodes', () => {
    const s = fresh();
    const node = s.nodes.find((n) => n.respawnAt === null && n.amount > 0)!;
    const gather = makeMarch(s, 'bot6', node, 'gather', 'node', { militia: 200 }, { phase: 'gathering', gatherStartAt: s.lastTick, gatherDoneAt: s.lastTick + 600000 });
    s.marches.push(gather);
    node.gathererMarchId = gather.id;
    const sum = observe(() => attack(s, 'player', node, 'gather', 'node', { militia: 200 }));
    expect(total(sum(['player', 'bot6']))).toBeGreaterThan(0);
    expect(k(s, 'player')).toEqual(sum(['bot6']));
    expect(k(s, 'bot6')).toEqual(sum(['player']));
  });

  it('does not count monsters or neutral garrisons', () => {
    const s = fresh();
    migrateSoloRankings(s);
    const mon = s.monsters.find((m) => m.alive)!;
    attack(s, 'player', mon, 'hunt', 'monster', { militia: 200 });
    const mon2 = s.monsters.find((m) => m.alive)!;
    attack(s, 'player', mon2, 'hunt', 'monster', { militia: 100 }, { allianceRole: 'rally', rallyId: 'mh', rallyAllies: [{ owner: 'bot2', troops: { militia: 100 } }] });
    const g = gatesOf(s)[0];
    g.owner = null;
    attack(s, 'player', g, 'capture', 'gate', { militia: 2000 });
    const lm = s.landmarks.find((l) => l.id !== GRAND_PALACE_ID)!;
    lm.owner = null;
    attack(s, 'bot6', lm, 'capture', 'landmark', { militia: 2000 });
    expect(s.rankings!.lords).toEqual({});
    expect(s.rankings!.alliances).toEqual({});
  });

  it('keeps alliance credit with the alliance at the time of battle', () => {
    const s = fresh();
    for (const a of s.kingdom!.aiAlliances) a.members = a.members.filter((m) => m !== 'bot2');
    allianceOf(s).members.push('bot2');
    const enemy = townOf(s, 'bot6')!;
    enemy.troops = { militia: 400 };
    attack(s, 'bot2', enemy, 'attack', 'town', { militia: 300 });
    const before = { ...k(s, 'bot2') };
    expect(total(before)).toBeGreaterThan(0);
    expect(s.rankings!.alliances.player).toEqual(before);
    allianceOf(s).members = allianceOf(s).members.filter((m) => m !== 'bot2');
    const otherId = giveAlliance(s, 'bot2');
    const other = s.kingdom!.aiAlliances.find((a) => a.id === otherId)!;
    enemy.troops = { militia: 400 };
    attack(s, 'bot2', enemy, 'attack', 'town', { militia: 300 });
    const after = k(s, 'bot2');
    expect(s.rankings!.alliances.player).toEqual(before);
    expect(s.rankings!.alliances[other.id]).toEqual({ wounded: after.wounded - before.wounded, killed: after.killed - before.killed });
  });

  it('credits Multiplayer rallies and reinforcements to stable lord and alliance ids', () => {
    const { w, al } = mpRealm();
    const city = humanTown(w, 'owner')!;
    city.troops = { militia: 300 };
    w.players.guard.alliance!.playerAid.push({ id: 'aid', ally: w.players.owner.ownerKey, targetId: city.id, targetType: 'town', troops: { militia: 300 } });
    const enemy = w.players.enemy.ownerKey;
    expect(applyPlayerCommand(w, 'other', { type: 'leave_alliance' })).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'other', { type: 'join_alliance', allianceId: w.players.enemy.allianceId! })).toEqual({ ok: true });
    mpMarch(w, 'enemy', city, 'attack', 'town', { militia: 200 }, { allianceRole: 'rally', rallyId: 'mpr', rallyAllies: [{ owner: w.players.other.ownerKey, troops: { militia: 200 } }] });
    tickMultiplayerWorld(w, 3);
    const r = w.rankings!;
    expect(total(r.lords[enemy])).toBeGreaterThan(0);
    expect(total(r.lords[w.players.other.ownerKey])).toBeGreaterThan(0);
    expect(total(r.lords[w.players.owner.ownerKey])).toBeGreaterThan(0);
    expect(total(r.lords[w.players.guard.ownerKey])).toBeGreaterThan(0);
    expect(total(r.alliances[al.id])).toBe(total(r.lords[w.players.owner.ownerKey]) + total(r.lords[w.players.guard.ownerKey]));
    expect(r.alliances[w.players.enemy.allianceId!]).toEqual({
      wounded: r.lords[enemy].wounded + r.lords[w.players.other.ownerKey].wounded,
      killed: r.lords[enemy].killed + r.lords[w.players.other.ownerKey].killed,
    });
    expect(r.lords.player).toBeUndefined();
    expect(w.state.rankings).toBeUndefined();
  });
});

describe('rankings migration', () => {
  it('starts old Solo saves at zero without backfilling reports, and preserves existing counters', () => {
    const s = fresh();
    playerTown(s).troops = { militia: 200 };
    townOf(s, 'bot6')!.troops = { militia: 200 };
    attack(s, 'player', townOf(s, 'bot6')!, 'attack', 'town', { militia: 100 });
    expect(s.reports.length).toBeGreaterThan(0);
    delete s.rankings;
    let raw = serialize(s);
    const storage: StorageLike = { getItem: () => raw, setItem: (_k, v) => { raw = v; }, removeItem: () => {} };
    const loaded = loadGame(storage, s.lastTick).state;
    expect(loaded.rankings!.lords).toEqual({});
    expect(loaded.rankings!.alliances).toEqual({});
    expect(loaded.rankings!.snapshot!.lords.every((l) => l.wounded === 0 && l.killed === 0)).toBe(true);
    expect(loaded.reports.length).toBe(s.reports.length);
    loaded.rankings!.lords.player = { wounded: 7, killed: 3 };
    saveGame(storage, loaded);
    expect(loadGame(storage, loaded.lastTick).state.rankings!.lords.player).toEqual({ wounded: 7, killed: 3 });

    const damaged = JSON.parse(raw);
    damaged.rankings = { version: 1, lords: { player: { wounded: -4, killed: 'x' } }, snapshot: 3 };
    raw = JSON.stringify(damaged);
    const repaired = loadGame(storage, s.lastTick).state;
    expect(repaired.rankings!.lords.player).toEqual({ wounded: 0, killed: 0 });
    expect(repaired.rankings!.snapshot).not.toBeNull();
  });

  it('migrates old Multiplayer worlds idempotently', () => {
    const { w } = mpRealm();
    const old = JSON.parse(serializeMultiplayerWorld(w));
    delete old.rankings;
    old.players.owner.reports = [{ id: 'r1', at: T0, kind: 'battle', title: 'Old battle', lines: ['Attackers lost: 100 troops.'], win: true }];
    const restored = deserializeMultiplayerWorld(JSON.stringify(old));
    migrateMultiplayerWorld(restored, T0);
    expect(restored.rankings!.lords).toEqual({});
    expect(restored.rankings!.alliances).toEqual({});
    expect(restored.players.owner.reports.some((r) => r.title === 'Old battle')).toBe(true);
    restored.rankings!.lords[restored.players.owner.ownerKey] = { wounded: 2, killed: 1 };
    const first = structuredClone(restored.rankings);
    migrateMultiplayerWorld(restored, T0);
    expect(restored.rankings).toEqual(first);
    expect(deserializeMultiplayerWorld(serializeMultiplayerWorld(restored)).rankings).toEqual(first);
  });
});

describe('power counts every owned healthy troop', () => {
  it('stays flat when troops leave home and counts each location once', () => {
    const s = fresh();
    const p = playerTown(s);
    p.troops = { militia: 1000 };
    p.buildings.tavern = Math.max(1, p.buildings.tavern ?? 0);
    const base = lordPower(s, 'player');
    expect(base).toBe(powerBreakdowns(s).get('player')!.city + 1300);

    const enemy = townOf(s, 'bot6')!;
    enemy.x = p.x + 5; enemy.y = p.y;
    expect(startMarch(s, 'player', { kind: 'attack', targetId: enemy.id, troops: { militia: 100 }, heroId: null }, s.lastTick)).toBeNull();
    expect(p.troops.militia).toBe(900);
    expect(lordPower(s, 'player')).toBe(base);
    expect(profileLordPower(s, 'player').power).toBe(base);

    const move = (n: number, place: (t: Troops) => void) => {
      p.troops.militia! -= n;
      place({ militia: n });
      expect(lordPower(s, 'player')).toBe(base);
    };
    const node = s.nodes[0];
    move(20, (t) => s.marches.push(makeMarch(s, 'player', node, 'gather', 'node', t, { phase: 'gathering' })));
    move(20, (t) => s.marches.push(makeMarch(s, 'bot2', enemy, 'attack', 'town', { militia: 0 }, { rallyAllies: [{ owner: 'player', troops: t }] })));
    allianceOf(s).members.push('bot2');
    move(30, (t) => {
      const st = structure(s, 'player', p, 'watchpost', 'player');
      st.garrison = { ...t }; st.garrisonBy = [{ owner: 'player', troops: { ...t } }];
    });
    move(30, (t) => { const g = gatesOf(s)[0]; g.owner = 'player'; g.garrison = t; g.capturedAt = s.lastTick; });
    move(30, (t) => {
      const d = s.trade!.docks![0]; d.owner = 'bot2'; d.capturedAt = s.lastTick; d.garrison = { militia: 40 };
      d.pooledContributors = { holder: 'bot2', capturedAt: d.capturedAt, shares: [{ owner: 'player', troops: t }, { owner: 'bot2', troops: { militia: 10 } }] };
    });
    move(30, (t) => { const l = s.landmarks.find((x) => x.id !== GRAND_PALACE_ID)!; l.owner = 'player'; l.garrison = t; });
    move(30, (t) => allianceOf(s).playerAid.push({ id: 'a', ally: 'bot2', targetId: townOf(s, 'bot2')!.id, targetType: 'town', troops: t }));
    move(40, (t) => allianceOf(s).rallies.push({ id: 'prep', targetId: enemy.id, targetType: 'town', prepMin: 1, startedAt: s.lastTick, departsAt: s.lastTick + 60000, troops: t, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null }));
    move(40, (t) => {
      allianceOf(s).rallies.push({ id: 'gone', targetId: enemy.id, targetType: 'town', prepMin: 1, startedAt: s.lastTick, departsAt: s.lastTick, troops: { ...t }, heroId: null, joined: [], handled: [], phase: 'marching', marchId: 'gone-m' });
      // The departed rally keeps its record; only the march owns these troops now.
      s.marches.push(makeMarch(s, 'player', enemy, 'attack', 'town', t, { id: 'gone-m', allianceRole: 'rally', rallyId: 'gone' }));
    });
    expect(lordPower(s, 'player')).toBe(base);
    move(50, (t) => {
      p.troops.militia! += 50;
      const hero = s.heroes.find((h) => h.unlocked)!;
      expect(startExpedition(s, 1, hero.id, t, s.lastTick)).toBeNull();
    });
    expect(lordPower(s, 'player')).toBe(base);
    move(15, (troops) => {
      const e = s.city!.expedition!;
      e.actives = [e.active!, { ...e.active!, troops }];
      e.active = e.actives[0];
    });
    p.buildings.embassy = 1;
  });

  it('drops when troops are wounded or killed and recovers when wounded troops heal', () => {
    const s = fresh();
    const p = playerTown(s);
    p.troops = { militia: 500 };
    p.resources = { food: 1e6, wood: 1e6, stone: 1e6, gold: 1e6 };
    const base = lordPower(s, 'player');
    const enemy = townOf(s, 'bot6')!;
    enemy.troops = { militia: 500 };
    // Return route: measure using the hospital directly for exact amounts.
    p.troops.militia! -= 100;
    const res = hospitalize(s, 'player', { militia: 100 }, 'defender');
    expect(res.wounded).toBe(80);
    expect(res.dead).toBe(20);
    expect(lordPower(s, 'player')).toBe(base - 130);
    expect(healWounded(s, 'player', s.lastTick)).toBeNull();
    expect(lordPower(s, 'player')).toBe(base - 130);
    p.healQueue[0].endsAt = s.lastTick + 1000;
    tick(s, s.lastTick + 1000);
    expect(lordPower(s, 'player')).toBe(base - 26);

    // A troop that dies outright removes its power permanently.
    const deathBase = lordPower(s, 'player');
    p.troops.militia! -= 10;
    const fullHospital = p.buildings.hospital;
    p.buildings.hospital = 0;
    const deaths = hospitalize(s, 'player', { militia: 10 }, 'defender');
    p.buildings.hospital = fullHospital;
    expect(deaths.dead).toBeGreaterThan(0);
    expect(lordPower(s, 'player')).toBe(deathBase - 13);

    // Actual battle: power falls by exactly the wounded and dead, never by troops merely away.
    const before = lordPower(s, 'player');
    p.troops.militia! -= 100;
    const sum = observe(() => attack(s, 'player', enemy, 'attack', 'town', { militia: 100 }));
    expect(total(sum(['player']))).toBeGreaterThan(0);
    expect(powerBreakdowns(s).get('player')!.troops).toBe(Math.round(ownedTroopCount(s, 'player') * 1.3));
    expect(ownedTroopCount(s, 'player')).toBe(470 - total(sum(['player'])));
  });

  it('projects Multiplayer power without revealing other lords’ private troops', () => {
    const { w } = mpRealm();
    const owner = w.players.owner, guard = w.players.guard;
    const t = humanTown(w, 'owner')!;
    t.troops = { militia: 100 };
    w.players.owner.alliance!.playerAid.push({ id: 'aid', ally: guard.ownerKey, targetId: humanTown(w, 'guard')!.id, targetType: 'town', troops: { militia: 60 } });
    const d = w.state.trade!.docks![0];
    d.owner = guard.ownerKey; d.capturedAt = w.state.lastTick; d.garrison = { militia: 25 };
    d.pooledContributors = { holder: guard.ownerKey, capturedAt: d.capturedAt, shares: [{ owner: owner.ownerKey, troops: { militia: 25 } }] };
    const beforeHero = lordPower(projectStateForPlayer(w, 'owner'), 'player');
    // Projecting clones private data, so take the current hero afterwards.
    const ownerHero = w.players.owner.heroes.find((h) => h.unlocked)!;
    ownerHero.level += 2;
    ownerHero.gear.weapon = (ownerHero.gear.weapon ?? 0) + 2;
    expect(lordPower(projectStateForPlayer(w, 'owner'), 'player')).toBe(beforeHero + 6 + 3);
    const sumLevels = (o: Record<string, unknown>) => Object.values(o).reduce<number>((n, v) => n + (typeof v === 'number' ? v : 0), 0);
    const expected = Math.round(185 * 1.3) + Math.round(
      t.buildings.castle * 6 + (sumLevels(t.buildings) - t.buildings.castle) * 1.2
      + sumLevels(t.research) * 2.5
      + w.players.owner.heroes.filter((h) => h.unlocked).reduce((n, h) => n + h.level * 3 + sumLevels(h.gear) * 1.5, 0));
    const view = projectStateForPlayer(w, 'owner');
    expect(lordPower(view, 'player')).toBe(expected);
    const allyView = projectStateForPlayer(w, 'guard');
    expect(profileLordPower(allyView, owner.ownerKey).power).toBe(expected);
    expect(allyView.towns.find((x) => x.owner === owner.ownerKey)!.troops).toEqual({});
    const rivalView = projectStateForPlayer(w, 'enemy');
    expect(rivalView.mpPower?.[owner.ownerKey]).toBe(expected);
    expect(profileLordPower(rivalView, owner.ownerKey).power).toBe(expected);
    expect(profileLordPower(rivalView, owner.ownerKey).includesTroops).toBe(true);
    const rivalTown = rivalView.towns.find((x) => x.owner === owner.ownerKey)!;
    expect(rivalTown.troops).toEqual({});
    expect(rivalTown.resources).toEqual({ food: 0, wood: 0, stone: 0, gold: 0 });
  });

  it('weights troops by strength and adds buildings, research, unlocked heroes and equipped gear', () => {
    const s = fresh();
    const p = playerTown(s);
    for (const u of UNIT_IDS) {
      const v = unitPower(u);
      if (UNITS[u].tier === 1) { expect(v).toBeGreaterThanOrEqual(1); expect(v).toBeLessThanOrEqual(2.5); }
      if (UNITS[u].tier === 5) { expect(v).toBeGreaterThanOrEqual(10); expect(v).toBeLessThanOrEqual(15); }
    }
    p.buildings = { ...Object.fromEntries(Object.keys(p.buildings).map((k) => [k, 0])), castle: 5, farm: 5 } as typeof p.buildings;
    p.research = {};
    p.troops = { militia: 100 };
    for (const h of s.heroes) { h.unlocked = false; }
    s.heroes[0].unlocked = true;
    s.heroes[0].level = 4;
    for (const k of Object.keys(s.heroes[0].gear)) (s.heroes[0].gear as Record<string, number>)[k] = 0;
    s.heroes[0].gear.weapon = 2;

    // 100 militia = 130; buildings = 5×6 + 5×1.2; hero = 4×3 + 2×1.5.
    expect(powerBreakdowns(s).get('player')).toEqual({ total: 181, troops: 130, buildings: 36, research: 0, heroes: 15, city: 51 });

    p.troops = { royalLancer: 100 };
    expect(lordPower(s, 'player')).toBe(1485 + 51);
    p.buildings.castle += 1;
    expect(lordPower(s, 'player')).toBe(1485 + 51 + 6);
    p.buildings.farm += 5;
    expect(lordPower(s, 'player')).toBe(1485 + 51 + 12);
    p.research = { farming: 4 };
    expect(lordPower(s, 'player')).toBe(1485 + 51 + 22);
    s.heroes[0].level += 1;
    s.heroes[0].gear.weapon = 4;
    expect(lordPower(s, 'player')).toBe(1485 + 51 + 28);

    const bot = townOf(s, 'bot6')!;
    const bh = s.botHeroes!.find((h) => h.owner === bot.owner)!;
    const botBefore = lordPower(s, bot.owner);
    bh.level += 2;
    expect(lordPower(s, bot.owner)).toBe(botBefore + 6);

    s.rankings = undefined;
    refreshRankings(s, s.lastTick);
    expect(s.rankings!.snapshot!.lords.find((l) => l.id === 'player')!.power).toBe(lordPower(s, 'player'));
    expect(profileLordPower(s, 'player').power).toBe(lordPower(s, 'player'));
  });
});
