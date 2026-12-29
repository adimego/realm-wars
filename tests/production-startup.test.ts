
import { describe, it, expect } from 'vitest';
import { build } from 'vite';
import { JSDOM, VirtualConsole } from 'jsdom';
import { fileURLToPath } from 'node:url';

describe('production frontend startup', () => {
  it('initialises the bundled app and renders the first screen', async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const result = await build({
      root,
      configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
      logLevel: 'silent',
      build: { write: false, copyPublicDir: false, minify: false, reportCompressedSize: false },
    });
    const outputs = Array.isArray(result) ? result : [result];
    const chunks = outputs.flatMap((o) => ('output' in o ? o.output : []));
    const entry = chunks.find((c) => c.type === 'chunk' && c.isEntry);
    expect(entry).toBeDefined();

    const errors: string[] = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', (e: Error) => errors.push(e.stack || e.message));
    vc.on('error', (...args: unknown[]) => errors.push(args.map(String).join(' ')));
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'https://example.test/realm-wars/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      virtualConsole: vc,
    });
    try {
      const w = dom.window as unknown as Record<string, unknown> & Window;
      w.matchMedia = () => ({
        matches: false, media: '', onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
        dispatchEvent() { return false; },
      }) as unknown as MediaQueryList;
      for (const name of ['fetch', 'Request', 'Response', 'Headers', 'TextEncoder', 'TextDecoder', 'structuredClone', 'BroadcastChannel', 'MessageChannel', 'CompressionStream', 'DecompressionStream']) {
        if (!(name in w)) w[name] = (globalThis as unknown as Record<string, unknown>)[name];
      }
      w.__dynamicImport = () => Promise.reject(new Error('dynamic import unavailable in startup test'));
      w.fetch = (() => Promise.reject(new Error('offline test'))) as typeof fetch;
      w.addEventListener('error', (e) => errors.push(String(e.error?.stack || e.message)));
      if (entry && entry.type === 'chunk') {
        const code = entry.code
          .replaceAll('import.meta', '({url:location.href,env:{MODE:"production",DEV:false,PROD:true,BASE_URL:"/realm-wars/"}})')
          .replace(/\bexport\s*\{[^}]*\}\s*;?/g, '')
          .replace(/\bimport\s*\(/g, 'globalThis.__dynamicImport(');
        try {
          dom.window.eval(code);
        } catch (e) { errors.push(e instanceof Error ? (e.stack || e.message) : String(e)); }
      }
      await new Promise((r) => setTimeout(r, 100));
      expect(errors.filter((e) => !/Not implemented/.test(e))).toEqual([]);
      expect(dom.window.document.getElementById('root')!.textContent).toContain('Choose your path');
    } finally {
      dom.window.close();
    }
  }, 30000);
});
