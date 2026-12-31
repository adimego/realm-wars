// Alliance ownership of captured Shrines, Sanctums, the Grand Palace, Docks, gates and Palace Watch-Towers.
// `owner` stays the lord who captured the structure (their troops garrison it and return to their castle), while
// `allianceHolder` records the alliance the capture attached to. The structure stays with that alliance even if the
// capturer later leaves it. Pure TypeScript; must not import engine.ts.
import type { GameState } from './types';
import { allianceKeyOf, setHoldingResolver } from './kingdom';
import { humanAllianceWorld, isAllianceKey, publicHumanAlliances, type PublicHumanAlliance } from './humanAlliances';

export interface AllianceHolding {
  owner: string | null;
  /** Stable key of the alliance (or solo lord) the capture attached to. Absent on saves from before this rule. */
  allianceHolder?: string | null;
}

function humanAlliancesOf(s: GameState): PublicHumanAlliance[] {
  const w = humanAllianceWorld(s);
  if (w) return publicHumanAlliances(w as Parameters<typeof publicHumanAlliances>[0]);
  return s.mpAlliances ?? [];
}

/** Stable owner key of the bound Multiplayer lord ('player' -> 'mp:<id>'), or the id unchanged. */
function stableLord(s: GameState, lord: string): string {
  if (lord !== 'player' || !s.multiplayer) return lord;
  const w = humanAllianceWorld(s);
  if (w?.bound && w.players[w.bound]) return w.players[w.bound].ownerKey;
  return lord;
}

/** The shared Multiplayer alliance the viewing lord belongs to, if any. */
function viewerAllianceId(s: GameState): string | null {
  if (!s.multiplayer) return null;
  const w = humanAllianceWorld(s);
  if (w) {
    const rec = w.bound ? w.players[w.bound] : undefined;
    if (!rec?.allianceId) return null;
    return w.alliances.some((a) => a.id === rec.allianceId && a.members.includes(w.bound!)) ? rec.allianceId : null;
  }
  return s.mpAllianceId ?? null;
}

/**
 * Stable key of the alliance a lord belongs to, independent of which lord is bound as 'player'.
 * A bot recruited into a human alliance belongs to that human alliance even if an AI alliance still lists it.
 * A lord without an alliance is keyed by their own stable id (their one-lord holding).
 */
export function stableAllianceOfLord(s: GameState, lord: string): string {
  if (!s.multiplayer) {
    if (lord === 'player' || s.alliance?.members.includes(lord)) return s.alliance?.founded ? 'player' : lord;
    const ai = s.kingdom?.aiAlliances.find((a) => a.members.includes(lord));
    return ai?.id ?? lord;
  }
  const id = stableLord(s, lord);
  const humans = humanAlliancesOf(s);
  for (const al of humans) if (al.members.includes(id)) return al.id;
  // On a client projection the viewer's own id is 'player' and is not listed; their alliance id is mpAllianceId.
  if (lord === 'player' && !humanAllianceWorld(s) && s.mpAllianceId) return s.mpAllianceId;
  if (lord !== 'player' && !lord.startsWith('mp:') && s.alliance?.founded && s.alliance.members.includes(lord)) {
    const mine = viewerAllianceId(s);
    if (mine) return mine;
  }
  const ai = s.kingdom?.aiAlliances.find((a) => a.members.includes(id) || a.members.includes(lord));
  return ai?.id ?? id;
}

function allianceExists(s: GameState, key: string): boolean {
  if (key === 'player') return !!s.alliance?.founded;
  if (s.kingdom?.aiAlliances.some((a) => a.id === key)) return true;
  if (key.startsWith('mpa_')) return humanAlliancesOf(s).some((a) => a.id === key);
  return false;
}

/** Convert a stable key into the current point of view ('player' for the viewing lord's alliance or own holding). */
function toView(s: GameState, key: string): string {
  if (!s.multiplayer) return key;
  if (key.startsWith('mpa_')) return viewerAllianceId(s) === key ? 'player' : key;
  if (key.startsWith('ai_org_')) return key;
  return stableLord(s, 'player') === key ? 'player' : key;
}

/** Record which alliance a fresh capture attaches to. Call right after `owner` is set to the capturer. */
export function attachHoldingToAlliance(s: GameState, h: AllianceHolding, capturer: string): void {
  h.allianceHolder = stableAllianceOfLord(s, capturer);
}

/**
 * Keep stored holders current: fill missing ones from the capturer, attach a solo lord's personal holding to an
 * alliance they later join or found, and release holdings of alliances that no longer exist back to the capturer.
 */
export function syncHoldingAlliance(s: GameState, h: AllianceHolding): void {
  if (h.owner === null) { if (h.allianceHolder != null) h.allianceHolder = null; return; }
  const stored = h.allianceHolder;
  if (stored == null) { h.allianceHolder = stableAllianceOfLord(s, h.owner); return; }
  // Held by an alliance that still exists: stays with that alliance, whoever captured it.
  if (stored !== 'player' && allianceExists(s, stored)) return;
  if (stored === 'player' && !s.multiplayer) return;
  // Personal holding of a lord (possibly the bound lord, stored as 'player'), or an alliance that disbanded.
  const lord = stored.startsWith('mpa_') ? h.owner : stored;
  h.allianceHolder = stableAllianceOfLord(s, lord);
}

/** Alliance key (current point of view) that holds this structure, or null when neutral. */
export function holdingAllianceOf(s: GameState, h: AllianceHolding): string | null {
  if (h.owner === null) return null;
  const stored = h.allianceHolder;
  if (stored == null) return allianceKeyOf(s, h.owner);
  if (stored === 'player' && !s.multiplayer) return 'player';
  if (stored !== 'player' && allianceExists(s, stored)) return toView(s, stored);
  // Personal holding, or an alliance that has since disbanded: follow the lord it belongs to.
  const lord = stored.startsWith('mpa_') || stored === 'player' ? h.owner : stored;
  return toView(s, stableAllianceOfLord(s, lord));
}

/** True when `lord`'s alliance holds this structure. */
export function holdingHeldByAllyOf(s: GameState, h: AllianceHolding, lord: string): boolean {
  const k = holdingAllianceOf(s, h);
  return k !== null && k === allianceKeyOf(s, lord);
}

export function allHoldings(s: GameState): AllianceHolding[] {
  return [
    ...(s.landmarks ?? []),
    ...(s.kingdom?.gates ?? []),
    ...(s.kingdom?.towers ?? []),
    ...(s.trade?.docks ?? []),
  ] as AllianceHolding[];
}

/** Load migration and periodic sync. Safe to run repeatedly; never changes `owner`, garrisons or troops. */
export function migrateAllianceHoldings(s: GameState): number {
  let changed = 0;
  for (const h of allHoldings(s)) {
    const before = h.allianceHolder;
    syncHoldingAlliance(s, h);
    if (h.allianceHolder !== before) changed++;
  }
  return changed;
}

export { isAllianceKey };

setHoldingResolver(holdingAllianceOf);
