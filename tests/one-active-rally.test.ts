// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { attachScoutWorld } from '../src/game/sim/multiplayerScout';
import { newGame, tick, playerTown, townOf } from '../src/game/sim/engine';
import { describe, it, expect, vi } from 'vitest';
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



import { allianceOf as ownAlliance, launchRally, cancelRally, rallyBlockReason } from '../src/game/sim/alliances';
import { startAlliedRally, startCounterRally } from '../src/game/sim/diplomacy';
import { leadsActiveRally } from '../src/game/sim/rallyLimits';
import { validatePlayerCommand } from '../server/protocol';

function solo() {
 const s=fresh();
 const a=ownAlliance(s);
 a.members=['bot1','bot2'];
 for(const t of s.towns){t.troops={militia:2000};t.buildings.castle=15;}
 for(const h of s.heroes)h.unlocked=true;
 const p=playerTown(s);
 for(const id of ['bot1','bot2','bot6','bot7']){
   const t=townOf(s,id)!;t.x=p.x+30;t.y=p.y;
 }
 return s;
}
const targets=(s:GameState)=>[townOf(s,'bot6')!,townOf(s,'bot7')!];

describe('One active rally per leader',()=>{
 it('Solo blocks a second rally during preparation and marching, and allows cancellation',()=>{
   const s=solo();const [a,b]=targets(s);
   const h=s.heroes.filter(h=>h.unlocked);
   expect(launchRally(s,a.id,{militia:100},h[0].id,2,s.lastTick)).toBeNull();
   const before={...playerTown(s).troops};
   expect(rallyBlockReason(s,b.id)).toContain('You are already leading a rally');
   expect(launchRally(s,b.id,{militia:100},h[1].id,2,s.lastTick)).toContain('one active rally');
   expect(playerTown(s).troops).toEqual(before);
   expect(cancelRally(s,ownAlliance(s).rallies[0].id,s.lastTick)).toBeNull();

   expect(launchRally(s,a.id,{militia:100},h[0].id,2,s.lastTick)).toBeNull();
   const r=ownAlliance(s).rallies[0];
   const m=makeMarch(s,'player',a,'attack','town',{militia:100},{allianceRole:'rally',rallyId:r.id});
   s.marches.push(m);r.phase='marching';r.marchId=m.id;
   expect(launchRally(s,b.id,{militia:100},h[1].id,2,s.lastTick)).toContain('one active rally');
   m.phase='returning';
   expect(leadsActiveRally(s,'player')).toBe(false);
   s.alliance!.rallies=[];
   expect(launchRally(s,b.id,{militia:100},h[1].id,2,s.lastTick)).toBeNull();
 });

 it('Multiplayer server rejects another rally without affecting other lords',()=>{
   const {w}=mpRealm();
   const owner=humanTown(w,'owner')!;
   const [a,b]=targets(w.state);
   for(const t of [a,b]){t.x=owner.x+30;t.y=owner.y;t.troops={militia:100};}
   for(const id of ['owner','leader']){
     humanTown(w,id)!.troops={militia:2000};humanTown(w,id)!.buildings.castle=15;
     for(const h of w.players[id].heroes)h.unlocked=true;
   }
   const hero=w.players.owner.heroes[0].id;
   const send=(who:string,target:Spot)=>applyPlayerCommand(w,who,{type:'game_action',action:'launch_rally',args:[target.id,{militia:100},w.players[who].heroes[0].id,2]} as any);
   expect(send('owner',a)).toEqual({ok:true});
   expect(send('owner',b)).toMatchObject({ok:false,error:expect.stringContaining('one active rally')});
   const r=w.players.owner.alliance!.rallies[0];
   const m=mpMarch(w,'owner',a,'attack','town',{militia:100},{allianceRole:'rally',rallyId:r.id,heroId:hero});
   r.phase='marching';r.marchId=m.id;
   expect(send('owner',b)).toMatchObject({ok:false,error:expect.stringContaining('one active rally')});
   expect(rallyBlockReason(projectStateForPlayer(w,'owner'),b.id)).toContain('You are already leading a rally');
   expect(w.players.owner.alliance!.rallies).toHaveLength(1);
   expect(humanTown(w,'owner')!.troops.militia).toBe(1900);
   Object.assign(humanTown(w,'leader')!,{x:a.x,y:a.y});
   expect(send('leader',b)).toEqual({ok:true});
   w.state.marches=w.state.marches.filter(x=>x!==m);
   w.players.owner.alliance!.rallies=[];
   expect(send('owner',b)).toEqual({ok:true});
   expect(validatePlayerCommand({type:'game_action',action:'launch_rally',args:[a.id,{militia:100},hero,2]}).ok).toBe(true);
 });

 it('bots cannot lead another allied rally or counter-rally while their first rally is active',()=>{
   const s=solo();
   const lm=s.landmarks.find(l=>l.id!==GRAND_PALACE_ID)!;
   lm.owner=null;
   const lt=townOf(s,'bot1')!;lt.x=lm.x+20;lt.y=lm.y;
   expect(startAlliedRally(s,'bot1',lm.id,s.lastTick)).toBeNull();
   const r=s.alliance!.alliedRallies![0];
   const m=makeMarch(s,'bot1',lm,'capture','landmark',{...r.troops},{allianceRole:'alliedRally',rallyId:r.id});
   s.marches.push(m);r.phase='marching';r.marchId=m.id;
   const troops={...lt.troops};
   expect(startAlliedRally(s,'bot1',lm.id,s.lastTick)).toContain('already leading a rally');
   const coalition={id:'coalition-test',againstKey:'player',members:['ai_fixture_bot6'],formedAt:s.lastTick,expiresAt:s.lastTick+600000,targetId:lm.id,targetName:'Target'};
   expect(startCounterRally(s,coalition,'bot1',s.lastTick)).toContain('already leading a rally');
   expect(lt.troops).toEqual(troops);
   expect(s.alliance!.alliedRallies).toHaveLength(1);

   // Existing duplicate rallies are left untouched.
   s.alliance!.alliedRallies!.push({...structuredClone(r),id:'existing-duplicate',phase:'prep',marchId:null});
   const saved=structuredClone(s.alliance!.alliedRallies);
   expect(startAlliedRally(s,'bot1',lm.id,s.lastTick)).toContain('already leading a rally');
   expect(s.alliance!.alliedRallies).toEqual(saved);
   s.alliance!.alliedRallies=s.alliance!.alliedRallies!.filter(x=>x.id!=='existing-duplicate');

   const other=townOf(s,'bot2')!;other.x=lm.x+20;other.y=lm.y;
   expect(startAlliedRally(s,'bot2',lm.id,s.lastTick)).toBeNull();
   s.alliance!.alliedRallies=[];
   s.marches=[];
   expect(startAlliedRally(s,'bot1',lm.id,s.lastTick)).toBeNull();
 });


 it('Multiplayer keeps different bots and rally participants independent',()=>{
   const {w}=mpRealm();
   const p=w.players.owner;
   p.alliance!.members.push('bot1','bot2');
   const lm=w.state.landmarks.find(l=>l.id!==GRAND_PALACE_ID)!;
   p.alliance!.alliedRallies=[{id:'bot-prep',leaderId:'bot1',targetId:lm.id,targetType:'landmark',startedAt:w.state.lastTick,departsAt:w.state.lastTick+120000,troops:{militia:100},heroId:null,joined:[{owner:'bot2',troops:{militia:50},heroId:null}],handled:[],phase:'prep',marchId:null}];
   const counter={id:'coalition-test',againstKey:w.players.enemy.allianceId!,members:[],formedAt:w.state.lastTick,expiresAt:w.state.lastTick+600000,targetId:lm.id,targetName:'Target'};
   attachScoutWorld(w,{switchTo(){}});
   expect(leadsActiveRally(w.state,'bot1')).toBe(true);
   expect(leadsActiveRally(w.state,'bot2')).toBe(false);
   expect(startCounterRally(w.state,counter,'bot1',w.state.lastTick)).toContain('already leading a rally');

   // Territory rallies are stored directly on the march.
   p.alliance!.alliedRallies=[];
   const territory=structure(w.state,w.players.enemy.allianceId!,humanTown(w,'owner')!,'watchpost');
   const m=makeMarch(w.state,'bot1',territory,'attack','territory',{militia:100},{label:'Rally',rallyAllies:[{owner:'bot2',troops:{militia:50}}]});
   w.state.marches.push(m);
   expect(startCounterRally(w.state,counter,'bot1',w.state.lastTick)).toContain('already leading a rally');
   expect(leadsActiveRally(w.state,'bot2')).toBe(false);
   m.phase='returning';
   expect(leadsActiveRally(w.state,'bot1')).toBe(false);
 });
});
