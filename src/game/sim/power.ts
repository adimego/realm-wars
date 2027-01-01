// Overall lord power: every healthy troop a lord owns, wherever it is stationed.
// Wounded troops (in hospital or healing) and dead troops do not count.
import type { GameState, Hero, Troops } from './types';
import type { AllianceState } from './allianceTypes';
import type { MultiplayerWorld } from './multiplayer';

declare module './types' {
  interface GameState {
    /** Multiplayer projection only: authoritative power of lords whose power the viewer may see. */
    mpPower?: Record<string, number>;
  }
}

const worlds = new WeakMap<GameState, MultiplayerWorld>();
export function attachPowerWorld(w: MultiplayerWorld): void { worlds.set(w.state, w); }

import { UNITS, type UnitId } from '../config/units';

/** Units have no separate HP stat; tier stands in for durability. Results are about 1.5 at T1 and 10–15 at T5. */
export function unitPower(u: string): number {
  const d = UNITS[u as UnitId];
  if (!d) return 0;
  return Math.round((d.attack + d.defense) * (0.061 + 0.011 * d.tier) * 100) / 100;
}
type Counter = (t: Troops | undefined) => number;
type UnitWeight = (u: string) => number;
const one: UnitWeight = () => 1;
const counter = (weight: UnitWeight): Counter => (t) => {
  if (!t) return 0;
  let n = 0;
  for (const k in t) {
    const v = t[k as keyof Troops] ?? 0;
    if (v > 0) n += v * weight(k);
  }
  return n;
};
const rawCount = counter(one);
const powerCount = counter(unitPower);

type Contingent = { owner: string; troops: Troops };
type Shared = { owner: string | null; garrison: Troops; capturedAt: number | null;
  pooledContributors?: { holder: string; capturedAt: number | null; shares: Contingent[] } };

function worldOf(s: GameState): MultiplayerWorld | undefined {
  return s.multiplayer ? worlds.get(s) : undefined;
}

function expeditionTroops(e: { active?: { troops: Troops } | null; actives?: { troops: Troops }[] } | null | undefined, count: Counter): number {
  if (!e) return 0;
  // Newer saves keep every concurrent expedition in actives, with active mirroring the first one.
  if (Array.isArray(e.actives)) return e.actives.reduce((n, x) => n + count(x.troops), 0);
  return count(e.active?.troops);
}

/** All owned healthy troops, keyed by owner id as seen from the current state. */
export function ownedTroopCounts(s: GameState): Map<string, number> { return collectTroops(s, rawCount, one); }

function collectTroops(s: GameState, count: Counter, weight: UnitWeight): Map<string, number> {
  const out = new Map<string, number>();
  const w = worldOf(s);
  const bound = w?.bound ? w.players[w.bound] : undefined;
  const add = (owner: string | null | undefined, n: number) => {
    if (!owner || n <= 0) return;
    out.set(owner, (out.get(owner) ?? 0) + n);
  };
  for (const t of s.towns) {
    add(t.owner, count(t.troops));
    for (const g of t.vassalGuard ?? []) add(g.owner, count(g.troops));
  }
  for (const m of s.marches ?? []) {
    add(m.owner, count(m.troops));
    for (const j of m.rallyAllies ?? []) add(j.owner, count(j.troops));
  }
  for (const g of s.sieges ?? []) {
    add(g.attacker, count(g.troops));
    for (const j of g.rallyAllies ?? []) add(j.owner, count(j.troops));
    for (const j of g.relief ?? []) add(j.owner, count(j.troops));
  }
  for (const lm of s.landmarks ?? []) if (lm.owner) add(lm.owner, count(lm.garrison));

  const holdings: Shared[] = [...(s.kingdom?.gates ?? []), ...(s.kingdom?.towers ?? []), ...(s.trade?.docks ?? [])] as Shared[];
  for (const h of holdings) {
    if (!h.owner) continue;
    const total = count(h.garrison);
    const l = h.pooledContributors;
    if (!l || l.holder !== h.owner || l.capturedAt !== h.capturedAt || total <= 0) { add(h.owner, total); continue; }
    // Cap recorded shares per unit type, as the defense ledger does.
    const recorded = new Map<string, number>();
    let assigned = 0;
    const units = new Set<string>(Object.keys(h.garrison ?? {}));
    for (const u of units) {
      const unit = u as keyof Troops;
      let have = Math.max(0, h.garrison?.[unit] ?? 0);
      let sum = 0;
      for (const p of l.shares) sum += Math.max(0, p.troops[unit] ?? 0);
      if (!have || !sum) continue;
      const available = Math.min(have, sum);
      for (const p of l.shares) {
        const n = (Math.max(0, p.troops[unit] ?? 0) / sum) * available * weight(u);
        recorded.set(p.owner, (recorded.get(p.owner) ?? 0) + n);
        assigned += n;
      }
      have -= available;
    }
    for (const [owner, n] of recorded) add(owner, n);
    add(h.owner, Math.max(0, total - assigned));
  }

  for (const a of s.territory?.alliances ?? []) {
    for (const st of a.structures) {
      if (st.gateRing || st.landmarkRing) continue;
      let assigned = 0;
      for (const g of st.garrisonBy ?? []) {
        const n = count(g.troops);
        assigned += n;
        add(g.owner, n);
      }
      const rest = count(st.garrison) - assigned;
      if (rest > 0) {
        let owner = st.placedBy ?? st.builders?.[0];
        if (!owner) {
          const key = a.allianceKey;
          if (key === 'player') owner = 'player';
          else {
            const ai = s.kingdom?.aiAlliances.find((x) => x.id === key);
            if (ai) owner = ai.founder && ai.members.includes(ai.founder) ? ai.founder : ai.members[0];
            else if (w) {
              const al = w.alliances.find((x) => x.id === key);
              owner = al ? w.players[al.leaderId]?.ownerKey : key;
              if (owner && bound && owner === bound.ownerKey) owner = 'player';
            } else owner = key;
          }
        }
        add(owner, rest);
      }
    }
  }

  const seenAlliances = new Set<AllianceState>();
  const seenRallies = new Set<string>();
  const rally = (id: string, phase: string) => {
    if (phase !== 'prep') return false;
    if (seenRallies.has(id)) return false;
    seenRallies.add(id);
    return true;
  };
  const alliance = (a: AllianceState | undefined, owner: string) => {
    if (!a || seenAlliances.has(a)) return;
    seenAlliances.add(a);
    const norm = (id: string): string => {
      if (!w) return id;
      const stable = id === 'player' ? storedOwner(owner) : id;
      if (bound && stable === bound.ownerKey) return 'player';
      return stable;
    };
    // Private alliances of other humans store stable keys; only the viewed alliance uses 'player'.
    const storedOwner = (o: string): string => o === 'player' && bound ? bound.ownerKey : o;
    for (const g of a.embassyGarrison ?? []) add(norm(g.from), count(g.troops));
    add(owner, (a.playerAid ?? []).reduce((n, g) => n + count(g.troops), 0));
    for (const r of a.rallies ?? []) {
      if (!rally('r:' + r.id, r.phase)) continue;
      add(owner, count(r.troops));
      for (const j of r.joined ?? []) add(norm(j.owner), count(j.troops));
    }
    for (const [kind, list] of [['a', a.alliedRallies ?? []], ['c', a.counterRallies ?? []]] as const) {
      for (const r of list) {
        if (!rally(kind + ':' + r.id, r.phase)) continue;
        add(norm(r.leaderId), count(r.troops));
        for (const j of r.joined ?? []) add(norm(j.owner), count(j.troops));
      }
    }
  };
  alliance(s.alliance, 'player');
  add('player', expeditionTroops(s.city?.expedition, count));
  if (w) {
    for (const p of Object.values(w.players)) {
      if (w.bound === p.userId) continue;
      alliance(p.alliance, p.ownerKey);
      add(p.ownerKey, expeditionTroops(p.city?.expedition, count));
    }
    if (w.bound && w.host) {
      alliance(w.host.alliance, 'mp:__host__');
      add('mp:__host__', expeditionTroops(w.host.city?.expedition, count));
    }
  }
  if (s.botGrowth) for (const id in s.botGrowth) {
    const ex = s.botGrowth[id].expedition;
    if (ex) add(id, count(ex.troops));
  }
  return out;
}

export const POWER_WEIGHTS = {
  castle: 6,
  building: 1.2,
  research: 2.5,
  heroLevel: 3,
  gearTier: 1.5,
} as const;

export interface PowerBreakdown { total: number; troops: number; buildings: number; research: number; heroes: number; city: number }

const level = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;

function levelSum(v: Record<string, unknown> | undefined | null): number {
  let n = 0;
  if (v) for (const k in v) n += level(v[k]);
  return n;
}

function heroPower(h: { level: number; gear?: Record<string, number> }): number {
  return level(h.level) * POWER_WEIGHTS.heroLevel + levelSum(h.gear) * POWER_WEIGHTS.gearTier;
}

/** All lords' power in one pass. Every displayed or compared lord-power value comes from here. */
export function powerBreakdowns(s: GameState): Map<string, PowerBreakdown> {
  const troops = collectTroops(s, powerCount, unitPower);
  const w = worldOf(s);
  const heroes = new Map<string, number>();
  const addHeroes = (owner: string, list: Hero[] | undefined) => {
    let n = 0;
    for (const h of list ?? []) if (h.unlocked) n += heroPower(h);
    heroes.set(owner, (heroes.get(owner) ?? 0) + n);
  };
  addHeroes('player', s.heroes);
  if (w) {
    for (const p of Object.values(w.players)) {
      if (w.bound === p.userId) continue;
      addHeroes(p.ownerKey, p.heroes);
    }
  }
  for (const h of s.botHeroes ?? []) heroes.set(h.owner, (heroes.get(h.owner) ?? 0) + heroPower(h));

  const out = new Map<string, PowerBreakdown>();
  for (const t of s.towns) {
    if (out.has(t.owner)) continue;
    const castle = level(t.buildings?.castle);
    const buildings = castle * POWER_WEIGHTS.castle + (levelSum(t.buildings) - castle) * POWER_WEIGHTS.building;
    const research = levelSum(t.research as Record<string, unknown>) * POWER_WEIGHTS.research;
    const hero = heroes.get(t.owner) ?? 0;
    const tr = Math.round(troops.get(t.owner) ?? 0);
    const city = Math.round(buildings + research + hero);
    out.set(t.owner, { total: tr + city, troops: tr, buildings: Math.round(buildings), research: Math.round(research), heroes: Math.round(hero), city });
  }
  return out;
}

export function powerTotals(s: GameState): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, p] of powerBreakdowns(s)) out.set(id, p.total);
  return out;
}

export function ownedTroopCount(s: GameState, owner: string): number {
  return ownedTroopCounts(s).get(owner) ?? 0;
}

/** Current displayed power. Multiplayer clients use the server's aggregate for the same lord. */
export function lordPower(s: GameState, owner: string): number {
  const t = s.towns.find((x) => x.owner === owner);
  if (!t) return 0;
  const projected = s.multiplayer ? s.mpPower?.[owner] : undefined;
  if (projected !== undefined) return projected;
  return powerBreakdowns(s).get(owner)?.total ?? 0;
}
