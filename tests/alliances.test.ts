import { inviteAndAccept } from './helpers/accepted-invite';
// These tests exercise individual game mechanics independently of the daily bot routine,
// which is covered separately in tests/bot-routine.test.ts.
vi.mock('../src/game/sim/botRoutine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/sim/botRoutine')>();
  return { ...actual, assignBotRoutine: () => {}, migrateBotRoutines: () => 0 };
});
import { describe, it, expect, vi } from 'vitest';
import { inPlayerZone } from './homezone';
import {
  newGame, tick, startMarch, playerTown, townOf, botIsAsleep, MIN,
} from '../src/game/sim/engine';
import {
  allianceOf, createAlliance, renameAlliance, sendGift, inviteToAlliance, dismissAlly, inviteBlockReason, embassyAllySlots,
  standingOf, diploOf, requestReinforcements, sendAlliesHome, launchRally, rallyCombinedTroops, migrateAlliances,
  allianceVisibleText, isAlly, recallAllyReinforcement, playerAidAt, noteTrade,
} from '../src/game/sim/alliances';
import { loadGame, saveGame, SAVE_KEY, type StorageLike } from '../src/game/save/save';
import type { GameState } from '../src/game/sim/types';
import { readFileSync } from 'node:fs';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function setup(embassy = 15) {
  const s = newGame(T0, 42);
  const p = playerTown(s);
  p.buildings.embassy = embassy;
  p.troops = { militia: 600, spearman: 200, archer: 300 };
  p.resources = { food: 50000, wood: 50000, stone: 50000, gold: 50000 };
  for (const h of s.heroes) h.unlocked = true;
  allianceOf(s);
  return s;
}

function wake(s: GameState, id: string, loginInMs = 30_000) {
  const b = s.bots.find((x) => x.id === id)!;
  b.sleepStart = 3; b.sleepEnd = 3.01; // effectively never sleeping
  b.groggyWakeAt = null;
  b.nextLoginAt = s.lastTick + loginInMs;
  return b;
}
function sleep(s: GameState, id: string) {
  const b = s.bots.find((x) => x.id === id)!;
  b.sleepStart = 0; b.sleepEnd = 23.99; // sleeping all day
  b.groggyWakeAt = null;
  b.wakeOnAlert = 0;
  b.nextLoginAt = s.lastTick + 30_000;
  return b;
}
function advance(s: GameState, ms: number, step = 10_000) {
  const end = s.lastTick + ms;
  while (s.lastTick < end) tick(s, Math.min(end, s.lastTick + step));
}
function foundWithAllies(s: GameState, ids: string[]) {
  expect(createAlliance(s, 'Crown Vanguard', 'CRW', s.lastTick)).toBeNull();
  for (const id of ids) { diploOf(s, id).trust = 80; expect(inviteAndAccept(s, id, s.lastTick)).toBeNull(); }
}

describe('alliance & diplomacy', () => {
  it('allows 4 allied lords from Embassy level 1', () => {
    expect(embassyAllySlots(0)).toBe(0);
    expect(embassyAllySlots(1)).toBe(4);
    expect(embassyAllySlots(2)).toBe(4);
    expect(embassyAllySlots(5)).toBe(4);
    expect(embassyAllySlots(9)).toBe(4);
    expect(embassyAllySlots(10)).toBe(4);
    expect(embassyAllySlots(15)).toBe(4);
    // Alliances cap at 5 members: you plus 4 allied lords.
    expect(embassyAllySlots(20)).toBe(4);
    expect(embassyAllySlots(24)).toBe(4);
    expect(embassyAllySlots(40)).toBe(4);
  });

  it('requires Embassy Lv 1 and creates / renames the alliance', () => {
    const s = setup(0);
    expect(createAlliance(s)).toMatch(/Embassy/);
    playerTown(s).buildings.embassy = 1;
    expect(createAlliance(s, '', '', T0)).toBeNull();
    expect(s.alliance!.founded).toBe(true);
    expect(s.alliance!.name).toBe('Crown Vanguard');
    expect(s.alliance!.tag).toBe('CRW');
    expect(renameAlliance(s, 'Lion Guard', 'lgn')).toBeNull();
    expect(s.alliance!.name).toBe('Lion Guard');
    expect(s.alliance!.tag).toBe('LGN');
    expect(renameAlliance(s, 'X', 'A1')).toMatch(/3 letters/);
  });

  it('starts with at least 2-3 lords Friendly or Neutral enough to court', () => {
    const s = setup();
    const st = s.bots.map((b) => standingOf(diploOf(s, b.id).trust));
    expect(st.filter((x) => x === 'Friendly').length).toBeGreaterThanOrEqual(3);
    expect(st).toContain('Neutral');
  });

  it('gifts raise trust with a cooldown; trades raise trust', () => {
    const s = setup();
    const neutral = s.bots.find((b) => standingOf(diploOf(s, b.id).trust) === 'Neutral')!;
    const before = diploOf(s, neutral.id).trust;
    const food = playerTown(s).resources.food;
    expect(sendGift(s, neutral.id, T0)).toBeNull();
    expect(diploOf(s, neutral.id).trust).toBeGreaterThan(before);
    expect(playerTown(s).resources.food).toBeLessThan(food);
    expect(sendGift(s, neutral.id, T0 + MIN)).toMatch(/envoys/);
    expect(sendGift(s, neutral.id, T0 + 11 * MIN)).toBeNull();
    const t = diploOf(s, 'bot6').trust;
    noteTrade(s);
    expect(diploOf(s, 'bot6').trust).toBe(t); // Marketplace trades no longer change diplomatic trust
  });

  it('invites Friendly lords, enforces Embassy capacity, and dismisses allies', () => {
    const s = setup(1);
    createAlliance(s);
    const friendly = s.bots.filter((b) => standingOf(diploOf(s, b.id).trust) === 'Friendly').map((b) => b.id);
    const hostile = s.bots.find((b) => standingOf(diploOf(s, b.id).trust) === 'Hostile')!;
    expect(inviteToAlliance(s, hostile.id, T0)).toMatch(/Hostile/);
    expect(inviteToAlliance(s, friendly[0], T0)).toBeNull();
    expect(isAlly(s, friendly[0])).toBe(false);
    expect(inviteBlockReason(s, friendly[0])).toBe('Invitation already sent.');
    s.alliance!.members.push(friendly[0]);
    s.botRelations!.invites = [];
    expect(isAlly(s, friendly[0])).toBe(true);
    expect(inviteBlockReason(s, friendly[1])).toBeNull();
    expect(inviteAndAccept(s, friendly[1], T0)).toBeNull();
    expect(s.alliance!.members.length).toBe(2);
    expect(dismissAlly(s, friendly[0], T0)).toBeNull();
    expect(isAlly(s, friendly[0])).toBe(false);
  });

  it('attacking a lord lowers trust and breaks an alliance', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    const allyTown = townOf(s, 'bot1')!;
    expect(startMarch(s, 'player', { kind: 'attack', targetId: allyTown.id, troops: { militia: 10 }, heroId: null }, T0)).toMatch(/ally/);
    dismissAlly(s, 'bot1', T0);
    const before = diploOf(s, 'bot1').trust;
    startMarch(s, 'player', { kind: 'attack', targetId: allyTown.id, troops: { militia: 50 }, heroId: null }, T0);
    advance(s, 60 * MIN);
    expect(diploOf(s, 'bot1').trust).toBeLessThan(before);
  });

  it('allied bots do not attack the player', () => {
    const s = setup();
    foundWithAllies(s, ['bot1', 'bot2']);
    s.createdAt = T0 - 5 * 60 * MIN;
    for (const b of s.bots) wake(s, b.id, 20_000);
    advance(s, 6 * 60 * MIN, 30_000);
    const hostile = s.marches.filter((m) => (m.owner === 'bot1' || m.owner === 'bot2') && (m.kind === 'attack' || m.kind === 'siege') && m.targetId === playerTown(s).id);
    expect(hostile.length).toBe(0);
  });
});

describe('reinforcements', () => {
  it('an awake ally dispatches a real reinforcement march that garrisons the Embassy', () => {
    const s = setup();
    foundWithAllies(s, ['bot1', 'bot2']);
    wake(s, 'bot1');
    sleep(s, 'bot2');
    expect(requestReinforcements(s, T0)).toBeNull();
    expect(requestReinforcements(s, T0 + MIN)).toMatch(/again/);
    advance(s, 5 * MIN);
    // Lv 1 neighbours may stand close enough that the reinforcement has already garrisoned the Embassy.
    const m = s.marches.find((x) => x.owner === 'bot1' && x.allianceRole === 'embassy');
    expect(!!m || s.alliance!.embassyGarrison.some((g) => g.from === 'bot1')).toBe(true);
    expect(s.marches.some((x) => x.owner === 'bot2' && x.allianceRole === 'embassy')).toBe(false);
    expect(botIsAsleep(s.bots.find((b) => b.id === 'bot2')!, s.lastTick)).toBe(true);
    // Check while the reinforcement is still stationed (Lv 1 neighbours are close, so it arrives early and its 45-minute stay ends sooner).
    advance(s, 25 * MIN);
    expect(s.alliance!.embassyGarrison.some((g) => g.from === 'bot1')).toBe(true);
    expect(s.alliance!.embassyGarrison.some((g) => g.from === 'bot2')).toBe(false);
    expect(s.reports.some((r) => /Reinforcements arrived from/.test(r.title))).toBe(true);
  });

  it('allied Embassy garrison defends against an incoming attack and can be sent home', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    const p = playerTown(s);
    s.alliance!.embassyGarrison.push({ id: 'g1', from: 'bot1', troops: { militia: 300, spearman: 200 }, arrivedAt: T0, leavesAt: T0 + 999 * MIN });
    const foe = townOf(s, 'bot5')!;
    foe.troops = { militia: 200 };
    p.troops = { militia: 50 };
    startMarch(s, 'bot5', { kind: 'attack', targetId: p.id, troops: { militia: 150 }, heroId: null }, T0);
    advance(s, 60 * MIN);
    const battle = s.reports.find((r) => r.title === 'Battle at ' + p.name);
    expect(battle).toBeTruthy();
    expect(battle!.lines.join(' ')).toMatch(/Allied Embassy reinforcements/);
    const left = s.alliance!.embassyGarrison.find((g) => g.from === 'bot1');
    if (left) {
      const n = Object.values(left.troops).reduce((a, b) => a + (b ?? 0), 0);
      expect(n).toBeLessThanOrEqual(500);
      expect(sendAlliesHome(s, null, s.lastTick)).toBeNull();
      expect(s.alliance!.embassyGarrison.length).toBe(0);
      expect(s.marches.some((m) => m.owner === 'bot1' && m.phase === 'returning')).toBe(true);
    }
  });

  it('allied garrison helps during a siege', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    s.alliance!.embassyGarrison.push({ id: 'g1', from: 'bot1', troops: { spearman: 200 }, arrivedAt: T0, leavesAt: T0 + 999 * MIN });
    const p = playerTown(s);
    // An independent neighbour in the player's own starting zone (bots in other zones are behind closed gates).
    const foe = s.towns.find((t) => t.owner !== 'player' && inPlayerZone(s)(t) && !isAlly(s, t.owner))!;
    foe.troops = { militia: 100, ram: 10 };
    expect(startMarch(s, foe.owner, { kind: 'siege', targetId: p.id, troops: { militia: 80, ram: 8 }, heroId: null }, T0)).toBeNull();
    advance(s, 90 * MIN);
    const txt = s.reports.map((r) => r.title + ' ' + r.lines.join(' ')).join('\n');
    expect(txt).toMatch(/Allied (Embassy )?reinforcements/i);
  });

  it('player can reinforce an allied castle, boost trust, and recall', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    const ally = townOf(s, 'bot1')!;
    const before = diploOf(s, 'bot1').trust;
    expect(startMarch(s, 'player', { kind: 'reinforce', targetId: ally.id, troops: { militia: 40 }, heroId: null }, T0)).toBeNull();
    expect(s.marches.find((m) => m.owner === 'player')!.allianceRole).toBe('allyHelp');
    advance(s, 60 * MIN);
    expect(playerAidAt(s, ally.id).length).toBe(1);
    expect(diploOf(s, 'bot1').trust).toBeGreaterThan(before);
    expect(s.reports.some((r) => r.title === 'Reinforcements stationed at ' + ally.name)).toBe(true);
    expect(recallAllyReinforcement(s, ally.id, s.lastTick)).toBeNull();
    expect(playerAidAt(s, ally.id).length).toBe(0);
    advance(s, 60 * MIN);
    expect(playerTown(s).troops.militia).toBe(600);
  });

  it('cannot reinforce a non-allied castle', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    const other = townOf(s, 'bot5')!;
    expect(startMarch(s, 'player', { kind: 'reinforce', targetId: other.id, troops: { militia: 10 }, heroId: null }, T0)).toMatch(/allied/);
  });

  it('raises a shared alliance alert when a rival attacks an allied castle', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    const ally = townOf(s, 'bot1')!;
    const foe = townOf(s, 'bot5')!;
    foe.troops = { militia: 100 };
    startMarch(s, 'bot5', { kind: 'attack', targetId: ally.id, troops: { militia: 60 }, heroId: null }, T0);
    advance(s, 60 * MIN);
    expect(s.alliance!.alerts.some((a) => a.targetId === ally.id && /Alliance Alert/.test(a.title))).toBe(true);
  });

  it('player can reinforce an allied landmark', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    const lm = s.landmarks![0];
    const pt = playerTown(s);
    lm.x = pt.x + 200; lm.y = pt.y + 20;
    lm.owner = 'bot1'; lm.garrison = { militia: 20 };
    for (const b of s.bots) { b.sleepStart = 0; b.sleepEnd = 24; }
    expect(startMarch(s, 'player', { kind: 'reinforce', targetId: lm.id, troops: { militia: 30 }, heroId: null }, T0)).toBeNull();
    advance(s, 20 * MIN);
    expect(playerAidAt(s, lm.id).length).toBe(1);
  });
});

describe('rallies', () => {
  it('gathers awake allies, marches combined, resolves combat and splits spoils', () => {
    const s = setup();
    foundWithAllies(s, ['bot1', 'bot2']);
    wake(s, 'bot1');
    sleep(s, 'bot2');
    const target = townOf(s, 'bot6')!;
    target.troops = { militia: 20 };
    expect(launchRally(s, target.id, { militia: 300, archer: 100 }, 'warrior', 5, T0)).toBeNull();
    const r = s.alliance!.rallies[0];
    expect(r.phase).toBe('prep');
    expect(r.departsAt).toBe(T0 + 5 * MIN);
    expect(playerTown(s).troops.militia).toBe(300);
    advance(s, 4.9 * MIN);
    const joined = s.alliance!.rallies[0];
    expect(joined.joined.some((j) => j.owner === 'bot1') || s.marches.some((m) => m.allianceRole === 'rallyJoin' && m.owner === 'bot1')).toBe(true);
    expect(joined.joined.some((j) => j.owner === 'bot2')).toBe(false);
    expect(s.marches.some((m) => m.owner === 'bot2' && m.allianceRole === 'rallyJoin')).toBe(false);
    // Allied contingents march at real speed, so the rally holds departure until they arrive.
    for (let i = 0; i < 120 && s.alliance!.rallies[0]?.phase === 'prep'; i++) advance(s, 0.5 * MIN);
    const combinedBefore = rallyCombinedTroops(s.alliance!.rallies[0]);
    const rm = s.marches.find((m) => m.allianceRole === 'rally');
    expect(rm).toBeTruthy();
    expect(s.alliance!.rallies[0].phase).toBe('marching');
    expect(Object.values(combinedBefore).reduce((a, b) => a + (b ?? 0), 0)).toBeGreaterThan(400);
    advance(s, 90 * MIN);
    const rep = s.reports.find((x) => x.title.startsWith('Rally Battle at'));
    expect(rep).toBeTruthy();
    expect(rep!.lines.join('\n')).toMatch(/Contributors/);
    expect(rep!.lines.join('\n')).toMatch(/bot1|Ironvale|Dunmoor|Redhollow|Silverfen|Oakenshield|Blackbriar|Highmarch|Thornwick/);
    if (rep!.win) expect(rep!.lines.join('\n')).toMatch(/split by contribution/);
    expect(s.alliance!.rallies.length).toBe(0);
    // allied survivors head home
    advance(s, 90 * MIN);
  });

  it('rally works on Lv 5+ monsters and rejects low-level monsters and missing allies', () => {
    const s = setup();
    const mon = s.monsters.find((m) => inPlayerZone(s)(m))!;
    mon.level = 6; mon.alive = true; mon.power = 50;
    for (const m of s.monsters) m.roamAt = T0 + 1000 * MIN; // keep the target from wandering off before the rally arrives
    expect(launchRally(s, mon.id, { militia: 50 }, 'warrior', 2, T0)).toMatch(/allied lord/);
    foundWithAllies(s, ['bot1']);
    wake(s, 'bot1');
    // Rival lords now start at Lv 1 beside the player; keep them asleep so none of them hunts the rally target first.
    for (const b of s.bots) if (b.id !== 'bot1') sleep(s, b.id);
    const low = s.monsters.find((m) => m.id !== mon.id)!;
    low.level = 2; low.boss = false;
    expect(launchRally(s, low.id, { militia: 50 }, 'warrior', 2, T0)).toMatch(/Lv 5/);
    expect(launchRally(s, mon.id, { militia: 200 }, 'warrior', 2, T0)).toBeNull();
    for (let i = 0; i < 120 && !s.marches.some((m) => m.allianceRole === 'rally'); i++) advance(s, 0.5 * MIN);
    expect(s.marches.some((m) => m.allianceRole === 'rally')).toBe(true);
    advance(s, 240 * MIN);
    expect(s.reports.some((r) => /^Rally (Victory|Defeat)/.test(r.title))).toBe(true);
  });

  it('rally can target a landmark', () => {
    const s = setup();
    foundWithAllies(s, ['bot1']);
    // a landmark the player's troops can reach without crossing an alliance-held gate
    const lm = s.landmarks!.find((l) => l.owner === null && inPlayerZone(s)(l))!;
    expect(launchRally(s, lm.id, { militia: 500, spearman: 200 }, 'warrior', 2, T0)).toBeNull();
    advance(s, 120 * MIN);
    expect(s.reports.some((r) => /Rally/.test(r.title))).toBe(true);
  });
});

describe('secrecy', () => {
  it('never exposes bot sleep schedules, active hours or personalities in alliance text or reports', () => {
    const s = setup();
    foundWithAllies(s, ['bot1', 'bot2']);
    wake(s, 'bot1'); sleep(s, 'bot2');
    requestReinforcements(s, T0);
    launchRally(s, townOf(s, 'bot6')!.id, { militia: 100 }, 'warrior', 5, T0);
    advance(s, 120 * MIN);
    sendGift(s, 'bot3', s.lastTick);
    const text = allianceVisibleText(s, s.lastTick) + '\n' + s.reports.map((r) => r.title + ' ' + r.lines.join(' ')).join('\n');
    expect(text).not.toMatch(/sleep|asleep|awake|hardcore|personality|steward|raider|castellan|claimant|active hours|offline|online/i);
    for (const f of ['src/ui/Alliance.tsx']) {
      const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
      expect(src).not.toMatch(/sleep|asleep|awake|hardcore|personality|steward|raider|castellan|claimant/i);
    }
  });
});

describe('save migration', () => {
  it('adds alliance state to pre-alliance saves without breaking towns, heroes or landmarks', () => {
    const s = setup();
    const storage = memStorage();
    const raw = JSON.parse(JSON.stringify(s));
    delete raw.alliance;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const loaded = loadGame(storage, T0 + MIN).state;
    expect(loaded.alliance).toBeTruthy();
    expect(loaded.alliance!.founded).toBe(false);
    expect(loaded.alliance!.diplo.length).toBe(loaded.bots.length);
    expect(loaded.towns.length).toBe(s.towns.length);
    expect(loaded.heroes.length).toBe(s.heroes.length);
    expect(loaded.landmarks!.length).toBe(s.landmarks!.length);
    // partial / malformed alliance data is repaired
    const broken = JSON.parse(JSON.stringify(loaded));
    broken.alliance = { founded: true, name: '', tag: 'toolong', members: ['bot1', 'ghost'] };
    expect(migrateAlliances(broken)).toBe(true);
    expect(broken.alliance.tag).toBe('CRW');
    expect(broken.alliance.members).toEqual(['bot1']);
    saveGame(storage, loaded);
    expect(loadGame(storage, T0 + 2 * MIN).state.alliance).toBeTruthy();
  });
});
