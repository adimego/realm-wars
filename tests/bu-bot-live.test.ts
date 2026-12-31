// Live-world copy harness (read-only copy stored outside the repo). BOT_LIVE=1 npx vitest run tests/bu-bot-live.test.ts
import { describe, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { tick, storageCap, botDiag } from '../src/game/sim/engine';
import { migrateMultiplayerWorld, tickMultiplayerWorld, projectStateForPlayer } from '../src/game/sim/multiplayer';
import { isTerritoryTouchingTarget, allianceTerritory } from '../src/game/sim/territory';
import { allianceKeyOf, gatesOf } from '../src/game/sim/kingdom';
import type { GameState } from '../src/game/sim/types';
import type { MultiplayerWorld } from '../src/game/sim/multiplayer';

const MIN = 60_000, HOUR = 60 * MIN;
const RES = ['food', 'wood', 'stone', 'gold'] as const;
const RUN = !!process.env.BOT_LIVE;
const DAYS = Number(process.env.BOT_SIM_DAYS ?? 3);
const FILE = process.env.BOT_LIVE_FILE ?? '/workspace/rw-bu-e-data/worlds.json';

function load(): MultiplayerWorld {
  const rows = JSON.parse(readFileSync(FILE, 'utf8'));
  const w = structuredClone(rows[0].world) as MultiplayerWorld;
  migrateMultiplayerWorld(w, w.state.lastTick);
  return w;
}
const isBot = (s: GameState, id: string) => s.bots.some((b) => b.id === id);

function gateGaps(s: GameState) {
  const out: { key: string; near: number; touching: number }[] = [];
  for (const a of s.territory?.alliances ?? []) {
    const key = a.allianceKey;
    let near = 0, touching = 0;
    for (const g of gatesOf(s)) {
      if (g.owner !== null && allianceKeyOf(s, g.owner) === key) continue;
      const d = Math.min(...a.structures.map((st) => Math.hypot(st.x - g.x, st.y - g.y)), Infinity);
      if (d < 1100) { near++; if (isTerritoryTouchingTarget(s, key, g.x, g.y)) touching++; }
    }
    out.push({ key, near, touching });
  }
  return out;
}

describe.skipIf(!RUN)('live world copy', () => {
  it('simulates the live world and measures tick time', () => {
    const w0 = load();
    const s0 = w0.state;
    console.log('LIVE_START', JSON.stringify({ towns: s0.towns.length, bots: s0.bots.length, lastTick: new Date(s0.lastTick).toISOString(), alliances: s0.territory?.alliances.map((a) => ({ key: a.allianceKey, n: a.structures.length, posts: a.structures.filter((x) => x.kind === 'watchpost').length })), gates: gateGaps(s0), listings: s0.trade?.listings.length, history: s0.trade?.history.length }));

    // Tick performance: 6 hours of real time in 1-minute steps, repeated.
    const perf: number[] = [];
    for (let rep = 0; rep < 3; rep++) {
      const w = load();
      const t = performance.now();
      for (let i = 0; i < 360; i++) tickMultiplayerWorld(w, 60);
      perf.push(Math.round((performance.now() - t) / 360 * 1000) / 1000);
    }

    const w = load();
    botDiag.enabled = true; botDiag.blocked = 0; botDiag.attempts = 0;
    const s = w.state;
    const start = s.lastTick;
    const steps = (DAYS * 24 * 60) / 5 / Math.max(1, s.speed);
    let overflow = 0, crashes = 0, samples = 0;
    const resSeries: number[] = [];
    try {
      for (let i = 0; i < steps; i++) {
        tickMultiplayerWorld(w, 5 * 60);
        let tot = 0;
        for (const t of s.towns) {
          if (!isBot(s, t.owner)) continue;
          const cap = storageCap(t);
          for (const k of RES) { const v = t.resources[k]; if (!Number.isFinite(v) || v < 0) crashes++; tot += v; if (v > cap) overflow += v - cap; }
        }
        samples++;
        if (i % 12 === 0) resSeries.push(Math.round(tot));
      }
    } catch (e) { crashes++; console.error(e); }
    const diag = { blocked: botDiag.blocked, attempts: botDiag.attempts }; console.log("DIAG", JSON.stringify(botDiag), steps);
    const sts = (s.territory?.alliances ?? []).flatMap((a) => a.structures);
    const tw = s.territoryWars;
    let secrecy = 'ok';
    for (const uid of Object.keys(w.players)) {
      const view = projectStateForPlayer(w, uid);
      for (const b of view.bots ?? []) if (b.personality !== 'steward' || b.sleepStart !== 0 || b.nextLoginAt !== 0 || b.war) secrecy = 'LEAK bots';
      if (view.trade?.botNextAt && Object.keys(view.trade.botNextAt).length) secrecy = 'LEAK trade';
      const txt = JSON.stringify(view.reports ?? []);
      if (/personality|sleepStart|nextLoginAt/i.test(txt)) secrecy = 'LEAK reports';
    }
    const hist = s.trade?.history ?? [];
    console.log('LIVE_RESULT', JSON.stringify({
      days: DAYS, hours: Math.round((s.lastTick - start) / HOUR), perfMsPerTick: perf,
      overflowPerSample: Math.round(overflow / Math.max(1, samples)), blocked: diag.blocked, attempts: diag.attempts,
      structureAttacks: tw?.attacks ?? 0, structureBurns: tw?.burns ?? 0, rallies: tw?.rallies ?? 0,
      structures: sts.length, watchposts: sts.filter((x) => x.kind === 'watchpost').length,
      trades: hist.length, crashes, secrecy, resSeries,
      gates: gateGaps(s),
      alliances: s.territory?.alliances.map((a) => ({ key: a.allianceKey, n: a.structures.length, research: a.research })),
    }));
    void tick; void allianceTerritory;
  }, 1_800_000);
});
