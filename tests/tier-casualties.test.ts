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

import { docksOf } from '../src/game/sim/trade';

import { battleCasualties, tierCasualties, retreatSurvivors, CASUALTY_ORDER_TEXT } from '../src/game/sim/tierCasualties';
import { UNITS, UNIT_IDS } from '../src/game/config/units';

function tierOrder(sent: Troops, losses: Troops) {
  let active = 6;
  for (const tier of [1, 2, 3, 4, 5]) {
    const units = UNIT_IDS.filter((u) => UNITS[u].tier === tier);
    const have = units.reduce((n, u) => n + (sent[u] ?? 0), 0);
    const lost = units.reduce((n, u) => n + (losses[u] ?? 0), 0);
    for (const u of units) {
      expect(losses[u] ?? 0).toBeGreaterThanOrEqual(0);
      expect(losses[u] ?? 0).toBeLessThanOrEqual(sent[u] ?? 0);
    }
    if (tier > active) expect(lost, 'higher tier T' + tier).toBe(0);
    if (lost < have && active === 6) active = tier;
  }
}
const diff = (a: Troops, b: Troops | undefined): Troops => {
  const out: Troops = {};
  for (const u of UNIT_IDS) { const n = (a[u] ?? 0) - (b?.[u] ?? 0); if (n > 0) out[u] = n; }
  return out;
};
const add = (...ts: (Troops | undefined)[]): Troops => {
  const out: Troops = {};
  for (const t of ts) if (t) for (const u of UNIT_IDS) if (t[u]) out[u] = (out[u] ?? 0) + t[u]!;
  return out;
};
const oldTotal = (t: Troops, f: number) => UNIT_IDS.reduce((n, u) => n + Math.max(0, Math.min(t[u] ?? 0, Math.round((t[u] ?? 0) * f))), 0);

describe('lowest-tier-first battle casualties', () => {
  it('takes every troop of a lower tier before moving up and preserves total casualties', () => {
    const t: Troops = { militia: 10, archer: 10, spearman: 20, knight: 30, royalGuard: 20, kingsChampion: 10 };
    expect(tierCasualties(t, 0)).toEqual({});
    expect(tierCasualties(t, 11)).toEqual({ militia: 6, archer: 5 });
    expect(tierCasualties(t, 30)).toEqual({ militia: 10, archer: 10, spearman: 10 });
    expect(tierCasualties(t, 100)).toEqual(t);
    for (const f of [0, 0.01, 0.1, 0.35, 0.6, 0.9, 1]) {
      const l = battleCasualties(t, f);
      expect(count(l)).toBe(oldTotal(t, f));
      tierOrder(t, l);
    }
    expect(retreatSurvivors({ militia: 10, spearman: 10, knight: 10 }, 15)).toEqual({ spearman: 5, knight: 10 });
  });

  it('city battles protect higher tiers on both sides and keep wounded ratios', () => {
    const s = fresh();
    const d = town(s, 'bot6');
    const def: Troops = { militia: 20, spearman: 20, halberdier: 150 };
    const atk: Troops = { militia: 20, spearman: 20, knight: 120 };
    d.troops = { ...def };
    const m = march(s, 'player', d, 'attack', 'town', { ...atk });
    const al = diff(atk, m.troops), dl = diff(def, d.troops);
    expect(count(al)).toBeGreaterThan(0);
    expect(count(dl)).toBeGreaterThan(0);
    tierOrder(atk, al); tierOrder(def, dl);
    for (const u of UNIT_IDS) {
      expect(playerTown(s).wounded[u] ?? 0).toBe(Math.round((al[u] ?? 0) * 0.4));
      expect(d.wounded[u] ?? 0).toBe(Math.round((dl[u] ?? 0) * 0.8));
    }
    const r = s.reports.find((x) => x.battleDetail?.battle === 'attack')!;
    expect(r.battleDetail!.notes).toContain(CASUALTY_ORDER_TEXT);
  });

  it('monsters: solo hunts and rallies lose lower tiers first', () => {
    for (const rally of [false, true]) {
      const s = fresh();
      const mon = s.monsters.find((x) => x.alive && !x.boss)!;
      mon.power = 2500;
      const atk: Troops = { militia: 10, spearman: 150 };
      const allied: Troops = { archer: 10, crossbowman: 150 };
      const m = march(s, 'player', mon, 'hunt', 'monster', { ...atk }, rally ? { allianceRole: 'rally', rallyId: 'rm', rallyAllies: [{ owner: 'bot1', troops: { ...allied } }] } : {});
      const back = rally ? s.marches.find((x) => x.owner === 'bot1' && x.phase === 'returning')!.troops : {};
      const sent = rally ? add(atk, allied) : atk;
      const losses = diff(sent, add(m.troops, back));
      expect(count(losses)).toBeGreaterThan(0);
      // Independent rounding among rally participants can leave one troop.
      if (!rally) tierOrder(sent, losses);
      else {
        expect(back.crossbowman ?? 0).toBeLessThanOrEqual(150);
        if ((losses.spearman ?? 0) + (losses.crossbowman ?? 0) > 0) {
          expect((losses.militia ?? 0) + (losses.archer ?? 0)).toBeGreaterThanOrEqual(19);
        }
      }
    }
  });

  it('alliance structures: attackers and defending reinforcements follow the combined tier order', () => {
    const s = fresh();
    const st = structure(s, 'bot6', [
      { owner: 'bot6', troops: { militia: 30, royalGuard: 30 } },
      { owner: 'bot5', troops: { spearman: 40 } },
    ]);
    const before = { ...st.garrison };
    const atk: Troops = { militia: 15, spearman: 15, knight: 100 };
    const a = { ...atk };
    const r = resolveStructureAttack(s, 'player', st.id, a, s.lastTick)!;
    tierOrder(atk, r.atkLoss);
    tierOrder(before, r.defLoss);
    if (!r.win) expect(diff(before, st.garrison)).toEqual(r.defLoss);
    expect(count(r.atkLoss)).toBeGreaterThan(0);
  });

  it('gates, Watch-Towers, Docks and landmarks use the same order', () => {
    for (const kind of ['gate', 'tower', 'dock', 'landmark'] as const) {
      const s = fresh();
      if (kind === 'tower') s.lastTick = new Date(2026, 5, 7, 12, 0, 0).getTime();
      const lm = s.landmarks!.find((l) => l.id !== GRAND_PALACE_ID)!;
      const hold = kind === 'gate' ? gatesOf(s)[0] : kind === 'tower' ? towersOf(s)[0] : kind === 'dock' ? docksOf(s)[0] : lm;
      const def: Troops = { militia: 20, spearman: 200, knight: 20 };
      hold.owner = 'bot6'; hold.garrison = { ...def };
      const target = { id: hold.id, x: (hold as { x?: number }).x ?? 0, y: (hold as { y?: number }).y ?? 0 };
      const atk: Troops = { militia: 10, spearman: 80 };
      const m = march(s, 'player', target, 'capture', kind, { ...atk });
      expect(hold.owner, kind).toBe('bot6');
      tierOrder(atk, diff(atk, m.troops));
      tierOrder(def, diff(def, hold.garrison));
      expect(count(diff(def, hold.garrison)), kind).toBeGreaterThan(0);
    }
  });

  it('rallies treat all participants as one side', () => {
    const s = fresh();
    const d = town(s, 'bot6');
    d.troops = { militia: 300 };
    const leader: Troops = { knight: 80 };
    const ally: Troops = { militia: 30, spearman: 100 };
    Object.assign(town(s, 'bot1'), { x: d.x, y: d.y });
    const m = march(s, 'player', d, 'attack', 'town', { ...leader }, { allianceRole: 'rally', rallyId: 'r', rallyAllies: [{ owner: 'bot1', troops: { ...ally } }] });
    const allyBack = s.marches.find((x) => x.owner === 'bot1' && x.phase === 'returning')!.troops;
    expect(m.troops.knight).toBe(80);
    expect(allyBack.militia ?? 0).toBeLessThan(30);
    tierOrder(add(leader, ally), diff(add(leader, ally), add(m.troops, allyBack)));
  });

  it('reinforced cities lose lower-tier reinforcements before higher-tier home troops', () => {
    const s = fresh();
    const p = playerTown(s);
    p.buildings.embassy = 5;
    expect(createAlliance(s, 'Test Alliance', 'TST', T0)).toBeNull();
    diploOf(s, 'bot1').trust = 80;
    expect(inviteAndAccept(s, 'bot1', T0)).toBeNull();
    const a = allianceOf(s);
    p.troops = { militia: 10, knight: 100 };
    const home = { ...p.troops };
    const aid: Troops = { militia: 30, archer: 10, spearman: 30 };
    a.embassyGarrison.push({ id: 'e1', from: 'bot1', troops: { ...aid }, arrivedAt: T0, leavesAt: T0 + 3_600_000 });
    march(s, 'bot6', p, 'attack', 'town', { militia: 300 });
    const sent = add(home, aid);
    const losses = diff(sent, add(p.troops, a.embassyGarrison[0]?.troops));
    expect(count(losses)).toBeGreaterThan(0);
    tierOrder(sent, losses);
    expect(p.troops.knight).toBe(100);
    const detail = s.reports.find((r) => r.battleDetail)?.battleDetail;
    expect(detail).toBeTruthy();
    expect(detail!.defenderCasualties.reduce((n, c) => n + c.wounded + c.lost, 0)).toBe(count(losses));
  });
});
