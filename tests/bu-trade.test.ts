import { describe, it, expect } from 'vitest';
import {
  newGame, landmarksOf, landmarkDef,
  LANDMARK_TREASURY_INCOME, landmarkTreasuryIncome, landmarkTreasuryIncomePerHour,
} from '../src/game/sim/engine';
import { createAlliance } from '../src/game/sim/alliances';
import { treasuryIncomePerHour, allianceTerritory, bootstrapTerritory, processTerritory } from '../src/game/sim/territory';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand,
  projectStateForPlayer, tickMultiplayerWorld, humanTown,
} from '../src/game/sim/multiplayer';

const HOUR = 60 * 60_000;

describe('Shrine income', () => {
  it('orders Shrine < Sanctum < Citadel treasury income and adds it to alliance treasury in Solo', () => {
    expect(LANDMARK_TREASURY_INCOME.shrine.wood).toBeLessThan(LANDMARK_TREASURY_INCOME.sanctum.wood);
    expect(LANDMARK_TREASURY_INCOME.sanctum.wood).toBeLessThan(LANDMARK_TREASURY_INCOME.citadel.wood);
    expect(LANDMARK_TREASURY_INCOME.shrine.gold).toBeLessThan(LANDMARK_TREASURY_INCOME.sanctum.gold);
    expect(LANDMARK_TREASURY_INCOME.sanctum.gold).toBeLessThan(LANDMARK_TREASURY_INCOME.citadel.gold);

    const t0 = 1_700_000_000_000;
    const s = newGame(42, t0);
    s.towns[0].buildings.embassy = 1;
    expect(createAlliance(s, 'Dawnblade', 'DWN', t0)).toBeNull();
    bootstrapTerritory(s, t0);

    const shrine = landmarksOf(s).find((l) => landmarkDef(l).tier === 'shrine')!;
    const sanctum = landmarksOf(s).find((l) => landmarkDef(l).tier === 'sanctum')!;
    const citadel = landmarksOf(s).find((l) => landmarkDef(l).tier === 'citadel')!;
    expect(shrine && sanctum && citadel).toBeTruthy();

    shrine.owner = 'player';
    const inc1 = landmarkTreasuryIncomePerHour(s, 'player');
    expect(inc1).toEqual(landmarkTreasuryIncome(shrine));
    const total1 = treasuryIncomePerHour(s, 'player');
    expect(total1.wood).toBeGreaterThanOrEqual(inc1.wood);
    expect(total1.stone).toBeGreaterThanOrEqual(inc1.stone);
    expect(total1.gold).toBeGreaterThanOrEqual(inc1.gold);

    const before = { ...allianceTerritory(s, 'player')!.treasury };
    processTerritory(s, t0 + HOUR);
    const after = allianceTerritory(s, 'player')!.treasury;
    expect(after.wood - before.wood).toBeCloseTo(total1.wood, 0);
    expect(after.stone - before.stone).toBeCloseTo(total1.stone, 0);
    expect(after.gold - before.gold).toBeCloseTo(total1.gold, 0);

    sanctum.owner = 'player';
    citadel.owner = 'player';
    const incAll = landmarkTreasuryIncomePerHour(s, 'player');
    expect(incAll.wood).toBe(
      LANDMARK_TREASURY_INCOME.shrine.wood +
      LANDMARK_TREASURY_INCOME.sanctum.wood +
      LANDMARK_TREASURY_INCOME.citadel.wood,
    );
  });

  it('pays held Shrine income into the holding alliance treasury in Multiplayer', () => {
    const t0 = 1_700_000_000_000;
    const w = createMultiplayerWorld(77, t0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Lord One', now: t0 });
    const town = humanTown(w, 'u1')!;
    town.buildings.embassy = 1;
    const created = applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Iron Pact', tag: 'IRP' });
    expect(created.ok).toBe(true);
    const shrine = landmarksOf(w.state).find((l) => landmarkDef(l).tier === 'shrine')!;
    shrine.owner = w.players['u1'].ownerKey;

    const view = projectStateForPlayer(w, 'u1');
    const inc = treasuryIncomePerHour(view, 'player');
    expect(inc.wood).toBeGreaterThanOrEqual(LANDMARK_TREASURY_INCOME.shrine.wood);
    expect(inc.gold).toBeGreaterThanOrEqual(LANDMARK_TREASURY_INCOME.shrine.gold);

    tickMultiplayerWorld(w, 1);
    const before = { ...allianceTerritory(projectStateForPlayer(w, 'u1'), 'player')!.treasury };
    tickMultiplayerWorld(w, 60); // 1 real minute -> 1/60th of hourly income
    const after = allianceTerritory(projectStateForPlayer(w, 'u1'), 'player')!.treasury;
    expect(after.wood - before.wood).toBeCloseTo(LANDMARK_TREASURY_INCOME.shrine.wood / 60, 0);
    expect(after.gold - before.gold).toBeCloseTo(LANDMARK_TREASURY_INCOME.shrine.gold / 60, 0);
  });
});
