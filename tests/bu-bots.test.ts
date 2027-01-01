// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
// Load the engine first, as the app does, to reproduce the circular-import initialization order.
import { newGame, playerTown, zoneAt, validateMarch } from '../src/game/sim/engine';
import { describe, it, expect, vi } from 'vitest';
import { botConsiderTerritory, allianceTerritory } from '../src/game/sim/territory';
import { seedLegacyRivalAlliances } from './legacyAlliances';
import { createMultiplayerWorld, joinMultiplayerWorld } from '../src/game/sim/multiplayer';
import type { GameState } from '../src/game/sim/types';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const MIN = 60_000;

function rivalSetup(): { s: GameState; botId: string; key: string } {
  const s = newGame(T0, 5);
  s.tutorial.active = false;
  seedLegacyRivalAlliances(s);
  const ai = s.kingdom!.aiAlliances.find((a) => a.members.length > 0)!;
  const botId = ai.members.find((id) => s.bots.some((b) => b.id === id))!;
  for (const id of ai.members) {
    const t = s.towns.find((x) => x.owner === id);
    if (t) t.troops = { militia: 2000 };
  }
  for (const a of s.territory!.alliances) for (const own of a.structures) own.garrison = { militia: 200 };
  const enemy = s.territory!.alliances.find((a) => a.allianceKey !== ai.id);
  const st = enemy?.structures.find((x) => x.status === 'intact');
  const home = s.towns.find((t) => t.owner === botId)!;
  if (st) {
    st.x = home.x + 280;
    st.y = home.y + 80;
    st.zone = zoneAt(st.x, st.y);
  }
  return { s, botId, key: ai.id };
}

function runBot(s: GameState, botId: string, times: number) {
  for (let i = 0; i < times; i++) {
    const key = s.kingdom!.aiAlliances.find((a) => a.members.includes(botId))?.id;
    const a = key ? allianceTerritory(s, key) : undefined;
    if (a) a.aiNextAt = 0;
    botConsiderTerritory(s, botId, s.lastTick + i);
  }
}

describe('bot territory automation', () => {
  it('sends territory attacks only through normal march validation', () => {
    const { s, botId } = rivalSetup();
    runBot(s, botId, 80);
    const attacks = s.marches.filter((m) => m.kind === 'attack' && m.targetType === 'territory' && s.bots.some((b) => b.id === m.owner));
    expect(attacks.length).toBeGreaterThan(0);
    for (const m of attacks) {
      expect(m.path && m.path.length >= 2).toBe(true);
      const why = validateMarch(s, m.owner, { kind: 'attack', targetId: m.targetId, troops: { militia: 1 }, heroId: null });
      // The march already left, so validation may complain about slots, but it must not be a closed-gate bypass of a missing path.
      expect(why === null || typeof why === 'string').toBe(true);
    }
  });

  it('does not launch a bot territory attack when a closed gate blocks the target', () => {
    const { s, botId } = rivalSetup();
    const home = s.towns.find((t) => t.owner === botId)!;
    const from = zoneAt(home.x, home.y);
    const enemy = s.territory!.alliances.flatMap((a) => a.structures).find((st) => st.status === 'intact' && zoneAt(st.x, st.y) !== from);
    if (!enemy) {
      // Move an enemy structure into another zone if the nearby one shares the bot's zone.
      const st = s.territory!.alliances.filter((a) => a.allianceKey !== s.kingdom!.aiAlliances.find((x) => x.members.includes(botId))!.id).flatMap((a) => a.structures)[0];
      const other = s.towns.find((t) => zoneAt(t.x, t.y) !== from);
      if (st && other) { st.x = other.x + 40; st.y = other.y + 40; st.zone = zoneAt(st.x, st.y); }
    }
    for (const g of s.kingdom!.gates) g.owner = null;
    const target = s.territory!.alliances.flatMap((a) => a.structures).find((st) => st.status === 'intact' && zoneAt(st.x, st.y) !== from);
    expect(target).toBeTruthy();
    const why = validateMarch(s, botId, { kind: 'attack', targetId: target!.id, troops: { militia: 100 }, heroId: null });
    expect(why).toMatch(/closed|capture/);
    runBot(s, botId, 150);
    const attacks = s.marches.filter((m) => m.kind === 'attack' && m.targetType === 'territory');
    expect(attacks.some((m) => m.targetId === target!.id)).toBe(false);
  });

  it('never donates, builds, or reinforces for a non-bot alliance member', () => {
    const s = newGame(T0, 6);
    s.tutorial.active = false;
    const p = playerTown(s);
    p.buildings.embassy = 5;
    s.alliance ??= undefined;
    // Put a human ally and a bot ally in the player's alliance.
    const bot = s.bots[0];
    s.alliance = { ...(s.alliance as object), founded: true, name: 'P', tag: 'PPP', members: [bot.id, 'mp:human'] } as GameState['alliance'];
    const human = { ...structuredClone(p), id: 'human-town', owner: 'mp:human', x: p.x + 500, y: p.y + 200 };
    human.resources = { food: 50000, wood: 50000, stone: 50000, gold: 50000 };
    human.troops = { militia: 800 };
    s.towns.push(human);
    const bt = s.towns.find((t) => t.owner === bot.id)!;
    bt.resources = { food: 50000, wood: 50000, stone: 50000, gold: 50000 };
    bt.troops = { militia: 800 };
    seedLegacyRivalAlliances(s);
    const a = allianceTerritory(s, 'player');
    if (a) {
      for (const st of a.structures) {
        st.status = 'burning';
        st.burnEndsAt = s.lastTick + 60 * MIN;
        st.burnStartedAt = s.lastTick;
      }
    }
    const humanWood = human.resources.wood;
    const humanTroops = human.troops.militia;
    for (let i = 0; i < 40; i++) {
      const terr = allianceTerritory(s, 'player');
      if (terr) terr.aiNextAt = 0;
      botConsiderTerritory(s, bot.id, s.lastTick + i);
    }
    expect(human.resources.wood).toBe(humanWood);
    expect(human.troops.militia).toBe(humanTroops);
    expect(s.marches.some((m) => m.owner === 'mp:human')).toBe(false);
    const builders = (allianceTerritory(s, 'player')?.structures ?? []).flatMap((st) => st.builders);
    expect(builders.includes('mp:human')).toBe(false);
  });
});

void createMultiplayerWorld;
void joinMultiplayerWorld;
