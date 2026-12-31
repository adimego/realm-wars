// Live alliance alerts, derived from current rallies and marches. Nothing here runs in the simulation tick.
import type { GameState, March, Town } from './types';
import type { AlliedRally, Rally } from './allianceTypes';
import { WATCH_INTEL_LEVELS } from './city';
import { landmarkDef, landmarksOf } from './landmarks';
import { zoneAt, zoneLabel } from './kingdom';

export interface WarAlert {
  id: string;
  type: 'rally' | 'castle' | 'structure';
  title: string;
  text: string;
  targetId: string;
  x: number;
  y: number;
  at: number;
  deadline: number;
  phase: 'prep' | 'marching' | 'departing';
  rallyId?: string;
  canOpenRally?: boolean;
  joinable?: boolean;
  mine?: boolean;
}

declare module './types' {
  interface GameState {
    /** Multiplayer projection only: redacted live alerts for this viewer. Never stored. */
    mpWarAlerts?: WarAlert[];
  }
}

export interface ExtraAllianceRallies {
  leader: string | null;
  rallies?: Rally[];
  alliedRallies?: AlliedRally[];
  /** Map ids from an unbound lord's private data into the viewer's perspective. */
  id: (value: string) => string;
}

type Target = { id: string; name: string; x: number; y: number; friendly: boolean; castle: boolean; owner?: string };

const isRallyMarch = (m: March) => m.allianceRole === 'rally' || m.allianceRole === 'alliedRally' || m.allianceRole === 'counterRally';
const EMPTY: WarAlert[] = [];

/** Current alerts for the viewer ('player'). In Multiplayer clients this returns the server's redacted projection. */
export function warAlerts(s: GameState): WarAlert[] {
  if (s.mpWarAlerts) return s.mpWarAlerts;
  return deriveWarAlerts(s);
}

export function deriveWarAlerts(s: GameState, extra: ExtraAllianceRallies[] = []): WarAlert[] {
  const a = s.alliance;
  if (!a?.founded) return EMPTY;
  const members = new Set<string>(['player', ...(a.members ?? [])]);
  let towns: Map<string, Town> | null = null;
  let byOwner: Map<string, Town> | null = null;
  const townIndex = () => {
    if (!towns) {
      towns = new Map(); byOwner = new Map();
      for (const t of s.towns) { towns.set(t.id, t); byOwner.set(t.owner, t); }
    }
  };
  const findTown = (id: string) => { townIndex(); return towns!.get(id); };
  const lord = (owner: string) => { townIndex(); return byOwner!.get(owner); };
  const name = (owner: string) => lord(owner)?.name ?? 'Unknown lord';
  const where = (x: number, y: number) => zoneLabel(zoneAt(x, y));
  const cache = new Map<string, Target | null>();

  const target = (id: string): Target | null => {
    if (cache.has(id)) return cache.get(id)!;
    let t: Target | null = null;
    const town = findTown(id);
    if (town) t = { id, name: town.name, x: town.x, y: town.y, friendly: members.has(town.owner), castle: true, owner: town.owner };
    if (!t) for (const territory of s.territory?.alliances ?? []) {
      const st = territory.structures.find((x) => x.id === id);
      if (!st) continue;
      const key = s.multiplayer ? territory.allianceKey : (territory.allianceKey ?? st.allianceKey);
      t = { id, name: (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost') + ' · ' + where(st.x, st.y), x: st.x, y: st.y,
        friendly: (key === 'player' || (!!s.mpAllianceId && key === s.mpAllianceId)) && st.status !== 'ruined', castle: false };
      break;
    }
    if (!t) {
      const lm = landmarksOf(s).find((l) => l.id === id);
      if (lm) t = { id, name: landmarkDef(lm).name, x: lm.x, y: lm.y, friendly: !!lm.owner && members.has(lm.owner), castle: false };
    }
    if (!t) {
      const held = s.kingdom?.gates.find((h) => h.id === id) ?? s.kingdom?.towers.find((h) => h.id === id) ?? s.trade?.docks?.find((h) => h.id === id);
      if (held) t = { id, name: held.name, x: held.x, y: held.y, friendly: !!held.owner && members.has(held.owner), castle: false };
    }
    if (!t) {
      const mon = s.monsters?.find((m) => m.id === id);
      if (mon) t = { id, name: mon.name + ' Lv ' + mon.level, x: mon.x, y: mon.y, friendly: false, castle: false };
    }
    cache.set(id, t);
    return t;
  };

  const out = new Map<string, WarAlert>();
  const me = lord('player');
  const level = me?.buildings.watchtower ?? 0;
  const knowAttacker = level >= WATCH_INTEL_LEVELS.attacker;
  const knowType = level >= WATCH_INTEL_LEVELS.heroType;

  // Defensive alerts: only marches actually on their way, like the Watchtower's incoming list.
  for (const m of s.marches) {
    if (m.phase !== 'outbound') continue;
    if (m.kind !== 'attack' && m.kind !== 'siege' && m.kind !== 'capture') continue;
    if (m.targetType === 'node' || m.targetType === 'monster' || members.has(m.owner)) continue;
    const t = target(m.targetId);
    if (!t?.friendly) continue;
    const id = 'war:march:' + m.id;
    const rally = isRallyMarch(m);
    const attacker = knowAttacker ? name(m.owner) : 'Unknown attacker';
    const castle = t.castle;
    const targetName = castle ? (t.owner === 'player' ? 'your castle (' + t.name + ')' : t.name + "'s castle") : t.name;
    const title = castle ? (t.owner === 'player' ? 'Your castle is under attack' : 'Ally under attack: ' + t.name) : 'Alliance structure under attack';
    out.set(id, {
      id, type: castle ? 'castle' : 'structure', title,
      text: (knowAttacker ? attacker : 'An unknown attacker') + (knowType && rally ? ' is leading a rally against ' : knowType ? ' is attacking ' : ' is marching against ') + targetName + '.',
      targetId: t.id, x: t.x, y: t.y, at: m.departAt, deadline: m.arriveAt, phase: 'marching',
    });
  }

  const viewable = new Set<string>([...(a.rallies ?? []).map((r) => r.id), ...(a.alliedRallies ?? []).map((r) => r.id)]);
  const addRally = (r: Rally | AlliedRally, leader: string, map: (v: string) => string = (v) => v) => {
    const id = 'war:rally:' + r.id;
    if (out.has(id) || !members.has(leader)) return;
    const targetId = map(r.targetId);
    const t = target(targetId);
    const base = {
      id, type: 'rally' as const, targetId, x: t?.x ?? 0, y: t?.y ?? 0, at: r.startedAt,
      rallyId: r.id, canOpenRally: viewable.has(r.id), mine: leader === 'player',
    };
    const starter = leader === 'player' ? 'You' : name(leader);
    const targetName = t?.name ?? 'the target';
    if (r.phase === 'prep') {
      const joined = r.joined.some((j) => map(j.owner) === 'player')
        || s.marches.some((m) => m.owner === 'player' && m.phase === 'outbound' && m.rallyId === r.id && (m.allianceRole === 'rallyJoin' || m.allianceRole === 'alliedRallyJoin'));
      out.set(id, {
        ...base, title: 'Allied Rally: ' + targetName,
        text: starter + ' started a rally against ' + targetName + '.' + (joined && leader !== 'player' ? ' You joined this rally.' : ''),
        deadline: r.departsAt, phase: 'prep',
        joinable: leader !== 'player' && !joined && viewable.has(r.id) && r.departsAt > s.lastTick,
      });
      return;
    }
    const march = s.marches.find((m) => m.phase === 'outbound' && m.owner === leader
      && (m.id === r.marchId || (m.rallyId === r.id && isRallyMarch(m))));
    if (!march) return; // landed, recalled or cancelled
    out.set(id, {
      ...base, title: 'Allied Rally: ' + targetName,
      text: (leader === 'player' ? 'Your' : starter + "'s") + ' rally is marching against ' + targetName + '.',
      deadline: march.arriveAt, phase: 'marching', joinable: false,
    });
  };

  for (const r of a.rallies ?? []) addRally(r, 'player');
  for (const r of a.alliedRallies ?? []) addRally(r, r.leaderId);
  for (const e of extra) {
    if (e.leader) for (const r of e.rallies ?? []) addRally(r, e.leader, e.id);
    for (const r of e.alliedRallies ?? []) addRally(r, e.id(r.leaderId), e.id);
  }
  // A departed allied rally remains visible even if its private rally record is stored elsewhere.
  for (const m of s.marches) {
    if (m.phase !== 'outbound' || !m.rallyId || !(m.allianceRole === 'rally' || m.allianceRole === 'alliedRally') || !members.has(m.owner)) continue;
    const id = 'war:rally:' + m.rallyId;
    if (out.has(id)) continue;
    const t = target(m.targetId);
    if (!t) continue;
    out.set(id, {
      id, type: 'rally', title: 'Allied Rally: ' + t.name,
      text: (m.owner === "player" ? "Your" : name(m.owner) + "’s") + " rally is marching against " + t.name + ".",
      targetId: t.id, x: t.x, y: t.y, at: m.departAt, deadline: m.arriveAt, phase: 'marching',
      rallyId: m.rallyId, canOpenRally: viewable.has(m.rallyId), mine: m.owner === 'player',
    });
  }
  return [...out.values()].sort((x, y) => Number(x.type === 'rally') - Number(y.type === 'rally') || x.deadline - y.deadline);
}

/** Old stored rally notices are replaced by the live alerts above. */
export function isSupersededRallyAlert(al: { title: string }): boolean {
  return al.title.startsWith('Allied Rally: ');
}

// ---------- per-player read state ----------
declare module './types' {
  interface GameState {
    /** Alert ids this player has read or dismissed. Saved in Solo; in Multiplayer projected from the viewer's own player record. */
    warAlertsRead?: string[];
  }
}

export const WAR_ALERT_READ_BATCH = 60;
export function validWarAlertIds(ids: unknown): ids is string[] {
  return Array.isArray(ids) && ids.length <= WAR_ALERT_READ_BATCH &&
    ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 200);
}

type StoredAlert = { id: string; title: string };
/** Older stored alliance notices appear in the same list as live alerts. */
export const legacyAlertId = (id: string) => "legacy:" + id;

export function activeAllianceAlertIds(alerts: WarAlert[], stored: StoredAlert[] | undefined): string[] {
  return [
    ...alerts.map((a) => a.id),
    ...(stored ?? []).filter((a) => !isSupersededRallyAlert(a)).map((a) => legacyAlertId(a.id)),
  ];
}

export function retainedWarAlertReads(previous: string[] | undefined, active: string[], requested: string[] = []): string[] {
  const keep = new Set([...(Array.isArray(previous) ? previous : []), ...requested]);
  return [...new Set(active)].filter((id) => keep.has(id));
}

export function sameAlertIds(a: string[] | undefined, b: string[]): boolean {
  const x = Array.isArray(a) ? a : [];
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

export function isWarAlertRead(s: GameState, id: string): boolean {
  return Array.isArray(s.warAlertsRead) && s.warAlertsRead.includes(id);
}

export function unreadWarAlerts(s: GameState): WarAlert[] {
  const read = new Set(Array.isArray(s.warAlertsRead) ? s.warAlertsRead : []);
  return warAlerts(s).filter((a) => !read.has(a.id));
}

export function unreadAllianceAlertCount(s: GameState): number {
  const read = new Set(Array.isArray(s.warAlertsRead) ? s.warAlertsRead : []);
  return [...new Set(activeAllianceAlertIds(warAlerts(s), s.alliance?.alerts))].filter((id) => !read.has(id)).length;
}

/** Mark active alerts read in Solo. Unknown and ended ids are ignored. */
export function markWarAlertsRead(s: GameState, ids: string[]): boolean {
  const next = retainedWarAlertReads(s.warAlertsRead, activeAllianceAlertIds(warAlerts(s), s.alliance?.alerts), ids);
  if (sameAlertIds(s.warAlertsRead, next)) return false;
  if (next.length) s.warAlertsRead = next; else delete s.warAlertsRead;
  return true;
}

export function pruneSoloWarAlertsRead(s: GameState): void {
  if (!s.multiplayer && s.warAlertsRead) markWarAlertsRead(s, []);
}

/** Show local Multiplayer reads immediately while the server records them. */
export function mergeWarAlertReads(s: GameState, ids: Iterable<string>): GameState {
  return { ...s, warAlertsRead: retainedWarAlertReads(s.warAlertsRead, activeAllianceAlertIds(warAlerts(s), s.alliance?.alerts), [...ids]) };
}
