import type { GameState, March, Troops } from './types';
import type { HeroId } from '../config/heroes';
import type { RallyJoin } from './allianceTypes';
import { UNIT_IDS } from '../config/units';
import { recallMarch, marchPosition, travelMs } from './engine';
import { computeMarchPathForState } from './kingdom';
import { pathLength } from './pathing';
import { scoutWorld } from './multiplayerScout';
import { cancelMarchedRally } from './humanAlliances';

function sendBack(s: GameState, owner: string, from: { x: number; y: number }, troops: Troops, heroId: HeroId | null, now: number) {
  const home = s.towns.find((t) => t.owner === owner);
  if (!home) return false;
  const path = computeMarchPathForState(s, owner, from.x, from.y, home.x, home.y, undefined, true);
  if (!path.length && s.kingdom) {
    for (const u of UNIT_IDS) if (troops[u]) home.troops[u] = (home.troops[u] ?? 0) + troops[u]!;
    return true;
  }
  const back: March = {
    id: 'x' + (s.nextId++).toString(36), owner, kind: 'reinforce', phase: 'returning',
    fromTownId: home.id, targetId: home.id, targetType: 'town',
    sx: from.x, sy: from.y, tx: home.x, ty: home.y, path,
    departAt: now, arriveAt: now + (path.length ? travelMs(s, owner, pathLength(path), troops, undefined) : 8000),
    troops: { ...troops }, heroId, cargo: { food: 0, wood: 0, stone: 0, gold: 0 },
    gatherStartAt: null, gatherDoneAt: null, label: 'Rally contingent returning',
  };
  s.marches.push(back);
  return true;
}

/** Recall an army without losing contingents that joined its rally. */
export function recallArmyMarch(s: GameState, id: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const m = s.marches.find((x) => x.id === id && x.owner === 'player');
  if (!m) return 'March not found.';
  if (m.phase === 'returning') return 'Already returning.';
  const from = marchPosition(m, now);
  const allies = [...(m.rallyAllies ?? [])];
  const home = s.towns.find((t) => t.id === m.fromTownId);
  // If there is no return route, the ordinary recall restores every contingent immediately.
  const canReturn = !home || !s.kingdom || computeMarchPathForState(s, m.owner, from.x, from.y, home.x, home.y, undefined, true).length > 0;
  if (allies.length && canReturn) {
    const separable = allies.filter((j) => s.towns.some((t) => t.owner === j.owner));
    m.rallyAllies = allies.filter((j) => !separable.includes(j));
    const err = recallMarch(s, 'player', id, now);
    if (err) { m.rallyAllies = allies; return err; }
    for (const j of separable) sendBack(s, j.owner, from, j.troops, null, now);
  } else {
    const err = recallMarch(s, 'player', id, now);
    if (err) return err;
  }
  if (m.rallyId) cancelMarchedRally(s, m.id);
  return null;
}

/** Withdraw only the viewing player's contingent from a rally led by someone else. */
export function withdrawArmyRally(s: GameState, id: string, now: number): string | null {
  now = Math.max(now, s.lastTick);
  const w = scoutWorld(s);
  const me = w?.bound ? w.players[w.bound] : undefined;
  const own = (owner: string, holder?: typeof me) =>
    owner === 'player' ? (!holder || !w || holder.userId === w.bound) : owner === me?.ownerKey;

  const candidates: { list: RallyJoin[]; joined: RallyJoin[]; from: { x: number; y: number }; mine: (owner: string) => boolean; march?: March }[] = [];
  const add = (r: { id: string; phase: string; leaderId: string; joined: RallyJoin[] }, holder?: typeof me) => {
    if (r.id !== id || r.phase !== 'prep') return;
    const normalized = holder && w && holder.userId !== w.bound
      ? (owner: string) => {
          const stable = owner === 'player' ? holder.ownerKey : owner;
          return stable === (me?.ownerKey ?? 'player');
        }
      : (owner: string) => own(owner);
    // Town identities are mapped to the same perspective as the stored record.
    let leader = r.leaderId;
    if (holder && w && holder.userId !== w.bound) {
      if (leader === 'player') leader = holder.ownerKey;
      else if (leader === me?.ownerKey) leader = 'player';
    }
    const town = s.towns.find((t) => t.owner === leader);
    const mine = r.joined.filter((j) => normalized(j.owner));
    if (mine.length) candidates.push({ list: r.joined, joined: r.joined, from: town ?? s.towns.find((t) => t.owner === 'player')!, mine: normalized });
  };

  if (s.alliance) for (const r of [...(s.alliance.alliedRallies ?? []), ...(s.alliance.counterRallies ?? [])]) add(r);
  if (w) for (const p of Object.values(w.players)) {
    if (p.userId === w.bound || !p.alliance) continue;
    for (const r of p.alliance.rallies ?? []) add({ ...r, leaderId: 'player' }, p);
    for (const r of [...(p.alliance.alliedRallies ?? []), ...(p.alliance.counterRallies ?? [])]) add(r, p);
  }

  // A joined contingent traveling with another lord's departed rally.
  for (const m of s.marches) {
    if (m.id !== id || m.owner === 'player' || m.phase === 'returning' || !m.rallyAllies) continue;
    const mine = m.rallyAllies.filter((j) => own(j.owner));
    if (!mine.length) continue;
    const home = s.towns.find((t) => t.owner === 'player');
    if (!home) return 'Castle not found.';
    const from = marchPosition(m, now);
    m.rallyAllies = m.rallyAllies.filter((j) => !own(j.owner));
    for (const j of mine) sendBack(s, 'player', from, j.troops, null, now);
    return null;
  }

  const c = candidates[0];
  if (!c) return 'That rally no longer has your troops.';
  if (!s.towns.some((t) => t.owner === 'player')) return 'Castle not found.';
  const mine = c.joined.filter((j) => c.mine(j.owner));
  for (let i = c.list.length - 1; i >= 0; i--) if (c.mine(c.list[i].owner)) c.list.splice(i, 1);
  for (const j of mine) sendBack(s, 'player', c.from, j.troops, j.heroId, now);
  return null;
}

/** End an expedition early and bring its troops home without rewards. */
export function recallArmyExpedition(s: GameState, stage: number, now: number): string | null {
  const e = s.city?.expedition;
  const list = e ? (Array.isArray(e.actives) ? e.actives : e.active ? [e.active] : []) : [];
  const a = list.find((x) => x.stage === stage);
  if (!e || !a) return 'Expedition not found.';
  if (a.endsAt <= Math.max(now, s.lastTick)) return 'This expedition has already finished.';
  const home = s.towns.find((t) => t.owner === 'player');
  if (!home) return 'Castle not found.';
  const rest = list.filter((x) => x !== a);
  e.actives = rest;
  e.active = rest[0] ?? null;
  for (const u of UNIT_IDS) if (a.troops[u]) home.troops[u] = (home.troops[u] ?? 0) + a.troops[u]!;
  return null;
}
