// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newGame, playerTown, researchCost, researchBaseCost, startResearch, cancelQueueJob, townOf, tick } from '../src/game/sim/engine';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, humanTown, deserializeMultiplayerWorld } from '../src/game/sim/multiplayer';
import { RESEARCH, RESEARCH_IDS } from '../src/game/config/research';
import { RESEARCH_COST_TIERS } from '../src/game/config/researchCosts';
import { ALLIANCE_RESEARCH_LIST, allianceResearchCost } from '../src/game/config/allianceResearch';
import { cleanRound, interpGeo, splitByMix, RESEARCH_COST_ANCHORS } from '../src/game/config/progression';
import { MARKET_REF_VALUE } from '../src/game/sim/trade';
import { INCOME_GATE, WATCHPOST_COST_BASE } from '../src/game/sim/territory';
import { LANDMARK_TREASURY_INCOME } from '../src/game/sim/landmarks';
import { ResearchCostHelp } from '../src/ui/BuildingHelp';
import type { Res, Town } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12).getTime();
const KEYS = ['food', 'wood', 'stone', 'gold'] as const;
type C = Partial<Res>;
const total = (c: C) => KEYS.reduce((n, k) => n + (c[k] ?? 0), 0);
const value = (c: C) => KEYS.reduce((n, k) => n + (c[k] ?? 0) * MARKET_REF_VALUE[k], 0);
const oldCost = (r: (typeof RESEARCH_IDS)[number], l: number) =>
  splitByMix(cleanRound(researchBaseCost(r) * interpGeo(RESEARCH_COST_ANCHORS, l)), RESEARCH[r].baseCost);

function prepare(t: Town) {
  t.buildings.castle = 25;
  t.buildings.academy = 25;
  t.buildings.warehouse = 25;
  t.resources = { food: 100000, wood: 100000, stone: 100000, gold: 100000 };
  t.researchQueue = [];
  t.researchNext = null;
  t.research.farming = 12;
}

describe('gold-weighted research costs', () => {
  it('raises the gold share by tier while preserving market value', () => {
    expect(RESEARCH_COST_TIERS.map((t) => t.gold)).toEqual([null, 0.2, 0.35, 0.42, 0.5]);
    for (const r of RESEARCH_IDS) for (let l = 1; l <= RESEARCH[r].maxLevel; l++) {
      const c = researchCost(r, l), old = oldCost(r, l);
      if (l <= 5) { expect(c).toEqual(old); continue; }
      const tier = RESEARCH_COST_TIERS.find((t) => l >= t.min && l <= t.max)!;
      expect(Math.abs(c.gold / total(c) - tier.gold!)).toBeLessThan(0.01);
      expect(Math.abs(value(c) - value(old))).toBeLessThanOrEqual(Math.max(4, value(old) * 0.002));
      expect(total(c)).toBeLessThan(total(old));
      for (const k of KEYS) { expect(Number.isInteger(c[k])).toBe(true); expect(c[k]).toBeGreaterThanOrEqual(0); }
    }
  });

  it('applies the Academy discount to the new costs', () => {
    const s = newGame(T0, 5), p = playerTown(s);
    p.buildings.academy = 25;
    const c = researchCost('farming', 25);
    expect(researchCost('farming', 25, p)).toEqual(Object.fromEntries(KEYS.map((k) => [k, Math.floor(c[k] * 0.9 + 1e-9)])));
  });

  it('makes alliance research about 40% gold at the same market value', () => {
    for (const def of ALLIANCE_RESEARCH_LIST) for (let l = 1; l <= def.maxLevel; l++) {
      const mult = Math.pow(def.costGrowth, l - 1);
      const r10 = (n: number) => Math.max(10, Math.round(n / 10) * 10);
      const old = { wood: r10(def.baseCost.wood * mult), stone: r10(def.baseCost.stone * mult), gold: r10(def.baseCost.gold * mult) };
      const c = allianceResearchCost(def.id, l);
      expect(Math.abs(c.gold / total(c) - 0.4)).toBeLessThan(0.01);
      expect(Math.abs(value(c) - value(old))).toBeLessThanOrEqual(25);
      expect(c.wood).toBeLessThan(old.wood);
      expect(Math.abs(c.stone / total(c) - 0.4)).toBeLessThan(0.01);
      expect(Math.abs(c.wood / total(c) - 0.2)).toBeLessThan(0.01);
    }
    expect(INCOME_GATE).toEqual({ wood: 60, stone: 245, gold: 75 });
    expect(INCOME_GATE.gold).toBeLessThan(160);
    expect(LANDMARK_TREASURY_INCOME.shrine).toEqual({ wood: 55, stone: 55, gold: 115 });
    expect(Math.abs(value(WATCHPOST_COST_BASE) - value({ wood: 2400, stone: 2700, gold: 750 }))).toBeLessThanOrEqual(20);
    expect(WATCHPOST_COST_BASE.stone).toBeGreaterThan(WATCHPOST_COST_BASE.wood);
    expect(WATCHPOST_COST_BASE.gold).toBeGreaterThan(750);
    expect(LANDMARK_TREASURY_INCOME.shrine.gold).toBeLessThan(320);
    expect(LANDMARK_TREASURY_INCOME.shrine.gold).toBeGreaterThan(LANDMARK_TREASURY_INCOME.shrine.wood);
  });

  it.each(['solo', 'multiplayer', 'computer'] as const)('charges the new cost in %s', (mode) => {
    if (mode === 'multiplayer') {
      const w = createMultiplayerWorld(42, T0);
      joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
      const p = humanTown(w, 'alice')!;
      prepare(p);
      const before = { ...p.resources };
      expect(applyPlayerCommand(w, 'alice', { type: 'start_research', research: 'farming' })).toEqual({ ok: true });
      const after = humanTown(w, 'alice')!;
      const cost = researchCost('farming', 13, after);
      expect(after.researchQueue[0].paid).toEqual(cost);
      for (const k of KEYS) expect(before[k] - after.resources[k]).toBe(cost[k]);
      const loaded = deserializeMultiplayerWorld(JSON.stringify(w));
      expect(humanTown(loaded, 'alice')!.researchQueue[0].paid).toEqual(cost);
      return;
    }
    const s = newGame(T0, 5);
    s.tutorial.active = false;
    const owner = mode === 'solo' ? 'player' : s.bots[0].id;
    const t = townOf(s, owner)!;
    prepare(t);
    const before = { ...t.resources };
    expect(startResearch(s, owner, 'farming', T0)).toBeNull();
    expect(startResearch(s, owner, 'farming', T0)).toBeNull();
    const a = researchCost('farming', 13, t), b = researchCost('farming', 14, t);
    expect(t.researchQueue[0].paid).toEqual(a);
    expect(t.researchNext!.paid).toEqual(b);
    for (const k of KEYS) expect(before[k] - t.resources[k]).toBe(a[k] + b[k]);
  });

  it.each([true, false])('preserves and refunds previously paid research (recorded payment: %s)', (recorded) => {
    const s = newGame(T0, 5);
    s.tutorial.active = false;
    const p = playerTown(s);
    prepare(p);
    p.buildings.academy = 20;
    const active = oldCost('farming', 13), next = oldCost('farming', 14);
    p.researchQueue = [{ research: 'farming', toLevel: 13, startedAt: T0, endsAt: T0 + 3600000, ...(recorded ? { paid: { ...active } } : {}) }];
    p.researchNext = { research: 'farming', toLevel: 14, paid: { ...next } };
    if (!recorded) delete (p.researchNext as { paid?: Res }).paid;
    p.resources = { food: 0, wood: 0, stone: 0, gold: 0 };
    expect(cancelQueueJob(s, 'research', 1, T0)).toBeNull();
    expect(p.resources).toEqual(next);
    p.resources = { food: 0, wood: 0, stone: 0, gold: 0 };
    expect(cancelQueueJob(s, 'research', 0, T0)).toBeNull();
    expect(p.resources).toEqual(Object.fromEntries(KEYS.map((k) => [k, Math.floor(active[k] / 2)])));
  });

  it('promotes previously paid queued research without charging again', () => {
    const s = newGame(T0, 5);
    s.tutorial.active = false;
    const p = playerTown(s);
    prepare(p);
    const next = oldCost('farming', 14);
    p.researchQueue = [{ research: 'farming', toLevel: 13, startedAt: T0, endsAt: T0 + 60000, paid: oldCost('farming', 13) }];
    p.researchNext = { research: 'farming', toLevel: 14, paid: { ...next } };
    tick(s, T0 + 61000);
    expect(p.research.farming).toBe(13);
    expect(p.researchQueue[0].paid).toEqual(next);
  });

  it('shows the research cost mix in Academy Help', () => {
    const html = renderToStaticMarkup(createElement(ResearchCostHelp));
    expect(html).toContain('Lv 11–15');
    expect(html).toContain('35%');
    expect(html).toContain('50%');
    expect(html).toContain('Alliance Research');
  });
});
