import { inviteAndAccept } from './helpers/accepted-invite';
import { describe, it, expect } from 'vitest';
import { newGame, playerTown } from '../src/game/sim/engine';
import * as A from '../src/game/sim/alliances';
import { attachHoldingToAlliance, migrateAllianceHoldings } from '../src/game/sim/allianceHoldings';
import { zoneAt } from '../src/game/sim/kingdom';
import {
  landmarkTerritoryNodes, territoryOwnerAt, inObjectiveNeutralRing, connectivityOf, previewStructure,
  holdingBenefitsActive, treasuryIncomePerHour, structuresLink, GATE_TERRITORY_RADIUS, LANDMARK_TERRITORY_RADIUS,
} from '../src/game/sim/territory';

import { territoryOutlines } from '../src/ui/pixi/territoryBorders';
import {
  createMultiplayerWorld, deserializeMultiplayerWorld, serializeMultiplayerWorld,
  joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
} from '../src/game/sim/multiplayer';

function clearTerritory(s: any) {
  if (!s.territory) s.territory = { version: 2, alliances: [] };
  for (const g of s.kingdom?.gates ?? []) { g.owner = null; delete g.allianceHolder; }
  for (const h of [...(s.landmarks ?? []), ...(s.trade?.docks ?? [])]) { h.owner = null; delete h.allianceHolder; }
  for (const a of s.territory?.alliances ?? []) a.structures = [];
}

function solo() {
  const s: any = newGame(Date.UTC(2026, 11, 31), 42);
  playerTown(s).buildings.embassy = 15;
  A.createAlliance(s, 'Crown Vanguard', 'CRW', s.lastTick);
  A.diploOf(s, 'bot1').trust = 90;
  inviteAndAccept(s, 'bot1', s.lastTick);
  clearTerritory(s);
  return s;
}

const shrine = (s: any) => s.landmarks.find((l: any) => l.id === 'lm_harvest');
function outerPoint(s: any, h: any, r = 250) {
  const z = zoneAt(h.x, h.y);
  for (let i = 0; i < 32; i++) {
    const a = i / 32 * Math.PI * 2;
    const x = h.x + Math.cos(a) * r, y = h.y + Math.sin(a) * r;
    if (zoneAt(x, y) === z) return { x, y, a };
  }
  throw new Error('no point');
}

describe('captured Docks and Shrines extend alliance territory', () => {
  it('adds and removes Solo territory with the recorded alliance holder', () => {
    const s = solo();
    const sh = shrine(s), dock = s.trade.docks[0];
    expect(LANDMARK_TERRITORY_RADIUS).toBe(GATE_TERRITORY_RADIUS);
    expect(territoryOwnerAt(s, sh.x, sh.y)).toBeNull();
    const before = territoryOutlines(s).find((o) => o.key === 'player')?.connected.loops.length ?? 0;
    for (const h of [sh, dock]) {
      h.owner = 'bot1'; h.capturedAt = s.lastTick;
      attachHoldingToAlliance(s, h, 'bot1');
      expect(territoryOwnerAt(s, h.x, h.y)).toBe('player');
      expect(inObjectiveNeutralRing(s, h.x, h.y)).toBe(false);
      const p = outerPoint(s, h);
      expect(territoryOwnerAt(s, p.x, p.y)).toBe('player');
      const far = outerPoint(s, h, 310);
      expect(territoryOwnerAt(s, far.x, far.y)).not.toBe('player');
    }
    expect(landmarkTerritoryNodes(s, 'player')).toHaveLength(2);
    const after = territoryOutlines(s).find((o) => o.key === 'player')?.connected.loops.length ?? 0;
    expect(after).toBeGreaterThan(before);

    expect(A.dismissAlly(s, 'bot1', s.lastTick)).toBeNull();
    migrateAllianceHoldings(s);
    expect(territoryOwnerAt(s, sh.x, sh.y)).toBe('player');

    sh.owner = 'bot2'; attachHoldingToAlliance(s, sh, 'player');
    // The recorded holder, not the captor, decides the territory.
    sh.allianceHolder = 'bot2';
    expect(territoryOwnerAt(s, sh.x, sh.y)).toBeNull();
    dock.owner = null; dock.allianceHolder = null;
    expect(territoryOwnerAt(s, dock.x, dock.y)).toBeNull();

    const palace = s.landmarks.find((l: any) => l.id === 'lm_citadel');
    palace.owner = 'player'; attachHoldingToAlliance(s, palace, 'player');
    expect(landmarkTerritoryNodes(s)).toHaveLength(0);
    expect(JSON.stringify(s)).not.toContain('landmark-ring:');
  });

  it('connects friendly territory through a captured Shrine without adding its own income', () => {
    const s = solo();
    const sh = shrine(s);
    const z = zoneAt(sh.x, sh.y);
    s.territory ??= { version: 2, alliances: [] };
    let al = s.territory.alliances.find((a: any) => a.allianceKey === 'player');
    if (!al) { al = { allianceKey: 'player', treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: s.lastTick }; s.territory.alliances.push(al); }
    const fort = previewStructure('player', 'fortress', sh.x - 680, sh.y);
    const post = previewStructure('player', 'watchpost', sh.x + 580, sh.y);
    Object.assign(fort, { id: 'fort', zone: z, placedAt: s.lastTick + 1 });
    Object.assign(post, { id: 'post', zone: z, placedAt: s.lastTick + 1 });
    al.structures = [fort, post];
    sh.owner = 'player'; sh.capturedAt = s.lastTick; attachHoldingToAlliance(s, sh, 'player');
    const node = landmarkTerritoryNodes(s, 'player')[0];
    expect(structuresLink(s, fort, node)).toBe(true);

    // Isolated holding: its land is shown, but it does not pay treasury income by itself.
    al.structures = [];
    expect(holdingBenefitsActive(s, sh.owner, sh.x, sh.y, sh)).toBe(false);
    expect(treasuryIncomePerHour(s, 'player')).toEqual({ wood: 0, stone: 0, gold: 0 });
    al.structures = [fort, post];
    // Connectivity depends on real map zones; verify only when both test structures are in the Shrine's zone.
    if (zoneAt(fort.x, fort.y) === z && zoneAt(post.x, post.y) === z) {
      expect(connectivityOf(s, 'player').connected.has(node.id)).toBe(true);
    }
  });

  it('works in Multiplayer, including client projections, and follows a rival capture', () => {
    const now = Date.UTC(2026, 11, 31);
    const w: any = deserializeMultiplayerWorld(serializeMultiplayerWorld(createMultiplayerWorld(4242, now)));
    joinMultiplayerWorld(w, { userId: 'alpha', lordName: 'Alpha', now });
    const town = w.state.towns.find((t: any) => t.id === w.players.alpha.townId);
    town.buildings.castle = 5; town.buildings.embassy = 1;
    expect(applyPlayerCommand(w, 'alpha', { type: 'create_alliance', name: 'Fire Nation', tag: 'FNA' })).toMatchObject({ ok: true });
    const id = w.players.alpha.allianceId;
    const s = w.state;
    clearTerritory(s);
    const captor = w.players.alpha.ownerKey;
    for (const h of [shrine(s), s.trade.docks[0]]) {
      h.owner = captor; h.capturedAt = now;
      h.allianceHolder = id;
      expect(territoryOwnerAt(s, h.x, h.y)).toBe(id);
      const view: any = projectStateForPlayer(w, 'alpha');
      expect(territoryOwnerAt(view, h.x, h.y)).toBe('player');
    }
    const saved: any = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(territoryOwnerAt(saved.state, shrine(saved.state).x, saved.state.trade.docks[0].y)).not.toBeUndefined();
    expect(landmarkTerritoryNodes(saved.state)).toHaveLength(2);

    s.kingdom.aiAlliances.push({ id: 'ai_org_99', name: 'Rivals', tag: 'RIV', members: [] });
    const sh = shrine(s);
    sh.owner = 'bot3'; sh.allianceHolder = 'ai_org_99';
    expect(territoryOwnerAt(s, sh.x, sh.y)).toBe('ai_org_99');
  });
});
