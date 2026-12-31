// Bot behavior simulation harness: runs Solo and Multiplayer worlds for several in-game days and prints metrics.
// Run with: BOT_SIM=1 npx vitest run tests/bu-bot-sim.test.ts
import { describe, it, expect } from 'vitest';
import { newGame, tick, storageCap, botDiag } from '../src/game/sim/engine';
import { createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, projectStateForPlayer } from '../src/game/sim/multiplayer';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 9, 0, 0).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const RES = ['food', 'wood', 'stone', 'gold'] as const;
const RUN = !!process.env.BOT_SIM;
const DAYS = Number(process.env.BOT_SIM_DAYS ?? 3);

interface Metrics {
  mode: string; seed: number; overflowWaste: number; overflowShare: number; blocked: number; attempts: number;
  structureAttacks: number; structureWins: number; structureWinRate: number; watchposts: number; territoryStructures: number;
  trades: number; botTrades: number; crashes: number; maxBotResourceRatio: number; botResourceTotal: number; ms: number;
}

const isBot = (s: GameState, id: string) => s.bots.some((b) => b.id === id);

function collect(s: GameState, m: Metrics, seenMarches: Set<string>, seenTrades: Set<string>, prevCargo: Map<string, { owner: string; cargo: Record<string, number> }>) {
  // Overflow: cargo on returning gather marches that will not fit (cap * 1.5 ceiling on return).
  const live = new Set<string>();
  for (const march of s.marches) {
    live.add(march.id);
    if (!isBot(s, march.owner)) continue;
    if (!seenMarches.has(march.id)) {
      seenMarches.add(march.id);
    }
  }
  void prevCargo; void live;
  for (const t of s.towns) {
    if (!isBot(s, t.owner)) continue;
    const cap = storageCap(t);
    for (const k of RES) if (t.resources[k] > cap) m.overflowWaste += t.resources[k] - cap;
  }
}

function finish(s: GameState, m: Metrics) {
  const tw = s.territoryWars;
  m.structureAttacks = tw?.attacks ?? 0;
  m.structureWins = tw?.burns ?? 0;
  m.structureWinRate = m.structureAttacks ? m.structureWins / m.structureAttacks : 0;
  const sts = (s.territory?.alliances ?? []).flatMap((a) => a.structures);
  m.territoryStructures = sts.length;
  m.watchposts = sts.filter((x) => x.kind === 'watchpost').length;
  const hist = s.trade?.history ?? [];
  m.trades = hist.length;
  m.botTrades = hist.filter((h) => isBot(s, h.seller) || isBot(s, h.buyer)).length;
  let total = 0, maxRatio = 0;
  for (const t of s.towns) {
    if (!isBot(s, t.owner)) continue;
    const cap = storageCap(t);
    for (const k of RES) {
      const v = t.resources[k];
      if (!Number.isFinite(v) || v < 0) m.crashes++;
      total += v;
      maxRatio = Math.max(maxRatio, v / Math.max(1, cap));
    }
  }
  m.botResourceTotal = Math.round(total);
  m.maxBotResourceRatio = Math.round(maxRatio * 100) / 100;
}

function runSolo(seed: number): Metrics {
  const m: Metrics = { mode: 'solo', seed, overflowWaste: 0, overflowShare: 0, blocked: 0, attempts: 0, structureAttacks: 0, structureWins: 0, structureWinRate: 0, watchposts: 0, territoryStructures: 0, trades: 0, botTrades: 0, crashes: 0, maxBotResourceRatio: 0, botResourceTotal: 0, ms: 0 };
  const t0 = performance.now();
  botDiag.enabled = true; botDiag.blocked = 0; botDiag.attempts = 0;
  const s = newGame(T0, seed);
  s.tutorial.active = false;
  const seen = new Set<string>(), trades = new Set<string>(), cargo = new Map();
  const end = T0 + (DAYS * 24 * HOUR) / Math.max(1, s.speed);
  try {
    for (let now = T0 + 5 * MIN; now <= end; now += 5 * MIN) {
      tick(s, now);
      collect(s, m, seen, trades, cargo);
    }
  } catch (e) { m.crashes++; console.error(e); }
  m.blocked = botDiag.blocked; m.attempts = botDiag.attempts;
  finish(s, m);
  m.ms = Math.round(performance.now() - t0);
  return m;
}

function runMp(seed: number): Metrics {
  const m: Metrics = { mode: 'mp', seed, overflowWaste: 0, overflowShare: 0, blocked: 0, attempts: 0, structureAttacks: 0, structureWins: 0, structureWinRate: 0, watchposts: 0, territoryStructures: 0, trades: 0, botTrades: 0, crashes: 0, maxBotResourceRatio: 0, botResourceTotal: 0, ms: 0 };
  const t0 = performance.now();
  botDiag.enabled = true; botDiag.blocked = 0; botDiag.attempts = 0;
  const w = createMultiplayerWorld(seed, T0);
  joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Tester', now: T0 });
  const seen = new Set<string>(), trades = new Set<string>(), cargo = new Map();
  const steps = (DAYS * 24 * 60) / 5 / Math.max(1, w.state.speed);
  try {
    for (let i = 0; i < steps; i++) {
      tickMultiplayerWorld(w, 5 * 60);
      collect(w.state, m, seen, trades, cargo);
    }
  } catch (e) { m.crashes++; console.error(e); }
  m.blocked = botDiag.blocked; m.attempts = botDiag.attempts;
  finish(w.state, m);
  // Secrecy: the projected view must not reveal bot minds or trade cooldowns.
  const view = projectStateForPlayer(w, 'u1');
  for (const b of view.bots ?? []) {
    if (b.personality !== 'steward' || b.sleepStart !== 0 || b.sleepEnd !== 0 || b.nextLoginAt !== 0 || b.war) m.crashes += 1000;
  }
  if (view.trade?.botNextAt && Object.keys(view.trade.botNextAt).length) m.crashes += 1000;
  if (JSON.stringify(view).includes('relocCheckAt') || JSON.stringify(view).includes('botRelocCheckAt')) m.crashes += 1000;
  const reportText = JSON.stringify(view.reports ?? []);
  if (/personality|sleepStart|nextLoginAt/i.test(reportText)) m.crashes += 1000;
  m.ms = Math.round(performance.now() - t0);
  return m;
}

describe.skipIf(!RUN)('bot simulation harness', () => {
  it('runs several in-game days in Solo and Multiplayer', () => {
    const out: Metrics[] = [];
    for (const seed of [5, 11]) { out.push(runSolo(seed)); out.push(runMp(seed)); }
    console.log('BOT_SIM_RESULT ' + JSON.stringify(out));
    for (const m of out) expect(m.crashes).toBe(0);
  }, 1_800_000);
});
