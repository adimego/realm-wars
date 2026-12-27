// Vassal Outposts: a castle that falls to a completed siege becomes a vassal of the conquering lord.
// The vassal keeps its own lord (bot town counts and the player's single main city stay intact) but pays
// hourly tribute to its overlord and serves as a forward staging point. Pure TypeScript, no React.
// Nothing here reads or exposes the secret bot minds.
import type { GameState, Town, Res, Troops } from './types';
import { UNIT_IDS } from '../config/units';
import { allianceKeyOf, allianceNameOf, zoneAt, reachableZones } from './kingdom';

const RES_KEYS: (keyof Res)[] = ['food', 'wood', 'stone', 'gold'];

/** Share of a vassal's own hourly production paid to its overlord. */
export const VASSAL_TRIBUTE_SHARE = 0.18;
/** Relocation spots within this distance of one of your vassals count as forward staging (territory cooldown). */
export const VASSAL_STAGING_RADIUS = 600;

declare module './types' {
  interface Town {
    /** Town id of the overlord this castle pays tribute to (absent when independent). */
    vassalOf?: string;
    /** When this castle last became a vassal. */
    vassalSince?: number;
    /** Tribute bookkeeping: last time tribute was paid out. */
    tributeAt?: number;
    /** Tribute paid to this overlord so far (overlords only). */
    tributeTotal?: Res;
    /** Allied / overlord troops stationed to defend this vassal. */
    vassalGuard?: { owner: string; troops: Troops }[];
  }
  interface GameState {
    /** Set once legacy "(Conquered)" player-owned castles were converted to vassal outposts. */
    vassalV1?: boolean;
    /** Chapter progression bookkeeping (see chapters.ts). */
    chapters?: import('./chapters').ChapterState;
  }
}

export const townByIdV = (s: GameState, id: string | undefined) => (id ? s.towns.find((t) => t.id === id) : undefined);

/** The main town of a lord (the player's main city is always town_player / the first player-owned town). */
export function mainTownOf(s: GameState, owner: string): Town | undefined {
  if (owner === 'player') return s.towns.find((t) => t.id === 'town_player') ?? s.towns.find((t) => t.owner === 'player');
  return s.towns.find((t) => t.owner === owner);
}

/** Overlord town of a vassal, if the link is still valid. */
export function overlordOf(s: GameState, t: Town): Town | undefined {
  if (!t.vassalOf) return undefined;
  const o = townByIdV(s, t.vassalOf);
  return o && o.id !== t.id ? o : undefined;
}

export function vassalsOfTown(s: GameState, overlordTownId: string): Town[] {
  return s.towns.filter((t) => t.vassalOf === overlordTownId && t.id !== overlordTownId);
}

/** Vassals held by a lord (their main town is the overlord). */
export function vassalsOfOwner(s: GameState, owner: string): Town[] {
  const m = mainTownOf(s, owner);
  return m ? vassalsOfTown(s, m.id) : [];
}

/** True when `owner` (or a member of their alliance) is the overlord of `t`. */
export function isVassalOfSide(s: GameState, t: Town, owner: string): boolean {
  const o = overlordOf(s, t);
  if (!o) return false;
  if (o.owner === owner) return true;
  const k = allianceKeyOf(s, owner);
  return !!k && allianceKeyOf(s, o.owner) === k;
}

/** True when `owner` may station troops in `t` as a vassal guard. */
export function canGuardVassal(s: GameState, t: Town, owner: string): boolean {
  return t.owner !== owner && isVassalOfSide(s, t, owner);
}

export function vassalGuardTroops(t: Town): Troops {
  const out: Troops = {};
  for (const g of t.vassalGuard ?? []) for (const u of UNIT_IDS) if (g.troops[u]) out[u] = (out[u] ?? 0) + g.troops[u]!;
  return out;
}

/** Public banner label of a vassal's overlord side. */
export function overlordLabel(s: GameState, t: Town): string | null {
  const o = overlordOf(s, t);
  if (!o) return null;
  const key = allianceKeyOf(s, o.owner);
  if (key && (key !== o.owner || o.owner === 'player')) return allianceNameOf(s, key);
  return o.owner === 'player' ? 'You' : o.name;
}

/** Hourly tribute one vassal pays (per real hour at the current game speed), before storage caps. */
export function vassalTributePerHour(s: GameState, v: Town, productionPerHour: (t: Town, r: keyof Res) => number): Res {
  const out: Res = { food: 0, wood: 0, stone: 0, gold: 0 };
  const lvl = Math.max(1, v.buildings.castle ?? 1);
  for (const k of RES_KEYS) {
    const prod = productionPerHour(v, k) * Math.max(1, s.speed || 1);
    // Castle-level floor keeps low-production vassals meaningful.
    const floor = (k === 'gold' ? 6 : k === 'stone' ? 14 : 20) * lvl;
    out[k] = Math.round(VASSAL_TRIBUTE_SHARE * Math.max(prod, floor));
  }
  return out;
}

/** Total hourly tribute a lord receives from all vassals. */
export function tributeIncomePerHour(s: GameState, owner: string, productionPerHour: (t: Town, r: keyof Res) => number): Res {
  const out: Res = { food: 0, wood: 0, stone: 0, gold: 0 };
  for (const v of vassalsOfOwner(s, owner)) {
    const t = vassalTributePerHour(s, v, productionPerHour);
    for (const k of RES_KEYS) out[k] += t[k];
  }
  return out;
}

/**
 * Pay tribute from every vassal to its overlord for the time elapsed since the last payout.
 * Tribute is generated by the vassal (it is not taken from the vassal's stores) and respects the overlord's storage cap.
 */
export function processVassalTribute(s: GameState, now: number, productionPerHour: (t: Town, r: keyof Res) => number, storageCap: (t: Town) => number) {
  for (const v of s.towns) {
    if (!v.vassalOf) continue;
    const o = overlordOf(s, v);
    if (!o) { delete v.vassalOf; continue; }
    if (typeof v.tributeAt !== 'number' || v.tributeAt > now) { v.tributeAt = now; continue; }
    const dt = now - v.tributeAt;
    if (dt <= 0) continue;
    v.tributeAt = now;
    const per = vassalTributePerHour(s, v, productionPerHour);
    const hours = dt / 3_600_000;
    const cap = storageCap(o);
    o.tributeTotal ??= { food: 0, wood: 0, stone: 0, gold: 0 };
    for (const k of RES_KEYS) {
      const amt = per[k] * hours;
      if (!(amt > 0)) continue;
      const before = o.resources[k];
      o.resources[k] = before < cap ? Math.min(cap, before + amt) : before;
      o.tributeTotal[k] += Math.max(0, o.resources[k] - before);
    }
  }
}

export interface VassalChange { kind: 'vassalized' | 'transferred' | 'liberated' | 'none'; prevOverlord: Town | undefined; overlord: Town | undefined }

/**
 * Apply the outcome of a successful siege: the defeated castle becomes a vassal of the conqueror.
 * - Conquered by its own overlord again: unchanged.
 * - Conquered by its own lord's side (the castle's lord or an ally of that lord): liberated.
 * - Otherwise: vassalOf becomes the conqueror's main town (switching if it had another overlord).
 * If the conquered castle was itself an overlord, its vassals are released.
 */
export function applyVassalConquest(s: GameState, town: Town, conqueror: string, now: number): VassalChange {
  const prev = overlordOf(s, town);
  // The player's own main city can never become a vassal: a lost siege only sacks it.
  const playerMain = mainTownOf(s, 'player');
  if (playerMain && town.id === playerMain.id) {
    if (town.vassalOf) { delete town.vassalOf; delete town.vassalSince; delete town.tributeAt; }
    return { kind: 'none', prevOverlord: undefined, overlord: undefined };
  }
  const winner = mainTownOf(s, conqueror);
  if (!winner) return { kind: 'none', prevOverlord: prev, overlord: prev };
  if (winner.id === town.id) {
    // The castle's own lord won it back: it is liberated from any overlord.
    for (const sub of vassalsOfTown(s, town.id)) { delete sub.vassalOf; delete sub.vassalSince; }
    if (prev) {
      delete town.vassalOf; delete town.vassalSince;
      sendGuardsHome(s, town, now);
      return { kind: 'liberated', prevOverlord: prev, overlord: undefined };
    }
    return { kind: 'none', prevOverlord: undefined, overlord: undefined };
  }
  // The conquered castle can no longer hold vassals of its own.
  for (const sub of vassalsOfTown(s, town.id)) { delete sub.vassalOf; delete sub.vassalSince; }
  const townKey = allianceKeyOf(s, town.owner);
  const winKey = allianceKeyOf(s, conqueror);
  const sameSide = town.owner === conqueror || (!!townKey && townKey === winKey);
  if (sameSide) {
    if (prev) {
      delete town.vassalOf; delete town.vassalSince;
      sendGuardsHome(s, town, now);
      return { kind: 'liberated', prevOverlord: prev, overlord: undefined };
    }
    return { kind: 'none', prevOverlord: undefined, overlord: undefined };
  }
  if (prev && prev.id === winner.id) return { kind: 'none', prevOverlord: prev, overlord: prev };
  town.vassalOf = winner.id;
  town.vassalSince = now;
  town.tributeAt = now;
  sendGuardsHome(s, town, now);
  return { kind: prev ? 'transferred' : 'vassalized', prevOverlord: prev, overlord: winner };
}

/** Send stationed vassal guards home when vassalage changes. */
export function sendGuardsHome(s: GameState, t: Town, now: number) {
  for (const g of t.vassalGuard ?? []) {
    const home = mainTownOf(s, g.owner);
    if (!home) continue;
    const back: Troops = {};
    for (const u of UNIT_IDS) if (g.troops[u]) back[u] = g.troops[u];
    if (!UNIT_IDS.some((u) => (back[u] ?? 0) > 0)) continue;
    s.marches.push({
      id: 'x' + (s.nextId++).toString(36), owner: g.owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
      sx: t.x, sy: t.y, tx: home.x, ty: home.y, departAt: now, arriveAt: now + 2 * 60_000, troops: back, heroId: null,
      cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: 'Vassal guard returning',
    });
  }
  t.vassalGuard = [];
}

/** Station troops from `owner` at a vassal outpost. */
export function stationVassalGuard(_s: GameState, owner: string, t: Town, troops: Troops) {
  t.vassalGuard ??= [];
  const ex = t.vassalGuard.find((g) => g.owner === owner);
  if (ex) { for (const u of UNIT_IDS) if (troops[u]) ex.troops[u] = (ex.troops[u] ?? 0) + troops[u]!; }
  else t.vassalGuard.push({ owner, troops: { ...troops } });
}

/** Recall `owner`'s guard from a vassal. */
export function recallVassalGuard(s: GameState, owner: string, townId: string, now: number): string | null {
  const t = townByIdV(s, townId);
  if (!t) return 'Castle not found.';
  const g = t.vassalGuard?.find((x) => x.owner === owner);
  if (!g) return 'You have no troops stationed here.';
  const home = mainTownOf(s, owner);
  if (!home) return 'Castle not found.';
  t.vassalGuard = t.vassalGuard!.filter((x) => x !== g);
  s.marches.push({
    id: 'x' + (s.nextId++).toString(36), owner, kind: 'reinforce', phase: 'returning', fromTownId: home.id, targetId: home.id, targetType: 'town',
    sx: t.x, sy: t.y, tx: home.x, ty: home.y, departAt: now, arriveAt: now + 2 * 60_000, troops: { ...g.troops }, heroId: null,
    cargo: { food: 0, wood: 0, stone: 0, gold: 0 }, gatherStartAt: null, gatherDoneAt: null, label: 'Vassal guard returning',
  });
  return null;
}

/** Vassals of `owner` that can be used for forward staging and sit in a zone the owner can reach. */
export function stagingVassals(s: GameState, owner: string): Town[] {
  const home = mainTownOf(s, owner);
  if (!home) return [];
  const reach = reachableZones(s, owner, zoneAt(home.x, home.y));
  return vassalsOfOwner(s, owner).filter((v) => reach.has(zoneAt(v.x, v.y)));
}

/** True when (x, y) is within staging radius of one of `owner`'s vassal outposts. */
export function nearOwnVassal(s: GameState, owner: string, x: number, y: number): boolean {
  return vassalsOfOwner(s, owner).some((v) => Math.hypot(v.x - x, v.y - y) <= VASSAL_STAGING_RADIUS);
}

/** Convert legacy player-conquered castles (owner switched to 'player') into vassal outposts. */
export function migrateVassals(s: GameState): boolean {
  const main = s.towns.find((t) => t.id === 'town_player') ?? s.towns.find((t) => t.owner === 'player');
  // The player's own main city is immune to vassalage: clear any stale link (runs on every load).
  let cleared = false;
  if (main && (main.vassalOf || main.vassalSince !== undefined || main.tributeAt !== undefined)) {
    delete main.vassalOf; delete main.vassalSince; delete main.tributeAt;
    if (main.vassalGuard?.length) sendGuardsHome(s, main, s.lastTick);
    cleared = true;
  }
  if (s.vassalV1) return cleared;
  for (const t of s.towns) {
    if (t.owner === 'player' && main && t !== main) {
      const botId = t.id.startsWith('town_') ? t.id.slice(5) : '';
      if (botId && s.bots.some((b) => b.id === botId)) t.owner = botId;
      t.vassalOf = main.id;
      t.vassalSince = s.lastTick;
      t.name = t.name.replace(/ \(Conquered\)$/, '');
    }
    if (t.vassalOf && !s.towns.some((o) => o.id === t.vassalOf)) delete t.vassalOf;
  }
  s.vassalV1 = true;
  return true;
}
