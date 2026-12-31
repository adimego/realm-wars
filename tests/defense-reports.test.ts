import { newGame, tick, playerTown, townOf } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { gatesOf, zoneAt, GRAND_PALACE_ID } from '../src/game/sim/kingdom';
import { allianceOf } from '../src/game/sim/alliances';
import { territoryState, previewStructure, reinforceStructure, resolveStructureAttack, type TerritoryStructure } from '../src/game/sim/territory';
import { resolveScoutArrival } from '../src/game/sim/scout';
import { pooledShares } from '../src/game/sim/defenseReports';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, humanTown, projectStateForPlayer, type MultiplayerWorld,
} from '../src/game/sim/multiplayer';
import type { GameState, March, Report, Troops } from '../src/game/sim/types';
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
const defenses = (reports: Report[]) => reports.filter((r) => r.kind === 'battle' && (r.title.startsWith('Defense of ') || r.title.startsWith('Your reinforcements defended ')));
function personal(r: Report): [number, number, number] {
  const l = r.lines.find((x) => x.startsWith('Your troops:'))!;
  const m = l.match(/Your troops: ([\d,]+) sent · ([\d,]+) wounded · ([\d,]+) dead/);
  expect(m, l).toBeTruthy();
  return m!.slice(1, 4).map((x) => Number(x.replace(/,/g, ''))) as [number, number, number];
}
function expectFull(r: Report | undefined, sent: number) {
  expect(r).toBeTruthy();
  expect(r!.battleDetail).toBeTruthy();
  const text = r!.lines.join('\n');
  expect(text).toContain('Attacker: ');
  expect(text).toContain('Location: ');
  expect(text).toContain('Outcome: ');
  expect(text).toContain('Defenders: ');
  expect(text).toContain('Attackers lost: ');
  const [n, w, d] = personal(r!);
  expect(n).toBe(sent);
  expect(w).toBe(Math.round((w + d) * 0.8));
  expect(w + d).toBeGreaterThan(0);
  const rows = r!.battleDetail!.defenderCasualties;
  const total = rows.reduce((n, c) => n + c.sent, 0);
  expect(total).toBeGreaterThanOrEqual(sent);
  expect(r!.lines.find((l) => l.startsWith('Defenders: '))).toContain('Defenders: ' + total.toLocaleString('en-US') + ' sent');
}

describe('Solo defense reports', () => {
  for (const kind of ['fortress', 'watchpost'] as const) {
    it(kind + ': reports a defense to the garrison and states whether the structure is burning', () => {
      const s = fresh();
      const st = structure(s, 'player', playerTown(s), kind, 'player');
      expect(reinforceStructure(s, 'player', st.id, { militia: 300 }, s.lastTick)).toBeNull();
      attack(s, 'bot6', st, 'attack', 'territory', { militia: 100 });
      expect(defenses(s.reports)).toHaveLength(1);
      const r = defenses(s.reports)[0];
      expectFull(r, 300);
      expect(r.win).toBe(true);
      expect(r.title).toContain(kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost');
      expect(r.lines.join('\n')).toContain('still stands');

      s.reports = [];
      attack(s, 'bot6', st, 'attack', 'territory', { militia: 5000 });
      expect(defenses(s.reports)).toHaveLength(1);
      expect(defenses(s.reports)[0].win).toBe(false);
      expect(defenses(s.reports)[0].lines.join('\n')).toContain('is burning');
    });
  }

  it('reports later when a burning Watchpost burns down', () => {
    const s = fresh();
    const st = structure(s, 'player', playerTown(s));
    reinforceStructure(s, 'player', st.id, { militia: 100 }, s.lastTick);
    resolveStructureAttack(s, 'bot6', st.id, { militia: 5000 }, s.lastTick);
    st.burnEndsAt = s.lastTick + 1000;
    tick(s, s.lastTick + 2000);
    expect(defenses(s.reports)[0].lines.join('\n')).toContain('burned down and was lost');
    expect(s.reports.some((r) => r.title === 'Frontier Watchpost burned down' && r.lines.some((l) => l.startsWith('Location:')))).toBe(true);
  });

  for (const type of ['landmark', 'gate', 'dock'] as const) {
    it(type + ': reports a successful defense and a capture', () => {
      const s = fresh();
      const h = type === 'landmark' ? s.landmarks.find((l) => l.id !== GRAND_PALACE_ID)! : type === 'gate' ? gatesOf(s)[0] : s.trade!.docks![0];
      h.owner = 'player'; h.garrison = { militia: 300 }; h.capturedAt = s.lastTick;
      attack(s, 'bot6', h, 'capture', type, { militia: 80 });
      expect(defenses(s.reports)).toHaveLength(1);
      expectFull(defenses(s.reports)[0], 300);
      expect(defenses(s.reports)[0].win).toBe(true);

      s.reports = [];
      const left = h.garrison.militia ?? 0;
      attack(s, 'bot6', h, 'capture', type, { militia: 10000 });
      expect(h.owner).toBe('bot6');
      expect(defenses(s.reports)).toHaveLength(1);
      expectFull(defenses(s.reports)[0], left);
      expect(defenses(s.reports)[0].lines.join('\n')).toContain('The structure was lost');
    });
  }

  it('tracks allied troops stationed at a gate and treats their wounds in their own hospital', () => {
    const s = fresh();
    allianceOf(s).members.push('bot2');
    const g = gatesOf(s)[0];
    g.owner = 'bot2'; g.garrison = { militia: 200 }; g.capturedAt = s.lastTick;
    attack(s, 'player', g, 'capture', 'gate', { militia: 200 });
    expect(pooledShares(s, g).map((p) => p.owner).sort()).toEqual(['bot2', 'player']);
    s.reports = [];
    attack(s, 'bot6', g, 'capture', 'gate', { militia: 100 });
    expect(defenses(s.reports)).toHaveLength(1);
    expectFull(defenses(s.reports)[0], 200);
    expect(playerTown(s).wounded.militia).toBe(personal(defenses(s.reports)[0])[1]);
  });

  it('gives city and landmark reinforcements full reports', () => {
    const s = fresh();
    allianceOf(s).members.push('bot2');
    const city = townOf(s, 'bot2')!;
    city.troops = { militia: 200 };
    allianceOf(s).playerAid.push({ id: 'aid1', ally: 'bot2', targetId: city.id, targetType: 'town', troops: { militia: 100 } });
    attack(s, 'bot6', city, 'attack', 'town', { militia: 100 });
    expect(defenses(s.reports)).toHaveLength(1);
    expectFull(defenses(s.reports)[0], 100);

    const lm = s.landmarks.find((l) => l.id !== GRAND_PALACE_ID)!;
    lm.owner = 'bot2'; lm.garrison = { militia: 200 };
    allianceOf(s).playerAid.push({ id: 'aid2', ally: 'bot2', targetId: lm.id, targetType: 'landmark', troops: { militia: 100 } });
    s.reports = [];
    attack(s, 'bot6', lm, 'capture', 'landmark', { militia: 100 });
    expect(defenses(s.reports)).toHaveLength(1);
    expectFull(defenses(s.reports)[0], 100);
  });

  it('gives rally contributors a report when they join a counter-rally or defend against a rally', () => {
    const s = fresh();
    const enemy = townOf(s, 'bot6')!;
    giveAlliance(s, 'bot7');
    enemy.troops = { militia: 300 };
    attack(s, 'bot7', enemy, 'attack', 'town', { militia: 100 }, { allianceRole: 'counterRally', rallyId: 'cr', rallyAllies: [{ owner: 'player', troops: { militia: 100 } }] });
    const rr = s.reports.filter((r) => r.title.startsWith('Rally Victory:') || r.title.startsWith('Rally Defeat:'));
    expect(rr).toHaveLength(1);
    expect(personal(rr[0])[0]).toBe(100);

    const st = structure(s, 'player', playerTown(s));
    reinforceStructure(s, 'player', st.id, { militia: 300 }, s.lastTick);
    s.reports = [];
    attack(s, 'bot6', st, 'attack', 'territory', { militia: 80 }, { rallyAllies: [{ owner: 'bot7', troops: { militia: 40 } }] });
    expect(defenses(s.reports)).toHaveLength(1);
    expectFull(defenses(s.reports)[0], 300);
    expect(defenses(s.reports)[0].battleDetail!.battle).toBe('rally');
  });

  it('notifies the holder when rival scouts visit each kind of structure', () => {
    const s = fresh();
    playerTown(s).buildings.watchtower = 10;
    const st = structure(s, 'player', playerTown(s));
    const lm = s.landmarks.find((l) => l.id !== GRAND_PALACE_ID)!;
    const g = gatesOf(s)[0];
    const d = s.trade!.docks![0];
    for (const h of [lm, g, d]) { h.owner = 'player'; h.garrison = { militia: 100 }; }
    const targets: [Spot, March['targetType'], string][] = [[st, 'territory', 'Watchpost'], [lm, 'landmark', 'landmark'], [g, 'gate', 'gate'], [d, 'dock', 'Dock']];
    for (const [t, type, word] of targets) {
      s.reports = [];
      const m = makeMarch(s, 'bot6', t, 'scout', type, {}, { scouts: 100 });
      s.marches.push(m);
      expect(resolveScoutArrival(s, m, s.lastTick)).toBe(true);
      expect(s.reports.map((r) => r.title)).toEqual(['Your ' + word + ' was scouted']);
      expect(s.reports[0].lines[0]).toContain(townOf(s, 'bot6')!.name);

      s.reports = [];
      townOf(s, 'bot6')!.research.scoutStealth = 1;
      const m2 = makeMarch(s, 'bot6', t, 'scout', type, {}, { scouts: 100 });
      s.marches.push(m2);
      resolveScoutArrival(s, m2, s.lastTick);
      expect(s.reports[0].lines[0]).toBe('Your ' + word + ' was scouted by an unknown scout.');
      townOf(s, 'bot6')!.research.scoutStealth = 0;
    }
  });
});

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
const clearReports = (w: MultiplayerWorld) => { for (const p of Object.values(w.players)) p.reports = []; };

describe('Multiplayer server-side defense reports', () => {
  for (const type of ['fortress', 'watchpost', 'landmark', 'gate', 'dock'] as const) {
    it(type + ': delivers battle and scout reports only to the garrison, owner and alliance leader', () => {
      const { w, al } = mpRealm();
      const owner = w.players.owner.ownerKey, guard = w.players.guard.ownerKey;
      let target: Spot;
      if (type === 'fortress' || type === 'watchpost') {
        const st = structure(w.state, al.id, humanTown(w, 'owner')!, type, owner);
        st.garrison = { militia: 400 };
        st.garrisonBy = [{ owner: guard, troops: { militia: 400 } }];
        target = st;
      } else {
        const h = type === 'landmark' ? w.state.landmarks.find((l) => l.id !== GRAND_PALACE_ID)! : type === 'gate' ? gatesOf(w.state)[0] : w.state.trade!.docks![0];
        h.owner = owner; h.capturedAt = w.state.lastTick;
        if (type === 'landmark') {
          h.garrison = {};
          w.players.guard.alliance!.playerAid.push({ id: 'aid', ally: owner, targetId: h.id, targetType: 'landmark', troops: { militia: 400 } });
        } else {
          h.garrison = { militia: 400 };
          h.pooledContributors = { holder: owner, capturedAt: h.capturedAt, shares: [{ owner: guard, troops: { militia: 400 } }] };
        }
        target = h;
      }
      mpMarch(w, 'enemy', target, type === 'fortress' || type === 'watchpost' ? 'attack' : 'capture', type === 'fortress' || type === 'watchpost' ? 'territory' : type, { militia: 100 });
      tickMultiplayerWorld(w, 3);
      for (const id of ['leader', 'owner', 'guard']) {
        expect(defenses(projectStateForPlayer(w, id).reports), id).toHaveLength(1);
      }
      expectFull(defenses(w.players.guard.reports)[0], 400);
      expect(personal(defenses(w.players.leader.reports)[0])).toEqual([0, 0, 0]);
      expect(personal(defenses(w.players.owner.reports)[0])).toEqual([0, 0, 0]);
      expect(defenses(w.players.guard.reports)[0].lines[0]).toContain('Enemy');
      expect(defenses(w.players.other.reports)).toHaveLength(0);
      expect(defenses(w.players.enemy.reports)).toHaveLength(0);
      expect(JSON.stringify(projectStateForPlayer(w, 'enemy'))).not.toContain('pooledContributors');

      clearReports(w);
      mpMarch(w, 'enemy', target, 'scout', type === 'fortress' || type === 'watchpost' ? 'territory' : type, {}, { scouts: 1000 });
      tickMultiplayerWorld(w, 3);
      for (const id of ['leader', 'owner', 'guard']) {
        const rs = w.players[id].reports.filter((r) => r.title.endsWith('was scouted'));
        expect(rs, id).toHaveLength(1);
        expect(rs[0].lines[0]).toContain('Enemy');
      }
      expect(w.players.other.reports.filter((r) => r.title.endsWith('was scouted'))).toHaveLength(0);
      expect(w.players.enemy.reports.filter((r) => r.title.endsWith('was scouted'))).toHaveLength(0);
    });
  }

  it('reports city defenses to every human reinforcement and the city owner', () => {
    const { w } = mpRealm();
    const city = humanTown(w, 'owner')!;
    city.troops = { militia: 300 };
    for (const id of ['guard', 'other']) w.players[id].alliance!.playerAid.push({ id: 'aid-' + id, ally: w.players.owner.ownerKey, targetId: city.id, targetType: 'town', troops: { militia: 200 } });
    mpMarch(w, 'enemy', city, 'attack', 'town', { militia: 200 });
    tickMultiplayerWorld(w, 3);
    expectFull(defenses(w.players.guard.reports)[0], 200);
    expectFull(defenses(w.players.other.reports)[0], 200);
    expect(defenses(w.players.owner.reports)).toHaveLength(1);
    expect(defenses(w.players.leader.reports)).toHaveLength(0);
  });

  it('reports a player rally to every defender reinforcement and every human rally participant', () => {
    const { w, al } = mpRealm();
    const rival = w.alliances.find((a) => a.id === w.players.enemy.allianceId)!;
    joinMultiplayerWorld(w, { userId: 'raider', lordName: 'Raider' });
    humanTown(w, 'raider')!.buildings.embassy = 3;
    expect(applyPlayerCommand(w, 'raider', { type: 'join_alliance', allianceId: rival.id })).toEqual({ ok: true });
    const city = humanTown(w, 'owner')!;
    city.troops = { militia: 300 };
    w.players.guard.alliance!.playerAid.push({ id: 'aid', ally: w.players.owner.ownerKey, targetId: city.id, targetType: 'town', troops: { militia: 200 } });
    mpMarch(w, 'enemy', city, 'attack', 'town', { militia: 300 }, { allianceRole: 'rally', rallyId: 'mp-rally', rallyAllies: [{ owner: w.players.raider.ownerKey, troops: { militia: 300 } }] });
    tickMultiplayerWorld(w, 3);
    expectFull(defenses(w.players.guard.reports)[0], 200);
    expect(defenses(w.players.owner.reports)).toHaveLength(1);
    const joined = w.players.raider.reports.filter((r) => r.title.startsWith('Rally '));
    expect(joined).toHaveLength(1);
    expect(personal(joined[0])[0]).toBe(300);

    clearReports(w);
    const st = structure(w.state, al.id, city, 'watchpost', w.players.owner.ownerKey);
    st.garrison = { militia: 300 };
    st.garrisonBy = [{ owner: w.players.guard.ownerKey, troops: { militia: 300 } }];
    mpMarch(w, 'enemy', st, 'attack', 'territory', { militia: 100 }, { allianceRole: 'rally', rallyId: 'mp-rally2', rallyAllies: [{ owner: w.players.raider.ownerKey, troops: { militia: 100 } }] });
    tickMultiplayerWorld(w, 3);
    expect(defenses(w.players.guard.reports)).toHaveLength(1);
    expectFull(defenses(w.players.guard.reports)[0], 300);
    expect(w.players.raider.reports.filter((r) => r.title.startsWith('Rally '))).toHaveLength(1);
  });
});
