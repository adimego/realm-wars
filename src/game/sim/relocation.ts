import { botRoutineStatus, botInactive } from './botRoutine';
import { sortReports } from './reports';
import { activeJoinMove, consumeAllianceMove, joinMoveAlliance } from './allianceJoinMove';
// Castle Relocation & Forward Staging.
// Free (no items, no paywall): move your castle to an open spot in your current zone, or into a higher zone
// your alliance has opened by holding the connecting gates. A 4 game-hour cooldown applies.
import type { BotMind, GameState, Town } from './types';
import {
  MAP_W, MAP_H, MAP_EDGE_MARGIN, MAP_SPACING, castleSpritesOverlap, footprintOnBlocked, footprintInWater, inStreamWater, isWaterAt, inBarrierCorridor,
  type MapPlaceKind,
} from '../config/world';
import { STANDARD_SPEED } from '../config/world';
import {
  zoneAt, zoneLabel, zoneById, reachableZones, crossZoneBlock, gatesOf, towersOf, openSpotNear, zoneBounds, tooCloseToGate,
} from './kingdom';
import { landmarksOf } from './landmarks';
import {
  territoryGapTo, activeBreaches, allianceTerritory, inConnectedTerritory, freeBreachAt, connectedStructures, radiusOf,
  TERRITORY_RELOCATE_COOLDOWN_GAME_MIN, rivalTerritoryReason, connectedTerritoryNodes,
} from './territory';
import { allianceKeyOf } from './kingdom';
import { nearOwnVassal, vassalsOfOwner } from './vassals';
import { noteChapterEvent } from './chapters';
import {
  relocationCastleBounds, relocationNodeBounds, relocationMonsterBounds, relocationBoundsBlock,
  type RelocationBounds,
} from './relocationClearance';

const MIN = 60_000;
/** Relocation cooldown in game minutes (4 game hours = 12 real minutes at Standard speed). */
export const RELOCATION_COOLDOWN_GAME_MIN = 240;

export function relocationCooldownMs(s: GameState): number {
  return (RELOCATION_COOLDOWN_GAME_MIN / Math.max(1, s.speed || STANDARD_SPEED)) * MIN;
}

/** Milliseconds until `owner` may relocate again (0 = ready). */
export function relocationCooldownLeft(s: GameState, owner: string, now: number): number {
  const t = s.towns.find((x) => x.owner === owner);
  if (!t || typeof t.lastRelocatedAt !== 'number') return 0;
  return Math.max(0, t.lastRelocatedAt + relocationCooldownMs(s) - now);
}

function fmtLeft(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60;
  if (h > 0) return h + 'h ' + m + 'm';
  if (m > 0) return m + 'm ' + sec + 's';
  return sec + 's';
}

/** Why `owner` cannot relocate right now regardless of destination, or null if relocation is available. */
export function relocationBlockReason(s: GameState, owner: string, now: number): string | null {
  const t = s.towns.find((x) => x.owner === owner);
  if (!t) return 'Castle not found.';
  const st = relocationStateBlock(s, owner, now);
  if (st) return st;
  if (activeJoinMove(s, owner, now) && hasAllianceTerritory(s, owner)) return null;
  // Territory relocation has a shorter cooldown, and a fresh gate breach allows a free jump.
  if (hasAllianceTerritory(s, owner) || vassalsOfOwner(s, owner).length > 0 || activeBreachFor(s, owner, now)) return cooldownBlock(s, owner, now, true) && !activeBreachFor(s, owner, now) ? cooldownBlock(s, owner, now, true) : null;
  return cooldownBlock(s, owner, now, false);
}

function cooldownBlock(s: GameState, owner: string, now: number, territoryRate: boolean): string | null {
  const t = s.towns.find((x) => x.owner === owner);
  if (!t || typeof t.lastRelocatedAt !== 'number') return null;
  const full = relocationCooldownMs(s);
  const need = territoryRate ? Math.min(full, (TERRITORY_RELOCATE_COOLDOWN_GAME_MIN / Math.max(1, s.speed || STANDARD_SPEED)) * MIN) : full;
  const left = Math.max(0, t.lastRelocatedAt + need - now);
  return left > 0 ? 'Relocation cooldown: ready in ' + fmtLeft(left) + '.' : null;
}

function activeBreachFor(s: GameState, owner: string, now: number): boolean {
  const key = allianceKeyOf(s, owner);
  return !!key && activeBreaches(s, key, now).length > 0;
}

/** True when the owner's alliance has connected territory to relocate into. */
export function hasAllianceTerritory(s: GameState, owner: string): boolean {
  const key = allianceKeyOf(s, owner);
  return !!key && connectedStructures(s, key).length > 0;
}

function relocationStateBlock(s: GameState, owner: string, _now: number): string | null {
  const t = s.towns.find((x) => x.owner === owner);
  if (!t) return 'Castle not found.';
  const out = s.marches.filter((m) => m.owner === owner);
  if (out.length) {
    const gathering = out.some((m) => m.phase === 'gathering');
    return gathering && out.every((m) => m.phase === 'gathering')
      ? 'Your gatherers are still out — recall them or wait for them to return before relocating.'
      : 'Your armies are still in the field — recall them or wait for them to return before relocating.';
  }
  if (owner === 'player' && s.alliance?.rallies?.some((r) => r.phase === 'prep')) return 'A rally is gathering at your castle — wait for it to depart and return.';
  // Allied contingents riding to join a rally at the player's castle.
  if (owner === 'player' && s.marches.some((m) => m.allianceRole === 'rallyJoin' && m.phase !== 'returning')) return 'Allies are riding to join your rally — wait for the rally to finish.';
  return null;
}

export type RelocateCheck = { ok: true; zone: number } | { ok: false; reason: string };

interface Occ { x: number; y: number; kind: MapPlaceKind; what: string; bounds?: () => RelocationBounds }

function occupantsExcept(s: GameState, townId: string): Occ[] {
  const out: Occ[] = [];
  for (const t of s.towns) if (t.id !== townId) out.push({ x: t.x, y: t.y, kind: 'castle', what: 'another castle' });
  for (const n of s.nodes) if (n.respawnAt === null) out.push({ x: n.x, y: n.y, kind: 'other', what: 'a resource node', bounds: () => relocationNodeBounds(n) });
  for (const m of s.monsters) if (m.alive) out.push({ x: m.x, y: m.y, kind: 'other', what: 'a monster', bounds: () => relocationMonsterBounds(m) });
  for (const l of landmarksOf(s)) out.push({ x: l.x, y: l.y, kind: 'other', what: 'a landmark' });
  for (const g of gatesOf(s)) out.push({ x: g.x, y: g.y, kind: 'other', what: 'a gate' });
  for (const t of towersOf(s)) out.push({ x: t.x, y: t.y, kind: 'other', what: 'a Watch-Tower' });
  for (const d of s.trade?.docks ?? []) out.push({ x: d.x, y: d.y, kind: 'other', what: 'a Dock' });
  return out;
}

/** Terrain-only reason a castle cannot stand at (x, y), or null. */
export function relocationTerrainReason(x: number, y: number): string | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 'Pick a spot on the map.';
  const e = MAP_EDGE_MARGIN.castle;
  if (x < e || y < e || x > MAP_W - e || y > MAP_H - e) return 'Too close to the edge of the kingdom.';
  if (isWaterAt(x, y) || inStreamWater(x, y) || footprintInWater(x, y, 'castle')) return 'Castles cannot be placed in water.';
  if (tooCloseToGate(x, y, 'castle')) return 'Too close to a Mountain Pass Gate. Move a bit further away.';
  if (footprintOnBlocked(x, y, 'castle')) {
    if (inBarrierCorridor(x, y)) return 'That spot is on a zone barrier or the regal walls.';
    return 'That spot is blocked by terrain, a barrier, or the Grand Palace plaza.';
  }
  return null;
}

/** Whether relocating to this exact spot uses the once-per-join alliance move. */
export function usesJoinMove(s: GameState, owner: string, x: number, y: number, now: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !activeJoinMove(s, owner, now)) return false;
  const key = allianceKeyOf(s, owner);
  return !!key && inConnectedTerritory(s, key, x, y) && inConnectedTerritory(s, key, Math.round(x), Math.round(y));
}

/** Full validation for relocating `owner`'s castle to (x, y). */
export function canRelocateTo(s: GameState, owner: string, x: number, y: number, now: number): RelocateCheck {
  const stateWhy = relocationStateBlock(s, owner, now);
  if (stateWhy) return { ok: false, reason: stateWhy };
  const t = s.towns.find((o) => o.owner === owner)!;
  const terr = relocationTerrainReason(x, y);
  if (terr) return { ok: false, reason: terr };
  const key = allianceKeyOf(s, owner);
  // Forward staging: spots within staging radius of one of your vassal outposts use the shorter territory cooldown.
  const inTerritory = (!!key && !!allianceTerritory(s, key) && inConnectedTerritory(s, key, x, y)) || nearOwnVassal(s, owner, x, y);
  const freeJump = !!freeBreachAt(s, owner, x, y, now);
  const joinMove = usesJoinMove(s, owner, x, y, now);
  if (!freeJump && !joinMove) {
    const cd = cooldownBlock(s, owner, now, inTerritory);
    if (cd) return { ok: false, reason: cd };
  }
  const zone = zoneAt(x, y);
  if (s.kingdom) {
    const from = zoneAt(t.x, t.y);
    if (!joinMove && zone !== from && !reachableZones(s, owner, from).has(zone)) {
      const blk = crossZoneBlock(s, owner, x, y);
      return { ok: false, reason: blk ? blk.message.replace('closed to your troops', 'closed to your castle') : zoneLabel(zone) + ' is closed: your alliance must hold the connecting gate.' };
    }
  }
  if (Math.hypot(t.x - x, t.y - y) < 40) return { ok: false, reason: 'Your castle already stands here.' };
  const castleBounds = relocationCastleBounds(s, t);
  for (const o of occupantsExcept(s, t.id)) {
    if (o.bounds) {
      if (Math.abs(o.x - x) > MAP_SPACING.castleOther + 1 || Math.abs(o.y - y) > MAP_SPACING.castleOther + 1) continue;
      const bounds = o.bounds();
      if (relocationBoundsBlock(castleBounds, x, y, bounds, o.x, o.y) ||
          relocationBoundsBlock(castleBounds, Math.round(x), Math.round(y), bounds, o.x, o.y)) {
        return { ok: false, reason: 'Too close to ' + o.what + ' — pick a spot beside it.' };
      }
      continue;
    }
    if (o.kind === 'castle') {
      // Castles may stand close, but their sprites (plus a small margin) must not overlap.
      // Check the rounded destination too: that is where the castle will actually stand after saving.
      if (castleSpritesOverlap(o.x, o.y, x, y) || castleSpritesOverlap(o.x, o.y, Math.round(x), Math.round(y))) {
        return { ok: false, reason: 'Too close to ' + o.what + ' — the castles would overlap. Pick a spot beside it.' };
      }
      continue;
    }
    const need = MAP_SPACING.castleOther;
    if (Math.hypot(o.x - x, o.y - y) < need) {
      return { ok: false, reason: 'Too close to ' + o.what + ' — pick a more open spot.' };
    }
  }
  const rival = rivalTerritoryReason(s, key ?? '', x, y);
  if (rival) return { ok: false, reason: 'You cannot relocate into rival alliance territory.' };
  return { ok: true, zone };
}

/** Zones `owner` may relocate into right now (current zone first), ignoring cooldowns. */
export function relocationZones(s: GameState, owner: string): number[] {
  const t = s.towns.find((o) => o.owner === owner);
  if (!t) return [];
  const from = zoneAt(t.x, t.y);
  if (!s.kingdom) return [from];
  const zones = [...reachableZones(s, owner, from)];
  const key = allianceKeyOf(s, owner);
  if (key && activeJoinMove(s, owner, s.lastTick)) {
    for (const st of connectedTerritoryNodes(s, key)) if (!zones.includes(st.zone)) zones.push(st.zone);
  }
  return zones;
}

function retargetMarches(s: GameState, t: Town, ox: number, oy: number) {
  for (const m of s.marches) {
    if (m.targetId === t.id && m.phase !== 'returning') {
      if (s.multiplayer && m.kind === 'scout' && m.targetType === 'town') {
        if (m.tx !== t.x || m.ty !== t.y) m.scoutTargetMoved = true;
      } else { m.tx = t.x; m.ty = t.y; }
    }
    if (m.phase === 'returning' && m.fromTownId === t.id && m.tx === ox && m.ty === oy) { m.tx = t.x; m.ty = t.y; }
  }
}

export function relocateTown(s: GameState, owner: string, x: number, y: number, now: number, requireJoinMove = false): { ok: true } | { ok: false; reason: string } {
  const joinMove = usesJoinMove(s, owner, x, y, now);
  if (requireJoinMove && !joinMove) return { ok: false, reason: activeJoinMove(s, owner, now)
    ? 'Choose an open spot inside your alliance’s connected territory to use your free alliance move.'
    : 'Your free alliance move is no longer available.' };
  const chk = canRelocateTo(s, owner, x, y, now);
  if (!chk.ok) return chk;
  const t = s.towns.find((o) => o.owner === owner)!;
  const ox = t.x, oy = t.y;
  const fromZone = zoneAt(ox, oy);
  t.x = Math.round(x); t.y = Math.round(y);
  if (joinMove) consumeAllianceMove(t);
  else t.lastRelocatedAt = now;
  if (owner === 'player') noteChapterEvent(s, 'relocations');
  retargetMarches(s, t, ox, oy);
  const freeJump = !!freeBreachAt(s, owner, x, y, now);
  if (freeJump && !joinMove) t.lastRelocatedAt = undefined;
  if (owner === 'player') {
    const key = allianceKeyOf(s, owner);
    const inTerr = !!key && inConnectedTerritory(s, key, x, y);
    s.reports.unshift({
      id: 'r' + (s.nextId++).toString(36), at: now, kind: 'info', title: 'Castle relocated',
      lines: ['Your castle moved from ' + zoneLabel(fromZone) + ' to ' + zoneLabel(chk.zone) + '.',
        joinMove ? 'You used your free alliance move into your alliance’s connected territory. It did not start a relocation cooldown.' : freeJump ? 'Free foothold jump after capturing the gate — no cooldown.' : inTerr ? 'Relocation is free; inside alliance territory the next relocation is available after a 2 game-hour cooldown.' : 'Relocation is free; the next relocation is available after a 4 game-hour cooldown.'],
    });
    if (s.reports.length > 200) { sortReports(s.reports); s.reports.length = 200; }
  }
  return { ok: true };
}

const RING_RANK = { outer: 0, middle: 1, center: 2 } as const;

/** Higher-tier zones a bot's alliance has opened that the bot could stage forward into. */
export function forwardZonesFor(s: GameState, owner: string): number[] {
  const t = s.towns.find((o) => o.owner === owner);
  if (!t || !s.kingdom) return [];
  const from = zoneAt(t.x, t.y);
  const rank = RING_RANK[zoneById(from).ring];
  return [...reachableZones(s, owner, from)].filter((z) => z !== from && RING_RANK[zoneById(z).ring] > rank)
    .sort((a, b) => RING_RANK[zoneById(b).ring] - RING_RANK[zoneById(a).ring]);
}

/** Find a valid open relocation spot for `owner` in `zone`, or null. */
export function findRelocationSpot(s: GameState, owner: string, zone: number, now: number, rng: () => number): { x: number; y: number } | null {
  const b = zoneBounds(zone);
  for (let i = 0; i < 40; i++) {
    const px = b.x0 + 200 + rng() * (b.x1 - b.x0 - 400), py = b.y0 + 200 + rng() * (b.y1 - b.y0 - 400);
    const spot = openSpotNear(s, px, py, 'castle', zone);
    if (zoneAt(spot.x, spot.y) !== zone) continue;
    if (canRelocateTo(s, owner, spot.x, spot.y, now).ok) return spot;
  }
  return null;
}

export const BOT_FORWARD_STAGE_CHANCE = 0.12;

/**
 * AI Forward Staging: an awake bot whose alliance opened a higher-tier zone sometimes moves its castle
 * forward into a valid open spot there, under exactly the same rules and cooldown as the player.
 */
/** A castle within this distance of its alliance's territory edge counts as next to it. */
export const BOT_NEAR_ALLIANCE_GAP = 200;

export function nearAllianceTerritory(s: GameState, owner: string): boolean {
  const t = s.towns.find((x) => x.owner === owner);
  const key = allianceKeyOf(s, owner);
  if (!t || !key) return false;
  if (inConnectedTerritory(s, key, t.x, t.y)) return true;
  return territoryGapTo(s, key, t.x, t.y) <= BOT_NEAR_ALLIANCE_GAP;
}

function starterBotDelay(owner: string, alliance: string): number {
  let h = 2166136261;
  const text = owner + '|' + alliance;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // Between 20 minutes and 8 hours, different for each lord.
  return Math.round((20 + ((h >>> 0) / 4294967296) * 460) * MIN);
}

/** Awake allied lords settle in their alliance territory after a varied delay. */
function botConsiderJoinMove(s: GameState, owner: string, now: number, rng: () => number): boolean {
  const m = activeJoinMove(s, owner, now);
  if (!m) return false;
  const bot = s.bots.find((b) => b.id === owner);
  if (!bot) return false;
  const t = s.towns.find((x) => x.owner === owner);
  const key = allianceKeyOf(s, owner);
  if (!t || !key) return false;
  let h = 0;
  for (const c of owner) h = (h * 31 + c.charCodeAt(0)) % 1009;
  const mem = bot as BotMind & { joinMoveCheckAt?: number };

  if (m.starter && t.starterAllianceMove) {
    const starter = t.starterAllianceMove;
    const alliance = joinMoveAlliance(s, owner)!;
    if (!connectedTerritoryNodes(s, key).length) return false;
    if (starter.botAlliance !== alliance || starter.botMoveAt === undefined) {
      starter.botAlliance = alliance;
      starter.botMoveAt = now + starterBotDelay(owner, alliance);
      return false;
    }
    if (now < starter.botMoveAt) return false;
    const d = new Date(now);
    const hour = d.getHours() + d.getMinutes() / 60;
    const asleep = bot.routine ? botRoutineStatus(bot, now) !== 'free' : (bot.sleepStart <= bot.sleepEnd ? hour >= bot.sleepStart && hour < bot.sleepEnd : hour >= bot.sleepStart || hour < bot.sleepEnd);
    if (asleep) return false;
    if ((mem.joinMoveCheckAt ?? 0) > now && (mem.joinMoveCheckAt ?? 0) - now <= 60 * MIN) return false;
    if (nearAllianceTerritory(s, owner)) {
      // Save the starting move. Recheck much later in case the alliance's territory changes.
      mem.joinMoveCheckAt = now + (30 + rng() * 30) * MIN;
      return false;
    }
    mem.joinMoveCheckAt = now + (10 + rng() * 20) * MIN;
  } else {
    const delay = (2 + (h % 11)) * MIN;
    if (now < m.grantedAt + delay) return false;
    if ((mem.joinMoveCheckAt ?? 0) > now && (mem.joinMoveCheckAt ?? 0) <= m.expiresAt) return false;
    mem.joinMoveCheckAt = now + (3 + rng() * 5) * MIN;
    if (inConnectedTerritory(s, key, t.x, t.y) || h % 7 === 0) {
      // Already among allies, or content to stay where they are.
      if (t.allianceJoinMove) t.allianceJoinMove.available = false;
      return false;
    }
  }
  if (relocationStateBlock(s, owner, now)) return false;
  const nodes = connectedTerritoryNodes(s, key);
  if (!nodes.length) return false;
  const start = Math.floor(rng() * nodes.length);
  for (let j = 0; j < Math.min(nodes.length, 6); j++) {
    const post = nodes[(start + j) % nodes.length];
    for (let i = 0; i < 5; i++) {
      const ang = rng() * Math.PI * 2, r = 180 + rng() * Math.max(80, radiusOf(post) - 220);
      const x = Math.round(post.x + Math.cos(ang) * r), y = Math.round(post.y + Math.sin(ang) * r);
      const check = s.multiplayer ? !tooCloseToGate(x, y, 'castle', 342) : true;
      if (check && usesJoinMove(s, owner, x, y, now) && canRelocateTo(s, owner, x, y, now).ok) {
        return relocateTown(s, owner, x, y, now, true).ok;
      }
    }
  }
  return false;
}

/** Other automated relocations must not spend a saved starting move or skip its waiting period. */
function botRelocateOtherwise(s: GameState, owner: string, x: number, y: number, now: number): boolean {
  const t = s.towns.find((o) => o.owner === owner);
  if (t?.starterAllianceMove?.available && usesJoinMove(s, owner, x, y, now)) return false;
  return relocateTown(s, owner, x, y, now).ok;
}

export function botConsiderRelocation(s: GameState, owner: string, now: number, rng: () => number): boolean {
  if (!s.kingdom) return false;
  if (botInactive(s.bots.find((b) => b.id === owner), now)) return false;
  const lastMove = s.bots.find((b) => b.id === owner)?.moveMemory?.lastAt;
  if (lastMove !== undefined && now - lastMove < 12 * 60 * MIN) return false;
  if (botConsiderJoinMove(s, owner, now, rng)) return true;
  if (relocationBlockReason(s, owner, now)) return false;
  let zones = forwardZonesFor(s, owner);
  const key = allianceKeyOf(s, owner);
  const territorial = !!key && !!allianceTerritory(s, key);
  if (!zones.length) return botConsiderLocalRelocation(s, owner, now, rng, key, territorial);
  if (territorial) {
    // Synced staging: only move forward into zones where the alliance already has connected territory.
    zones = zones.filter((z) => connectedStructures(s, key!).some((st) => st.zone === z));
    if (!zones.length) return false;
  }
  if (rng() >= BOT_FORWARD_STAGE_CHANCE) return false;
  for (const z of zones) {
    const spot = territorial ? findTerritorySpot(s, owner, z, key!, now, rng) : findRelocationSpot(s, owner, z, now, rng);
    if (spot) return botRelocateOtherwise(s, owner, spot.x, spot.y, now);
  }
  return false;
}

/**
 * Rare local move: an awake bot whose castle sits outside its alliance's connected territory sometimes moves
 * inside it, or (without territory) toward a cluster of resource nodes in its own zone. Same rules and cooldowns
 * as the player, plus its own long cooldown so bots rarely relocate.
 */
function botConsiderLocalRelocation(s: GameState, owner: string, now: number, rng: () => number, key: string | null, territorial: boolean): boolean {
  const t = s.towns.find((o) => o.owner === owner);
  if (!t) return false;
  // Keep the timer in the bot's mind, which is redacted from player views.
  const bot = s.bots.find((b) => b.id === owner);
  if (!bot) return false;
  const mem = bot as BotMind & { relocCheckAt?: number };
  if ((mem.relocCheckAt ?? 0) > now) return false;
  const first = mem.relocCheckAt === undefined;
  mem.relocCheckAt = now + (10 + rng() * 14) * 60 * MIN;
  // Settle in first: spread the first local move over time instead of every bot searching at once.
  if (first) return false;
  if (rng() >= 0.35) return false;
  if (typeof t.lastRelocatedAt === 'number' && now - t.lastRelocatedAt < 20 * 60 * MIN) return false;
  const zone = zoneAt(t.x, t.y);
  if (territorial && key) {
    if (inConnectedTerritory(s, key, t.x, t.y)) return false;
    const spot = findTerritorySpot(s, owner, zone, key, now, rng);
    if (!spot) return false;
    return botRelocateOtherwise(s, owner, spot.x, spot.y, now);
  }
  const nodes = s.nodes.filter((n) => n.respawnAt === null && zoneAt(n.x, n.y) === zone);
  if (nodes.length < 3) return false;
  const near = (x: number, y: number) => {
    let n = 0;
    for (const o of nodes) {
      const dx = o.x - x, dy = o.y - y;
      if (dx * dx + dy * dy < 700 * 700) n++;
    }
    return n;
  };
  const here = near(t.x, t.y);
  if (here >= 3) return false;
  let best: { x: number; y: number } | null = null, bn = here + 1;
  for (let i = 0; i < 4; i++) {
    const c = nodes[Math.floor(rng() * nodes.length)];
    const px = c.x + (rng() - 0.5) * 300, py = c.y + (rng() - 0.5) * 300;
    const spot = nearbyRelocationSpot(s, owner, px, py, zone, now, (x, y) => near(x, y) > bn);
    if (!spot) continue;
    bn = near(spot.x, spot.y);
    best = spot;
  }
  return best ? botRelocateOtherwise(s, owner, best.x, best.y, now) : false;
}

// A destination itself and a few nearby offsets. Local bot moves use the same spacing as player relocation.
const LOCAL_RELOCATION_OFFSETS: { x: number; y: number }[] = [{ x: 0, y: 0 }];
for (const radius of [80, 160, 240]) {
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    LOCAL_RELOCATION_OFFSETS.push({ x: Math.round(Math.cos(a) * radius), y: Math.round(Math.sin(a) * radius) });
  }
}

function nearbyRelocationSpot(s: GameState, owner: string, px: number, py: number, zone: number, now: number, accept: (x: number, y: number) => boolean): { x: number; y: number } | null {
  for (const o of LOCAL_RELOCATION_OFFSETS) {
    const x = Math.round(px + o.x), y = Math.round(py + o.y);
    if (!accept(x, y) || zoneAt(x, y) !== zone) continue;
    if (canRelocateTo(s, owner, x, y, now).ok) return { x, y };
  }
  return null;
}

/** Open land inside the alliance's connected territory in zone, preferring spots near its structures. */
function findTerritorySpot(s: GameState, owner: string, zone: number, key: string, now: number, rng: () => number): { x: number; y: number } | null {
  const posts = connectedStructures(s, key).filter((st) => st.zone === zone);
  // Check a bounded set of posts so a large alliance does not stall a tick when no spot is free.
  for (const post of posts.slice(0, 4)) {
    for (let i = 0; i < 6; i++) {
      const ang = rng() * Math.PI * 2, r = 220 + rng() * Math.max(60, radiusOf(post) - 260);
      const px = post.x + Math.cos(ang) * r, py = post.y + Math.sin(ang) * r;
      if (zoneAt(px, py) !== zone) continue;
      const spot = nearbyRelocationSpot(s, owner, px, py, zone, now, (x, y) => inConnectedTerritory(s, key, x, y));
      if (spot) return spot;
    }
  }
  return null;
}
