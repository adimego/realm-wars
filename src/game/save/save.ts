import { migrateBotRoutines, setHumanPresence } from '../sim/botRoutine';
import { migrateAllianceHoldings } from '../sim/allianceHoldings';
import { pruneSoloWarAlertsRead } from '../sim/allianceWarAlerts';
import { migrateWallDurability } from '../sim/wallDurability';
import { reconcileMarchRoutes } from '../sim/engine';
import type { GameState } from '../sim/types';
import { migrateStarterAllianceMoves } from '../sim/allianceJoinMove';
// Load through the engine so alliance hooks are initialised in the correct order.
import { ensureBotOffers, newGame, tick, sanitizeMapPlacement, migrateMonsterRoster, migrateResearchTree, migrateHuntProgress, ensureProgressiveApexBosses, migrateMonsterRoam, migrateHeroesGear, migrateLandmarks, migrateAlliances, migrateKingdom, topUpMapResources, migrateRoyal, migrateTrade, migrateOverhaul, bootstrapTerritory, migrateCastleSieges } from '../sim/engine';
import { seedAllianceTerritory, migrateTerritoryV2, migrateGateWatchposts } from '../sim/territory';
import { migrateTutorial } from '../sim/tutorial';
import { migrateCityBuildings } from '../sim/city';
import { dropRetiredEmbassyActions } from '../sim/legacyEmbassy';
import { migrateReportsSeen, sortReports } from '../sim/reports';
import { migrateTrainedScouts } from '../sim/trainedScouts';
import { normalizeExpeditionCooldowns } from '../sim/expeditions';
import { migrateSoloRankings, refreshRankings } from '../sim/rankings';

export const SAVE_KEY = 'realm-wars-save-v1';

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

export function serialize(s: GameState): string {
  return JSON.stringify(s);
}

export function deserialize(raw: string): GameState | null {
  try {
    const s = JSON.parse(raw) as GameState;
    if (!s || s.version !== 1 || !Array.isArray(s.towns) || !Array.isArray(s.bots)) return null;
    dropRetiredEmbassyActions(s, s.city, s.alliance);
    sortReports(s.reports);
    return s;
  } catch {
    return null;
  }
}

/** Load the save and catch up offline time up to `now`. Creates a new game if none exists. */
export function loadGame(storage: StorageLike, now: number): { state: GameState; offlineMs: number; fresh: boolean } {
  const raw = storage.getItem(SAVE_KEY);
  const s = raw ? deserialize(raw) : null;
  if (!s) { const fresh = newGame(now); migrateTrainedScouts(fresh); migrateSoloRankings(fresh); refreshRankings(fresh, fresh.lastTick); return { state: fresh, offlineMs: 0, fresh: true }; }
  migrateSoloRankings(s);
  // Saves made before the unread-report badge: existing reports count as already read.
  // Must run before the offline catch-up so reports that arrived while away show as new.
  migrateReportsSeen(s);
  // Saves made before trained scouts: give every city a small starting scout stock.
  migrateTrainedScouts(s);
  normalizeExpeditionCooldowns(s);
  // Saves made while individual castle sieges existed: send besieging armies home and clear siege state
  // before the offline catch-up, so no timed siege can complete.
  migrateCastleSieges(s);
  migrateWallDurability(s);
  // Saves made before the progression & economy overhaul: rescale stockpiles and map resources once.
  migrateOverhaul(s);
  // Only solo saves made before territory existed retain the old one-time starting territory.
  const legacyTerritory = !s.territory && !s.multiplayer;
  let seededLegacy = false;
  if (legacyTerritory && s.kingdom && s.alliance?.founded) {
    seedAllianceTerritory(s, 'player', s.lastTick);
    seededLegacy = true;
  }
  const offlineMs = Math.max(0, now - s.lastTick);
  migrateBotRoutines(s);
  if (!s.multiplayer) {
    const previous = s.botHumanPresence?.find((p) => p.owner === 'player');
    // The saved owner is absent while missed time is simulated. Preserve an earlier departure.
    const seen = previous && !previous.online ? previous.seenAt : s.lastTick;
    setHumanPresence(s, 'player', seen, false);
  }
  if (s.alliance) ensureBotOffers(s, s.lastTick);
  reconcileMarchRoutes(s, s.lastTick);
  tick(s, now);
  // Older saves may have castles/nodes/monsters in the river or stacked together.
  // Saves made before the tiered monster roster get the new monsters and Named Apex Bosses.
  migrateMonsterRoster(s);
  // Saves made before hunt-scaled spawning get a huntProgress estimated from their past hunts.
  migrateHuntProgress(s);
  // Bosses unlocked by progress but not yet on the map appear (existing bosses are never removed).
  ensureProgressiveApexBosses(s, now, false);
  migrateTutorial(s);
  // Saves made before the 8 extra city buildings get them at level 0.
  migrateCityBuildings(s);
  // Saves made before the 4-branch research tree keep their old Crop Rotation / Monster Tracking bonuses.
  migrateResearchTree(s);
  sanitizeMapPlacement(s);
  // Saves made before monster roaming: stagger first wanders 10-30 minutes from now.
  migrateMonsterRoam(s, now);
  // Saves made before hero skills, 6-slot gear and rival bot heroes.
  migrateHeroesGear(s);
  // Saves made before kingdom landmarks: place the 7 landmarks on open ground (after placement fixes).
  migrateLandmarks(s);
  // Saves made before AI alliances: add alliance, diplomacy, allied garrisons and rallies.
  migrateAlliances(s);
  // Saves made before the 9-zone kingdom: move the realm into Southreach and lay out zones, gates, landmarks and the Grand Palace.
  migrateKingdom(s, now);
  // Saves made before Monarch Powers: set up Royal Titles, Decrees and the Hall of Monarchs.
  migrateRoyal(s, now);
  // Grandfather existing territory before placing waterfront Docks, which avoid existing alliance structures.
  migrateTerritoryV2(s);
  migrateGateWatchposts(s);
  if (s.territory) s.territory.gateRingsV1 = true;
  migrateTrade(s, now);
  // Captured Shrines, Docks and gates attach to the capturer's alliance.
  migrateAllianceHoldings(s);
  // Saves made before alliance territory: preserve the one-time starting territory of an existing alliance.
  bootstrapTerritory(s, now);
  if (legacyTerritory && !seededLegacy && s.kingdom && s.alliance?.founded) seedAllianceTerritory(s, 'player', now);
  // Anything the roster top-up placed before the kingdom existed is re-checked against the new layout.
  sanitizeMapPlacement(s);
  migrateHeroesGear(s);
  // Existing solo kingdoms gain the extra gathering nodes and monsters of the current map density, per zone.
  if (s.kingdom) topUpMapResources(s, now);
  // Trim offers left over from before diplomatic limits, after every other migration.
  if (s.alliance) ensureBotOffers(s, s.lastTick);
  reconcileMarchRoutes(s, s.lastTick);
  refreshRankings(s, s.lastTick);
  pruneSoloWarAlertsRead(s);
  migrateStarterAllianceMoves(s, now);
  migrateBotRoutines(s);
  if (!s.multiplayer) setHumanPresence(s, 'player', s.lastTick, true);
  return { state: s, offlineMs, fresh: false };
}

export function saveGame(storage: StorageLike, s: GameState): void {
  pruneSoloWarAlertsRead(s);
  storage.setItem(SAVE_KEY, serialize(s));
}

export function clearSave(storage: StorageLike): void {
  storage.removeItem(SAVE_KEY);
}

/**
 * Stand-in Solo state used while the start menu is showing, before the real Solo game is loaded.
 * It is never saved, simulated or shown; it only lets the app's shared readers run safely.
 */
export function menuPlaceholderState(): GameState {
  const town = {
    id: 'menu_placeholder', owner: 'player', name: 'My Castle', x: 0, y: 0,
    buildings: { castle: 1 }, resources: { food: 0, wood: 0, stone: 0, gold: 0 }, troops: {}, wounded: {},
    buildQueue: [], trainQueue: [], healQueue: [], researchQueue: [], research: {}, siegeId: null,
  };
  return {
    version: 1, towns: [town], bots: [], marches: [], nodes: [], monsters: [], reports: [], heroes: [], sieges: [],
    lastTick: Date.now(),
  } as unknown as GameState;
}
