// Army overview: every troop the viewing player owns, grouped by where it is.
// Reads only the projected state of that player, so Multiplayer never exposes another lord's private troops.
import type { GameState, March, Troops } from './types';
import { NODE_NAMES } from '../config/world';
import { zoneAt, zoneLabel, structureAllianceName } from './kingdom';
import { activeExpeditions, EXPEDITIONS } from './expeditions';
import type { RecallKind } from './partialRecall';
import { UNIT_IDS, type UnitId } from '../config/units';
import { landmarksOf, landmarkDef } from './landmarks';
import { gatesOf, towersOf } from './kingdom';

export type ArmyRecall =
  | { type: 'march' | 'rally' | 'joined' | 'expedition'; id: string }
  | { type: 'garrison'; kind: RecallKind; id: string };

export interface ArmyPlace {
  where: string;
  recall?: ArmyRecall;
  returning?: boolean;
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
  expeditions?: ArmyPlace[];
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

const FALLBACK: Record<March['targetType'], string> = {
  node: 'Resource site', monster: 'Monster', town: 'Castle', landmark: 'Landmark',
  gate: 'Gate', tower: 'Watch-Tower', dock: 'Dock', territory: 'Alliance structure',
};

function readable(name: string | undefined | null, id: string): string | null {
  const n = name?.trim();
  return n && n !== id ? n : null;
}

/** Player-facing name of any map location. Never falls back to an internal identifier. */
export function armyPlaceName(s: GameState, id: string, type?: March['targetType'], at?: { x: number; y: number }): string {
  const lookups: Record<March['targetType'], () => string | null> = {
    town: () => {
      const t = s.towns.find((x) => x.id === id) ?? (s.mpTownId && id === s.mpTownId ? s.towns.find((x) => x.owner === 'player') : undefined);
      return t ? readable(t.name, id) ?? FALLBACK.town : null;
    },
    territory: () => {
      for (const a of s.territory?.alliances ?? []) {
        const st = a.structures.find((x) => x.id === id);
        if (st) {
          const base = st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost';
          return base + ' (' + structureAllianceName(s, st.id, st.allianceKey) + ') · ' + zoneLabel(zoneAt(st.x, st.y));
        }
      }
      return null;
    },
    landmark: () => {
      const lm = landmarksOf(s).find((x) => x.id === id);
      return lm ? readable(landmarkDef(lm).name, id) ?? FALLBACK.landmark : null;
    },
    gate: () => {
      const g = gatesOf(s).find((x) => x.id === id);
      return g ? readable(g.name, id) ?? FALLBACK.gate : null;
    },
    tower: () => {
      const t = towersOf(s).find((x) => x.id === id);
      return t ? readable(t.name, id) ?? FALLBACK.tower : null;
    },
    dock: () => {
      const d = s.trade?.docks?.find((x) => x.id === id);
      return d ? readable(d.name, id) ?? FALLBACK.dock : null;
    },
    node: () => {
      const n = s.nodes.find((x) => x.id === id);
      return n ? (NODE_NAMES[n.kind] ?? FALLBACK.node) + ' (Tier ' + n.tier + ')' : null;
    },
    monster: () => {
      const m = s.monsters?.find((x) => x.id === id);
      return m ? 'Lv ' + m.level + ' ' + (readable(m.name, id) ?? FALLBACK.monster) : null;
    },
  };
  if (type && lookups[type]) {
    const found = lookups[type]();
    if (found) return found;
  } else {
    for (const lookup of Object.values(lookups)) {
      const found = lookup();
      if (found) return found;
    }
  }
  const fallback = type ? FALLBACK[type] ?? 'Unknown location' : 'Unknown location';
  return at && Number.isFinite(at.x) && Number.isFinite(at.y) && s.kingdom
    ? fallback + ' in ' + zoneLabel(zoneAt(at.x, at.y))
    : fallback;
}

function rallyName(s: GameState, rallyId: string | undefined, marchTarget?: string): string {
  const all = [...(s.alliance?.alliedRallies ?? []), ...(s.alliance?.counterRallies ?? [])];
  const r = all.find((x) => x.id === rallyId);
  if (r) {
    const leader = s.towns.find((t) => t.owner === r.leaderId);
    const target = armyPlaceName(s, r.targetId, r.targetType);
    return (leader ? armyPlaceName(s, leader.id, 'town') + "'s rally" : 'Allied rally') + ' against ' + target;
  }
  if (marchTarget && s.marches.some((m) => m.id === marchTarget)) {
    const m = s.marches.find((x) => x.id === marchTarget)!;
    return 'Allied rally against ' + armyPlaceName(s, m.targetId, m.targetType, { x: m.tx, y: m.ty });
  }
  return 'Allied rally';
}

/** Description of a march for the Army screen, including saved marches whose labels are empty or outdated. */
export function armyMarchName(s: GameState, m: March): string {
  if (m.phase === 'returning') {
    const home = s.towns.find((t) => t.id === m.fromTownId) ?? s.towns.find((t) => t.owner === m.owner);
    const dest = home ? armyPlaceName(s, home.id, 'town') : 'your castle';
    return (m.label && m.label.startsWith('Turned back') ? 'Turned back — returning to ' : 'Returning to ') + dest;
  }
  if (m.allianceRole === 'rallyJoin' || m.allianceRole === 'alliedRallyJoin' || m.allianceRole === 'counterJoin') {
    const own = s.alliance?.rallies.find((r) => r.id === m.rallyId);
    if (own) return 'Joining rally against ' + armyPlaceName(s, own.targetId, own.targetType);
    const name = rallyName(s, m.rallyId);
    if (name === 'Allied rally') return 'Joining allied rally at ' + armyPlaceName(s, m.targetId, m.targetType, { x: m.tx, y: m.ty });
    return 'Joining ' + name;
  }
  const name = armyPlaceName(s, m.targetId, m.targetType, { x: m.tx, y: m.ty });
  if (m.phase === 'gathering') return 'Gathering at ' + name;
  if (m.phase === 'besieging') return 'Besieging ' + name;
  if (m.allianceRole === 'rally' || m.allianceRole === 'alliedRally' || m.allianceRole === 'counterRally' || m.label === 'Rally') return 'Rally marching to ' + name;
  switch (m.kind) {
    case 'gather': return 'Marching to gather at ' + name;
    case 'hunt': return 'Hunting ' + name;
    case 'attack': return 'Attacking ' + name;
    case 'siege': return 'Marching to besiege ' + name;
    case 'reinforce': return 'Reinforcing ' + name;
    case 'scout': return 'Scouting ' + name;
    case 'capture': return 'Marching to capture ' + name;
    default: return 'Marching to ' + name;
  }
}

export function armyOverview(s: GameState, now = s.lastTick): ArmyOverview {
  const p = s.towns.find((t) => t.owner === 'player');
  const home = copy(p?.troops);
  const marching: ArmyPlace[] = [];
  const stationed: ArmyPlace[] = [];

  for (const m of s.marches) {
    if (m.owner !== 'player' || count(m.troops) === 0) continue;
    const end = m.phase === 'gathering' && m.gatherDoneAt ? m.gatherDoneAt : m.arriveAt;
    marching.push({
      where: armyMarchName(s, m), eta: Math.max(0, end - now), troops: copy(m.troops),
      ...(m.phase === 'returning' ? { returning: true } : { recall: { type: 'march' as const, id: m.id } }),
    });
  }
  for (const m of s.marches) {
    if (m.owner === 'player' || m.phase === 'returning') continue;
    for (const j of m.rallyAllies ?? []) {
      if (j.owner !== 'player' || count(j.troops) === 0) continue;
      const leader = s.towns.find((t) => t.owner === m.owner);
      const target = armyPlaceName(s, m.targetId, m.targetType, { x: m.tx, y: m.ty });
      marching.push({
        where: (leader ? armyPlaceName(s, leader.id, 'town') + "'s rally" : 'Allied rally') + ' marching to ' + target,
        eta: Math.max(0, m.arriveAt - now), troops: copy(j.troops), recall: { type: 'joined', id: m.id },
      });
    }
  }
  for (const r of s.alliance?.rallies ?? []) {
    if (r.phase !== 'prep' || count(r.troops) === 0) continue;
    marching.push({ where: 'Rally preparing against ' + armyPlaceName(s, r.targetId, r.targetType), eta: Math.max(0, r.departsAt - now), troops: copy(r.troops), recall: { type: 'rally', id: r.id } });
  }
  for (const r of [...(s.alliance?.alliedRallies ?? []), ...(s.alliance?.counterRallies ?? [])]) {
    if (r.phase !== 'prep') continue;
    for (const j of r.joined) {
      if (j.owner !== 'player' || count(j.troops) === 0) continue;
      marching.push({ where: 'Waiting in ' + rallyName(s, r.id), eta: Math.max(0, r.departsAt - now), troops: copy(j.troops), recall: { type: 'joined', id: r.id } });
    }
  }

  for (const a of s.territory?.alliances ?? []) {
    for (const st of a.structures) {
      for (const g of st.garrisonBy ?? []) {
        if (g.owner !== 'player' || count(g.troops) === 0) continue;
        stationed.push({ where: 'Garrison at ' + armyPlaceName(s, st.id, 'territory'), troops: copy(g.troops), recall: { type: 'garrison', kind: 'structure', id: st.id } });
      }
    }
  }
  for (const aid of s.alliance?.playerAid ?? []) {
    if (count(aid.troops) === 0) continue;
    const name = armyPlaceName(s, aid.targetId, aid.targetType);
    stationed.push({ where: 'Reinforcing ' + name, troops: copy(aid.troops), recall: { type: 'garrison', kind: 'ally', id: aid.targetId } });
  }
  for (const t of s.towns) {
    for (const g of t.vassalGuard ?? []) {
      if (g.owner !== 'player' || count(g.troops) === 0) continue;
      stationed.push({ where: 'Guarding vassal ' + armyPlaceName(s, t.id, 'town'), troops: copy(g.troops), recall: { type: 'garrison', kind: 'vassal', id: t.id } });
    }
  }
  for (const lm of landmarksOf(s)) {
    if (lm.owner !== 'player' || count(lm.garrison) === 0) continue;
    stationed.push({ where: 'Garrison at ' + armyPlaceName(s, lm.id, 'landmark'), troops: copy(lm.garrison), recall: { type: 'garrison', kind: 'landmark', id: lm.id } });
  }
  const strongholds: [March['targetType'], { id: string; owner: string | null; garrison: Troops }[]][] = [
    ['gate', gatesOf(s)], ['tower', towersOf(s)], ['dock', s.trade?.docks ?? []],
  ];
  for (const [type, list] of strongholds) for (const sh of list) {
    if (sh.owner !== 'player' || count(sh.garrison) === 0) continue;
    stationed.push({ where: 'Garrison at ' + armyPlaceName(s, sh.id, type), troops: copy(sh.garrison), recall: { type: 'garrison', kind: 'stronghold', id: sh.id } });
  }

  const wounded: Troops = copy(p?.wounded);
  for (const j of p?.healQueue ?? []) add(wounded, j.troops);

  const expeditions: ArmyPlace[] = activeExpeditions(s.city?.expedition).filter((a) => count(a.troops) > 0).map((a) => {
    const name = EXPEDITIONS[a.stage - 1]?.name;
    return {
      where: 'Expedition stage ' + a.stage + (name ? ' · ' + name : ''),
      eta: Math.max(0, a.endsAt - now), troops: copy(a.troops),
      recall: { type: 'expedition', id: String(a.stage) },
    };
  });
  const expedition = expeditions[0] ?? null;

  const marchT: Troops = {};
  for (const x of marching) add(marchT, x.troops);
  const statT: Troops = {};
  for (const x of stationed) add(statT, x.troops);
  const expT: Troops = {};
  for (const e of expeditions) add(expT, e.troops);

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
    rows, marching, stationed, wounded, expedition, expeditions,
    totals: { home: sum('home'), marching: sum('marching'), stationed: sum('stationed'), wounded: sum('wounded'), expedition: sum('expedition'), total: sum('total') },
  };
}
