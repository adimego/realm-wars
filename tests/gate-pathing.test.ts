// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import { newGame, tick, startMarch, beginReturn, playerTown, reconcileMarchRoutes } from '../src/game/sim/engine';
import { allianceKeyOf, computeMarchPathForState, findMarchPathForState, gatesOf, zoneAt, zoneCenter } from '../src/game/sim/kingdom';
import { isAllianceKey } from '../src/game/sim/humanAlliances';
import { maskBlockedAt, maskZoneAt } from '../src/game/config/zoneMask';
import { gateShape } from '../src/game/sim/gateShape';
import { pathLength } from '../src/game/sim/pathing';
import { computeTradeRoute } from '../src/game/sim/tradeRoutes';
import { loadGame, saveGame } from '../src/game/save/save';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, serializeMultiplayerWorld,
  deserializeMultiplayerWorld, migrateMultiplayerWorld, humanTown,
} from '../src/game/sim/multiplayer';
import type { GameState, March, Point } from '../src/game/sim/types';
import { giveAlliance, connectHoldings } from './rulesFixture';

const T0 = new Date(2026, 11, 25, 12, 0, 0).getTime();
const oldRoute: Point[] = [
  { x: 4340, y: 1800 }, { x: 5456, y: 1744 }, { x: 5520, y: 1808 },
  { x: 5680, y: 2256 }, { x: 5552, y: 2384 }, { x: 3696, y: 3568 },
  { x: 3280, y: 3504 }, { x: 3216, y: 3120 }, { x: 3360, y: 2251 },
];

let base: GameState | null = null;
function world(): GameState {
  base ??= newGame(T0, 11);
  const s = structuredClone(base);
  s.marches = [];
  for (const g of gatesOf(s)) g.owner = null;
  return s;
}

function crossings(path: readonly Point[]): number[][] {
  const out: number[][] = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 8));
    let prev = maskZoneAt(a.x, a.y);
    for (let j = 1; j <= n; j++) {
      const z = maskZoneAt(a.x + (b.x - a.x) * j / n, a.y + (b.y - a.y) * j / n);
      if (z !== prev) { out.push([prev, z]); prev = z; }
    }
  }
  return out;
}

function assertLegal(s: GameState, owner: string, path: readonly Point[]) {
  for (const [a, b] of crossings(path)) {
    const gate = gatesOf(s).find((g) => (g.a === a && g.b === b) || (g.a === b && g.b === a));
    expect(gate, 'crossing ' + a + ' -> ' + b).toBeDefined();
    const key = allianceKeyOf(s, owner);
    expect(isAllianceKey(s, key), owner + ' has no alliance at ' + gate!.name).toBe(true);
    expect(gate!.owner !== null && allianceKeyOf(s, gate!.owner) === key, owner + ' crossed closed ' + gate!.name).toBe(true);
  }
}

function prepare(s: GameState, owner: string, x = 4340, y = 1800) {
  const t = s.towns.find((q) => q.owner === owner)!;
  t.x = x; t.y = y;
  t.troops = { militia: 10 };
  t.scouts = 10;
  return t;
}

function legacy(m: Partial<March> & Pick<March, 'owner' | 'fromTownId'>): March {
  return {
    id: 'legacy-route', kind: 'capture', phase: 'outbound', targetId: 'gate_o6_7', targetType: 'gate',
    sx: 4340, sy: 1800, tx: 3360, ty: 2251, path: oldRoute.map((p) => ({ ...p })),
    departAt: T0, arriveAt: T0 + 60 * 60_000, troops: { militia: 7 }, heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '',
    ...m,
  };
}

describe('gate attack routing on the real map', () => {
  it.each(['player', 'bot'])('sends %s from Northvale to the near side of the Westmere–Northvale Rim Pass', (who) => {
    const s = world();
    const owner = who === 'player' ? 'player' : s.bots[0].id;
    const t = prepare(s, owner);
    const g = gatesOf(s).find((q) => q.id === 'gate_o6_7')!;
    const key = giveAlliance(s, owner);
    connectHoldings(s, key, [g]);

    expect(startMarch(s, owner, { kind: 'capture', targetId: g.id, troops: { militia: 10 }, heroId: null }, T0)).toBeNull();
    const m = s.marches.find((q) => q.owner === owner)!;
    expect(m.path!.length).toBeGreaterThanOrEqual(2);
    expect(crossings(m.path!)).toEqual([]);
    expect(pathLength(m.path!)).toBeLessThan(1000);
    const end = m.path![m.path!.length - 1];
    expect(zoneAt(end.x, end.y)).toBe(7);
    expect(maskBlockedAt(end.x, end.y)).toBe(false);
    expect(Math.hypot(end.x - g.x, end.y - g.y)).toBeLessThan(500);

    // A scouting party also approaches from the Northvale side.
    expect(startMarch(s, owner, { kind: 'scout', targetId: g.id, troops: {}, scouts: 1, heroId: null }, T0)).toBeNull();
    const scout = s.marches.find((q) => q.owner === owner && q.kind === 'scout')!;
    expect(crossings(scout.path!)).toEqual([]);

    beginReturn(s, m, m.tx, m.ty, T0 + 1000);
    expect(m.phase).toBe('returning');
    expect([m.sx, m.sy]).toEqual([end.x, end.y]);
    expect([m.tx, m.ty]).toEqual([t.x, t.y]);
    expect(crossings(m.path!)).toEqual([]);
  });

  it('attacks every gate from both bordering zones without crossing closed gates', () => {
    const s = world();
    const bot = s.bots[0].id;
    for (const owner of ['player', bot]) {
      for (const g of gatesOf(s)) {
        for (const side of gateShape(g).sides) {
          const town = s.towns.find((t) => zoneAt(t.x, t.y) === side.zone)
            ?? s.nodes.find((n) => zoneAt(n.x, n.y) === side.zone)!;
          expect(town).toBeDefined();
          const p = findMarchPathForState(s, owner, town.x, town.y, g.x, g.y, g.id);
          expect(p, owner + ' -> ' + g.name + ' from ' + side.zone).not.toBeNull();
          expect(crossings(p!)).toEqual([]);
          expect(zoneAt(p![p!.length - 1].x, p![p!.length - 1].y)).toBe(side.zone);
        }
      }
    }
  });

  it('prefers the attacker side even when the attacker alliance holds the surrounding gates', () => {
    const s = world();
    giveAlliance(s);
    for (const g of gatesOf(s)) g.owner = 'player';
    const g = gatesOf(s).find((q) => q.id === 'gate_o6_7')!;
    const p = computeMarchPathForState(s, 'player', 4340, 1800, g.x, g.y, g.id);
    expect(crossings(p)).toEqual([]);
    expect(pathLength(p)).toBeLessThan(1000);
  });
});

describe('all army routes obey gate control', () => {
  it('never crosses a neutral or rival gate, and crosses gates held by the same alliance', () => {
    const s = world();
    const bot = s.bots[0].id;
    const rival = s.bots[1].id;
    giveAlliance(s, rival);
    const targets = Array.from({ length: 13 }, (_, z) => {
      const t = s.towns.find((q) => zoneAt(q.x, q.y) === z)
        ?? s.nodes.find((q) => zoneAt(q.x, q.y) === z)!;
      return t ?? zoneCenter(z);
    });

    let allowedCrossings = 0;
    for (const mode of ['neutral', 'rival', 'own'] as const) {
      for (const owner of ['player', bot]) {
        if (mode === 'own') giveAlliance(s, owner);
        for (const g of gatesOf(s)) g.owner = mode === 'neutral' ? null : mode === 'rival' ? rival : owner;
        for (const from of [0, 3, 5, 7, 9, 11, 12]) {
          for (const to of [1, 2, 4, 6, 7, 8, 10, 12]) {
            const a = targets[from], b = targets[to];
            const p = findMarchPathForState(s, owner, a.x, a.y, b.x, b.y);
            if (from !== to && mode !== 'own') {
              expect(p, mode + ': ' + owner + ' ' + from + ' -> ' + to).toBeNull();
            } else {
              expect(p, mode + ': ' + owner + ' ' + from + ' -> ' + to).not.toBeNull();
            }
            if (p) {
              assertLegal(s, owner, p);
              allowedCrossings += crossings(p).length;
            }
            const back = computeMarchPathForState(s, owner, a.x, a.y, b.x, b.y, undefined, true);
            assertLegal(s, owner, back);
          }
        }
        if (mode === 'own' && owner === 'player') {
          // Leave the player alliance intact; the next owner is checked separately below.
          break;
        }
      }
      if (mode === 'own') break;
    }

    giveAlliance(s, bot);
    for (const g of gatesOf(s)) g.owner = bot;
    const p = computeMarchPathForState(s, bot, targets[7].x, targets[7].y, targets[11].x, targets[11].y);
    expect(crossings(p)).toEqual([[7, 11]]);
    assertLegal(s, bot, p);

    // Holding a gate personally without an alliance still gives no passage.
    const lone = s.bots[2].id;
    for (const g of gatesOf(s)) g.owner = lone;
    expect(findMarchPathForState(s, lone, targets[7].x, targets[7].y, targets[11].x, targets[11].y)).toBeNull();
    expect(allowedCrossings).toBeGreaterThan(0);
  }, 60000);

  it('keeps trade caravans able to cross closed gates', () => {
    const s = world();
    const a = s.towns.find((t) => zoneAt(t.x, t.y) === 7)!;
    const b = prepare(s, s.bots[0].id, 5580, 3000);
    const middle = s.nodes.find((n) => zoneAt(n.x, n.y) === 11)!;
    b.x = middle.x; b.y = middle.y;
    const route = computeTradeRoute(s, a.owner, b.owner, 7, 11);
    expect(route).toBeTruthy();
    expect(route.travelMs).toBeGreaterThan(0);
  });

  it('returns trapped armies home intact when there is no legal return route', () => {
    const s = world();
    const t = prepare(s, 'player');
    const m = legacy({ owner: 'player', fromTownId: t.id });
    s.marches.push(m);
    beginReturn(s, m, 5680, 2360, T0 + 1000);
    expect(s.marches.some((q) => q.id === m.id)).toBe(false);
    expect(t.troops.militia).toBe(17);
  });
});

describe('in-flight march migration', () => {
  it('reroutes a saved Solo march from its current position before offline time advances', () => {
    const s = world();
    const t = prepare(s, 'player');
    s.marches.push(legacy({ owner: 'player', fromTownId: t.id }));
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    saveGame(storage, s);
    const loaded = loadGame(storage, T0 + 60_000).state;
    const m = loaded.marches.find((q) => q.id === 'legacy-route')!;
    expect(m).toBeDefined();
    expect(m.phase).toBe('outbound');
    expect(crossings(m.path!)).toEqual([]);
    expect(pathLength(m.path!)).toBeLessThan(1000);
    expect(loaded.towns.find((q) => q.id === t.id)!.troops.militia).toBe(10);
  });

  it('restores a stranded Solo army and its allies exactly once', () => {
    const s = world();
    const t = prepare(s, 'player');
    const ally = prepare(s, s.bots[0].id, 5580, 900);
    // Place the army in Silverglen, beyond the closed Northvale gate.
    const index = 3;
    const before = pathLength(oldRoute.slice(0, index + 1));
    const fraction = before / pathLength(oldRoute);
    const m = legacy({ owner: 'player', fromTownId: t.id, rallyAllies: [{ owner: ally.owner, troops: { militia: 4 } }] });
    s.marches.push(m);
    const now = T0 + Math.round(fraction * (m.arriveAt - m.departAt)) + 1;
    const result = reconcileMarchRoutes(s, now);
    expect(result.restored).toBe(1);
    expect(s.marches).toHaveLength(0);
    expect(t.troops.militia).toBe(17);
    expect(ally.troops.militia).toBe(14);
    reconcileMarchRoutes(s, now);
    expect(playerTown(s).troops.militia).toBe(17);
  });

  it('turns an army back during play if a gate ahead changes hands', () => {
    const s = world();
    const t = prepare(s, 'player');
    giveAlliance(s);
    const g = gatesOf(s).find((q) => q.id === 'gate_m7_11')!;
    g.owner = 'player';
    const target = s.nodes.find((n) => zoneAt(n.x, n.y) === 11)!;
    expect(startMarch(s, 'player', { kind: 'gather', targetId: target.id, troops: { militia: 5 }, heroId: null }, T0)).toBeNull();
    const m = s.marches.find((q) => q.owner === 'player')!;
    expect(crossings(m.path!)).toEqual([[7, 11]]);
    g.owner = null;
    tick(s, T0 + 10_000);
    const after = s.marches.find((q) => q.id === m.id);
    if (after) {
      expect(after.phase).toBe('returning');
      assertLegal(s, 'player', after.path!);
    } else {
      expect(t.troops.militia).toBe(10);
    }
  });

  it('uses the near side for Multiplayer commands and migrates saved Multiplayer marches', () => {
    const w = createMultiplayerWorld(42, T0);
    joinMultiplayerWorld(w, { userId: 'alice', lordName: 'Alice' });
    const t = humanTown(w, 'alice')!;
    t.x = 4340; t.y = 1800; t.scouts = 10;
    for (const g of gatesOf(w.state)) g.owner = null;

    const res = applyPlayerCommand(w, 'alice', { type: 'send_scout', targetId: 'gate_o6_7', count: 1 });
    expect(res).toEqual({ ok: true });
    const owner = w.players.alice.ownerKey;
    const scout = w.state.marches.find((m) => m.owner === owner && m.kind === 'scout')!;
    expect(crossings(scout.path!)).toEqual([]);

    w.state.marches.push(legacy({ owner, fromTownId: t.id }));
    const loaded = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(loaded, T0);
    const m = loaded.state.marches.find((q) => q.id === 'legacy-route')!;
    expect(m.phase).toBe('outbound');
    expect(crossings(m.path!)).toEqual([]);
    expect(pathLength(m.path!)).toBeLessThan(1000);
  });
});
