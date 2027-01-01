import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newGame, playerTown, townOf, marchSlots } from '../src/game/sim/engine';
import { allianceOf, joinAlliedRally } from '../src/game/sim/alliances';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, humanTown,
  projectStateForPlayer, serializeMultiplayerWorld, deserializeMultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { warAlerts } from '../src/game/sim/allianceWarAlerts';
import { multiplayerWarAlerts } from '../src/game/sim/pushAllianceView';
import { validatePlayerCommand } from '../server/protocol';
import { RalliesTab, allianceRallyList } from '../src/ui/AllianceScreen';
import { WarAlertActions, WarAlertContext } from '../src/ui/AllianceWarAlerts';
import { DiplomacyPanel } from '../src/ui/Diplomacy';
import type { GameState } from '../src/game/sim/types';
import type { Rally } from '../src/game/sim/allianceTypes';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
const noop = () => {};
const html = (s: GameState, id: string, now = s.lastTick) =>
  renderToStaticMarkup(createElement(RalliesTab, {
    s, now, act: () => null, focusMap: noop, sub: 'rallies', setSub: noop,
    focusRallyId: id, goCity: noop, browseTargets: noop, reinforce: noop,
  }));

function mp(kind: 'bot' | 'human') {
  const w = createMultiplayerWorld(42, T0);
  for (const id of ['leader', 'member', 'third', 'enemy']) {
    joinMultiplayerWorld(w, { userId: id, lordName: id });
    const t = humanTown(w, id)!;
    t.buildings.castle = 6; t.buildings.embassy = 3; t.troops = { militia: 100, spearman: 20 };
    w.players[id].tutorial.active = false;
    for (const h of w.players[id].heroes) h.unlocked = true;
  }
  expect(applyPlayerCommand(w, 'leader', { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
  const al = w.alliances.find((a) => a.id === w.players.leader.allianceId)!;
  for (const id of ['member', 'third']) expect(applyPlayerCommand(w, id, { type: 'join_alliance', allianceId: al.id })).toEqual({ ok: true });
  expect(applyPlayerCommand(w, 'enemy', { type: 'create_alliance', name: 'Rivals', tag: 'RIV' })).toEqual({ ok: true });
  w.state.marches = [];
  const bot = w.state.bots[0].id;
  for (const ai of w.state.kingdom!.aiAlliances) ai.members = ai.members.filter((m) => m !== bot);
  w.players.leader.alliance!.members.push(bot);
  const base = humanTown(w, 'leader')!;
  const bt = townOf(w.state, bot)!;
  Object.assign(bt, { x: base.x + 80, y: base.y });
  Object.assign(humanTown(w, 'member')!, { x: base.x + 120, y: base.y });
  Object.assign(humanTown(w, 'third')!, { x: base.x + 160, y: base.y });
  const target = humanTown(w, 'enemy')!;
  const r: Rally = {
    id: 'join-test', targetId: target.id, targetType: 'town', prepMin: 5, startedAt: T0, departsAt: T0 + 300_000,
    troops: { militia: 50 }, heroId: null, joined: [], handled: [], phase: 'prep', marchId: null,
  };
  const stored = w.players.leader.alliance!;
  if (kind === 'bot') stored.alliedRallies = [{ ...r, leaderId: bot }];
  else stored.rallies = [r];
  const canonical = (world = w) => kind === 'bot' ? world.players.leader.alliance!.alliedRallies![0] : world.players.leader.alliance!.rallies[0];
  return { w, r, bot, canonical };
}
const join = (troops: Record<string, number> = { militia: 30 }, hero: string | null = 'warrior') =>
  ({ type: 'game_action', action: 'join_allied_rally', args: ['join-test', troops, hero] }) as PlayerCommand;

describe('joining allied rallies', () => {
  it.each(['bot', 'human'] as const)('lets every human ally join a %s-led Multiplayer rally and delivers the contingent', (kind) => {
    const { w, r, canonical } = mp(kind);
    for (const id of ['member', 'third']) {
      const v = projectStateForPlayer(w, id);
      const alert = warAlerts(v).find((a) => a.rallyId === r.id)!;
      expect(alert).toMatchObject({ canOpenRally: true, joinable: true });
      expect(multiplayerWarAlerts(w, id).find((a) => a.rallyId === r.id)).toMatchObject({ canOpenRally: true, joinable: true });
      const nav = { openRally: noop, focusMap: noop, openReports: noop, state: v };
      const actions = renderToStaticMarkup(createElement(WarAlertContext.Provider, { value: nav },
        createElement(WarAlertActions, { a: alert, now: v.lastTick })));
      expect(actions).toContain('Join Rally');
      for (const focus of [r.id, '']) {
        const view = html(v, focus);
        expect(view).toContain('Troops to send to the rally');
        expect(view).toContain('Hero for rally');
        expect(view).toContain('March time to');
        expect(view).toContain('Send troops to rally');
      }
      expect(allianceRallyList(v, v.lastTick)).toContainEqual(expect.objectContaining({ id: r.id, joinable: true }));
      const command = join();
      expect(validatePlayerCommand(command).ok).toBe(true);
      expect(applyPlayerCommand(w, id, command)).toEqual({ ok: true });
      const m = w.state.marches.find((x) => x.owner === w.players[id].ownerKey && x.rallyId === r.id)!;
      expect(m).toMatchObject({ troops: { militia: 30 }, heroId: 'warrior', phase: 'outbound' });
      expect(humanTown(w, id)!.troops.militia).toBe(70);
      expect(html(projectStateForPlayer(w, id), r.id)).toContain('Your contingent is marching to');
      expect(applyPlayerCommand(w, id, command).ok).toBe(false);
    }
    // Projections must never become a second stored copy of the rally.
    expect(w.players.member.alliance!.alliedRallies ?? []).toEqual([]);
    const restored = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    for (const m of restored.state.marches) if (m.rallyId === r.id) m.arriveAt = restored.state.lastTick + 1000;
    tickMultiplayerWorld(restored, 2);
    for (const id of ['member', 'third']) {
      expect(canonical(restored).joined).toContainEqual({ owner: restored.players[id].ownerKey, troops: { militia: 30 }, heroId: 'warrior' });
      const v = projectStateForPlayer(restored, id);
      expect(v.alliance!.alliedRallies!.find((x) => x.id === r.id)!.joined.some((j) => j.owner === 'player')).toBe(true);
      expect(html(v, r.id)).toContain('You joined this rally.');
      expect(applyPlayerCommand(restored, id, join()).ok).toBe(false);
    }
  });

  it('lets the human storing a bot-led rally join it in Multiplayer', () => {
    const { w, r, canonical } = mp('bot');
    expect(applyPlayerCommand(w, 'leader', join({ spearman: 5 }, null))).toEqual({ ok: true });
    const m = w.state.marches.find((x) => x.rallyId === r.id)!;
    m.arriveAt = w.state.lastTick + 1000;
    tickMultiplayerWorld(w, 2);
    expect(canonical().joined).toContainEqual({ owner: w.players.leader.ownerKey, troops: { spearman: 5 }, heroId: null });
  });

  it('rejects outsiders, invalid troops, unavailable heroes and joins after departure', () => {
    const { w, r } = mp('bot');
    expect(applyPlayerCommand(w, 'enemy', join()).ok).toBe(false);
    expect(projectStateForPlayer(w, 'enemy').alliance!.alliedRallies ?? []).toEqual([]);
    expect(applyPlayerCommand(w, 'member', join({ militia: 1000 })).ok).toBe(false);
    w.players.member.heroes.find((h) => h.id === 'warrior')!.unlocked = false;
    expect(applyPlayerCommand(w, 'member', join()).ok).toBe(false);
    w.state.lastTick = r.departsAt;
    expect(applyPlayerCommand(w, 'member', join({ militia: 5 }, null)).ok).toBe(false);
    expect(humanTown(w, 'member')!.troops.militia).toBe(100);
    expect(w.state.marches.filter((m) => m.rallyId === r.id)).toEqual([]);
  });

  it('sends the contingent home if its owner leaves the alliance before arriving', () => {
    const { w, r, canonical } = mp('bot');
    expect(applyPlayerCommand(w, 'member', join())).toEqual({ ok: true });
    expect(applyPlayerCommand(w, 'member', { type: 'leave_alliance' })).toEqual({ ok: true });
    const m = w.state.marches.find((x) => x.rallyId === r.id && x.owner === w.players.member.ownerKey);
    if (m && m.phase === 'outbound') {
      m.arriveAt = w.state.lastTick + 1000;
      tickMultiplayerWorld(w, 2);
    }
    expect(canonical()?.joined ?? []).toEqual([]);
    const back = w.state.marches.filter((x) => x.owner === w.players.member.ownerKey)
      .reduce((n, x) => n + (x.troops.militia ?? 0), 0);
    expect((humanTown(w, 'member')!.troops.militia ?? 0) + back).toBe(100);
  });

  function solo() {
    const s = newGame(T0, 42);
    s.tutorial.active = false;
    s.marches = [];
    const a = allianceOf(s);
    a.founded = true; a.members = ['bot1', 'bot2'];
    for (const ai of s.kingdom!.aiAlliances) ai.members = ai.members.filter((m) => m !== 'bot1' && m !== 'bot2');
    const p = playerTown(s), l = townOf(s, 'bot1')!;
    p.troops = { militia: 100 }; p.buildings.embassy = 3;
    l.x = p.x + 100; l.y = p.y;
    s.heroes.find((h) => h.id === 'warrior')!.unlocked = true;
    const target = townOf(s, 'bot6')!;
    a.alliedRallies = [{
      id: 'solo-join', leaderId: 'bot1', targetId: target.id, targetType: 'town', startedAt: T0, departsAt: T0 + 300_000,
      troops: { militia: 50 }, heroId: null, joined: [], handled: ['bot1', 'bot2'], phase: 'prep', marchId: null,
    }];
    return { s, a, p, r: a.alliedRallies[0] };
  }

  it('sends the chosen troops and hero to an allied rally in Solo', () => {
    const { s, p, r } = solo();
    expect(html(s, r.id)).toContain('Send troops to rally');
    expect(joinAlliedRally(s, r.id, { militia: 25 }, 'warrior', T0)).toBeNull();
    expect(p.troops.militia).toBe(75);
    expect(s.marches.find((m) => m.rallyId === r.id)).toMatchObject({ troops: { militia: 25 }, heroId: 'warrior', allianceRole: 'alliedRallyJoin' });
    expect(html(s, r.id)).not.toContain('Send troops to rally');
    expect(joinAlliedRally(s, r.id, { militia: 5 }, null, T0)).toMatch(/already marching/);
  });

  it('shows a clear reason instead of hiding unavailable join controls', () => {
    {
      const { s, p, r } = solo(); p.troops = {};
      expect(html(s, r.id)).toContain('No troops at home');
      expect(html(s, r.id)).not.toContain('Send troops to rally');
      expect(joinAlliedRally(s, r.id, { militia: 1 }, null, T0)).toBe('No troops at home.');
    }
    {
      const { s, r } = solo();
      expect(html(s, r.id, r.departsAt)).toContain('Joining is closed');
      r.phase = 'marching';
      expect(html(s, r.id)).toContain('This rally has already departed');
      expect(renderToStaticMarkup(createElement(DiplomacyPanel, { s, now: T0, act: () => null }))).toContain('This rally has already departed');
    }
    {
      const { s, a, r } = solo(); a.members = ['bot2'];
      expect(html(s, r.id)).not.toContain('data-rally-card="' + r.id + '"');
      expect(html(s, r.id)).toContain('That rally has ended or is no longer available.');
      expect(joinAlliedRally(s, r.id, { militia: 1 }, null, T0)).not.toBeNull();
    }
    {
      const { s, p, r } = solo();
      const l = townOf(s, 'bot2')!;
      for (let i = 0; i < marchSlots(s, 'player'); i++) {
        s.marches.push({
          id: 'busy-' + i, owner: 'player', kind: 'reinforce', phase: 'outbound', fromTownId: p.id, targetId: l.id, targetType: 'town',
          sx: p.x, sy: p.y, tx: l.x, ty: l.y, departAt: T0, arriveAt: T0 + 60_000, troops: { militia: 1 }, heroId: null,
          cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, label: '',
        });
      }
      expect(html(s, r.id)).toContain('All march slots are busy.');
      expect(joinAlliedRally(s, r.id, { militia: 1 }, null, T0)).toBe('All march slots are busy.');
    }
    {
      const { s } = solo();
      expect(html(s, 'ended-rally')).toContain('That rally has ended or is no longer available.');
    }
  });
});
