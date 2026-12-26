import { Container, Sprite, Texture } from 'pixi.js';

// ---------------------------------------------------------------- Stage 3: lightweight looping motion + pooled particles
// Everything here is driven by the Pixi ticker through WorldScene.frame(). Particles are pre-allocated
// sprites that are recycled forever (zero per-frame allocation), and every animated object is skipped
// while it is viewport-culled, so off-screen content costs nothing.

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): Texture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  return Texture.from(c);
}

export interface MotionTextures {
  soft: Texture;
  smoke: Texture;
  flame: Texture;
  streak: Texture;
  glint: Texture;
  cloud: Texture;
}

export function makeMotionTextures(): MotionTextures {
  const soft = canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.4, 'rgba(255,255,255,0.7)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  });
  // Lumpy smoke puff: a few overlapping soft blobs.
  const smoke = canvasTexture(64, 64, (g) => {
    for (const [x, y, r] of [[32, 34, 26], [22, 30, 18], [42, 28, 18], [32, 22, 16]] as const) {
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.55)');
      grd.addColorStop(0.6, 'rgba(255,255,255,0.28)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    }
  });
  // Flame tongue: warm core fading to orange/red.
  const flame = canvasTexture(32, 48, (g) => {
    const r = g.createRadialGradient(16, 32, 0, 16, 28, 22);
    r.addColorStop(0, 'rgba(255,250,210,1)');
    r.addColorStop(0.3, 'rgba(255,205,80,0.95)');
    r.addColorStop(0.65, 'rgba(255,120,30,0.6)');
    r.addColorStop(1, 'rgba(220,50,10,0)');
    g.fillStyle = r; g.fillRect(0, 0, 32, 48);
  });
  // Arrow / volley streak pointing +x.
  const streak = canvasTexture(48, 8, (g) => {
    const r = g.createLinearGradient(0, 0, 48, 0);
    r.addColorStop(0, 'rgba(255,230,170,0)');
    r.addColorStop(0.7, 'rgba(255,236,190,0.85)');
    r.addColorStop(1, 'rgba(255,255,240,1)');
    g.fillStyle = r; g.fillRect(0, 2, 48, 4);
    g.fillStyle = 'rgba(90,60,30,0.9)'; g.fillRect(44, 1, 4, 6);
  });
  // Four-point sunlight sparkle.
  const glint = canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 10);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    g.fillStyle = 'rgba(255,255,240,0.85)';
    g.beginPath(); g.moveTo(32, 2); g.lineTo(35, 32); g.lineTo(32, 62); g.lineTo(29, 32); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(2, 32); g.lineTo(32, 29); g.lineTo(62, 32); g.lineTo(32, 35); g.closePath(); g.fill();
  });
  // Big soft cloud shadow.
  const cloud = canvasTexture(256, 160, (g) => {
    for (const [x, y, rx, ry] of [[128, 84, 120, 66], [80, 70, 70, 48], [176, 66, 74, 50], [130, 56, 80, 46]] as const) {
      g.save(); g.translate(x, y); g.scale(rx / 64, ry / 64);
      const r = g.createRadialGradient(0, 0, 0, 0, 0, 64);
      r.addColorStop(0, 'rgba(255,255,255,0.8)');
      r.addColorStop(0.6, 'rgba(255,255,255,0.42)');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r; g.fillRect(-64, -64, 128, 128);
      g.restore();
    }
  });
  return { soft, smoke, flame, streak, glint, cloud };
}

export type PKind = 'ember' | 'smoke' | 'spark' | 'dust' | 'arrow' | 'flash';

interface P {
  sp: Sprite;
  on: boolean;
  kind: PKind;
  x: number; y: number;
  vx: number; vy: number;
  age: number; life: number;
  s0: number; s1: number;
  a0: number;
  sway: number; phase: number;
  grav: number;
  drag: number;
}

const POOL = 220;

/** Fixed-size particle pool. Sprites are created once and recycled; nothing is allocated per frame. */
export class ParticlePool {
  readonly layer = new Container();
  private pool: P[] = [];
  private cursor = 0;
  active = 0;
  spawned = 0;

  private tx: MotionTextures;
  constructor(tx: MotionTextures) {
    this.tx = tx;
    this.layer.eventMode = 'none';
    for (let i = 0; i < POOL; i++) {
      const sp = new Sprite(tx.soft);
      sp.anchor.set(0.5);
      sp.visible = false;
      this.layer.addChild(sp);
      this.pool.push({ sp, on: false, kind: 'ember', x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, s0: 1, s1: 1, a0: 1, sway: 0, phase: 0, grav: 0, drag: 0 });
    }
  }

  spawn(kind: PKind, x: number, y: number, vx: number, vy: number, life: number, s0: number, s1: number, alpha: number, tint: number, opts?: { sway?: number; grav?: number; drag?: number; rot?: number }): void {
    // Find a free slot; if the pool is exhausted, recycle the oldest-scanned one (bounded cost).
    let p: P | null = null;
    for (let i = 0; i < POOL; i++) {
      const c = this.pool[this.cursor];
      this.cursor = (this.cursor + 1) % POOL;
      if (!c.on) { p = c; break; }
    }
    if (!p) { p = this.pool[this.cursor]; this.cursor = (this.cursor + 1) % POOL; }
    else this.active++;
    this.spawned++;
    p.on = true; p.kind = kind;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.age = 0; p.life = life; p.s0 = s0; p.s1 = s1; p.a0 = alpha;
    p.sway = opts?.sway ?? 0; p.phase = Math.random() * Math.PI * 2;
    p.grav = opts?.grav ?? 0; p.drag = opts?.drag ?? 0;
    const sp = p.sp;
    sp.texture = kind === 'smoke' || kind === 'dust' ? this.tx.smoke : kind === 'spark' || kind === 'ember' ? this.tx.flame : kind === 'arrow' ? this.tx.streak : this.tx.soft;
    sp.tint = tint;
    sp.blendMode = kind === 'smoke' || kind === 'dust' ? 'normal' : 'add';
    sp.rotation = opts?.rot ?? 0;
    sp.visible = true;
  }

  update(dt: number): void {
    const dts = dt / 1000;
    for (const p of this.pool) {
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= p.life) { p.on = false; p.sp.visible = false; this.active--; continue; }
      const t = p.age / p.life;
      if (p.drag) { const k = Math.exp(-p.drag * dts); p.vx *= k; p.vy *= k; }
      p.vy += p.grav * dts;
      p.x += p.vx * dts; p.y += p.vy * dts;
      const sp = p.sp;
      if (p.kind === 'arrow') sp.rotation = Math.atan2(p.vy, p.vx);
      const sx = p.sway ? Math.sin(p.phase + p.age / 260) * p.sway : 0;
      sp.position.set(p.x + sx, p.y);
      const s = p.s0 + (p.s1 - p.s0) * t;
      if (p.kind === 'arrow') {
        sp.width = s * 3.2; sp.height = s * 0.55;
      } else if (p.kind === 'ember' || p.kind === 'spark') {
        const fl = 0.8 + 0.2 * Math.sin(p.phase + p.age / 40);
        sp.width = s * fl; sp.height = s * 1.45 * fl;
      } else {
        sp.width = s; sp.height = s;
      }
      // fade in quickly, fade out toward the end
      const fin = Math.min(1, t / 0.15);
      const fout = 1 - Math.max(0, (t - 0.45) / 0.55);
      sp.alpha = p.a0 * fin * fout;
    }
  }

  clear(): void {
    for (const p of this.pool) if (p.on) { p.on = false; p.sp.visible = false; }
    this.active = 0;
  }

  destroy(): void {
    this.layer.destroy({ children: true });
  }
}

/** Small deterministic PRNG so ambient placement is stable between sessions. */
export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
