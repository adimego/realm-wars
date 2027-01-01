import { allianceRank, type AllianceRank } from './allianceGenerals';
// Public profile view models for lords (Player Profile) and alliances (Alliance Profile).
// Only public information is copied here: never read or expose the secret bot mind
// (personality, sleep schedule, login times, alarm habits) or internal AI cadence timers.
import type { GameState, Town } from './types';
import { lordPower, powerTotals } from './power';
import { allianceOf, isAlly, standingOf, embassyLevel } from './alliances';
import { allianceKeyOf, zoneAt, zoneLabel } from './kingdom';
import { humanAllianceByKey } from './humanAlliances';
import { landmarkDef } from './landmarks';
import { royalTitleOf, reigningMonarch, ROYAL_TITLE_BY_ID } from './royal';
import { activePactWith, rivalAllianceRows } from './diplomacy';

export type ProfileRef = { kind: 'player'; owner: string } | { kind: 'alliance'; key: string };

export type DiploRelation = 'You' | 'Your Alliance' | 'Ally' | 'NAP' | 'Friendly' | 'Neutral' | 'Hostile';

export interface ProfileAllianceRef {
  key: string;
  name: string;
  tag: string;
  label: string;
  color: string;
}

export interface PlayerProfileVM {
  owner: string;
  /** Lord name (the castle's name in this realm). */
  name: string;
  castleName: string;
  royalTitle: string | null;
  monarch: boolean;
  alliance: ProfileAllianceRef | null;
  x: number;
  y: number;
  zone: string;
  castleLevel: number;
  wallsLevel: number;
  power: number;
  /** True when the power figure includes all healthy troops. */
  powerIncludesTroops: boolean;
  relation: DiploRelation;
  relationDetail: string | null;
  townId: string;
  /** Exact map position (x/y above are rounded for display). */
  mapX: number;
  mapY: number;
  isSelf: boolean;
  isAlly: boolean;
}

export interface AllianceMemberVM {
  owner: string;
  name: string;
  role: AllianceRank;
  castleLevel: number;
  power: number;
  royalTitle: string | null;
  relation: DiploRelation;
}

export interface AllianceHoldingVM { id: string; name: string; kind: 'gate' | 'tower' | 'landmark'; x: number; y: number }

export type AllianceDiploAction =
  | { kind: 'incoming'; proposalId: string }
  | { kind: 'outgoing'; proposalId: string }
  | { kind: 'pact'; pactId: string; expiresAt: number; renewalPending: boolean }
  | { kind: 'propose'; cooldownUntil: number }
  | { kind: 'none' };

export interface AllianceProfileVM {
  key: string;
  name: string;
  tag: string;
  label: string;
  color: string;
  founded: boolean;
  independent: boolean;
  leader: { owner: string; name: string } | null;
  memberCount: number;
  totalPower: number;
  members: AllianceMemberVM[];
  holdings: AllianceHoldingVM[];
  relation: DiploRelation;
  relationDetail: string | null;
  trust: number | null;
  standing: string | null;
  inCoalitionAgainstYou: boolean;
  diplo: AllianceDiploAction;
  embassyReady: boolean;
}

const ALLIANCE_COLORS: Record<string, string> = {
  player: '#1f7a4d',
  ai_frost: '#2f6f9f',
  ai_sun: '#c48a12',
  ai_ember: '#b4432a',
};

function hashColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  const palette = ['#6b4a9e', '#8a5414', '#2d6a6a', '#8c2f5a', '#4a5d23'];
  return palette[h % palette.length];
}

export function allianceColor(key: string): string {
  return ALLIANCE_COLORS[key] ?? hashColor(key);
}

function townOfOwner(s: GameState, owner: string): Town | undefined {
  return s.towns.find((t) => t.owner === owner);
}

function trustWith(s: GameState, botId: string): number {
  const d = s.alliance?.diplo.find((x) => x.botId === botId);
  return Math.round(d?.trust ?? 40);
}

/**
 * Public lord power, matching Rankings and the Alliance roster: owned healthy troops (home and away),
 * buildings, research and heroes. Only the aggregate is public; troop details still require scouting.
 */
export function profileLordPower(s: GameState, owner: string): { power: number; includesTroops: boolean } {
  const t = townOfOwner(s, owner);
  if (!t) return { power: 0, includesTroops: false };
  return { power: lordPower(s, owner), includesTroops: true };
}

/** The alliance a lord belongs to, or null when the lord is independent. */
export function allianceRefOf(s: GameState, owner: string): ProfileAllianceRef | null {
  const key = allianceKeyOf(s, owner);
  if (!key) return null;
  if (key === 'player') {
    const a = allianceOf(s);
    if (!a.founded) return null;
    return { key, name: a.name, tag: a.tag, label: '[' + a.tag + '] ' + a.name, color: allianceColor(key) };
  }
  const ai = s.kingdom?.aiAlliances.find((x) => x.id === key) ?? humanAllianceByKey(s, key);
  if (!ai) return null;
  return { key, name: ai.name, tag: ai.tag, label: '[' + ai.tag + '] ' + ai.name, color: allianceColor(key) };
}

/** Where clicking an alliance key (from diplomacy rows) should lead: alliance profile, or the lone lord's player profile. */
export function profileRefForKey(s: GameState, key: string): ProfileRef {
  if (key === 'player' || s.kingdom?.aiAlliances.some((a) => a.id === key) || humanAllianceByKey(s, key)) return { kind: 'alliance', key };
  return { kind: 'player', owner: key };
}

function titleOf(s: GameState, owner: string): string | null {
  const id = royalTitleOf(s, owner);
  if (!id) return null;
  const d = ROYAL_TITLE_BY_ID[id];
  return d.icon + ' ' + d.name;
}

function napWith(s: GameState, key: string | null, now: number): boolean {
  return !!key && key !== 'player' && !!activePactWith(s, key, now);
}

export function playerRelation(s: GameState, owner: string, now: number): { relation: DiploRelation; detail: string | null } {
  if (owner === 'player') return { relation: 'You', detail: null };
  if (isAlly(s, owner)) return { relation: 'Ally', detail: 'Trust ' + trustWith(s, owner) };
  const key = allianceKeyOf(s, owner);
  const trust = trustWith(s, owner);
  const standing = standingOf(trust);
  if (napWith(s, key, now)) return { relation: 'NAP', detail: standing + ' · Trust ' + trust };
  if (standing === 'Hostile') return { relation: 'Hostile', detail: 'Trust ' + trust };
  return { relation: standing, detail: 'Trust ' + trust };
}

export function playerProfile(s: GameState, owner: string, now: number): PlayerProfileVM | null {
  const t = townOfOwner(s, owner);
  if (!t) return null;
  const pw = profileLordPower(s, owner);
  const rel = playerRelation(s, owner, now);
  return {
    owner,
    name: owner === 'player' ? t.name : t.name,
    castleName: t.name,
    royalTitle: titleOf(s, owner),
    monarch: reigningMonarch(s) === owner,
    alliance: allianceRefOf(s, owner),
    x: Math.round(t.x / 100),
    y: Math.round(t.y / 100),
    zone: zoneLabel(zoneAt(t.x, t.y)),
    castleLevel: t.buildings.castle,
    wallsLevel: t.buildings.walls ?? 0,
    power: pw.power,
    powerIncludesTroops: pw.includesTroops,
    relation: rel.relation,
    relationDetail: rel.detail,
    townId: t.id,
    mapX: t.x,
    mapY: t.y,
    isSelf: owner === 'player',
    isAlly: isAlly(s, owner),
  };
}

function membersForKey(s: GameState, key: string): string[] {
  if (key === 'player') return ['player', ...(s.alliance?.members ?? [])].filter((id) => !!townOfOwner(s, id));
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
  if (ai) return ai.members.filter((id) => { const t = townOfOwner(s, id); return !!t && t.owner === id && !isAlly(s, id); });
  return townOfOwner(s, key) ? [key] : [];
}

export function allianceProfile(s: GameState, key: string, now: number): AllianceProfileVM | null {
  const mine = key === 'player';
  const ai = s.kingdom?.aiAlliances.find((a) => a.id === key) ?? humanAllianceByKey(s, key);
  const lone = !mine && !ai ? townOfOwner(s, key) : undefined;
  if (!mine && !ai && !lone) return null;
  if (lone && isAlly(s, key)) return allianceProfile(s, 'player', now);
  const a = allianceOf(s);
  const name = mine ? (a.founded ? a.name : 'Your Realm') : ai ? ai.name : lone!.name;
  const tag = mine ? (a.founded ? a.tag : '') : ai ? ai.tag : '';
  const ids = membersForKey(s, key);
  // One pass for the whole roster; Multiplayer uses the server's authoritative aggregates.
  const totals = s.multiplayer && s.mpPower && ids.every((id) => s.mpPower![id] !== undefined)
    ? null : powerTotals(s);
  const rows = ids.map((id) => {
    const t = townOfOwner(s, id)!;
    return {
      owner: id,
      name: t.name,
      role: 'Member' as AllianceRank,
      castleLevel: t.buildings.castle,
      power: (s.multiplayer ? s.mpPower?.[id] : undefined) ?? totals?.get(id) ?? 0,
      royalTitle: titleOf(s, id),
      relation: playerRelation(s, id, now).relation,
    };
  });
  let leaderId: string | null = null;
  if (mine && rows.some((r) => r.owner === 'player')) leaderId = 'player';
  else if (humanAllianceByKey(s, key)) leaderId = humanAllianceByKey(s, key)!.leader;
  else {
    const sorted = [...rows].sort((x, y) => y.castleLevel - x.castleLevel || y.power - x.power || x.name.localeCompare(y.name));
    leaderId = sorted[0]?.owner ?? null;
  }
  if (mine && s.multiplayer && s.mpAllianceId) {
    const shared = s.mpAlliances?.find((al) => al.id === s.mpAllianceId);
    if (s.mpIsAllianceLeader === false) {
      const actual = shared ? rows.find((r) => r.owner === shared.leader || allianceRank(s, r.owner, 'player') === 'Leader') : undefined;
      const serverLeader = rows.find((r) => allianceRank(s, r.owner, 'player') === 'Leader');
      leaderId = (actual ?? serverLeader)?.owner ?? null;
    }
  }
  for (const r of rows) {
    if (r.owner === leaderId) r.role = 'Leader';
    else if (a.founded || !mine) {
      if (allianceRank(s, r.owner, mine ? 'player' : key) === 'General') r.role = 'General';
    }
  }
  const order = (role: AllianceRank) => role === 'Leader' ? 0 : role === 'General' ? 1 : 2;
  rows.sort((x, y) => order(x.role) - order(y.role) || y.power - x.power || x.name.localeCompare(y.name));
  const leaderRow = rows.find((r) => r.owner === leaderId) ?? null;

  const holdings: AllianceHoldingVM[] = [];
  const heldBy = (owner: string | null) => owner !== null && allianceKeyOf(s, owner) === key && (key !== 'player' || a.founded || owner === 'player');
  for (const g of s.kingdom?.gates ?? []) if (heldBy(g.owner)) holdings.push({ id: g.id, name: g.name, kind: 'gate', x: g.x, y: g.y });
  for (const tw of s.kingdom?.towers ?? []) if (heldBy(tw.owner)) holdings.push({ id: tw.id, name: tw.name, kind: 'tower', x: tw.x, y: tw.y });
  for (const lm of s.landmarks ?? []) if (heldBy(lm.owner)) holdings.push({ id: lm.id, name: landmarkDef(lm).name, kind: 'landmark', x: lm.x, y: lm.y });

  let relation: DiploRelation = 'Neutral';
  let relationDetail: string | null = null;
  let trust: number | null = null;
  let standing: string | null = null;
  let inCoalition = false;
  let diplo: AllianceDiploAction = { kind: 'none' };
  if (mine) {
    relation = 'Your Alliance';
  } else {
    const row = rivalAllianceRows(s, now).find((r) => r.key === key);
    if (row) {
      trust = row.trust;
      standing = row.standing;
      inCoalition = row.inCoalitionAgainstYou;
      relationDetail = row.standing + ' · Trust ' + row.trust;
      if (row.pact) { relation = 'NAP'; diplo = { kind: 'pact', pactId: row.pact.id, expiresAt: row.pact.expiresAt, renewalPending: !!row.outgoing }; }
      else {
        relation = row.standing === 'Friendly' ? 'Friendly' : row.standing === 'Hostile' ? 'Hostile' : 'Neutral';
        if (row.incoming) diplo = { kind: 'incoming', proposalId: row.incoming.id };
        else if (row.outgoing) diplo = { kind: 'outgoing', proposalId: row.outgoing.id };
        else diplo = { kind: 'propose', cooldownUntil: row.cooldownUntil };
      }
    } else if (lone) {
      const rel = playerRelation(s, key, now);
      relation = rel.relation;
      relationDetail = rel.detail;
    }
  }

  return {
    key, name, tag,
    label: tag ? '[' + tag + '] ' + name : name,
    color: allianceColor(key),
    founded: mine ? a.founded : true,
    independent: !!lone,
    leader: leaderRow ? { owner: leaderRow.owner, name: leaderRow.name } : null,
    memberCount: rows.length,
    totalPower: rows.reduce((x, r) => x + r.power, 0),
    members: rows,
    holdings,
    relation, relationDetail, trust, standing,
    inCoalitionAgainstYou: inCoalition,
    diplo,
    embassyReady: embassyLevel(s) >= 1,
  };
}
