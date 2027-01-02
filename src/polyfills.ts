// Runtime APIs that transpiling syntax does not add. Install before any game module loads.
const g = globalThis as unknown as Record<string, unknown>;

if (typeof g.structuredClone !== 'function') {
  const clone = (value: unknown, seen: Map<object, unknown>): unknown => {
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'function' || typeof value === 'symbol') throw new TypeError('Value could not be cloned.');
      return value;
    }
    const obj = value as object;
    if (seen.has(obj)) return seen.get(obj);
    if (obj instanceof Date) return new Date(obj.getTime());
    if (obj instanceof RegExp) return new RegExp(obj.source, obj.flags);
    if (typeof ArrayBuffer !== 'undefined' && obj instanceof ArrayBuffer) return obj.slice(0);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(obj)) {
      const view = obj as unknown as { constructor: new (...args: unknown[]) => object; buffer: ArrayBuffer; byteOffset: number; byteLength: number };
      if (obj instanceof DataView) return new DataView(obj.buffer.slice(obj.byteOffset, obj.byteOffset + obj.byteLength));
      return new view.constructor(obj);
    }
    if (obj instanceof Map) {
      const out = new Map(); seen.set(obj, out);
      obj.forEach((v, k) => out.set(clone(k, seen), clone(v, seen)));
      return out;
    }
    if (obj instanceof Set) {
      const out = new Set(); seen.set(obj, out);
      obj.forEach((v) => out.add(clone(v, seen)));
      return out;
    }
    const out: Record<string, unknown> | unknown[] = Array.isArray(obj) ? new Array(obj.length) : {};
    seen.set(obj, out);
    for (const key of Object.keys(obj)) {
      Object.defineProperty(out, key, {
        value: clone((obj as Record<string, unknown>)[key], seen),
        writable: true, enumerable: true, configurable: true,
      });
    }
    return out;
  };
  g.structuredClone = (value: unknown) => clone(value, new Map());
}

if (typeof Object.hasOwn !== 'function') {
  Object.defineProperty(Object, 'hasOwn', {
    configurable: true, writable: true,
    value: (obj: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(Object(obj), key),
  });
}

function addAt(proto: { length?: number }): void {
  if (typeof (proto as { at?: unknown }).at === 'function') return;
  Object.defineProperty(proto, 'at', {
    configurable: true, writable: true,
    value: function (this: ArrayLike<unknown>, index: number) {
      const obj = Object(this) as ArrayLike<unknown>;
      const n = Math.trunc(Number(index) || 0);
      const k = n < 0 ? obj.length + n : n;
      return k < 0 || k >= obj.length ? undefined : obj[k];
    },
  });
}
addAt(Array.prototype);
addAt(String.prototype);
