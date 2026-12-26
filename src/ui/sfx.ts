// Optional medieval sound effects synthesized with the Web Audio API.
// No external audio files. Every call is a safe no-op when Web Audio is unavailable
// (Node, headless tests, older browsers) or when sound is muted.

export const SFX_STORAGE_KEY = 'realm-wars-sfx-enabled';

type StorageLike = { getItem(k: string): string | null; setItem(k: string, v: string): void };

function storage(): StorageLike | null {
  try {
    const g = globalThis as { localStorage?: StorageLike };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

let enabled: boolean | null = null;
let ctx: AudioContext | null = null;
let unlocked = false;
const listeners = new Set<(on: boolean) => void>();

export function isSfxEnabled(): boolean {
  if (enabled === null) {
    const v = storage()?.getItem(SFX_STORAGE_KEY);
    enabled = v === null || v === undefined ? true : v !== 'false' && v !== '0';
  }
  return enabled;
}

export function setSfxEnabled(on: boolean): void {
  enabled = on;
  try { storage()?.setItem(SFX_STORAGE_KEY, on ? 'true' : 'false'); } catch { /* storage unavailable */ }
  for (const l of listeners) l(on);
}

export function toggleSfx(): boolean {
  const next = !isSfxEnabled();
  setSfxEnabled(next);
  if (next) { unlockAudio(); playCoin(); }
  return next;
}

export function onSfxChange(fn: (on: boolean) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function AudioCtor(): typeof AudioContext | null {
  const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function getCtx(): AudioContext | null {
  if (ctx) return ctx;
  const C = AudioCtor();
  if (!C) return null;
  try { ctx = new C(); } catch { ctx = null; }
  return ctx;
}

/** Resume the AudioContext from a user gesture (required by iPhone Safari). Safe to call anytime. */
export function unlockAudio(): void {
  const c = getCtx();
  if (!c) return;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => {});
    if (!unlocked) {
      // Play a silent buffer so iOS marks the context as user-started.
      const buf = c.createBuffer(1, 1, 22050);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      src.start(0);
      unlocked = true;
    }
  } catch { /* ignore */ }
}

/** Install a one-time gesture listener that unlocks audio. Returns a cleanup function. */
export function installAudioUnlock(): () => void {
  const g = globalThis as unknown as { addEventListener?: typeof addEventListener; removeEventListener?: typeof removeEventListener };
  if (!g.addEventListener) return () => {};
  const handler = () => { unlockAudio(); };
  g.addEventListener('pointerdown', handler, { passive: true });
  g.addEventListener('touchend', handler, { passive: true });
  g.addEventListener('keydown', handler);
  return () => {
    g.removeEventListener?.('pointerdown', handler);
    g.removeEventListener?.('touchend', handler);
    g.removeEventListener?.('keydown', handler);
  };
}

interface ToneOpts {
  freq: number;
  dur: number;
  type?: OscillatorType;
  gain?: number;
  at?: number;
  slideTo?: number;
  attack?: number;
}

function tone(c: AudioContext, o: ToneOpts): void {
  const t0 = c.currentTime + (o.at ?? 0);
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, t0);
  if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(o.slideTo, t0 + o.dur);
  const peak = o.gain ?? 0.12;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + (o.attack ?? 0.008));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  osc.connect(g).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + o.dur + 0.02);
}

/** Short filtered noise burst (wood / stone / metal texture). */
function noise(c: AudioContext, o: { dur: number; gain: number; freq: number; q?: number; at?: number; type?: BiquadFilterType }): void {
  const t0 = c.currentTime + (o.at ?? 0);
  const len = Math.max(1, Math.floor(c.sampleRate * o.dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = o.type ?? 'bandpass';
  f.frequency.value = o.freq;
  f.Q.value = o.q ?? 1;
  const g = c.createGain();
  g.gain.value = o.gain;
  src.connect(f).connect(g).connect(c.destination);
  src.start(t0);
}

function play(fn: (c: AudioContext) => void): void {
  if (!isSfxEnabled()) return;
  const c = getCtx();
  if (!c) return;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => {});
    fn(c);
  } catch { /* audio failure must never break the game */ }
}

let lastClick = 0;
/** Soft wooden parchment tap. */
export function playClick(): void {
  const now = Date.now();
  if (now - lastClick < 40) return;
  lastClick = now;
  play((c) => {
    noise(c, { dur: 0.045, gain: 0.18, freq: 1800, q: 0.8 });
    tone(c, { freq: 420, slideTo: 260, dur: 0.06, type: 'triangle', gain: 0.08 });
  });
}

/** Crisp gold coin chime. */
export function playCoin(): void {
  play((c) => {
    tone(c, { freq: 1760, dur: 0.12, type: 'triangle', gain: 0.09 });
    tone(c, { freq: 2637, dur: 0.28, type: 'sine', gain: 0.08, at: 0.06 });
    tone(c, { freq: 3520, dur: 0.18, type: 'sine', gain: 0.03, at: 0.06 });
  });
}

/** Warm hammered wood/stone upgrade chord. */
export function playBuild(): void {
  play((c) => {
    noise(c, { dur: 0.07, gain: 0.22, freq: 320, q: 0.7, type: 'lowpass' });
    noise(c, { dur: 0.06, gain: 0.16, freq: 380, q: 0.7, type: 'lowpass', at: 0.16 });
    for (const [i, f] of [196, 246.94, 293.66].entries()) tone(c, { freq: f, dur: 0.55, type: 'triangle', gain: 0.07, at: 0.2 + i * 0.03, attack: 0.03 });
  });
}

/** Metallic anvil clink. */
export function playForge(): void {
  play((c) => {
    noise(c, { dur: 0.05, gain: 0.12, freq: 4000, q: 1.5, type: 'highpass' });
    tone(c, { freq: 2200, dur: 0.22, type: 'square', gain: 0.025 });
    tone(c, { freq: 3310, dur: 0.3, type: 'sine', gain: 0.06 });
    tone(c, { freq: 4970, dur: 0.18, type: 'sine', gain: 0.03, at: 0.01 });
  });
}

/** Low brass war horn fifth. */
export function playHorn(): void {
  play((c) => {
    for (const f of [146.83, 220]) {
      tone(c, { freq: f * 0.985, slideTo: f, dur: 0.7, type: 'sawtooth', gain: 0.05, attack: 0.08 });
    }
    tone(c, { freq: 293.66, dur: 0.6, type: 'triangle', gain: 0.04, at: 0.05, attack: 0.1 });
  });
}

/** Short triumphant fanfare. */
export function playVictory(): void {
  play((c) => {
    const notes = [392, 523.25, 659.25, 783.99];
    notes.forEach((f, i) => tone(c, { freq: f, dur: i === notes.length - 1 ? 0.6 : 0.16, type: 'triangle', gain: 0.09, at: i * 0.12 }));
    tone(c, { freq: 392, dur: 0.6, type: 'sine', gain: 0.05, at: 0.36 });
  });
}

/** Muted low chord. */
export function playDefeat(): void {
  play((c) => {
    tone(c, { freq: 196, slideTo: 185, dur: 0.7, type: 'triangle', gain: 0.09, attack: 0.04 });
    tone(c, { freq: 233.08, slideTo: 220, dur: 0.7, type: 'sine', gain: 0.06, at: 0.05, attack: 0.04 });
    tone(c, { freq: 146.83, dur: 0.8, type: 'sine', gain: 0.06, at: 0.1, attack: 0.05 });
  });
}
