import { trackAllianceBattle, trackAllianceBattleResult } from './allianceWarHooks';
import { CASUALTY_ORDER_TEXT } from './tierCasualties';
import { sortReports } from './reports';
import { holdingAllianceKey } from './kingdom';
import { wallHitLines, wallHitDetail, wallTargetById, wallDurabilityNow } from './wallDurability';
import type { WallHit } from './wallDurability';
// Personal defense reports for alliance structures, reinforced cities and rallies.
// Multiplayer delivery writes directly into each recipient's private server-side report list.
import type { BattleDetail, BattleHeroImpact, GameState, Report, Town, Troops, Landmark, Res } from './types';
import type { TerritoryStructure } from './territory';
import { UNITS, UNIT_IDS, COUNTERS, COUNTER_BONUS } from '../config/units';
import { DEFENDER_WOUNDED_SHARE } from '../config/world';
import { allianceKeyOf, allianceNameOf, strongholdById, strongholdDefenders, zoneAt, zoneLabel, type StrongholdLike } from './kingdom';
import { landmarkDef, landmarkDefenders, landmarksOf } from './landmarks';
import { scoutWorld, stableOwner, privateAlliance, humanByOwner, addHumanReport } from './multiplayerScout';
import { hospitalize, sumTroops, mergeTroops, casualtyRecorder, type WoundResult } from './wounds';
import { casualtyRows, counterSwingText } from './battleDetail';
import { activeKillTrace, beginKillTrace, endKillTrace, recordKillCasualty } from './rankings';

export interface Contingent { owner: string; troops: Troops }
interface Ledger { holder: string; capturedAt: number | null; shares: Contingent[] }

declare module './kingdom' {
  interface Gate { pooledContributors?: Ledger }
  interface WatchTower { pooledContributors?: Ledger }
  interface StrongholdLike { pooledContributors?: Ledger }
}
declare module './trade' {
  interface Dock { pooledContributors?: Ledger }
}
declare module './territory' {
  interface TerritoryStructure {
    /** Lord who placed this structure. */
    placedBy?: string;
    /** Recipients of the battle that set this structure on fire. */
    burnReportTo?: string[];
  }
}

type Kind = 'fortress' | 'watchpost' | 'landmark' | 'gate' | 'tower' | 'dock' | 'town';
interface Target {
  kind: Kind; id: string; name: string; x: number; y: number;
  alliance: string | null; owner: string | null; leader: string | null;
  defenders: Map<string, Contingent>;
  watch: Troops;
  structure?: TerritoryStructure;
  town?: Town;
}
interface Casualties { sent: Troops; lost: Troops; wounded: Troops; dead: Troops }
interface Result {
  win: boolean; ap: number; dp: number;
  atkLoss: Troops; defLoss: Troops;
  defTroops?: Troops;
  rallyReport?: boolean;
  /** Wall damage dealt by siege engines in this battle. */
  wall?: WallHit;
}
type CapturedHeroes = (atk: Troops, def: Troops) => { owner: string; impact: BattleHeroImpact }[];
export const reportHeroHook: { current: null | ((s: GameState, targetId: string, leader: string, heroId?: string | null) => CapturedHeroes) } = { current: null };

interface Trace {
  structure: boolean;
  loot?: Res;
  capturedHeroes?: CapturedHeroes;
  heroes?: { owner: string; impact: BattleHeroImpact }[];
  wall?: NonNullable<BattleDetail['defense']['wall']>;

  s: GameState; target: Target; now: number; startId: number;
  leader: string; attackers: Map<string, Contingent>;
  rally: boolean;
  losses: Record<'attacker' | 'defender', Map<string, Casualties>>;
  result: Result | null;
}
const stack: Trace[] = [];

const clone = (t: Troops | undefined): Troops => {
  const o: Troops = {};
  if (t) for (const u of UNIT_IDS) if ((t[u] ?? 0) > 0) o[u] = t[u];
  return o;
};
export function stable(s: GameState, owner: string): string {
  const w = scoutWorld(s);
  return w ? stableOwner(w, owner) : owner;
}
function addContingent(s: GameState, map: Map<string, Contingent>, owner: string | null | undefined, troops: Troops | undefined, keepEmpty = false) {
  if (!owner) return;
  if (!keepEmpty && sumTroops(troops) <= 0) return;
  const k = stable(s, owner);
  const c = map.get(k) ?? { owner: k, troops: {} };
  mergeTroops(c.troops, clone(troops));
  map.set(k, c);
}

/** Split troops per unit in proportion to existing contingents; every unit is preserved exactly. */
export function distribute(total: Troops, parts: Contingent[]): Troops[] {
  const out: Troops[] = parts.map(() => ({}));
  for (const u of UNIT_IDS) {
    const amount = Math.max(0, total[u] ?? 0);
    const weight = parts.reduce((n, p) => n + (p.troops[u] ?? 0), 0);
    if (!amount || !weight) continue;
    const want = Math.min(amount, weight);
    let left = want;
    const rem: { i: number; r: number }[] = [];
    parts.forEach((p, i) => {
      const exact = want * (p.troops[u] ?? 0) / weight;
      const n = Math.floor(exact);
      if (n) out[i][u] = n;
      left -= n;
      rem.push({ i, r: exact - n });
    });
    rem.sort((a, b) => b.r - a.r || a.i - b.i);
    for (const { i } of rem) {
      if (left <= 0) break;
      if ((out[i][u] ?? 0) < (parts[i].troops[u] ?? 0)) { out[i][u] = (out[i][u] ?? 0) + 1; left--; }
    }
  }
  return out;
}

/** Who owns the troops pooled into a gate, Dock or Palace Watch-Tower. Legacy garrisons belong to the holder. */
export function pooledShares(s: GameState, sh: StrongholdLike): Contingent[] {
  if (!sh.owner || sumTroops(sh.garrison) <= 0) return [];
  const holder = stable(s, sh.owner);
  const l = sh.pooledContributors;
  if (!l || stable(s, l.holder) !== holder || l.capturedAt !== sh.capturedAt) return [{ owner: holder, troops: clone(sh.garrison) }];
  const parts = l.shares.map((p) => ({ owner: stable(s, p.owner), troops: clone(p.troops) }));
  const lower: Troops = {};
  const extra: Troops = {};
  for (const u of UNIT_IDS) {
    const have = sh.garrison[u] ?? 0;
    const recorded = parts.reduce((n, p) => n + (p.troops[u] ?? 0), 0);
    lower[u] = Math.min(have, recorded);
    if (have > recorded) extra[u] = have - recorded;
  }
  const split = distribute(lower, parts);
  const out = parts.map((p, i) => ({ owner: p.owner, troops: split[i] }));
  if (sumTroops(extra)) {
    const own = out.find((p) => p.owner === holder);
    if (own) mergeTroops(own.troops, extra); else out.unshift({ owner: holder, troops: extra });
  }
  return out.filter((p) => sumTroops(p.troops) > 0);
}

function saveShares(s: GameState, sh: StrongholdLike, shares: Contingent[]) {
  if (!sh.owner) { delete sh.pooledContributors; return; }
  sh.pooledContributors = {
    holder: sh.owner, capturedAt: sh.capturedAt,
    shares: shares.filter((p) => sumTroops(p.troops) > 0).map((p) => ({ owner: current(s, p.owner), troops: clone(p.troops) })),
  };
}
function current(s: GameState, owner: string): string {
  const w = scoutWorld(s);
  const h = w ? humanByOwner(w, owner) : undefined;
  return h && w?.bound === h.userId ? 'player' : owner;
}

export function addPooledReinforcement(s: GameState, sh: StrongholdLike, owner: string, troops: Troops) {
  const before = pooledShares(s, sh);
  const k = stable(s, owner);
  const ex = before.find((p) => p.owner === k);
  if (ex) mergeTroops(ex.troops, clone(troops)); else before.push({ owner: k, troops: clone(troops) });
  if (sh.pooledContributors || k !== stable(s, sh.owner ?? '')) saveShares(s, sh, before);
}

/** Prepare a ledger update for a holder recalling some of a pooled garrison, taking the holder's troops first. */
export function recallPooledShare(s: GameState, sh: StrongholdLike, owner: string, taken: Troops): (() => void) | null {
  if (!sh.pooledContributors) return null;
  const parts = pooledShares(s, sh);
  const k = stable(s, owner);
  const ordered = [...parts].sort((a, b) => Number(b.owner === k) - Number(a.owner === k));
  return () => {
    for (const u of UNIT_IDS) {
      let left = taken[u] ?? 0;
      for (const p of ordered) {
        if (!left) break;
        const n = Math.min(left, p.troops[u] ?? 0);
        p.troops[u] = (p.troops[u] ?? 0) - n;
        left -= n;
      }
    }
    saveShares(s, sh, parts);
  };
}

/** Each contributor's wounded go to that contributor's own hospital under the defender rule. */
export function hospitalizePooled(s: GameState, sh: StrongholdLike, owner: string | null, losses: Troops, into?: Troops): WoundResult {
  const parts = pooledShares(s, sh);
  if (parts.length <= 1 && (!parts.length || parts[0].owner === (owner ? stable(s, owner) : null))) return hospitalize(s, owner, losses, 'defender', into);
  const split = distribute(losses, parts);
  const out: WoundResult = { wounded: 0, dead: 0, woundedByUnit: {}, deadByUnit: {} };
  const after: Contingent[] = [];
  parts.forEach((p, i) => {
    const r = hospitalize(s, current(s, p.owner), split[i], 'defender', into);
    out.wounded += r.wounded; out.dead += r.dead;
    mergeTroops(out.woundedByUnit, r.woundedByUnit); mergeTroops(out.deadByUnit, r.deadByUnit);
    const rest: Troops = {};
    for (const u of UNIT_IDS) { const n = (p.troops[u] ?? 0) - (split[i][u] ?? 0); if (n > 0) rest[u] = n; }
    after.push({ owner: p.owner, troops: rest });
  });
  void after;
  return out;
}

/** Send surviving troops home to the lords who stationed them after a capture. */
export function returnPooledSurvivors(s: GameState, sh: StrongholdLike, owner: string | null, back: Troops): boolean {
  const parts = pooledShares(s, sh);
  if (parts.length <= 1 && (!parts.length || parts[0].owner === (owner ? stable(s, owner) : null))) return false;
  // distribute() limits each unit to the troops present; use captured-garrison survivors proportionally.
  const split = distribute(back, parts);
  const given: Troops = {};
  for (const x of split) mergeTroops(given, x);
  parts.forEach((p, i) => {
    const t = townFor(s, p.owner);
    if (t) mergeTroops(t.troops, split[i]);
  });
  const rest = townFor(s, owner ? stable(s, owner) : '');
  if (rest) for (const u of UNIT_IDS) { const n = (back[u] ?? 0) - (given[u] ?? 0); if (n > 0) rest.troops[u] = (rest.troops[u] ?? 0) + n; }
  return true;
}

function townFor(s: GameState, owner: string): Town | undefined {
  const c = current(s, owner);
  return s.towns.find((t) => t.owner === c);
}

function leaderOf(s: GameState, key: string | null): string | null {
  if (!key) return null;
  const w = scoutWorld(s);
  if (w) {
    let al = w.alliances.find((a) => a.id === key);
    if (!al && key === 'player' && w.bound) {
      const p = w.players[w.bound];
      if (p?.allianceId) al = w.alliances.find((a) => a.id === p.allianceId && a.members.includes(p.userId));
    }
    if (al) return w.players[al.leaderId]?.ownerKey ?? null;
  }
  if (key === 'player') return s.alliance?.founded && (!w || w.bound) ? stable(s, 'player') : null;
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai) return ai.founder && ai.members.includes(ai.founder) ? ai.founder : ai.members[0] ?? null;
  return null;
}

function isHuman(s: GameState, owner: string): boolean {
  const w = scoutWorld(s);
  if (w) return !!humanByOwner(w, owner);
  if (s.multiplayer) return false;
  return owner === 'player';
}

function reportsOf(s: GameState, owner: string): Report[] | null {
  const w = scoutWorld(s);
  if (!w) return !s.multiplayer && owner === 'player' ? s.reports : null;
  const p = humanByOwner(w, owner);
  if (!p) return null;
  if (w.bound === p.userId) return s.reports;
  return (p.reports ??= []);
}

export function deliverPersonalReport(s: GameState, owner: string, report: Omit<Report, 'id'>): Report | null {
  if (!isHuman(s, owner)) return null;
  const r: Report = { id: 'r' + (s.nextId++).toString(36), ...structuredClone(report) };
  if (!r.structureId) delete r.structureId;
  const w = scoutWorld(s);
  if (w) {
    const p = humanByOwner(w, owner)!;
    addHumanReport(w, p, r);
  } else {
    s.reports.unshift(r);
    if (s.reports.length > 80) { sortReports(s.reports); s.reports.length = 80; }
  }
  return r;
}

function inspect(s: GameState, id: string): Target | null {
  const defenders = new Map<string, Contingent>();
  const w = scoutWorld(s);
  const town = s.towns.find((t) => t.id === id);
  if (town) {
    addContingent(s, defenders, town.owner, town.troops, true);
    if (town.owner === 'player') {
      for (const g of s.alliance?.embassyGarrison ?? []) addContingent(s, defenders, g.from, g.troops);
    } else if (w) {
      const h = humanByOwner(w, town.owner);
      if (h) for (const g of privateAlliance(w, h)?.embassyGarrison ?? []) addContingent(s, defenders, g.from, g.troops);
    }
    addAid(s, id, town, defenders);
    const siege = town.siegeId ? s.sieges.find((g) => g.id === town.siegeId) : undefined;
    for (const r of siege?.relief ?? []) addContingent(s, defenders, r.owner, r.troops);
    return { kind: 'town', id, name: town.name, x: town.x, y: town.y, alliance: allianceKeyOf(s, town.owner), owner: stable(s, town.owner), leader: null, defenders, watch: {}, town };
  }
  for (const a of s.territory?.alliances ?? []) {
    const st = a.structures.find((x) => x.id === id);
    if (!st) continue;
    let key = st.allianceKey;
    // The containing territory decides which alliance owns a legacy structure.
    if (s.multiplayer && a.allianceKey !== key) key = a.allianceKey;
    for (const g of st.garrisonBy ?? []) addContingent(s, defenders, g.owner, g.troops);
    const leader = leaderOf(s, key);
    const ownerRaw = st.placedBy ?? st.builders?.[0] ?? leader;
    const owner = ownerRaw ? stable(s, ownerRaw) : null;
    const assigned: Troops = {};
    for (const c of defenders.values()) mergeTroops(assigned, c.troops);
    const rest: Troops = {};
    for (const u of UNIT_IDS) { const n = (st.garrison[u] ?? 0) - (assigned[u] ?? 0); if (n > 0) rest[u] = n; }
    if (sumTroops(rest) && owner) addContingent(s, defenders, owner, rest);
    return {
      kind: st.kind, id, name: st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost',
      x: st.x, y: st.y, alliance: key, owner, leader, defenders,
      watch: sumTroops(st.garrison) > 0 ? {} : { militia: 30, archer: 12 }, structure: st,
    };
  }
  const lm: Landmark | undefined = landmarksOf(s).find((l) => l.id === id);
  if (lm) {
    if (!lm.owner) {
      // Independent or newly placed aid cannot make a neutral landmark an alliance holding.
      return null;
    }
    const key = holdingAllianceKey(s, lm);
    addContingent(s, defenders, lm.owner, lm.garrison);
    addAid(s, id, undefined, defenders);
    const d = landmarkDefenders(lm);
    return { kind: 'landmark', id, name: landmarkDef(lm).name, x: lm.x, y: lm.y, alliance: key, owner: stable(s, lm.owner), leader: leaderOf(s, key), defenders, watch: d.watch ? clone(d.troops) : {} };
  }
  const f = strongholdById(s, id);
  if (f) {
    const sh = f.sh;
    if (!sh.owner) return null;
    const key = holdingAllianceKey(s, sh);
    for (const p of pooledShares(s, sh)) addContingent(s, defenders, p.owner, p.troops);
    const d = strongholdDefenders(s, sh, f.kind);
    return { kind: f.kind, id, name: sh.name, x: sh.x, y: sh.y, alliance: key, owner: stable(s, sh.owner), leader: leaderOf(s, key), defenders, watch: d.watch ? clone(d.troops) : {} };
  }
  return null;
}

function addAid(s: GameState, id: string, town: Town | undefined, defenders: Map<string, Contingent>) {
  for (const aid of s.alliance?.playerAid ?? []) {
    if (aid.targetId === id && aid.targetType === (town ? 'town' : 'landmark')) addContingent(s, defenders, 'player', aid.troops);
  }
  const w = scoutWorld(s);
  if (!w) return;
  const bound = w.bound ? w.players[w.bound] : undefined;
  const target = town && bound && town.id === 'town_player' ? bound.townId : id;
  for (const p of Object.values(w.players)) {
    if (p.userId === w.bound) continue;
    for (const aid of privateAlliance(w, p)?.playerAid ?? []) {
      if (aid.targetId === target && aid.targetType === (town ? 'town' : 'landmark')) addContingent(s, defenders, p.ownerKey, aid.troops);
    }
  }
}

/** Everyone entitled to a defense or scout report: garrison, owner and alliance leader. */
function recipients(t: Target): string[] {
  const out = new Set<string>();
  for (const [k, c] of t.defenders) if (sumTroops(c.troops) > 0 || (t.kind === 'town' && k === t.owner)) out.add(k);
  if (t.owner) out.add(t.owner);
  if (t.kind !== 'town' && t.leader) out.add(t.leader);
  return [...out];
}

export function structureReportRecipients(s: GameState, id: string): string[] {
  const t = inspect(s, id);
  return t && t.kind !== 'town' ? recipients(t) : [];
}

function nameOf(s: GameState, owner: string): string {
  const w = scoutWorld(s);
  const h = w ? humanByOwner(w, owner) : undefined;
  if (h) return h.lordName;
  return townFor(s, owner)?.name ?? 'A rival lord';
}
function locationOf(t: Target): string {
  return t.name + ' · ' + zoneLabel(zoneAt(t.x, t.y)) + ' · (' + Math.round(t.x) + ', ' + Math.round(t.y) + ')';
}
export function structureLocation(s: GameState, id: string): { name: string; location: string } | null {
  const t = inspect(s, id);
  return t && t.kind !== 'town' ? { name: t.name, location: locationOf(t) } : null;
}

const empty = (): Casualties => ({ sent: {}, lost: {}, wounded: {}, dead: {} });

casualtyRecorder.current = (town, losses, share, r, side) => {
  if (town) recordKillCasualty(town, share, r, side);
  const tr = stack[stack.length - 1];
  if (!tr || !town) return;
  const s = tr.s;
  const owner = stable(s, town.owner);
  let which: 'attacker' | 'defender';
  if (side) which = side;
  else if (tr.attackers.has(owner) && tr.target.defenders.has(owner)) which = share === DEFENDER_WOUNDED_SHARE ? 'defender' : 'attacker';
  else if (tr.attackers.has(owner)) which = 'attacker';
  else which = 'defender';
  const c = tr.losses[which].get(owner) ?? empty();
  mergeTroops(c.lost, clone(losses));
  mergeTroops(c.wounded, r.woundedByUnit);
  mergeTroops(c.dead, r.deadByUnit);
  tr.losses[which].set(owner, c);
};

export function defenseLoot(s: GameState, loot: Res): void {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].s === s) { stack[i].loot = { ...loot }; return; }
  }
}

export function defenseResult(s: GameState, result: Result): void {
  trackAllianceBattleResult(s, result);
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].s === s) {
      const wt = wallTargetById(s, stack[i].target.id);
      if (wt && !result.wall) {
        const left = Math.round(wallDurabilityNow(wt, stack[i].now));
        stack[i].wall = { kind: wt.kind, label: wt.kind === 'town' ? 'Walls' : 'Fortifications', damage: 0, before: left, after: left, max: wt.max, breached: left <= 0 };
      }
      stack[i].result = { ...result, atkLoss: clone(result.atkLoss), defLoss: clone(result.defLoss), defTroops: result.defTroops ? clone(result.defTroops) : undefined }; return; }
  }
}

export function withDefenseReports<T>(
  s: GameState, targetId: string, leader: string, troops: Troops,
  allies: Contingent[] | undefined, now: number, rally: boolean, run: () => T, heroId?: string | null,
): T {
  return trackAllianceBattle(s, targetId, leader, troops, now,
    () => withDefenseReportsTracked(s, targetId, leader, troops, allies, now, rally, run, heroId));
}

function withDefenseReportsTracked<T>(
  s: GameState, targetId: string, leader: string, troops: Troops,
  allies: Contingent[] | undefined, now: number, rally: boolean, run: () => T, heroId?: string | null,
): T {
  const active = activeKillTrace(s);
  const stableTarget = stableTargetId(s, targetId);
  if (active && active.targetId === stableTarget) return withDefenseReportsInner(s, targetId, leader, troops, allies, now, rally, run, undefined, heroId);
  const target = inspect(s, targetId);
  let defenders: Contingent[] = target ? [...target.defenders.values()] : [];
  if (!target) {
    // Reinforcements can defend a landmark that has no holder.
    const lm = landmarksOf(s).find((l) => l.id === targetId);
    if (lm) {
      const extra = new Map<string, Contingent>();
      addAid(s, targetId, undefined, extra);
      defenders = [...extra.values()];
    }
  }
  const cityOwner = target?.kind === 'town' ? target.owner : null;
  const pvp = !s.monsters.some((m) => m.id === targetId) &&
    (!!cityOwner || defenders.some((d) => sumTroops(d.troops) > 0));
  const kt = beginKillTrace(s, stableTarget, [{ owner: leader, troops }, ...(allies ?? [])], defenders, pvp, cityOwner);
  let ok = false;
  try {
    const out = withDefenseReportsInner(s, targetId, leader, troops, allies, now, rally, run, target, heroId);
    ok = true;
    return out;
  } finally {
    endKillTrace(kt, ok);
  }
}

function stableTargetId(s: GameState, id: string): string {
  const w = scoutWorld(s);
  if (w?.bound && id === 'town_player') return w.players[w.bound]?.townId ?? id;
  return id;
}

function withDefenseReportsInner<T>(
  s: GameState, targetId: string, leader: string, troops: Troops,
  allies: Contingent[] | undefined, now: number, rally: boolean, run: () => T, inspected?: Target | null, heroId?: string | null,
): T {
  const existing = stack[stack.length - 1];
  if (existing && existing.s === s && existing.target.id === targetId) return run();
  const target = inspected !== undefined ? inspected : inspect(s, targetId);
  const attackers = new Map<string, Contingent>();
  addContingent(s, attackers, leader, troops, true);
  for (const a of allies ?? []) addContingent(s, attackers, a.owner, a.troops);
  const needsDefense = !!target && recipients(target).some((o) => isHuman(s, o));
  const needsRally = rally && [...attackers.keys()].some((o) => o !== stable(s, leader) && isHuman(s, o));
  const structure = target ? target.kind !== 'town' :
    landmarksOf(s).some((l) => l.id === targetId) || !!strongholdById(s, targetId);
    const needsAttack = (structure || target?.kind === 'town') && isHuman(s, leader);
  if (!target) {
    if (!needsRally && !needsAttack) return run();
  } else if (!needsDefense && !needsRally && !needsAttack) return run();

  const tr: Trace = {
    structure,
    capturedHeroes: reportHeroHook.current?.(s, targetId, leader, heroId),
    s, target: target ?? rallyOnlyTarget(s, targetId), now, startId: s.nextId,
    leader: stable(s, leader), attackers, rally,
    losses: { attacker: new Map(), defender: new Map() }, result: null,
  };
  stack.push(tr);
  let out: T;
  let failed = true;
  try {
    out = run();
    failed = false;
    return out;
  } finally {
    const i = stack.lastIndexOf(tr);
    if (i >= 0) stack.splice(i, 1);
    if (!failed && tr.result) finish(tr, !!target);
  }
}

function rallyOnlyTarget(s: GameState, id: string): Target {
  const lm = landmarksOf(s).find((l) => l.id === id);
  const sh = strongholdById(s, id)?.sh;
  const mon = s.monsters.find((m) => m.id === id);
  const st = s.territory?.alliances.flatMap((a) => a.structures).find((x) => x.id === id);
  const p = lm ?? sh ?? mon ?? st;
  return {
    kind: 'landmark', id,
    name: lm ? landmarkDef(lm).name : sh ? sh.name : mon ? mon.name : st ? (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost') : 'the target',
    x: p && 'x' in p ? Number(p.x) : 0, y: p && 'y' in p ? Number(p.y) : 0,
    alliance: null, owner: null, leader: null, defenders: new Map(), watch: {},
  };
}

function totals(map: Map<string, Contingent>): Troops {
  const o: Troops = {};
  for (const c of map.values()) mergeTroops(o, c.troops);
  return o;
}
function sumSide(map: Map<string, Casualties>): Casualties {
  const o = empty();
  for (const c of map.values()) {
    mergeTroops(o.lost, c.lost); mergeTroops(o.wounded, c.wounded); mergeTroops(o.dead, c.dead);
  }
  return o;
}
const n = (x: number) => x.toLocaleString('en-US');
function tally(sent: number, wounded: number, dead: number): string {
  return n(sent) + ' sent · ' + n(wounded) + ' wounded · ' + n(dead) + ' dead';
}
function troopText(t: Troops): string {
  return UNIT_IDS.filter((u) => (t[u] ?? 0) > 0).map((u) => n(t[u]!) + ' ' + UNITS[u].name).join(', ') || 'none';
}
function isNew(r: Report, start: number): boolean {
  if (!/^r[0-9a-z]+$/.test(r.id)) return false;
  return parseInt(r.id.slice(1), 36) >= start;
}

function legacyTitles(s: GameState, t: Target): Set<string> {
  if (t.kind === 'town') return new Set(['Your reinforcements defended ' + t.name]);
  if (t.kind === 'fortress' || t.kind === 'watchpost') {
    const set = new Set<string>();
    if (t.structure) {
      set.add('Battle at ' + allianceNameOf(s, t.structure.allianceKey) + ' ' + t.name);
      set.add('Battle at ' + allianceNameOf(s, t.alliance) + ' ' + t.name);
    }
    return set;
  }
  const noun = t.kind === 'gate' ? 'Gate' : t.kind === 'dock' ? 'Dock' : 'Watch-Tower';
  return new Set(['Captured: ' + t.name, 'Battle at ' + t.name, noun + ' battle at ' + t.name]);
}

const diplomacyTitles = new WeakMap<Trace, string>();
export function defenseLegacyTitle(s: GameState, title: string): void {
  const tr = stack[stack.length - 1];
  if (tr && tr.s === s) diplomacyTitles.set(tr, title);
}

function finish(tr: Trace, defended: boolean): void {
  const { s, target: t } = tr;
  const r = tr.result!;
  const atk = sumSide(tr.losses.attacker);
  const def = sumSide(tr.losses.defender);
  const atkTroops = totals(tr.attackers);
  let defTroops: Troops;
  if (r.defTroops) defTroops = clone(r.defTroops);
  else { defTroops = totals(t.defenders); mergeTroops(defTroops, t.watch); }
  if (!defended && sumTroops(defTroops) === 0) defTroops = clone(r.defLoss);

  const attackerName = nameOf(s, tr.leader) + (tr.rally ? "'s rally" : '');
  const atkKey = allianceKeyOf(s, current(s, tr.leader));
  const atkAlliance = atkKey && isAlliance(s, atkKey) ? allianceNameOf(s, atkKey) : '';
  const attackerLabel = attackerName + (atkAlliance ? ' of ' + atkAlliance : '');

  const atkLost = sumTroops(r.atkLoss);
  const atkWounded = sumTroops(atk.wounded);
  const atkDead = Math.max(0, atkLost - atkWounded);
  // Deaths are the troops actually processed by a hospital as dead, plus troops that died without reaching one.
  const defLostTroops = clone(def.lost);
  for (const u of UNIT_IDS) {
    const local = (t.watch[u] ?? 0) > 0 ? Math.min(t.watch[u]!, r.defLoss[u] ?? 0) : 0;
    if (local > (defLostTroops[u] ?? 0)) defLostTroops[u] = local;
  }
  if (tr.structure) {
    // Neutral garrisons and local watches are lost without going to a hospital.
    for (const u of UNIT_IDS) {
      const reported = r.defLoss[u] ?? 0;
      if (reported > (defLostTroops[u] ?? 0)) defLostTroops[u] = reported;
    }
  }
  const defAliveSent = sumTroops(defTroops);
  const wall = wallHitDetail(r.wall ?? null) ?? tr.wall;
  const loot: Res = tr.loot ? { ...tr.loot } : { food: 0, wood: 0, stone: 0, gold: 0 };
  const lootParts = (['food', 'wood', 'stone', 'gold'] as const).filter((k) => loot[k] > 0).map((k) => n(loot[k]) + ' ' + k);
  const lootLine = 'Loot: ' + (lootParts.length ? lootParts.join(', ') : 'none') + '.';
  const heroes = tr.capturedHeroes?.(clone(atkTroops), clone(defTroops)) ?? [];
  const personalize = (d: BattleDetail, viewer: string): BattleDetail => {
    if (heroes.length) d.heroes = heroes.map((h) => ({ ...h.impact, mine: h.owner === stable(s, viewer) }));
    else d.heroes = d.heroes.map((h) => ({ ...h, mine: h.side === 'attacker' ? stable(s, viewer) === tr.leader : t.owner === stable(s, viewer) }));
    if (!d.defense.wall && wall) d.defense.wall = { ...wall };
    d.loot = { ...loot };
    return d;
  };
  const defWounded = sumTroops(def.wounded);
  const defDead = Math.max(0, sumTroops(defLostTroops) - defWounded);

  let outcome: string, status: string;
  if (t.kind === 'fortress' || t.kind === 'watchpost') {
    outcome = r.win ? 'Defeat — the attackers broke the garrison.' : 'Victory — the garrison held.';
    status = t.structure?.status === 'burning' ? (r.win ? 'The structure is burning. Reinforce it before it burns down.' : 'The structure was already burning and is still burning.') : 'The structure still stands and was not lost.';
  } else if (t.kind === 'town') {
    outcome = r.win ? 'Defeat — the attackers broke the city defenses.' : 'Victory — the city held.';
    status = '';
  } else {
    outcome = r.win ? 'Defeat — ' + nameOf(s, tr.leader) + ' captured ' + t.name + '.' : 'Victory — the defenders held.';
    status = r.win ? 'The structure was lost to the attacker.' : 'The structure still stands and was not lost.';
  }

  const detail = (side: 'attacker' | 'defender'): BattleDetail => {
    const a = counterAdvantage(atkTroops, defTroops), d = counterAdvantage(defTroops, atkTroops);
    const allied = [...t.defenders.values()].filter((c) => c.owner !== t.owner).reduce((x, c) => x + sumTroops(c.troops), 0);
    return {
      version: 1, battle: tr.rally ? 'rally' : t.kind === 'town' ? 'attack' : 'landmark',
      attackerName, defenderName: t.name,
      attackerPower: Math.round(r.ap), defenderPower: Math.round(r.dp), playerSide: side,
      attackerTroops: clone(atkTroops), defenderTroops: clone(defTroops),
      counters: {
        attackerPct: Math.round(a * 1000) / 10, defenderPct: Math.round(d * 1000) / 10,
        ...counterSwingText({ attackerAdv: a, defenderAdv: d, attackerTroops: atkTroops, defenderTroops: defTroops, playerSide: side }),
      },
      heroes: [],
      defense: { wallsLevel: 0, wallsPct: 0, watchtowerLevel: 0, watchtowerPct: 0, researchPct: 0, alliedTroops: allied, garrisonHeroPct: 0, landmarkAttackPct: 0, landmarkDefensePct: 0, landmarkFortPct: 0, wall: wall ? { ...wall } : undefined },
      attackerCasualties: casualtyRows(atkTroops, r.atkLoss, atk.wounded),
      defenderCasualties: casualtyRows(defTroops, defLostTroops, def.wounded),
      notes: [status, tr.structure && !t.owner ? 'Neutral garrisons: all defender casualties are lost.' : 'Defenders: 80% of casualties are wounded and 20% die; wounded troops beyond free Hospital beds also die.', CASUALTY_ORDER_TEXT].filter(Boolean),
    };
  };

  const oldTitles = legacyTitles(s, t);
  const dip = diplomacyTitles.get(tr);
  const removeOld = (owner: string, attacker: boolean) => {
    const list = reportsOf(s, owner);
    if (!list) return;
    const keep = list.filter((rep) => {
      if (!isNew(rep, tr.startId) || rep.at !== tr.now) return true;
      if (dip && rep.title === dip && rep.kind === 'info') return attacker;
      if (!oldTitles.has(rep.title)) return true;
      return attacker;
    });
    if (keep.length !== list.length) list.splice(0, list.length, ...keep);
  };

  if (defended) {
    const to = recipients(t);
    for (const o of to) {
      if (!isHuman(s, o) || tr.attackers.has(o)) continue;
      const list = reportsOf(s, o) ?? [];
      // The city owner keeps their existing full city-defense report.
      const cityDefense = t.kind === 'town' && o === t.owner ? list.find((rep) => isNew(rep, tr.startId) && rep.at === tr.now && rep.kind === 'battle' && rep.title === 'Battle at ' + t.name) : undefined;
      if (cityDefense) {
        cityDefense.battleDetail = personalize(cityDefense.battleDetail ?? detail('defender'), o);
        if (!cityDefense.lines.some((l) => l.startsWith('Loot:'))) cityDefense.lines.push(lootLine);
        continue;
      }
      const mine = t.defenders.get(o);
      const c = tr.losses.defender.get(o) ?? empty();
      const personal = mine && sumTroops(mine.troops) > 0
        ? 'Your troops: ' + tally(sumTroops(mine.troops), sumTroops(c.wounded), sumTroops(c.dead)) + ' (' + troopText(mine.troops) + ').'
        : 'Your troops: 0 sent · 0 wounded · 0 dead (you had no troops stationed here).';
      const lines = [
        'Attacker: ' + attackerLabel + '.',
        'Location: ' + locationOf(t) + '.',
        'Outcome: ' + outcome,
        personal,
        'Defenders: ' + tally(defAliveSent, defWounded, defDead) + '.',
        'Attackers lost: ' + n(atkLost) + ' troops (' + n(atkWounded) + ' wounded · ' + n(atkDead) + ' dead) out of ' + n(sumTroops(atkTroops)) + ' sent.',
        ...(status ? ['Structure: ' + status] : []),
        ...wallHitLines(r.wall ?? null),
        lootLine,
      ];
      removeOld(o, false);
      deliverPersonalReport(s, o, {
        at: tr.now, kind: 'battle', structureId: t.kind === 'town' ? undefined : t.id,
        title: (t.kind === 'town' && o !== t.owner ? 'Your reinforcements defended ' : 'Defense of ') + t.name,
        lines, win: !r.win, battleDetail: personalize(detail('defender'), o),
      });
    }
  }

  // Every human ally who contributed to an attacking or counter rally gets a personalized report.
  if (tr.rally) {
    for (const [o, c] of tr.attackers) {
      if (o === tr.leader || !isHuman(s, o) || sumTroops(c.troops) <= 0) continue;
      const loss = tr.losses.attacker.get(o);
      const parts: Contingent[] = [...tr.attackers.values()];
      const estimated = distribute(r.atkLoss, parts)[parts.findIndex((p) => p.owner === o)] ?? {};
      const lost = loss ? sumTroops(loss.lost) : sumTroops(estimated);
      const wounded = loss ? sumTroops(loss.wounded) : 0;
      const lines = [
        'Attacker: ' + attackerLabel + '.',
        'Location: ' + locationOf(t) + '.',
        'Outcome: ' + (r.win ? 'Victory — your rally won.' : 'Defeat — the defenders held.'),
        'Your troops: ' + tally(sumTroops(c.troops), wounded, Math.max(0, lost - wounded)) + ' (' + troopText(c.troops) + ').',
        'Defenders: ' + tally(defAliveSent, defWounded, defDead) + '.',
        'Attackers lost: ' + n(atkLost) + ' troops (' + n(atkWounded) + ' wounded · ' + n(atkDead) + ' dead).',
        ...(defended && status ? ['Structure: ' + status] : []),
        ...wallHitLines(r.wall ?? null),
        lootLine,
      ];
      const list = reportsOf(s, o);
      if (list && dip) {
        const keep = list.filter((rep) => !(isNew(rep, tr.startId) && rep.at === tr.now && rep.title === dip && rep.kind === 'info'));
        if (keep.length !== list.length) list.splice(0, list.length, ...keep);
      }
      deliverPersonalReport(s, o, {
        at: tr.now, kind: 'battle', title: (r.win ? 'Rally Victory: ' : 'Rally Defeat: ') + t.name,
        lines, win: r.win, battleDetail: personalize(detail('attacker'), o),
      });
    }
  }

  // The human leading an attack keeps the existing report and its capture details, with a full breakdown.
  if (isHuman(s, tr.leader) && (tr.structure || t.kind === 'town')) {
    const o = tr.leader;
    const list = reportsOf(s, o) ?? [];
    const titles = new Set(oldTitles);
    if (t.kind === 'town') titles.add('Battle at ' + t.name);
    for (const prefix of ['Rally Captured: ', 'Rally Battle at ', 'Rally Victory: ', 'Rally Defeat: ']) titles.add(prefix + t.name);
    if (dip) titles.add(dip);
    const matches = list.filter((rep) => isNew(rep, tr.startId) && rep.at === tr.now &&
      (rep.kind === 'battle' || rep.kind === 'hunt' || (dip && rep.title === dip && rep.kind === 'info')) &&
      (titles.has(rep.title) || (tr.rally && rep.title.startsWith('Rally ') && rep.title.includes(t.name))));
    matches.sort((a, b) => parseInt(b.id.slice(1), 36) - parseInt(a.id.slice(1), 36));
    const c = tr.attackers.get(o);
    const loss = tr.losses.attacker.get(o);
    const parts = [...tr.attackers.values()];
    const estimated = distribute(r.atkLoss, parts)[parts.findIndex((p) => p.owner === o)] ?? {};
    const lost = loss ? sumTroops(loss.lost) : sumTroops(estimated);
    const wounded = loss ? sumTroops(loss.wounded) : 0;
    const lines = [
      'Attacker: ' + attackerLabel + '.',
      'Location: ' + locationOf(t) + '.',
      'Outcome: ' + (r.win ? 'Victory — ' + (t.structure ? 'the garrison was defeated.' : 'the attackers won.') : 'Defeat — the defenders held.'),
      'Your troops: ' + tally(sumTroops(c?.troops), wounded, Math.max(0, lost - wounded)) + ' (' + troopText(c?.troops ?? {}) + ').',
      'Defenders: ' + tally(defAliveSent, defWounded, defDead) + '.',
      'Attackers lost: ' + n(atkLost) + ' troops (' + n(atkWounded) + ' wounded · ' + n(atkDead) + ' dead).',
    ];
    if (matches.length) {
      const existing = matches[0];
      if (matches.length > 1) {
        const drop = new Set(matches.slice(1));
        list.splice(0, list.length, ...list.filter((rep) => !drop.has(rep)));
      }
      existing.kind = existing.kind === 'hunt' ? 'hunt' : 'battle';
      existing.win = r.win;
      const base = existing.battleDetail;
      const d = base ?? detail('attacker');
      existing.battleDetail = personalize(d, o);
      // Keep the rally's or city's original description and add the missing result fields.
      const extras = t.kind === 'town' && base ? [] : lines.filter((l) => !existing.lines.includes(l));
      existing.lines = [...existing.lines, ...extras];
      if (!existing.lines.some((l) => l.startsWith('Loot:'))) existing.lines.push(lootLine);
      sortReports(list);
    } else {
      deliverPersonalReport(s, o, {
        at: tr.now, kind: 'battle',
        title: (tr.rally ? (r.win ? 'Rally Victory: ' : 'Rally Defeat: ') : (r.win ? 'Victory: ' : 'Battle at ')) + t.name,
        lines: [...lines, ...wallHitLines(r.wall ?? null), lootLine],
        win: r.win, battleDetail: personalize(detail('attacker'), o),
      });
    }
  }

}

import { isAllianceKey } from './humanAlliances';

function isAlliance(s: GameState, key: string): boolean {
  return isAllianceKey(s, key);
}

function counterAdvantage(own: Troops, enemy: Troops): number {
  const shares: Record<string, number> = {};
  let total = 0;
  for (const u of UNIT_IDS) {
    const c = enemy[u] ?? 0;
    if (c > 0) { const k = UNITS[u].unitClass; shares[k] = (shares[k] ?? 0) + c; total += c; }
  }
  let base = 0, boosted = 0;
  for (const u of UNIT_IDS) {
    const v = (own[u] ?? 0) * UNITS[u].attack;
    const target = COUNTERS[UNITS[u].unitClass];
    base += v;
    boosted += v * (target && total > 0 ? 1 + COUNTER_BONUS * (shares[target] ?? 0) / total : 1);
  }
  return base > 0 ? boosted / base - 1 : 0;
}

export function rememberBurnRecipients(s: GameState, st: TerritoryStructure): void {
  const tr = stack[stack.length - 1];
  if (tr && tr.s === s && tr.target.id === st.id) {
    st.burnReportTo = recipients(tr.target).filter((o) => isHuman(s, o)).map((o) => current(s, o));
  } else {
    st.burnReportTo = structureReportRecipients(s, st.id).filter((o) => isHuman(s, o)).map((o) => current(s, o));
  }
}

export function reportBurnedDown(s: GameState, st: TerritoryStructure, now: number): void {
  const to = new Set([...(st.burnReportTo ?? []), ...structureReportRecipients(s, st.id)].map((o) => stable(s, o)));
  const name = st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost';
  for (const o of to) {
    const prev = (reportsOf(s, o) ?? []).find((r) => r.structureId === st.id && r.kind === 'battle' && r.lines.some((l) => l.startsWith('Structure: The structure is burning') || l.startsWith('Structure: The structure was already burning')));
    if (prev) {
      const end = st.kind === 'fortress' ? 'The structure burned down and was lost; only ruins remain.' : 'The structure burned down and was lost.';
      prev.lines = prev.lines.map((l) => l.startsWith('Structure: ') ? 'Structure: ' + end : l);
      if (prev.battleDetail) prev.battleDetail.notes = prev.battleDetail.notes.map((l, i) => i === 0 ? end : l);
    }
    deliverPersonalReport(s, o, {
      at: now, kind: 'info', title: name + ' burned down', structureId: st.id,
      lines: ['Location: ' + name + ' · ' + zoneLabel(zoneAt(st.x, st.y)) + ' · (' + Math.round(st.x) + ', ' + Math.round(st.y) + ').', 'The structure burned down and was lost.'],
    });
  }
  delete st.burnReportTo;
}


export function updateRallyAttackLosses(s: GameState, losses: Troops): void {
  const tr = stack[stack.length - 1];
  if (tr && tr.s === s && tr.target.structure && tr.result) tr.result.atkLoss = clone(losses);
}

import * as defenseReportsModule from './defenseReports';
import { registerDefenseReports } from './defenseReportHooks';
registerDefenseReports(defenseReportsModule);
