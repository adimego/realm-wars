/**
 * Compact deltas between consecutive Multiplayer state messages.
 *
 * A delta describes how to turn the previously delivered message into the next one:
 * - objects: changed keys and removed keys;
 * - arrays whose items are objects with unique string ids: item order, removed ids and per-item deltas;
 * - anything else that changed: the new value.
 * Applying every delta in order reproduces exactly the messages the server would have sent in full.
 */

type Obj = Record<string, unknown>;

export interface ObjDelta { t: 'o'; c?: Record<string, Delta>; d?: string[] }
export interface ArrDelta { t: 'a'; order: string[]; c?: Record<string, Delta>; d?: string[] }
export interface SetDelta { t: 's'; v: unknown }
export type Delta = ObjDelta | ArrDelta | SetDelta;

function isObj(v: unknown): v is Obj {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Items keyed by unique string id, or null if the array is not of that shape. */
function keyed(arr: unknown[]): Map<string, Obj> | null {
  const m = new Map<string, Obj>();
  for (const it of arr) {
    if (!isObj(it) || typeof it.id !== 'string' || m.has(it.id)) return null;
    m.set(it.id, it);
  }
  return m;
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    if (a !== null && b !== null && typeof a !== 'object' && typeof b !== 'object' && a !== undefined && b !== undefined && a !== a === (b !== b)) {
      // Primitive values serialize identically only when both are null-like non-finite numbers.
      if (typeof a === 'number' && typeof b === 'number' && !Number.isFinite(a) && !Number.isFinite(b)) return true;
      return false;
    }
    return JSON.stringify(a) === JSON.stringify(b);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i], y = b[i];
      if (x === y) continue;
      if (x === undefined || y === undefined || (x !== null && typeof x === 'object' && 'toJSON' in x) || (y !== null && typeof y === 'object' && 'toJSON' in y)) {
        return JSON.stringify(a) === JSON.stringify(b);
      }
      if (!sameJson(x, y)) return false;
    }
    return true;
  }
  if (isObj(a) && isObj(b)) {
    if ('toJSON' in a || 'toJSON' in b) return JSON.stringify(a) === JSON.stringify(b);
    const ak = Object.keys(a), bk = Object.keys(b);
    let j = 0;
    for (let i = 0; i < ak.length; i++) {
      const k = ak[i], x = a[k];
      if (x === undefined || typeof x === 'function' || typeof x === 'symbol') return JSON.stringify(a) === JSON.stringify(b);
      if (ak[i] !== bk[j]) return diffJson(a, b);
      const y = b[bk[j++]];
      if (y === undefined || typeof y === 'function' || typeof y === 'symbol') return JSON.stringify(a) === JSON.stringify(b);
      if (x !== y && !sameJson(x, y)) return false;
    }
    return j === bk.length || diffJson(a, b);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Conservative fallback when object shapes differ (JSON omits undefined properties). */
function diffJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Delta from prev to next, or undefined if they are identical. */
export function diffValue(prev: unknown, next: unknown): Delta | undefined {
  if (prev === next) return undefined;
  if (isObj(prev) && isObj(next)) {
    const c: Record<string, Delta> = {};
    const d: string[] = [];
    let changed = false;
    for (const k of Object.keys(next)) {
      if (!(k in prev)) { c[k] = { t: 's', v: next[k] }; changed = true; continue; }
      const sub = diffValue(prev[k], next[k]);
      if (sub) { c[k] = sub; changed = true; }
    }
    for (const k of Object.keys(prev)) if (!(k in next)) { d.push(k); changed = true; }
    if (!changed) return undefined;
    const out: ObjDelta = { t: 'o' };
    if (Object.keys(c).length) out.c = c;
    if (d.length) out.d = d;
    return out;
  }
  if (Array.isArray(prev) && Array.isArray(next)) {
    const pm = keyed(prev);
    const nm = keyed(next);
    if (pm && nm) {
      const order = (next as Obj[]).map((x) => x.id as string);
      const c: Record<string, Delta> = {};
      let changed = order.length !== prev.length || order.some((id, i) => (prev[i] as Obj).id !== id);
      for (const id of order) {
        const before = pm.get(id);
        if (!before) { c[id] = { t: 's', v: nm.get(id) }; changed = true; continue; }
        const sub = diffValue(before, nm.get(id));
        if (sub) { c[id] = sub; changed = true; }
      }
      const d = [...pm.keys()].filter((id) => !nm.has(id));
      if (d.length) changed = true;
      if (!changed) return undefined;
      const out: ArrDelta = { t: 'a', order };
      if (Object.keys(c).length) out.c = c;
      if (d.length) out.d = d;
      return out;
    }
  }
  if (sameJson(prev, next)) return undefined;
  return { t: 's', v: next };
}

/** Apply a delta to prev, returning the next value (unchanged parts are reused). */
export function applyDelta(prev: unknown, delta: Delta): unknown {
  if (delta.t === 's') return delta.v;
  if (delta.t === 'o') {
    const base: Obj = isObj(prev) ? { ...prev } : {};
    if (delta.d) for (const k of delta.d) delete base[k];
    if (delta.c) for (const [k, sub] of Object.entries(delta.c)) base[k] = applyDelta(base[k], sub);
    return base;
  }
  const prevArr = Array.isArray(prev) ? (prev as unknown[]) : [];
  const pm = keyed(prevArr) ?? new Map<string, Obj>();
  return delta.order.map((id) => {
    const sub = delta.c?.[id];
    const before = pm.get(id);
    if (!sub) return before;
    return applyDelta(before, sub);
  });
}

/** The fields of a state message that deltas are computed over. */
export const DELTA_FIELDS = ['state', 'allianceChat', 'alliances', 'onlineCount', 'serverTime', 'push', 'rankings'] as const;

export function deltaPayloadOf(msg: Record<string, unknown>): Obj {
  const out: Obj = {};
  for (const k of DELTA_FIELDS) if (msg[k] !== undefined) out[k] = msg[k];
  return out;
}
