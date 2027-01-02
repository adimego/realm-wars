// Shared alliance relations and wars for Solo and Multiplayer. War changes no combat or economic rules.
import type { BotMind, GameState, Report, Troops } from './types';
import { humanAllianceWorld as relationHumanWorld, publicHumanAlliances } from './humanAlliances';
import type { MultiplayerWorld } from './multiplayer';
const humanAllianceWorld = (s: GameState): MultiplayerWorld | undefined => relationHumanWorld(s) as unknown as MultiplayerWorld | undefined;
import { stableAllianceOfLord } from './allianceHoldings';
import { allianceRank } from './allianceGenerals';
import { strongholdById, holdingAllianceKey, palaceStatus } from './kingdom';
import { landmarksOf, landmarkDef } from './landmarks';
import { powerTotals } from './power';
import { botInactive, routineHash } from './botRoutine';
import { deliverPersonalReport } from './defenseReports';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export type Relation = 'Friendly' | 'Neutral' | 'Tense' | 'War';

export interface WarScore { structures: number; troops: number }
export interface ActiveWar {
  id: string; startedAt: number; by: string;
  scores: [WarScore, WarScore];
  peace?: { by: string; at: number };
}
export interface AllianceIncident { at: number; attacker: string; target: string; brokePeace?: boolean }
/** SECRET bot behavior. Never projected to players. */
export interface AllianceTruce { since: number; until: number; brokenBy?: string; brokenAt?: number }
export interface AllianceRelation {
  /** Stable alliance ids, independent of the Multiplayer viewer. */
  sides: [string, string];
  score: number;
  updatedAt: number;
  lastIncidentAt?: number;
  incidents: AllianceIncident[];
  war?: ActiveWar;
  /** Legacy cooldown on older saves; no longer restricts declarations. */
  cooldownUntil?: number;
  truce?: AllianceTruce;
  /** Hidden memory used by computer opponents. */
  grudge?: number;
  grudgeAt?: number;
  wars?: number;
  endedAt?: number;
}
export interface RelationAlert {
  id: string;
  kind: 'incident' | 'war' | 'peace' | 'peaceEnded';
  alliance: string;
  other: string;
  at: number;
  text: string;
}
export interface AllianceWars {
  seq: number;
  relations: AllianceRelation[];
  alerts: RelationAlert[];
  history: { sides: [string, string]; startedAt: number; endedAt: number; scores: [WarScore, WarScore] }[];
}
declare module './types' {
  interface GameState {
    allianceWars?: AllianceWars;
    /** SECRET: conflicts involving lords outside an alliance. */
    botRelations?: {
      personal: { bot: string; alliance: string; at: number; grudge: number }[];
      decisions?: { alliance: string; at: number }[];
      invites?: BotInvite[];
      membership?: { bot: string; alliance: string | null; since: number; changes: number[] }[];
    };
  }
  interface Report { war?: boolean }
}
export interface BotInvite {
  id: string;
  bot: string;
  alliance: string;
  inviter: string;
  at: number;
  source: 'human' | 'ai';
}

const total = (t: Troops | undefined) => t ? Object.values(t).reduce<number>((n, v) => n + (v ?? 0), 0) : 0;

export interface RelationAlliance {
  key: string; name: string; tag: string; label: string;
  leader: string | null; members: string[]; generals: string[];
}

export function stableLordId(s: GameState, id: string): string {
  const w = s.multiplayer ? humanAllianceWorld(s) : undefined;
  const p = w?.bound ? w.players[w.bound] : undefined;
  return p && id === 'player' ? p.ownerKey : id;
}
/** Current viewer on a Multiplayer client projection. */
export function sameLord(s: GameState, a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return stableLordId(s, a) === stableLordId(s, b);
}

export function relationAlliances(s: GameState): RelationAlliance[] {
  const out: RelationAlliance[] = [];
  const add = (key: string, name: string, tag: string, leader: string | null, members: string[], generals: string[]) => {
    out.push({ key, name, tag, label: '[' + tag + '] ' + name, leader, members, generals: generals.filter((g) => g !== leader && members.includes(g)) });
  };
  if (s.multiplayer) {
    const w = humanAllianceWorld(s);
    const list = w ? publicHumanAlliances(w) : s.mpAlliances ?? [];
    for (const a of list) {
      const members = [...a.members];
      if (!w && a.id === s.mpAllianceId) {
        for (const m of ['player', ...(s.alliance?.members ?? [])]) if (!members.includes(m)) members.push(m);
      }
      add(a.id, a.name, a.tag, a.leader, members, a.generals ?? []);
    }
  } else if (s.alliance?.founded) {
    add('player', s.alliance.name, s.alliance.tag, 'player', ['player', ...s.alliance.members], s.alliance.generals ?? []);
  }
  for (const a of s.kingdom?.aiAlliances ?? []) {
    let leader: string | null = a.founder && a.members.includes(a.founder) ? a.founder : null;
    if (!leader && a.members.length) {
      const towns = s.towns.filter((t) => a.members.includes(t.owner));
      towns.sort((x, y) => y.buildings.castle - x.buildings.castle || x.name.localeCompare(y.name));
      leader = towns[0]?.owner ?? a.members[0];
    }
    add(a.id, a.name, a.tag, leader, a.members, a.generals ?? []);
  }
  return out;
}

export function relationAllianceOf(s: GameState, lord: string | null | undefined): string | null {
  if (!lord) return null;
  const key = stableAllianceOfLord(s, lord);
  return realAlliance(s, key) ? key : null;
}
export function realAlliance(s: GameState, key: string | null | undefined): key is string {
  if (!key) return false;
  if (!s.multiplayer && key === 'player') return !!s.alliance?.founded;
  if (s.kingdom?.aiAlliances.some((a) => a.id === key)) return true;
  if (s.multiplayer && key.startsWith('mpa_')) {
    const w = humanAllianceWorld(s);
    return w ? w.alliances.some((a) => a.id === key) : (s.mpAlliances ?? []).some((a) => a.id === key);
  }
  return false;
}
/** Translate a key in the current view (for example a map territory key) into a stable alliance key. */
export function stableRelationKey(s: GameState, key: string | null | undefined): string | null {
  if (!key) return null;
  if (s.multiplayer && key === 'player') {
    const w = humanAllianceWorld(s);
    return (w?.bound ? w.players[w.bound]?.allianceId : s.mpAllianceId) ?? null;
  }
  return key;
}

export function relationLabel(s: GameState, key: string): string {
  if (!s.multiplayer && key === 'player') return s.alliance ? '[' + s.alliance.tag + '] ' + s.alliance.name : 'Your alliance';
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key);
  if (ai) return '[' + ai.tag + '] ' + ai.name;
  const w = s.multiplayer ? humanAllianceWorld(s) : undefined;
  const h = w ? w.alliances.find((a) => a.id === key) : s.mpAlliances?.find((a) => a.id === key);
  return h ? '[' + h.tag + '] ' + h.name : 'Former alliance';
}

export function findRelation(s: GameState, a: string | null | undefined, b: string | null | undefined): AllianceRelation | undefined {
  if (!a || !b) return undefined;
  return s.allianceWars?.relations.find((r) => (r.sides[0] === a && r.sides[1] === b) || (r.sides[0] === b && r.sides[1] === a));
}
function data(s: GameState): AllianceWars {
  return s.allianceWars ??= { seq: 0, relations: [], alerts: [], history: [] };
}
function ensureRelation(s: GameState, a: string, b: string, now: number): AllianceRelation {
  const old = findRelation(s, a, b);
  if (old) return old;
  const r: AllianceRelation = { sides: [a, b], score: 0, updatedAt: now, incidents: [] };
  data(s).relations.push(r);
  return r;
}
const nextId = (s: GameState, prefix: string) => prefix + (++data(s).seq).toString(36);

/** Negative relations recover first; a long peaceful spell gradually builds friendship. */
export function relationScore(r: AllianceRelation | undefined, now: number): number {
  if (!r) return 0;
  if (r.war) return r.score;
  let days = Math.max(0, now - r.updatedAt) / DAY;
  let score = r.score;
  if (score < 0) {
    const needed = -score / 12;
    if (days <= needed) return score + days * 12;
    days -= needed;
    score = 0;
  }
  // One quiet day passes before friendship begins to grow.
  return Math.min(20, score + Math.max(0, days - 1) * 4);
}

function hasPact(s: GameState, a: string, b: string, now: number): boolean {
  const check = (owner: string, al: GameState['alliance']): boolean => {
    if (!al?.pacts?.length) return false;
    const mine = relationAllianceOf(s, owner);
    const other = mine === a ? b : mine === b ? a : null;
    if (!other) return false;
    return al.pacts.some((p) => p.expiresAt > now && stableRelationKey(s, p.otherKey) === other);
  };
  const w = s.multiplayer ? humanAllianceWorld(s) : undefined;
  if (w) {
    for (const p of Object.values(w.players)) {
      if (check(p.ownerKey, w.bound === p.userId ? s.alliance : p.alliance)) return true;
    }
    return false;
  }
  return check('player', s.alliance);
}

export function relationOf(s: GameState, a: string | null | undefined, b: string | null | undefined, now = s.lastTick): Relation {
  const r = findRelation(s, a, b);
  if (r?.war) return 'War';
  const score = relationScore(r, now);
  if (score <= -12) return 'Tense';
  if (a && b && score >= -1 && hasPact(s, a, b, now)) return 'Friendly';
  if (score >= 10) return 'Friendly';
  return 'Neutral';
}
export function atWar(s: GameState, a: string | null | undefined, b: string | null | undefined): boolean {
  return !!s.allianceWars && !!findRelation(s, a, b)?.war;
}
export function warEnemies(s: GameState, alliance: string | null | undefined): string[] {
  if (!alliance || !s.allianceWars) return [];
  const out: string[] = [];
  for (const r of s.allianceWars.relations) {
    if (!r.war) continue;
    if (r.sides[0] === alliance) out.push(r.sides[1]);
    else if (r.sides[1] === alliance) out.push(r.sides[0]);
  }
  return out;
}

export function isRelationOfficer(s: GameState, actor: string, alliance?: string | null): boolean {
  const key = relationAllianceOf(s, actor);
  if (!key || (alliance && key !== alliance)) return false;
  const rank = allianceRank(s, actor, key);
  if (rank === 'Leader' || rank === 'General') return true;
  // Client projections and the bound viewer expose their own alliance as 'player'.
  if (s.multiplayer && key === relationAllianceOf(s, 'player')) {
    const view = allianceRank(s, actor, 'player');
    return view === 'Leader' || view === 'General';
  }
  return false;
}

function townName(s: GameState, id: string): string {
  const stable = stableLordId(s, id);
  return s.towns.find((t) => stableLordId(s, t.owner) === stable)?.name ?? 'A lord';
}

function addAlert(s: GameState, kind: RelationAlert['kind'], alliance: string, other: string, text: string, now: number): void {
  const d = data(s);
  if (kind === 'incident') {
    const old = d.alerts.find((a) => a.kind === 'incident' && a.alliance === alliance && a.other === other);
    if (old) { old.at = now; old.text = text; return; }
  } else {
    d.alerts = d.alerts.filter((a) => !(a.alliance === alliance && a.other === other && (a.kind === kind || (kind === 'war' && a.kind === 'incident'))));
  }
  d.alerts.unshift({ id: nextId(s, 'waralert_'), kind, alliance, other, at: now, text });
  if (d.alerts.length > 120) d.alerts.length = 120;

  const al = relationAlliances(s).find((a) => a.key === alliance);
  if (!al) return;
  const recipients = kind === 'incident' ? [al.leader, ...al.generals] : al.members;
  const title = kind === 'incident' ? 'Alliance incident' : kind === 'war' ? 'War declared' : kind === 'peace' ? 'Peace offered' : 'Peace agreed';
  for (const m of new Set(recipients.filter((x): x is string => !!x))) {
    if (s.bots.some((b) => b.id === m)) continue;
    deliverPersonalReport(s, m, { at: now, kind: 'info', title: title + ': ' + relationLabel(s, other), lines: [text] });
  }
}

export function currentGrudge(r: AllianceRelation | undefined, now: number): number {
  if (!r) return 0;
  if (r.war) return Math.max(2, r.grudge ?? 0);
  return Math.max(0, (r.grudge ?? 0) - Math.max(0, now - (r.grudgeAt ?? now)) / DAY * 0.4);
}
function addGrudge(r: AllianceRelation, n: number, now: number): void {
  const base = Math.max(0, (r.grudge ?? 0) - Math.max(0, now - (r.grudgeAt ?? now)) / DAY * 0.4);
  r.grudge = Math.min(4, base + n);
  r.grudgeAt = now;
}
export function botMemory(s: GameState): NonNullable<GameState['botRelations']> {
  return s.botRelations ??= { personal: [] };
}
function personalGrudge(s: GameState, bot: string, alliance: string, now: number): void {
  const d = botMemory(s);
  d.personal = d.personal.filter((p) => now - p.at < 10 * DAY);
  const p = d.personal.find((x) => x.bot === bot && x.alliance === alliance);
  if (p) {
    p.grudge = Math.min(4, Math.max(0, p.grudge - (now - p.at) / DAY * 0.4) + 1);
    p.at = now;
  } else d.personal.push({ bot, alliance, at: now, grudge: 1 });
  if (d.personal.length > 500) d.personal.splice(0, d.personal.length - 500);
}
export function inviteGrudge(s: GameState, bot: string, alliance: string, now: number): number {
  const mine = relationAllianceOf(s, bot);
  let g = mine ? currentGrudge(findRelation(s, mine, alliance), now) : 0;
  const p = s.botRelations?.personal.find((x) => x.bot === bot && x.alliance === alliance);
  if (p) g = Math.max(g, Math.max(0, p.grudge - Math.max(0, now - p.at) / DAY * 0.4));
  // Compatibility with conflicts recorded before this version.
  for (const c of s.diplomaticConflicts ?? []) {
    if (now - c.at >= 2 * DAY) continue;
    if (c.sundaySiege) continue;
    const attacker = stableLordId(s, c.attacker), defender = stableLordId(s, c.defender);
    const ka = relationAllianceOf(s, attacker), kb = relationAllianceOf(s, defender);
    if ((ka === alliance && (defender === bot || (!!mine && kb === mine))) ||
        (kb === alliance && (attacker === bot || (!!mine && ka === mine)))) {
      g = Math.max(g, Math.max(0, 1 - (now - c.at) / (2 * DAY)));
    }
  }
  return g;
}

function makeTruce(s: GameState, r: AllianceRelation, since: number): AllianceTruce {
  const pair = [...r.sides].sort().join('|');
  const fraction = routineHash(s.seed + ':truce:' + pair + ':' + since + ':' + (r.wars ?? 0)) / 4294967296;
  return { since, until: since + DAY + Math.floor(fraction * DAY) };
}
function truceOf(s: GameState, r: AllianceRelation | undefined): AllianceTruce | undefined {
  if (!r || r.war) return undefined;
  if (r.truce) return r.truce;
  if (r.cooldownUntil !== undefined && r.endedAt !== undefined) return makeTruce(s, r, r.endedAt);
  return undefined;
}
function lordTruce(s: GameState, bot: string, alliance: string | null | undefined, now: number): boolean {
  if (!s.allianceWars || !alliance) return false;
  const mine = relationAllianceOf(s, bot);
  if (!mine || mine === alliance) return false;
  const t = truceOf(s, findRelation(s, mine, alliance));
  return !!t && now >= t.since && now < t.until && (!t.brokenBy || t.brokenBy === mine);
}
/** SECRET: whether a computer opponent is still observing peace with this target. */
export function botTruceBlocks(s: GameState, bot: string, targetId: string, now: number): boolean {
  if (!s.allianceWars) return false;
  let active = false;
  for (const r of s.allianceWars.relations) {
    if (!r.war && ((r.truce && now < r.truce.until) || (r.cooldownUntil !== undefined && now < r.cooldownUntil))) { active = true; break; }
  }
  if (!active) return false;
  const target = battleTarget(s, targetId);
  return !!target && lordTruce(s, bot, target.alliance, now);
}
function wrongedBy(r: AllianceRelation | undefined, key: string, now: number): boolean {
  const t = r?.truce;
  return !!r && !r.war && !!t?.brokenBy && t.brokenBy !== key && r.sides.includes(key)
    && now - (t.brokenAt ?? t.since) < 2 * DAY;
}

export function declareWarBlock(s: GameState, actor: string, target: string, _now = s.lastTick): string | null {
  const mine = relationAllianceOf(s, actor);
  if (!mine) return 'You are not in an alliance.';
  if (!isRelationOfficer(s, actor)) return 'Only the alliance leader or a General can declare war.';
  const other = stableRelationKey(s, target);
  if (!realAlliance(s, other)) return 'Alliance not found.';
  if (mine === other) return 'You cannot declare war on your own alliance.';
  const r = findRelation(s, mine, other);
  if (r?.war) return 'Your alliances are already at war.';
  return null;
}

export function declareWar(s: GameState, actor: string, target: string, now = s.lastTick): string | null {
  const why = declareWarBlock(s, actor, target, now);
  if (why) return why;
  const mine = relationAllianceOf(s, actor)!;
  const other = stableRelationKey(s, target)!;
  const r = ensureRelation(s, mine, other, now);
  r.score = Math.min(-30, relationScore(r, now));
  r.updatedAt = now;
  delete r.cooldownUntil;
  delete r.truce;
  r.war = { id: nextId(s, 'war_'), startedAt: now, by: mine, scores: [{ structures: 0, troops: 0 }, { structures: 0, troops: 0 }] };
  r.wars = (r.wars ?? 0) + 1;
  warTrace.current?.({ now, event: 'war-started', alliance: mine, other });
  addGrudge(r, 2, now);
  addAlert(s, 'war', other, mine, relationLabel(s, mine) + ' has declared war on ' + relationLabel(s, other) + '. The war is in effect immediately.', now);
  return null;
}

export function letIncidentGo(s: GameState, actor: string, alertId: string, now = s.lastTick): string | null {
  const mine = relationAllianceOf(s, actor);
  const d = s.allianceWars;
  const alert = d?.alerts.find((a) => a.id === alertId && a.alliance === mine);
  if (!mine || !d || !alert) return 'This alert is no longer available.';
  if (alert.kind === 'incident') {
    if (!isRelationOfficer(s, actor)) return 'Only the alliance leader or a General can respond to an incident.';
    const r = findRelation(s, mine, alert.other);
    if (r && !r.war) {
      r.score = Math.min(Math.max(0, relationScore(r, now)), relationScore(r, now) + 8);
      r.updatedAt = now;
    }
  }
  d.alerts = d.alerts.filter((a) => a.id !== alertId);
  return null;
}

function endWar(s: GameState, r: AllianceRelation, now: number, announce = true): void {
  if (!r.war) return;
  warTrace.current?.({ now, event: 'war-ended', alliance: r.sides[0], other: r.sides[1], startedAt: r.war.startedAt });
  const d = data(s);
  d.history.unshift({ sides: [...r.sides] as [string, string], startedAt: r.war.startedAt, endedAt: now, scores: r.war.scores });
  if (d.history.length > 60) d.history.length = 60;
  delete r.war;
  r.endedAt = now;
  delete r.cooldownUntil;
  delete r.truce;
  if (announce) r.truce = makeTruce(s, r, now);
  r.score = -24;
  r.updatedAt = now;
  addGrudge(r, 0, now);
  d.alerts = d.alerts.filter((a) => !((a.alliance === r.sides[0] && a.other === r.sides[1]) || (a.alliance === r.sides[1] && a.other === r.sides[0])));
  if (announce) {
    addAlert(s, 'peaceEnded', r.sides[0], r.sides[1], relationLabel(s, r.sides[0]) + ' and ' + relationLabel(s, r.sides[1]) + ' have agreed to peace.', now);
    addAlert(s, 'peaceEnded', r.sides[1], r.sides[0], relationLabel(s, r.sides[1]) + ' and ' + relationLabel(s, r.sides[0]) + ' have agreed to peace.', now);
  }
}

export function proposePeace(s: GameState, actor: string, target: string, now = s.lastTick): string | null {
  const mine = relationAllianceOf(s, actor);
  if (!mine || !isRelationOfficer(s, actor)) return 'Only the alliance leader or a General can negotiate peace.';
  const other = stableRelationKey(s, target);
  const r = findRelation(s, mine, other);
  if (!other || !r?.war) return 'Your alliances are not at war.';
  if (r.war.peace) {
    if (r.war.peace.by === other) { endWar(s, r, now); return null; }
    return 'Your alliance has already offered peace.';
  }
  r.war.peace = { by: mine, at: now };
  addAlert(s, 'peace', other, mine, relationLabel(s, mine) + ' offers peace to ' + relationLabel(s, other) + '. Accepting ends the war. Either side can break the peace and declare war again at any time.', now);
  return null;
}

export function respondPeace(s: GameState, actor: string, target: string, accept: boolean, now = s.lastTick): string | null {
  const mine = relationAllianceOf(s, actor);
  if (!mine || !isRelationOfficer(s, actor)) return 'Only the alliance leader or a General can negotiate peace.';
  const other = stableRelationKey(s, target);
  const r = findRelation(s, mine, other);
  if (!other || !r?.war?.peace) return 'There is no peace offer.';
  if (r.war.peace.by === mine) {
    if (accept) return 'A leader or General of the other alliance must accept.';
  } else if (accept) {
    endWar(s, r, now);
    return null;
  }
  delete r.war.peace;
  const d = data(s);
  d.alerts = d.alerts.filter((a) => !(a.kind === 'peace' && ((a.alliance === mine && a.other === other) || (a.alliance === other && a.other === mine))));
  return null;
}

/** End relations belonging to alliances that have disbanded. */
export function cleanAllianceWars(s: GameState, now: number): void {
  const d = s.allianceWars;
  if (!d) return;
  for (const r of d.relations) {
    if (r.war && (!realAlliance(s, r.sides[0]) || !realAlliance(s, r.sides[1]))) endWar(s, r, now, false);
  }
  d.relations = d.relations.filter((r) => realAlliance(s, r.sides[0]) && realAlliance(s, r.sides[1]));
  d.alerts = d.alerts.filter((a) => realAlliance(s, a.alliance) && realAlliance(s, a.other) &&
    (a.kind !== 'peaceEnded' || now - a.at < 2 * DAY) && (a.kind !== 'incident' || now - a.at < 3 * DAY) &&
    (a.kind !== 'war' || atWar(s, a.alliance, a.other)));
}

export function forgetAllianceWars(s: GameState, key: string, now: number): void {
  const d = s.allianceWars;
  if (!d) return;
  for (const r of d.relations) if (r.sides.includes(key) && r.war) endWar(s, r, now, false);
  d.relations = d.relations.filter((r) => !r.sides.includes(key));
  d.alerts = d.alerts.filter((a) => a.alliance !== key && a.other !== key);
}

interface BattleTarget {
  owner: string | null; alliance: string | null; name: string;
  kind: 'town' | 'holding' | 'territory';
}
export function battleTarget(s: GameState, id: string): BattleTarget | null {
  const w = s.multiplayer ? humanAllianceWorld(s) : undefined;
  const townId = w?.bound && id === 'town_player' ? w.players[w.bound]?.townId ?? id : id;
  const town = s.towns.find((t) => t.id === townId) ?? s.towns.find((t) => t.id === id);
  if (town) return { owner: town.owner, alliance: relationAllianceOf(s, town.owner), name: town.name, kind: 'town' };
  const sh = strongholdById(s, id)?.sh;
  if (sh) {
    const k = sh.owner ? stableRelationKey(s, holdingAllianceKey(s, sh)) : null;
    return { owner: sh.owner, alliance: realAlliance(s, k) ? k : null, name: sh.name, kind: 'holding' };
  }
  const lm = landmarksOf(s).find((l) => l.id === id);
  if (lm) {
    const k = lm.owner ? stableRelationKey(s, holdingAllianceKey(s, lm)) : null;
    return { owner: lm.owner, alliance: realAlliance(s, k) ? k : null, name: landmarkDef(lm).name, kind: 'holding' };
  }
  for (const a of s.territory?.alliances ?? []) {
    const st = a.structures.find((x) => x.id === id);
    if (st) {
      const k = stableRelationKey(s, a.allianceKey);
      return { owner: st.placedBy ?? st.builders?.[0] ?? null, alliance: realAlliance(s, k) ? k : null, name: st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost', kind: 'territory' };
    }
  }
  return null;
}

export interface BattleCapture {
  s: GameState;
  targetId: string;
  attacker: string;
  mine: string | null;
  target: BattleTarget;
  now: number;
  result: { atkLoss: Troops; defLoss: Troops } | null;
  fought: boolean;
  reports: Set<Report>;
}
const battles: BattleCapture[] = [];

function reportLists(s: GameState): Report[][] {
  const lists = new Set<Report[]>([s.reports]);
  const w = s.multiplayer ? humanAllianceWorld(s) : undefined;
  if (w) for (const p of Object.values(w.players)) if (p.reports) lists.add(p.reports);
  return [...lists].filter(Boolean);
}

export function beginAllianceBattle(s: GameState, targetId: string, attacker: string, now: number, troops: Troops): BattleCapture | null {
  if (!s.kingdom || total(troops) <= 0) return null;
  // Nested resolution of the same battle is one incident.
  if (battles.some((b) => b.s === s && b.targetId === targetId)) return null;
  const target = battleTarget(s, targetId);
  if (!target) return null;
  const mine = relationAllianceOf(s, attacker);
  const theirs = target.alliance;
  if (target.owner && sameLord(s, attacker, target.owner)) return null;
  if (mine && theirs && mine === theirs) return null;
  const unalignedAttacker = !mine && s.bots.some((b) => b.id === attacker);
  const unalignedDefender = !theirs && !!target.owner && s.bots.some((b) => b.id === target.owner);
  if (!(mine && theirs) && !(unalignedAttacker && theirs) && !(unalignedDefender && mine)) return null;
  const b: BattleCapture = { s, targetId, attacker: stableLordId(s, attacker), mine, target, now, result: null, fought: false, reports: new Set(reportLists(s).flat()) };
  battles.push(b);
  return b;
}
export function recordAllianceBattleResult(s: GameState, result: { atkLoss: Troops; defLoss: Troops }): void {
  for (let i = battles.length - 1; i >= 0; i--) {
    const b = battles[i];
    if (b.s === s) { b.result = result; b.fought = true; return; }
  }
}
function territoryStatus(s: GameState, id: string): string | null {
  for (const a of s.territory?.alliances ?? []) {
    const st = a.structures.find((x) => x.id === id);
    if (st) return st.status;
  }
  return null;
}

export function finishAllianceBattle(s: GameState, b: BattleCapture, ok: boolean, beforeStatus: string | null): void {
  const i = battles.lastIndexOf(b);
  if (i >= 0) battles.splice(i, 1);
  if (!ok) return;
  const after = battleTarget(s, b.targetId);
  const afterStatus = b.target.kind === 'territory' ? territoryStatus(s, b.targetId) : null;
  const captured = !!b.mine && (
    b.target.kind === 'holding' ? after?.alliance === b.mine :
    b.target.kind === 'territory' ? (after?.alliance === b.mine || (beforeStatus !== 'burning' && beforeStatus !== 'ruined' && (after === null || afterStatus === 'burning' || afterStatus === 'ruined'))) :
    false);
  if (!b.fought && !captured) return;
  const theirs = b.target.alliance;
  const now = b.now;
  const eventFight = sundaySiegeFight(s, now);
  if (eventFight && !(b.mine && theirs && atWar(s, b.mine, theirs))) return;
  if (b.mine && theirs) {
    const r = ensureRelation(s, b.mine, theirs, now);
    const t = truceOf(s, r);
    const brokePeace = !eventFight && !!t && now >= t.since && now < t.until && (!t.brokenBy || t.brokenBy === b.mine);
    if (brokePeace && t) {
      r.truce = t;
      if (!t.brokenBy) {
        t.brokenBy = b.mine;
        t.brokenAt = now;
      }
      delete r.cooldownUntil;
    }
    if (!eventFight) {
    r.incidents.unshift({ at: now, attacker: b.attacker, target: b.target.name, ...(brokePeace ? { brokePeace: true } : {}) });
    if (r.incidents.length > 12) r.incidents.length = 12;
    r.lastIncidentAt = now;
    addGrudge(r, brokePeace ? 2 : 1, now);
    }
    if (r.war) {
      const ai = r.sides[0] === b.mine ? 0 : 1;
      const di = ai === 0 ? 1 : 0;
      if (captured) r.war.scores[ai].structures++;
      r.war.scores[ai].troops += total(b.result?.defLoss);
      r.war.scores[di].troops += total(b.result?.atkLoss);
      for (const list of reportLists(s)) for (const rep of list) {
        if (!b.reports.has(rep) && (rep.kind === 'battle' || rep.kind === 'siege' || rep.battleDetail)) rep.war = true;
      }
    } else {
      r.score = Math.max(-100, relationScore(r, now) - (captured ? 22 : 16));
      r.updatedAt = now;
      const victim = b.target.kind === 'town'
        ? (b.targetId ? 'alliance castle at ' + b.target.name : 'gatherers from ' + townName(s, b.target.owner ?? ''))
        : b.target.name;
      const text = brokePeace
        ? relationLabel(s, b.mine) + ' broke the peace and attacked your ' + victim + '.'
        : townName(s, b.attacker) + ' of ' + relationLabel(s, b.mine) + (captured ? ' took or damaged ' : ' attacked ') + b.target.name + '.';
      if (brokePeace && !data(s).alerts.some((a) => a.kind === 'incident' && a.alliance === theirs && a.other === b.mine && a.text.includes(' broke the peace and '))) {
        // The first breach gets a new alert and report even if an older incident alert is still open.
        data(s).alerts = data(s).alerts.filter((a) => !(a.kind === 'incident' && a.alliance === theirs && a.other === b.mine));
      }
      addAlert(s, 'incident', theirs, b.mine, text, now);
    }
  } else if (theirs) personalGrudge(s, b.attacker, theirs, now);
  else if (b.mine && b.target.owner) personalGrudge(s, stableLordId(s, b.target.owner), b.mine, now);
}
/** Fights in the open and final phases of Sunday Siege are not diplomatic incidents. */
export function sundaySiegeFight(s: GameState, now: number): boolean {
  if (!s.kingdom) return false;
  const phase = palaceStatus(s, now).phase;
  return phase === 'siege' || phase === 'final';
}

export function allianceBattleStatus(s: GameState, b: BattleCapture | null): string | null {
  return b?.target.kind === 'territory' ? territoryStatus(s, b.targetId) : null;
}

// ---------- hidden decisions ----------
export const warTrace: { current: null | ((e: { now: number; event: string; alliance: string; other: string; bot?: string; startedAt?: number }) => void) } = { current: null };

const roll = (b: BotMind, salt: string) => routineHash((b.routine?.key ?? b.id) + ':war:' + salt) / 4294967296;

export function alliancePower(s: GameState, a: RelationAlliance, powers = powerTotals(s)): number {
  let n = 0;
  for (const m of a.members) {
    if (s.multiplayer && s.mpPower && !humanAllianceWorld(s)) n += s.mpPower[m] ?? 0;
    else n += powers.get(m) ?? powers.get(stableLordId(s, m)) ?? 0;
  }
  // The bound Multiplayer lord is stored in the engine as 'player'.
  const w = s.multiplayer ? humanAllianceWorld(s) : undefined;
  const bound = w?.bound ? w.players[w.bound] : undefined;
  if (bound && a.members.includes(bound.ownerKey) && !powers.has(bound.ownerKey)) n += powers.get('player') ?? 0;
  return n;
}

export function peaceWillingness(_s: GameState, b: BotMind, r: AllianceRelation, mine: string, now: number, ratio = 1): number {
  if (!r.war) return 0;
  const days = Math.max(0, now - r.war.startedAt) / DAY;
  const p = b.routine?.tactician ? 'tactician' : b.routine?.persona ?? 'regular';
  const i = r.sides[0] === mine ? 0 : 1;
  const own = r.war.scores[i], enemy = r.war.scores[i === 0 ? 1 : 0];
  const losing = enemy.structures - own.structures;
  if (days >= 2.2) return 0.97;
  let chance = (p === 'casual' ? 0.22 : p === 'regular' ? 0.12 : p === 'dedicated' ? 0.08 : 0.1);
  chance += Math.min(0.75, days * 0.25);
  if (losing > 0) chance += Math.min(0.15, losing * 0.04);
  if (ratio < 0.8) chance += 0.1;
  if (ratio > 1.4 && losing < 0) chance -= 0.08;
  chance -= Math.min(0.12, r.incidents.filter((x) => now - x.at < 6 * HOUR).length * 0.015);
  return Math.max(0.02, Math.min(0.97, chance));
}

/** A computer-led alliance considers diplomacy when its leader or a General logs in. */
export function botWarLogin(s: GameState, b: BotMind, now: number): void {
  if (!s.kingdom || !b.routine || botInactive(b, now)) return;
  const key = relationAllianceOf(s, b.id);
  if (!key || !s.kingdom.aiAlliances.some((a) => a.id === key)) return;
  const all = relationAlliances(s);
  const mine = all.find((a) => a.key === key);
  if (!mine) return;
  const leader = mine.leader === b.id;
  if (!leader && !mine.generals.includes(b.id)) return;
  const mem = botMemory(s);
  const decisions = mem.decisions ??= [];
  let d = decisions.find((x) => x.alliance === key);
  if (!d) { d = { alliance: key, at: 0 }; decisions.push(d); }
  const p = b.routine.tactician ? 'tactician' : b.routine.persona;
  const incoming = (s.allianceWars?.relations ?? []).filter((r) => r.war?.peace && r.sides.includes(key) && r.war.peace.by !== key);
  const weary = (s.allianceWars?.relations ?? []).some((r) => r.war && r.sides.includes(key) && now - r.war.startedAt >= 2.2 * DAY);
  const betrayed = (s.allianceWars?.relations ?? []).some((r) => wrongedBy(r, key, now));
  const newBetrayal = (s.allianceWars?.relations ?? []).some((r) => wrongedBy(r, key, now) && (r.truce!.brokenAt ?? 0) > d.at);
  if (!incoming.length && !weary && !newBetrayal && now - d.at < (p === 'tactician' ? 2 : 4) * HOUR) return;
  if (!leader && !incoming.length && !weary && !betrayed && roll(b, 'general:' + now) > 0.35) return;
  d.at = now;
  let powers: Map<string, number> | null = null;
  const pw = (a: RelationAlliance) => alliancePower(s, a, powers ??= powerTotals(s));
  const ratioTo = (a: RelationAlliance) => (pw(mine) + 1) / (pw(a) + 1);

  for (const r of s.allianceWars?.relations ?? []) {
    if (!r.war || !r.sides.includes(key)) continue;
    const otherKey = r.sides[0] === key ? r.sides[1] : r.sides[0];
    const other = all.find((a) => a.key === otherKey);
    if (!other) continue;
    const willing = peaceWillingness(s, b, r, key, now, ratioTo(other));
    const x = roll(b, 'peace:' + r.war.id + ':' + now);
    if (r.war.peace) {
      if (r.war.peace.by === otherKey && now > r.war.peace.at) {
        const botOffer = !!s.kingdom.aiAlliances.some((a) => a.id === otherKey);
        const early = botOffer && now - r.war.startedAt < DAY;
        if (!early && x < willing) {
          respondPeace(s, b.id, otherKey, true, now);
          warTrace.current?.({ now, event: 'peace', alliance: key, other: otherKey, bot: b.id });
        } else respondPeace(s, b.id, otherKey, false, now);
      }
    } else if (now - r.war.startedAt >= DAY &&
        (now - r.war.startedAt >= 2 * DAY || x < Math.max(0, willing - 0.35) * 0.8)) {
      proposePeace(s, b.id, otherKey, now);
      warTrace.current?.({ now, event: 'propose', alliance: key, other: otherKey, bot: b.id });
    }
  }

  if (now - s.createdAt < 2 * HOUR) return;
  const active = warEnemies(s, key).length;
  // Bots concentrate on one war at a time and recover between wars.
  if (active > 0 && !(p === 'tactician' && active === 1 && roll(b, 'second-war:' + Math.floor(now / DAY)) < 0.01)) return;
  const relations = s.allianceWars?.relations ?? [];
  const resting = (alliance: string, days: number): boolean =>
    relations.some((r) => r.sides.includes(alliance) && r.endedAt !== undefined && now - r.endedAt < days * DAY);
  const restingNow = resting(key, p === 'tactician' ? 3 : p === 'casual' ? 5 : 4);
  if (restingNow && !betrayed) return;
  const recentWars = relations.reduce((n, r) => n + (r.war && now - r.war.startedAt < DAY ? 1 : 0), 0)
    + (s.allianceWars?.history ?? []).filter((h) => now - h.startedAt < DAY).length;
  const candidates: { other: RelationAlliance; chance: number; weight: number }[] = [];
  for (const other of all) {
    if (other.key === key || declareWarBlock(s, b.id, other.key, now)) continue;
    const r = findRelation(s, key, other.key);
    const revengeForPeace = wrongedBy(r, key, now);
    if ((restingNow && !revengeForPeace) || (warEnemies(s, other.key).length > 0) || (resting(other.key, 4) && !revengeForPeace)) continue;
    const t = truceOf(s, r);
    if (t && now >= t.since && now < t.until && !t.brokenBy) continue;
    const grudge = currentGrudge(r, now);
    const recent = (r?.incidents ?? []).filter((x) => now - x.at <= 2 * DAY);
    const attacksOnMe = recent.filter((x) => relationAllianceOf(s, x.attacker) === other.key).length;
    const spontaneous = !recent.length && p === 'tactician' && roll(b, 'spontaneous:' + other.key + ':' + Math.floor(now / DAY)) < 0.012;
    if (!attacksOnMe && grudge < 0.5 && !spontaneous) continue;
    if (hasPact(s, key, other.key, now)) continue;
    const base = p === 'tactician' ? 0.38 : p === 'dedicated' ? 0.22 : p === 'regular' ? 0.12 : 0.035;
    const ratio = ratioTo(other);
    if (ratio < 0.65 && attacksOnMe < 2) continue;
    const strength = Math.max(0.35, Math.min(1.6, 0.55 + ratio * 0.45));
    const history = 1 + Math.min(0.6, (r?.wars ?? 0) * 0.2);
    const incident = spontaneous ? 0.5 : Math.min(2, 0.45 + attacksOnMe * 0.3 + grudge * 0.15);
    const friendly = relationOf(s, key, other.key, now) === 'Friendly' ? 0.3 : 1;
    const pace = recentWars >= Math.max(2, Math.ceil(all.length / 10)) ? 0.35 : 1;
    const normal = Math.min(0.85, base * strength * history * incident * friendly * (active ? 0.4 : 1)) * 0.32 * pace;
    const betrayedChance = Math.max(normal * 4, (p === 'casual' ? 0.15 : 0.35) * pace);
    const chance = revengeForPeace ? Math.min(0.85, betrayedChance) : normal;
    candidates.push({ other, chance, weight: chance });
  }
  candidates.sort((a, b2) => b2.weight - a.weight || a.other.key.localeCompare(b2.other.key));
  const c = candidates[0];
  if (c && roll(b, 'declare:' + c.other.key + ':' + now) < c.chance) {
    if (declareWar(s, b.id, c.other.key, now) === null) warTrace.current?.({ now, event: 'declare', alliance: key, other: c.other.key, bot: b.id });
  }
}

import { registerAllianceWars } from './allianceWarHooks';
registerAllianceWars({
  begin: beginAllianceBattle,
  result: recordAllianceBattleResult,
  status: (s, b) => allianceBattleStatus(s, b as BattleCapture),
  finish: (s, b, ok, before) => finishAllianceBattle(s, b as BattleCapture, ok, before),
});

export function beginFieldBattle(s: GameState, attacker: string, defender: string, result: { atkLoss: Troops; defLoss: Troops }, now: number): (() => void) {
  const mine = relationAllianceOf(s, attacker), theirs = relationAllianceOf(s, defender);
  const reports = new Set(reportLists(s).flat());
  return () => {
    if (!s.kingdom || sameLord(s, attacker, defender) || (mine && mine === theirs)) return;
    const target: BattleTarget = { owner: defender, alliance: theirs, name: townName(s, defender) + "'s gatherers", kind: 'town' };
    const b: BattleCapture = { s, targetId: '', attacker: stableLordId(s, attacker), mine, target, now, result, fought: true, reports };
    finishAllianceBattle(s, b, true, null);
  };
}

/** Public view: remove hidden decision memory and alerts belonging to other alliances. */
export function projectAllianceWars(source: GameState, view: GameState): void {
  const d = view.allianceWars;
  if (!d) return;
  const mine = relationAllianceOf(source, 'player');
  const officer = !!mine && isRelationOfficer(source, 'player');
  for (const r of d.relations) {
    delete r.grudge; delete r.grudgeAt; delete r.wars; delete r.truce; delete r.cooldownUntil;
  }
  d.alerts = d.alerts.filter((a) => a.alliance === mine && (officer || a.kind === 'war' || a.kind === 'peaceEnded'));
}

import { WAR_HOOKS as allianceWarHooks } from './botPlanHooks';
allianceWarHooks.allianceOf = relationAllianceOf;
allianceWarHooks.forget = forgetAllianceWars;
allianceWarHooks.truce = botTruceBlocks;
allianceWarHooks.truceLord = (s, bot, lord, now) => s.allianceWars ? lordTruce(s, bot, relationAllianceOf(s, lord), now) : false;
