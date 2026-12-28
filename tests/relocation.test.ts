import { describe, it, expect } from 'vitest';
import {
  newGame, playerTown, zoneAt, zoneBounds, gatesOf, openSpotNear, startMarch,
  relocationBlockReason, relocationCooldownLeft, canRelocateTo, relocateTown, relocationZones,
  forwardZonesFor, botConsiderRelocation, reachableZones, PROMISED_LAND,
} from '../src/game/sim/engine';
import { footprintOnBlocked, GRAND_PALACE_CENTER, MAP_W } from '../src/game/config/world';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';

const MIN = 60_000;
const FRI = new Date(2026, 11, 25, 12, 0, 0).getTime();

function mem(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function spotIn(s: GameState, zone: number, dx = 0, dy = 0, at = FRI) {
  const b = zoneBounds(zone);
  const cx = (b.x0 + b.x1) / 2 + dx, cy = (b.y0 + b.y1) / 2 + dy;
  // With 15-20 bots per outer zone only small gaps remain, so scan the zone on a fine grid for the valid spot nearest the target.
  let best: { x: number; y: number } | null = null, bd = Infinity;
  for (let y = b.y0; y < b.y1; y += 20) for (let x = b.x0; x < b.x1; x += 20) {
    if (zoneAt(x, y) !== zone) continue;
    const d = Math.hypot(x - cx, y - cy);
    if (d < bd && canRelocateTo(s, 'player', x, y, at).ok) { best = { x, y }; bd = d; }
  }
  return best ?? openSpotNear(s, cx, cy, 'castle', zone);
}

function adjacentMiddle(s: GameState, z: number) {
  const g = gatesOf(s).find((g) => g.kind === 'border' && (g.a === z || g.b === z))!;
  return { mid: g.a === z ? g.b : g.a, gate: g };
}

describe('castle relocation', () => {
  it('allows a free relocation to an open spot in the same zone and starts the cooldown', () => {
    const s = newGame(FRI, 11);
    const p = playerTown(s);
    const z = zoneAt(p.x, p.y);
    expect(relocationBlockReason(s, 'player', FRI)).toBeNull();
    const spot = spotIn(s, z, 300, 250);
    expect(canRelocateTo(s, 'player', spot.x, spot.y, FRI)).toEqual({ ok: true, zone: z });
    expect(relocateTown(s, 'player', spot.x, spot.y, FRI).ok).toBe(true);
    expect([p.x, p.y]).toEqual([spot.x, spot.y]);
    expect(p.lastRelocatedAt).toBe(FRI);
    expect(s.reports.some((r) => r.title === 'Castle relocated')).toBe(true);
    // 4 game hours = 12 real minutes at Standard speed
    expect(relocationCooldownLeft(s, 'player', FRI)).toBe(12 * MIN);
    expect(relocationBlockReason(s, 'player', FRI + 11 * MIN)).toMatch(/cooldown/);
    expect(relocationBlockReason(s, 'player', FRI + 12 * MIN)).toBeNull();
    const again = spotIn(s, z, -300, -200, FRI + 13 * MIN);
    expect(relocateTown(s, 'player', again.x, again.y, FRI + 5 * MIN).ok).toBe(false);
    expect([p.x, p.y]).toEqual([spot.x, spot.y]);
    expect(relocateTown(s, 'player', again.x, again.y, FRI + 13 * MIN).ok).toBe(true);
  });

  it('rejects a Middle Zone until the alliance holds the connecting outer gate, then allows it', () => {
    const s = newGame(FRI, 12);
    const p = playerTown(s);
    const z = zoneAt(p.x, p.y);
    const { mid, gate } = adjacentMiddle(s, z);
    gate.owner = null;
    const spot = spotIn(s, mid);
    const locked = canRelocateTo(s, 'player', spot.x, spot.y, FRI);
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.reason).toMatch(/must capture/);
    expect(relocationZones(s, 'player')).not.toContain(mid);
    gate.owner = 'player';
    expect(relocationZones(s, 'player')).toContain(mid);
    expect(canRelocateTo(s, 'player', spot.x, spot.y, FRI)).toEqual({ ok: true, zone: mid });
    expect(relocateTown(s, 'player', spot.x, spot.y, FRI).ok).toBe(true);
    expect(zoneAt(p.x, p.y)).toBe(mid);
  });

  it('allows The Promised Land only once the alliance holds a Promised Land gate', () => {
    const s = newGame(FRI, 13);
    const p = playerTown(s);
    for (const g of gatesOf(s)) g.owner = null;
    for (const g of gatesOf(s)) if (g.kind === 'border') g.owner = 'player';
    const spot = spotIn(s, PROMISED_LAND, 1200, 0);
    expect(canRelocateTo(s, 'player', spot.x, spot.y, FRI).ok).toBe(false);
    const hz = zoneAt(p.x, p.y);
    const mid = adjacentMiddle(s, hz).mid;
    gatesOf(s).find((g) => g.kind === 'promised' && (g.a === mid || g.b === mid))!.owner = 'player';
    expect(reachableZones(s, 'player', hz).has(PROMISED_LAND)).toBe(true);
    // Scan the Promised Land for a spot that passes every relocation rule (spacing is dense around the Palace).
    let ok = spotIn(s, PROMISED_LAND, 1200, 0);
    outer: for (let y = 3000; y < 8000; y += 40) for (let x = 4500; x < 10000; x += 40) {
      if (zoneAt(x, y) === PROMISED_LAND && canRelocateTo(s, 'player', x, y, FRI).ok) { ok = { x, y }; break outer; }
    }
    expect(canRelocateTo(s, 'player', ok.x, ok.y, FRI)).toEqual({ ok: true, zone: PROMISED_LAND });
  });

  it('rejects water, the Grand Palace plaza, map edges and overlaps with other objects', () => {
    const s = newGame(FRI, 14);
    for (const g of gatesOf(s)) g.owner = 'player';
    expect(canRelocateTo(s, 'player', GRAND_PALACE_CENTER.x + 380, GRAND_PALACE_CENTER.y + 200, FRI).ok).toBe(false);
    expect(canRelocateTo(s, 'player', GRAND_PALACE_CENTER.x, GRAND_PALACE_CENTER.y, FRI).ok).toBe(false);
    expect(canRelocateTo(s, 'player', 10, 10, FRI).ok).toBe(false);
    expect(canRelocateTo(s, 'player', MAP_W + 5, 100, FRI).ok).toBe(false);
    let blocked = 0;
    for (let y = 100; y < 5300; y += 40) for (let x = 100; x < 7100; x += 40) {
      if (footprintOnBlocked(x, y, 'castle')) { blocked++; expect(canRelocateTo(s, 'player', x, y, FRI).ok).toBe(false); }
    }
    expect(blocked).toBeGreaterThan(10);
    const other = s.towns.find((t) => t.owner !== 'player' && !footprintOnBlocked(t.x + 30, t.y + 30, 'castle'))!;
    const ov = canRelocateTo(s, 'player', other.x + 30, other.y + 30, FRI);
    expect(ov.ok).toBe(false);
    if (!ov.ok) expect(ov.reason).toMatch(/another castle/);
    const node = s.nodes.find((n) => n.respawnAt === null)!;
    expect(canRelocateTo(s, 'player', node.x, node.y + 20, FRI).ok).toBe(false);
    const mon = s.monsters.find((m) => m.alive)!;
    expect(canRelocateTo(s, 'player', mon.x, mon.y + 20, FRI).ok).toBe(false);
    const gate = gatesOf(s)[0];
    expect(canRelocateTo(s, 'player', gate.x, gate.y, FRI).ok).toBe(false);
  });

  it('rejects relocation while armies are out or the castle is under siege', () => {
    const s = newGame(FRI, 15);
    const p = playerTown(s);
    const z = zoneAt(p.x, p.y);
    const spot = spotIn(s, z, 300, 250);
    p.troops = { militia: 60, archer: 20 };
    const node = s.nodes.find((n) => n.respawnAt === null && zoneAt(n.x, n.y) === z && !n.gathererMarchId)!;
    expect(startMarch(s, 'player', { kind: 'gather', targetId: node.id, troops: { militia: 10 }, heroId: null }, FRI)).toBeNull();
    expect(s.marches.some((m) => m.owner === 'player')).toBe(true);
    expect(relocationBlockReason(s, 'player', FRI)).toMatch(/field|gatherers/);
    const r = relocateTown(s, 'player', spot.x, spot.y, FRI);
    expect(r.ok).toBe(false);
    s.marches = s.marches.filter((m) => m.owner !== 'player');
    node.gathererMarchId = null;
    expect(relocationBlockReason(s, 'player', FRI)).toBeNull();
    p.siegeId = 'sg_test';
    s.sieges.push({ id: 'sg_test', attacker: s.towns.find((t) => t.owner !== 'player')!.owner, attackerMarchId: 'm_x', targetTownId: p.id, startedAt: FRI, endsAt: FRI + 60 * MIN, troops: { militia: 5 }, heroId: null, relief: [], alertedAt: FRI });
    expect(relocationBlockReason(s, 'player', FRI)).toMatch(/siege/);
    expect(relocateTown(s, 'player', spot.x, spot.y, FRI).ok).toBe(false);
  });

  it('keeps saves backward compatible: old saves without lastRelocatedAt load and can relocate', () => {
    const s = newGame(FRI, 16);
    const st = mem();
    saveGame(st, s);
    const raw = JSON.parse(st.getItem('realm-wars-save-v1')!);
    const loaded = loadGame(st, FRI + MIN).state;
    expect(loaded.towns.length).toBeGreaterThan(0);
    expect(playerTown(loaded).lastRelocatedAt).toBeUndefined();
    expect(relocationBlockReason(loaded, 'player', FRI + MIN)).toBeNull();
    void raw;
  });

  it('AI forward staging moves an awake bot into a higher zone its alliance opened, respecting the rules', () => {
    const s = newGame(FRI, 17);
    const bot = s.bots[0];
    const bt = s.towns.find((t) => t.owner === bot.id)!;
    const z = zoneAt(bt.x, bt.y);
    s.marches = s.marches.filter((m) => m.owner !== bot.id);
    for (const g of gatesOf(s)) g.owner = null;
    expect(forwardZonesFor(s, bot.id)).toEqual([]);
    // no gate held: never stages
    expect(botConsiderRelocation(s, bot.id, FRI, () => 0)).toBe(false);
    const { mid, gate } = adjacentMiddle(s, z);
    gate.owner = bot.id;
    expect(forwardZonesFor(s, bot.id)).toContain(mid);
    // modest chance: a high roll declines
    expect(botConsiderRelocation(s, bot.id, FRI, () => 0.99)).toBe(false);
    expect(zoneAt(bt.x, bt.y)).toBe(z);
    // busy armies block staging
    s.marches.push({ id: 'mb', owner: bot.id, kind: 'gather', phase: 'outbound', fromTownId: bt.id, targetId: 'x', targetType: 'node', sx: bt.x, sy: bt.y, tx: bt.x, ty: bt.y, departAt: FRI, arriveAt: FRI + MIN, troops: {}, heroId: null, cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: '' });
    expect(botConsiderRelocation(s, bot.id, FRI, () => 0)).toBe(false);
    s.marches = s.marches.filter((m) => m.owner !== bot.id);
    expect(botConsiderRelocation(s, bot.id, FRI, () => 0)).toBe(true);
    expect(zoneAt(bt.x, bt.y)).toBe(mid);
    expect(footprintOnBlocked(bt.x, bt.y, 'castle')).toBe(false);
    expect(bt.lastRelocatedAt).toBe(FRI);
    // cooldown applies to bots too
    for (const g of gatesOf(s)) if (g.kind === 'promised') g.owner = bot.id;
    expect(botConsiderRelocation(s, bot.id, FRI + 5 * MIN, () => 0)).toBe(false);
    // bot relocation is not announced in the player's reports
    expect(s.reports.some((r) => r.title === 'Castle relocated')).toBe(false);
  });
});
