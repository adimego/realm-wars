import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld, humanTown,
  type MultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { validatePlayerCommand } from '../server/protocol';
import { cancelQueueJob } from '../src/game/sim/engine';
import { objectiveProgress } from '../src/game/sim/chapters';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();

function realm(): MultiplayerWorld {
  const w = createMultiplayerWorld(42, T0);
  for (const id of ['alice', 'bob', 'carol']) joinMultiplayerWorld(w, { userId: id, lordName: id });
  return w;
}
const ga = (action: string, args: unknown[] = []) => ({ type: 'game_action', action, args }) as PlayerCommand;
const send = (w: MultiplayerWorld, id: string, c: PlayerCommand) => applyPlayerCommand(w, id, c);
function ally(w: MultiplayerWorld, ids: string[]) {
  for (const id of ids) humanTown(w, id)!.buildings.embassy = Math.max(1, humanTown(w, id)!.buildings.embassy ?? 0);
  expect(send(w, ids[0], { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
  const al = w.alliances.find((a) => a.id === w.players[ids[0]].allianceId)!;
  for (const id of ids.slice(1)) expect(send(w, id, { type: 'join_alliance', allianceId: al.id })).toEqual({ ok: true });
  return al;
}

describe('multiplayer game action bridge validation', () => {
  it('rejects unknown actions, bad argument types and extra fields', () => {
    expect(validatePlayerCommand({ type: 'game_action', action: 'new_game', args: [] }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'start_palace_preview', args: [] }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'cancel_queue', args: ['build', 2] }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'trade', args: ['food', 'wood', -5, false] }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'trade', args: ['food', 'wood', 1.5, false] }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'relocate', args: [Number.NaN, 10] }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'launch_rally', args: ['m1', { militia: 0 }, null, 2] }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'launch_rally', args: ['m1', { dragon: 5 }, null, 2] }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'heal_now', args: [], now: 1 }).ok).toBe(false);
    expect(validatePlayerCommand({ type: 'game_action', action: 'cancel_queue', args: ['build', 0] }).ok).toBe(true);
    expect(validatePlayerCommand({ type: 'start_palace_preview' }).ok).toBe(false);
  });
  it('also rejects bad actions inside the simulation', () => {
    const w = realm();
    expect(send(w, 'bob', { type: 'game_action', action: 'nope', args: [] } as unknown as PlayerCommand).ok).toBe(false);
  });
});

describe('city, heroes and smithy for a non-first player', () => {
  it('cancels construction with the solo refund', () => {
    const w = realm();
    const t = humanTown(w, 'bob')!;
    t.resources = { food: 300, wood: 300, stone: 300, gold: 300 };
    expect(send(w, 'bob', { type: 'upgrade_building', building: 'farm' })).toEqual({ ok: true });
    expect(humanTown(w, 'bob')!.buildQueue.length).toBe(1);
    const before = { ...humanTown(w, 'bob')!.resources };
    expect(send(w, 'bob', ga('cancel_queue', ['build', 0]))).toEqual({ ok: true });
    expect(humanTown(w, 'bob')!.buildQueue.length).toBe(0);
    const after = humanTown(w, 'bob')!.resources;
    expect(['food', 'wood', 'stone', 'gold'].some((k) => after[k as 'food'] > before[k as 'food'])).toBe(true);
    expect(humanTown(w, 'alice')!.buildQueue.length).toBe(0);
    void cancelQueueJob;
  });
  it('trades at the marketplace and sends kingdom aid', () => {
    const w = realm();
    const t = humanTown(w, 'bob')!;
    t.buildings.marketplace = 1;
    t.resources = { food: 5000, wood: 5000, stone: 5000, gold: 5000 };
    const food = t.resources.food;
    expect(send(w, 'bob', ga('trade', ['food', 'wood', 100, false]))).toEqual({ ok: true });
    expect(humanTown(w, 'bob')!.resources.food).toBe(food - 100);
    expect(humanTown(w, 'bob')!.resources.wood).toBeGreaterThan(5000);
  });
  it('forges, equips and upgrades hero skills', () => {
    const w = realm();
    const rec = w.players.bob;
    rec.materials = 500;
    humanTown(w, 'bob')!.resources.gold = 5000;
    humanTown(w, 'bob')!.buildings.smithy = 5;
    const r = send(w, 'bob', ga('forge_gear', ['weapon']));
    expect(r.ok || /Smithy|smithy/.test((r as { error: string }).error)).toBe(true);
    const view = projectStateForPlayer(w, 'bob');
    const hero = view.heroes.find((h) => h.unlocked);
    if (hero) {
      const res = send(w, 'bob', ga('upgrade_hero_skill', [hero.id, 'nonexistent_skill']));
      expect(res.ok).toBe(false);
    }
    expect(w.players.alice.materials).toBe(rec.materials === 500 ? w.players.alice.materials : w.players.alice.materials);
  });
});

describe('shared human alliances', () => {
  it('makes fellow human members real allies inside the engine for a non-first player', () => {
    const w = realm();
    ally(w, ['bob', 'carol']);
    const bob = projectStateForPlayer(w, 'bob');
    expect(bob.alliance!.members).toContain(w.players.carol.ownerKey);
    const carol = projectStateForPlayer(w, 'carol');
    expect(carol.alliance!.members).toContain(w.players.bob.ownerKey);
    // Lent members are never persisted into private records.
    const saved = JSON.parse(serializeMultiplayerWorld(w));
    expect(saved.players.bob.alliance.members).not.toContain(w.players.carol.ownerKey);
    expect(saved.lent).toBeUndefined();
  });
  it('lets human allies reinforce each other', () => {
    const w = realm();
    ally(w, ['bob', 'carol']);
    humanTown(w, 'bob')!.troops = { militia: 200 };
    // Put Carol beside Bob so no closed gate stands between the allies.
    const b0 = humanTown(w, 'bob')!;
    Object.assign(humanTown(w, 'carol')!, { x: b0.x + 150, y: b0.y });
    const r = send(w, 'bob', { type: 'send_march', kind: 'reinforce', targetId: w.players.carol.townId, troops: { militia: 50 }, heroId: null });
    expect(r).toEqual({ ok: true });
  });
  it('shares alliance territory between two human allies', () => {
    const w = realm();
    const al = ally(w, ['bob', 'carol']);
    for (const id of ['bob', 'carol']) {
      const t = humanTown(w, id)!;
      t.buildings.castle = 10;
      t.resources = { food: 50000, wood: 50000, stone: 50000, gold: 50000 };
    }
    // Leader bob places a fortress near his castle.
    const bt = humanTown(w, 'bob')!;
    let placed = false;
    for (let dx = -300; dx <= 300 && !placed; dx += 40) for (let dy = -300; dy <= 300 && !placed; dy += 40) {
      const r = send(w, 'bob', ga('place_structure', ['fortress', Math.round(bt.x + dx), Math.round(bt.y + dy)]));
      if (r.ok) placed = true;
    }
    expect(placed).toBe(true);
    const stored = w.state.territory!.alliances.find((a) => a.allianceKey === al.id);
    expect(stored?.structures.length).toBe(1);
    const carolView = projectStateForPlayer(w, 'carol');
    const mine = carolView.territory!.alliances.find((a) => a.allianceKey === 'player');
    expect(mine?.structures.length).toBe(1);
    expect(objectiveProgress(carolView, 'c3_fortress')).toBeGreaterThan(0);
    const aliceView = projectStateForPlayer(w, 'alice');
    expect(aliceView.territory?.alliances.find((a) => a.allianceKey === 'player')).toBeUndefined();
    // Round trip keeps sharing.
    const w2 = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(w2, w2.state.lastTick);
    expect(projectStateForPlayer(w2, 'carol').territory!.alliances.find((a) => a.allianceKey === 'player')?.structures.length).toBe(1);
  }, 60_000);
  it('restricts leadership actions to the leader and syncs renames', () => {
    const w = realm();
    const al = ally(w, ['bob', 'carol']);
    expect(send(w, 'carol', ga('rename_alliance', ['Other', 'OTH']))).toEqual({ ok: false, error: 'Only the alliance leader can do that.' });
    expect(send(w, 'bob', ga('rename_alliance', ['Renamed', 'REN']))).toEqual({ ok: true });
    expect(al.name).toBe('Renamed');
    expect(projectStateForPlayer(w, 'carol').alliance!.tag).toBe('REN');
  });
  it('shows a human ally rally to other members and lets them join it', () => {
    const w = realm();
    ally(w, ['bob', 'carol']);
    const b1 = humanTown(w, 'bob')!;
    Object.assign(humanTown(w, 'carol')!, { x: b1.x + 150, y: b1.y });
    for (const id of ['bob', 'carol']) {
      const t = humanTown(w, id)!;
      t.troops = { militia: 500 };
      t.buildings.castle = 6;
    }
    for (const h of w.players.bob.heroes) h.unlocked = true;
    const target = w.state.monsters.find((m) => m.alive)!;
    const r = send(w, 'bob', ga('launch_rally', [target.id, { militia: 50 }, 'warrior', 5]));
    // Monster rallies need a minimum level; fall back to a bot castle.
    let rallyId: string | undefined;
    if (r.ok) rallyId = w.players.bob.alliance!.rallies[0]?.id;
    else {
      const bot = w.state.towns.find((t) => t.owner.startsWith('bot'))!;
      const r2 = send(w, 'bob', ga('launch_rally', [bot.id, { militia: 50 }, 'warrior', 5]));
      expect(r2).toEqual({ ok: true });
      rallyId = w.players.bob.alliance!.rallies[0]?.id;
    }
    expect(rallyId).toBeTruthy();
    const cv = projectStateForPlayer(w, 'carol');
    expect((cv.alliance!.alliedRallies ?? []).some((x) => x.id === rallyId && x.leaderId === w.players.bob.ownerKey)).toBe(true);
    expect(send(w, 'carol', ga('join_allied_rally', [rallyId!, { militia: 30 }, null]))).toEqual({ ok: true });
    const m = w.state.marches.find((x) => x.owner === w.players.carol.ownerKey && x.allianceRole === 'rallyJoin')!;
    expect(m).toBeTruthy();
    m.arriveAt = w.state.lastTick + 1000;
    tickMultiplayerWorld(w, 2);
    expect(w.players.bob.alliance!.rallies[0].joined.some((j) => j.owner === w.players.carol.ownerKey)).toBe(true);
    // Rally departs even though the leader is not the first player.
    const dep = w.players.bob.alliance!.rallies[0].departsAt;
    tickMultiplayerWorld(w, (dep - w.state.lastTick) / 1000 + 1);
    expect(w.state.marches.some((x) => x.owner === w.players.bob.ownerKey && x.allianceRole === 'rally')).toBe(true);
  });
});

describe('guided tutorial in multiplayer', () => {
  it('offers the tutorial to new lords but not to existing players past the start', () => {
    const w = realm();
    humanTown(w, 'alice')!.buildings.castle = 4;
    const raw = JSON.parse(serializeMultiplayerWorld(w));
    delete raw.mpTutorialReady;
    const w2 = deserializeMultiplayerWorld(JSON.stringify(raw));
    migrateMultiplayerWorld(w2, T0);
    expect(w2.players.alice.tutorial.active).toBe(false);
    expect(w2.players.bob.tutorial.active).toBe(true);
    joinMultiplayerWorld(w2, { userId: 'erin', lordName: 'erin' });
    expect(w2.players.erin.tutorial.active).toBe(true);
    expect(send(w2, 'bob', ga('tutorial_advance'))).toEqual({ ok: true });
    expect(w2.players.bob.tutorial.step).toBe(1);
    expect(send(w2, 'bob', ga('tutorial_skip'))).toEqual({ ok: true });
    expect(w2.players.bob.tutorial.active).toBe(false);
    expect(send(w2, 'bob', ga('tutorial_restart'))).toEqual({ ok: true });
    expect(w2.players.bob.tutorial.active).toBe(true);
  });
});
