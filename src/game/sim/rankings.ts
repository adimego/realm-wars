// Hourly public rankings and PvP kill counters. Every lord is recorded and shown the same way.
import type { GameState, Town, Troops } from './types';
import type { MultiplayerWorld } from './multiplayer';
import { publicHumanAlliances } from './humanAlliances';
import { ownedTroopCounts, powerFromTroops } from './power';
import type { WoundResult } from './wounds';
import { WOUNDED_SHARE, DEFENDER_WOUNDED_SHARE } from '../config/world';

export const RANKING_INTERVAL_MS = 60 * 60 * 1000;
export const RANKING_TOP = 50;
const HOST = 'mp:__host__';

export interface KillCount { wounded: number; killed: number }
export interface RankingEntry extends KillCount {
  id: string;
  name: string;
  tag: string;
  power: number;
  powerRank: number;
  /** Positive when the lord moved up; negative when down. */
  rankChange: number;
  powerChange: number;
  killRank: number;
}
export interface RankingSnapshot {
  updatedAt: number;
  nextAt: number;
  lords: RankingEntry[];
  alliances: RankingEntry[];
}
export interface RankingsState {
  version: 1;
  startedAt: number;
  lords: Record<string, KillCount>;
  alliances: Record<string, KillCount>;
  snapshot: RankingSnapshot | null;
}

declare module './types' {
  interface GameState {
    /** Solo rankings (saved). */
    rankings?: RankingsState;
  }
}
declare module './multiplayer' {
  interface MultiplayerWorld {
    /** Multiplayer rankings, stored outside the remapped game state. */
    rankings?: RankingsState;
  }
}

const worlds = new WeakMap<GameState, MultiplayerWorld>();
export function attachRankingsWorld(w: MultiplayerWorld): void { worlds.set(w.state, w); }
const worldOf = (s: GameState) => s.multiplayer ? worlds.get(s) : undefined;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const safe = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;

function cleanCounts(v: unknown): Record<string, KillCount> {
  const out: Record<string, KillCount> = {};
  if (isObj(v)) for (const [k, c] of Object.entries(v)) {
    if (k === '__proto__') continue;
    if (isObj(c)) out[k] = { wounded: safe(c.wounded), killed: safe(c.killed) };
  }
  return out;
}

export function validRankings(v: unknown, now: number): RankingsState {
  if (!isObj(v) || v.version !== 1) return { version: 1, startedAt: now, lords: {}, alliances: {}, snapshot: null };
  const r = v as unknown as RankingsState;
  if (!isObj(r.lords)) r.lords = {};
  else r.lords = cleanCounts(r.lords);
  if (!isObj(r.alliances)) r.alliances = {};
  else r.alliances = cleanCounts(r.alliances);
  if (!Number.isFinite(r.startedAt)) r.startedAt = now;
  const sn = r.snapshot;
  if (!isObj(sn) || !Number.isFinite(sn.updatedAt) || !Number.isFinite(sn.nextAt) || !Array.isArray(sn.lords) || !Array.isArray(sn.alliances)) r.snapshot = null;
  return r;
}

export function migrateSoloRankings(s: GameState): void {
  if (s.multiplayer) return;
  s.rankings = validRankings(s.rankings, s.lastTick);
}
export function migrateWorldRankings(w: MultiplayerWorld): void {
  attachRankingsWorld(w);
  w.rankings = validRankings(w.rankings, w.state.lastTick);
  delete w.state.rankings;
}

function dataOf(s: GameState): RankingsState | undefined {
  if (s.multiplayer) {
    const w = worlds.get(s);
    if (!w) return undefined;
    return w.rankings ??= { version: 1, startedAt: s.lastTick, lords: {}, alliances: {}, snapshot: null };
  }
  return s.rankings ??= { version: 1, startedAt: s.lastTick, lords: {}, alliances: {}, snapshot: null };
}

function stable(s: GameState, owner: string): string {
  const w = worldOf(s);
  if (owner === 'player' && w) {
    if (w.bound && w.players[w.bound]) return w.players[w.bound].ownerKey;
    return HOST;
  }
  return owner;
}

interface AllianceInfo { id: string; name: string; tag: string }
interface Membership { alliances: Map<string, AllianceInfo>; byLord: Map<string, string> }

function membership(s: GameState): Membership {
  const w = worldOf(s);
  const alliances = new Map<string, AllianceInfo>();
  const byLord = new Map<string, string>();
  const add = (id: string, name: string, tag: string, members: string[]) => {
    alliances.set(id, { id, name, tag });
    for (const m of members) if (!byLord.has(m)) byLord.set(m, id);
  };
  if (w) {
    for (const a of publicHumanAlliances(w)) {
      const members = a.members.map((m) => {
        // Members lent by another human are stable keys; the bound viewer is 'player' in its own list.
        return stable(s, m);
      });
      add(a.id, a.name, a.tag, members);
    }
  } else if (s.alliance?.founded) {
    add('player', s.alliance.name, s.alliance.tag, ['player', ...s.alliance.members]);
  }
  for (const a of s.kingdom?.aiAlliances ?? []) add(a.id, a.name, a.tag, a.members.map((m) => stable(s, m)));
  return { alliances, byLord };
}

export function nextRankingTime(now: number): number {
  return (Math.floor(now / RANKING_INTERVAL_MS) + 1) * RANKING_INTERVAL_MS;
}

function compareName(a: RankingEntry, b: RankingEntry): number {
  return a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
const kills = (e: KillCount) => e.wounded + e.killed;

function rankEntries(list: RankingEntry[], prev: RankingEntry[] | undefined): void {
  const old = new Map((prev ?? []).map((e) => [e.id, e]));
  [...list].sort((a, b) => b.power - a.power || compareName(a, b)).forEach((e, i) => {
    e.powerRank = i + 1;
    const p = old.get(e.id);
    e.rankChange = p ? p.powerRank - e.powerRank : 0;
    e.powerChange = p ? e.power - p.power : 0;
  });
  [...list].sort((a, b) => kills(b) - kills(a) || b.killed - a.killed || compareName(a, b)).forEach((e, i) => { e.killRank = i + 1; });
  list.sort((a, b) => a.powerRank - b.powerRank);
}

/** Compute a fresh snapshot when the first one is missing or an hourly boundary has passed. */
export function refreshRankings(s: GameState, now = s.lastTick): boolean {
  if (s.multiplayer && !worlds.has(s)) return false;
  const w = worldOf(s);
  const existing = w ? w.rankings : s.rankings;
  if (existing?.snapshot && now < existing.snapshot.nextAt) return false;
  const r = dataOf(s)!;
  const mem = membership(s);
  const owned = ownedTroopCounts(s);
  const humans = new Map(w ? Object.values(w.players).map((p) => [p.ownerKey, p.lordName]) : []);
  const lords: RankingEntry[] = [];
  const seen = new Set<string>();
  const alliancePower = new Map<string, number>();
  for (const t of s.towns) {
    const id = stable(s, t.owner);
    if (id === HOST || seen.has(id)) continue;
    seen.add(id);
    const power = powerFromTroops(t, owned.get(t.owner) ?? 0);
    const al = mem.byLord.get(id);
    if (al) alliancePower.set(al, (alliancePower.get(al) ?? 0) + power);
    const k = r.lords[id] ?? { wounded: 0, killed: 0 };
    lords.push({
      id, name: humans.get(id) ?? t.name, tag: al ? mem.alliances.get(al)!.tag : '',
      power, powerRank: 0, rankChange: 0, powerChange: 0, killRank: 0, wounded: k.wounded, killed: k.killed,
    });
  }
  const alliances: RankingEntry[] = [...mem.alliances.values()].map((a) => {
    const k = r.alliances[a.id] ?? { wounded: 0, killed: 0 };
    return {
      id: a.id, name: a.name, tag: a.tag, power: alliancePower.get(a.id) ?? 0,
      powerRank: 0, rankChange: 0, powerChange: 0, killRank: 0, wounded: k.wounded, killed: k.killed,
    };
  });
  rankEntries(lords, r.snapshot?.lords);
  rankEntries(alliances, r.snapshot?.alliances);
  r.snapshot = { updatedAt: now, nextAt: nextRankingTime(now), lords, alliances };
  return true;
}

export interface RankingView extends RankingSnapshot {
  viewer: string;
  viewerAlliance: string | null;
}

/** Top 50 of every board, plus the viewer's own entries. Only public fields are copied. */
export function rankingsForPlayer(w: MultiplayerWorld, userId: string): RankingView | undefined {
  const sn = w.rankings?.snapshot;
  const p = w.players[userId];
  if (!sn || !p) return undefined;
  let viewerAlliance: string | null = null;
  const al = w.alliances.find((a) => a.id === p.allianceId && a.members.includes(userId));
  if (al) viewerAlliance = al.id;
  const pick = (list: RankingEntry[], own: string | null) => list
    .filter((e) => e.powerRank <= RANKING_TOP || e.killRank <= RANKING_TOP || e.id === own)
    .map((e) => ({
      id: e.id, name: e.name, tag: e.tag, power: e.power, powerRank: e.powerRank,
      rankChange: e.rankChange, powerChange: e.powerChange, killRank: e.killRank, wounded: e.wounded, killed: e.killed,
    }));
  return { updatedAt: sn.updatedAt, nextAt: sn.nextAt, lords: pick(sn.lords, p.ownerKey), alliances: pick(sn.alliances, viewerAlliance), viewer: p.ownerKey, viewerAlliance };
}

export function soloRankings(s: GameState): RankingView | undefined {
  const sn = s.rankings?.snapshot;
  if (!sn) return undefined;
  return { ...sn, viewer: 'player', viewerAlliance: s.alliance?.founded ? 'player' : null };
}

// ---------- kill tracking ----------
export interface KillContingent { owner: string; troops: Troops }
interface KillTrace {
  s: GameState;
  targetId: string;
  attackers: Map<string, number>;
  defenders: Map<string, number>;
  alliances: Map<string, string | null>;
  attackerLoss: KillCount;
  defenderLoss: KillCount;
  pvp: boolean;
  cityOwner: string | null;
}
const killStack: KillTrace[] = [];

function count(t: Troops | undefined): number {
  let n = 0;
  if (t) for (const v of Object.values(t)) if (v && v > 0) n += v;
  return n;
}

export function beginKillTrace(
  s: GameState, targetId: string, attackers: KillContingent[], defenders: KillContingent[],
  defendedByLords: boolean, cityOwner: string | null,
): KillTrace {
  const atk = new Map<string, number>(), def = new Map<string, number>();
  for (const c of attackers) { const id = stable(s, c.owner); atk.set(id, (atk.get(id) ?? 0) + count(c.troops)); }
  for (const c of defenders) { const id = stable(s, c.owner); def.set(id, (def.get(id) ?? 0) + count(c.troops)); }
  const mem = membership(s);
  const alliances = new Map<string, string | null>();
  for (const id of [...atk.keys(), ...def.keys(), ...(cityOwner ? [stable(s, cityOwner)] : [])]) alliances.set(id, mem.byLord.get(id) ?? null);
  const tr: KillTrace = {
    s, targetId, attackers: atk, defenders: def, alliances,
    attackerLoss: { wounded: 0, killed: 0 }, defenderLoss: { wounded: 0, killed: 0 },
    pvp: defendedByLords, cityOwner: cityOwner ? stable(s, cityOwner) : null,
  };
  killStack.push(tr);
  return tr;
}

export function activeKillTrace(s: GameState): KillTrace | undefined {
  const t = killStack[killStack.length - 1];
  return t && t.s === s ? t : undefined;
}

export function recordKillCasualty(town: Town, share: number, r: WoundResult, side?: 'attacker' | 'defender'): void {
  const tr = killStack[killStack.length - 1];
  if (!tr || !tr.pvp) return;
  const owner = stable(tr.s, town.owner);
  let which: 'attacker' | 'defender';
  if (side) which = side;
  else if (tr.attackers.has(owner) && (tr.defenders.has(owner) || tr.cityOwner === owner)) which = share === DEFENDER_WOUNDED_SHARE ? 'defender' : 'attacker';
  else if (tr.attackers.has(owner)) which = 'attacker';
  else if (tr.defenders.has(owner) || tr.cityOwner === owner) which = 'defender';
  else which = share === WOUNDED_SHARE ? 'attacker' : 'defender';
  const loss = which === 'attacker' ? tr.attackerLoss : tr.defenderLoss;
  loss.wounded += Math.max(0, r.wounded);
  loss.killed += Math.max(0, r.dead);
}

/** Split a whole number in proportion to contribution; the parts always add up to the total. */
export function splitCredit(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0 || sum <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => total * Math.max(0, w) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, rem: x - Math.floor(x) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i]++; left--;
  }
  return out;
}

function addKill(rec: Record<string, KillCount>, id: string, wounded: number, killed: number): void {
  if (wounded <= 0 && killed <= 0) return;
  const c = Object.prototype.hasOwnProperty.call(rec, id) ? rec[id] : (rec[id] = { wounded: 0, killed: 0 });
  c.wounded += wounded; c.killed += killed;
}

export function endKillTrace(tr: KillTrace, commit: boolean): void {
  const i = killStack.lastIndexOf(tr);
  if (i >= 0) killStack.splice(i, 1);
  if (!commit || !tr.pvp) return;
  if (kills(tr.attackerLoss) + kills(tr.defenderLoss) <= 0) return;
  const data = dataOf(tr.s);
  if (!data) return;
  const credit = (side: Map<string, number>, loss: KillCount) => {
    const parts = [...side].filter(([id, n]) => n > 0 && id !== HOST);
    const weights = parts.map((p) => p[1]);
    const w = splitCredit(Math.round(loss.wounded), weights);
    const k = splitCredit(Math.round(loss.killed), weights);
    parts.forEach(([id], j) => {
      addKill(data.lords, id, w[j], k[j]);
      const al = tr.alliances.get(id);
      if (al) addKill(data.alliances, al, w[j], k[j]);
    });
  };
  credit(tr.attackers, tr.defenderLoss);
  let defenders = tr.defenders;
  if (tr.cityOwner && ![...defenders.values()].some((n) => n > 0)) defenders = new Map([[tr.cityOwner, 1]]);
  credit(defenders, tr.attackerLoss);
}
