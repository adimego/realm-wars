import { setRallyWorldLookup } from './rallyLimits';
import { sortReports } from './reports';
// Server-side context that lets the shared engine scout other humans without exposing their private state.
// The world is held in a WeakMap, so it is never serialized or sent to a client.
import type { GameState, Town, Troops, Hero, Report, Res } from './types';
import type { MultiplayerWorld, HumanPlayerRecord } from './multiplayer';
import type { ScoutIntel } from './scout';
import { HEROES } from '../config/heroes';
import { UNITS, UNIT_IDS } from '../config/units';
import { heroStatBonuses } from './heroesGear';
import { isAlly } from './alliances';
import { setHoldingIntelInvalidator } from './intelInvalidation';

interface Hooks { switchTo(userId: string | null): void; }
const worlds = new WeakMap<GameState, { world: MultiplayerWorld; hooks: Hooks }>();

export function attachScoutWorld(world: MultiplayerWorld, hooks: Hooks): void {
  worlds.set(world.state, { world, hooks });
}
export function scoutWorld(s: GameState): MultiplayerWorld | undefined {
  return s.multiplayer ? worlds.get(s)?.world : undefined;
}
export function switchScoutPerspective(s: GameState, userId: string | null): void {
  worlds.get(s)?.hooks.switchTo(userId);
}

export function stableOwner(w: MultiplayerWorld, owner: string): string {
  return owner === 'player' && w.bound && w.players[w.bound] ? w.players[w.bound].ownerKey : owner;
}
export function humanByOwner(w: MultiplayerWorld, owner: string | null | undefined): HumanPlayerRecord | undefined {
  if (!owner) return undefined;
  const key = stableOwner(w, owner);
  return Object.values(w.players).find((p) => p.ownerKey === key);
}
function isBound(w: MultiplayerWorld, p: HumanPlayerRecord): boolean { return w.bound === p.userId; }

export function privateAlliance(w: MultiplayerWorld, p: HumanPlayerRecord) {
  return isBound(w, p) ? w.state.alliance : p.alliance;
}
export function heroesOf(w: MultiplayerWorld, p: HumanPlayerRecord): Hero[] {
  return isBound(w, p) ? w.state.heroes : p.heroes;
}

export function sameMpAlliance(w: MultiplayerWorld, a: HumanPlayerRecord | undefined, b: HumanPlayerRecord | undefined): boolean {
  if (!a || !b || a.userId === b.userId || !a.allianceId || a.allianceId !== b.allianceId) return false;
  const al = w.alliances.find((x) => x.id === a.allianceId);
  return !!al && al.members.includes(a.userId) && al.members.includes(b.userId);
}

/** Whether the currently bound human may not scout this holder. */
export function mpScoutBlock(s: GameState, owner: string | null): string | null {
  const w = scoutWorld(s);
  if (!w || !owner) return null;
  if (owner === 'player') return 'You cannot scout your own holding.';
  const me = w.bound ? w.players[w.bound] : undefined;
  if (isAlly(s, owner) || sameMpAlliance(w, me, humanByOwner(w, owner))) return 'That lord is your ally. You cannot scout allies.';
  return null;
}

function add(a: Troops, b: Troops): void {
  for (const u of UNIT_IDS) if (b[u]) a[u] = (a[u] ?? 0) + b[u]!;
}

/** All stationary reinforcements at a target, across every human's private state. */
export function mpReinforcements(w: MultiplayerWorld, targetId: string, town?: Town): Troops {
  const out: Troops = {};
  const s = w.state;
  if (town?.siegeId) {
    const siege = s.sieges.find((g) => g.id === town.siegeId);
    if (siege) for (const r of siege.relief) add(out, r.troops);
  }
  const owner = humanByOwner(w, town?.owner);
  if (owner) for (const g of privateAlliance(w, owner)?.embassyGarrison ?? []) add(out, g.troops);
  const bound = w.bound ? w.players[w.bound] : undefined;
  const stableTarget = bound && targetId === 'town_player' ? bound.townId : targetId;
  for (const p of Object.values(w.players)) {
    for (const aid of privateAlliance(w, p)?.playerAid ?? []) {
      const id = isBound(w, p) && aid.targetId === 'town_player' ? p.townId : aid.targetId;
      if (id === stableTarget) add(out, aid.troops);
    }
  }
  return out;
}

export function humanHeroIntel(w: MultiplayerWorld, p: HumanPlayerRecord): string {
  const s = w.state;
  const a = privateAlliance(w, p);
  const owner = isBound(w, p) ? 'player' : p.ownerKey;
  const city = isBound(w, p) ? s.city : p.city;
  const away = (h: Hero) =>
    s.marches.some((m) => m.owner === owner && m.heroId === h.id) ||
    s.sieges.some((g) => g.attacker === owner && g.heroId === h.id) ||
    !!a?.rallies.some((r) => r.phase === 'prep' && r.heroId === h.id) ||
    city?.expedition?.active?.heroId === h.id;
  const heroes = (heroesOf(w, p) ?? []).filter((h) => h.unlocked && HEROES[h.id]);
  if (!heroes.length) return 'No defending hero';
  const score = (h: Hero) => { const b = heroStatBonuses(h); return (b.garrison ?? 0) + (b.armyDefense ?? 0) * 0.5; };
  const home = heroes.filter((h) => !away(h));
  const pool = home.length ? home : heroes;
  const best = [...pool].sort((x, y) => score(y) - score(x) || HEROES[y.id].defenseBonus - HEROES[x.id].defenseBonus || y.level - x.level)[0];
  return HEROES[best.id].name + ' · Lv ' + best.level + (home.length ? ' · defending' : ' · away marching');
}

export function mpRallyCount(w: MultiplayerWorld, owner: string): number {
  const key = stableOwner(w, owner);
  const ids = new Set<string>();
  for (const p of Object.values(w.players)) {
    const a = privateAlliance(w, p);
    if (!a) continue;
    // Only the bound player's private data currently uses 'player'.
    const norm = (id: string) => (isBound(w, p) ? stableOwner(w, id) : id);
    for (const r of a.rallies ?? []) {
      if (p.ownerKey === key || (r.joined ?? []).some((j) => norm(j.owner) === key)) ids.add(r.id);
    }
    for (const r of [...(a.alliedRallies ?? []), ...(a.counterRallies ?? [])]) {
      if (norm(r.leaderId) === key || (r.joined ?? []).some((j) => norm(j.owner) === key)) ids.add(r.id);
    }
  }
  for (const m of w.state.marches) {
    if (m.phase !== 'returning' && (m.allianceRole === 'rally' || m.allianceRole === 'alliedRally' || m.allianceRole === 'counterRally')) {
      if (stableOwner(w, m.owner) === key || (m.rallyAllies ?? []).some((r) => stableOwner(w, r.owner) === key)) {
        ids.add(m.rallyId ?? m.id);
      }
    }
  }
  return ids.size;
}

export function addHumanReport(w: MultiplayerWorld, p: HumanPlayerRecord, report: Report): void {
  const s = w.state;
  if (isBound(w, p)) {
    s.reports.unshift(report);
    if (s.reports.length > 80) { sortReports(s.reports); s.reports.length = 80; }
  } else {
    p.reports = p.reports ?? [];
    p.reports.unshift(report);
    if (p.reports.length > 80) { sortReports(p.reports); p.reports.length = 80; }
  }
}

/** A gate or landmark changed hands: every lord's previously scouted garrison must be rediscovered. */
export function invalidateHoldingIntel(s: GameState, ids: string | string[]): void {
  const w = scoutWorld(s);
  if (!w) return;
  const drop = new Set(Array.isArray(ids) ? ids : [ids]);
  for (const p of Object.values(w.players)) {
    if (!isBound(w, p) && p.scouted?.some((id) => drop.has(id))) p.scouted = p.scouted.filter((id) => !drop.has(id));
  }
  if (w.host.scouted?.some((id) => drop.has(id))) w.host.scouted = w.host.scouted.filter((id) => !drop.has(id));
  for (const x of [...(s.landmarks ?? []), ...(s.kingdom?.gates ?? []), ...(s.kingdom?.towers ?? []), ...(s.trade?.docks ?? [])]) {
    if (drop.has(x.id)) x.scouted = false;
  }
}

/** Copy only the fields the original report's intel tier allows. */
export function tierLimitedIntel(i: ScoutIntel): ScoutIntel {
  const tier = Math.max(0, Math.min(5, Math.floor(Number(i.tier) || 0)));
  const out: ScoutIntel = {
    targetId: i.targetId, targetType: i.targetType, targetName: i.targetName, x: i.x, y: i.y,
    holder: i.holder, scoutedAt: i.scoutedAt, watchtowerLevel: i.watchtowerLevel, signalScoutsLevel: i.signalScoutsLevel,
    tier, tierLabel: i.tierLabel, nextIntel: i.nextIntel,
    yourPower: i.yourPower, odds: i.odds, oddsNote: i.oddsNote,
  };
  if (i.garrisonBand !== undefined) out.garrisonBand = i.garrisonBand;
  if (tier >= 1) {
    if (i.castleLevel !== undefined) out.castleLevel = i.castleLevel;
    if (i.zone !== undefined) out.zone = i.zone;
    if (i.resources) out.resources = { food: i.resources.food, wood: i.resources.wood, stone: i.resources.stone, gold: i.resources.gold } as Res;
    if (i.resourcesApprox !== undefined) out.resourcesApprox = i.resourcesApprox;
    if (i.plunderable !== undefined) out.plunderable = i.plunderable;
    if (i.storehouseProtection !== undefined) out.storehouseProtection = i.storehouseProtection;
    if (i.walls !== undefined) out.walls = i.walls;
  }
  if (tier >= 2) {
    if (i.garrisonTotal !== undefined) out.garrisonTotal = i.garrisonTotal;
    if (i.garrisonApprox !== undefined) out.garrisonApprox = i.garrisonApprox;
    if (i.watchtower !== undefined) out.watchtower = i.watchtower;
    if (i.defenseBonusPct !== undefined) out.defenseBonusPct = i.defenseBonusPct;
    if (i.shield !== undefined) out.shield = i.shield;
    if (i.enemyPower !== undefined) out.enemyPower = i.enemyPower;
  }
  if (tier >= 3) {
    if (i.hero !== undefined) out.hero = i.hero;
    if (i.outgoingMarches !== undefined) out.outgoingMarches = i.outgoingMarches;
    if (i.activeRallies !== undefined) out.activeRallies = i.activeRallies;
    if (i.reinforcements !== undefined) out.reinforcements = i.reinforcements;
  }
  if (tier >= 4 && i.garrison) {
    out.garrison = i.garrison
      .filter((g) => !!UNITS[g.unit])
      .map((g) => ({ unit: g.unit, name: UNITS[g.unit].name, count: g.count, approx: g.approx }));
  }
  if (i.scoutsSent !== undefined) {
    out.scoutsSent = i.scoutsSent;
    if (i.scoutsLost !== undefined) out.scoutsLost = i.scoutsLost;
    if (i.scoutsSurvived !== undefined) out.scoutsSurvived = i.scoutsSurvived;
    if (i.survivalTier !== undefined) out.survivalTier = i.survivalTier;
    if (i.maxTier !== undefined) out.maxTier = i.maxTier;
  }
  return out;
}


setHoldingIntelInvalidator(invalidateHoldingIntel);


/** Earliest pending alliance/diplomacy timer across unbound humans. */
export function otherHumanAllianceNextEvent(s: GameState, from: number, to: number, nextOf: (s: GameState, from: number, to: number) => number): number {
  const w = scoutWorld(s);
  if (!w) return to;
  let next = to;
  // Alliance timers depend only on the lord's alliance; read it without the costly full perspective switch.
  const view: GameState = Object.create(s);
  for (const id of Object.keys(w.players)) {
    if ((w.bound ?? null) === id) continue;
    const alliance = w.players[id].alliance;
    if (!alliance) continue;
    view.alliance = alliance;
    next = Math.min(next, nextOf(view, from, next));
  }
  return next;
}

/** Skip binding other lords whose alliance has no pending work at this time. */
export function processOtherHumanAlliances(s: GameState, now: number, process: () => void): void {
  const w = scoutWorld(s);
  if (!w) return;
  for (const id of Object.keys(w.players)) {
    if ((w.bound ?? null) === id) continue;
    const a = w.players[id].alliance;
    if (!a) continue;
    const initialized = Array.isArray(a.pacts) && Array.isArray(a.pactProposals) && a.napCooldowns &&
      Array.isArray(a.diplomacyFeed) && Array.isArray(a.alliedRallies) && Array.isArray(a.coalitions) && Array.isArray(a.counterRallies);
    const due =
      !initialized ||
      !a.botOffers ||
      (a.call && now > a.call.expiresAt) ||
      a.embassyGarrison.some((g) => g.leavesAt <= now) ||
      a.rallies.some((r) => r.phase === 'prep' && r.departsAt <= now) ||
      a.pacts!.some((p) => p.expiresAt <= now) ||
      a.pactProposals!.some((p) => p.expiresAt <= now) ||
      a.coalitions!.some((c) => c.expiresAt <= now) ||
      a.alliedRallies!.length > 0 ||
      a.counterRallies!.some((r) => r.phase === 'prep' && r.departsAt <= now);
    if (!due) continue;
    const previous = w.bound ?? null;
    switchScoutPerspective(s, id);
    try { process(); } finally { switchScoutPerspective(s, previous); }
  }
}

setRallyWorldLookup(scoutWorld);
