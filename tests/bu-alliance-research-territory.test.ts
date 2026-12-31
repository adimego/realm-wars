import { describe, it, expect } from 'vitest';
import { newGame, playerTown, createAlliance, gatesOf, landmarksOf, zoneAt } from '../src/game/sim/engine';
import { allianceMemberMax, botAllianceMemberMax, ALLIANCE_MEMBER_MAX_CAP } from '../src/game/config/alliance';
import {
  ALLIANCE_RESEARCH_LIST, allianceResearchCost, allianceResearchDurationMs,
  allianceResearchDescription, allianceResearchCurrentBonus,
  allianceBuildSpeedMult, allianceTreasuryIncomeMult, allianceRepairCostMult,
  allianceGarrisonDefenseBonus, allianceWatchpostCapBonus, allianceFireResponseMult,
} from '../src/game/config/allianceResearch';
import {
  FORTRESS_RADIUS, WATCHPOST_RADIUS, LINK_OVERLAP, TARGET_ATTACH_RANGE, OBJECTIVE_NEUTRAL_RADIUS,
  GATE_STRUCTURE_CLEARANCE, WATCHPOST_CAP_BASE, WATCHPOST_CAP_MAX, WATCHPOST_CAP_HARD_MAX,
  territoryState, allianceTerritory, startAllianceResearch, processTerritory, watchpostCap,
  watchpostBuildMs, treasuryIncomePerHour, emergencyRepairCost, allianceStructureGarrisonDefense,
  allianceResearchFeed, activeAllianceResearch, migrateTerritoryV2, connectivityOf, structuresLink,
  territoryOwnerAt, canPlaceWatchpost, isTerritoryTouchingTarget, inObjectiveNeutralRing,
  previewStructure, botConsiderTerritory, seedAllianceTerritory, gameMinMs, DISCONNECT_CRUMBLE_GAME_MIN,
  type TerritoryStructure,
} from '../src/game/sim/territory';
import { embassyAllySlots } from '../src/game/sim/city';
import { createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer } from '../src/game/sim/multiplayer';
import { seedLegacyRivalAlliances } from './legacyAlliances';

const T0 = new Date(2026, 11, 30, 12, 0, 0).getTime();

function soloWithAlliance() {
  const s = newGame(T0, 7777);
  seedLegacyRivalAlliances(s, false);
  const p = playerTown(s);
  p.buildings.castle = 10;
  p.buildings.embassy = 10;
  expect(createAlliance(s, 'Fire Nation', 'FNA', T0)).toBeNull();
  const ts = territoryState(s);
  let a = ts.alliances.find((x) => x.allianceKey === 'player');
  if (!a) {
    a = { allianceKey: 'player', treasury: { wood: 500_000, stone: 500_000, gold: 500_000 }, structures: [], incomeAt: T0, breaches: [] };
    ts.alliances.push(a);
  } else {
    a.treasury = { wood: 500_000, stone: 500_000, gold: 500_000 };
  }
  const fort = previewStructure('player', 'fortress', p.x + 220, p.y);
  fort.id = 'af_test';
  fort.placedAt = T0;
  a.structures.push(fort);
  return { s, a, fort };
}

describe('Alliance Research Tree', () => {
  it('funds from treasury, runs one project at a time, records feed, and raises member cap 5 -> 10 while bots stay at 5', () => {
    const { s, a } = soloWithAlliance();
    expect(allianceMemberMax(s, 'player')).toBe(5);
    expect(embassyAllySlots(10, s)).toBe(4);
    expect(botAllianceMemberMax()).toBe(5);

    const w0 = a.treasury.wood;
    const cost1 = allianceResearchCost('member_capacity', 1);
    expect(startAllianceResearch(s, 'player', 'member_capacity', T0)).toBeNull();
    expect(a.treasury.wood).toBe(w0 - cost1.wood);
    expect(activeAllianceResearch(s, 'player')?.targetLevel).toBe(1);
    expect(allianceResearchFeed(s, 'player')[0]?.text).toMatch(/started Alliance Roster Lv 1/);

    // Cannot run two projects simultaneously.
    expect(startAllianceResearch(s, 'player', 'build_speed', T0)).toMatch(/already researching/);

    // Complete Lv 1..5
    let now = T0;
    for (let lv = 1; lv <= 5; lv++) {
      if (lv > 1) expect(startAllianceResearch(s, 'player', 'member_capacity', now)).toBeNull();
      const dur = allianceResearchDurationMs('member_capacity', lv);
      now += dur;
      processTerritory(s, now);
      expect(allianceMemberMax(s, 'player')).toBe(5 + lv);
      expect(embassyAllySlots(10, s)).toBe(4 + lv);
    }
    expect(allianceMemberMax(s, 'player')).toBe(ALLIANCE_MEMBER_MAX_CAP);
    expect(botAllianceMemberMax()).toBe(5);
    expect(startAllianceResearch(s, 'player', 'member_capacity', now)).toMatch(/max level/);
  });

  it('applies watchpost slots, build speed, treasury income, repair mastery, and garrison defense effects', () => {
    const { s, a, fort } = soloWithAlliance();
    const baseCap = watchpostCap(s, 'player');
    const baseBuild = watchpostBuildMs(s, 'player');
    const baseInc = treasuryIncomePerHour(s, 'player');
    fort.status = 'burning';
    const baseRepair = emergencyRepairCost(fort, s);
    fort.status = 'intact';
    expect(allianceStructureGarrisonDefense(s, 'player')).toBe(0);

    a.research = {
      watchpost_slots: 3,
      build_speed: 3,
      treasury_income: 3,
      repair_mastery: 3,
      garrison_defense: 3,
    };

    expect(watchpostCap(s, 'player')).toBe(Math.min(WATCHPOST_CAP_HARD_MAX, baseCap + allianceWatchpostCapBonus(a.research)));
    expect(watchpostBuildMs(s, 'player')).toBe(Math.round(baseBuild / allianceBuildSpeedMult(a.research)));
    expect(treasuryIncomePerHour(s, 'player').wood).toBe(Math.round(baseInc.wood * allianceTreasuryIncomeMult(a.research)));
    fort.status = 'burning';
    expect(emergencyRepairCost(fort, s).wood).toBe(Math.round(baseRepair.wood * allianceRepairCostMult(a.research)));
    expect(allianceFireResponseMult(a.research)).toBeCloseTo(1.3);
    expect(allianceStructureGarrisonDefense(s, 'player')).toBeCloseTo(allianceGarrisonDefenseBonus(a.research));
  });

  it('descriptions and bonus summaries match live simulation effect functions', () => {
    for (const def of ALLIANCE_RESEARCH_LIST) {
      const desc = allianceResearchDescription(def.id);
      const cur = allianceResearchCurrentBonus(def.id, 2);
      expect(desc.length).toBeGreaterThan(15);
      expect(cur).not.toBe('Not researched yet');
      expect(desc).not.toMatch(/px/i);
    }
    expect(allianceResearchDescription('member_capacity')).toContain('+1 alliance member slot');
    expect(allianceResearchDescription('watchpost_slots')).toContain('+2 Frontier Watchpost slots');
    expect(allianceResearchDescription('build_speed')).toContain('+10%');
    expect(allianceResearchDescription('treasury_income')).toContain('+12%');
    expect(allianceResearchDescription('repair_mastery')).toContain('-10%');
    expect(allianceResearchDescription('garrison_defense')).toContain('+6%');
  });

  it('bot alliances research automatically without raising member cap, and aiResearchNextAt is redacted in MP projection', () => {
    const w = createMultiplayerWorld(9001, T0);
    seedLegacyRivalAlliances(w.state, false);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Leader', now: T0 });
    joinMultiplayerWorld(w, { userId: 'u2', lordName: 'Member', now: T0 });
    const t1 = w.state.towns.find((t) => t.id === w.players['u1'].townId)!;
    t1.buildings.castle = 8;
    t1.buildings.embassy = 5;
    expect(applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Solar', tag: 'SLR' }).ok).toBe(true);
    const alId = w.alliances[0].id;
    expect(applyPlayerCommand(w, 'u2', { type: 'join_alliance', allianceId: alId }).ok).toBe(true);

    // Give human alliance treasury
    const ts = territoryState(w.state);
    let myTerr = ts.alliances.find((x) => x.allianceKey === alId);
    if (!myTerr) {
      myTerr = { allianceKey: alId, treasury: { wood: 100_000, stone: 100_000, gold: 100_000 }, structures: [], incomeAt: T0, breaches: [] };
      ts.alliances.push(myTerr);
    } else {
      myTerr.treasury = { wood: 100_000, stone: 100_000, gold: 100_000 };
    }

    // Non-leader u2 is refused
    const denied = applyPlayerCommand(w, 'u2', { type: 'game_action', action: 'start_alliance_research', args: ['member_capacity'] });
    expect(denied.ok).toBe(false);
    expect(denied.error).toMatch(/leader/i);

    // Leader u1 succeeds
    const started = applyPlayerCommand(w, 'u1', { type: 'game_action', action: 'start_alliance_research', args: ['member_capacity'] });
    expect(started.ok).toBe(true);

    // Projection exposes mpIsAllianceLeader and hides bot aiResearchNextAt
    const ai = w.state.kingdom!.aiAlliances[0];
    seedAllianceTerritory(w.state, ai.id, T0);
    const aiTerr = allianceTerritory(w.state, ai.id)!;
    aiTerr.treasury = { wood: 100_000, stone: 100_000, gold: 100_000 };
    aiTerr.aiNextAt = 0;
    aiTerr.aiResearchNextAt = 0;
    botConsiderTerritory(w.state, ai.members[0], T0 + 1000);
    expect(aiTerr.activeResearch).toBeTruthy();
    expect(aiTerr.activeResearch!.id).not.toBe('member_capacity');

    const vLeader = projectStateForPlayer(w, 'u1');
    const vMember = projectStateForPlayer(w, 'u2');
    expect(vLeader.mpIsAllianceLeader).toBe(true);
    expect(vMember.mpIsAllianceLeader).toBe(false);
    for (const al of vLeader.territory?.alliances ?? []) {
      expect(al.aiResearchNextAt).toBeUndefined();
      expect(al.aiNextAt).toBeUndefined();
    }

    // Advance time to complete member_capacity Lv 1 -> allianceMemberMax becomes 6
    const dur = allianceResearchDurationMs('member_capacity', 1);
    processTerritory(w.state, w.state.lastTick + dur + 1000);
    expect(allianceMemberMax(w, alId)).toBe(6);
  });
});

describe('Territory Rework v2 & Migration', () => {
  it('enforces neutral no-claim rings around gates/landmarks and lets multiple alliances contest the same gate', () => {
    const s = newGame(T0, 3333);
    seedLegacyRivalAlliances(s, false);
    const p = playerTown(s);
    p.buildings.castle = 10;
    p.buildings.embassy = 10;
    expect(createAlliance(s, 'West', 'WST', T0)).toBeNull();
    const rival = s.kingdom!.aiAlliances[0].id;
    const g = gatesOf(s)[0];
    s.territory = { version: 2, alliances: [] };

    // Place two alliances' Watchposts on opposite sides of the gate at ~240 px (outside 200 px clearance, inside 360 px attach range)
    const addStruct = (key: string, kind: 'fortress' | 'watchpost', x: number, y: number, id: string) => {
      const ts = territoryState(s);
      let a = ts.alliances.find((q) => q.allianceKey === key);
      if (!a) {
        a = { allianceKey: key, treasury: { wood: 1e6, stone: 1e6, gold: 1e6 }, structures: [], incomeAt: T0, breaches: [] };
        ts.alliances.push(a);
      }
      const st = previewStructure(key, kind, x, y);
      st.id = id;
      st.zone = zoneAt(x, y);
      st.placedAt = T0;
      a.structures.push(st);
      return st;
    };

    // Put fortresses linked behind each watchpost
    addStruct('player', 'fortress', g.x - 520, g.y, 'p_f');
    addStruct('player', 'watchpost', g.x - 240, g.y, 'p_w');
    addStruct(rival, 'fortress', g.x + 520, g.y, 'r_f');
    addStruct(rival, 'watchpost', g.x + 240, g.y, 'r_w');

    // Gate center and neutral ring are unclaimed
    expect(inObjectiveNeutralRing(s, g.x, g.y)).toBe(true);
    expect(territoryOwnerAt(s, g.x, g.y)).toBeNull();
    expect(territoryOwnerAt(s, g.x - (OBJECTIVE_NEUTRAL_RADIUS - 20), g.y)).toBeNull();

    // Both alliances touch and can contest the gate simultaneously
    expect(isTerritoryTouchingTarget(s, 'player', g.x, g.y)).toBe(true);
    expect(isTerritoryTouchingTarget(s, rival, g.x, g.y)).toBe(true);

    // A Watchpost placed too close (< 200 px) to a gate is rejected without px in the message
    const tooClose = canPlaceWatchpost(s, 'player', g.x - 100, g.y, T0);
    expect(tooClose.ok).toBe(false);
    if (!tooClose.ok) expect(tooClose.reason).not.toMatch(/px/i);

    // Constants check
    expect(FORTRESS_RADIUS).toBe(400);
    expect(WATCHPOST_RADIUS).toBe(300);
    expect(LINK_OVERLAP).toBe(50);
    expect(TARGET_ATTACH_RANGE).toBe(60);
    expect(GATE_STRUCTURE_CLEARANCE).toBe(200);
    expect(WATCHPOST_CAP_BASE).toBe(6);
    expect(WATCHPOST_CAP_MAX).toBe(18);
    expect(WATCHPOST_CAP_HARD_MAX).toBe(28);
  });

  it('grandfathers pre-v2 connected structures on migration so none disconnect or crumble', () => {
    const s = newGame(T0, 5555);
    seedLegacyRivalAlliances(s, false);
    const p = playerTown(s);
    p.buildings.castle = 10;
    p.buildings.embassy = 10;
    expect(createAlliance(s, 'Legacy', 'LGC', T0)).toBeNull();

    // Simulate a live v1 alliance with Fortress and Watchpost 900 px apart (valid under v1 560+460-80=940, > v2 650)
    const fort = previewStructure('player', 'fortress', 8600, 9600);
    fort.id = 'af_leg';
    fort.placedAt = T0 - 10000;
    const wp = previewStructure('player', 'watchpost', 9500, 9600);
    wp.id = 'wp_leg';
    wp.placedAt = T0 - 5000;
    s.territory = {
      version: 1,
      alliances: [{
        allianceKey: 'player',
        treasury: { wood: 10000, stone: 10000, gold: 5000 },
        structures: [fort, wp],
        incomeAt: T0,
        breaches: [],
      }],
    };

    const res = migrateTerritoryV2(s);
    expect(res.grandfathered).toBe(2);
    expect(s.territory.version).toBe(2);
    expect(fort.legacyLink).toBe(true);
    expect(wp.legacyLink).toBe(true);
    expect(structuresLink(s, fort, wp)).toBe(true);
    expect(connectivityOf(s, 'player').connected.has(wp.id)).toBe(true);

    // Even after 2 hours (> 60m crumble timer), grandfathered post stays connected and standing!
    processTerritory(s, T0 + gameMinMs(s, DISCONNECT_CRUMBLE_GAME_MIN * 2));
    expect(wp.disconnectedAt).toBeNull();
    expect(s.territory.alliances[0].structures.some((x) => x.id === wp.id)).toBe(true);

    // A brand-new post placed at 700 px from the fortress does NOT link (strict v2 max 650 px)
    const freshWp = previewStructure('player', 'watchpost', 8600, 9600 + 700);
    freshWp.id = 'wp_new';
    expect(structuresLink(s, fort, freshWp)).toBe(false);
  });
});
