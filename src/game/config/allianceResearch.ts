import { rebalanceAllianceResearchCost } from './researchCosts';
// Alliance Research Tree — pure configuration & exact effect math.
// Imported by both simulation and UI so descriptions always match actual simulation values.
// Zero imports from sim/ to avoid import cycles.

export interface ResearchTreasuryCost {
  wood: number;
  stone: number;
  gold: number;
}

export type AllianceResearchBranch = 'expansion' | 'economy' | 'fortification';

export type AllianceResearchId =
  | 'member_capacity'
  | 'watchpost_slots'
  | 'build_speed'
  | 'treasury_income'
  | 'repair_mastery'
  | 'garrison_defense';

export type AllianceResearchLevels = Partial<Record<AllianceResearchId, number>>;

export interface AllianceResearchDef {
  id: AllianceResearchId;
  name: string;
  branch: AllianceResearchBranch;
  icon: string;
  maxLevel: number;
  /** Treasury cost for Lv 1. */
  baseCost: ResearchTreasuryCost;
  costGrowth: number;
  /** Real hours for Lv 1. */
  baseHours: number;
  timeGrowth: number;
  /** Per-level effect step (unit depends on tech). */
  perLevel: number;
}

export const ALLIANCE_RESEARCH_BRANCHES: readonly { id: AllianceResearchBranch; label: string; icon: string }[] = [
  { id: 'expansion', label: 'Expansion', icon: '🗺️' },
  { id: 'economy', label: 'Economy', icon: '🏛️' },
  { id: 'fortification', label: 'Fortification', icon: '🛡️' },
];

export const ALLIANCE_RESEARCH_LIST: readonly AllianceResearchDef[] = [
  {
    id: 'member_capacity',
    name: 'Alliance Roster',
    branch: 'expansion',
    icon: '👥',
    maxLevel: 5,
    baseCost: { wood: 1200, stone: 900, gold: 400 },
    costGrowth: 1.55,
    baseHours: 2,
    timeGrowth: 1.45,
    perLevel: 1,
  },
  {
    id: 'watchpost_slots',
    name: 'Frontier Logistics',
    branch: 'expansion',
    icon: '🗼',
    maxLevel: 5,
    baseCost: { wood: 1500, stone: 1100, gold: 450 },
    costGrowth: 1.55,
    baseHours: 2,
    timeGrowth: 1.45,
    perLevel: 2,
  },
  {
    id: 'build_speed',
    name: 'Master Masons',
    branch: 'expansion',
    icon: '🔨',
    maxLevel: 5,
    baseCost: { wood: 1000, stone: 800, gold: 350 },
    costGrowth: 1.5,
    baseHours: 1.5,
    timeGrowth: 1.4,
    perLevel: 0.10,
  },
  {
    id: 'treasury_income',
    name: 'Guild Tithes',
    branch: 'economy',
    icon: '💰',
    maxLevel: 5,
    baseCost: { wood: 1200, stone: 900, gold: 400 },
    costGrowth: 1.5,
    baseHours: 2,
    timeGrowth: 1.4,
    perLevel: 0.12,
  },
  {
    id: 'repair_mastery',
    name: 'Firebrigade & Masonry',
    branch: 'fortification',
    icon: '🧯',
    maxLevel: 5,
    baseCost: { wood: 1000, stone: 850, gold: 350 },
    costGrowth: 1.5,
    baseHours: 1.5,
    timeGrowth: 1.4,
    perLevel: 0.10,
  },
  {
    id: 'garrison_defense',
    name: 'Bastion Ramparts',
    branch: 'fortification',
    icon: '🛡️',
    maxLevel: 5,
    baseCost: { wood: 1400, stone: 1100, gold: 500 },
    costGrowth: 1.55,
    baseHours: 2,
    timeGrowth: 1.45,
    perLevel: 0.06,
  },
];

export const ALLIANCE_RESEARCH_IDS: readonly AllianceResearchId[] = ALLIANCE_RESEARCH_LIST.map((r) => r.id);

export const ALLIANCE_RESEARCH_BY_ID: Record<AllianceResearchId, AllianceResearchDef> = Object.fromEntries(
  ALLIANCE_RESEARCH_LIST.map((r) => [r.id, r]),
) as Record<AllianceResearchId, AllianceResearchDef>;

export function isAllianceResearchId(id: string): id is AllianceResearchId {
  return Object.prototype.hasOwnProperty.call(ALLIANCE_RESEARCH_BY_ID, id);
}

function round10(n: number): number {
  return Math.max(10, Math.round(n / 10) * 10);
}

/** Treasury cost to research `nextLevel` (1-based). */
export function allianceResearchCost(id: AllianceResearchId, nextLevel: number): ResearchTreasuryCost {
  const def = ALLIANCE_RESEARCH_BY_ID[id];
  const lv = Math.max(1, Math.min(def.maxLevel, Math.floor(nextLevel)));
  const mult = Math.pow(def.costGrowth, lv - 1);
  return rebalanceAllianceResearchCost({
    wood: round10(def.baseCost.wood * mult),
    stone: round10(def.baseCost.stone * mult),
    gold: round10(def.baseCost.gold * mult),
  });
}

/** Real-time duration (ms) to research `nextLevel` (1-based). */
export function allianceResearchDurationMs(id: AllianceResearchId, nextLevel: number): number {
  const def = ALLIANCE_RESEARCH_BY_ID[id];
  const lv = Math.max(1, Math.min(def.maxLevel, Math.floor(nextLevel)));
  const hours = def.baseHours * Math.pow(def.timeGrowth, lv - 1);
  // Round to nearest 5 real minutes for clean UI display.
  const mins = Math.max(5, Math.round((hours * 60) / 5) * 5);
  return mins * 60_000;
}

export function researchLevel(levels: AllianceResearchLevels | undefined, id: AllianceResearchId): number {
  const raw = levels?.[id] ?? 0;
  return Math.max(0, Math.min(ALLIANCE_RESEARCH_BY_ID[id].maxLevel, Math.floor(raw)));
}

// ---------- exact simulation effect functions ----------

/** Extra member slots from Alliance Roster (+1 per level, max +5 -> 10 total). */
export function allianceMemberCapBonus(levels?: AllianceResearchLevels): number {
  return researchLevel(levels, 'member_capacity') * ALLIANCE_RESEARCH_BY_ID.member_capacity.perLevel;
}

/** Extra Watchpost slots from Frontier Logistics (+2 per level, max +10). */
export function allianceWatchpostCapBonus(levels?: AllianceResearchLevels): number {
  return researchLevel(levels, 'watchpost_slots') * ALLIANCE_RESEARCH_BY_ID.watchpost_slots.perLevel;
}

/** Construction speed multiplier from Master Masons (1 + 0.10 * level, max 1.50x). */
export function allianceBuildSpeedMult(levels?: AllianceResearchLevels): number {
  return 1 + researchLevel(levels, 'build_speed') * ALLIANCE_RESEARCH_BY_ID.build_speed.perLevel;
}

/** Hourly Alliance Treasury income multiplier from Guild Tithes (1 + 0.12 * level, max 1.60x). */
export function allianceTreasuryIncomeMult(levels?: AllianceResearchLevels): number {
  return 1 + researchLevel(levels, 'treasury_income') * ALLIANCE_RESEARCH_BY_ID.treasury_income.perLevel;
}

/** Emergency Repair cost multiplier from Firebrigade & Masonry (1 - 0.10 * level, min 0.50x). */
export function allianceRepairCostMult(levels?: AllianceResearchLevels): number {
  return Math.max(0.5, 1 - researchLevel(levels, 'repair_mastery') * ALLIANCE_RESEARCH_BY_ID.repair_mastery.perLevel);
}

/** Fortress rebuild time multiplier from Firebrigade & Masonry (1 - 0.10 * level, min 0.50x). */
export function allianceRebuildTimeMult(levels?: AllianceResearchLevels): number {
  return Math.max(0.5, 1 - researchLevel(levels, 'repair_mastery') * ALLIANCE_RESEARCH_BY_ID.repair_mastery.perLevel);
}

/** Reinforcement march speed multiplier when heading to a burning structure (1 + 0.10 * level, max 1.50x). */
export function allianceFireResponseMult(levels?: AllianceResearchLevels): number {
  return 1 + researchLevel(levels, 'repair_mastery') * ALLIANCE_RESEARCH_BY_ID.repair_mastery.perLevel;
}

/** Additive structure garrison defense bonus from Bastion Ramparts (+6% per level, max +30%). */
export function allianceGarrisonDefenseBonus(levels?: AllianceResearchLevels): number {
  return researchLevel(levels, 'garrison_defense') * ALLIANCE_RESEARCH_BY_ID.garrison_defense.perLevel;
}

// ---------- descriptions derived directly from the simulation functions ----------

function pct(v: number): string {
  return Math.round(v * 100) + '%';
}

/** Honest description of a tech's per-level and max-level effects, computed from the live effect functions. */
export function allianceResearchDescription(id: AllianceResearchId): string {
  const def = ALLIANCE_RESEARCH_BY_ID[id];
  const lv1: AllianceResearchLevels = { [id]: 1 };
  const lvMax: AllianceResearchLevels = { [id]: def.maxLevel };
  switch (id) {
    case 'member_capacity':
      return `+${allianceMemberCapBonus(lv1)} alliance member slot per level (up to +${allianceMemberCapBonus(lvMax)}, max 10 lords).`;
    case 'watchpost_slots':
      return `+${allianceWatchpostCapBonus(lv1)} Frontier Watchpost slots per level (up to +${allianceWatchpostCapBonus(lvMax)} slots).`;
    case 'build_speed':
      return `+${pct(allianceBuildSpeedMult(lv1) - 1)} alliance construction speed per level (up to +${pct(allianceBuildSpeedMult(lvMax) - 1)}).`;
    case 'treasury_income':
      return `+${pct(allianceTreasuryIncomeMult(lv1) - 1)} hourly Alliance Treasury income per level, including Shrine and landmark income (up to +${pct(allianceTreasuryIncomeMult(lvMax) - 1)}). Dock tariffs are unchanged.`;
    case 'repair_mastery':
      return `-${pct(1 - allianceRepairCostMult(lv1))} Emergency Repair cost, -${pct(1 - allianceRebuildTimeMult(lv1))} Fortress rebuild time, and +${pct(allianceFireResponseMult(lv1) - 1)} march speed to burning structures per level (up to -${pct(1 - allianceRepairCostMult(lvMax))} / +${pct(allianceFireResponseMult(lvMax) - 1)}).`;
    case 'garrison_defense':
      return `+${pct(allianceGarrisonDefenseBonus(lv1))} structure garrison defense per level (up to +${pct(allianceGarrisonDefenseBonus(lvMax))}).`;
  }
}

/** Current active bonus summary at `level`, computed from the live effect functions. */
export function allianceResearchCurrentBonus(id: AllianceResearchId, level: number): string {
  if (level <= 0) return 'Not researched yet';
  const lv: AllianceResearchLevels = { [id]: level };
  switch (id) {
    case 'member_capacity':
      return `+${allianceMemberCapBonus(lv)} member slots`;
    case 'watchpost_slots':
      return `+${allianceWatchpostCapBonus(lv)} Watchpost slots`;
    case 'build_speed':
      return `+${pct(allianceBuildSpeedMult(lv) - 1)} construction speed`;
    case 'treasury_income':
      return `+${pct(allianceTreasuryIncomeMult(lv) - 1)} treasury income`;
    case 'repair_mastery':
      return `-${pct(1 - allianceRepairCostMult(lv))} repair cost · -${pct(1 - allianceRebuildTimeMult(lv))} rebuild time · +${pct(allianceFireResponseMult(lv) - 1)} fire response`;
    case 'garrison_defense':
      return `+${pct(allianceGarrisonDefenseBonus(lv))} structure garrison defense`;
  }
}

/** Next-level bonus summary for `currentLevel + 1`. */
export function allianceResearchNextBonus(id: AllianceResearchId, currentLevel: number): string {
  const def = ALLIANCE_RESEARCH_BY_ID[id];
  if (currentLevel >= def.maxLevel) return 'Max level reached';
  return allianceResearchCurrentBonus(id, currentLevel + 1);
}

// ---------- structural state lookup (works for both GameState and MultiplayerWorld without sim/ imports) ----------

type TerrLike = { alliances?: Array<{ allianceKey?: string; research?: AllianceResearchLevels }> };

/** Extract an alliance's research levels from either a GameState or a MultiplayerWorld. */
export function allianceResearchLevelsFromState(stateOrWorld: unknown, allianceKey?: string | null): AllianceResearchLevels {
  if (!stateOrWorld || typeof stateOrWorld !== 'object') return {};
  const obj = stateOrWorld as {
    territory?: TerrLike; state?: { territory?: TerrLike }; mpAllianceId?: string | null;
    bound?: string | null;
    players?: Record<string, { ownerKey: string; allianceId: string | null }>;
    alliances?: Array<{ id: string; members: string[] }>;
  };
  const terr = obj.territory ?? obj.state?.territory;
  const list = terr?.alliances;
  if (!Array.isArray(list)) return {};
  // While a Multiplayer player is bound, their alliance's territory is temporarily keyed 'player'.
  const rec = obj.bound ? obj.players?.[obj.bound] : undefined;
  const shared = rec?.allianceId ? obj.alliances?.find((a) => a.id === rec.allianceId && a.members.includes(obj.bound!)) : undefined;
  const viewedAlliance = shared?.id ?? obj.mpAllianceId ?? null;
  let key = allianceKey;
  if (key && viewedAlliance && (key === viewedAlliance || (shared && shared.members.some((m) => obj.players?.[m]?.ownerKey === key)))) {
    if (list.some((a) => a.allianceKey === 'player')) key = 'player';
  }
  const keys = [key, allianceKey, allianceKey === undefined ? 'player' : null, obj.mpAllianceId].filter((k): k is string => !!k);
  for (const k of keys) {
    const found = list.find((a) => a.allianceKey === k);
    if (found?.research) return found.research;
  }
  // Older unbound worlds may still store a shared alliance's research under a human member's key.
  const legacy = allianceKey ? obj.alliances?.find((a) => a.id === allianceKey) : undefined;
  if (legacy && obj.players) {
    for (const m of legacy.members) {
      const owner = obj.players[m]?.ownerKey;
      const found = owner ? list.find((a) => a.allianceKey === owner) : undefined;
      if (found?.research) return found.research;
    }
  }
  return {};
}
