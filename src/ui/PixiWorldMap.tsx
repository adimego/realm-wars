import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { RecoveryNotice } from './ConnectionNotice';
import type { GameState } from '../game/sim/types';
import { playerTown, grandPalace } from '../game/sim/engine';
import { clampCamera } from './cameraClamp';
import { WorldScene, createApp, createFx, type MapTargetType } from './pixi/scene';

export interface PixiWorldMapHandle {
  /** Pan so the world point is centred; optionally raise zoom to at least minZoom. */
  focus: (x: number, y: number, minZoom?: number) => void;
  zoomBy: (factor: number) => void;
  recenter: () => void;
  jumpToPalace: () => void;
  getView: () => { x: number; y: number; z: number };
}

type View = { x: number; y: number; z: number };

interface Props {
  s: GameState;
  now: number;
  highlightId?: string | null;
  focusReq?: { x: number; y: number; n: number } | null;
  open: (id: string, type: MapTargetType) => void;
  /** Relocation placement mode: taps pick a spot instead of opening panels. */
  relocate?: RelocateView | null;
  onRelocatePick?: (x: number, y: number) => void;
  /** Territory structure placement mode. */
  place?: PlaceView | null;
  onPlacePick?: (x: number, y: number) => void;
  /** Tap on open land (no map object). */
  onEmptyTap?: (x: number, y: number) => void;
}

export interface PlaceView {
  active: boolean;
  pick: { x: number; y: number } | null;
  radius: number;
  valid: (x: number, y: number) => boolean;
  link: (x: number, y: number) => { x: number; y: number } | null;
  outline?: (x: number, y: number) => number[][];
}

export interface RelocateView {
  active: boolean;
  /** Spot picked by tap/click (ghost shown here unless the mouse is hovering elsewhere). */
  pick: { x: number; y: number } | null;
  /** Whether a world spot is a valid placement (drives the green/red ring). */
  valid: (x: number, y: number) => boolean;
  art: string;
  level: number;
}

/**
 * PixiJS (WebGL, Canvas fallback) World Map renderer. The camera lives in refs and is applied
 * straight to the Pixi world container every animation frame, so panning never re-renders React.
 */
export const PixiWorldMap = forwardRef<PixiWorldMapHandle, Props>(function PixiWorldMap({ s, now, highlightId, focusReq, open, relocate, onRelocatePick, place, onPlacePick, onEmptyTap }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [mapAttempt, setMapAttempt] = useState(0);
  const [mapStuck, setMapStuck] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const p0 = playerTown(s);
  const view = useRef<View>({ x: p0.x, y: p0.y, z: 0.8 });
  const size = useRef({ w: 800, h: 600 });
  const sceneRef = useRef<WorldScene | null>(null);
  const appRef = useRef<Awaited<ReturnType<typeof createApp>>['app'] | null>(null);
  const dirty = useRef(true);
  const inertia = useRef({ vx: 0, vy: 0, active: false });
  const props = useRef({ s, now, highlightId: highlightId ?? null, open, nowAt: performance.now(), relocate: relocate ?? null, onRelocatePick, place: place ?? null, onPlacePick, onEmptyTap });
  if (now !== props.current.now) props.current.nowAt = performance.now();
  props.current = { ...props.current, s, now, highlightId: highlightId ?? null, open, relocate: relocate ?? null, onRelocatePick, place: place ?? null, onPlacePick, onEmptyTap };
  const stateDirty = useRef(true);
  stateDirty.current = true;

  const setView = (next: View) => { view.current = clampCamera(next, size.current.w, size.current.h); dirty.current = true; };

  useImperativeHandle(ref, () => ({
    focus: (x, y, minZoom) => { inertia.current.active = false; const v = view.current; setView({ x, y, z: minZoom ? Math.max(v.z, minZoom) : v.z }); },
    zoomBy: (f) => { const v = view.current; setView({ ...v, z: v.z * f }); },
    recenter: () => { const v = view.current; const t = playerTown(props.current.s); setView({ ...v, x: t.x, y: t.y }); },
    jumpToPalace: () => { const v = view.current; const pc = grandPalace(props.current.s); if (pc) setView({ x: pc.x, y: pc.y, z: Math.max(v.z, 0.7) }); },
    getView: () => ({ ...view.current }),
  }), []);

  useEffect(() => {
    if (focusReq) { const v = view.current; setView({ ...v, x: focusReq.x, y: focusReq.y }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusReq?.n]);

  useEffect(() => {
    const host = hostRef.current, canvas = canvasRef.current;
    if (!host || !canvas) return;
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    let contextTimer: ReturnType<typeof setTimeout> | null = null;
    setMapStuck(false);
    canvas.removeAttribute('data-ready');
    const retryMap = () => { if (!cancelled) setMapAttempt((n) => n + 1); };
    const failMap = () => {
      if (cancelled) return;
      if (mapAttempt === 0 && document.visibilityState !== 'hidden') retryMap();
      else setMapStuck(true);
    };
    const loadTimer = setTimeout(() => {
      if (cancelled || canvas.dataset.ready === '1') return;
      setMapStuck(true);
    }, 30_000);
    const onContextLost = (e: Event) => {
      e.preventDefault();
      if (contextTimer) clearTimeout(contextTimer);
      contextTimer = setTimeout(failMap, 3_000);
    };
    const onContextRestored = () => {
      if (contextTimer) { clearTimeout(contextTimer); contextTimer = null; }
    };
    const onResume = () => {
      if (cancelled || document.visibilityState === 'hidden') return;
      dirty.current = true; stateDirty.current = true;
      const app = appRef.current;
      if (app) { try { app.ticker.start(); } catch { failMap(); } }
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('pageshow', onResume);
    size.current = { w: host.clientWidth, h: host.clientHeight };

    (async () => {
      let created: Awaited<ReturnType<typeof createApp>>;
      try {
        created = await createApp(canvas, size.current.w, size.current.h);
      } catch (err) {
        console.warn('World Map renderer unavailable', err);
        clearTimeout(loadTimer);
        failMap();
        return;
      }
      const { app, kind } = created;
      if (cancelled) { app.destroy(true, { children: true }); return; }
      appRef.current = app;
      canvas.dataset.renderer = kind;
      const scene = new WorldScene(createFx());
      scene.reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      sceneRef.current = scene;
      app.stage.addChild(scene.world);
      const paths = new Set<string>();
      paths.add('world/overview.webp');
      for (const k of ['food', 'wood', 'stone', 'gold']) paths.add('nodes/' + k + '.webp');
      for (const k of ['goblin', 'harpy', 'gryphon', 'lion', 'orc', 'golem', 'wyvern', 'dragon']) paths.add('monsters/' + k + '.webp');
      for (const k of ['attack', 'gather', 'reinforce', 'scout']) paths.add('map/marches/' + k + '.webp');
      for (const k of [1, 2, 3, 4]) paths.add('city/castle_t' + k + '.webp');
      for (const k of ['citadel', 'gate_forest', 'gate_mountain', 'gate_outer', 'gate_promised', 'gate_river', 'sanctum_fury', 'sanctum_iron', 'shrine_forge', 'shrine_harvest', 'shrine_march', 'shrine_plenty', 'shrine_valor', 'shrine_wisdom', 'watch_tower', 'dock_front', 'dock_back']) paths.add('map/landmarks/' + k + '.webp');
      for (const k of ['alliance_fortress', 'alliance_fortress_red', 'alliance_fortress_green', 'alliance_fortress_purple', 'alliance_fortress_amber', 'frontier_watchpost', 'frontier_watchpost_red', 'frontier_watchpost_green', 'frontier_watchpost_purple', 'frontier_watchpost_amber']) paths.add('map/territory/' + k + '.webp');
      await scene.load([...paths]);
      clearTimeout(loadTimer);
      if (cancelled) return;
      setMapStuck(false);
      stateDirty.current = true;
      canvas.dataset.ready = '1';

      const hover = { x: 0, y: 0, on: false };
      const updateGhost = () => {
        const pl = props.current.place;
        if (pl && pl.active) {
          scene.setRelocationGhost(null);
          const at = hover.on ? hover : pl.pick;
          scene.setPlacementGhost(at ? { x: at.x, y: at.y, valid: pl.valid(at.x, at.y), radius: pl.radius, link: pl.link(at.x, at.y), outline: pl.outline?.(at.x, at.y) } : null);
          return;
        }
        scene.setPlacementGhost(null);
        const rl = props.current.relocate;
        if (!rl || !rl.active) { scene.setRelocationGhost(null); canvas.dataset.reloc = ''; return; }
        const at = hover.on ? hover : rl.pick;
        if (!at) { scene.setRelocationGhost(null); canvas.dataset.reloc = 'none'; return; }
        const valid = rl.valid(at.x, at.y);
        scene.setRelocationGhost({ x: at.x, y: at.y, valid, art: rl.art, level: rl.level });
        canvas.dataset.reloc = (valid ? 'valid' : 'blocked') + ',' + Math.round(at.x) + ',' + Math.round(at.y);
      };
      let lastCull = '';
      const applyCamera = () => {
        const v = view.current, sz = size.current;
        scene.world.position.set(sz.w / 2 - v.x * v.z, sz.h / 2 - v.y * v.z);
        scene.world.scale.set(v.z);
        const hw = sz.w / 2 / v.z, hh = sz.h / 2 / v.z;
        scene.setViewZoom(v.z);
        scene.setCull({ x0: v.x - hw, y0: v.y - hh, x1: v.x + hw, y1: v.y + hh });
        const key = [v.x.toFixed(1), v.y.toFixed(1), v.z.toFixed(3)].join(',');
        if (key !== lastCull) { lastCull = key; canvas.dataset.cam = key; }
      };

      let lastT = performance.now();
      app.ticker.add(() => {
        const t = performance.now();
        const dt = Math.min(50, t - lastT); lastT = t;
        const inr = inertia.current;
        if (inr.active) {
          const v = view.current;
          setView({ ...v, x: v.x - inr.vx * dt / v.z, y: v.y - inr.vy * dt / v.z });
          const decay = Math.exp(-dt / 220);
          inr.vx *= decay; inr.vy *= decay;
          if (Math.hypot(inr.vx, inr.vy) < 0.02) inr.active = false;
        }
        if (stateDirty.current) {
          stateDirty.current = false;
          const pr = props.current;
          scene.setInput({ s: pr.s, now: pr.now, highlightId: pr.highlightId });
        }
        if (dirty.current) { dirty.current = false; }
        applyCamera();
        const pr = props.current;
        scene.frame(t, Math.min(1000, t - pr.nowAt));
        updateGhost();
        canvas.dataset.frames = String(scene.stats.frames);
        canvas.dataset.particles = String(scene.stats.particles);
      });
      const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
      const onMq = () => { if (mq) scene.reducedMotion = mq.matches; };
      mq?.addEventListener?.('change', onMq);

      const ro = new ResizeObserver(() => {
        size.current = { w: host.clientWidth, h: host.clientHeight };
        app.renderer.resize(Math.max(1, size.current.w), Math.max(1, size.current.h));
        view.current = clampCamera(view.current, size.current.w, size.current.h);
        dirty.current = true;
      });
      ro.observe(host);

      // ---------------- pointer controls ----------------
      const pointers = new Map<number, { x: number; y: number }>();
      let drag: { x: number; y: number; vx: number; vy: number } | null = null;
      let moved = false;
      let pinch: number | null = null;
      let lastMove = { x: 0, y: 0, t: 0 };
      let vel = { x: 0, y: 0 };
      const local = (e: { clientX: number; clientY: number }) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      const zoomAt = (sx: number, sy: number, z2: number) => {
        const v = view.current, sz = size.current;
        const wx = v.x + (sx - sz.w / 2) / v.z, wy = v.y + (sy - sz.h / 2) / v.z;
        const nz = z2;
        setView({ z: nz, x: wx - (sx - sz.w / 2) / nz, y: wy - (sy - sz.h / 2) / nz });
      };
      const down = (e: PointerEvent) => {
        try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        inertia.current.active = false;
        if (pointers.size === 1) { moved = false; vel = { x: 0, y: 0 }; }
        const v = view.current;
        drag = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y };
        lastMove = { x: e.clientX, y: e.clientY, t: performance.now() };
      };
      const worldAt = (e: { clientX: number; clientY: number }) => {
        const pt = local(e);
        const v = view.current, sz = size.current;
        return { x: v.x + (pt.x - sz.w / 2) / v.z, y: v.y + (pt.y - sz.h / 2) / v.z };
      };
      const hoverMove = (e: PointerEvent) => {
        if (e.pointerType !== 'mouse' || pointers.size > 0) return;
        const w = worldAt(e);
        hover.x = w.x; hover.y = w.y; hover.on = true;
      };
      const hoverLeave = () => { hover.on = false; };
      const move = (e: PointerEvent) => {
        if (pointers.has(e.pointerId) && props.current.relocate?.active) hover.on = false;
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const v = view.current;
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinch && d > 0) {
            const mid = local({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
            zoomAt(mid.x, mid.y, v.z * (d / pinch));
          }
          pinch = d;
          moved = true;
          return;
        }
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!moved && Math.hypot(dx, dy) > 6) moved = true;
        if (moved) {
          setView({ ...v, x: drag.vx - dx / v.z, y: drag.vy - dy / v.z });
          const t = performance.now();
          const mdt = Math.max(1, t - lastMove.t);
          vel = { x: vel.x * 0.5 + ((e.clientX - lastMove.x) / mdt) * 0.5, y: vel.y * 0.5 + ((e.clientY - lastMove.y) / mdt) * 0.5 };
          lastMove = { x: e.clientX, y: e.clientY, t };
        }
      };
      const up = (e: PointerEvent) => {
        const wasTap = pointers.has(e.pointerId) && !moved && pointers.size === 1 && e.type === 'pointerup';
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 1) {
          const [rest] = [...pointers.values()];
          const v = view.current;
          drag = { x: rest.x, y: rest.y, vx: v.x, vy: v.y };
        } else if (pointers.size === 0) {
          drag = null;
          if (moved && performance.now() - lastMove.t < 80 && Math.hypot(vel.x, vel.y) > 0.15 && !scene.reducedMotion) {
            inertia.current = { vx: vel.x, vy: vel.y, active: true };
          }
        }
        if (wasTap) {
          const { x: wx, y: wy } = worldAt(e);
          if (props.current.place?.active) {
            hover.on = false;
            props.current.onPlacePick?.(Math.round(wx), Math.round(wy));
            return;
          }
          if (props.current.relocate?.active) {
            hover.on = false;
            props.current.onRelocatePick?.(Math.round(wx), Math.round(wy));
            return;
          }
          const hit = scene.hitTest(wx, wy);
          if (hit) props.current.open(hit.id, hit.type);
          else props.current.onEmptyTap?.(Math.round(wx), Math.round(wy));
        }
      };
      const wheel = (e: WheelEvent) => {
        e.preventDefault();
        inertia.current.active = false;
        const pt = local(e);
        const v = view.current;
        const unit = e.deltaMode === 1 ? 16 : 1;
        const f = Math.exp(-e.deltaY * unit * 0.0015);
        zoomAt(pt.x, pt.y, v.z * f);
      };
      canvas.addEventListener('pointerdown', down);
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
      canvas.addEventListener('wheel', wheel, { passive: false });
      canvas.addEventListener('pointermove', hoverMove);
      canvas.addEventListener('pointerleave', hoverLeave);

      cleanup = () => {
        mq?.removeEventListener?.('change', onMq);
        ro.disconnect();
        canvas.removeEventListener('pointerdown', down);
        canvas.removeEventListener('pointermove', move);
        canvas.removeEventListener('pointerup', up);
        canvas.removeEventListener('pointercancel', up);
        canvas.removeEventListener('wheel', wheel);
        canvas.removeEventListener('pointermove', hoverMove);
        canvas.removeEventListener('pointerleave', hoverLeave);
        sceneRef.current = null;
        appRef.current = null;
        try { app.destroy(true, { children: true }); } catch { /* ignore */ }
        scene.destroy();
      };
    })();

    return () => {
      cancelled = true;
      clearTimeout(loadTimer);
      if (contextTimer) clearTimeout(contextTimer);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('pageshow', onResume);
      cleanup?.();
    };
  }, [mapAttempt]);

  return (
    <div ref={hostRef} className="pixi-map-host" aria-label="World Map">
      <canvas key={mapAttempt} ref={canvasRef} className="pixi-map" />
      {mapStuck && <RecoveryNotice text="The map has not finished loading." retry={() => setMapAttempt((n) => n + 1)} />}
      {s.multiplayer && (
        <div className="mp-human-legend" title="Castles of other players are shown in yellow.">
          <i />Yellow = player
        </div>
      )}
    </div>
  );
});
