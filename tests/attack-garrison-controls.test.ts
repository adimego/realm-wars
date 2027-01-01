import { newGame, tick, playerTown, townOf } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { gatesOf, towersOf, zoneAt, GRAND_PALACE_ID } from '../src/game/sim/kingdom';
import { allianceOf } from '../src/game/sim/alliances';
import { territoryState, previewStructure, reinforceStructure, resolveStructureAttack, type TerritoryStructure } from '../src/game/sim/territory';
import { landmarkDef } from '../src/game/sim/landmarks';
import { migrateReportsSeen } from '../src/game/sim/reports';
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


type TargetType = 'gate' | 'tower' | 'dock' | 'watchpost' | 'fortress' | 'shrine' | 'sanctum' | 'palace';
const types: TargetType[] = ['gate','tower','dock','watchpost','fortress','shrine','sanctum','palace'];

function setup(s: GameState, type: TargetType, holder: string | null, holderKey: string | null, near: {x:number;y:number}) {
  s.lastTick = new Date(2026, 5, 7, 12, 0, 0).getTime();
  if (type === 'watchpost' || type === 'fortress') {
    const key = holderKey!;
    const st = structure(s, key, near, type, holder!);
    st.garrison = { militia: 120 };
    st.garrisonBy = [{ owner: holder!, troops: { militia: 120 } }];
    return { target: st as Spot, kind: 'attack' as March['kind'], targetType: 'territory' as March['targetType'] };
  }
  let h: any;
  if (type === 'gate') h = gatesOf(s)[0];
  else if (type === 'tower') h = towersOf(s)[0];
  else if (type === 'dock') h = s.trade!.docks![0];
  else if (type === 'palace') h = s.landmarks.find((l) => l.id === GRAND_PALACE_ID);
  else h = s.landmarks.find((l) => l.id !== GRAND_PALACE_ID && landmarkDef(l).tier === type);
  expect(h, type).toBeTruthy();
  h.owner = holder;
  h.garrison = { militia: 120 };
  h.capturedAt = s.lastTick;
  delete h.allianceKey;
  delete h.pooledContributors;
  const targetType = type === 'gate' || type === 'tower' || type === 'dock' ? type : 'landmark';
  return { target: h as Spot, kind: 'capture' as March['kind'], targetType: targetType as March['targetType'] };
}


import { startMarch, marchTravelEstimate, heroBusy } from '../src/game/sim/engine';
import { recallSelectedGarrison, recallableTroops, type RecallKind } from '../src/game/sim/partialRecall';
import { validatePlayerCommand } from '../server/protocol';
import { connectHoldings } from './rulesFixture';
import { addPooledReinforcement } from '../src/game/sim/defenseReports';
import type { HeroId } from '../src/game/config/heroes';

const SUN = new Date(2026, 5, 7, 12, 0, 0).getTime();
const recallKind = (type: TargetType): RecallKind => type === 'watchpost' || type === 'fortress' ? 'structure'
  : type === 'gate' || type === 'tower' || type === 'dock' ? 'stronghold' : 'landmark';
const actions: Record<RecallKind, string> = {
  structure: 'recall_structure_garrison', landmark: 'recall_landmark_garrison',
  stronghold: 'recall_stronghold', ally: 'recall_ally_reinforcement',
};
const army: Troops = { militia: 200, archer: 80 };

function place(home: any, f: ReturnType<typeof setup>) {
  home.x = f.target.x + 20; home.y = f.target.y;
  home.buildings.castle = 30;
  home.troops = { militia: 1000, archer: 500 };
}
function attackerHero(s: GameState) {
  const h = s.heroes.find((h) => h.unlocked)!;
  h.level = 10;
  return h;
}
function server(w: MultiplayerWorld, who: string, command: unknown) {
  const parsed = validatePlayerCommand(command);
  if (!parsed.ok) return parsed;
  return applyPlayerCommand(w, who, parsed.command);
}

describe('March time and heroes on every structure attack', () => {
 for (const type of types) {
  it(type + ': Solo launch matches the displayed time and records hero bonuses', () => {
   const run = (withHero: boolean) => {
    const s = fresh();
    const f = setup(s, type, 'bot6', 'ai_fixture_bot6', playerTown(s));
    const home = playerTown(s);
    place(home, f);
    if (type === 'gate') connectHoldings(s, 'player', [{ x: f.target.x + 60, y: f.target.y }]);
    const hero = attackerHero(s);
    const heroId = withHero ? hero.id : null;
    const estimate = marchTravelEstimate(s, 'player', f.kind, f.target.id, army, heroId);
    expect(estimate).toBeGreaterThan(0);
    expect(startMarch(s, 'player', { kind: f.kind, targetId: f.target.id, troops: army, heroId } as any, s.lastTick)).toBeNull();
    const m = s.marches.find((x) => x.owner === 'player')!;
    expect(m.arriveAt - m.departAt).toBeCloseTo(estimate!, 2);
    expect(m.heroId).toBe(heroId);
    if (withHero) {
      expect(startMarch(s, 'player', { kind: f.kind, targetId: f.target.id, troops: { militia: 1 }, heroId } as any, s.lastTick)).toBe('That hero is already marching.');
    }
    m.arriveAt = s.lastTick + 1000;
    tick(s, s.lastTick + 2000);
    const r = s.reports.find((r) => r.battleDetail?.playerSide === 'attacker');
    expect(r, JSON.stringify(s.reports)).toBeTruthy();
    return r!.battleDetail!;
   };
   const plain = run(false), led = run(true);
   expect(plain.heroes.filter((h) => h.side === 'attacker')).toHaveLength(0);
   const h = led.heroes.find((h) => h.side === 'attacker' && h.mine);
   expect(h).toBeTruthy();
   expect(h!.basePct + h!.skillPct + h!.gearPct).toBeGreaterThan(0);
   expect(JSON.stringify(led)).not.toEqual(JSON.stringify(plain));
  });

  it(type + ': Multiplayer server launches the selected hero and reports it', () => {
   const { w, al } = mpRealm();
   const f = setup(w.state, type, w.players.owner.ownerKey, al.id, humanTown(w, 'owner')!);
   w.now = SUN;
   const home = humanTown(w, 'enemy')!;
   place(home, f);
   if (type === 'gate') connectHoldings(w.state, w.players.enemy.allianceId!, [{ x: f.target.x + 60, y: f.target.y }]);
   const view = projectStateForPlayer(w, 'enemy');
   const hero = attackerHero(view);
   // Use the persisted hero of this player.
   const own = (w.players.enemy as any).heroes ?? view.heroes;
   const stored = own.find((h: any) => h.id === hero.id);
   if (stored) stored.level = 10;
   clearReports(w);
   const current = projectStateForPlayer(w, 'enemy');
   const estimate = marchTravelEstimate(current, 'player', f.kind, f.target.id, army, hero.id);
   expect(estimate).toBeGreaterThan(0);
   const command = { type: 'send_march', kind: f.kind, targetId: f.target.id, troops: army, heroId: hero.id };
   expect(server(w, 'enemy', { ...command, heroId: 'unknown-hero' }).ok).toBe(false);
   expect(server(w, 'enemy', command)).toEqual({ ok: true });
   const m = w.state.marches.find((x) => x.owner === w.players.enemy.ownerKey && x.targetId === f.target.id)!;
   expect(m).toBeTruthy();
   expect(m.heroId).toBe(hero.id);
   expect(m.arriveAt - m.departAt).toBeCloseTo(estimate!, 2);
   expect(server(w, 'enemy', command).ok).toBe(false);
   m.arriveAt = w.state.lastTick + 1000;
   tickMultiplayerWorld(w, 3);
   const r = w.players.enemy.reports.find((r) => r.battleDetail?.playerSide === 'attacker');
   expect(r, JSON.stringify(w.players.enemy.reports)).toBeTruthy();
   expect(r!.battleDetail!.heroes.some((h) => h.side === 'attacker' && h.level === 10)).toBe(true);
  });
 }

 it('estimates city, monster, resource and rally marches along their routes', () => {
   const cases: Array<[March['kind'], (s: GameState) => Spot]> = [
     ['attack', (s) => s.towns.find((t) => t.owner === 'bot6')!],
     ['hunt', (s) => s.monsters.find((m) => m.alive)!],
     ['gather', (s) => s.nodes.find((n) => n.respawnAt === null)!],
   ];
   for (const [kind, find] of cases) {
     const s = fresh(); const t = find(s); const p = playerTown(s);
     p.x = t.x + 20; p.y = t.y; p.troops = { militia: 1000, archer: 500 }; p.buildings.castle = 30;
     s.energy = 1000;
     const hero = attackerHero(s);
     const estimate = marchTravelEstimate(s, 'player', kind, t.id, army, hero.id);
     expect(estimate, kind).toBeGreaterThan(0);
     expect(startMarch(s, 'player', { kind, targetId: t.id, troops: army, heroId: hero.id } as any, s.lastTick), kind).toBeNull();
     const m = s.marches[0];
     expect(m.arriveAt - m.departAt, kind).toBeCloseTo(estimate!, 2);
     expect(marchTravelEstimate(s, 'player', kind, t.id, army, hero.id, true)).toBeGreaterThan(0);
   }
   const s = fresh();
   expect(marchTravelEstimate(s, 'player', 'attack', 'missing', army, null)).toBeNull();
   expect(startMarch(s, 'player', { kind: 'attack', targetId: s.towns[1].id, troops: { militia: 1 }, heroId: 'bad' as HeroId } as any, s.lastTick)).toBeTruthy();
 });
});

describe('Partial garrison recall', () => {
 for (const type of types) {
  it(type + ': Solo returns selected troops and later recalls the rest', () => {
   const s = fresh();
   const f = setup(s, type, 'player', 'player', playerTown(s));
   const h: any = f.target;
   h.garrison = { militia: 120, archer: 80 };
   if (type === 'watchpost' || type === 'fortress') {
     h.garrisonBy = [{ owner: 'player', troops: { militia: 120, archer: 80 } }, { owner: 'bot7', troops: { militia: 30 } }];
     h.garrison.militia += 30;
   }
   const kind = recallKind(type);
   const before = JSON.stringify(h);
   for (const bad of [{}, { militia: 0 }, { militia: -1 }, { militia: 1.5 }, { militia: 121 }, { archer: NaN }, { dragon: 1 }]) {
     expect(recallSelectedGarrison(s, 'player', kind, h.id, bad as Troops, s.lastTick)).toBeTruthy();
   }
   expect(recallSelectedGarrison(s, 'bot6', kind, h.id, { militia: 1 }, s.lastTick)).toBeTruthy();
   expect(JSON.stringify(h)).toBe(before);
   expect(s.marches).toHaveLength(0);

   expect(recallSelectedGarrison(s, 'player', kind, h.id, { militia: 20, archer: 5 }, s.lastTick)).toBeNull();
   expect(s.marches).toHaveLength(1);
   expect(s.marches[0].phase).toBe('returning');
   expect(s.marches[0].troops).toEqual({ militia: 20, archer: 5 });
   expect(recallableTroops(s, 'player', kind, h.id)).toEqual({ militia: 100, archer: 75 });
   expect(recallSelectedGarrison(s, 'player', kind, h.id, { militia: 100, archer: 75 }, s.lastTick)).toBeNull();
   expect(recallableTroops(s, 'player', kind, h.id)).toEqual({});
   expect(h.garrison).toEqual(type === 'watchpost' || type === 'fortress' ? { militia: 30 } : {});
   if (kind === 'structure') expect(h.garrisonBy).toEqual([{ owner: 'bot7', troops: { militia: 30 } }]);
  });

  it(type + ': Multiplayer validates ownership and amount on the server', () => {
   const { w, al } = mpRealm();
   const f = setup(w.state, type, w.players.owner.ownerKey, al.id, humanTown(w, 'owner')!);
   const h: any = f.target;
   h.garrison = { militia: 120, archer: 80 };
   if (recallKind(type) === 'structure') h.garrisonBy = [{ owner: w.players.owner.ownerKey, troops: { militia: 120, archer: 80 } }];
   const kind = recallKind(type);
   const cmd = (selected?: unknown) => ({ type: 'game_action', action: actions[kind], args: selected === undefined ? [h.id] : [h.id, selected] });
   for (const bad of [null, {}, { militia: -2 }, { militia: 0.5 }, { militia: '3' }, { militia: 121 }, { dragon: 2 }]) {
     expect(server(w, 'owner', cmd(bad)).ok).toBe(false);
   }
   expect(server(w, 'enemy', cmd({ militia: 1 })).ok).toBe(false);
   expect(server(w, 'leader', cmd({ militia: 1 })).ok).toBe(false);
   expect(w.state.marches).toHaveLength(0);
   expect(server(w, 'owner', cmd({ militia: 30, archer: 10 }))).toEqual({ ok: true });
   expect(w.state.marches.filter((m) => m.phase === 'returning').map((m) => m.troops)).toEqual([{ militia: 30, archer: 10 }]);
   expect(recallableTroops(projectStateForPlayer(w, 'owner'), 'player', kind, h.id)).toEqual({ militia: 90, archer: 70 });
   expect(server(w, 'owner', cmd({ militia: 91 })).ok).toBe(false);
   expect(server(w, 'owner', cmd())).toEqual({ ok: true });
   expect(w.state.marches.filter((m) => m.phase === 'returning').map((m) => m.troops)).toEqual([{ militia: 30, archer: 10 }, { militia: 90, archer: 70 }]);
  });
 }

 it('Solo recalls part of the reinforcements sent to an allied city or landmark', () => {
   const s = fresh();
   const a = allianceOf(s); a.members.push('bot7');
   const city = townOf(s, 'bot7')!;
   const lm = s.landmarks[0];
   a.playerAid.push(
     { id: 'a1', ally: 'bot7', targetId: city.id, targetType: 'town', troops: { militia: 40 } },
     { id: 'a2', ally: 'bot7', targetId: city.id, targetType: 'town', troops: { militia: 60, archer: 50 } },
     { id: 'a3', ally: 'bot7', targetId: lm.id, targetType: 'landmark', troops: { archer: 70 } },
   );
   expect(recallSelectedGarrison(s, 'player', 'ally', city.id, { archer: 20 }, s.lastTick)).toBeNull();
   expect(recallableTroops(s, 'player', 'ally', city.id)).toEqual({ militia: 100, archer: 30 });
   expect(recallSelectedGarrison(s, 'player', 'ally', city.id, { militia: 50 }, s.lastTick)).toBeNull();
   expect(recallableTroops(s, 'player', 'ally', city.id)).toEqual({ militia: 50, archer: 30 });
   expect(recallSelectedGarrison(s, 'player', 'ally', lm.id, { archer: 10 }, s.lastTick)).toBeNull();
   expect(recallableTroops(s, 'player', 'ally', lm.id)).toEqual({ archer: 60 });
   expect(s.marches.every((m) => m.phase === 'returning' && Object.keys(m.troops).length > 0)).toBe(true);
 });

 it('Multiplayer recalls only the sender’s selected allied reinforcements', () => {
   const { w } = mpRealm();
   const city = humanTown(w, 'owner')!;
   for (const id of ['guard', 'other']) w.players[id].alliance!.playerAid.push({
     id: 'aid-' + id, ally: w.players.owner.ownerKey, targetId: city.id, targetType: 'town', troops: { militia: 100, archer: 40 },
   });
   const cmd = (troops: unknown) => ({ type: 'game_action', action: 'recall_ally_reinforcement', args: [city.id, troops] });
   expect(server(w, 'enemy', cmd({ militia: 10 })).ok).toBe(false);
   expect(server(w, 'owner', cmd({ militia: 10 })).ok).toBe(false);
   expect(server(w, 'guard', cmd({ militia: 101 })).ok).toBe(false);
   expect(server(w, 'guard', cmd({ militia: 25, archer: 40 }))).toEqual({ ok: true });
   expect(w.players.guard.alliance!.playerAid[0].troops).toEqual({ militia: 75 });
   expect(w.players.other.alliance!.playerAid[0].troops).toEqual({ militia: 100, archer: 40 });
   const returning = w.state.marches.filter((m) => m.phase === 'returning');
   expect(returning.map((m) => [m.owner, m.troops])).toEqual([[w.players.guard.ownerKey, { militia: 25, archer: 40 }]]);
   expect(server(w, 'guard', cmd({ militia: 75 }))).toEqual({ ok: true });
   expect(w.players.guard.alliance!.playerAid).toEqual([]);
 });

 it('keeps pooled stronghold contributor records consistent after a partial recall', () => {
   const s = fresh();
   const f = setup(s, 'gate', 'player', 'player', playerTown(s));
   const h: any = f.target;
   addPooledReinforcement(s, h, 'bot7', { militia: 50 });
   h.garrison.militia += 50;
   expect(recallSelectedGarrison(s, 'player', 'stronghold', h.id, { militia: 20 }, s.lastTick)).toBeNull();
   expect(pooledShares(s, h)).toEqual([
     { owner: 'player', troops: { militia: 100 } },
     { owner: 'bot7', troops: { militia: 50 } },
   ]);
 });
});
