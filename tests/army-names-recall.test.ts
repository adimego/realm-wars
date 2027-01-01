import '../src/game/sim/engine';
import { recallArmyExpedition } from '../src/game/sim/armyRecall';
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



import { armyOverview, armyPlaceName } from '../src/game/sim/army';
import { recallArmyMarch, withdrawArmyRally } from '../src/game/sim/armyRecall';
import { gatesOf as gates, zoneAt as zone, zoneLabel } from '../src/game/sim/kingdom';
import { NODE_NAMES } from '../src/game/config/world';
import { validatePlayerCommand } from '../server/protocol';

function run(w: MultiplayerWorld, who: string, action: string, args: unknown[]) {
 const parsed=validatePlayerCommand({type:'game_action',action,args});
 if(!parsed.ok)return parsed;
 return applyPlayerCommand(w,who,parsed.command);
}
function places(s: GameState, key: string, holder: string) {
 const st=structure(s,key,s.towns.find(t=>t.owner===holder)!, 'watchpost',holder);
 const city=s.towns.find(t=>t.owner!==holder && t.owner.startsWith('bot'))!;
 return [
  {type:'territory' as const,id:st.id,expected:'Frontier Watchpost'},
  {type:'gate' as const,id:gates(s)[0].id,expected:gates(s)[0].name},
  {type:'tower' as const,id:towersOf(s)[0].id,expected:towersOf(s)[0].name},
  {type:'dock' as const,id:s.trade!.docks![0].id,expected:s.trade!.docks![0].name},
  ...s.landmarks.filter(l=>['shrine','sanctum'].includes(landmarkDef(l).tier)||l.id===GRAND_PALACE_ID).filter((l,i,a)=>a.findIndex(x=>landmarkDef(x).tier===landmarkDef(l).tier)===i)
    .map(l=>({type:'landmark' as const,id:l.id,expected:landmarkDef(l).name})),
  {type:'node' as const,id:s.nodes[0].id,expected:NODE_NAMES[s.nodes[0].kind]},
  {type:'monster' as const,id:s.monsters[0].id,expected:s.monsters[0].name},
  {type:'town' as const,id:city.id,expected:city.name},
 ];
}
function raw(s:GameState,target:Spot,kind:March['kind']='attack',type:March['targetType']='town',extra:Partial<March>={}):March {
 const m=makeMarch(s,'player',target,kind,type,{militia:20},extra);
 m.sx=playerTown(s).x;m.sy=playerTown(s).y;
 m.arriveAt=s.lastTick+120000;
 s.marches.push(m);
 return m;
}

describe('Army screen place names',()=>{
 for(const mode of ['Solo','Multiplayer'] as const){
  it(mode+' shows readable names for every target type, including existing saved marches',()=>{
   let s:GameState;
   let list:ReturnType<typeof places>;
   let view:()=>GameState;
   if(mode==='Solo'){
    s=fresh();list=places(s,'player','player');view=()=>s;
    for(const x of list){const t={id:x.id,x:0,y:0};raw(s,t,'capture',x.type);}
   }else{
    const {w,al}=mpRealm();s=w.state;
    list=places(s,al.id,w.players.owner.ownerKey);
    for(const x of list)mpMarch(w,'owner',{id:x.id,x:0,y:0},'capture',x.type,{militia:20});
    view=()=>projectStateForPlayer(w,'owner');
   }
   const shown=armyOverview(view()).marching;
   expect(shown).toHaveLength(list.length);
   list.forEach((x,i)=>{
    expect(shown[i].where,x.type+' '+x.id).toContain(x.expected);
    expect(shown[i].where).not.toContain(x.id);
   });
  });
 }

 it('names rallies, returns, garrisons and removed targets without exposing ids',()=>{
   const s=fresh();const p=playerTown(s);
   const st=structure(s,'player',p,'watchpost','player');
   st.garrison={militia:30};st.garrisonBy=[{owner:'player',troops:{militia:30}}];
   const lm=s.landmarks.find(l=>landmarkDef(l).tier==='shrine')!;
   allianceOf(s).playerAid.push({id:'missing-aid',ally:'bot2',targetId:'removed-city',targetType:'town',troops:{militia:5}});
   allianceOf(s).rallies.push({id:'rally-test',targetId:st.id,targetType:'territory',prepMin:2,startedAt:s.lastTick,departsAt:s.lastTick+120000,troops:{militia:10},heroId:null,joined:[],handled:[],phase:'prep',marchId:null});
   allianceOf(s).alliedRallies=[{id:'allied-test',leaderId:'bot2',targetId:lm.id,targetType:'landmark',startedAt:s.lastTick,departsAt:s.lastTick+120000,troops:{militia:10},heroId:null,joined:[{owner:'player',troops:{militia:8},heroId:null}],handled:[],phase:'prep',marchId:null}];
   raw(s,townOf(s,'bot2')!,'reinforce','town',{allianceRole:'alliedRallyJoin',rallyId:'allied-test',label:'Joining Allied Rally'});
   raw(s,st,'attack','territory',{allianceRole:'rally',label:'Rally'});
   raw(s,st,'reinforce','territory',{phase:'returning',label:'Garrison returning'});
   raw(s,{id:'wpejd-gone',x:p.x,y:p.y},'attack','territory',{label:'wpejd-gone'});
   const a=armyOverview(s);
   const text=a.marching.map(x=>x.where).join('\n');
   expect(text).toContain('Frontier Watchpost');
   expect(text).toContain(zoneLabel(zone(st.x,st.y)));
   expect(text).toContain('Joining '+townOf(s,'bot2')!.name+"'s rally against "+landmarkDef(lm).name);
   expect(text).toContain('Returning to '+p.name);
   expect(text).toContain('Alliance structure in '+zoneLabel(zone(p.x,p.y)));
   expect(text).not.toContain('wpejd-gone');
   expect(a.stationed.map(x=>x.where).join('\n')).toContain('Garrison at Frontier Watchpost');
   expect(a.stationed.map(x=>x.where).join('\n')).toContain('Reinforcing Castle');
   expect(armyPlaceName(s,'unknown')).toBe('Unknown location');
 });
});

describe('Army screen recalls',()=>{
 it('Solo recalls marching, gathering and rally troops',()=>{
   const s=fresh();const p=playerTown(s);
   const city=townOf(s,'bot6')!;
   const m=raw(s,city);
   expect(armyOverview(s).marching[0].recall).toEqual({type:'march',id:m.id});
   expect(recallArmyMarch(s,m.id,s.lastTick+1000)).toBeNull();
   expect(m.phase).toBe('returning');
   expect(recallArmyMarch(s,m.id,s.lastTick+1000)).toBe('Already returning.');

   const n=s.nodes.find(n=>zone(n.x,n.y)===zone(p.x,p.y))!;
   const g=raw(s,n,'gather','node',{phase:'gathering',gatherStartAt:s.lastTick,gatherDoneAt:s.lastTick+120000});
   n.gathererMarchId=g.id;
   expect(armyOverview(s).marching.find(x=>x.recall?.type==='march')?.where).toContain('Gathering at');
   expect(recallArmyMarch(s,g.id,s.lastTick+2000)).toBeNull();
   expect(g.phase).toBe('returning');
   expect(n.gathererMarchId).toBeNull();

   const r=raw(s,city,'attack','town',{allianceRole:'rally',rallyId:'own-rally',rallyAllies:[{owner:'bot2',troops:{archer:12}}]});
   expect(recallArmyMarch(s,r.id,s.lastTick+1000)).toBeNull();
   expect((townOf(s,'bot2')!.troops.archer??0)+s.marches.filter(x=>x.owner==='bot2'&&x.phase==='returning').reduce((n,x)=>n+(x.troops.archer??0),0)).toBe(12);

   const joined={id:'join-test',leaderId:'bot2',targetId:city.id,targetType:'town' as const,startedAt:s.lastTick,departsAt:s.lastTick+120000,troops:{militia:100},heroId:null,joined:[{owner:'player',troops:{militia:15},heroId:null}],handled:[],phase:'prep' as const,marchId:null};
   allianceOf(s).alliedRallies=[joined];
   expect(withdrawArmyRally(s,joined.id,s.lastTick)).toBeNull();
   expect(joined.joined).toHaveLength(0);
   expect((p.troops.militia??0)+s.marches.filter(x=>x.owner==='player'&&x.phase==='returning'&&x.troops.militia===15).reduce((n,x)=>n+(x.troops.militia??0),0)).toBe(15);
   expect(withdrawArmyRally(s,joined.id,s.lastTick)).toBeTruthy();
 });

 it('Multiplayer server recalls only the viewer’s troops and preserves rallies',()=>{
   const {w,al}=mpRealm();
   const home=humanTown(w,'owner')!;
   const city=w.state.towns.find(t=>t.owner==='bot6')!;
   city.x=home.x+30;city.y=home.y;
   const m=mpMarch(w,'owner',city,'attack','town',{militia:20});
   m.sx=home.x;m.sy=home.y;m.arriveAt=w.state.lastTick+120000;
   expect(run(w,'enemy','recall_army_march',[m.id]).ok).toBe(false);
   expect(run(w,'owner','recall_army_march',[m.id])).toEqual({ok:true});
   expect(w.state.marches.find(x=>x.id===m.id)!.phase).toBe('returning');
   expect(run(w,'owner','recall_army_march',[m.id]).ok).toBe(false);

   w.players.leader.alliance!.rallies.push({id:'leader-rally',targetId:city.id,targetType:'town',prepMin:2,startedAt:w.state.lastTick,departsAt:w.state.lastTick+120000,troops:{militia:100},heroId:null,joined:[{owner:w.players.owner.ownerKey,troops:{militia:15},heroId:null},{owner:w.players.guard.ownerKey,troops:{militia:17},heroId:null}],handled:[],phase:'prep',marchId:null});
   expect(armyOverview(projectStateForPlayer(w,'owner')).marching.some(x=>x.recall?.type==='joined'&&x.recall.id==='leader-rally')).toBe(true);
   expect(run(w,'enemy','withdraw_army_rally',['leader-rally']).ok).toBe(false);
   expect(run(w,'owner','withdraw_army_rally',['leader-rally'])).toEqual({ok:true});
   expect(w.players.leader.alliance!.rallies[0].joined.map(j=>j.owner)).toEqual([w.players.guard.ownerKey]);

   const guard=mpMarch(w,'leader',city,'attack','town',{militia:100},{allianceRole:'rally',rallyId:'departed',rallyAllies:[{owner:w.players.owner.ownerKey,troops:{archer:9}}]});
   guard.arriveAt=w.state.lastTick+120000;
   expect(run(w,'owner','withdraw_army_rally',[guard.id])).toEqual({ok:true});
   expect(guard.phase).toBe('outbound');
   expect(guard.rallyAllies).toEqual([]);
   expect(w.state.marches.some(x=>x.owner===w.players.owner.ownerKey&&x.phase==='returning'&&x.troops.archer===9)).toBe(true);

   const st=structure(w.state,al.id,home,'watchpost',w.players.owner.ownerKey);
   st.garrison={militia:40};st.garrisonBy=[{owner:w.players.owner.ownerKey,troops:{militia:40}}];
   const vassal=w.state.towns.find(t=>t.owner==='bot7')!;
   vassal.vassalGuard=[{owner:w.players.owner.ownerKey,troops:{archer:30}}];
   w.players.owner.alliance!.playerAid.push({id:'aid-army',ally:w.players.leader.ownerKey,targetId:w.players.leader.townId,targetType:'town',troops:{militia:50}});
   const rows=armyOverview(projectStateForPlayer(w,'owner')).stationed;
   expect(rows.map(x=>x.recall)).toEqual(expect.arrayContaining([
    {type:'garrison',kind:'structure',id:st.id},
    {type:'garrison',kind:'vassal',id:vassal.id},
    {type:'garrison',kind:'ally',id:w.players.leader.townId},
   ]));
   expect(run(w,'enemy','recall_vassal_guard',[vassal.id,{archer:10}]).ok).toBe(false);
   expect(run(w,'owner','recall_vassal_guard',[vassal.id,{archer:31}]).ok).toBe(false);
   expect(run(w,'owner','recall_vassal_guard',[vassal.id,{archer:10}])).toEqual({ok:true});
   expect(vassal.vassalGuard[0].troops).toEqual({archer:20});
   expect(run(w,'owner','recall_structure_garrison',[st.id,{militia:10}])).toEqual({ok:true});
   expect(st.garrison).toEqual({militia:30});
 });

  it('Solo recalls an expedition without granting rewards',()=>{
   const s=fresh();const p=playerTown(s);
   s.city!.expedition={cleared:0,repeatReadyAt:[],active:{stage:1,heroId:'warrior',troops:{militia:5},startedAt:s.lastTick,endsAt:s.lastTick+60000}};
   expect(recallArmyExpedition(s,2,s.lastTick)).toBeTruthy();
   expect(recallArmyExpedition(s,1,s.lastTick)).toBeNull();
   expect(p.troops.militia).toBe(5);
   expect(armyOverview(s).expedition).toBeNull();
   expect(s.city!.expedition.cleared).toBe(0);
 });
});
