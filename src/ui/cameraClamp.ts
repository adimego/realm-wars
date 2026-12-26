import { MAP_W, MAP_H } from '../game/config/world';

export interface CameraView { x: number; y: number; z: number }

export const BASE_MIN_ZOOM = 0.12;
export const MAX_ZOOM = 1.6;

/** Smallest zoom that still fills the viewport with map, so zooming out never shows past the border. */
export function minZoomFor(viewportW: number, viewportH: number): number {
  const w = Math.max(1, viewportW), h = Math.max(1, viewportH);
  return Math.max(BASE_MIN_ZOOM, w / MAP_W, h / MAP_H);
}

/** Clamp zoom and camera centre so the viewport stays inside [0, MAP_W] x [0, MAP_H]. */
export function clampCamera(v: CameraView, viewportW: number, viewportH: number): CameraView {
  const w = Math.max(1, viewportW), h = Math.max(1, viewportH);
  const z = Math.max(minZoomFor(w, h), Math.min(MAX_ZOOM, v.z));
  const halfW = w / z / 2;
  const halfH = h / z / 2;
  const x = halfW * 2 >= MAP_W - 0.01 ? MAP_W / 2 : Math.max(halfW, Math.min(MAP_W - halfW, v.x));
  const y = halfH * 2 >= MAP_H - 0.01 ? MAP_H / 2 : Math.max(halfH, Math.min(MAP_H - halfH, v.y));
  return { x, y, z };
}
