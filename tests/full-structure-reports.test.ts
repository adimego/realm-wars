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

function full(r: Report | undefined, side: 'attacker' | 'defender', exact = true) {
  expect(r).toBeTruthy();
  const d = r!.battleDetail;
  expect(d, JSON.stringify(r)).toBeTruthy();
  expect(d!.playerSide).toBe(side);
  expect(d!.attackerCasualties.reduce((n,c)=>n+c.sent,0)).toBeGreaterThan(0);
  const defended = d!.defenderCasualties.reduce((n,c)=>n+c.sent,0);
  if (exact) expect(defended).toBe(120); else expect(defended).toBeGreaterThan(0);
  expect(d!.defense.wall).toBeTruthy();
  expect(d!.defense.wall!.max).toBeGreaterThan(0);
  expect(d!.loot).toBeDefined();
  expect(r!.lines.some((l)=>l.startsWith('Loot:'))).toBe(true);
  expect(r!.lines.some((l)=>l.startsWith('Your troops:'))).toBe(true);
}
const defenses=(reports:Report[])=>reports.filter(r=>r.title.startsWith('Defense of ')||r.title.startsWith('Your reinforcements defended '));
const battles=(reports:Report[])=>reports.filter(r=>r.kind==='battle' && (r.battleDetail || !r.title.includes('burning')));

describe('Full structure battle reports',()=>{
 for(const type of types){
  const territories=type==='watchpost'||type==='fortress';
  for(const owned of territories?[true]:[false,true]){
   it(type+(owned?' held':' neutral')+': attacker receives one full report',()=>{
    const s=fresh();
    const hero=s.heroes.find(h=>h.unlocked)!;
    const f=setup(s,type,owned?'bot6':null,owned?'bot6':null,playerTown(s));
    attack(s,'player',f.target,f.kind,f.targetType,{militia:200,archer:100},{heroId:hero.id});
    const rs=battles(s.reports);
    expect(rs,JSON.stringify(s.reports)).toHaveLength(1);
    full(rs[0],'attacker');
    expect(rs[0].battleDetail!.heroes.some(h=>h.side==='attacker'&&h.mine)).toBe(true);
    expect(s.reports[0].at).toBeGreaterThanOrEqual(rs[0].at);
    expect(s.reports.indexOf(rs[0])).toBeLessThan(3);
   });
  }
  it(type+': Solo rally participant and defender receive full reports',()=>{
    const s=fresh();giveAlliance(s,'bot6');
    s.kingdom!.aiAlliances.find(a=>a.members.includes('bot6'))?.members.push('bot7');
    const f=setup(s,type,'player','player',playerTown(s));
    attack(s,'bot6',f.target,f.kind,f.targetType,{militia:200},type==='watchpost'||type==='fortress'?{rallyAllies:[{owner:'bot7',troops:{militia:50}}]}:{allianceRole:'alliedRally',rallyId:'ar',rallyAllies:[{owner:'bot7',troops:{militia:50}}]});
    const ds=defenses(s.reports);
    expect(ds,JSON.stringify(s.reports)).toHaveLength(1);
    full(ds[0],'defender');

    const q=fresh();
    const g=setup(q,type,'bot6','bot6',playerTown(q));
    if(territories){
      attack(q,'player',g.target,g.kind,g.targetType,{militia:200},{allianceRole:'rally',rallyId:'pr',rallyAllies:[{owner:'bot7',troops:{militia:50}}]});
    }else{
      attack(q,'player',g.target,g.kind,g.targetType,{militia:200},{allianceRole:'rally',rallyId:'pr',rallyAllies:[{owner:'bot7',troops:{militia:50}}]});
    }
    const qa=battles(q.reports);
    expect(qa,JSON.stringify(q.reports)).toHaveLength(1);
    full(qa[0],'attacker');

    if(!territories){
      const z=fresh();
      const k=setup(z,type,null,null,playerTown(z));
      attack(z,'bot7',k.target,k.kind,k.targetType,{militia:200},{allianceRole:'alliedRally',rallyId:'zr',rallyAllies:[{owner:'player',troops:{militia:100}}]});
      const joined=z.reports.filter(r=>r.battleDetail?.playerSide==='attacker');
      expect(joined,JSON.stringify(z.reports)).toHaveLength(1);
      full(joined[0],'attacker');
      expect(z.reports.filter(r=>!r.battleDetail && r.kind==='battle')).toHaveLength(0);
    }
  });

  it(type+': Multiplayer attacker, rally participant and defender receive full reports',()=>{
    const {w,al}=mpRealm();
    joinMultiplayerWorld(w,{userId:'raider',lordName:'Raider'});
    humanTown(w,'raider')!.buildings.embassy=3;
    expect(applyPlayerCommand(w,'raider',{type:'join_alliance',allianceId:w.players.enemy.allianceId!})).toEqual({ok:true});
    const defender=w.players.owner.ownerKey;
    const f=setup(w.state,type,defender,al.id,humanTown(w,'owner')!);
    clearReports(w);
    mpMarch(w,'enemy',f.target,f.kind,f.targetType,{militia:200},{allianceRole:'rally',rallyId:'mpr',rallyAllies:[{owner:w.players.raider.ownerKey,troops:{militia:100}}]});
    tickMultiplayerWorld(w,3);
    for(const [who,side] of [['enemy','attacker'],['raider','attacker'],['owner','defender']] as const){
      const rs=battles(w.players[who].reports);
      expect(rs,who+' '+JSON.stringify(w.players[who].reports)).toHaveLength(1);
      full(rs[0],side);
    }
    expect(battles(w.players.other.reports)).toHaveLength(0);

    const second=mpRealm();
    const g=setup(second.w.state,type,territories?second.w.players.owner.ownerKey:null,second.al.id,humanTown(second.w,'owner')!);
    clearReports(second.w);
    mpMarch(second.w,'enemy',g.target,g.kind,g.targetType,{militia:200});
    tickMultiplayerWorld(second.w,3);
    const single=battles(second.w.players.enemy.reports);
    expect(single,JSON.stringify(second.w.players.enemy.reports)).toHaveLength(1);
    full(single[0],'attacker',territories);
  });
 }

 it('restores older misplaced reports to newest-first order without changing read state',()=>{
   const s=fresh();
   const old:Report={id:'r1',at:T0-5000,kind:'info',title:'Old',lines:[]};
   const mid:Report={id:'r2',at:T0-3000,kind:'info',title:'Middle',lines:[]};
   const latest:Report={id:'r3',at:T0-1000,kind:'battle',title:'Battle at Frontier Watchpost',lines:[]};
   s.reports=[mid,old,latest];s.reportsSeenIds=[];
   migrateReportsSeen(s);
   expect(s.reports.map(r=>r.id)).toEqual(['r3','r2','r1']);
   expect(s.reportsSeenIds).toEqual([]);
 });
});
