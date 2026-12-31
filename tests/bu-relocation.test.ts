// Load the engine first, as the app does, to reproduce the circular-import initialization order.
import { newGame, playerTown, canRelocateTo, zoneAt, relocationTerrainReason } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { castleSpritesOverlap, MAP_SPACING } from '../src/game/config/world';
import { territoryOwnerAt } from '../src/game/sim/territory';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import { landmarksOf } from '../src/game/sim/landmarks';
import { gatesOf, towersOf } from '../src/game/sim/kingdom';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function clearOfOthers(s: GameState, x: number, y: number, ignoreTownId: string) {
  if (relocationTerrainReason(x, y)) return false;
  const others = [
    ...s.nodes.filter((n) => n.respawnAt === null),
    ...s.monsters.filter((m) => m.alive),
    ...landmarksOf(s), ...gatesOf(s), ...towersOf(s),
  ];
  if (!others.every((o) => Math.hypot(o.x - x, o.y - y) >= MAP_SPACING.castleOther)) return false;
  return s.towns.every((t) => t.id === ignoreTownId || !castleSpritesOverlap(t.x, t.y, x, y));
}

describe('closer castle relocation', () => {
  it('lets sprites sit side by side closer than 230 px without overlapping', () => {
    expect(castleSpritesOverlap(0, 0, 202, 0)).toBe(false);
    expect(castleSpritesOverlap(0, 0, 190, 0)).toBe(true);
    expect(castleSpritesOverlap(0, 0, 0, 210)).toBe(true);
    expect(castleSpritesOverlap(0, 0, 0, 218)).toBe(false);
    expect(castleSpritesOverlap(0, 0, 20, 0)).toBe(true);
  });

  it('allows a Solo relocation beside another castle closer than the old 230 px gap', () => {
    const s = newGame(T0, 42);
    s.tutorial.active = false;
    const me = playerTown(s);
    let found: { x: number; y: number; d: number } | null = null;
    for (const anchor of s.towns) {
      if (anchor === me || zoneAt(anchor.x, anchor.y) !== zoneAt(me.x, me.y)) continue;
      for (const dx of [202, 206, 210, 216, 222]) {
        for (const sign of [1, -1]) {
          const x = anchor.x + sign * dx, y = anchor.y;
          const d = Math.hypot(anchor.x - x, anchor.y - y);
          if (d >= 230) continue;
          if (zoneAt(x, y) !== zoneAt(me.x, me.y)) continue;
          if (!clearOfOthers(s, x, y, me.id)) continue;
          if (s.towns.some((t) => t.id !== me.id && t.id !== anchor.id && castleSpritesOverlap(t.x, t.y, x, y))) continue;
          const chk = canRelocateTo(s, 'player', x, y, s.lastTick);
          if (chk.ok) { found = { x, y, d }; break; }
        }
        if (found) break;
      }
      if (found) break;
    }
    expect(found).toBeTruthy();
    expect(found!.d).toBeLessThan(230);
  });

  it('still rejects a landing that would overlap another castle sprite', () => {
    const s = newGame(T0, 42);
    s.tutorial.active = false;
    const me = playerTown(s);
    const other = s.towns.find((t) => t !== me)!;
    me.x = other.x - 800; me.y = other.y;
    const chk = canRelocateTo(s, 'player', other.x + 30, other.y, s.lastTick);
    expect(chk.ok).toBe(false);
    if (!chk.ok) expect(chk.reason).toMatch(/overlap|another castle/);
  });

  it('rejects relocation into rival alliance territory', () => {
    const s = newGame(T0, 4242);
    s.tutorial.active = false;
    seedLegacyRivalAlliances(s);
    const rival = s.territory!.alliances.find((a) => a.allianceKey !== 'player');
    expect(rival).toBeTruthy();
    const st = rival!.structures.find((x) => x.status === 'intact') ?? rival!.structures[0];
    const me = playerTown(s);
    // Stand in the same zone if possible; otherwise the zone rule may reject first.
    let spot: { x: number; y: number } | null = null;
    for (let r = 0; r <= 180 && !spot; r += 20) {
      for (let i = 0; i < 16; i++) {
        const x = Math.round(st.x + Math.cos(i / 16 * Math.PI * 2) * r);
        const y = Math.round(st.y + Math.sin(i / 16 * Math.PI * 2) * r);
        const owner = territoryOwnerAt(s, x, y);
        const nearCastle = !clearOfOthers(s, x, y, me.id);
        if (owner && owner !== 'player' && !nearCastle && !relocationTerrainReason(x, y)) { spot = { x, y }; break; }
      }
    }
    expect(spot).toBeTruthy();
    me.x = spot!.x + 700; me.y = spot!.y + 40;
    const chk = canRelocateTo(s, 'player', spot!.x, spot!.y, s.lastTick);
    expect(chk.ok).toBe(false);
    if (!chk.ok) { console.log('REASON', chk.reason, 'zone', zoneAt(spot!.x, spot!.y), zoneAt(me.x, me.y)); expect(chk.reason).toMatch(/rival alliance territory/); }
  });
});
