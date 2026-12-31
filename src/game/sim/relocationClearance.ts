// Relocation clearance between castles and resource nodes / monsters.
// Bounds mirror the sprites and click targets drawn in src/ui/pixi/scene.ts.
// Initial generation, respawning and roaming keep the larger MAP_SPACING.castleOther distance.
import type { GameState, Monster, Node, Town } from './types';
import { MAP_SPACING } from '../config/world';
import { castleVisualTier } from './castleTier';

export interface RelocationBounds { halfW: number; top: number; bottom: number }

/** Small visual gap between neighboring sprites and click targets. */
export const RELOCATION_RESOURCE_MARGIN = 4;

const CASTLE_ASPECT = [380 / 392, 403 / 434, 512 / 441, 512 / 474];
const NODE_ASPECT: Record<string, number> = { food: 274 / 384, wood: 326 / 384, stone: 334 / 384, gold: 324 / 384 };
const MONSTER_ASPECT: Record<string, number> = {
  dragon: 331 / 384, goblin: 384 / 363, golem: 384 / 282, gryphon: 384 / 372,
  harpy: 347 / 384, lion: 384 / 379, orc: 384 / 333, wyvern: 349 / 384,
};
const MONSTER_SHAPE: Record<string, string> = {
  goblin_chieftain: 'goblin', harpy: 'harpy', gryphon: 'gryphon', apex_skyfang: 'gryphon',
  dire_lion: 'lion', orc_warlord: 'orc', stone_golem: 'golem', apex_ironback: 'golem',
  emerald_wyvern: 'wyvern', crimson_dragon: 'dragon', apex_cinderlord: 'dragon',
  slime: 'goblin', mushroom: 'goblin', boar: 'goblin', bat: 'goblin', goblin: 'goblin', spider: 'goblin',
  ghost: 'orc', orc: 'orc', ogre: 'orc', necromancer: 'orc', treant: 'golem', golem: 'golem', dragon: 'dragon',
};
const FLYING = /harpy|gryphon|wyvern|dragon|skyfang/i;

export function relocationCastleBounds(s: GameState, t: Town): RelocationBounds {
  const raw = t.buildings?.castle ?? 1;
  const lvl = Number.isFinite(raw) ? Math.max(1, raw) : 1;
  const w = 96 + lvl * 4;
  const h = w * CASTLE_ASPECT[castleVisualTier(lvl).tier - 1];
  const label = 17;
  const top = -0.78 * (h - 6 + label) + h;
  let y0 = top - h - 4 - 1; // includes the ghost, which is drawn slightly higher
  if (s.landmarks?.some((l) => l.id === 'lm_citadel' && l.owner === t.owner)) {
    y0 = Math.min(y0, top - h - 3 - Math.max(18, w * 0.24) * 0.62);
  }
  return { halfW: w * 0.52, top: y0, bottom: top + label + 2 };
}

export function relocationNodeBounds(n: Pick<Node, 'kind' | 'tier'>): RelocationBounds {
  const w = 62 + (Number.isFinite(n.tier) ? n.tier : 5) * 9;
  const h = w * (NODE_ASPECT[n.kind] ?? 334 / 384);
  const bottom = -0.78 * (h + 1 + 18) + h;
  return { halfW: w * 0.55, top: bottom - h - 6, bottom: bottom + 7 + 17 + 2 };
}

export function relocationMonsterBounds(m: Pick<Monster, 'kind' | 'level' | 'boss' | 'art'>): RelocationBounds {
  const level = Number.isFinite(m.level) ? m.level : 15;
  const w = m.boss ? 124 : Math.round(44 + level * 4.2);
  let art = MONSTER_SHAPE[m.kind] ? 'monsters/' + MONSTER_SHAPE[m.kind] + '.webp' : '';
  if (!art && m.art && m.art.startsWith('monsters/')) art = m.art;
  if (!art) art = m.boss ? 'monsters/dragon.webp' : 'monsters/goblin.webp';
  const shape = art.slice(9).replace(/\.webp$/, '');
  const h = w * (MONSTER_ASPECT[shape] ?? 384 / 282);
  const label = m.boss ? 18 : 17;
  const bottom = -0.78 * (h + 1 + label) + h;
  const fly = FLYING.test(m.kind) || FLYING.test(m.art ?? '') || FLYING.test(art);
  // Include idle bobbing, breathing and tilting.
  const rotation = fly ? 0.025 : 0.018;
  const stretch = h * (fly ? 0.035 : 0.025) / 2;
  const tiltY = w / 2 * Math.sin(rotation);
  const tiltX = h / 2 * Math.sin(rotation) * 1.035;
  return {
    halfW: Math.max(w * 0.55, w / 2 + tiltX),
    top: Math.min(bottom - h - 4, bottom - h - (fly ? 9.5 : 0) - stretch - tiltY),
    bottom: Math.max(bottom + 7 + label + 2, bottom + stretch + tiltY),
  };
}

/** True when a castle at (cx, cy) would cover the resource, or either click target would overlap. */
export function relocationBoundsBlock(
  c: RelocationBounds, cx: number, cy: number, r: RelocationBounds, rx: number, ry: number,
): boolean {
  const dx = rx - cx, dy = ry - cy;
  // Never shrink the set of previously valid destinations.
  if (dx * dx + dy * dy >= MAP_SPACING.castleOther * MAP_SPACING.castleOther) return false;
  const m = RELOCATION_RESOURCE_MARGIN;
  if (Math.abs(dx) >= c.halfW + r.halfW + m) return false;
  return cy + c.top < ry + r.bottom + m && ry + r.top < cy + c.bottom + m;
}
