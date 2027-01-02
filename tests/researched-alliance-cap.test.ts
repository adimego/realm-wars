import { acceptWorldInvite } from './helpers/accepted-invite';
import { inviteAndAccept } from './helpers/accepted-invite';
import { newGame, playerTown } from '../src/game/sim/engine';
import { describe, it, expect } from 'vitest';
import { allianceMemberMax } from '../src/game/config/alliance';
import { embassyAllySlots, getBuildingUpgradeEffects } from '../src/game/sim/city';
import { createAlliance, inviteBlockReason, allianceOf, diploOf } from '../src/game/sim/alliances';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, type MultiplayerWorld,
} from '../src/game/sim/multiplayer';
import { territoryState } from '../src/game/sim/territory';
import { sharedAllianceSize } from '../src/game/sim/mpReinforce';
import { aiAllianceCapacity } from '../src/game/sim/aiAlliances';
import { loadGame, saveGame, type StorageLike } from '../src/game/save/save';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function setResearch(s: ReturnType<typeof newGame>, key: string, level: number) {
  const ts = territoryState(s);
  let t = ts.alliances.find((a) => a.allianceKey === key);
  if (!t) {
    t = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: s.lastTick, breaches: [] };
    ts.alliances.push(t);
  }
  t.research = { ...t.research, member_capacity: level };
}

function mp(humans = 3) {
  const w = createMultiplayerWorld(9, T0);
  const ids = Array.from({ length: humans }, (_, i) => 'u' + i);
  for (const id of ids) {
    joinMultiplayerWorld(w, { userId: id, lordName: id.toUpperCase() });
    const t = w.state.towns.find((x) => x.id === w.players[id].townId)!;
    t.buildings.castle = 5;
    t.buildings.embassy = 1;
  }
  expect(applyPlayerCommand(w, 'u0', { type: 'create_alliance', name: 'Fire', tag: 'FNA' }).ok).toBe(true);
  return { w, al: w.alliances[0].id, bots: w.state.bots.map((b) => b.id) };
}

function invite(w: MultiplayerWorld, user: string, bot: string) {
  diploOf({ alliance: w.players[user].alliance } as any, bot).trust = 100;
  const result = applyPlayerCommand(w, user, { type: 'game_action', action: 'invite_ally', args: [bot] });
  if (result.ok) acceptWorldInvite(w, bot);
  return result;
}

describe('researched alliance member capacity', () => {
  it.each([0, 1, 2, 5])('Solo invites and accepts allies up to the cap at research level %i, including after reload', (level) => {
    let s = newGame(T0, 4);
    s.tutorial.active = false;
    const p = playerTown(s);
    p.buildings.castle = 10;
    p.buildings.embassy = 1;
    expect(createAlliance(s, 'Solo', 'SOL', s.lastTick)).toBeNull();
    setResearch(s, 'player', level);
    const cap = 5 + level;
    const bots = s.bots.map((b) => b.id);
    expect(bots.length).toBeGreaterThanOrEqual(cap);
    for (const id of bots) diploOf(s, id).trust = 100;
    for (let i = 0; i < 4; i++) expect(inviteAndAccept(s, bots[i], s.lastTick)).toBeNull();

    const data = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => { data.set(k, v); },
      removeItem: (k) => { data.delete(k); },
    };
    saveGame(storage, s);
    s = loadGame(storage, s.lastTick).state;
    for (const id of bots) diploOf(s, id).trust = 100;
    expect(allianceMemberMax(s, 'player')).toBe(cap);
    expect(embassyAllySlots(1, s)).toBe(cap - 1);
    const effect = getBuildingUpgradeEffects(s, playerTown(s), 'embassy', 1, 2).find((e) => e.label === 'Allied lord slots');
    expect(effect?.from).toContain(String(cap - 1));
    for (let i = 4; i < cap - 1; i++) expect(inviteAndAccept(s, bots[i], s.lastTick)).toBeNull();
    expect(allianceOf(s).members.length + 1).toBe(cap);
    expect(inviteBlockReason(s, bots[cap - 1])).toContain('Your alliance is full');
    expect(inviteAndAccept(s, bots[cap - 1], s.lastTick)).toContain('Your alliance is full');
  });

  it.each([0, 1, 2, 5])('Multiplayer server invites bots up to the cap at research level %i', (level) => {
    let { w, al, bots } = mp(1);
    for (let i = 0; i < 4; i++) expect(invite(w, 'u0', bots[i])).toEqual({ ok: true });
    expect(sharedAllianceSize(w, al)).toBe(5);
    setResearch(w.state, al, level);
    const cap = 5 + level;
    w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    for (let i = 4; i < cap - 1; i++) {
      expect(invite(w, 'u0', bots[i])).toEqual({ ok: true });
    }
    expect(sharedAllianceSize(w, al)).toBe(cap);
    const blocked = invite(w, 'u0', bots[cap - 1]);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toContain('already has ' + cap + ' lords');
    const view = projectStateForPlayer(w, 'u0');
    expect(allianceMemberMax(view, 'player')).toBe(cap);
    expect(allianceMemberMax(view, al)).toBe(cap);
    expect(inviteBlockReason(view, bots[cap - 1])).toContain('full');
    expect(sharedAllianceSize(w, al)).toBe(cap);
  });

  it('applies each alliance its own researched cap to fellow human invitations and human joins', () => {
    const { w, al, bots } = mp(4);
    expect(applyPlayerCommand(w, 'u1', { type: 'join_alliance', allianceId: al }).ok).toBe(true);
    for (let i = 0; i < 3; i++) expect(invite(w, 'u0', bots[i])).toEqual({ ok: true });
    expect(sharedAllianceSize(w, al)).toBe(5);
    setResearch(w.state, al, 2);

    expect(invite(w, 'u1', bots[3])).toEqual({ ok: true });
    expect(sharedAllianceSize(w, al)).toBe(6);
    expect(applyPlayerCommand(w, 'u2', { type: 'join_alliance', allianceId: al }).ok).toBe(true);
    expect(sharedAllianceSize(w, al)).toBe(7);
    const denied = applyPlayerCommand(w, 'u3', { type: 'join_alliance', allianceId: al });
    expect(denied.ok).toBe(false);
    expect(invite(w, 'u1', bots[4]).ok).toBe(false);

    expect(applyPlayerCommand(w, 'u3', { type: 'create_alliance', name: 'Other', tag: 'OTH' }).ok).toBe(true);
    const other = w.players.u3.allianceId!;
    expect(allianceMemberMax(w, other)).toBe(5);
    for (let i = 5; i < 9; i++) expect(invite(w, 'u3', bots[i])).toEqual({ ok: true });
    expect(invite(w, 'u3', bots[9]).ok).toBe(false);
    expect(allianceMemberMax(w, al)).toBe(7);
  });

  it('opens bot alliance slots as soon as its member research is complete', () => {
    const { w } = mp(1);
    const ai = { id: 'ai_org_1', name: 'Rival', tag: 'RIV', members: [w.state.bots[0].id], organic: true, foundedAt: T0 };
    w.state.kingdom!.aiAlliances.push(ai as any);
    expect(aiAllianceCapacity(w.state, ai as any)).toBe(5);
    setResearch(w.state, ai.id, 2);
    expect(aiAllianceCapacity(w.state, ai as any)).toBe(7);
    setResearch(w.state, ai.id, 5);
    expect(aiAllianceCapacity(w.state, ai as any)).toBe(10);
  });
});
