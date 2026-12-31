import { newGame } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { botBuildingWeight, botResearchWeight, botPickGatherNode, botPickMonster, weightedPick } from '../src/game/sim/botBrain';
import { chooseAllianceResearch, isHumanAllianceKey, botStructureOdds, allianceTerritory } from '../src/game/sim/territory';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

function botTown(s: GameState) {
  const b = s.bots[0];
  return { b, t: s.towns.find((x) => x.owner === b.id)! };
}

describe('smarter bot economy', () => {
  it('prefers the Warehouse when storage is nearly full', () => {
    const s = newGame(T0, 5);
    const { t } = botTown(s);
    t.resources = { food: 100, wood: 100, stone: 100, gold: 100 };
    const low = botBuildingWeight(t, 'warehouse', 'steward', 5000);
    t.resources = { food: 4900, wood: 100, stone: 100, gold: 100 };
    const high = botBuildingWeight(t, 'warehouse', 'steward', 5000);
    expect(high).toBeGreaterThan(low * 2);
  });

  it('prefers the Hospital after heavy wounds', () => {
    const s = newGame(T0, 5);
    const { t } = botTown(s);
    t.buildings.hospital = 1;
    t.wounded = {};
    const healthy = botBuildingWeight(t, 'hospital', 'raider', 5000);
    t.wounded = { militia: 500 };
    expect(botBuildingWeight(t, 'hospital', 'raider', 5000)).toBeGreaterThan(healthy * 2);
  });

  it('stewards value the Marketplace more than raiders, and personalities differ on research', () => {
    const s = newGame(T0, 5);
    const { t } = botTown(s);
    t.buildings.castle = 6;
    expect(botBuildingWeight(t, 'marketplace', 'steward', 5000)).toBeGreaterThan(botBuildingWeight(t, 'marketplace', 'raider', 5000));
    expect(botResearchWeight(t, 'scoutDefense', 'castellan', 5000)).toBeGreaterThan(botResearchWeight(t, 'scoutDefense', 'steward', 5000));
    expect(botResearchWeight(t, 'logistics', 'steward', 5000)).toBeGreaterThan(botResearchWeight(t, 'logistics', 'raider', 5000));
  });

  it('weightedPick respects weights', () => {
    const items = ['a', 'b'];
    expect(weightedPick(items, (x) => (x === 'b' ? 1 : 0), 0.5)).toBe('b');
    expect(weightedPick(items, (x) => (x === 'a' ? 1 : 0), 0.5)).toBe('a');
  });
});

describe('smarter bot gathering and hunting', () => {
  it('gathers the resource the bot is short on and skips nodes when storage is nearly full', () => {
    const s = newGame(T0, 5);
    const { b, t } = botTown(s);
    const cap = 5000;
    t.resources = { food: 4500, wood: 200, stone: 4500, gold: 4500 };
    const near = s.nodes.filter((n) => dist(n.x, n.y, t.x, t.y) < 1100 && n.respawnAt === null);
    const nodes = near.slice(0, 2);
    if (nodes.length === 2) {
      nodes[0].kind = 'food'; nodes[1].kind = 'wood';
      nodes[0].gathererMarchId = null; nodes[1].gathererMarchId = null;
      const pick = botPickGatherNode(s, b.id, t, nodes, cap, 'steward', 0.5, dist);
      expect(pick?.kind).toBe('wood');
    }
    t.resources = { food: 4800, wood: 4800, stone: 4800, gold: 4800 };
    expect(botPickGatherNode(s, b.id, t, s.nodes, cap, 'steward', 0.5, dist)).toBeNull();
  });

  it('only hunts monsters the party can beat', () => {
    const s = newGame(T0, 5);
    const { b, t } = botTown(s);
    const mons = s.monsters.filter((m) => m.alive && !m.boss && dist(m.x, m.y, t.x, t.y) < 900);
    if (!mons.length) return;
    expect(botPickMonster(s, b.id, t, mons, () => 1, 0.5, dist, () => false)).toBeNull();
    const strong = botPickMonster(s, b.id, t, mons, (m) => m.power * 3, 0.5, dist, () => false);
    expect(strong).not.toBeNull();
  });
});

describe('bot territory and alliance research', () => {
  it('estimates structure odds from the garrison', () => {
    const s = newGame(T0, 5);
    const st = (s.territory?.alliances ?? []).flatMap((a) => a.structures)[0];
    if (!st) return;
    st.garrison = { militia: 100 };
    const weak = botStructureOdds({ militia: 20 }, st);
    const strong = botStructureOdds({ militia: 400 }, st);
    expect(strong).toBeGreaterThan(weak);
    expect(strong).toBeGreaterThan(1);
  });

  it('recognises human alliances and bot alliances', () => {
    const s = newGame(T0, 5);
    expect(isHumanAllianceKey(s, 'player')).toBe(true);
    for (const ai of s.kingdom?.aiAlliances ?? []) expect(isHumanAllianceKey(s, ai.id)).toBe(false);
  });

  it('chooses repair research when structures are damaged', () => {
    const s = newGame(T0, 5);
    const a = (s.territory?.alliances ?? []).find((x) => x.allianceKey !== 'player') ?? allianceTerritory(s, 'player');
    if (!a || !a.structures.length) return;
    for (const st of a.structures) st.status = 'burning';
    let repairs = 0;
    for (let i = 0; i < 60; i++) if (chooseAllianceResearch(s, a, ['treasury_income', 'repair_mastery']) === 'repair_mastery') repairs++;
    expect(repairs).toBeGreaterThan(35);
  });
});
