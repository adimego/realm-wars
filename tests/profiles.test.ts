import { describe, it, expect } from 'vitest';
import { newGame, playerTown } from '../src/game/sim/engine';
import { allianceOf, createAlliance, diploOf, proposeNap, rivalAllianceRows } from '../src/game/sim/alliances';
import { allianceKeyOf } from '../src/game/sim/kingdom';
import {
  playerProfile, allianceProfile, profileLordPower, profileRefForKey, allianceRefOf,
} from '../src/game/sim/profiles';
import type { GameState } from '../src/game/sim/types';
import { lordPower, powerBreakdowns } from '../src/game/sim/power';
import { seedLegacyRivalAlliances } from './legacyAlliances';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function setup() {
  const s = newGame(T0, 42);
  s.tutorial.active = false;
  playerTown(s).buildings.embassy = 4;
  allianceOf(s);
  seedLegacyRivalAlliances(s);
  return s;
}

const SECRET_KEYS = ['personality', 'sleepStart', 'sleepEnd', 'wakeOnAlert', 'nextLoginAt', 'groggyWakeAt', 'pendingAlerts', 'lastActionAt',
  'diploAiNextAt', 'alliedRallyNextAt', 'counterNextAt', 'bots'];

function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); allKeys(x, out); }
  return out;
}

function rivalInAlliance(s: GameState): string {
  const b = s.bots.find((x) => { const k = allianceKeyOf(s, x.id); return !!k && k.startsWith('ai_'); })!;
  return b.id;
}

describe('profile view models', () => {
  it('builds a player profile for the player and rival lords', () => {
    const s = setup();
    const me = playerProfile(s, 'player', T0)!;
    expect(me.isSelf).toBe(true);
    expect(me.relation).toBe('You');
    expect(me.castleName).toBe(playerTown(s).name);
    const id = rivalInAlliance(s);
    const vm = playerProfile(s, id, T0)!;
    expect(vm.name).toBe(s.towns.find((t) => t.owner === id)!.name);
    expect(vm.alliance).not.toBeNull();
    expect(vm.alliance!.key).toBe(allianceKeyOf(s, id));
    expect(vm.zone.length).toBeGreaterThan(0);
    expect(playerProfile(s, 'nobody', T0)).toBeNull();
  });

  it('shows full aggregate power for rival lords, you and allies, before and after scouting', () => {
    const s = setup();
    const id = rivalInAlliance(s);
    const t = s.towns.find((x) => x.owner === id)!;
    t.troops = { militia: 5000 };
    const before = profileLordPower(s, id);
    expect(before.includesTroops).toBe(true);
    expect(before.power).toBe(lordPower(s, id));
    s.reports.unshift({ id: 'rs1', at: T0, kind: 'scout', title: 'Scout', lines: [], scout: { targetId: t.id, targetType: 'town' } } as never);
    const after = profileLordPower(s, id);
    expect(after.includesTroops).toBe(true);
    expect(after.power).toBe(Math.round(5000 * 1.3) + powerBreakdowns(s).get(id)!.city);
    expect(after.power).toBe(lordPower(s, id));
    expect(profileLordPower(s, 'player').includesTroops).toBe(true);
  });

  it('reports diplomatic standing: Ally, NAP, Hostile', () => {
    const s = setup();
    createAlliance(s, 'Test Pact', 'TST', T0);
    const id = rivalInAlliance(s);
    const key = allianceKeyOf(s, id)!;
    diploOf(s, id).trust = 10;
    expect(playerProfile(s, id, T0)!.relation).toBe('Hostile');
    allianceOf(s).members.push(id);
    expect(playerProfile(s, id, T0)!.relation).toBe('Ally');
    expect(allianceRefOf(s, id)!.key).toBe('player');
    allianceOf(s).members = allianceOf(s).members.filter((m) => m !== id);
    for (const m of allianceProfile(s, key, T0)!.members) diploOf(s, m.owner).trust = 50;
    expect(proposeNap(s, 'player', key, T0)).toBeNull();
    // Force an active pact directly if the proposal needs AI acceptance.
    const a = allianceOf(s);
    if (!(a.pacts ?? []).some((p) => p.otherKey === key)) (a.pacts ??= []).push({ id: 'nap1', otherKey: key, startedAt: T0, expiresAt: T0 + 1e9, by: 'player' });
    expect(playerProfile(s, id, T0)!.relation).toBe('NAP');
    const ap = allianceProfile(s, key, T0)!;
    expect(ap.relation).toBe('NAP');
    expect(ap.diplo.kind).toBe('pact');
  });

  it('builds alliance profiles with leader, roster and holdings', () => {
    const s = setup();
    createAlliance(s, 'Crown Vanguard', 'CRW', T0);
    const mine = allianceProfile(s, 'player', T0)!;
    expect(mine.relation).toBe('Your Alliance');
    expect(mine.leader!.owner).toBe('player');
    expect(mine.members[0].role).toBe('Leader');
    const key = allianceKeyOf(s, rivalInAlliance(s))!;
    const ap = allianceProfile(s, key, T0)!;
    expect(ap.members.length).toBeGreaterThan(0);
    expect(ap.members.filter((m) => m.role === 'Leader')).toHaveLength(1);
    expect(ap.memberCount).toBe(ap.members.length);
    expect(ap.totalPower).toBe(ap.members.reduce((x, m) => x + m.power, 0));
    expect(ap.tag.length).toBeGreaterThan(0);
    expect(allianceProfile(s, 'nope', T0)).toBeNull();
  });

  it('routes diplomacy keys to alliance profiles, and lone lords to player profiles', () => {
    const s = setup();
    for (const row of rivalAllianceRows(s, T0)) {
      const ref = profileRefForKey(s, row.key);
      if (row.key.startsWith('ai_')) expect(ref.kind).toBe('alliance');
      else { expect(ref.kind).toBe('player'); expect(playerProfile(s, row.key, T0)).not.toBeNull(); }
    }
    expect(profileRefForKey(s, 'player').kind).toBe('alliance');
  });

  it('never leaks secret bot behaviour into profile view models', () => {
    const s = setup();
    createAlliance(s, 'Crown Vanguard', 'CRW', T0);
    const keys = new Set<string>();
    const json: string[] = [];
    for (const t of s.towns) { const vm = playerProfile(s, t.owner, T0); allKeys(vm, keys); json.push(JSON.stringify(vm)); }
    for (const k of ['player', ...rivalAllianceRows(s, T0).map((r) => r.key)]) { const vm = allianceProfile(s, k, T0); allKeys(vm, keys); json.push(JSON.stringify(vm)); }
    for (const secret of SECRET_KEYS) expect(keys.has(secret)).toBe(false);
    const personalities = ['steward', 'raider', 'castellan', 'claimant'];
    for (const j of json) for (const p of personalities) expect(j.toLowerCase()).not.toContain('"' + p + '"');
    for (const j of json) expect(j.toLowerCase()).not.toMatch(/sleep|online|offline|groggy/);
  });
});
