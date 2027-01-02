import { inviteAndAccept } from './helpers/accepted-invite';
import { describe, it, expect } from 'vitest';
import { newGame, tick, playerTown, townOf, hospitalCap, createAlliance, diploOf } from '../src/game/sim/engine';
import { gatesOf, towersOf, zoneAt, allianceKeyOf, GRAND_PALACE_ID } from '../src/game/sim/kingdom';
import { allianceOf } from '../src/game/sim/alliances';
import { bootstrapTerritory, territoryState, resolveStructureAttack, type TerritoryStructure } from '../src/game/sim/territory';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, humanTown, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import type { GameState, March, Troops, Town } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const count = (t: Troops | undefined) => t ? Object.values(t).reduce<number>((a, b) => a + (b ?? 0), 0) : 0;
const town = (s: GameState, o: string) => townOf(s, o)!;

function fresh() {
  const s = newGame(T0, 11);
  s.marches = [];
  for (const t of s.towns) { t.troops = {}; t.wounded = {}; t.healQueue = []; t.buildings.hospital = 20; }
  return s;
}
function march(s: GameState, owner: string, target: { id: string; x: number; y: number }, kind: March['kind'], targetType: March['targetType'], troops: Troops, extra: Partial<March> = {}): March {
  const home = town(s, owner);
  // These tests measure battle wounds; start the attacker in the target zone.
  if (zoneAt(home.x, home.y) !== zoneAt(target.x, target.y)) { home.x = target.x; home.y = target.y; }
  const m: March = {
    id: 'wound-test-' + (s.nextId++), owner, kind, phase: 'outbound', fromTownId: home.id, targetId: target.id, targetType,
    sx: home.x, sy: home.y, tx: target.x, ty: target.y, departAt: s.lastTick, arriveAt: s.lastTick + 100, troops, heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '', ...extra,
  };
  s.marches.push(m);
  tick(s, s.lastTick + 200);
  return s.marches.find((x) => x.id === m.id) ?? m;
}
function enemyPair(s: GameState) {
  const d = town(s, 'bot6');
  d.troops = { militia: 200 };
  return d;
}
function fill(t: Town, free: number) {
  t.wounded = { ram: Math.max(0, hospitalCap(t) - free) };
}
function structure(s: GameState, owner: string, garrisonBy: TerritoryStructure['garrisonBy'] = []) {
  bootstrapTerritory(s, s.lastTick);
  const key = allianceKeyOf(s, owner)!;
  const t = town(s, owner);
  const st: TerritoryStructure = {
    id: 'wound-fort', allianceKey: key, kind: 'fortress', x: t.x + 100, y: t.y, zone: zoneAt(t.x, t.y), status: 'intact',
    buildStartedAt: 0, buildEndsAt: 0, builders: [], garrison: {}, garrisonBy, burnEndsAt: null, burnStartedAt: null,
    disconnectedAt: null, footholdUntil: null, linkedGateId: null, cost: { wood: 0, stone: 0, gold: 0 }, placedAt: 0,
  };
  for (const g of garrisonBy) for (const [u, n] of Object.entries(g.troops)) st.garrison[u as keyof Troops] = (st.garrison[u as keyof Troops] ?? 0) + (n ?? 0);
  territoryState(s).alliances.push({ allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [st], incomeAt: s.lastTick, breaches: [] });
  return st;
}

describe('wounded ratios in fights between lords', () => {
  it('castle: 40% of attacker and 80% of defender losses are wounded', () => {
    const s = fresh();
    const p = playerTown(s);
    const d = enemyPair(s);
    const h = s.heroes.find((x) => x.id === 'paladin')!;
    h.unlocked = true; h.level = 8;
    const m = march(s, 'player', d, 'attack', 'town', { militia: 200 }, { heroId: 'paladin' });
    const al = 200 - (m.troops.militia ?? 0), dl = 200 - (d.troops.militia ?? 0);
    expect(al).toBeGreaterThan(0); expect(dl).toBeGreaterThan(0);
    expect(p.wounded.militia).toBe(Math.round(al * 0.4));
    expect(d.wounded.militia).toBe(Math.round(dl * 0.8));
    const r = s.reports.find((x) => x.battleDetail?.battle === 'attack')!;
    expect(r.battleDetail!.attackerCasualties.reduce((n, c) => n + c.wounded, 0)).toBe(p.wounded.militia);
    expect(r.battleDetail!.defenderCasualties.reduce((n, c) => n + c.wounded, 0)).toBe(d.wounded.militia);
  });

  it('castle: each hospital respects its free beds', () => {
    const s = fresh();
    const p = playerTown(s);
    const d = enemyPair(s);
    fill(p, 3);
    d.wounded = { ram: hospitalCap(d) - 5 };
    d.healQueue = [{ troops: { archer: 3 } } as never];
    march(s, 'player', d, 'attack', 'town', { militia: 200 });
    expect(p.wounded.militia).toBe(3);
    expect(d.wounded.militia).toBe(2);
  });

  it('reinforcements: Embassy and player aid go to their own lords hospitals', () => {
    const s = fresh();
    const p = playerTown(s);
    p.buildings.embassy = 5;
    expect(createAlliance(s, 'Test Alliance', 'TST', T0)).toBeNull();
    diploOf(s, 'bot1').trust = 80;
    expect(inviteAndAccept(s, 'bot1', T0)).toBeNull();
    const a = allianceOf(s);
    const ally = town(s, 'bot1');
    for (const t of s.towns) t.troops = {};
    p.troops = { militia: 100 };
    a.embassyGarrison.push({ id: 'e1', from: 'bot1', troops: { archer: 100 }, arrivedAt: T0, leavesAt: T0 + 3_600_000 });
    const attacker = town(s, 'bot6');
    march(s, attacker.owner, p, 'attack', 'town', { militia: 200 });
    const leftAid = count(a.embassyGarrison[0]?.troops);
    expect(leftAid).toBeLessThan(100);
    expect(ally.wounded.archer).toBe(Math.round((100 - leftAid) * 0.8));
    expect(p.wounded.archer ?? 0).toBe(0);
    expect(p.wounded.militia).toBe(Math.round((100 - (p.troops.militia ?? 0)) * 0.8));

    ally.troops = { royalGuard: 100 };
    a.playerAid.push({ id: 'a1', ally: 'bot1', targetId: ally.id, targetType: 'town', troops: { spearman: 100 } });
    p.wounded = {};
    march(s, attacker.owner, ally, 'attack', 'town', { militia: 200 });
    const left = count(a.playerAid[0]?.troops);
    expect(left).toBeLessThan(100);
    expect(p.wounded.spearman).toBe(Math.round((100 - left) * 0.8));
    expect(ally.wounded.spearman ?? 0).toBe(0);
  });

  it('reinforcements: another human helper in multiplayer receives their own wounded', () => {
    const w = createMultiplayerWorld(42, T0);
    for (const id of ['bob', 'carol']) joinMultiplayerWorld(w, { userId: id, lordName: id });
    const bob = humanTown(w, 'bob')!, carol = humanTown(w, 'carol')!;
    bob.buildings.embassy = 3; carol.buildings.embassy = 3;
    expect(applyPlayerCommand(w, 'bob', { type: 'create_alliance', name: 'Band', tag: 'BND' } as PlayerCommand)).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'carol', { type: 'join_alliance', allianceId: w.players.bob.allianceId } as PlayerCommand)).toEqual({ ok: true });
    Object.assign(bob, { x: carol.x + 150, y: carol.y });
    bob.troops = { archer: 100 };
    expect(applyPlayerCommand(w, 'bob', { type: 'send_march', kind: 'reinforce', targetId: w.players.carol.townId, troops: { archer: 100 }, heroId: null })).toEqual({ ok: true });
    for (let i = 0; i < 40 && !w.players.bob.alliance?.playerAid?.length; i++) tickMultiplayerWorld(w, 60);
    const aid = w.players.bob.alliance!.playerAid[0];
    expect(aid).toBeTruthy();
    for (const id of ['bob', 'carol']) { const t = humanTown(w, id)!; t.buildings.hospital = 20; t.wounded = {}; }
    humanTown(w, 'carol')!.troops = { militia: 100 };
    const bot = w.state.towns.find((t) => t.owner.startsWith('bot'))!;
    bot.buildings.hospital = 20; bot.wounded = {};
    const c = humanTown(w, 'carol')!;
    w.state.marches.push({
      id: 'mp-wound', owner: bot.owner, kind: 'attack', phase: 'outbound', fromTownId: bot.id, targetId: c.id, targetType: 'town',
      sx: c.x, sy: c.y, tx: c.x, ty: c.y, departAt: w.state.lastTick, arriveAt: w.state.lastTick + 100, troops: { militia: 200 }, heroId: null,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '',
    });
    tickMultiplayerWorld(w, 1);
    const lost = 100 - count(w.players.bob.alliance!.playerAid[0]?.troops);
    expect(lost).toBeGreaterThan(0);
    expect(humanTown(w, 'bob')!.wounded.archer).toBe(Math.round(lost * 0.8));
    expect(humanTown(w, 'carol')!.wounded.archer ?? 0).toBe(0);
    expect(humanTown(w, 'carol')!.wounded.militia).toBe(Math.round((100 - (humanTown(w, 'carol')!.troops.militia ?? 0)) * 0.8));
  });

  it('rally: each participant sends its own losses to its hospital', () => {
    const s = fresh();
    const d = enemyPair(s);
    Object.assign(town(s, 'bot1'), { x: d.x, y: d.y });
    const m = march(s, 'player', d, 'attack', 'town', { militia: 100 }, { allianceRole: 'rally', rallyId: 'r', rallyAllies: [{ owner: 'bot1', troops: { archer: 100 } }] });
    const allyBack = s.marches.find((x) => x.owner === 'bot1' && x.phase === 'returning')!;
    const mine = 100 - (m.troops.militia ?? 0), theirs = 100 - (allyBack.troops.archer ?? 0);
    expect(mine).toBeGreaterThan(0); expect(theirs).toBeGreaterThan(0);
    expect(playerTown(s).wounded).toEqual({ militia: Math.round(mine * 0.4) });
    expect(town(s, 'bot1').wounded).toEqual({ archer: Math.round(theirs * 0.4) });
    expect(d.wounded.militia).toBe(Math.round((200 - (d.troops.militia ?? 0)) * 0.8));
    const detail = s.reports.find((r) => r.battleDetail?.battle === 'rally')!.battleDetail!;
    expect(detail.attackerCasualties.reduce((n, c) => n + c.wounded, 0)).toBe(count(playerTown(s).wounded) + count(town(s, 'bot1').wounded));
  });

  it('counter-rally: bot leaders, joiners and defenders all receive wounded', () => {
    const s = fresh();
    const d = playerTown(s);
    d.troops = { militia: 200 };
    march(s, 'bot6', d, 'attack', 'town', { militia: 100 }, { allianceRole: 'counterRally', rallyId: 'cr', rallyAllies: [{ owner: 'bot1', troops: { archer: 100 } }] });
    expect(count(town(s, 'bot6').wounded)).toBeGreaterThan(0);
    expect(count(town(s, 'bot1').wounded)).toBeGreaterThan(0);
    expect(town(s, 'bot6').wounded.archer ?? 0).toBe(0);
    expect(d.wounded.militia).toBe(Math.round((200 - (d.troops.militia ?? 0)) * 0.8));

    const g = gatesOf(s)[0];
    g.owner = 'bot2'; g.garrison = { militia: 50 };
    march(s, 'bot6', g, 'capture', 'gate', { militia: 1500 }, { allianceRole: 'alliedRally', rallyId: 'ar' });
    expect(g.owner).toBe('bot6');
    expect(town(s, 'bot2').wounded.militia).toBe(40);
  });

  it('gates, Watch-Towers and landmarks: owned garrisons are wounded without duplicating retreats', () => {
    for (const kind of ['gate', 'tower', 'landmark'] as const) {
      for (const attackers of [80, 900]) {
        const s = fresh();
        if (kind === 'tower') s.lastTick = new Date(2026, 5, 7, 12, 0, 0).getTime();
        const lm = s.landmarks!.find((l) => l.id !== GRAND_PALACE_ID)!;
        const hold = kind === 'gate' ? gatesOf(s)[0] : kind === 'tower' ? towersOf(s)[0] : lm;
        hold.owner = 'bot6'; hold.garrison = { militia: 200 };
        const target = { id: hold.id, x: (hold as { x?: number }).x ?? 0, y: (hold as { y?: number }).y ?? 0 };
        const p = playerTown(s);
        const h = s.heroes.find((x) => x.id === 'paladin')!;
        h.unlocked = true; h.level = 8;
        const m = march(s, 'player', target, 'capture', kind, { militia: attackers }, { heroId: 'paladin' });
        const d = town(s, 'bot6');
        const captured = hold.owner === 'player';
        const survivors = captured ? (hold.garrison.militia ?? 0) : (m.troops.militia ?? 0);
        expect(attackers - survivors, kind).toBeGreaterThan(0);
        expect(p.wounded.militia ?? 0, kind + ' attacker').toBe(Math.round((attackers - survivors) * 0.4));
        const remaining = (captured ? (d.troops.militia ?? 0) : (hold.garrison.militia ?? 0));
        expect(d.wounded.militia ?? 0, kind + ' defender').toBeGreaterThan(0);
        expect(remaining + (d.wounded.militia ?? 0)).toBeLessThanOrEqual(200);
        if (!captured) expect(d.wounded.militia).toBe(Math.round((200 - remaining) * 0.8));
      }
    }
  });

  it('local-watch garrisons keep their previous behavior', () => {
    const s = fresh();
    const g = gatesOf(s)[0];
    g.owner = 'bot6'; g.garrison = {};
    const m = march(s, 'player', g, 'capture', 'gate', { militia: 1000 });
    const survivors = g.owner === 'player' ? count(g.garrison) : count(m.troops);
    expect(count(town(s, 'bot6').wounded)).toBe(0);
    expect(count(playerTown(s).wounded)).toBe(Math.round((1000 - survivors) * 0.65));
  });

  it('rally at a gate wounds both sides', () => {
    const s = fresh();
    const g = gatesOf(s)[0];
    g.owner = 'bot6'; g.garrison = { militia: 200 };
    const m = march(s, 'player', g, 'capture', 'gate', { militia: 50 }, { allianceRole: 'rally', rallyId: 'rg', rallyAllies: [{ owner: 'bot1', troops: { archer: 50 } }] });
    expect(g.owner).toBe('bot6');
    expect(playerTown(s).wounded.militia).toBe(Math.round((50 - (m.troops.militia ?? 0)) * 0.4));
    expect(town(s, 'bot1').wounded.archer).toBeGreaterThan(0);
    expect(town(s, 'bot6').wounded.militia).toBe(Math.round((200 - (g.garrison.militia ?? 0)) * 0.8));
  });

  it('territory: each defending owner receives 80%, within hospital capacity', () => {
    const s = fresh();
    for (const kind of ['fortress', 'watchpost'] as const) {
      for (const t of s.towns) t.wounded = {};
      s.territory = undefined;
      const st = structure(s, 'bot6', [{ owner: 'bot6', troops: { militia: 200 } }, { owner: 'bot5', troops: { archer: 200 } }]);
      st.kind = kind;
      const attackers: Troops = { militia: 300 };
      fill(town(s, 'bot5'), 4);
      const r = resolveStructureAttack(s, 'player', st.id, attackers, s.lastTick)!;
      expect(r).toBeTruthy();
      expect(playerTown(s).wounded.militia).toBe(Math.round((300 - count(attackers)) * 0.4));
      expect(town(s, 'bot6').wounded.militia).toBe(Math.round((200 - (st.garrisonBy[0].troops.militia ?? 0)) * 0.8));
      expect(town(s, 'bot5').wounded.archer).toBe(4);
      fill(playerTown(s), 2);
      resolveStructureAttack(s, 'player', st.id, { militia: 100 }, s.lastTick);
      expect(playerTown(s).wounded.militia).toBe(2);
    }
  });

  it('territory rally splits attacker wounded among participants', () => {
    const s = fresh();
    const st = structure(s, 'bot6', [{ owner: 'bot6', troops: { spearman: 300 } }]);
    Object.assign(town(s, 'bot1'), { x: st.x, y: st.y });
    const m = march(s, 'player', st, 'attack', 'territory', { militia: 100 }, { allianceRole: 'rally', rallyId: 'rt', rallyAllies: [{ owner: 'bot1', troops: { archer: 100 } }] });
    const allyBack = s.marches.find((x) => x.owner === 'bot1' && x.phase === 'returning')!;
    expect(playerTown(s).wounded).toEqual({ militia: Math.round((100 - (m.troops.militia ?? 0)) * 0.4) });
    expect(town(s, 'bot1').wounded).toEqual({ archer: Math.round((100 - (allyBack.troops.archer ?? 0)) * 0.4) });
    expect(town(s, 'bot1').wounded.archer).toBeGreaterThan(0);
    expect(town(s, 'bot6').wounded.spearman).toBe(Math.round((300 - (st.garrison.spearman ?? 0)) * 0.8));
  });

  it('hunts still wound 80%, and the Paladin saves troops from dying; monster rallies remain unchanged', () => {
    for (const paladin of [false, true]) {
      const s = fresh();
      const mon = s.monsters.find((x) => x.alive && !x.boss)!;
      mon.power = 100;
      const h = s.heroes.find((x) => x.id === 'paladin')!;
      h.unlocked = true; h.level = 5; h.skills = {};
      const m = march(s, 'player', mon, 'hunt', 'monster', { militia: 200 }, { heroId: paladin ? 'paladin' : null });
      const lost = 200 - (m.troops.militia ?? 0);
      expect(lost).toBeGreaterThan(0);
      expect(playerTown(s).wounded.militia).toBe(Math.round(lost * (paladin ? 0.85 : 0.8)));
    }
    const s = fresh();
    const mon = s.monsters.find((x) => x.alive && !x.boss)!;
    mon.power = 100;
    const m = march(s, 'player', mon, 'hunt', 'monster', { militia: 100 }, { allianceRole: 'rally', rallyId: 'rm', rallyAllies: [{ owner: 'bot1', troops: { archer: 100 } }] });
    expect(m.troops.militia ?? 0).toBeLessThan(100);
    expect(count(playerTown(s).wounded)).toBe(0);
    expect(count(town(s, 'bot1').wounded)).toBe(0);
  });
  it('Paladin saves troops from dying in hunts and neutral captures, up to 90% wounded', () => {
    for (const kind of ['hunt', 'gate', 'landmark'] as const) {
      for (const level of [5, 30]) {
        const s = fresh();
        const h = s.heroes.find((x) => x.id === 'paladin')!;
        h.unlocked = true; h.level = level; h.skills = {};
        let m: March;
        if (kind === 'hunt') {
          const mon = s.monsters.find((x) => x.alive && !x.boss)!;
          mon.power = 100;
          m = march(s, 'player', mon, 'hunt', 'monster', { militia: 200 }, { heroId: 'paladin' });
          const lost = 200 - (m.troops.militia ?? 0);
          expect(lost).toBeGreaterThan(0);
          expect(playerTown(s).wounded.militia).toBe(Math.round(lost * (level === 5 ? 0.85 : 0.9)));
        } else {
          const hold = kind === 'gate' ? gatesOf(s)[0] : s.landmarks!.find((l) => l.id !== GRAND_PALACE_ID)!;
          hold.owner = 'bot6'; hold.garrison = {};
          m = march(s, 'player', hold, 'capture', kind, { militia: 1000 }, { heroId: 'paladin' });
          const survivors = hold.owner === 'player' ? count(hold.garrison) : count(m.troops);
          const lost = 1000 - survivors;
          expect(lost, kind).toBeGreaterThan(0);
          expect(playerTown(s).wounded.militia, kind).toBe(Math.round(lost * (level === 5 ? 0.7 : 0.9)));
        }
      }
    }
  });
});
