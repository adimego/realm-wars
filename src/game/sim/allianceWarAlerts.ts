// Live alliance alerts, derived from current rallies and marches. Nothing here runs in the simulation tick.
import type { GameState, March, Town } from './types';
import type { AlliedRally, AllianceAlert, Rally } from './allianceTypes';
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

function rallyViewerMembers(s: GameState): Set<string> {
  return new Set<string>(['player', ...(s.alliance?.founded || s.mpAllianceId ? s.alliance?.members ?? [] : [])]);
}

function holdingFriendly(s: GameState, h: { owner: string | null; allianceHolder?: string | null }, members: Set<string>): boolean {
  if (!h.owner) return false;
  const k = h.allianceHolder;
  if (k) {
    if ((!s.multiplayer && k === 'player') || (s.multiplayer && !!s.mpAllianceId && k === s.mpAllianceId)) return true;
    if (k.startsWith('mpa_') || s.kingdom?.aiAlliances.some((a) => a.id === k)) return false;
  }
  return members.has(h.owner);
}

function rallyTargetLookup(s: GameState): (id: string) => Target | null {
  const members = rallyViewerMembers(s);
  const cache = new Map<string, Target | null>();
  const findTown = (id: string) => s.towns.find((t) => t.id === id);
  const where = (x: number, y: number) => zoneLabel(zoneAt(x, y));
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
      if (lm) t = { id, name: landmarkDef(lm).name, x: lm.x, y: lm.y, friendly: holdingFriendly(s, lm as any, members), castle: false };
    }
    if (!t) {
      const held = s.kingdom?.gates.find((h) => h.id === id) ?? s.kingdom?.towers.find((h) => h.id === id) ?? s.trade?.docks?.find((h) => h.id === id);
      if (held) t = { id, name: held.name, x: held.x, y: held.y, friendly: holdingFriendly(s, held as any, members), castle: false };
    }
    if (!t) {
      const mon = s.monsters?.find((m) => m.id === id);
      if (mon) t = { id, name: mon.name + ' Lv ' + mon.level, x: mon.x, y: mon.y, friendly: false, castle: false };
    }
    cache.set(id, t);
    return t;
  };
  return target;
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
  const members = rallyViewerMembers(s);
  let towns: Map<string, Town> | null = null;
  let byOwner: Map<string, Town> | null = null;
  const townIndex = () => {
    if (!towns) {
      towns = new Map(); byOwner = new Map();
      for (const t of s.towns) { towns.set(t.id, t); byOwner.set(t.owner, t); }
    }
  };
  const lord = (owner: string) => { townIndex(); return byOwner!.get(owner); };
  const name = (owner: string) => lord(owner)?.name ?? 'Unknown lord';
  const target = rallyTargetLookup(s);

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
  // Enemy rallies gathering against this alliance are warnings too, even before they depart.
  for (const r of visibleAllianceRallies(s).incoming) {
    if (r.phase !== 'prep' || r.departsAt <= s.lastTick) continue;
    const t = target(r.targetId);
    if (!t?.friendly) continue;
    const id = 'war:incoming-rally:' + r.id;
    out.set(id, {
      id, type: t.castle ? 'castle' : 'structure',
      title: t.castle ? (t.owner === 'player' ? 'Rally against your castle' : 'Rally against ally: ' + t.name) : 'Rally against alliance structure',
      text: (knowAttacker ? name(r.leaderId) : 'An unknown attacker') + ' is gathering a rally against ' + t.name + '.',
      targetId: t.id, x: t.x, y: t.y, at: r.startedAt, deadline: r.departsAt, phase: 'prep',
      rallyId: r.id, canOpenRally: true, joinable: false,
    });
  }
  return [...out.values()].sort((x, y) => Number(x.type === 'rally') - Number(y.type === 'rally') || x.deadline - y.deadline);
}

export type EnemyRally = AlliedRally;

/** Only the viewer's own alliance rallies and enemy rallies against that alliance are visible. */
export function visibleAllianceRallies(s: GameState): { mine: Rally[]; allied: AlliedRally[]; incoming: EnemyRally[] } {
  const a = s.alliance;
  const members = rallyViewerMembers(s);
  const target = rallyTargetLookup(s);
  const allied = (a?.alliedRallies ?? []).filter((r) => members.has(r.leaderId));
  const mine = a?.rallies ?? [];
  const incoming: EnemyRally[] = [];
  const seen = new Set<string>();
  const add = (r: EnemyRally) => {
    if (seen.has(r.id) || members.has(r.leaderId)) return;
    seen.add(r.id);
    const t = target(r.targetId);
    if (!t?.friendly) return;
    if (r.phase === 'marching' && !(s.marches ?? []).some((m) =>
      (m.phase === 'outbound' || m.phase === 'besieging') && m.owner === r.leaderId &&
      (m.id === r.marchId || m.rallyId === r.id))) return;
    incoming.push(r);
  };
  for (const r of a?.counterRallies ?? []) add(r);
  for (const r of a?.alliedRallies ?? []) if (!members.has(r.leaderId)) add(r);
  for (const m of s.marches ?? []) {
    if (m.phase !== 'outbound' || !isRallyMarch(m) || !m.rallyId || members.has(m.owner)) continue;
    if (seen.has(m.rallyId)) continue;
    add({
      id: m.rallyId, leaderId: m.owner, targetId: m.targetId, targetType: (m.targetType ?? 'town') as Rally['targetType'],
      startedAt: m.departAt, departsAt: m.departAt, troops: m.troops, heroId: null,
      joined: [], handled: [], phase: 'marching', marchId: m.id,
    });
  }
  return { mine, allied, incoming };
}

export function visibleAllianceAlerts(s: GameState, stored: AllianceAlert[] | undefined = s.alliance?.alerts): AllianceAlert[] {
  const target = rallyTargetLookup(s);
  return (stored ?? []).filter((al) => {
    if (isSupersededRallyAlert(al)) return false;
    if (al.title === 'Counter-rally spotted') return !!al.targetId && !!target(al.targetId)?.friendly;
    return true;
  });
}

export const rallyBadgeId = (id: string) => 'tab:rally:' + id;
export const diplomacyBadgeId = (id: string) => 'tab:diplomacy:' + id;

export const researchBadgeId = (r: { id: string; targetLevel: number; startedAt: number }) => 'tab:research:' + r.id + ':' + r.targetLevel + ':' + r.startedAt;

declare module './types' {
  interface GameState {
    /** Projected ids for unread-capable alliance chat messages. Never stored. */
    mpAllianceChatBadgeIds?: string[];
  }
}

export function allianceResearchBadgeId(s: GameState): string | null {
  const r = s.territory?.alliances.find((t) => t.allianceKey === 'player')?.activeResearch;
  return r ? researchBadgeId({ id: r.id, targetLevel: r.targetLevel, startedAt: r.startedAt }) : null;
}

/** Saved per-player badges for the Rallies and Diplomacy tabs. */
export function allianceTabAlertIds(s: GameState): string[] {
  const a = s.alliance;
  if (!a) return [];
  const v = visibleAllianceRallies(s);
  return [...new Set([
    ...[...v.allied, ...v.mine, ...v.incoming].map((r) => rallyBadgeId(r.id)),
    ...(a.pactProposals ?? []).filter((p) => p.direction === 'incoming').map((p) => diplomacyBadgeId(p.id)),
    ...(allianceResearchBadgeId(s) ? [allianceResearchBadgeId(s)!] : []),
    ...(s.mpAllianceChatBadgeIds ?? []),
  ])];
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

export function activeAllianceAlertIds(alerts: WarAlert[], stored: StoredAlert[] | undefined, tabs: string[] = []): string[] {
  return [
    ...alerts.map((a) => a.id),
    ...(stored ?? []).filter((a) => !isSupersededRallyAlert(a)).map((a) => legacyAlertId(a.id)),
    ...tabs,
  ];
}

export function allianceReadIds(s: GameState): string[] {
  return activeAllianceAlertIds(warAlerts(s), visibleAllianceAlerts(s), allianceTabAlertIds(s));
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
  return [...new Set(activeAllianceAlertIds(warAlerts(s), visibleAllianceAlerts(s)))].filter((id) => !read.has(id)).length;
}

/** Mark active alerts read in Solo. Unknown and ended ids are ignored. */
export function markWarAlertsRead(s: GameState, ids: string[]): boolean {
  const next = retainedWarAlertReads(s.warAlertsRead, allianceReadIds(s), ids);
  if (sameAlertIds(s.warAlertsRead, next)) return false;
  if (next.length) s.warAlertsRead = next; else delete s.warAlertsRead;
  return true;
}

export function pruneSoloWarAlertsRead(s: GameState): void {
  if (!s.multiplayer && s.warAlertsRead) markWarAlertsRead(s, []);
}

/** Show local Multiplayer reads immediately while the server records them. */
export function mergeWarAlertReads(s: GameState, ids: Iterable<string>): GameState {
  return { ...s, warAlertsRead: retainedWarAlertReads(s.warAlertsRead, allianceReadIds(s), [...ids]) };
}
