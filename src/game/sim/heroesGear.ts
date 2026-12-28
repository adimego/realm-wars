// Hero skills, 6-slot gear with rarity tiers, and rival bot heroes.
import { GEAR_MAX_TIER, type HeroId, type GearSlot } from '../config/heroes';
import {
  HERO_SKILLS, SKILL_MAX_LEVEL, SKILL_MEDAL_COST, SKILL_HERO_LEVEL_REQ, SKILL_EFFECT_LABEL, SLOT_STATS, ALL_GEAR_SLOTS, SLOT_NAMES,
  rarityOfTier, RARITY_NAMES, GEAR_STAT_LABEL, type SkillEffect,
} from '../config/heroSkills';
import type { UnitClass } from '../config/units';
import { gearCosts, gearTierLockReason } from './city';
import type { GameState, Hero, BotHero, GearItem } from './types';

export function emptyGear(): Record<GearSlot, number> {
  return { weapon: 0, helm: 0, armor: 0, boots: 0, shield: 0, accessory: 0 };
}
function freshSkills(id: HeroId): Record<string, number> {
  const out: Record<string, number> = {};
  for (const sk of HERO_SKILLS[id]) out[sk.id] = 1;
  return out;
}

// ======================= skills =======================
export function skillLevel(h: { skills?: Record<string, number> } | undefined, skillId: string): number {
  const v = h?.skills?.[skillId];
  return Math.max(1, Math.min(SKILL_MAX_LEVEL, Math.floor(v ?? 1)));
}

export interface SkillUpgradeInfo {
  level: number;
  maxed: boolean;
  medalCost: number;
  heroLevelReq: number;
  heroLevelOk: boolean;
  medalsOk: boolean;
  canUpgrade: boolean;
  /** "Current → Next" preview lines, e.g. "Infantry attack +3% → +6%". */
  preview: string[];
}
const pct = (x: number) => `${+(x * 100).toFixed(1)}%`;

export function skillUpgradeInfo(s: GameState, h: Hero, skillId: string): SkillUpgradeInfo {
  const def = HERO_SKILLS[h.id].find((k) => k.id === skillId)!;
  const level = skillLevel(h, skillId);
  const maxed = level >= SKILL_MAX_LEVEL;
  const next = level + 1;
  const medalCost = maxed ? 0 : SKILL_MEDAL_COST[next];
  const heroLevelReq = maxed ? 0 : SKILL_HERO_LEVEL_REQ[next];
  const heroLevelOk = maxed || h.level >= heroLevelReq;
  const medalsOk = maxed || s.medals >= medalCost;
  const preview = def.effects.map((e) => maxed
    ? `${SKILL_EFFECT_LABEL[e.effect]} +${pct(e.perLevel * level)} (max)`
    : `${SKILL_EFFECT_LABEL[e.effect]} +${pct(e.perLevel * level)} → +${pct(e.perLevel * next)}`);
  return { level, maxed, medalCost, heroLevelReq, heroLevelOk, medalsOk, canUpgrade: h.unlocked && !maxed && heroLevelOk && medalsOk, preview };
}

export function upgradeHeroSkill(s: GameState, heroId: HeroId, skillId: string): string | null {
  const h = s.heroes.find((x) => x.id === heroId);
  if (!h || !h.unlocked) return 'Hero is locked.';
  const def = HERO_SKILLS[heroId].find((k) => k.id === skillId);
  if (!def) return 'Unknown skill.';
  if (!h.skills) h.skills = freshSkills(heroId);
  const info = skillUpgradeInfo(s, h, skillId);
  if (info.maxed) return `${def.name} is at max level.`;
  if (!info.heroLevelOk) return `${def.name} Lv ${info.level + 1} needs hero level ${info.heroLevelReq}.`;
  if (!info.medalsOk) return `Needs ${info.medalCost} hero medals.`;
  s.medals -= info.medalCost;
  h.skills[skillId] = info.level + 1;
  return null;
}

// ======================= bonus aggregation =======================
export type BonusMap = Partial<Record<SkillEffect | 'carry' | 'garrison', number>>;

/** All skill + gear stat bonuses of a hero (player or rival). */
const heroBonusCache = new WeakMap<object, { stamp: number; arch: HeroId; bonus: BonusMap }>();
function heroBonusStamp(h: { level?: number; skills?: Record<string, number>; gear?: Partial<Record<GearSlot, number>> }): number {
  let st = (h.level ?? 0) + 1;
  if (h.skills) for (const k in h.skills) st = st * 17 + h.skills[k] + k.length;
  if (h.gear) for (const k in h.gear) st = st * 13 + (h.gear[k as GearSlot] ?? 0) + k.length;
  return st;
}

/** All skill + gear stat bonuses of a hero (player or rival). Cached until the hero's level, skills or gear change. */
export function heroStatBonuses(h: { id?: HeroId; archetype?: HeroId; level?: number; skills?: Record<string, number>; gear: Partial<Record<GearSlot, number>> }): BonusMap {
  const arch = (h.archetype ?? h.id)!;
  const stamp = heroBonusStamp(h);
  const hit = heroBonusCache.get(h);
  if (hit && hit.stamp === stamp && hit.arch === arch) return hit.bonus;
  const bonus = computeHeroStatBonuses(h);
  heroBonusCache.set(h, { stamp, arch, bonus });
  return bonus;
}

function computeHeroStatBonuses(h: { id?: HeroId; archetype?: HeroId; skills?: Record<string, number>; gear: Partial<Record<GearSlot, number>> }): BonusMap {
  const arch = (h.archetype ?? h.id)!;
  const out: BonusMap = {};
  const add = (k: keyof BonusMap, v: number) => { out[k] = (out[k] ?? 0) + v; };
  for (const sk of HERO_SKILLS[arch] ?? []) {
    const lv = skillLevel(h, sk.id);
    for (const e of sk.effects) add(e.effect, e.perLevel * lv);
  }
  for (const slot of ALL_GEAR_SLOTS) {
    const tier = Math.max(0, Math.min(GEAR_MAX_TIER, h.gear?.[slot] ?? 0));
    if (!tier) continue;
    for (const st of SLOT_STATS[slot]) add(st.effect, st.perTier * tier);
  }
  return out;
}

export function classBonusOf(b: BonusMap, cls: UnitClass, side: 'attack' | 'defense'): number {
  if (cls === 'siege') return 0;
  const key = `${cls}${side === 'attack' ? 'Attack' : 'Defense'}` as SkillEffect;
  return b[key] ?? 0;
}

function heroBusyAnywhere(s: GameState, owner: string, heroId: HeroId): boolean {
  return s.marches.some((m) => m.owner === owner && m.heroId === heroId) || s.sieges.some((g) => g.attacker === owner && g.heroId === heroId);
}

export interface CityHeroBonus { production: number; build: number; research: number }
/** Economy skill bonuses from the owner's unlocked heroes that are at home (not marching). */
export function cityHeroBonus(s: GameState, owner: string): CityHeroBonus {
  const out: CityHeroBonus = { production: 0, build: 0, research: 0 };
  if (owner === 'player') {
    for (const h of s.heroes) {
      if (!h.unlocked || heroBusyAnywhere(s, 'player', h.id)) continue;
      const b = heroStatBonuses(h);
      out.production += b.production ?? 0; out.build += b.build ?? 0; out.research += b.research ?? 0;
    }
  } else {
    const bh = botHeroOf(s, owner);
    if (bh && !heroBusyAnywhere(s, owner, bh.archetype)) {
      const b = heroStatBonuses(bh);
      out.production += b.production ?? 0; out.build += b.build ?? 0; out.research += b.research ?? 0;
    }
  }
  return out;
}

/** Best garrison-defense contribution from the owner's heroes that are at home. */
export function homeGarrisonBonus(s: GameState, owner: string): { bonus: number; hero: Hero | BotHero | null } {
  let best = 0; let hero: Hero | BotHero | null = null;
  const consider = (h: Hero | BotHero, id: HeroId) => {
    if (heroBusyAnywhere(s, owner, id)) return;
    const b = heroStatBonuses(h);
    const g = (b.garrison ?? 0) + (b.armyDefense ?? 0) * 0.5;
    if (g > best) { best = g; hero = h; }
  };
  if (owner === 'player') { for (const h of s.heroes) if (h.unlocked) consider(h, h.id); }
  else { const bh = botHeroOf(s, owner); if (bh) consider(bh, bh.archetype); }
  return { bonus: best, hero };
}

// ======================= gear bag: forge, upgrade, equip, swap =======================
function bag(s: GameState): GearItem[] { if (!s.gearBag) s.gearBag = []; return s.gearBag; }

function payGear(s: GameState, toTier: number): string | null {
  const lock = gearTierLockReason(s, toTier);
  if (lock) return lock + ' to forge tier ' + toTier + ' gear.';
  const c = gearCosts(s, toTier);
  const t = s.towns.find((x) => x.owner === 'player')!;
  if (s.materials < c.materials) return 'Not enough gear materials.';
  if (t.resources.gold < c.gold) return 'Not enough gold.';
  s.materials -= c.materials;
  t.resources.gold -= c.gold;
  return null;
}

/** Forge a new Common piece for a slot into the gear bag. */
export function forgeGearToBag(s: GameState, slot: GearSlot): string | null {
  if (!ALL_GEAR_SLOTS.includes(slot)) return 'Unknown slot.';
  const err = payGear(s, 1);
  if (err) return err;
  bag(s).push({ id: 'g' + (s.nextId++), slot, tier: 1 });
  return null;
}

/** Upgrade the rarity of an unequipped bag piece by one tier. */
export function upgradeBagGear(s: GameState, itemId: string): string | null {
  const it = bag(s).find((g) => g.id === itemId);
  if (!it) return 'Gear not found.';
  if (it.tier >= GEAR_MAX_TIER) return 'Gear is already Legendary.';
  const err = payGear(s, it.tier + 1);
  if (err) return err;
  it.tier++;
  return null;
}

/** Equip a bag piece on a hero. Whatever the hero wore in that slot goes back to the bag (swap). */
export function equipGear(s: GameState, heroId: HeroId, itemId: string): string | null {
  const h = s.heroes.find((x) => x.id === heroId);
  if (!h || !h.unlocked) return 'Hero is locked.';
  const b = bag(s);
  const idx = b.findIndex((g) => g.id === itemId);
  if (idx < 0) return 'Gear not found.';
  const it = b[idx];
  b.splice(idx, 1);
  const prev = h.gear[it.slot] ?? 0;
  if (prev > 0) b.push({ id: 'g' + (s.nextId++), slot: it.slot, tier: prev });
  h.gear[it.slot] = it.tier;
  return null;
}

export function unequipGear(s: GameState, heroId: HeroId, slot: GearSlot): string | null {
  const h = s.heroes.find((x) => x.id === heroId);
  if (!h || !h.unlocked) return 'Hero is locked.';
  const tier = h.gear[slot] ?? 0;
  if (tier <= 0) return 'Nothing equipped in that slot.';
  bag(s).push({ id: 'g' + (s.nextId++), slot, tier });
  h.gear[slot] = 0;
  return null;
}

/** Move the piece in `slot` from one hero to another; the target's piece (if any) goes to the source hero. */
export function swapGearBetweenHeroes(s: GameState, fromId: HeroId, toId: HeroId, slot: GearSlot): string | null {
  if (fromId === toId) return 'Choose two different heroes.';
  const a = s.heroes.find((x) => x.id === fromId);
  const b = s.heroes.find((x) => x.id === toId);
  if (!a?.unlocked || !b?.unlocked) return 'Hero is locked.';
  const ta = a.gear[slot] ?? 0;
  if (ta <= 0) return 'Nothing equipped in that slot.';
  a.gear[slot] = b.gear[slot] ?? 0;
  b.gear[slot] = ta;
  return null;
}

export function gearPieceLabel(slot: GearSlot, tier: number): string {
  const r = rarityOfTier(tier);
  return `${r ? RARITY_NAMES[r] + ' ' : ''}${SLOT_NAMES[slot]}`;
}
export function gearStatText(slot: GearSlot, tier: number): string {
  if (tier <= 0) return 'Empty';
  return SLOT_STATS[slot].map((st) => `${GEAR_STAT_LABEL[st.effect]} +${pct(st.perTier * tier)}`).join(', ');
}

// ======================= rival bot heroes =======================
const BOT_HERO_NAMES = ['Sir Aldric', 'Lady Morwen', 'Captain Bramwell', 'Dame Ysolde', 'Lord Cedric', 'Warden Thessa', 'Sir Osric', 'Lady Rowena', 'Marshal Garrick', 'Huntress Elowen', 'Sir Torvald', 'Lady Maelis', 'Captain Rhogar', 'Dame Isolde', 'Lord Fenwick', 'Warden Brynja', 'Sir Hadrian', 'Lady Cerys', 'Marshal Oswin', 'Huntress Sable', 'Sir Leoric', 'Lady Anwen', 'Captain Draven', 'Dame Meriel', 'Lord Garron', 'Warden Elspeth', 'Sir Corwin', 'Lady Thyra', 'Marshal Edric', 'Huntress Nessa', 'Sir Kaelen', 'Lady Seraphina', 'Captain Wulfric', 'Dame Lyra', 'Lord Baelor', 'Warden Astrid'];
const ROMAN = ['', 'II', 'III', 'IV', 'V', 'VI'];
const BOT_ARCHETYPES: HeroId[] = ['warrior', 'ranger', 'paladin', 'wizard'];

export function botHeroOf(s: GameState, owner: string): BotHero | undefined {
  return s.botHeroes?.find((b) => b.owner === owner);
}

/** Give every rival bot lord a hero (starting modestly), including lords in older saves. */
export function ensureBotHeroes(s: GameState): void {
  if (!s.botHeroes) s.botHeroes = [];
  s.towns.forEach((t, i) => {
    if (t.owner === 'player') return;
    if (s.botHeroes!.some((b) => b.owner === t.owner)) return;
    const archetype = BOT_ARCHETYPES[i % BOT_ARCHETYPES.length];
    s.botHeroes!.push({ owner: t.owner, name: BOT_HERO_NAMES[i % BOT_HERO_NAMES.length] + (i >= BOT_HERO_NAMES.length ? ' ' + ROMAN[Math.floor(i / BOT_HERO_NAMES.length)] : ''), archetype, level: 1, skills: freshSkills(archetype), gear: emptyGear(), progress: 0 });
  });
}

/**
 * Organic rival hero progression, called once per bot action (so it follows the bot's own activity over time).
 * Every few actions the hero gains a level, a skill level or a gear tier, capped by the lord's Castle level.
 */
export function progressBotHero(s: GameState, owner: string): void {
  ensureBotHeroes(s);
  const bh = botHeroOf(s, owner);
  const town = s.towns.find((t) => t.owner === owner);
  if (!bh || !town) return;
  bh.progress++;
  if (bh.progress < 3) return;
  bh.progress = 0;
  const castle = Math.max(1, town.buildings.castle);
  const levelCap = Math.min(40, 1 + castle * 2);
  if (bh.level < levelCap) { bh.level++; return; }
  const skills = HERO_SKILLS[bh.archetype];
  const skillCap = Math.min(SKILL_MAX_LEVEL, 1 + Math.floor(castle / 2));
  const up = skills.find((k) => (bh.skills[k.id] ?? 1) < skillCap && SKILL_HERO_LEVEL_REQ[Math.min(SKILL_MAX_LEVEL, (bh.skills[k.id] ?? 1) + 1)] <= bh.level);
  if (up) { bh.skills[up.id] = (bh.skills[up.id] ?? 1) + 1; return; }
  const gearCap = Math.min(GEAR_MAX_TIER, Math.floor(castle / 2));
  const slot = ALL_GEAR_SLOTS.find((sl) => (bh.gear[sl] ?? 0) < gearCap);
  if (slot) bh.gear[slot] = (bh.gear[slot] ?? 0) + 1;
}

/** Public description of a rival hero for reports and intel (never includes secret bot behaviour). */
export function botHeroSummary(bh: BotHero): string {
  const b = heroStatBonuses(bh);
  const parts: string[] = [];
  const atk = (b.armyAttack ?? 0);
  if (atk > 0) parts.push(`attack +${pct(atk)}`);
  const def = (b.armyDefense ?? 0);
  if (def > 0) parts.push(`defense +${pct(def)}`);
  if (b.hunt) parts.push(`hunt +${pct(b.hunt)}`);
  const gearCount = ALL_GEAR_SLOTS.filter((sl) => (bh.gear[sl] ?? 0) > 0).length;
  const skillTxt = HERO_SKILLS[bh.archetype].map((k) => `${k.name} ${bh.skills[k.id] ?? 1}`).join(', ');
  return `${bh.name} (Lv ${bh.level}) · Skills: ${skillTxt} · Gear: ${gearCount}/6 slots${parts.length ? ' · ' + parts.join(', ') : ''}`;
}

// ======================= migration =======================
/** Bring older saves up to 6 gear slots, hero skills, a gear bag and rival bot heroes. Idempotent. */
export function migrateHeroesGear(s: GameState): void {
  for (const h of s.heroes ?? []) {
    const g = (h.gear ?? {}) as Partial<Record<GearSlot, number>>;
    const full = emptyGear();
    for (const sl of ALL_GEAR_SLOTS) full[sl] = Math.max(0, Math.min(GEAR_MAX_TIER, Math.floor(g[sl] ?? 0)));
    h.gear = full;
    if (!h.skills) h.skills = freshSkills(h.id);
    else for (const sk of HERO_SKILLS[h.id] ?? []) if (!h.skills[sk.id]) h.skills[sk.id] = 1;
  }
  if (!Array.isArray(s.gearBag)) s.gearBag = [];
  ensureBotHeroes(s);
  for (const bh of s.botHeroes ?? []) {
    const full = emptyGear();
    for (const sl of ALL_GEAR_SLOTS) full[sl] = bh.gear?.[sl] ?? 0;
    bh.gear = full;
    if (!bh.skills) bh.skills = freshSkills(bh.archetype);
  }

}
