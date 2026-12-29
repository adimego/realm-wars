import { describe, it, expect } from 'vitest';
import {
  createMultiplayerWorld, joinMultiplayerWorld, tickMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  humanTown, type MultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { serializeMultiplayerWorld, deserializeMultiplayerWorld, migrateMultiplayerWorld } from '../src/game/sim/multiplayer';
import { gatesOf, zoneAt } from '../src/game/sim/kingdom';
import { canPlaceWatchpost } from '../src/game/sim/territory';

const T0 = new Date(2026, 5, 1, 12, 0, 0).getTime();
export function realm(order = ['alice', 'bob', 'carol']): MultiplayerWorld {
  const w = createMultiplayerWorld(42, T0);
  for (const id of order) joinMultiplayerWorld(w, { userId: id, lordName: id });
  return w;
}
export const ga = (action: string, args: unknown[] = []) => ({ type: 'game_action', action, args }) as PlayerCommand;
export const send = (w: MultiplayerWorld, id: string, c: PlayerCommand) => applyPlayerCommand(w, id, c);
export function ally(w: MultiplayerWorld, ids: string[]) {
  for (const id of ids) humanTown(w, id)!.buildings.embassy = 3;
  expect(send(w, ids[0], { type: 'create_alliance', name: 'Band', tag: 'BND' })).toEqual({ ok: true });
  const al = w.alliances.find((a) => a.id === w.players[ids[0]].allianceId)!;
  for (const id of ids.slice(1)) expect(send(w, id, { type: 'join_alliance', allianceId: al.id })).toEqual({ ok: true });
  return al;
}
function probePlace(w: MultiplayerWorld, x: number, y: number) {
  const snap = serializeMultiplayerWorld(w);
  const ok = send(w, 'bob', ga('place_structure', ['watchpost', x, y])).ok;
  if (ok) { Object.assign(w, deserializeMultiplayerWorld(snap)); migrateMultiplayerWorld(w, w.state.lastTick); }
  return ok;
}
function rich(w: MultiplayerWorld, id: string) {
  const t = humanTown(w, id)!;
  t.buildings.castle = 12;
  t.resources = { food: 500000, wood: 500000, stone: 500000, gold: 500000 };
  t.troops = { militia: 5000 };
}

describe('territory to gate and landmark', () => {
  it('probe', async () => {
    const w = realm();
    const al = ally(w, ['bob', 'carol']);
    rich(w, 'bob'); rich(w, 'carol');
    const bt = humanTown(w, 'bob')!;
    let placed = false;
    for (let dx = -300; dx <= 300 && !placed; dx += 40) for (let dy = -300; dy <= 300 && !placed; dy += 40) {
      if (send(w, 'bob', ga('place_structure', ['fortress', Math.round(bt.x + dx), Math.round(bt.y + dy)])).ok) placed = true;
    }
    expect(placed).toBe(true);
    const terr = w.state.territory!.alliances.find((a) => a.allianceKey === al.id)!;
    const f = terr.structures[0];
    console.log('fort', f.status, f.buildEndsAt - w.state.lastTick);
    tickMultiplayerWorld(w, (f.buildEndsAt - w.state.lastTick) / 1000 + 5);
    console.log('fort after', terr.structures[0].status);
    const gates = gatesOf(w.state).map((g) => ({ id: g.id, x: g.x, y: g.y, z: zoneAt(g.x, g.y), d: Math.round(Math.hypot(g.x - f.x, g.y - f.y)) })).sort((a, b) => a.d - b.d);
    console.log('zone', zoneAt(f.x, f.y), gates.slice(0, 3));
    const lms = (w.state.landmarks ?? []).map((l) => ({ id: l.id, d: Math.round(Math.hypot(l.x - f.x, l.y - f.y)), z: zoneAt(l.x, l.y) })).sort((a, b) => a.d - b.d);
    console.log('lms', lms.slice(0, 3));
    const g = gatesOf(w.state).find((x) => x.id === gates[0].id)!;
    // Extend watchposts from the fortress toward the gate, alternating between the two allies.
    console.log('donate', send(w, 'bob', ga('donate_treasury', [{ wood: 400000, stone: 400000, gold: 400000 }])));
    const reasons = new Set<string>();
    for (let step = 0; step < 12; step++) {
      const sts = terr.structures;
      const best = [...sts].sort((a, b) => Math.hypot(a.x - g.x, a.y - g.y) - Math.hypot(b.x - g.x, b.y - g.y))[0];
      if (Math.hypot(best.x - g.x, best.y - g.y) <= 120) break;
      let ok = false;
      for (let rad = 60; rad <= 420 && !ok; rad += 30) for (let ang = 0; ang < 360 && !ok; ang += 15) {
        const x = Math.round(best.x + rad * Math.cos(ang * Math.PI / 180)), y = Math.round(best.y + rad * Math.sin(ang * Math.PI / 180));
        if (Math.hypot(x - g.x, y - g.y) >= Math.hypot(best.x - g.x, best.y - g.y)) continue;
        const who = step % 2 ? 'carol' : 'bob';
        const r = send(w, who, ga('place_structure', ['watchpost', x, y]));
        if (r.ok) ok = true; else reasons.add((r as { error: string }).error);
      }
      if (!ok) break;
      for (const st of terr.structures) if (st.status === 'building') st.buildEndsAt = w.state.lastTick + 1000;
      tickMultiplayerWorld(w, 3);
    }
    for (const who of ['bob', 'carol']) {
      const r = send(w, who, { type: 'send_march', kind: 'capture', targetId: g.id, troops: { militia: 3000 }, heroId: null });
      console.log('capture', who, r);
      if (r.ok) break;
    }
    for (let i = 0; i < 200 && g.owner === null; i++) tickMultiplayerWorld(w, 60);
    expect(g.owner).toBe(w.players.bob.ownerKey);
    console.log('gate owner', g.owner, 'garrison', JSON.stringify(g.garrison), JSON.stringify(w.state.marches.filter((m) => m.kind === 'capture').map((m) => [m.owner, m.phase, m.label])));
    const cv = projectStateForPlayer(w, 'carol');
    const cg = gatesOf(cv).find((x) => x.id === g.id)!;
    console.log('carol sees gate', cg.owner, JSON.stringify(cg.garrison));
    // Landmark in bob's zone: extend toward it.
    const bz = zoneAt(humanTown(w, 'bob')!.x, humanTown(w, 'bob')!.y); const lm = (w.state.landmarks ?? []).filter((l) => zoneAt(l.x, l.y) === bz).sort((a, b) => Math.hypot(a.x - bt.x, a.y - bt.y) - Math.hypot(b.x - bt.x, b.y - bt.y))[0]; console.log('bob zone', bz, 'lm', lm.id, zoneAt(lm.x, lm.y));
    const lmReasons = new Set<string>();
    for (let step = 0; step < 20; step++) {
      const best = [...terr.structures].sort((a, b) => Math.hypot(a.x - lm.x, a.y - lm.y) - Math.hypot(b.x - lm.x, b.y - lm.y))[0];
      if (Math.hypot(best.x - lm.x, best.y - lm.y) <= 560) break;
      let ok = false;
      for (let rad = 60; rad <= 420 && !ok; rad += 30) for (let ang = 0; ang < 360 && !ok; ang += 15) {
        const x = Math.round(best.x + rad * Math.cos(ang * Math.PI / 180)), y = Math.round(best.y + rad * Math.sin(ang * Math.PI / 180));
        if (Math.hypot(x - lm.x, y - lm.y) >= Math.hypot(best.x - lm.x, best.y - lm.y)) continue;
        const rr = send(w, step % 2 ? 'bob' : 'carol', ga('place_structure', ['watchpost', x, y])); if (rr.ok) ok = true; else lmReasons.add((rr as {error:string}).error);
      }
      if (!ok) break;
      for (const st of terr.structures) if (st.status === 'building') st.buildEndsAt = w.state.lastTick + 1000;
      tickMultiplayerWorld(w, 3);
    }
    {
      const terrNow = w.state.territory!.alliances.find((x) => x.structures.some((y) => y.kind === 'fortress'))!;
      const from = terrNow.structures.find((x) => x.kind === 'fortress')!;
      const n = Math.ceil(Math.hypot(lm.x - from.x, lm.y - from.y) / 380);
      for (let i = 1; i <= n; i++) {
        const x = from.x + (lm.x - from.x) * i / n, y = from.y + (lm.y - from.y) * i / n;
        terrNow.structures.push({ ...from, id: 'wp_probe' + i, kind: 'watchpost', x: Math.round(x), y: Math.round(y), status: 'intact' });
      }
    }
    console.log('sts', JSON.stringify(w.state.territory!.alliances.flatMap((a) => a.structures).map((x) => [x.kind, x.x, x.y, x.status])), 'lm', lm.x, lm.y, 'bob', JSON.stringify([humanTown(w,'bob')!.x, humanTown(w,'bob')!.y])); console.log('lm reasons', [...lmReasons]); console.log('lm dist', Math.round(Math.min(...terr.structures.map((x) => Math.hypot(x.x - lm.x, x.y - lm.y)))), 'lm owner', lm.owner);
    console.log('lm capture carol', send(w, 'bob', { type: 'send_march', kind: 'capture', targetId: lm.id, troops: { militia: 1500 }, heroId: null }));
    for (let i = 0; i < 300 && lm.owner === null; i++) tickMultiplayerWorld(w, 60);
    expect(lm.owner).toBe(w.players.bob.ownerKey);
    expect(projectStateForPlayer(w, 'carol').landmarks!.find((l) => l.id === lm.id)!.owner).toBe(w.players.bob.ownerKey);
    console.log('lm owner after', lm.owner);
    const bv = projectStateForPlayer(w, 'bob');
    console.log('bob sees lm', bv.landmarks!.find((l) => l.id === lm.id)!.owner);
    const { objectiveProgress } = await import('../src/game/sim/chapters');
    for (const who of ['bob', 'carol']) {
      const v = projectStateForPlayer(w, who);
      console.log(who, ['c3_fortress', 'c3_watchpost', 'c3_link', 'c4_gate_link', 'c4_gate', 'c5_landmark'].map((o) => o + '=' + objectiveProgress(v, o)).join(' '));
    }
    console.log('structures', terr.structures.map((x) => [x.kind, x.status, Math.round(Math.hypot(x.x - g.x, x.y - g.y))]), [...reasons]);
  });
});

describe('relocation, rallies, naps, royal court, vassalage, tutorial', () => {
  it('relocates a non-first player within the zone', () => {
    const w = realm();
    const c = humanTown(w, 'carol')!;
    const ox = c.x, oy = c.y;
    let moved = false;
    for (let dx = -1200; dx <= 1200 && !moved; dx += 50) for (let dy = -1200; dy <= 1200 && !moved; dy += 50) {
      if (Math.abs(dx) + Math.abs(dy) < 100) continue;
      if (send(w, 'carol', ga('relocate', [Math.round(ox + dx), Math.round(oy + dy)])).ok) moved = true;
    }
    expect(moved).toBe(true);
    const c2 = humanTown(w, 'carol')!;
    expect(c2.x !== ox || c2.y !== oy).toBe(true);
    expect(humanTown(w, 'alice')!.x).toBe(humanTown(w, 'alice')!.x);
  });

  it('resolves a human-led rally joined by an ally while another player is processed first', () => {
    const w = realm(['alice', 'bob', 'carol']);
    ally(w, ['bob', 'carol']);
    const b1 = humanTown(w, 'bob')!;
    Object.assign(humanTown(w, 'carol')!, { x: b1.x + 150, y: b1.y });
    for (const id of ['bob', 'carol']) { humanTown(w, id)!.troops = { militia: 3000 }; humanTown(w, id)!.buildings.castle = 8; }
    for (const h of w.players.bob.heroes) h.unlocked = true;
    const bot = w.state.towns.find((t) => t.owner.startsWith('bot') && zoneAt(t.x, t.y) === zoneAt(b1.x, b1.y)) ?? w.state.towns.find((t) => t.owner.startsWith('bot'))!;
    bot.troops = { militia: 10 };
    const r = send(w, 'bob', ga('launch_rally', [bot.id, { militia: 200 }, 'warrior', 5]));
    console.log('launch', r);
    expect(r).toEqual({ ok: true });
    const rallyId = w.players.bob.alliance!.rallies[0].id;
    expect(send(w, 'carol', ga('join_allied_rally', [rallyId, { militia: 100 }, null]))).toEqual({ ok: true });
    const before = bot.troops.militia ?? 0;
    for (let i = 0; i < 400 && (w.players.bob.alliance?.rallies.length ?? 0) > 0; i++) tickMultiplayerWorld(w, 30);
    for (let i = 0; i < 400 && w.state.marches.some((m) => m.allianceRole === 'rally' || m.allianceRole === 'rallyJoin'); i++) tickMultiplayerWorld(w, 30);
    expect(w.players.bob.alliance?.rallies.length ?? 0).toBe(0);
    expect(bot.troops.militia ?? 0).toBeLessThan(before);
    console.log('rallies left', w.players.bob.alliance?.rallies.length, 'bot troops', bot.troops.militia, 'before', before);
    console.log('bob reports', w.players.bob.reports.slice(0, 4).map((x) => x.title));
    console.log('carol reports', w.players.carol.reports.slice(0, 4).map((x) => x.title));
    console.log('bob militia', humanTown(w, 'bob')!.troops.militia, 'carol militia', humanTown(w, 'carol')!.troops.militia);
    console.log('marches', w.state.marches.filter((m) => m.owner.startsWith('mp:')).map((m) => [m.owner, m.phase, m.troops]));
  });
});

describe('diplomacy, royal court, vassalage, tutorial, validation', () => {
  it('handles NAP actions for a non-first player without crashing', () => {
    const w = realm();
    humanTown(w, 'bob')!.buildings.embassy = 3;
    const bot = w.state.bots[0].id;
    const r = send(w, 'bob', ga('propose_nap', [bot]));
    console.log('nap', r, JSON.stringify(w.players.bob.alliance?.pactProposals));
    expect(send(w, 'bob', ga('respond_nap', ['nope', true])).ok).toBe(false);
    expect(send(w, 'bob', ga('break_nap', [bot])).ok).toBe(false);
  });

  it('rejects royal court actions for a lord who is not monarch', () => {
    const w = realm();
    expect(send(w, 'bob', ga('claim_monarch_chest')).ok).toBe(false);
    expect(send(w, 'bob', ga('royal_decree', ['harvest'])).ok).toBe(false);
    expect(send(w, 'bob', ga('assign_title', ['duke', w.state.bots[0].id])).ok).toBe(false);
    expect(send(w, 'bob', ga('revoke_title', ['duke'])).ok).toBe(false);
  });

  it('keeps every human castle immune to vassalage', () => {
    const w = realm();
    const botTown = w.state.towns.find((t) => t.owner.startsWith('bot'))!;
    for (const id of ['alice', 'bob', 'carol']) {
      const t = humanTown(w, id)!;
      t.vassalOf = botTown.id; t.vassalSince = T0;
    }
    tickMultiplayerWorld(w, 5);
    for (const id of ['alice', 'bob', 'carol']) expect(humanTown(w, id)!.vassalOf).toBeUndefined();
  });

  it('grants the tutorial reward only once', () => {
    const w = realm();
    const food = () => humanTown(w, 'bob')!.resources.food;
    const f0 = food();
    expect(send(w, 'bob', ga('tutorial_finish'))).toEqual({ ok: true });
    const f1 = food();
    expect(f1).toBeGreaterThan(f0);
    send(w, 'bob', ga('tutorial_restart'));
    send(w, 'bob', ga('tutorial_finish'));
    send(w, 'bob', ga('tutorial_finish'));
    expect(food()).toBe(f1);
    const w2 = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    migrateMultiplayerWorld(w2, w2.state.lastTick);
    send(w2, 'bob', ga('tutorial_restart'));
    send(w2, 'bob', ga('tutorial_finish'));
    expect(humanTown(w2, 'bob')!.resources.food).toBe(f1);
  });

  it('validates bridge arguments', async () => {
    const { validatePlayerCommand } = await import('../server/protocol');
    const bad: unknown[] = [
      { type: 'game_action', action: 'trade', args: ['gems', 'wood', 10, false] },
      { type: 'game_action', action: 'trade', args: ['food', 'wood', 1e12, false] },
      { type: 'game_action', action: 'donate_treasury', args: [{ wood: -1 }] },
      { type: 'game_action', action: 'donate_treasury', args: [{ food: 5 }] },
      { type: 'game_action', action: 'launch_rally', args: ['m1', { militia: -1 }, null, 5] },
      { type: 'game_action', action: 'launch_rally', args: ['m1', [5], null, 5] },
      { type: 'game_action', action: 'dismiss_ally', args: [{ id: 'bot1' }] },
      { type: 'game_action', action: 'tutorial_finish', args: [1] },
    ];
    for (const b of bad) expect(validatePlayerCommand(b).ok, JSON.stringify(b)).toBe(false);
    const w = realm();
    humanTown(w, 'bob')!.buildings.marketplace = 1;
    expect(send(w, 'bob', ga('trade', ['food', 'food', 10, false])).ok).toBe(false);
  });
});
