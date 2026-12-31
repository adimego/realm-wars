import type { Texture } from 'pixi.js';
import { MAP_W, MAP_H } from '../../game/config/world';
import { maskBlockedAt } from '../../game/config/zoneMask';

export interface DockOrientation {
  back: boolean;
  mirror: boolean;
  /** Vector from the Dock toward the nearest open water. */
  dx: number;
  dy: number;
  /** Shoreline point, relative to the Dock. */
  shoreX: number;
  shoreY: number;
}

interface Sample { x: number; y: number; r: number }

const cache = new Map<string, DockOrientation>();
let canvas: HTMLCanvasElement | null = null;

function paintedWater(x: number, y: number, radius: number, overview: Texture | undefined): ((dx: number, dy: number) => boolean) | null {
  try {
    const resource = overview?.source?.resource;
    if (!resource || typeof document === 'undefined') return null;
    if (!((typeof HTMLImageElement !== 'undefined' && resource instanceof HTMLImageElement)
      || (typeof ImageBitmap !== 'undefined' && resource instanceof ImageBitmap)
      || (typeof HTMLCanvasElement !== 'undefined' && resource instanceof HTMLCanvasElement)
      || (typeof OffscreenCanvas !== 'undefined' && resource instanceof OffscreenCanvas))) return null;
    const n = 85;
    canvas ??= document.createElement('canvas');
    canvas.width = n; canvas.height = n;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, n, n);
    const step = radius * 2 / (n - 1);
    // Align each canvas pixel centre with a sampling position.
    const extent = radius + step / 2;
    ctx.drawImage(resource,
      (x - extent) / MAP_W * resource.width, (y - extent) / MAP_H * resource.height,
      extent * 2 / MAP_W * resource.width, extent * 2 / MAP_H * resource.height,
      0, 0, n, n);
    const pixels = ctx.getImageData(0, 0, n, n).data;
    return (dx, dy) => {
      const ix = Math.round((dx + radius) / step), iy = Math.round((dy + radius) / step);
      if (ix < 0 || iy < 0 || ix >= n || iy >= n) return false;
      const i = (iy * n + ix) * 4;
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      return pixels[i + 3] > 0 && b > r + 12 && b >= g - 20;
    };
  } catch {
    return null;
  }
}

/** The terrain mask marks both water and mountains as blocked; painted map colours distinguish them. */
export function dockOrientation(x: number, y: number, overview?: Texture): DockOrientation {
  const hasOverview = !!overview && overview.width > 1;
  const key = x + ',' + y + ',' + hasOverview;
  const cached = cache.get(key);
  if (cached) return cached;

  const radius = 336, step = 8;
  const painted = hasOverview ? paintedWater(x, y, radius, overview) : null;
  const water: Sample[] = [], blocked: Sample[] = [];
  for (let dy = -320; dy <= 320; dy += step) {
    for (let dx = -320; dx <= 320; dx += step) {
      const r = Math.hypot(dx, dy);
      if (!r || r > 320) continue;
      if (x + dx < 0 || y + dy < 0 || x + dx >= MAP_W || y + dy >= MAP_H) continue;
      if (!maskBlockedAt(x + dx, y + dy)) continue;
      const p = { x: dx, y: dy, r };
      blocked.push(p);
      if (painted?.(dx, dy)) water.push(p);
    }
  }
  const samples = water.length ? water : blocked;
  let result: DockOrientation = { back: false, mirror: false, dx: 0, dy: 0, shoreX: 0, shoreY: 0 };
  if (samples.length) {
    let nearest = Infinity;
    for (const p of samples) if (p.r < nearest) nearest = p.r;
    let sx = 0, sy = 0;
    for (const p of samples) {
      if (p.r > nearest + 320) continue;
      const weight = Math.exp(-(p.r - nearest) / 160) / p.r;
      // Broader sampling favors the main body of water over small nearby inlets.
      sx += p.x * weight; sy += p.y * weight;
    }
    const length = Math.hypot(sx, sy);
    if (length > 0) {
      sx /= length; sy /= length;
    } else {
      const p = samples.find((q) => q.r === nearest)!;
      sx = p.x / p.r; sy = p.y / p.r;
    }
    // Pick an actual nearby water cell in the chosen direction.
    let best = samples[0], bestScore = Infinity;
    for (const p of samples) {
      const alignment = (p.x * sx + p.y * sy) / p.r;
      if ((p.x < 0) !== (sx < 0) || (p.y < 0) !== (sy < 0)) continue;
      const score = p.r + (1 - alignment) * 180;
      if (score < bestScore) { best = p; bestScore = score; }
    }
    result = { back: sy < 0, mirror: sx < 0, dx: sx, dy: sy, shoreX: best.x, shoreY: best.y };
  }
  cache.set(key, result);
  return result;
}
