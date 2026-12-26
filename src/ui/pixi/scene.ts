import { Application, Assets, Container, Graphics, Sprite, Text, Texture, type TextStyleOptions } from 'pixi.js';
import type { GameState } from '../../game/sim/types';
import {
  playerTown, ZONES, gatesOf, towersOf, allianceKeyOf, holderLabelOf, heldBySameAlliance,
  palaceStatus, landmarkDef, barrierTypeOf, BARRIER_GATE_LABEL,
} from '../../game/sim/engine';
import { isAlly, landmarkHeldByAlly, allianceTag } from '../../game/sim/alliances';
import { castleVisualTier } from '../../game/sim/castleTier';
import { ZONE_W, ZONE_H, MAP_W, MAP_H, NODE_NAMES } from '../../game/config/world';
import { asset, NODE_ART, LANDMARK_ART, monsterArt, castleTierArt, marchArt, gateArt, STRONGHOLD_ART } from '../assets';
import { dur } from '../format';

export type MapTargetType = 'node' | 'monster' | 'town' | 'landmark' | 'gate' | 'tower';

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
}

export interface SceneInput { s: GameState; now: number; highlightId: string | null }

export class WorldScene {
  readonly world = new Container();
  private ground = new Container();
  private routes = new Graphics();
  private routeGlow = new Graphics();
  private objects = new Container();
  private labels = new Container();
  private marchLayer = new Container();
  private highlight = new Container();
  private fx: Fx;
  private tex = new Map<string, Texture>();
  private objs = new Map<string, Obj>();
  private marches = new Map<string, { root: Container; sprite: Sprite; tag: Container | null; tagText: string }>();
  private hits: Hit[] = [];
  private staticSig = '';
  private routeSig = '';
  private input: SceneInput | null = null;
  private palaceFx: { siege: Container | null; dome: Container | null } = { siege: null, dome: null };
  private ring: Container;
  private ringGfx: Graphics;
  private highlightKey = '';
  reducedMotion = false;
  cull: { x0: number; y0: number; x1: number; y1: number } | null = null;

  constructor(fx: Fx) {
    this.fx = fx;
    this.objects.sortableChildren = true;
    this.labels.sortableChildren = true;
    this.ring = new Container();
    this.ringGfx = new Graphics();
    this.ring.addChild(this.ringGfx);
    this.highlight.addChild(this.ring);
    this.ring.visible = false;
    this.world.addChild(this.ground, this.routeGlow, this.routes, this.objects, this.marchLayer, this.highlight, this.labels);
  }

  texture(path: string): Texture {
    return this.tex.get(path) ?? Texture.EMPTY;
  }

  async load(paths: string[]): Promise<void> {
    await Promise.all(paths.map(async (p) => {
      try {
        const t = await Assets.load<Texture>({ alias: p, src: asset(p) });
        this.tex.set(p, t);
      } catch { /* missing art: leave empty */ }
    }));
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
    if (sig !== this.staticSig) { this.staticSig = sig; this.rebuildStatic(inp); }
    const rs = routesSig(inp.s);
    if (rs !== this.routeSig) { this.routeSig = rs; this.drawRoutes(inp.s); }
    this.syncMarches(inp);
    this.syncHighlight(inp);
    this.applyCull();
  }

  private clearObjects() {
    for (const o of this.objs.values()) { o.root.destroy({ children: true }); o.label?.destroy({ children: true }); }
    this.objs.clear();
    this.palaceFx = { siege: null, dome: null };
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
      this.add({ id: n.id, root, label: lb, x: n.x, y: n.y, pad: 120, hit, ringR: Math.max(w, h) * 0.75 }, n.y);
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
      lb.position.set(m.x, m.y + top + 7 + ps.h / 2);
      const hit: Hit = { id: m.id, type: 'monster', x0: m.x - w * 0.55, x1: m.x + w * 0.55, y0: m.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: m.y };
      this.hits.push(hit);
      this.add({ id: m.id, root, label: lb, x: m.x, y: m.y, pad: 140, hit, ringR: Math.max(w, h) * 0.78 }, m.y);
    }

    // Towns / castles
    for (const t of s.towns) {
      const mine = t.owner === 'player';
      const ally = !mine && isAlly(s, t.owner);
      const lvl = t.buildings.castle;
      const w = 96 + lvl * 4;
      const sp = this.sprite(castleTierArt(lvl), w);
      const h = sp.height;
      const root = new Container(); root.position.set(t.x, t.y);
      const text = (mine ? (tag ? '[' + tag + '] ★ ' : '★ ') : ally && tag ? '[' + tag + '] 🤝 ' : '') + lvl + (t.siegeId ? ' 🔥' : '');
      const lb = pill(text, mine ? PILL.mine : ally ? PILL.ally : PILL.rival);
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
      if (t.siegeId) { const glow = this.shadow(w * 1.4, w * 1.4, 0xff5020, 0.6); glow.y = top - h * 0.55; root.addChild(glow); }
      root.addChild(sp);
      lb.position.set(t.x, t.y + top - 6 + ps.h / 2);
      const hit: Hit = { id: t.id, type: 'town', x0: t.x - w * 0.52, x1: t.x + w * 0.52, y0: t.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: t.y };
      this.hits.push(hit);
      this.add({ id: t.id, root, label: lb, x: t.x, y: t.y, pad: 160, hit, ringR: Math.max(w, h) * 0.75 }, t.y);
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
        const w = 668;
        const sp = this.sprite(LANDMARK_ART.citadel, w);
        sp.anchor.set(0, 0); sp.position.set(-w / 2, -363);
        const shadow = this.shadow(690, 372, 0x1c2206, 0.42); shadow.position.set(0, 112);
        const aura = new Sprite(this.fx.aura[own]); aura.anchor.set(0.5); aura.width = 600; aura.height = 600;
        root.addChild(shadow, aura, sp);
        const shielded = phase === 'locked' || phase === 'vanguard';
        const siege = phase === 'siege' || phase === 'final';
        if (shielded) {
          const dome = new Sprite(this.fx.dome); dome.anchor.set(0.5); dome.width = 620; dome.height = 640; dome.position.set(0, -20);
          const rim = new Graphics(); rim.ellipse(0, -20, 306, 316).stroke({ color: 0xbee6ff, width: 3, alpha: 0.35 });
          const domeWrap = new Container();
          domeWrap.addChild(dome, rim);
          root.addChild(domeWrap);
          this.palaceFx.dome = dome;
        }
        if (siege) {
          const ring = new Graphics();
          ring.circle(0, 0, 295).stroke({ color: 0xff6030, width: 7, alpha: 0.85 });
          ring.circle(0, 0, 306).stroke({ color: 0xff6e28, width: 14, alpha: 0.22 });
          root.addChild(ring);
          this.palaceFx.siege = ring;
        }
        lb.position.set(lm.x, lm.y + 296 + ps.h / 2);
        const hit: Hit = { id: lm.id, type: 'landmark', x0: lm.x - 320, x1: lm.x + 320, y0: lm.y - 363, y1: lm.y + 296 + ps.h, depth: lm.y };
        this.hits.push(hit);
        this.add({ id: lm.id, root, label: lb, x: lm.x, y: lm.y, pad: 760, hit, ringR: 330 }, lm.y);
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
      lb.position.set(lm.x, lm.y + top + 2 + ps.h / 2);
      const hit: Hit = { id: lm.id, type: 'landmark', x0: lm.x - Math.max(w, ps.w) * 0.55, x1: lm.x + Math.max(w, ps.w) * 0.55, y0: lm.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: lm.y };
      this.hits.push(hit);
      this.add({ id: lm.id, root, label: lb, x: lm.x, y: lm.y, pad: 260, hit, ringR: Math.max(w, h) * 0.8 }, lm.y);
    }

    // Gates
    for (const g of gatesOf(s)) {
      const tone = ownerTone(s, g.owner);
      const w = g.kind === 'promised' ? 132 : 118;
      const sp = this.sprite(gateArt(g), w);
      const h = sp.height;
      const lb = pill('⛩ ' + (g.kind === 'promised' ? 'Promised Land Gate' : BARRIER_GATE_LABEL[barrierTypeOf(g)]), strongholdPill(tone), holderLabelOf(s, g.owner), 9);
      const ps = pillSize(lb);
      const top = -0.78 * (h - 6 + ps.h) + h;
      sp.y = top - h / 2;
      const root = new Container(); root.position.set(g.x, g.y);
      const haloCol = tone === 'mine' ? 0x468ce6 : tone === 'ally' ? 0x3cc8b4 : tone === 'rival' ? 0xeb5a46 : 0xfad670;
      const halo = this.shadow(136, 48, haloCol, 0.9); halo.y = top + 6;
      const sh = this.shadow(110, 38, 0x222a04, 0.5); sh.y = top + 4;
      root.addChild(halo, sh, sp);
      lb.position.set(g.x, g.y + top - 6 + ps.h / 2);
      const hit: Hit = { id: g.id, type: 'gate', x0: g.x - Math.max(w, ps.w) * 0.52, x1: g.x + Math.max(w, ps.w) * 0.52, y0: g.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: g.y };
      this.hits.push(hit);
      this.add({ id: g.id, root, label: lb, x: g.x, y: g.y, pad: 200, hit, ringR: Math.max(w, h) * 0.75 }, g.y);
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
      lb.position.set(t.x, t.y + top - 6 + ps.h / 2);
      const hit: Hit = { id: t.id, type: 'tower', x0: t.x - Math.max(w, ps.w) * 0.55, x1: t.x + Math.max(w, ps.w) * 0.55, y0: t.y + top - h - 4, y1: lb.y + ps.h / 2 + 2, depth: t.y };
      this.hits.push(hit);
      this.add({ id: t.id, root, label: lb, x: t.x, y: t.y, pad: 200, hit, ringR: Math.max(w, h) * 0.7 }, t.y);
    }
    this.highlightKey = '';
  }

  private buildGround() {
    for (const z of ZONES) {
      const sp = new Sprite(this.texture('map/biomes/' + z.key + '.webp'));
      sp.position.set(z.gx * ZONE_W, z.gy * ZONE_H);
      sp.width = ZONE_W + 0.5; sp.height = ZONE_H + 0.5;
      this.ground.addChild(sp);
    }
  }

  // -------------------------------------------------------------- routes
  private drawRoutes(s: GameState) {
    // static siege rings; march paths are animated each frame
    this.routes.clear();
    for (const g of s.sieges) {
      const t = s.towns.find((t) => t.id === g.targetTownId);
      if (!t) continue;
      const n = 26;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2, a1 = a0 + (Math.PI * 2 / n) * 0.6;
        this.routes.moveTo(t.x + Math.cos(a0) * 78, t.y + Math.sin(a0) * 78).arc(t.x, t.y, 78, a0, a1).stroke({ color: 0xff5020, width: 6, alpha: 0.9 });
      }
    }
  }

  private animateRoutes(s: GameState, time: number) {
    const g = this.routeGlow;
    g.clear();
    const off = this.reducedMotion ? 0 : (time / 1100) * 22;
    for (const m of s.marches) {
      if (m.phase === 'gathering' || m.phase === 'besieging') continue;
      const mine = m.owner === 'player';
      const color = mine ? (m.phase === 'returning' ? 0x8fd3ff : 0xffd23a) : 0xff9a80;
      const len = Math.hypot(m.tx - m.sx, m.ty - m.sy) || 1;
      const ux = (m.tx - m.sx) / len, uy = (m.ty - m.sy) / len;
      g.moveTo(m.sx, m.sy).lineTo(m.tx, m.ty).stroke({ color, width: mine ? 12 : 8, alpha: 0.28, cap: 'round' });
      const step = 22;
      for (let d = (off % step) - step; d < len; d += step) {
        const dd = Math.max(0, d);
        if (dd > len) continue;
        g.circle(m.sx + ux * dd, m.sy + uy * dd, mine ? 4.5 : 3).fill({ color, alpha: 0.98 });
      }
      // moving arrowhead waypoint travelling along the route
      const ad = this.reducedMotion ? len * 0.5 : ((time / 2400) % 1) * len;
      const ax = m.sx + ux * ad, ay = m.sy + uy * ad;
      const px = -uy, py = ux;
      const L = mine ? 13 : 10, W = mine ? 8 : 6;
      g.poly([ax + ux * L, ay + uy * L, ax - ux * L * 0.4 + px * W, ay - uy * L * 0.4 + py * W, ax - ux * L * 0.4 - px * W, ay - uy * L * 0.4 - py * W]).fill({ color: 0xffffff, alpha: 0.85 }).stroke({ color, width: 2, alpha: 0.9 });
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
        e = { root, sprite: sp, tag: null, tagText: '' };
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
      const x = m.sx + (m.tx - m.sx) * f, y = m.sy + (m.ty - m.sy) * f;
      // anchor like the DOM marcher: translate(-50%, -78%)
      const h = e.sprite.height + 16;
      e.root.position.set(x, y);
      e.sprite.y = -0.78 * h + e.sprite.height / 2;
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
    const c = this.cull;
    for (const o of this.objs.values()) {
      const vis = !c || (o.x >= c.x0 - o.pad && o.x <= c.x1 + o.pad && o.y >= c.y0 - o.pad && o.y <= c.y1 + o.pad);
      o.root.visible = vis;
      if (o.label) o.label.visible = vis;
    }
    for (const g of this.ground.children) {
      const sp = g as Sprite;
      g.visible = !c || !(sp.x > c.x1 + 40 || sp.x + ZONE_W < c.x0 - 40 || sp.y > c.y1 + 40 || sp.y + ZONE_H < c.y0 - 40);
    }
  }

  frame(time: number, extraMs: number) {
    const inp = this.input; if (!inp) return;
    this.animateRoutes(inp.s, time);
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
  }

  /** Topmost map object under a world point (later/deeper objects win, like DOM z-order). */
  hitTest(wx: number, wy: number): { id: string; type: MapTargetType } | null {
    let best: Hit | null = null;
    for (const h of this.hits) {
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

  destroy() {
    this.world.destroy({ children: true });
    this.fx.soft.destroy(true);
    this.fx.dome.destroy(true);
    for (const t of Object.values(this.fx.aura)) t.destroy(true);
  }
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
  for (const t of s.towns) out += '+t' + t.id + ',' + t.owner + ',' + t.x + ',' + t.y + ',' + t.buildings.castle + ',' + (t.siegeId ? 1 : 0) + ',' + (isAlly(s, t.owner) ? 'A' : '');
  for (const lm of s.landmarks ?? []) out += '+l' + lm.id + ',' + lm.x + ',' + lm.y + ',' + (lm.owner ?? 'n') + (landmarkHeldByAlly(s, lm) ? 'A' : '');
  for (const g of gatesOf(s)) out += '+g' + g.id + ',' + g.x + ',' + g.y + ',' + (g.owner ?? 'n') + ',' + (g.barrierType ?? '');
  for (const t of towersOf(s)) out += '+w' + t.id + ',' + t.x + ',' + t.y + ',' + (t.owner ?? 'n');
  void allianceKeyOf; void playerTown;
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
