import { describe, it, expect, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newGame, playerTown, createAlliance } from '../src/game/sim/engine';
import {
  allianceTerritory, bootstrapTerritory, seedAllianceTerritory, botConsiderTerritory, emergencyRepair,
  emergencyRepairCooldown, emergencyRepairCost, processTerritory, structureById, structureCombatHook,
  treasuryIncomePerHour, holdingBenefitsActive, INCOME_DOCK, type TerritoryStructure, territoryWarStats,
} from '../src/game/sim/territory';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, humanTown,
} from '../src/game/sim/multiplayer';
import { serialize, deserialize } from '../src/game/save/save';
import { docksOf, type Dock } from '../src/game/sim/trade';
import { allianceTreasuryIncomeMult } from '../src/game/config/allianceResearch';
import { TerritorySection } from '../src/ui/Territory';
import { BuildingHelp } from '../src/ui/BuildingHelp';
import type { GameState } from '../src/game/sim/types';
import { seedLegacyRivalAlliances } from './legacyAlliances';

const T0 = new Date(2026, 5, 1, 12).getTime();
const MIN = 60_000;
const originalHook = structureCombatHook.current;
afterEach(() => { structureCombatHook.current = originalHook; });

function burn(st: TerritoryStructure, now: number) {
  st.status = 'burning';
  st.burnStartedAt = now;
  st.burnEndsAt = now + 20 * MIN;
}
function rich(s: GameState, key: string) {
  allianceTerritory(s, key)!.treasury = { wood: 100000, stone: 100000, gold: 100000 };
}
function solo() {
  const s = newGame(T0, 42);
  s.tutorial.active = false;
  seedLegacyRivalAlliances(s, true);
  playerTown(s).buildings.castle = 8;
  playerTown(s).buildings.embassy = 5;
  expect(createAlliance(s, 'Dawnblade', 'DWN', T0)).toBeNull();
  bootstrapTerritory(s, T0);
  seedAllianceTerritory(s, 'player', T0);
  const a = allianceTerritory(s, 'player')!;
  rich(s, 'player');
  const fort = a.structures.find((x) => x.kind === 'fortress')!;
  fort.status = 'intact';
  const post: TerritoryStructure = JSON.parse(JSON.stringify(fort));
  post.id = 'test_repair_post';
  post.kind = 'watchpost';
  post.x = fort.x + 450;
  a.structures.push(post);
  return { s, a, fort, post };
}
const render = (s: GameState, now: number) => renderToStaticMarkup(createElement(TerritorySection, {
  s, now, act: () => null, focusMap: () => {}, onPlace: () => {},
}));

describe('Emergency Repair cooldown', () => {
  it('limits each Solo structure for 30 minutes, survives saving, and shows the countdown', () => {
    const { s, a, fort, post } = solo();
    a.treasury = { wood: 0, stone: 0, gold: 0 };
    burn(fort, T0);
    expect(emergencyRepair(s, 'player', fort.id, T0)).not.toBeNull();
    expect(fort.emergencyRepairReadyAt).toBeUndefined();
    rich(s, 'player');
    expect(emergencyRepair(s, 'player', fort.id, T0)).toBeNull();
    expect(fort.emergencyRepairReadyAt).toBe(T0 + 30 * MIN);

    burn(fort, T0 + 5 * MIN);
    burn(post, T0 + 5 * MIN);
    const before = { ...a.treasury };
    expect(emergencyRepair(s, 'player', fort.id, T0 + 5 * MIN)).toContain('cooldown');
    expect(a.treasury).toEqual(before);
    expect(fort.status).toBe('burning');
    const html = render(s, T0 + 5 * MIN);
    const button = (html.match(/<button[^>]*>.*?Repair cooldown · 25m 0s<\/button>/) ?? [''])[0];
    expect(button).toContain('disabled=""');
    expect(emergencyRepair(s, 'player', post.id, T0 + 5 * MIN)).toBeNull();

    const copy = deserialize(serialize(s))!;
    expect(emergencyRepair(copy, 'player', fort.id, T0 + 30 * MIN - 1)).toContain('cooldown');
    burn(structureById(copy, fort.id)!, T0 + 30 * MIN);
    expect(render(copy, T0 + 30 * MIN)).not.toContain('Repair cooldown');
    expect(emergencyRepair(copy, 'player', fort.id, T0 + 30 * MIN)).toBeNull();

    const help = renderToStaticMarkup(createElement(BuildingHelp, { s }));
    expect(help).toContain('that structure cannot use Emergency Repair again for 30 minutes');
  });

  it('does not block or start a cooldown when rebuilding a burned-down Fortress', () => {
    for (const cooled of [false, true]) {
      const { s, fort } = solo();
      if (cooled) {
        burn(fort, T0);
        expect(emergencyRepair(s, 'player', fort.id, T0)).toBeNull();
      }
      fort.status = 'ruined';
      expect(emergencyRepairCooldown(fort, T0 + MIN)).toBe(0);
      expect(render(s, T0 + MIN)).toContain('Rebuild (');
      expect(emergencyRepair(s, 'player', fort.id, T0 + MIN)).toBeNull();
      expect(fort.status).toBe('building');
      expect(fort.emergencyRepairReadyAt).toBe(cooled ? T0 + 30 * MIN : undefined);
    }
  });

  it('is enforced by the multiplayer server and persisted', () => {
    const w = createMultiplayerWorld(77, T0);
    joinMultiplayerWorld(w, { userId: 'u1', lordName: 'Lord One', now: T0 });
    const town = humanTown(w, 'u1')!;
    town.buildings.castle = 8;
    town.buildings.embassy = 5;
    expect(applyPlayerCommand(w, 'u1', { type: 'create_alliance', name: 'Iron Pact', tag: 'IRP' }).ok).toBe(true);
    const key = w.players.u1.allianceId!;
    bootstrapTerritory(w.state, T0);
    seedAllianceTerritory(w.state, key, T0);
    const a = allianceTerritory(w.state, key)!;
    rich(w.state, key);
    const fort = a.structures.find((x) => x.kind === 'fortress')!;
    const repair = (world = w) => applyPlayerCommand(world, 'u1', { type: 'game_action', action: 'emergency_repair', args: [fort.id] });
    burn(fort, T0);
    expect(repair().ok).toBe(true);
    burn(fort, T0 + MIN);
    w.state.lastTick = T0 + MIN;
    const before = { ...a.treasury };
    const result = repair();
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain('cooldown');
    expect(a.treasury).toEqual(before);
    expect(structureById(projectStateForPlayer(w, 'u1'), fort.id)!.emergencyRepairReadyAt).toBe(T0 + 30 * MIN);

    const copy = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    copy.state.lastTick = T0 + 29 * MIN;
    burn(structureById(copy.state, fort.id)!, T0 + 29 * MIN);
    expect(repair(copy).ok).toBe(false);
    copy.state.lastTick = T0 + 30 * MIN;
    expect(repair(copy).ok).toBe(true);
  });

  it('makes allied and rival automated repairs wait for the cooldown', () => {
    for (const own of [true, false]) {
      const { s } = solo();
      const rival = s.kingdom!.aiAlliances[0];
      let key = rival.id;
      let bot = rival.members[0];
      if (own) {
        key = 'player';
        bot = s.bots.find((b) => !s.kingdom!.aiAlliances.some((x) => x.members.includes(b.id)))!.id;
        s.alliance!.members.push(bot);
      }
      structureCombatHook.current = { ...originalHook!, awake: () => true };
      for (const t of s.towns) t.troops = {};
      s.marches = [];
      const a = allianceTerritory(s, key)!;
      const fort = a.structures.find((x) => x.kind === 'fortress')!;
      rich(s, key);
      burn(fort, T0);
      expect(emergencyRepair(s, bot, fort.id, T0)).toBeNull();

      burn(fort, T0 + 2 * MIN);
      const spent = territoryWarStats(s).repairs;
      for (const minute of [18, 20]) {
        a.aiNextAt = 0;
        rich(s, key);
        botConsiderTerritory(s, bot, T0 + minute * MIN);
        // Processing also runs the fallback repair.
        processTerritory(s, T0 + minute * MIN);
      }
      expect(fort.status).toBe('burning');
      expect(fort.emergencyRepairReadyAt).toBe(T0 + 30 * MIN);
      expect(territoryWarStats(s).repairs).toBe(spent);

      burn(fort, T0 + 12 * MIN);
      // Extend the fire past the cooldown to verify automation resumes afterward.
      fort.burnEndsAt = T0 + 32 * MIN;
      fort.burnStartedAt = T0 + 12 * MIN;
      a.aiNextAt = 0;
      rich(s, key);
      botConsiderTerritory(s, bot, T0 + 30 * MIN);
      processTerritory(s, T0 + 30 * MIN);
      expect(fort.status).toBe('intact');
      expect(fort.emergencyRepairReadyAt).toBe(T0 + 60 * MIN);
      expect(territoryWarStats(s).repairs - spent).toBe(1);
    }
  });
});

describe('Dock passive income', () => {
  it('adds Dock income only while the Dock is connected to the holding alliance', () => {
    const { s, fort } = solo();
    const base = treasuryIncomePerHour(s, 'player');
    if (!s.trade) s.trade = { docks: [] } as any;
    const template = docksOf(s)[0];
    const dock = {
      ...(template ?? {}), id: 'test_dock', name: 'Test Dock', x: fort.x + 20, y: fort.y + 20,
      zoneId: fort.zone, owner: 'player', allianceHolder: 'player', garrison: {}, neutralBase: undefined,
    } as unknown as Dock;
    s.trade!.docks = [dock];
    expect(holdingBenefitsActive(s, dock.owner, dock.x, dock.y, dock)).toBe(true);
    const m = allianceTreasuryIncomeMult(allianceTerritory(s, 'player')!.research);
    const withDock = treasuryIncomePerHour(s, 'player');
    expect(withDock.wood - base.wood).toBe(Math.round(INCOME_DOCK.wood * m));
    expect(withDock.stone - base.stone).toBe(Math.round(INCOME_DOCK.stone * m));
    expect(withDock.gold - base.gold).toBe(Math.round(INCOME_DOCK.gold * m));
    dock.x = -100000;
    dock.y = -100000;
    expect(treasuryIncomePerHour(s, 'player')).toEqual(base);
    dock.x = fort.x + 20; dock.y = fort.y + 20; dock.owner = null;
    expect(treasuryIncomePerHour(s, 'player')).toEqual(base);
  });
});
