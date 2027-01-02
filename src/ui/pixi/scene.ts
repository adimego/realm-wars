import { isWarTerritory } from './territoryBorders';
import { warEnemies, relationAllianceOf } from '../../game/sim/allianceWars';
import { structureAllianceName } from '../../game/sim/kingdom';
import { Application, Assets, Container, Graphics, Sprite, Text, Texture, type TextStyleOptions } from 'pixi.js';
import type { GameState } from '../../game/sim/types';
import {
  playerTown, gatesOf, towersOf, holderLabelOf, heldBySameAlliance,
  palaceStatus, landmarkDef, barrierTypeOf, BARRIER_GATE_LABEL,
  docksOf, effectiveDockTariffPct,
} from '../../game/sim/engine';
import { isAlly, landmarkHeldByAlly, allianceTag } from '../../game/sim/alliances';
import { castleVisualTier } from '../../game/sim/castleTier';
import { MAP_W, MAP_H, NODE_NAMES } from '../../game/config/world';
import { maskBlockedAt } from '../../game/config/zoneMask';
import { dockOrientation, type DockOrientation } from './dockOrientation';
import { dockShoreSite } from '../../game/config/dockShores';
import { ZONES, zoneCenter } from '../../game/sim/kingdom';
import { pathLength, pointAlongPath } from '../../game/sim/pathing';

import { asset, NODE_ART, LANDMARK_ART, monsterArt, castleTierArt, marchArt, STRONGHOLD_ART, DOCK_ART } from '../assets';
import { dur } from '../format';
import { ParticlePool, makeMotionTextures, mulberry, type MotionTextures } from './motion';
import { neutralGateTerritoryOutlines, territoryOutlines, territoryFillShapes, territoryColorOf, territorySprite, TERRITORY_HEX } from './territoryBorders';
import { allStructures, connectivityOf, radiusOf, gateTerritoryStatus, structureById, pendingFortressMoves } from '../../game/sim/territory';
import { allianceNameOf, paintedGateCenter } from '../../game/sim/kingdom';

export type MapTargetType = 'node' | 'monster' | 'town' | 'landmark' | 'gate' | 'tower' | 'dock' | 'territory';

const FONT = "'Trebuchet MS', 'Segoe UI', system-ui, sans-serif";
const DPR = () => Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);

// ---------------------------------------------------------------- generated gradient textures
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): Texture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  draw(g);
  return Texture.from(c);
}

/** Soft white radial falloff (tinted per use) for elliptical ground shadows and halos. */
function softEllipse(): Texture {
  return canvasTexture(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.45, 'rgba(255,255,255,0.62)');
    r.addColorStop(0.74, 'rgba(255,255,255,0)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  });
}

/** Radial ring: transparent centre, bright band near the rim, fading out (palace aura / shield dome edge). */
function ringTexture(stops: [number, string][]): Texture {
  return canvasTexture(512, 512, (g) => {
    const r = g.createRadialGradient(256, 256, 0, 256, 256, 256);
    for (const [o, c] of stops) r.addColorStop(o, c);
    g.fillStyle = r; g.fillRect(0, 0, 512, 512);
  });
}

interface Fx { soft: Texture; aura: Record<Tone, Texture>; dome: Texture; owned: Texture[] }
type Tone = 'neutral' | 'mine' | 'ally' | 'rival';

function makeFx(): Fx {
  const auraStops = (rgb: string, peak: number): [number, string][] => [
    [0, 'rgba(' + rgb + ',0)'], [0.62, 'rgba(' + rgb + ',0)'], [0.8, 'rgba(' + rgb + ',0.55)'], [0.88, 'rgba(' + rgb + ',' + peak + ')'], [0.97, 'rgba(' + rgb + ',0)'], [1, 'rgba(' + rgb + ',0)'],
  ];
  return {
    soft: softEllipse(),
    aura: {
      neutral: ringTexture(auraStops('240,200,96', 0.75)),
      mine: ringTexture(auraStops('60,125,215', 0.8)),
      ally: ringTexture(auraStops('45,180,160', 0.8)),
      rival: ringTexture(auraStops('220,75,55', 0.8)),
    },
    dome: ringTexture([
      [0, 'rgba(170,220,255,0.10)'], [0.62, 'rgba(140,200,255,0.16)'], [0.84, 'rgba(120,190,255,0.34)'], [0.91, 'rgba(210,240,255,0.55)'], [0.97, 'rgba(160,215,255,0)'], [1, 'rgba(160,215,255,0)'],
    ]),
    owned: [],
  };
}

// ---------------------------------------------------------------- pills / labels
interface PillStyle { bg: string; fg: string; border: string; size: number; weight?: string; borderW?: number }
const PILL = {
  gold: { bg: '#ffe08a', fg: '#3a2008', border: '#8a5414', size: 11 },
  mine: { bg: '#2a568f', fg: '#fdf6e3', border: '#17365c', size: 11 },
  rival: { bg: '#a8281a', fg: '#fdf6e3', border: '#7a1f10', size: 11 },
  human: { bg: '#ffd21f', fg: '#3a2600', border: '#8a5a00', size: 11, borderW: 2 },
  ally: { bg: '#1f8a7c', fg: '#fffbe8', border: '#e0b64a', size: 11 },
  mon: { bg: '#efe3c6', fg: '#3b2712', border: '#8a6a3a', size: 11 },
  boss: { bg: '#ffd24a', fg: '#4a2a00', border: '#9a6410', size: 12, borderW: 2 },
  lmNeutral: { bg: '#efe3c6', fg: '#3a2410', border: '#b08a3e', size: 11 },
  lmMine: { bg: '#2f6fc0', fg: '#ffffff', border: '#f0c860', size: 11 },
  lmRival: { bg: '#c8392a', fg: '#ffffff', border: '#f0c860', size: 11 },
  lmAlly: { bg: '#1f8a7c', fg: '#fffbe8', border: '#e0b64a', size: 11 },
  eta: { bg: '#ffe08a', fg: '#3a2008', border: '#8a5414', size: 10 },
} satisfies Record<string, PillStyle>;

function mkText(text: string, size: number, fill: string, weight = '900'): Text {
  const style: TextStyleOptions = { fontFamily: FONT, fontSize: size, fontWeight: weight as TextStyleOptions['fontWeight'], fill, align: 'center' };
  const t = new Text({ text, style, resolution: DPR() * 2 });
  t.anchor.set(0.5);
  return t;
}

/** Rounded pill with centred text; origin at its centre. */
function pill(text: string, st: PillStyle, sub?: string, subSize = 9): Container {
  const c = new Container();
  const main = mkText(text, st.size, st.fg, st.weight ?? '900');
  const lines: Text[] = [main];
  let small: Text | null = null;
  if (sub) { small = mkText(sub, subSize, st.fg, '700'); small.alpha = 0.92; lines.push(small); }
  const padX = sub ? 8 : 6;
  const lh = st.size + 4;
  const slh = subSize + 4;
  const w = Math.max(12, ...lines.map((t) => t.width)) + padX * 2 + 2;
  const h = lh + (small ? slh : 0) + 2;
  const bw = st.borderW ?? 1.5;
  const g = new Graphics();
  g.roundRect(-w / 2, -h / 2 + 1.5, w, h, h / 2).fill({ color: 0x3c2305, alpha: 0.4 });
  g.roundRect(-w / 2, -h / 2, w, h, h / 2).fill(st.bg).stroke({ color: st.border, width: bw, alignment: 1 });
  c.addChild(g);
  if (small) {
    main.y = -h / 2 + 1 + lh / 2;
    small.y = -h / 2 + 1 + lh + slh / 2;
  }
  c.addChild(main);
  if (small) c.addChild(small);
  (c as Container & { pillW?: number; pillH?: number }).pillW = w;
  (c as Container & { pillW?: number; pillH?: number }).pillH = h;
  return c;
}
const pillSize = (c: Container) => ({ w: (c as Container & { pillW?: number }).pillW ?? c.width, h: (c as Container & { pillH?: number }).pillH ?? c.height });

const CREST_COLOR: Record<string, string> = { iron: '#8d8f94', silver: '#d9dde3', gold: '#f2c14e', imperial: '#ffd766' };
/** Tiny castle-tier crest shield drawn beside the castle level. */
function crest(level: number): Graphics {
  const t = castleVisualTier(level);
  const g = new Graphics();
  const k = 0.45;
  if (t.tier === 4) g.poly([3, 6, 5.5, 2.5, 8, 5, 10, 1.5, 12, 5, 14.5, 2.5, 17, 6].map((v) => v * k)).fill('#fff1b0');
  g.poly([2, 5, 18, 5, 18, 13, 14, 21.5, 10, 23, 6, 21.5, 2, 13].map((v) => v * k)).fill(CREST_COLOR[t.crest] ?? '#d9dde3').stroke({ color: 'rgba(40,20,5,.75)', width: 0.8 });
  g.star(10 * k, 13 * k, 5, 4.2 * k, 1.9 * k).fill({ color: 0xfffae6, alpha: 0.9 });
  g.pivot.set(4.5, 5.5);
  return g;
}

// ---------------------------------------------------------------- scene objects
interface Hit { id: string; type: MapTargetType; x0: number; y0: number; x1: number; y1: number; depth: number }

interface Obj {
  id: string;
  root: Container;
  label: Container | null;
  x: number; y: number;
  pad: number;
  hit: Hit | null;
  ringR: number;
  objKind?: 'node' | 'monster' | 'boss' | 'castle' | 'landmark' | 'gate' | 'tower' | 'dock' | 'territory';
  anim?: ObjAnim;
}

type ObjAnim =
  | { kind: 'monster'; sp: Sprite; sh: Sprite; fly: boolean; baseY: number; shW: number; shH: number; shA: number; phase: number }
  | { kind: 'landmark'; halo: Sprite; baseA: number; phase: number }
  | { kind: 'castle'; glow: Sprite; friendly: boolean; phase: number }
  | { kind: 'gate'; glow: Sprite; phase: number }
  | { kind: 'tower'; glow: Sprite; phase: number };

interface Brazier { x: number; y: number; glow: Sprite; phase: number }
interface SiegeSpot { id: string; x: number; y: number; r: number; acc: number; volley: number }

/** Grand Palace brazier flames, in palace-local coordinates (sprite 668px wide, top at -363). */
const PALACE_BRAZIERS: [number, number][] = [
  [-125, -63], [113, -59], [-301, 50], [298, 61], [-256, 111], [251, 109],
  [-182, 162], [-100, 169], [87, 169], [171, 162],
];

/** Sunlit water spots sampled from the painted biome streams (world coordinates). */
const WATER_GLINTS: [number, number][] = [
  [3824, 1520], [3104, 1664], [4256, 1664], [2672, 1808], [1232, 1952],
  [2384, 2096], [2096, 2528], [2096, 2960], [4976, 2384], [4976, 2960],
  [2384, 3248], [4832, 3248], [2672, 3536], [4544, 3536], [3104, 3680],
  [4256, 3680], [4688, 4400], [3104, 4688], [4688, 5120],
];

const FLYING = /harpy|gryphon|wyvern|dragon|skyfang/i;

export interface SceneInput { s: GameState; now: number; highlightId: string | null }

export class WorldScene {
  readonly world = new Container();
  private ground = new Container();
  private territoryLayer = new Container();
  private territoryDyn: { st: string; ring: Graphics; flame: Container; bar: Graphics; startedAt: number; endsAt: number; move?: { root: Container; tag: Container; text: string; top: number } }[] = [];
  private routes = new Graphics();
  private routeGlow = new Graphics();
  private calmRouteSig: string | null = null;
  private objects = new Container();
  private labels = new Container();
  private strategicLayer = new Container();
  private zoneLabelsLayer = new Container();
  private viewZoom = 0.7;
  private strategicBadges: { id: string; x: number; y: number; root: Container }[] = [];
  private zoneLabelsBuilt = false;
  private marchLayer = new Container();
  private highlight = new Container();
  private fx: Fx;
  private tex = new Map<string, Texture>();
  private objs = new Map<string, Obj>();
  private marches = new Map<string, { root: Container; sprite: Sprite; tag: Container | null; tagText: string; baseY: number; phase: number; moving: boolean; dirX: number; dirY: number; gx: number; gy: number }>();
  private hits: Hit[] = [];
  private staticSig = '';
  private routeSig = '';
  private input: SceneInput | null = null;
  private palaceFx: { siege: Container | null; dome: Container | null; aura: Sprite | null; braziers: Brazier[] } = { siege: null, dome: null, aura: null, braziers: [] };
  private ring: Container;
  private ringGfx: Graphics;
  private highlightKey = '';
  reducedMotion = false;
  cull: { x0: number; y0: number; x1: number; y1: number } | null = null;
  // Stage 3 motion
  private mt: MotionTextures;
  private pool: ParticlePool;
  private clouds = new Container();
  private siegeGlowLayer = new Container();
  private cloudSprites: { sp: Sprite; speed: number; y: number; w: number }[] = [];
  private glints: { sp: Sprite; phase: number; period: number; base: number }[] = [];
  private siegeSpots: SiegeSpot[] = [];
  private siegeGlows = new Map<string, Sprite>();
  private lastFrameT = -1;
  private prevMarches = new Map<string, { x: number; y: number; tx: number; ty: number; kind: string; phase: string; f: number }>();
  private dustAcc = new Map<string, number>();
  private bursts: { x: number; y: number; at: number }[] = [];
  // Castle relocation placement ghost
  private ghost = new Container();
  private ghostRing = new Graphics();
  private ghostBody = new Container();
  private ghostKey = '';
  /** Debug counters (read by verification scripts). */
  stats = { frames: 0, particles: 0, spawned: 0, animated: 0 };

  constructor(fx: Fx) {
    this.fx = fx;
    this.mt = makeMotionTextures();
    this.pool = new ParticlePool(this.mt);
    this.objects.sortableChildren = true;
    this.labels.sortableChildren = true;
    this.ring = new Container();
    this.ringGfx = new Graphics();
    this.ring.addChild(this.ringGfx);
    this.highlight.addChild(this.ring);
    this.ring.visible = false;
    this.clouds.eventMode = 'none';
    // Cloud shadows drift over the terrain but under every map object, so they never hide gameplay.
    this.siegeGlowLayer.eventMode = 'none';
    this.ghost.eventMode = 'none'; this.ghost.visible = false;
    this.ghost.addChild(this.ghostRing, this.ghostBody);
    this.world.addChild(this.ground, this.territoryLayer, this.clouds, this.routeGlow, this.routes, this.objects, this.marchLayer, this.siegeGlowLayer, this.pool.layer, this.highlight, this.ghost, this.labels, this.zoneLabelsLayer, this.strategicLayer);
  }

  texture(path: string): Texture {
    return this.tex.get(path) ?? Texture.EMPTY;
  }

  async load(paths: string[]): Promise<void> {
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const all = Promise.all(paths.map(async (p) => {
      try {
        const t = await Assets.load<Texture>({ alias: p, src: asset(p) });
        this.tex.set(p, t);
      } catch { /* missing art: leave empty */ }
    }));
    await Promise.race([
      all,
      new Promise<void>((resolve) => { timer = setTimeout(() => { timedOut = true; resolve(); }, 35_000); }),
    ]);
    if (timer) clearTimeout(timer);
    if (timedOut) {
      void all.then(() => {
        if (!this.world.destroyed) this.staticSig = '';
      });
    }
  }

  private sprite(path: string, w: number): Sprite {
    const t = this.texture(path);
    const sp = new Sprite(t);
    sp.anchor.set(0.5);
    const tw = t.width || 1, th = t.height || 1;
    sp.width = w; sp.height = w * th / tw;
    return sp;
  }

  private shadow(w: number, h: number, color: number, alpha: number): Sprite {
    const sp = new Sprite(this.fx.soft);
    sp.anchor.set(0.5);
    sp.width = w; sp.height = h;
    sp.tint = color; sp.alpha = alpha;
    return sp;
  }

  // -------------------------------------------------------------- static objects
  setInput(inp: SceneInput) {
    this.input = inp;
    const sig = staticSig(inp);
    if (sig !== this.staticSig) { this.staticSig = sig; this.rebuildStatic(inp); this.buildStrategicBadges(inp.s); }
    const rs = routesSig(inp.s);
    if (rs !== this.routeSig) { this.routeSig = rs; this.drawRoutes(inp.s); }
    // Draw saved fire and construction progress immediately, including the first state after reopening.
    this.animateTerritory(inp.s, inp.now);
    this.syncMarches(inp);
    this.collectSieges(inp.s);
    this.syncHighlight(inp);
    this.applyCull();
  }

  private clearObjects() {
    for (const o of this.objs.values()) { o.root.destroy({ children: true }); o.label?.destroy({ children: true }); }
    this.objs.clear();
    this.palaceFx = { siege: null, dome: null, aura: null, braziers: [] };
  }

  private add(o: Obj, z: number) {
    o.root.zIndex = z;
    this.objects.addChild(o.root);
    if (o.label) { o.label.zIndex = z; this.labels.addChild(o.label); }
    this.objs.set(o.id, o);
  }

  private rebuildStatic(inp: SceneInput) {
    const { s } = inp;
    this.clearObjects();
    this.hits = [];
    if (this.ground.children.length === 0) this.buildGround();
    const tag = allianceTag(s);

    // Resource nodes
    for (const n of s.nodes) {
      if (n.respawnAt !== null) continue;
      const w = 62 + n.tier * 9;
      const sp = this.sprite(NODE_ART[n.kind], w);
      const h = sp.height;
      const root = new Container(); root.position.set(n.x, n.y);
      const sh = this.shadow(w * 1.18, w * 0.5, 0xb0c434, 0.5); sh.y = 0.22 * h - 6;
      const sh2 = this.shadow(w * 0.9, w * 0.36, 0x323e08, 0.42); sh2.y = sh.y + 1;
      root.addChild(sh, sh2, sp);
      const top = -0.78 * (h + 1 + 18) + h; // sprite bottom relative to anchor (tag below)
      sp.y = top - h / 2; sh.y += top; sh2.y += top;
      const lb = pill(String(n.tier) + (n.gathererMarchId ? ' ⛏' : ''), PILL.gold);
      const ps = pillSize(lb);
      lb.position.set(n.x, n.y + top + 7 + ps.h / 2);
      const hit: Hit = { id: n.id, type: 'node', x0: n.x - w * 0.55, x1: n.x + w * 0.55, y0: n.y + top - h - 6, y1: lb.y + ps.h / 2 + 2, depth: n.y };
      this.hits.push(hit);
      this.add({ id: n.id, root, label: lb, x: n.x, y: n.y, pad: 120, hit, ringR: Math.max(w, h) * 0.75, objKind: 'node' }, n.y);
      void NODE_NAMES;
    }

    // Monsters
    for (const m of s.monsters) {
      if (!m.alive) continue;
      const w = m.boss ? 124 : Math.round(44 + m.level * 4.2);
      const sp = this.sprite(monsterArt(m), w);
      const h = sp.height;
      const root = new Container(); root.position.set(m.x, m.y);
      const lb = pill((m.boss ? '👑 ' : '') + m.level, m.boss ? PILL.boss : PILL.mon);
      const ps = pillSize(lb);
      const top = -0.78 * (h + 1 + ps.h) + h;
      sp.y = top - h / 2;
      if (m.boss) { const glow = this.shadow(w * 1.35, w * 1.35, 0xffcc3c, 0.62); glow.y = top - h * 0.58 + 0; root.addChild(glow); }
      const sh = this.shadow(w * 1.12, w * 0.34, 0x222a04, 0.7); sh.y = top + 2;
      root.addChild(sh, sp);
      const fly = FLYING.test(m.kind) || FLYING.test(m.art ?? '') || FLYING.test(monsterArt(m));
      const anim: ObjAnim = { kind: 'monster', sp, sh, fly, baseY: sp.y, shW: sh.width, shH: sh.height, shA: sh.alpha, phase: hashPhase(m.id) };
      lb.position.set(m.x, m.y + top + 7 + ps.h / 2);
      const hit: Hit = { id: m.id, type: 'monster', x0: m.x - w * 0.55, x1: m.x + w * 0.55, y0: m.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: m.y };
      this.hits.push(hit);
      this.add({ id: m.id, root, label: lb, x: m.x, y: m.y, pad: 140, hit, ringR: Math.max(w, h) * 0.78, objKind: m.boss ? 'boss' : 'monster', anim }, m.y);
    }

    // Towns / castles
    for (const t of s.towns) {
      const mine = t.owner === 'player';
      const ally = !mine && isAlly(s, t.owner);
      // Multiplayer: other real players get a yellow marker + label (yellow wins over ally colour).
      const human = !mine && !!s.multiplayer && t.isHuman === true;
      const lvl = t.buildings.castle;
      const w = 96 + lvl * 4;
      const sp = this.sprite(castleTierArt(lvl), w);
      const h = sp.height;
      const root = new Container(); root.position.set(t.x, t.y);
      const text = (mine ? (tag ? '[' + tag + '] ★ ' : '★ ') : ally && tag ? '[' + tag + '] 🤝 ' : '') + lvl;
      const lb = pill(human ? t.name + ' · ' + text : text, mine ? PILL.mine : human ? PILL.human : ally ? PILL.ally : PILL.rival);
      const cr = crest(lvl);
      const ps = pillSize(lb);
      lb.addChild(cr);
      cr.position.set(ps.w / 2 + 6, 0);
      const top = -0.78 * (h - 6 + ps.h) + h;
      sp.y = top - h / 2;
      const tier = castleVisualTier(lvl).tier;
      const sh = this.shadow(w * 1.18, w * 0.5, 0xb0c434, 0.5); sh.y = top - 4;
      const sh2 = this.shadow(w * 0.92, w * 0.36, 0x323e08, 0.42); sh2.y = top - 3;
      root.addChild(sh, sh2);
      if (tier >= 2) {
        const halo = this.shadow(w * (tier === 4 ? 1.25 : 1.1), h * 0.34, tier === 2 ? 0xd6dce6 : tier === 3 ? 0xf2c14e : 0xffd766, tier === 4 ? 0.7 : 0.52);
        halo.y = top - h * 0.17;
        root.addChild(halo);
      }
      root.addChild(sp);
      if (human) {
        // Bright yellow ground ring marking another real player's castle.
        const hr = new Graphics();
        hr.ellipse(0, top - 2, w * 0.56, w * 0.25).stroke({ color: 0x5a3a00, width: 8, alpha: 0.55 });
        hr.ellipse(0, top - 2, w * 0.56, w * 0.25).stroke({ color: 0xffd21f, width: 5, alpha: 1 });
        root.addChild(hr);
      }
      // Reigning Monarch: a crisp golden crown floating above the castle.
      if (s.landmarks?.some((l) => l.id === 'lm_citadel' && l.owner === t.owner)) {
        const crown = new Graphics();
        const cw = Math.max(18, w * 0.24), ch = cw * 0.62;
        crown.poly([-cw / 2, 0, -cw / 2, -ch * 0.55, -cw * 0.26, -ch * 0.2, 0, -ch, cw * 0.26, -ch * 0.2, cw / 2, -ch * 0.55, cw / 2, 0]).fill(0xffd23f).stroke({ width: 1.6, color: 0x7a4b08 });
        crown.rect(-cw / 2, -ch * 0.18, cw, ch * 0.18).fill(0xf2b72a);
        for (const [jx, jy] of [[-cw / 2, -ch * 0.55], [0, -ch], [cw / 2, -ch * 0.55]] as const) crown.circle(jx, jy, cw * 0.08).fill(0xfff1b0).stroke({ width: 1, color: 0x7a4b08 });
        crown.circle(0, -ch * 0.09, cw * 0.06).fill(0xd8323c);
        crown.position.set(0, top - h - 3);
        root.addChild(crown);
      }
      let anim: ObjAnim | undefined;
      if (mine || ally) {
        // warm torch glow at the castle gate / banner shimmer
        const glow = new Sprite(this.mt.soft); glow.anchor.set(0.5);
        glow.width = w * 0.42; glow.height = w * 0.42; glow.tint = 0xffc45a; glow.alpha = 0.45;
        glow.blendMode = 'add'; glow.position.set(0, top - h * 0.2);
        root.addChild(glow);
        anim = { kind: 'castle', glow, friendly: true, phase: hashPhase(t.id) };
      }
      lb.position.set(t.x, t.y + top - 6 + ps.h / 2);
      const hit: Hit = { id: t.id, type: 'town', x0: t.x - w * 0.52, x1: t.x + w * 0.52, y0: t.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: t.y };
      this.hits.push(hit);
      this.add({ id: t.id, root, label: lb, x: t.x, y: t.y, pad: 160, hit, ringR: Math.max(w, h) * 0.75, objKind: 'castle', anim }, t.y);
    }

    // Landmarks
    const phase = palaceStatus(s, s.lastTick).phase;
    for (const lm of s.landmarks ?? []) {
      const def = landmarkDef(lm);
      const ally = landmarkHeldByAlly(s, lm);
      const own: Tone = lm.owner === null ? 'neutral' : lm.owner === 'player' ? 'mine' : ally ? 'ally' : 'rival';
      const holder = own === 'mine' ? 'You' : own === 'ally' ? (tag ? '[' + tag + '] ' : '') + 'Ally' : own === 'rival' ? 'Rival' : 'Neutral';
      const palace = lm.id === 'lm_citadel';
      const lst: PillStyle = own === 'mine' ? PILL.lmMine : own === 'ally' ? PILL.lmAlly : own === 'rival' ? PILL.lmRival : PILL.lmNeutral;
      const lb = pill((own === 'ally' ? '🤝 ' : '') + def.icon + ' ' + def.name, lst, holder + ' · ' + def.buffText);
      const ps = pillSize(lb);
      const root = new Container(); root.position.set(lm.x, lm.y);
      if (palace) {
        // The Grand Palace is painted into the plaza; only glow, shield and banner are drawn on top.
        const aura = new Sprite(this.fx.aura[own]); aura.anchor.set(0.5); aura.width = 520; aura.height = 460; aura.position.set(0, -10);
        root.addChild(aura);
        this.palaceFx.aura = aura;
        for (const [bx, by] of PALACE_BRAZIERS) {
          const glow = new Sprite(this.mt.soft); glow.anchor.set(0.5);
          glow.width = 62; glow.height = 54; glow.tint = 0xffb23c; glow.alpha = 0.55; glow.blendMode = 'add';
          glow.position.set(bx, by - 4);
          root.addChild(glow);
          this.palaceFx.braziers.push({ x: bx, y: by - 8, glow, phase: hashPhase(bx + ':' + by) });
        }
        const shielded = phase === 'locked' || phase === 'vanguard';
        const siege = phase === 'siege' || phase === 'final';
        if (shielded) {
          const dome = new Sprite(this.fx.dome); dome.anchor.set(0.5); dome.width = 540; dome.height = 500; dome.position.set(0, -16);
          const rim = new Graphics(); rim.ellipse(0, -16, 268, 246).stroke({ color: 0xbee6ff, width: 3, alpha: 0.35 });
          const domeWrap = new Container();
          domeWrap.addChild(dome, rim);
          root.addChild(domeWrap);
          this.palaceFx.dome = dome;
        }
        if (siege) {
          const ring = new Graphics();
          ring.ellipse(0, 20, 250, 175).stroke({ color: 0xff6030, width: 7, alpha: 0.85 });
          ring.ellipse(0, 20, 262, 186).stroke({ color: 0xff6e28, width: 14, alpha: 0.22 });
          root.addChild(ring);
          this.palaceFx.siege = ring;
        }
        lb.position.set(lm.x, lm.y - 250 - ps.h / 2);
        const hit: Hit = { id: lm.id, type: 'landmark', x0: lm.x - 250, x1: lm.x + 250, y0: lm.y - 250 - ps.h, y1: lm.y + 190, depth: lm.y };
        this.hits.push(hit);
        this.add({ id: lm.id, root, label: lb, x: lm.x, y: lm.y, pad: 560, hit, ringR: 250, objKind: 'landmark' }, lm.y);
        continue;
      }
      const w = def.tier === 'sanctum' ? 108 : 88;
      const sp = this.sprite(LANDMARK_ART[lm.key], w);
      const h = sp.height;
      const top = -0.78 * (h + 2 + ps.h) + h;
      sp.y = top - h / 2;
      const hw = def.tier === 'sanctum' ? 156 : 128, hh = def.tier === 'sanctum' ? 54 : 46;
      const haloCol = own === 'mine' ? 0x468ce6 : own === 'ally' ? 0x3cc8b4 : own === 'rival' ? 0xeb5a46 : 0xfad670;
      const halo = this.shadow(hw, hh, haloCol, 0.9); halo.y = top + 6;
      const sh = this.shadow(hw * 0.8, hh * 0.8, 0x222a04, 0.5); sh.y = top + 4;
      root.addChild(halo, sh, sp);
      const lmAnim: ObjAnim = { kind: 'landmark', halo, baseA: halo.alpha, phase: hashPhase(lm.id) };
      lb.position.set(lm.x, lm.y + top + 2 + ps.h / 2);
      const hit: Hit = { id: lm.id, type: 'landmark', x0: lm.x - Math.max(w, ps.w) * 0.55, x1: lm.x + Math.max(w, ps.w) * 0.55, y0: lm.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: lm.y };
      this.hits.push(hit);
      this.add({ id: lm.id, root, label: lb, x: lm.x, y: lm.y, pad: 260, hit, ringR: Math.max(w, h) * 0.8, objKind: 'landmark', anim: lmAnim }, lm.y);
    }

    // Gates
    for (const g of gatesOf(s)) {
      const tone = ownerTone(s, g.owner);
      // Anchor the hotspot, banner and hitbox on the gatehouse painted into the background.
      const pc = paintedGateCenter(g);
      const gx = pc.x, gy = pc.y;
      // Painted bridge / gatehouse is the structure. Only a hotspot ring and floating banner are drawn.
      const lb = pill('⛩ ' + (g.kind === 'promised' ? 'Promised Land Gate' : BARRIER_GATE_LABEL[barrierTypeOf(g)]), strongholdPill(tone), holderLabelOf(s, g.owner), 9);
      const ps = pillSize(lb);
      const root = new Container(); root.position.set(gx, gy);
      const haloCol = tone === 'mine' ? 0x468ce6 : tone === 'ally' ? 0x3cc8b4 : tone === 'rival' ? 0xeb5a46 : 0xfad670;
      const ring = new Graphics();
      ring.ellipse(0, 0, 78, 46).stroke({ color: haloCol, width: 3, alpha: 0.55 });
      ring.ellipse(0, 0, 86, 52).stroke({ color: haloCol, width: 8, alpha: 0.16 });
      root.addChild(ring);
      let gAnim: ObjAnim | undefined;
      if (tone === 'mine' || tone === 'ally') {
        const glow = new Sprite(this.mt.soft); glow.anchor.set(0.5);
        glow.width = 120; glow.height = 78; glow.tint = 0xffbe55; glow.alpha = 0.32; glow.blendMode = 'add';
        glow.position.set(0, 0);
        root.addChild(glow);
        gAnim = { kind: 'gate', glow, phase: hashPhase(g.id) };
      }
      lb.position.set(gx, gy - 78 - ps.h / 2);
      const gts = gateTerritoryStatus(s, g.id);
      if (gts.touching && gts.label) {
        const badge = pill('⚑ ' + gts.label, PILL.gold);
        const bs = pillSize(badge);
        badge.position.set(gx, gy - 78 - ps.h - bs.h / 2 - 3);
        root.addChild(badge);
        ring.ellipse(0, 0, 92, 56).stroke({ color: 0x5be36a, width: 4, alpha: 0.8 });
      }
      const hit: Hit = { id: g.id, type: 'gate', x0: gx - Math.max(96, ps.w * 0.52), x1: gx + Math.max(96, ps.w * 0.52), y0: gy - 78 - ps.h, y1: gy + 58, depth: gy };
      this.hits.push(hit);
      this.add({ id: g.id, root, label: lb, x: gx, y: gy, pad: 220, hit, ringR: 92, objKind: 'gate', anim: gAnim }, gy);
    }

    // Watch-towers
    const locked = palaceStatus(s, s.lastTick).phase === 'locked';
    for (const t of towersOf(s)) {
      const tone = ownerTone(s, t.owner);
      const w = 84;
      const sp = this.sprite(STRONGHOLD_ART.watch_tower, w);
      const h = sp.height;
      const lb = pill((locked ? '🛡️ ' : '🗼 ') + t.name, strongholdPill(tone), holderLabelOf(s, t.owner), 9);
      const ps = pillSize(lb);
      const top = -0.78 * (h - 6 + ps.h) + h;
      sp.y = top - h / 2;
      const root = new Container(); root.position.set(t.x, t.y);
      const haloCol = tone === 'mine' ? 0x468ce6 : tone === 'ally' ? 0x3cc8b4 : tone === 'rival' ? 0xeb5a46 : 0xfad670;
      const halo = this.shadow(104, 40, haloCol, 0.9); halo.y = top + 6;
      const sh = this.shadow(84, 32, 0x222a04, 0.5); sh.y = top + 4;
      root.addChild(halo, sh, sp);
      let tAnim: ObjAnim | undefined;
      if (tone === 'mine' || tone === 'ally') {
        const glow = new Sprite(this.mt.soft); glow.anchor.set(0.5);
        glow.width = w * 0.55; glow.height = w * 0.5; glow.tint = 0xffb84a; glow.alpha = 0.38; glow.blendMode = 'add';
        glow.position.set(0, top - h * 0.78);
        root.addChild(glow);
        tAnim = { kind: 'tower', glow, phase: hashPhase(t.id) };
      }
      lb.position.set(t.x, t.y + top - 6 + ps.h / 2);
      const hit: Hit = { id: t.id, type: 'tower', x0: t.x - Math.max(w, ps.w) * 0.55, x1: t.x + Math.max(w, ps.w) * 0.55, y0: t.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: t.y };
      this.hits.push(hit);
      this.add({ id: t.id, root, label: lb, x: t.x, y: t.y, pad: 200, hit, ringR: Math.max(w, h) * 0.7, objKind: 'tower', anim: tAnim }, t.y);
    }
    // Trade Docks (shared Solo and Multiplayer map)
    for (const dk of docksOf(s)) {
      const tone = ownerTone(s, dk.owner);
      const tariff = effectiveDockTariffPct(dk);
      const sub = (dk.owner ? holderLabelOf(s, dk.owner) : 'Neutral') + ' · ' + tariff + '% tariff';
      const lb = pill('⚓ ' + dk.name, strongholdPill(tone), sub, 9);
      const ps = pillSize(lb);
      const root = new Container(); root.position.set(dk.x, dk.y);
      const haloCol = tone === 'mine' ? 0x468ce6 : tone === 'ally' ? 0x3cc8b4 : tone === 'rival' ? 0xeb5a46 : 0xfad670;
      let hit: Hit;
      let anim: ObjAnim | undefined;
      let ringR = 60;
      const shoreSite = dockShoreSite(dk);
      const orient = shoreSite ?? dockOrientation(dk.x, dk.y, this.texture('world/overview.webp'));
      const back = orient.back;
      const art = back ? DOCK_ART.back : DOCK_ART.front;
      const tex = this.texture(art);
      if (tex !== Texture.EMPTY) {
        const w = 120; // 1.36 times the previous Dock width
        const sp = this.sprite(art, w);
        const h = sp.height;
        const flip = orient.mirror ? -1 : 1;
        // Anchor where the pier meets the quay, keeping the quay on the inland side.
        const ax = back ? 0.576 : 0.56, ay = back ? 0.484 : 0.675;
        const qx = shoreSite ? (back ? 0.425 : 0.4) : (back ? 0.405 : 0.398);
        const qy = shoreSite ? (back ? 0.72 : 0.66) : (back ? 0.698 : 0.645);
        let quayX = (qx - ax) * w * flip, quayY = (qy - ay) * h;
        let finalW = w, finalH = h;
        let sx: number, sy: number;
        const shore = shoreSite ? 0 : Math.hypot((orient as DockOrientation).shoreX, (orient as DockOrientation).shoreY);
        if (shoreSite) {
          sx = shoreSite.quayX - quayX;
          sy = shoreSite.quayY - quayY;
        } else if (shore > 0) {
          const ux = (orient as DockOrientation).shoreX / shore, uy = (orient as DockOrientation).shoreY / shore;
          // Place the first third of the pier at the shoreline so the rest extends over water.
          const pierX = ((back ? 0.949 : 0.896) - ax) * w * flip;
          const pierY = ((back ? 0.236 : 0.935) - ay) * h;
          const pierLength = Math.hypot(pierX, pierY);
          const along = (pierX * ux + pierY * uy) / pierLength;
          const advance = Math.min(18, Math.max(0, pierLength * 0.35 * along));
          sx = (orient as DockOrientation).shoreX - ux * 4 + pierX / pierLength * advance;
          sy = (orient as DockOrientation).shoreY - uy * 4 + pierY / pierLength * advance;
          // Back away from the water if the quay itself would sit in blocked terrain.
          for (let n = 0; n < 20 && maskBlockedAt(dk.x + sx + quayX, dk.y + sy + quayY); n++) {
            sx -= ux * 4; sy -= uy * 4;
          }
        } else {
          sx = -quayX; sy = -quayY;
        }
        // Preserve nearby resource nodes when one is unusually close to a Dock.
        const nodes = s.nodes.filter((n) => n.respawnAt === null && Math.abs(n.x - dk.x) < 300 && Math.abs(n.y - dk.y) < 300);
        const spriteBounds = (width: number) => {
          const height = width * h / w;
          const x = sx, y = sy;
          const l = dk.x + x - (orient.mirror ? 1 - ax : ax) * width;
          const t = dk.y + y - ay * height;
          return { l, t, r: l + width, b: t + height };
        };
        const coversNode = (width: number) => {
          const q = spriteBounds(width);
          return nodes.filter((n) => {
            const nw = 62 + n.tier * 9;
            const nh = nw * (this.texture(NODE_ART[n.kind]).height || 1) / (this.texture(NODE_ART[n.kind]).width || 1);
            const bottom = n.y - 0.78 * (nh + 19) + nh;
            return q.l + width * 0.06 < n.x + nw * 0.42 && q.r - width * 0.06 > n.x - nw * 0.42
              && q.t + (q.b - q.t) * 0.12 < bottom && q.b - (q.b - q.t) * 0.04 > bottom - nh * 0.85;
          }).length;
        };
        let width = w;
        const initialOverlap = coversNode(w);
        if (initialOverlap > 0) {
          let bestOverlap = initialOverlap;
          for (const candidate of [112, 104, 96, 88]) {
            const overlap = coversNode(candidate);
            if (overlap < bestOverlap) { width = candidate; bestOverlap = overlap; }
            if (overlap === 0) break;
          }
        }
        if (width !== w) {
          const centerX = sx + quayX, centerY = sy + quayY;
          const ratio = width / w;
          sx = centerX - quayX * ratio;
          sy = centerY - quayY * ratio;
          quayX *= ratio; quayY *= ratio;
          finalW = width;
          finalH = h * ratio;
          sp.width = finalW; sp.height = finalH;
        }
        sp.anchor.set(ax, ay);
        sp.position.set(sx, sy);
        if (orient.mirror) sp.scale.x = -Math.abs(sp.scale.x);
        const left = sx - (orient.mirror ? 1 - ax : ax) * finalW;
        const right = left + finalW;
        const upper = sy - ay * finalH;
        const lower = upper + finalH;
        const centerX = sx + quayX, centerY = sy + quayY;
        const halo = this.shadow(172, 62, haloCol, 0.9); halo.position.set(centerX, centerY + 8);
        const sh = this.shadow(172 * 0.8, 62 * 0.8, 0x222a04, 0.5); sh.position.set(centerX, centerY + 6);
        root.addChild(halo, sh, sp);
        anim = { kind: 'landmark', halo, baseA: halo.alpha, phase: hashPhase(dk.id) };
        const labelX = (left + right) / 2;
        lb.position.set(dk.x + labelX, dk.y + lower + 2 + ps.h / 2);
        hit = { id: dk.id, type: 'dock',
          x0: dk.x + Math.min(left - 4, labelX - ps.w * 0.55),
          x1: dk.x + Math.max(right + 4, labelX + ps.w * 0.55),
          y0: dk.y + upper - 4, y1: lb.y + ps.h / 2 + 2, depth: dk.y };
        ringR = Math.max(finalW, finalH) * 0.8;
      } else {
        // Preserve a recognizable, clickable Dock if the painted texture fails to load.
        const halo = this.shadow(96, 38, haloCol, 0.85); halo.y = 14;
        const sh = this.shadow(78, 30, 0x162432, 0.55); sh.y = 12;
        const g = new Graphics();
        // Water basin
        g.ellipse(0, 10, 36, 15).fill({ color: 0x2a6f97, alpha: 0.92 }).stroke({ color: 0x89c2d9, width: 1.5, alpha: 0.8 });
        // Wooden pier planks
        g.roundRect(-24, -6, 48, 16, 4).fill({ color: 0x8c5a32 }).stroke({ color: 0x4a2c12, width: 1.5 });
        for (const px of [-14, -4, 6, 16]) g.moveTo(px, -6).lineTo(px, 10).stroke({ color: 0x5c381b, width: 1 });
        // Harbor post & crane/warehouse roof
        g.roundRect(-16, -26, 22, 20, 3).fill({ color: 0xb88b5a }).stroke({ color: 0x4a2c12, width: 1.5 });
        g.poly([-20, -26, -5, -38, 10, -26]).fill({ color: 0x7c3428 }).stroke({ color: 0x3d1912, width: 1.5 });
        // Mooring bollard & golden harbour lantern
        g.roundRect(14, -18, 5, 16, 2).fill({ color: 0x4a2c12 });
        g.circle(16.5, -20, 4).fill({ color: 0xffd166 }).stroke({ color: 0x8c5a32, width: 1 });
        root.addChild(halo, sh, g);
        lb.position.set(dk.x, dk.y + 18 + ps.h / 2);
        hit = { id: dk.id, type: 'dock', x0: dk.x - Math.max(48, ps.w * 0.55), x1: dk.x + Math.max(48, ps.w * 0.55), y0: dk.y - 44, y1: lb.y + ps.h / 2 + 4, depth: dk.y };
      }
      this.hits.push(hit);
      this.add({ id: dk.id, root, label: lb, x: dk.x, y: dk.y, pad: 260, hit, ringR, objKind: 'dock', anim }, dk.y);
    }

    // Alliance Fortresses & Frontier Watchposts
    this.territoryDyn = [];
    for (const st of allStructures(s)) {
      const color = territoryColorOf(s, st.allianceKey);
      const conn = connectivityOf(s, st.allianceKey).connected.has(st.id);
      const w = st.kind === 'fortress' ? 190 : 104;
      const sp = this.sprite(territorySprite(st.kind, color), w);
      const h = sp.height || w;
      const root = new Container(); root.position.set(st.x, st.y);
      sp.anchor.set(0.5, 1);
      sp.y = h * 0.28;
      if (st.status === 'building') sp.alpha = 0.6;
      if (st.status === 'ruined') { sp.alpha = 0.45; sp.tint = 0x8a8a8a; }
      else if (!conn && st.status !== 'building') sp.tint = 0xc8c8c8;
      root.addChild(sp);
      const who = structureAllianceName(s, st.id, st.allianceKey);
      const state = st.status === 'building' ? 'Building' : st.status === 'burning' ? '🔥 Burning' : st.status === 'ruined' ? 'Burned down' : !conn ? 'Disconnected' : st.footholdUntil && st.footholdUntil > s.lastTick ? 'Foothold' : 'Connected';
      const tone: PillStyle = st.allianceKey === 'player' ? PILL.lmMine : PILL.lmRival;
      const lb = pill((st.kind === 'fortress' ? '🏰 ' : '🗼 ') + (st.kind === 'fortress' ? 'Alliance Fortress' : 'Frontier Watchpost'), tone, who + ' · ' + state, 9);
      const ps = pillSize(lb);
      lb.position.set(st.x, st.y + h * 0.28 + 4 + ps.h / 2);
      if (st.status === 'building') {
        const ring = new Graphics();
        root.addChild(ring);
        this.territoryDyn.push({ st: st.id, ring, flame: new Container(), bar: new Graphics(), startedAt: st.buildStartedAt, endsAt: st.buildEndsAt });
      }
      if (st.status === 'burning') {
        const flame = new Container();
        const glow = new Sprite(this.mt.soft); glow.anchor.set(0.5);
        glow.width = w * 0.9; glow.height = w * 0.9; glow.tint = 0xff6a1e; glow.alpha = 0.55; glow.blendMode = 'add';
        glow.position.set(0, -h * 0.25);
        flame.addChild(glow);
        const fg = new Graphics();
        for (const [fx, fy, fs] of [[-w * 0.18, -h * 0.05, 1], [w * 0.12, -h * 0.12, 1.25], [0, -h * 0.3, 0.9]] as const) {
          fg.moveTo(fx, fy).quadraticCurveTo(fx - 9 * fs, fy - 12 * fs, fx - 2 * fs, fy - 24 * fs).quadraticCurveTo(fx + 1 * fs, fy - 14 * fs, fx + 7 * fs, fy - 30 * fs)
            .quadraticCurveTo(fx + 12 * fs, fy - 12 * fs, fx + 8 * fs, fy).quadraticCurveTo(fx, fy + 5 * fs, fx, fy).fill({ color: 0xff8a1f, alpha: 0.92 });
          fg.ellipse(fx + 2 * fs, fy - 6 * fs, 3.5 * fs, 8 * fs).fill({ color: 0xffe27a, alpha: 0.95 });
        }
        flame.addChild(fg);
        root.addChild(flame);
        const bar = new Graphics();
        bar.position.set(0, -h * 0.72 - 14);
        root.addChild(bar);
        this.territoryDyn.push({ st: st.id, ring: new Graphics(), flame, bar, startedAt: st.burnStartedAt ?? s.lastTick, endsAt: st.burnEndsAt ?? s.lastTick });
      }
      const hit: Hit = { id: st.id, type: 'territory', x0: st.x - w * 0.5, x1: st.x + w * 0.5, y0: st.y + h * 0.28 - h, y1: lb.y + ps.h / 2 + 2, depth: st.y };
      this.hits.push(hit);
      this.add({ id: st.id, root, label: lb, x: st.x, y: st.y, pad: 260, hit, ringR: w * 0.6, objKind: 'territory' }, st.y);
    }
    // Fortress relocation: the old Fortress remains until the new site finishes.
    for (const st of pendingFortressMoves(s)) {
      const w = 190;
      const sp = this.sprite(territorySprite('fortress', territoryColorOf(s, st.allianceKey)), w);
      const h = sp.height || w;
      const root = new Container(); root.position.set(st.x, st.y);
      sp.anchor.set(0.5, 1);
      sp.y = h * 0.28;
      sp.alpha = 0.65;
      const ring = new Graphics();
      root.addChild(sp, ring);
      const tone: PillStyle = st.allianceKey === 'player' ? PILL.lmMine : PILL.lmRival;
      const lb = pill('🏰 New Alliance Fortress', tone, allianceNameOf(s, st.allianceKey) + ' · Moving', 9);
      const ps = pillSize(lb);
      lb.position.set(st.x, st.y + h * 0.28 + 4 + ps.h / 2);
      const text = '🔨 Fortress moving · ' + dur(st.buildEndsAt - s.lastTick);
      const tag = pill(text, PILL.gold);
      const top = -h * 0.72 - 18;
      tag.position.set(0, top);
      root.addChild(tag);
      this.territoryDyn.push({ st: st.id, ring, flame: new Container(), bar: new Graphics(), startedAt: st.buildStartedAt, endsAt: st.buildEndsAt, move: { root, tag, text, top } });
      this.add({ id: st.id, root, label: lb, x: st.x, y: st.y, pad: 260, hit: null, ringR: w * 0.6, objKind: 'territory' }, st.y);
    }
    this.drawTerritoryBorders(s);
    this.highlightKey = '';
    this.collectSieges(s);
  }

  private territoryDrawOutlines: ReturnType<typeof territoryOutlines> | null = null;
  private territoryDrawColors = '';
  private territoryDrawNeutral: number[][][] = [];
  private territoryDrawBuilt = false;

  /** Merged outer territory outlines: crisp alliance-coloured stroke + light tint; disconnected posts get dashed grey. */
  private drawTerritoryBorders(s: GameState) {
    const outlines = territoryOutlines(s);
    const colors = String(!!s.allianceWars && warEnemies(s, relationAllianceOf(s, 'player')).length > 0) + '|' + outlines.map((o) => territoryColorOf(s, o.key) + (isWarTerritory(s, o.key) ? ':war' : '')).join(',');
    const neutral = neutralGateTerritoryOutlines(s);
    if (this.territoryDrawBuilt && this.territoryDrawOutlines === outlines && this.territoryDrawColors === colors &&
        neutral.length === this.territoryDrawNeutral.length && neutral.every((l, i) => l === this.territoryDrawNeutral[i])) return;
    this.territoryDrawBuilt = true;
    this.territoryDrawOutlines = outlines;
    this.territoryDrawColors = colors;
    this.territoryDrawNeutral = neutral;
    this.territoryLayer.removeChildren().forEach((c) => c.destroy());
    this.territoryLayer.eventMode = 'none';
    for (const o of outlines) {
      const war = isWarTerritory(s, o.key);
      const base = TERRITORY_HEX[territoryColorOf(s, o.key)];
      // While at war, keep non-enemy red alliances distinct from enemy land.
      const viewerAtWar = !!s.allianceWars && warEnemies(s, relationAllianceOf(s, 'player')).length > 0;
      const col = war ? 0xd7191c : viewerAtWar && base === TERRITORY_HEX.red ? 0x7a6a58 : base;
      if (o.connected.loops.length) {
        const g = new Graphics();
        fillTerritory(g, o.connected.loops, col, war ? 0.38 : 0.11);
        for (const lp of o.connected.loops) g.poly(lp, true);
        g.stroke({ color: col, width: 7, alpha: 0.95, join: 'round', cap: 'round' });
        for (const lp of o.connected.loops) g.poly(lp, true);
        g.stroke({ color: 0xffffff, width: 2, alpha: 0.35, join: 'round', cap: 'round' });
        this.territoryLayer.addChild(g);
      }
      if (o.disconnected.loops.length) {
        const g = new Graphics();
        fillTerritory(g, o.disconnected.loops, war ? 0xd7191c : 0x9a9a9a, war ? 0.30 : 0.06);
        for (const lp of o.disconnected.loops) dashedLoop(g, lp, 34, 22);
        g.stroke({ color: 0xbdbdbd, width: 6, alpha: 0.85 });
        this.territoryLayer.addChild(g);
      }
    }
    // Captured gates are part of their holder's unified territory above. Only neutral gates need separate outlines.
    for (const loops of neutral) {
      if (!loops.length) continue;
      const ring = new Graphics();
      fillTerritory(ring, loops, 0xd0d0d0, 0.06);
      for (const lp of loops) ring.poly(lp, true);
      ring.stroke({ color: 0xd0d0d0, width: 4, alpha: 0.75, join: 'round', cap: 'round' });
      ring.eventMode = 'none';
      this.territoryLayer.addChild(ring);
    }
  }

  /** Animate build progress rings and burning countdown bars. */
  private animateTerritory(s: GameState, now: number) {
    for (const d of this.territoryDyn) {
      if (d.move) {
        const f = Math.max(0, Math.min(1, (now - d.startedAt) / Math.max(1, d.endsAt - d.startedAt)));
        const r = radiusOf({ kind: 'fortress' }) * 0.22;
        d.ring.clear();
        d.ring.circle(0, 0, r).stroke({ color: 0x1b1b1b, width: 8, alpha: 0.35 });
        d.ring.moveTo(0, -r).arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.001, f)).stroke({ color: 0xffd24a, width: 8, alpha: 0.95 });
        const text = d.endsAt > now ? '🔨 Fortress moving · ' + dur(d.endsAt - now) : '⏳ Waiting for current Fortress to be safe';
        if (text !== d.move.text) {
          d.move.tag.destroy({ children: true });
          d.move.tag = pill(text, PILL.gold);
          d.move.tag.position.set(0, d.move.top);
          d.move.root.addChild(d.move.tag);
          d.move.text = text;
        }
        continue;
      }
      const st = structureById(s, d.st);
      if (!st) {
        d.flame.visible = false;
        d.bar.visible = false;
        continue;
      }
      const burning = st.status === 'burning';
      d.flame.visible = burning;
      d.bar.visible = burning;
      if (burning) {
        d.startedAt = st.burnStartedAt ?? d.startedAt;
        d.endsAt = st.burnEndsAt ?? d.endsAt;
      }
      const f = Math.max(0, Math.min(1, (now - d.startedAt) / Math.max(1, d.endsAt - d.startedAt)));
      if (st.status === 'building') {
        const r = radiusOf(st) * 0.22;
        d.ring.clear();
        d.ring.circle(0, 0, r).stroke({ color: 0x1b1b1b, width: 8, alpha: 0.35 });
        d.ring.moveTo(0, -r).arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f).stroke({ color: 0xffd24a, width: 8, alpha: 0.95 });
      } else if (st.status === 'burning') {
        const w = 90;
        d.bar.clear();
        d.bar.roundRect(-w / 2, -5, w, 10, 5).fill({ color: 0x2a0c06, alpha: 0.8 });
        d.bar.roundRect(-w / 2 + 1.5, -3.5, Math.max(0, (w - 3) * (1 - f)), 7, 3.5).fill({ color: 0xff5a2a, alpha: 0.95 });
        if (!this.reducedMotion) d.flame.alpha = 0.8 + 0.2 * Math.sin(now / 120);
      }
    }
  }

  /** Battle sites: the Grand Palace during the Sunday Open Siege / Final Stand. */
  private collectSieges(s: GameState) {
    const prev = new Map(this.siegeSpots.map((q) => [q.id, q]));
    const out: SiegeSpot[] = [];
    const keep = (id: string, x: number, y: number, r: number) => {
      const old = prev.get(id);
      out.push({ id, x, y, r, acc: old?.acc ?? Math.random() * 200, volley: old?.volley ?? Math.random() * 1500 });
    };
    const phase = palaceStatus(s, s.lastTick).phase;
    if (phase === 'siege' || phase === 'final') {
      for (const lm of s.landmarks ?? []) if (lm.id === 'lm_citadel') keep('palace', lm.x, lm.y + 40, 250);
    }
    this.siegeSpots = out;
  }

  private overview: Sprite | null = null;
  private chunkLayer = new Container();
  private chunks = new Map<string, { sp: Sprite; used: number }>();
  private chunkPending = new Set<string>();
  private chunkClock = 0;

  private buildGround() {
    this.ground.addChild(this.chunkLayer);
    const ov = this.texture('world/overview.webp');
    if (ov !== Texture.EMPTY) {
      const sp = new Sprite(ov);
      sp.width = MAP_W; sp.height = MAP_H;
      this.ground.addChildAt(sp, 0);
      this.overview = sp;
    }
    this.buildAtmosphere();
  }

  /** Stream painted chunks around the viewport; keep an LRU cap so mobile memory stays light. */
  private syncChunks() {
    const c = this.cull;
    if (!c) return;
    // Strategic overview (zoom < 0.35): render only the 2400x1800 overview layer, skip detail chunks!
    if (this.viewZoom < 0.35) {
      this.chunkLayer.visible = false;
      if (this.overview) this.overview.visible = true;
      return;
    }
    this.chunkLayer.visible = true;
    const CH = 900;
    const x0 = Math.max(0, Math.floor(c.x0 / CH) - 1);
    const y0 = Math.max(0, Math.floor(c.y0 / CH) - 1);
    const x1 = Math.min(15, Math.floor((c.x1 - 1) / CH) + 1);
    const y1 = Math.min(11, Math.floor((c.y1 - 1) / CH) + 1);
    const want = new Set<string>();
    this.chunkClock++;
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const key = cx + '_' + cy;
      want.add(key);
      const hit = this.chunks.get(key);
      if (hit) { hit.used = this.chunkClock; hit.sp.visible = true; continue; }
      if (this.chunkPending.has(key)) continue;
      this.chunkPending.add(key);
      const path = 'world/chunks/c_' + key + '.webp';
      Assets.load<Texture>({ alias: path, src: asset(path) }).then((t) => {
        this.chunkPending.delete(key);
        if (this.chunks.has(key)) return;
        const sp = new Sprite(t);
        sp.position.set(cx * CH, cy * CH);
        sp.width = CH + 0.5; sp.height = CH + 0.5;
        this.chunkLayer.addChild(sp);
        this.chunks.set(key, { sp, used: this.chunkClock });
      }).catch(() => { this.chunkPending.delete(key); });
    }
    for (const [key, ch] of this.chunks) ch.sp.visible = want.has(key);
    if (this.chunks.size > 18) {
      const victims = [...this.chunks.entries()].filter(([k]) => !want.has(k)).sort((a, b) => a[1].used - b[1].used);
      while (this.chunks.size > 16 && victims.length) {
        const [key, ch] = victims.shift()!;
        this.chunkLayer.removeChild(ch.sp);
        ch.sp.destroy();
        this.chunks.delete(key);
      }
    }
    if (this.overview) this.overview.visible = true;
  }

  private buildZoneLabels() {
    if (this.zoneLabelsBuilt) return;
    this.zoneLabelsBuilt = true;
    for (const z of ZONES) {
      const c = zoneCenter(z.id);
      const wrap = new Container();
      wrap.position.set(c.x, c.y);
      const title = mkText(z.name.toUpperCase(), z.center ? 16 : 13, z.center ? '#fff4c2' : '#f7f1de', '900');
      title.anchor.set(0.5);
      const sh = mkText(z.name.toUpperCase(), z.center ? 16 : 13, '#1a1208', '900');
      sh.anchor.set(0.5); sh.position.set(0, 1.5); sh.alpha = 0.72;
      wrap.addChild(sh, title);
      this.zoneLabelsLayer.addChild(wrap);
    }
  }

  private buildStrategicBadges(s: GameState) {
    for (const b of this.strategicBadges) b.root.destroy({ children: true });
    this.strategicBadges = [];
    this.strategicLayer.removeChildren();
    this.buildZoneLabels();
    for (const t of s.towns) {
      const mine = t.owner === 'player';
      const ally = !mine && isAlly(s, t.owner);
      const human = !mine && !!s.multiplayer && t.isHuman === true;
      const lvl = t.buildings.castle;
      const ringCol = mine ? 0x3b82f6 : human ? 0xffd21f : ally ? 0x2dd4bf : 0xe85642;
      const fillCol = mine ? 0x102a56 : human ? 0x6b4e00 : ally ? 0x0f3b36 : 0x4a1712;
      const root = new Container();
      root.position.set(t.x, t.y);
      const g = new Graphics();
      // Fixed-screen-size badge (~52px diameter when scaled by 1/viewZoom)
      g.circle(0, 0, 22).fill({ color: fillCol, alpha: 0.92 }).stroke({ color: ringCol, width: 4.5, alpha: 0.98 });
      g.circle(0, 0, 26).stroke({ color: 0x000000, width: 2, alpha: 0.35 });
      root.addChild(g);
      const lbl = mkText((mine ? '★' : '') + lvl, 13, '#fff9e6', '900');
      lbl.anchor.set(0.5);
      root.addChild(lbl);
      this.strategicLayer.addChild(root);
      this.strategicBadges.push({ id: t.id, x: t.x, y: t.y, root });
    }
    this.applyLod();
  }

  setViewZoom(z: number) {
    if (Math.abs(z - this.viewZoom) < 0.002) return;
    this.viewZoom = z;
    this.applyLod();
    this.syncChunks();
  }

  private applyLod() {
    const z = this.viewZoom;
    const strategic = z < 0.35;
    const midFade = z >= 0.35 && z < 0.55 ? (z - 0.35) / 0.20 : z >= 0.55 ? 1 : 0;
    const invScale = 1 / Math.max(0.06, z);

    this.strategicLayer.visible = strategic;
    if (strategic) {
      for (const b of this.strategicBadges) b.root.scale.set(invScale);
    }

    // Subtle fixed-screen-scale zone names below zoom 0.55
    this.zoneLabelsLayer.visible = z < 0.55;
    if (this.zoneLabelsLayer.visible) {
      this.zoneLabelsLayer.alpha = strategic ? 0.78 : Math.max(0, (0.55 - z) / 0.20) * 0.72;
      for (const child of this.zoneLabelsLayer.children) child.scale.set(invScale);
    }

    const c = this.cull;
    for (const o of this.objs.values()) {
      const inBounds = !c || (o.x >= c.x0 - o.pad && o.x <= c.x1 + o.pad && o.y >= c.y0 - o.pad && o.y <= c.y1 + o.pad);
      if (o.objKind === 'node' || o.objKind === 'monster') {
        if (strategic) {
          o.root.visible = false;
          if (o.label) o.label.visible = false;
        } else {
          o.root.visible = inBounds;
          o.root.alpha = 0.65 + 0.35 * midFade;
          if (o.label) {
            o.label.visible = inBounds && midFade > 0.04;
            o.label.alpha = midFade;
          }
        }
      } else if (o.objKind === 'castle') {
        o.root.visible = inBounds && !strategic;
        o.root.alpha = 1;
        if (o.label) { o.label.visible = inBounds && !strategic; o.label.alpha = 1; }
      } else {
        // Bosses, landmarks, Grand Palace, watch-towers, and gates stay visible at all zoom levels
        o.root.visible = inBounds;
        o.root.alpha = 1;
        if (o.label) { o.label.visible = inBounds; o.label.alpha = strategic ? 0.85 : 1; }
      }
    }
  }

  /** Slow drifting cloud shadows + sunlight glints on streams (built once). */
  private buildAtmosphere() {
    const rnd = mulberry(1337);
    for (let i = 0; i < 7; i++) {
      const sp = new Sprite(this.mt.cloud);
      sp.anchor.set(0.5);
      const w = 1500 + rnd() * 1400;
      sp.width = w; sp.height = w * 0.55;
      sp.tint = 0x1a2410;
      sp.alpha = 0.13 + rnd() * 0.05;
      const y = rnd() * MAP_H;
      sp.position.set(rnd() * MAP_W, y);
      this.clouds.addChild(sp);
      this.cloudSprites.push({ sp, speed: 9 + rnd() * 8, y, w });
    }
    const addGlint = (x: number, y: number, size: number) => {
      const sp = new Sprite(this.mt.glint);
      sp.anchor.set(0.5); sp.width = size; sp.height = size;
      sp.tint = 0xfffbe0; sp.alpha = 0; sp.blendMode = 'add';
      sp.position.set(x, y);
      this.clouds.addChild(sp);
      this.glints.push({ sp, phase: rnd(), period: 2600 + rnd() * 2600, base: sp.scale.x });
    };
    for (const [x, y] of WATER_GLINTS) { addGlint(x, y, 26); addGlint(x + 38, y + 14, 16); }
  }

  // -------------------------------------------------------------- routes
  private drawRoutes(_s: GameState) {
    // Individual castles have no siege visuals: battle effects are reserved for the Grand Palace on Siege Day.
    // March paths are animated each frame in animateRoutes.
    this.routes.clear();
  }

  private animateRoutes(s: GameState, time: number) {
    const g = this.routeGlow;
    const strategic = this.viewZoom < 0.35;
    if (this.reducedMotion) {
      // Static routes do not need to be triangulated again on every frame.
      let sig = strategic ? 'S' : 'N';
      const c = this.cull;
      if (c) sig += '|' + c.x0 + ',' + c.y0 + ',' + c.x1 + ',' + c.y1;
      for (const m of s.marches) {
        if (m.phase === 'gathering' || m.phase === 'besieging') continue;
        sig += '|' + m.owner + ',' + m.phase + ',' + (m.owner !== 'player' && isAlly(s, m.owner) ? 'A' : '') + ',' + m.sx + ',' + m.sy + ',' + m.tx + ',' + m.ty;
        if (m.path && m.path.length >= 2) for (const p of m.path) sig += ',' + p.x + ',' + p.y;
      }
      if (sig === this.calmRouteSig) return;
      this.calmRouteSig = sig;
    } else this.calmRouteSig = null;
    g.clear();
    const step = strategic ? 70 : 28;
    const off = this.reducedMotion ? 0 : (time / 1100) * step;
    for (const m of s.marches) {
      if (m.phase === 'gathering' || m.phase === 'besieging') continue;
      const mine = m.owner === 'player';
      const ally = !mine && isAlly(s, m.owner);
      // In strategic overview, prioritize player & allied marches
      if (strategic && !mine && !ally) continue;
      const color = mine ? (m.phase === 'returning' ? 0x8fd3ff : 0xffd23a) : ally ? 0x5eead4 : 0xff9a80;
      const pts = m.path && m.path.length >= 2 ? m.path : [{ x: m.sx, y: m.sy }, { x: m.tx, y: m.ty }];
      const c = this.cull;
      if (c) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of pts) {
          if (p.x < x0) x0 = p.x;
          if (p.x > x1) x1 = p.x;
          if (p.y < y0) y0 = p.y;
          if (p.y > y1) y1 = p.y;
        }
        // Bounding box includes wide strokes and arrowheads; discard only fully off-screen routes.
        if (x1 < c.x0 - 100 || x0 > c.x1 + 100 || y1 < c.y0 - 100 || y0 > c.y1 + 100) continue;
      }
      const totalLen = pathLength(pts) || 1;
      // Stroke full polyline through every gate waypoint
      g.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
      const lineW = strategic ? (mine ? 18 : 12) : (mine ? 12 : 8);
      g.stroke({ color, width: lineW, alpha: strategic ? 0.55 : 0.28, cap: 'round', join: 'round' });
      if (!strategic) {
        for (let d = (off % step); d < totalLen; d += step) {
          const pt = pointAlongPath(pts, d / totalLen);
          if (c && (pt.x < c.x0 - 10 || pt.x > c.x1 + 10 || pt.y < c.y0 - 10 || pt.y > c.y1 + 10)) continue;
          g.circle(pt.x, pt.y, mine ? 4.5 : 3).fill({ color, alpha: 0.98 });
        }
      }
      // Moving arrowhead travelling along the polyline
      const frac = this.reducedMotion ? 0.5 : (time / 2400) % 1;
      const ap = pointAlongPath(pts, frac);
      const dlen = Math.hypot(ap.dx, ap.dy) || 1;
      const ux = ap.dx / dlen, uy = ap.dy / dlen;
      const px = -uy, py = ux;
      const L = (mine ? 13 : 10) * (strategic ? 1.8 : 1), W = (mine ? 8 : 6) * (strategic ? 1.8 : 1);
      g.poly([ap.x + ux * L, ap.y + uy * L, ap.x - ux * L * 0.4 + px * W, ap.y - uy * L * 0.4 + py * W, ap.x - ux * L * 0.4 - px * W, ap.y - uy * L * 0.4 - py * W]).fill({ color: 0xffffff, alpha: 0.88 }).stroke({ color, width: 2, alpha: 0.9 });
    }
  }

  // -------------------------------------------------------------- marches
  private syncMarches(inp: SceneInput) {
    const { s } = inp;
    const seen = new Set<string>();
    for (const m of s.marches) {
      seen.add(m.id);
      let e = this.marches.get(m.id);
      const mine = m.owner === 'player';
      const art = marchArt(m);
      if (!e) {
        const root = new Container();
        const sp = this.sprite(art, 54);
        const sh = this.shadow(50, 16, 0x222a04, 0.6);
        root.addChild(sh, sp);
        this.marchLayer.addChild(root);
        e = { root, sprite: sp, tag: null, tagText: '', baseY: 0, phase: hashPhase(m.id), moving: false, dirX: 1, dirY: 0, gx: 0, gy: 0 };
        this.marches.set(m.id, e);
        (root as Container & { art?: string }).art = art;
      }
      if ((e.root as Container & { art?: string }).art !== art) {
        const t = this.texture(art); e.sprite.texture = t; e.sprite.width = 54; e.sprite.height = 54 * (t.height || 1) / (t.width || 1);
        (e.root as Container & { art?: string }).art = art;
      }
      e.sprite.scale.x = (m.tx < m.sx ? -1 : 1) * Math.abs(e.sprite.scale.x);
      if (!mine) e.sprite.tint = 0xffffff;
      const foe = e.root.getChildByLabel?.('foe');
      if (!mine && !foe) { const gl = this.shadow(70, 60, 0xff4632, 0.55); gl.label = 'foe'; e.root.addChildAt(gl, 0); }
      if (mine) {
        const txt = m.phase === 'gathering' && m.gatherDoneAt ? dur(m.gatherDoneAt - inp.now) : dur(m.arriveAt - inp.now);
        if (!e.tag || e.tagText !== txt) {
          e.tag?.destroy({ children: true });
          e.tag = pill(txt, PILL.eta);
          e.tagText = txt;
          e.root.addChild(e.tag);
        }
        const ps = pillSize(e.tag);
        e.tag.position.set(0, e.sprite.height * 0.22 + ps.h / 2 - 2 + 4);
      }
    }
    for (const [id, e] of this.marches) if (!seen.has(id)) { e.root.destroy({ children: true }); this.marches.delete(id); }
  }

  private positionMarches(inp: SceneInput, extraMs: number) {
    const now = inp.now + extraMs;
    for (const m of inp.s.marches) {
      const e = this.marches.get(m.id); if (!e) continue;
      const f = m.phase === 'gathering' || m.phase === 'besieging' ? 1 : Math.max(0, Math.min(1, (now - m.departAt) / Math.max(1, m.arriveAt - m.departAt)));
      const hasPath = m.path && m.path.length >= 2;
      const pp = hasPath ? pointAlongPath(m.path!, f) : { x: m.sx + (m.tx - m.sx) * f, y: m.sy + (m.ty - m.sy) * f, dx: m.tx - m.sx, dy: m.ty - m.sy };
      const x = pp.x, y = pp.y;
      if (Math.abs(pp.dx) > 0.1) e.sprite.scale.x = (pp.dx < 0 ? -1 : 1) * Math.abs(e.sprite.scale.x);
      // anchor like the DOM marcher: translate(-50%, -78%)
      const h = e.sprite.height + 16;
      e.root.position.set(x, y);
      e.sprite.y = -0.78 * h + e.sprite.height / 2;
      e.baseY = e.sprite.y;
      e.moving = !(m.phase === 'gathering' || m.phase === 'besieging');
      const len = Math.hypot(m.tx - m.sx, m.ty - m.sy) || 1;
      e.dirX = (m.tx - m.sx) / len; e.dirY = (m.ty - m.sy) / len;
      e.gx = x - e.dirX * 18; e.gy = y - e.dirY * 10 - 0.78 * h + e.sprite.height - 4;
      for (const c of e.root.children) if (c !== e.sprite && c !== e.tag) (c as Sprite).y = -0.78 * h + e.sprite.height - 2;
      if (e.tag) e.tag.y = -0.78 * h + e.sprite.height + pillSize(e.tag).h / 2 - 2;
      const c = this.cull;
      e.root.visible = !c || (x >= c.x0 - 160 && x <= c.x1 + 160 && y >= c.y0 - 160 && y <= c.y1 + 160);
    }
  }

  // -------------------------------------------------------------- highlight
  private syncHighlight(inp: SceneInput) {
    const id = inp.highlightId;
    const key = (id ?? '') + '|' + this.staticSig.length;
    if (key === this.highlightKey) return;
    this.highlightKey = key;
    const o = id ? this.objs.get(id) : undefined;
    if (!o) { this.ring.visible = false; return; }
    this.ring.visible = true;
    this.ring.position.set(o.x, o.y - (o.hit && o.hit.type !== 'landmark' ? 0 : 0));
    const r = o.ringR;
    this.ringGfx.clear();
    this.ringGfx.ellipse(0, 0, r * 1.05, r * 0.8).stroke({ color: 0xffd650, width: 4, alpha: 0.95 });
    this.ringGfx.ellipse(0, 0, r * 1.2, r * 0.92).stroke({ color: 0xffc832, width: 8, alpha: 0.35 });
    // centre ring on the sprite rather than the anchor
    if (o.hit) this.ring.y = (o.hit.y0 + o.hit.y1) / 2;
  }

  // -------------------------------------------------------------- culling & frame
  setCull(c: { x0: number; y0: number; x1: number; y1: number }) {
    this.cull = c;
    this.applyCull();
  }

  private applyCull() {
    this.applyLod();
    this.syncChunks();
  }

  frame(time: number, extraMs: number) {
    const inp = this.input; if (!inp) return;
    const dt = this.lastFrameT < 0 ? 16.7 : Math.max(0, Math.min(50, time - this.lastFrameT));
    this.lastFrameT = time;
    this.animateRoutes(inp.s, time);
    this.animateTerritory(inp.s, inp.now + Math.max(0, extraMs));
    this.positionMarches(inp, extraMs);
    if (this.ring.visible) {
      const k = this.reducedMotion ? 0 : (Math.sin((time / 1300) * Math.PI * 2) + 1) / 2;
      this.ring.scale.set(1 + 0.12 * k);
      this.ring.alpha = 1 - 0.15 * k;
    }
    const sr = this.palaceFx.siege;
    if (sr) {
      const k = this.reducedMotion ? 0 : (Math.sin((time / 1600) * Math.PI * 2) + 1) / 2;
      sr.scale.set(1 + 0.045 * k);
      sr.alpha = 0.95 - 0.4 * k;
    }
    this.animateMotion(inp, time, dt, extraMs);
  }

  private inView(x: number, y: number, pad: number): boolean {
    const c = this.cull;
    return !c || (x >= c.x0 - pad && x <= c.x1 + pad && y >= c.y0 - pad && y <= c.y1 + pad);
  }

  private animateMotion(inp: SceneInput, time: number, dt: number, extraMs: number) {
    this.stats.frames++;
    const calm = this.reducedMotion;
    const t = time / 1000;
    let animated = 0;

    // ---- atmosphere: cloud shadows + water glints
    for (const c of this.cloudSprites) {
      if (calm) continue;
      let x = c.sp.x + c.speed * dt / 1000;
      if (x - c.w / 2 > MAP_W + 200) x = -c.w / 2 - 200;
      c.sp.x = x;
      c.sp.y = c.y + Math.sin(t / 9 + c.y) * 18;
    }
    for (const g of this.glints) {
      const vis = this.inView(g.sp.x, g.sp.y, 60);
      g.sp.visible = vis;
      if (!vis) continue;
      if (calm) { g.sp.alpha = 0.25; continue; }
      const k = ((t * 1000 / g.period) + g.phase) % 1;
      const pulse = Math.max(0, Math.sin(k * Math.PI * 2));
      g.sp.alpha = 0.75 * pulse * pulse * pulse;
      g.sp.rotation = k * Math.PI * 0.5;
      const sc = 0.55 + 0.55 * pulse;
      g.sp.scale.set(g.base * sc);
    }

    // ---- per-object idle motion (skipped when culled)
    for (const o of this.objs.values()) {
      const a = o.anim;
      if (!a || !o.root.visible) continue;
      animated++;
      if (a.kind === 'monster') {
        if (calm) { a.sp.y = a.baseY; a.sp.rotation = 0; a.sp.scale.y = Math.abs(a.sp.scale.x); continue; }
        if (a.fly) {
          const w = Math.sin(t * 3.1 + a.phase);
          const flap = Math.sin(t * 7.4 + a.phase);
          a.sp.y = a.baseY - 5 + w * 4.5;
          a.sp.scale.y = Math.abs(a.sp.scale.x) * (1 + flap * 0.035);
          a.sp.rotation = Math.sin(t * 1.7 + a.phase) * 0.025;
          const lift = (w + 1) / 2; // 0 low .. 1 high
          a.sh.width = a.shW * (1 - 0.14 * lift);
          a.sh.height = a.shH * (1 - 0.14 * lift);
          a.sh.alpha = a.shA * (1 - 0.28 * lift);
        } else {
          const b = Math.sin(t * 1.9 + a.phase);
          a.sp.scale.y = Math.abs(a.sp.scale.x) * (1 + b * 0.025);
          a.sp.rotation = Math.sin(t * 1.1 + a.phase) * 0.018;
          a.sh.width = a.shW * (1 + b * 0.02);
        }
      } else if (a.kind === 'landmark') {
        if (calm) { a.halo.alpha = a.baseA; continue; }
        const k = (Math.sin(t * 1.6 + a.phase) + 1) / 2;
        a.halo.alpha = a.baseA * (0.62 + 0.38 * k);
        const pulse = 1 + 0.06 * k;
        (a.halo as Sprite & { baseSX?: number }).baseSX ??= a.halo.scale.x;
        (a.halo as Sprite & { baseSY?: number }).baseSY ??= a.halo.scale.y;
        a.halo.scale.set((a.halo as Sprite & { baseSX?: number }).baseSX! * pulse, (a.halo as Sprite & { baseSY?: number }).baseSY! * pulse);
      } else {
        if (calm) { a.glow.alpha = 0.35; continue; }
        const fl = 0.5 + 0.25 * Math.sin(t * 5.3 + a.phase) + 0.15 * Math.sin(t * 11.7 + a.phase * 2.3);
        a.glow.alpha = Math.max(0.12, Math.min(0.8, fl));
      }
    }
    this.stats.animated = animated;

    // ---- Grand Palace: brazier flicker, dome shimmer, aura shimmer
    const palace = this.objs.get('lm_citadel');
    if (palace && palace.root.visible) {
      for (const b of this.palaceFx.braziers) {
        if (calm) { b.glow.alpha = 0.5; continue; }
        const fl = 0.55 + 0.25 * Math.sin(t * 8.1 + b.phase) + 0.18 * Math.sin(t * 17.3 + b.phase * 1.7) + 0.08 * Math.sin(t * 29 + b.phase);
        b.glow.alpha = Math.max(0.2, Math.min(1, fl));
        if (Math.random() < dt / 330) {
          this.pool.spawn('ember', palace.x + b.x + (Math.random() - 0.5) * 6, palace.y + b.y, (Math.random() - 0.5) * 8, -26 - Math.random() * 18, 1300 + Math.random() * 800, 11, 4, 1, Math.random() < 0.5 ? 0xffc24a : 0xff8a2a, { sway: 4 });
        }
      }
      const dome = this.palaceFx.dome;
      if (dome) {
        const wrap = dome.parent;
        if (calm) { dome.alpha = 1; }
        else {
          const k = (Math.sin(t * 1.25) + 1) / 2;
          dome.alpha = 0.72 + 0.28 * k;
          if (wrap) wrap.alpha = 0.85 + 0.15 * Math.sin(t * 0.7 + 1);
        }
      }
      const aura = this.palaceFx.aura;
      if (aura && !calm) aura.alpha = 0.8 + 0.2 * Math.sin(t * 1.1);
    }

    // ---- marching armies: stride bob + dust puffs
    for (const m of inp.s.marches) {
      const e = this.marches.get(m.id); if (!e) continue;
      if (!e.root.visible || calm) { e.sprite.y = e.baseY; e.sprite.rotation = 0; continue; }
      if (!e.moving) continue;
      const stride = t * 6.2 + e.phase;
      e.sprite.y = e.baseY - Math.abs(Math.sin(stride)) * 3.2;
      e.sprite.rotation = Math.sin(stride) * 0.045;
      const acc = (this.dustAcc.get(m.id) ?? 0) + dt;
      if (acc > 230) {
        this.dustAcc.set(m.id, 0);
        this.pool.spawn('dust', e.root.x + e.gx * 0 - e.dirX * 16 + (Math.random() - 0.5) * 6, e.root.y + (e.sprite.y + e.sprite.height * 0.42), -e.dirX * 10 + (Math.random() - 0.5) * 6, -6 - Math.random() * 5, 1000 + Math.random() * 400, 12, 30, 0.55, 0xefe3c4, { drag: 1.2 });
      } else this.dustAcc.set(m.id, acc);
    }

    // ---- sieges & battles
    if (!calm) {
      const live = new Set<string>();
      for (const q of this.siegeSpots) {
        live.add(q.id);
        let gl = this.siegeGlows.get(q.id);
        if (!gl) {
          gl = new Sprite(this.mt.soft); gl.anchor.set(0.5); gl.tint = 0xff6a22; gl.blendMode = 'add';
          this.siegeGlowLayer.addChild(gl); this.siegeGlows.set(q.id, gl);
        }
        const gvis = this.inView(q.x, q.y, q.r + 160);
        gl.visible = gvis;
        if (gvis) {
          const fl = 0.5 + 0.22 * Math.sin(t * 7.3 + q.r) + 0.16 * Math.sin(t * 13.1 + q.x);
          gl.alpha = Math.max(0.2, Math.min(0.85, fl));
          gl.position.set(q.x, q.y - q.r * 0.15);
          gl.width = q.r * 2.3; gl.height = q.r * 1.7;
        }
        if (!gvis) continue;
        q.acc += dt;
        while (q.acc > 150) {
          q.acc -= 150;
          const ox = (Math.random() - 0.5) * q.r * 1.2, oy = (Math.random() - 0.5) * q.r * 0.5;
          const roll = Math.random();
          if (roll < 0.45) this.pool.spawn('smoke', q.x + ox, q.y + oy - 14, 6 + Math.random() * 8, -22 - Math.random() * 12, 2400 + Math.random() * 1200, q.r * 0.34, q.r * 0.95, 0.72, 0x4e4a46, { sway: 6, drag: 0.2 });
          else if (roll < 0.85) this.pool.spawn('spark', q.x + ox, q.y + oy, (Math.random() - 0.5) * 14, -34 - Math.random() * 26, 800 + Math.random() * 500, 14, 5, 1, Math.random() < 0.5 ? 0xffb030 : 0xff6a1e, { sway: 3 });
          else this.pool.spawn('flash', q.x + ox, q.y + oy - 4, 0, -4, 420, q.r * 0.4, q.r * 0.7, 0.7, 0xff8a2a);
        }
        q.volley += dt;
        if (q.volley > 1300) {
          q.volley = 0;
          const side = Math.random() < 0.5 ? -1 : 1;
          for (let i = 0; i < 4; i++) {
            const sx = q.x + side * (q.r * 1.9 + 40 + i * 8), sy = q.y + 30 + (Math.random() - 0.5) * 30;
            const ex = q.x + (Math.random() - 0.5) * q.r * 0.6, ey = q.y - 10 + (Math.random() - 0.5) * 20;
            const life = 650 + i * 60;
            this.pool.spawn('arrow', sx, sy, (ex - sx) / (life / 1000), (ey - sy) / (life / 1000) - 90, life, 13, 13, 1, 0xfff1c8, { grav: 260, rot: Math.atan2((ey - sy) - 60, ex - sx) });
          }
        }
      }
      // volley streaks should rotate along their velocity: handled in pool? update rotation below
      // brief impact bursts
      const now = time;
      for (let i = this.bursts.length - 1; i >= 0; i--) {
        const b = this.bursts[i];
        this.bursts.splice(i, 1);
        if (!this.inView(b.x, b.y, 160)) continue;
        this.impactBurst(b.x, b.y);
      }
      void now;
      for (const [id, gl] of this.siegeGlows) if (!live.has(id)) { gl.destroy(); this.siegeGlows.delete(id); }
    } else {
      this.bursts.length = 0;
      for (const gl of this.siegeGlows.values()) gl.visible = false;
    }

    this.trackCombats(inp, extraMs);
    this.pool.update(dt);
    this.stats.particles = this.pool.active;
    this.stats.spawned = this.pool.spawned;
  }

  private impactBurst(x: number, y: number) {
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2, v = 30 + Math.random() * 50;
      this.pool.spawn('spark', x, y - 10, Math.cos(a) * v, Math.sin(a) * v * 0.6 - 30, 600 + Math.random() * 300, 10, 3, 1, 0xffc040, { grav: 60 });
    }
    for (let i = 0; i < 3; i++) this.pool.spawn('smoke', x + (Math.random() - 0.5) * 20, y - 12, (Math.random() - 0.5) * 12, -16, 1600, 18, 52, 0.5, 0x777068);
    this.pool.spawn('flash', x, y - 14, 0, 0, 320, 30, 80, 0.8, 0xffe0a0);
  }

  /** Detect marches that just finished a hunt/attack/capture (arrived) and queue a short impact burst. */
  private trackCombats(inp: SceneInput, extraMs: number) {
    const now = inp.now + extraMs;
    const seen = new Set<string>();
    for (const m of inp.s.marches) {
      seen.add(m.id);
      const f = m.phase === 'gathering' || m.phase === 'besieging' ? 1 : Math.max(0, Math.min(1, (now - m.departAt) / Math.max(1, m.arriveAt - m.departAt)));
      const pp = m.path && m.path.length >= 2 ? pointAlongPath(m.path, f) : { x: m.sx + (m.tx - m.sx) * f, y: m.sy + (m.ty - m.sy) * f };
      this.prevMarches.set(m.id, { x: pp.x, y: pp.y, tx: m.tx, ty: m.ty, kind: m.kind, phase: m.phase, f });
    }
    for (const [id, pm] of this.prevMarches) {
      if (seen.has(id)) continue;
      this.prevMarches.delete(id);
      this.dustAcc.delete(id);
      // An outbound combat march that vanished at (or near) its target has struck.
      if (pm.phase === 'outbound' && pm.f > 0.9 && (pm.kind === 'hunt' || pm.kind === 'attack' || pm.kind === 'siege' || pm.kind === 'capture')) {
        this.bursts.push({ x: pm.tx, y: pm.ty, at: 0 });
      }
    }
  }

  /** Topmost map object under a world point (later/deeper objects win, like DOM z-order). */
  hitTest(wx: number, wy: number): { id: string; type: MapTargetType } | null {
    if (this.viewZoom < 0.35) {
      const badgeR = 32 / Math.max(0.06, this.viewZoom);
      let bestBadge: { id: string; d: number } | null = null;
      for (const b of this.strategicBadges) {
        const d = Math.hypot(wx - b.x, wy - b.y);
        if (d <= badgeR && (!bestBadge || d < bestBadge.d)) bestBadge = { id: b.id, d };
      }
      if (bestBadge) return { id: bestBadge.id, type: 'town' };
    }
    let best: Hit | null = null;
    for (const h of this.hits) {
      if (this.viewZoom < 0.35) {
        const obj = this.objs.get(h.id);
        if (obj && (obj.objKind === 'node' || obj.objKind === 'monster')) continue;
      }
      if (wx < h.x0 || wx > h.x1 || wy < h.y0 || wy > h.y1) continue;
      if (!best || h.depth >= best.depth) best = h;
    }
    return best ? { id: best.id, type: best.type } : null;
  }

  /** Debug helper: world-space centre of an object's hit box. */
  hitCenter(id: string): { x: number; y: number } | null {
    const h = this.hits.find((h) => h.id === id);
    return h ? { x: (h.x0 + h.x1) / 2, y: (h.y0 + h.y1) / 2 } : null;
  }

  /** Show (or hide with null) the translucent relocation ghost castle and its green/red placement ring. */
  setRelocationGhost(g: { x: number; y: number; valid: boolean; art: string; level: number } | null) {
    if (!g) { this.ghost.visible = false; this.ghostKey = ''; return; }
    this.ghost.visible = true;
    this.ghost.position.set(g.x, g.y);
    const key = [g.valid ? 1 : 0, g.art, g.level].join('|');
    if (key === this.ghostKey) return;
    this.ghostKey = key;
    this.ghostBody.removeChildren().forEach((c) => c.destroy({ children: true }));
    const w = 96 + g.level * 4;
    const sp = this.sprite(g.art, w);
    const h = sp.height;
    const top = -0.78 * (h - 6 + 18) + h;
    sp.y = top - h / 2;
    sp.alpha = 0.82;
    sp.tint = g.valid ? 0xd8ffd8 : 0xffb0a8;
    this.ghostBody.addChild(sp);
    const col = g.valid ? 0x3ddc5a : 0xff3b30;
    const r = Math.max(w, h) * 0.72;
    this.ghostRing.clear();
    this.ghostRing.ellipse(0, -6, r * 1.25, r * 0.62).fill({ color: col, alpha: 0.2 });
    this.ghostRing.ellipse(0, -6, r * 1.25, r * 0.62).stroke({ color: col, width: 6, alpha: 0.95 });
    this.ghostRing.ellipse(0, -6, r * 1.45, r * 0.74).stroke({ color: col, width: 10, alpha: 0.3 });
  }

  private placeGhost: Graphics | null = null;
  private placeGhostKey = '';
  private placeGhostLoops: number[][] | null = null;
  /** Territory placement preview: resulting smooth border plus a connection line to the nearest connected structure. */
  setPlacementGhost(g: { x: number; y: number; valid: boolean; radius: number; link: { x: number; y: number } | null; outline?: number[][] } | null) {
    if (!this.placeGhost) { this.placeGhost = new Graphics(); this.placeGhost.eventMode = 'none'; this.ghost.addChild(this.placeGhost); }
    const pg = this.placeGhost;
    const key = g ? JSON.stringify([g.x, g.y, g.valid, g.radius, g.link]) : '';
    if (g && pg.visible && this.ghost.visible && this.ghostKey === 'territory' && key === this.placeGhostKey && (g.outline ?? null) === this.placeGhostLoops) return;
    this.placeGhostKey = key;
    this.placeGhostLoops = g?.outline ?? null;
    pg.clear();
    if (!g) { pg.visible = false; return; }
    this.ghost.visible = true;
    this.ghostKey = 'territory';
    this.ghostBody.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.ghostRing.clear();
    pg.visible = true;
    this.ghost.position.set(g.x, g.y);
    const col = g.valid ? 0x3ddc5a : 0xff3b30;
    if (g.outline) {
      const local = g.outline.map((lp) => lp.map((v, i) => v - (i % 2 === 0 ? g.x : g.y)));
      fillTerritory(pg, local, col, 0.16);
      for (const lp of local) pg.poly(lp, true);
      if (local.length) pg.stroke({ color: col, width: 6, alpha: 0.95, join: 'round' });
      if (!g.valid || !local.length) {
        dashedLoop(pg, Array.from({ length: 96 }, (_, i) => (i % 2 === 0 ? Math.cos(Math.floor(i / 2) / 48 * Math.PI * 2) : Math.sin(Math.floor(i / 2) / 48 * Math.PI * 2)) * g.radius), 34, 22);
        pg.stroke({ color: col, width: 4, alpha: 0.8 });
      }
    } else {
      pg.circle(0, 0, g.radius).fill({ color: col, alpha: 0.10 });
      pg.circle(0, 0, g.radius).stroke({ color: col, width: 6, alpha: 0.95 });
    }
    pg.circle(0, 0, 26).fill({ color: col, alpha: 0.55 });
    if (g.link) {
      pg.moveTo(0, 0).lineTo(g.link.x - g.x, g.link.y - g.y).stroke({ color: g.valid ? 0xd8ffd8 : 0xffd0c8, width: 5, alpha: 0.85 });
    }
  }

  destroy() {
    this.world.destroy({ children: true });
    for (const t of Object.values(this.mt)) t.destroy(true);
    this.fx.soft.destroy(true);
    this.fx.dome.destroy(true);
    for (const t of Object.values(this.fx.aura)) t.destroy(true);
  }
}

function hashPhase(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 6283) / 1000;
}

function ownerTone(s: GameState, owner: string | null): Tone {
  return owner === null ? 'neutral' : heldBySameAlliance(s, owner, 'player') ? (owner === 'player' ? 'mine' : 'ally') : 'rival';
}
function strongholdPill(tone: Tone): PillStyle {
  return tone === 'mine' ? PILL.lmMine : tone === 'ally' ? PILL.lmAlly : tone === 'rival' ? PILL.lmRival : PILL.gold;
}

function staticSig(inp: SceneInput) {
  const s = inp.s;
  let out = palaceStatus(s, s.lastTick).phase + '|' + (allianceTag(s) ?? '');
  for (const n of s.nodes) if (n.respawnAt === null) out += '+n' + n.id + ',' + n.kind + ',' + n.tier + ',' + n.x + ',' + n.y + ',' + (n.gathererMarchId ? 1 : 0);
  for (const m of s.monsters) if (m.alive) out += '+m' + m.id + ',' + m.kind + ',' + (m.art ?? '') + ',' + (m.boss ? 1 : 0) + ',' + m.level + ',' + m.x + ',' + m.y;
  for (const t of s.towns) out += '+t' + t.id + ',' + t.owner + ',' + t.x + ',' + t.y + ',' + t.buildings.castle + ',' + 0 + ',' + (isAlly(s, t.owner) ? 'A' : '') + (t.isHuman ? 'H' : '');
  for (const lm of s.landmarks ?? []) out += '+l' + lm.id + ',' + lm.x + ',' + lm.y + ',' + (lm.owner ?? 'n') + (landmarkHeldByAlly(s, lm) ? 'A' : '');
  for (const g of gatesOf(s)) out += '+g' + g.id + ',' + g.x + ',' + g.y + ',' + (g.owner ?? 'n') + ',' + (g.barrierType ?? '');
  for (const t of towersOf(s)) out += '+w' + t.id + ',' + t.x + ',' + t.y + ',' + (t.owner ?? 'n');
  for (const dk of docksOf(s)) out += '+d' + dk.id + ',' + dk.x + ',' + dk.y + ',' + (dk.owner ?? 'n') + ',' + dk.tariffPct;
  for (const st of allStructures(s)) out += '+T' + st.id + ',' + st.x + ',' + st.y + ',' + st.status + ',' + (st.disconnectedAt ?? '') + ',' + st.allianceKey + ',' + (st.burnStartedAt ?? '') + ',' + (st.burnEndsAt ?? '');
  for (const a of s.territory?.alliances ?? []) if (a.fortressMove) out += '+FM' + a.fortressMove.id + ',' + a.fortressMove.x + ',' + a.fortressMove.y + ',' + a.allianceKey;
  for (const g of gatesOf(s)) { const q = gateTerritoryStatus(s, g.id); out += q.touching && q.label ? 'R' : ''; }
  if (s.mpAlliances) out += JSON.stringify(s.mpAlliances.map((a) => [a.id, a.name, a.tag, a.members]));
  void playerTown;
  return out;
}

function routesSig(s: GameState) {
  let out = '';
  for (const g of s.sieges) { const t = s.towns.find((t) => t.id === g.targetTownId); out += '+s' + g.id + ',' + (t ? t.x + ',' + t.y : ''); }
  return out;
}

export function createFx(): Fx { return makeFx(); }

export async function createApp(canvas: HTMLCanvasElement, w: number, h: number): Promise<{ app: Application; kind: string }> {
  const base = {
    canvas, width: Math.max(1, w), height: Math.max(1, h),
    resolution: DPR(), autoDensity: true, antialias: true,
    background: '#6f8f3e', backgroundAlpha: 1,
    autoStart: true, sharedTicker: false,
  };
  for (const preference of ['webgl', 'canvas'] as const) {
    const app = new Application();
    try {
      await app.init({ ...base, preference });
      return { app, kind: preference };
    } catch (err) {
      try { app.destroy(false); } catch { /* ignore */ }
      if (preference === 'canvas') throw err;
    }
  }
  throw new Error('No renderer');
}

export const MAP_SIZE = { w: MAP_W, h: MAP_H };

function fillTerritory(g: Graphics, loops: number[][], color: number, alpha: number) {
  for (const sh of territoryFillShapes(loops)) {
    g.poly(sh.outer, true).fill({ color, alpha });
    if (sh.holes.length) {
      for (const h of sh.holes) g.poly(h, true);
      g.cut();
    }
  }
}

/** Draw a closed polygon as dashes. */
function dashedLoop(g: Graphics, lp: number[], dash: number, gap: number) {
  const n = lp.length / 2;
  let on = true, left = dash;
  for (let i = 0; i < n; i++) {
    let x = lp[i * 2], y = lp[i * 2 + 1];
    const ex = lp[((i + 1) % n) * 2], ey = lp[((i + 1) % n) * 2 + 1];
    let seg = Math.hypot(ex - x, ey - y);
    while (seg > 0.01) {
      const step = Math.min(left, seg);
      const nx = x + (ex - x) * (step / seg), ny = y + (ey - y) * (step / seg);
      if (on) { g.moveTo(x, y); g.lineTo(nx, ny); }
      x = nx; y = ny; seg -= step; left -= step;
      if (left <= 0.01) { on = !on; left = on ? dash : gap; }
    }
  }
}
