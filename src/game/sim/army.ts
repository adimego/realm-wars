// Army overview: every troop the viewing player owns, grouped by where it is.
// Reads only the projected state of that player, so Multiplayer never exposes another lord's private troops.
import type { GameState, Troops } from './types';
import { UNIT_IDS, type UnitId } from '../config/units';
import { landmarksOf, landmarkDef } from './landmarks';
import { gatesOf, towersOf } from './kingdom';

export interface ArmyPlace {
  where: string;
  eta?: number;
  troops: Troops;
}

export interface ArmyRow {
  unit: UnitId;
  home: number;
  marching: number;
  stationed: number;
  wounded: number;
  expedition: number;
  total: number;
}

export interface ArmyOverview {
  rows: ArmyRow[];
  marching: ArmyPlace[];
  stationed: ArmyPlace[];
  wounded: Troops;
  expedition: ArmyPlace | null;
  totals: { home: number; marching: number; stationed: number; wounded: number; expedition: number; total: number };
}

function add(into: Troops, from: Troops | undefined) {
  if (!from) return;
  for (const u of UNIT_IDS) if (from[u]) into[u] = (into[u] ?? 0) + from[u]!;
}
function count(t: Troops): number {
  return UNIT_IDS.reduce((n, u) => n + (t[u] ?? 0), 0);
}
function copy(t: Troops | undefined): Troops {
  const out: Troops = {};
  add(out, t);
  return out;
}

export function armyOverview(s: GameState, now = s.lastTick): ArmyOverview {
  const p = s.towns.find((t) => t.owner === 'player');
  const home = copy(p?.troops);
  const marching: ArmyPlace[] = [];
  const stationed: ArmyPlace[] = [];

  for (const m of s.marches) {
    if (m.owner !== 'player' || count(m.troops) === 0) continue;
    const dest = m.label || m.targetId;
    marching.push({ where: dest, eta: Math.max(0, m.arriveAt - now), troops: copy(m.troops) });
  }
  for (const r of s.alliance?.rallies ?? []) {
    if (r.phase !== 'prep' || count(r.troops) === 0) continue;
    marching.push({ where: 'Rally preparing', eta: Math.max(0, r.departsAt - now), troops: copy(r.troops) });
  }
  for (const r of s.alliance?.alliedRallies ?? []) {
    if (r.phase !== 'prep') continue;
    for (const j of r.joined) {
      if (j.owner !== 'player' || count(j.troops) === 0) continue;
      marching.push({ where: 'Joined allied rally', eta: Math.max(0, r.departsAt - now), troops: copy(j.troops) });
    }
  }

  for (const a of s.territory?.alliances ?? []) {
    for (const st of a.structures) {
      for (const g of st.garrisonBy ?? []) {
        if (g.owner !== 'player' || count(g.troops) === 0) continue;
        stationed.push({ where: st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost', troops: copy(g.troops) });
      }
    }
  }
  for (const aid of s.alliance?.playerAid ?? []) {
    if (count(aid.troops) === 0) continue;
    const town = s.towns.find((t) => t.id === aid.targetId);
    const lm = landmarksOf(s).find((l) => l.id === aid.targetId);
    const name = town?.name ?? (lm ? landmarkDef(lm).name : aid.targetId);
    stationed.push({ where: 'Reinforcing ' + name, troops: copy(aid.troops) });
  }
  for (const t of s.towns) {
    for (const g of t.vassalGuard ?? []) {
      if (g.owner !== 'player' || count(g.troops) === 0) continue;
      stationed.push({ where: 'Vassal ' + t.name, troops: copy(g.troops) });
    }
  }
  for (const lm of landmarksOf(s)) {
    if (lm.owner !== 'player' || count(lm.garrison) === 0) continue;
    stationed.push({ where: landmarkDef(lm).name, troops: copy(lm.garrison) });
  }
  for (const sh of [...gatesOf(s), ...towersOf(s), ...(s.trade?.docks ?? [])]) {
    if (sh.owner !== 'player' || count(sh.garrison) === 0) continue;
    stationed.push({ where: sh.name, troops: copy(sh.garrison) });
  }

  const wounded: Troops = copy(p?.wounded);
  for (const j of p?.healQueue ?? []) add(wounded, j.troops);

  const active = s.city?.expedition?.active;
  const expedition = active && count(active.troops) > 0
    ? { where: 'Expedition stage ' + active.stage, eta: Math.max(0, active.endsAt - now), troops: copy(active.troops) }
    : null;

  const marchT: Troops = {};
  for (const x of marching) add(marchT, x.troops);
  const statT: Troops = {};
  for (const x of stationed) add(statT, x.troops);
  const expT = expedition?.troops ?? {};

  const rows: ArmyRow[] = UNIT_IDS.map((unit) => {
    const row = {
      unit,
      home: home[unit] ?? 0,
      marching: marchT[unit] ?? 0,
      stationed: statT[unit] ?? 0,
      wounded: wounded[unit] ?? 0,
      expedition: expT[unit] ?? 0,
      total: 0,
    };
    row.total = row.home + row.marching + row.stationed + row.wounded + row.expedition;
    return row;
  }).filter((r) => r.total > 0);

  const sum = (k: keyof Omit<ArmyRow, 'unit'>) => rows.reduce((n, r) => n + r[k], 0);
  return {
    rows, marching, stationed, wounded, expedition,
    totals: { home: sum('home'), marching: sum('marching'), stationed: sum('stationed'), wounded: sum('wounded'), expedition: sum('expedition'), total: sum('total') },
  };
}
