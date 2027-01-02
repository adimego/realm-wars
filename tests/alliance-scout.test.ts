import { inviteAndAccept } from './helpers/accepted-invite';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import { newGame, tick, playerTown, townOf, MIN } from '../src/game/sim/engine';
import { allianceOf, createAlliance, diploOf } from '../src/game/sim/alliances';
import { ensureDiplomacy, startAlliedRally, joinAlliedRally } from '../src/game/sim/diplomacy';
import { activeAlliedRallies, activeRallies, activeCounterRallies } from '../src/game/sim/alliances';
import { sendScout, buildScoutIntel, scoutIntelTier, resolveScoutArrival, sendAllyResources } from '../src/game/sim/scout';
import { allianceUnlocked, allianceAttentionCount } from '../src/ui/AllianceScreen';
import { landmarksOf } from '../src/game/sim/landmarks';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const SECRET = /sleep|asleep|personality|wake|groggy|login|schedule|alarm|steward|raider|castellan|claimant/i;

function setup() {
  const s = newGame(T0, 42);
  const p = playerTown(s);
  p.buildings.castle = 8;
  p.buildings.embassy = 10;
  p.troops = { militia: 600, spearman: 200, archer: 300, scoutRider: 5 };
  p.resources = { food: 50000, wood: 50000, stone: 50000, gold: 50000 };
  for (const h of s.heroes) h.unlocked = true;
  allianceOf(s);
  return s;
}

function arriveScouts(s: ReturnType<typeof setup>) {
  for (let i = 0; i < 400; i++) {
    tick(s, s.lastTick + MIN);
    if (!s.marches.some((m) => m.owner === 'player' && m.kind === 'scout' && m.phase === 'outbound')) break;
  }
}

describe('scouting', () => {
  it('sends a fast scout to a rival castle and returns a structured report without combat', () => {
    const s = setup();
    const target = s.towns.find((t) => t.owner !== 'player')!;
    const before = { ...target.troops };
    expect(sendScout(s, target.id, T0)).toBeNull();
    const m = s.marches.find((x) => x.kind === 'scout')!;
    expect(m).toBeTruthy();
    arriveScouts(s);
    const rep = s.reports.find((r) => r.kind === 'scout');
    expect(rep).toBeTruthy();
    expect(rep!.title).toContain('Scout report');
    expect(s.reports.some((r) => r.kind === 'battle' && r.title.includes(target.name))).toBe(false);
    void before;
    expect(s.marches.some((x) => x.kind === 'scout' && x.phase === 'returning')).toBe(true);
  });

  it('reveals deeper intel at higher Watchtower levels and with Signal Scouts', () => {
    expect(scoutIntelTier(1, 0)).toBe(0);
    expect(scoutIntelTier(5, 0)).toBe(1);
    expect(scoutIntelTier(10, 0)).toBe(2);
    expect(scoutIntelTier(15, 0)).toBe(3);
    expect(scoutIntelTier(20, 0)).toBe(4);
    expect(scoutIntelTier(25, 0)).toBe(5);
    expect(scoutIntelTier(5, 5)).toBe(2);
    expect(scoutIntelTier(20, 15)).toBe(5);
    const s = setup();
    const target = s.towns.find((t) => t.owner !== 'player')!;
    target.troops = { militia: 120, spearman: 33 };
    playerTown(s).buildings.watchtower = 1;
    const low = buildScoutIntel(s, target.id, T0)!;
    expect(low.tier).toBe(0);
    expect(low.garrison).toBeUndefined();
    expect(low.resources).toBeUndefined();
    expect(low.garrisonBand).toBeTruthy();
    playerTown(s).buildings.watchtower = 20;
    const mid = buildScoutIntel(s, target.id, T0)!;
    expect(mid.tier).toBe(4);
    expect(mid.garrison?.every((g) => g.approx)).toBe(true);
    expect(mid.hero).toBeTruthy();
    playerTown(s).buildings.watchtower = 25;
    const high = buildScoutIntel(s, target.id, T0)!;
    expect(high.tier).toBe(5);
    expect(high.garrison).toEqual(expect.arrayContaining([expect.objectContaining({ unit: 'militia', count: 120, approx: false })]));
    expect(high.resourcesApprox).toBe(false);
    expect(['Favorable', 'Even', 'Risky', 'Overwhelming']).toContain(high.odds);
  });

  it('scouts gates, landmarks and the Grand Palace', () => {
    const s = setup();
    const ids = [
      ...(s.kingdom?.gates ?? []).map((g) => g.id),
      ...landmarksOf(s).map((l) => l.id),
    ];
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids.slice(0, 3).concat(ids.includes('lm_citadel') ? ['lm_citadel'] : [])) {
      const intel = buildScoutIntel(s, id, T0);
      expect(intel, id).toBeTruthy();
    }
    const gate = s.kingdom!.gates[0];
    expect(sendScout(s, gate.id, T0)).toBeNull();
    arriveScouts(s);
    expect(s.reports.some((r) => r.kind === 'scout')).toBe(true);
    expect(gate.scouted).toBe(true);
  });

  it('never leaks secret bot behaviour in scout reports', () => {
    const s = setup();
    playerTown(s).buildings.watchtower = 25;
    for (const t of s.towns.filter((t) => t.owner !== 'player')) {
      const intel = buildScoutIntel(s, t.id, T0)!;
      const text = JSON.stringify(intel) + ' ' + JSON.stringify(s.bots);
      expect(JSON.stringify(intel)).not.toMatch(SECRET);
      void text;
    }
    void resolveScoutArrival;
  });
});

describe('alliance tab and rally joining', () => {
  it('locks the Alliance tab before Castle Lv 5 and unlocks at Castle Lv 5', () => {
    const s = newGame(T0, 7);
    const p = playerTown(s);
    p.buildings.castle = 3;
    p.buildings.embassy = 0;
    if (s.alliance) s.alliance.founded = false;
    expect(allianceUnlocked(s)).toBe(false);
    p.buildings.castle = 5;
    expect(allianceUnlocked(s)).toBe(true);
  });

  it('lets the player join an allied rally (the flow the Alliance → Rallies tab uses) and flags attention', () => {
    const s = setup();
    createAlliance(s, 'Test', 'TST', T0);
    for (const id of ['bot1', 'bot2']) { diploOf(s, id).trust = 80; inviteAndAccept(s, id, T0); }
    for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 23.99; b.groggyWakeAt = null; }
    ensureDiplomacy(s);
    expect(startAlliedRally(s, 'bot1', null, T0)).toBeNull();
    const r = s.alliance!.alliedRallies![0];
    expect(allianceAttentionCount(s, T0)).toBeGreaterThan(0);
    expect(joinAlliedRally(s, r.id, { militia: 50, archer: 20 }, null, T0)).toBeNull();
    expect(s.marches.some((m) => m.owner === 'player' && m.allianceRole === 'alliedRallyJoin' && m.rallyId === r.id)).toBe(true);
    // The joined rally is still listed in the Rallies view, so it stays counted there.
    expect(allianceAttentionCount(s, T0)).toBe(1);
    const alert = (s.alliance!.alerts ?? []).find((a) => a.title.startsWith('Allied Rally'));
    if (alert) expect(alert.text).not.toMatch(/Embassy/);
  });

  it('sends resources to allies only with a Marketplace', () => {
    const s = setup();
    createAlliance(s, 'Test', 'TST', T0);
    diploOf(s, 'bot1').trust = 80; inviteAndAccept(s, 'bot1', T0);
    playerTown(s).buildings.marketplace = 0;
    expect(sendAllyResources(s, 'bot1', T0)).toMatch(/Marketplace/);
    playerTown(s).buildings.marketplace = 1;
    const before = townOf(s, 'bot1')!.resources.food;
    expect(sendAllyResources(s, 'bot1', T0)).toBeNull();
    expect(townOf(s, 'bot1')!.resources.food).toBe(before + 150);
  });
});

describe('alliance badge counts match the Rallies view', () => {
  it('Rallies badge equals the rallies listed, and nav badge = Rallies + Diplomacy badges', async () => {
    const { allianceRallyList, allianceRalliesBadge, allianceDiplomacyBadge, allianceAttentionCount } = await import('../src/ui/AllianceScreen');
    const s = setup();
    createAlliance(s, 'Test', 'TST', T0);
    for (const id of ['bot1', 'bot2']) { diploOf(s, id).trust = 80; inviteAndAccept(s, id, T0); }
    ensureDiplomacy(s);
    expect(startAlliedRally(s, 'bot1', null, T0)).toBeNull();
    // Two pending incoming pact offers must not inflate the Rallies badge.
    s.alliance!.pactProposals = [
      { id: 'p1', otherKey: 'bot5', direction: 'incoming', createdAt: T0, expiresAt: T0 + 60 * MIN } as never,
      { id: 'p2', otherKey: 'bot6', direction: 'incoming', createdAt: T0, expiresAt: T0 + 60 * MIN } as never,
    ];
    const listed = activeAlliedRallies(s).length + activeRallies(s).length + activeCounterRallies(s).length;
    expect(allianceRallyList(s, T0).length).toBe(listed);
    expect(allianceRalliesBadge(s, T0)).toBe(listed);
    expect(allianceDiplomacyBadge(s)).toBe(2);
    expect(allianceAttentionCount(s, T0)).toBe(allianceRalliesBadge(s, T0) + allianceDiplomacyBadge(s));
    // With no rallies at all, the Rallies badge is 0 even if offers are pending.
    s.alliance!.alliedRallies = [];
    expect(allianceRalliesBadge(s, T0)).toBe(0);
    expect(allianceAttentionCount(s, T0)).toBe(2);
  });
});
