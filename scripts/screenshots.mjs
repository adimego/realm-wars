#!/usr/bin/env node
// Standard desktop and mobile screenshots of the built game, combined into one preview image.
// Usage: node scripts/screenshots.mjs [--out dir] [--save save.json] [--no-build]
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const out = path.resolve(opt('--out', fs.existsSync('/workspace/realm-wars/map-previews') ? '/workspace/realm-wars/map-previews/latest' : path.join(os.tmpdir(), 'realm-wars-screenshots')));
const savePath = opt('--save', process.env.REALM_WARS_SCREENSHOT_SAVE);
fs.mkdirSync(out, { recursive: true });

if (!args.includes('--no-build') || !fs.existsSync(path.join(root, 'dist/index.html'))) {
  const r = spawnSync('timeout', ['180', 'npx', 'vite', 'build'], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

async function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', '/workspace/mtg-commander-plan/node_modules/playwright/index.mjs'].filter(Boolean);
  for (const c of candidates) {
    try {
      if (path.isAbsolute(c)) { if (fs.existsSync(c)) return await import(pathToFileURL(c).href); }
      else {
        const resolved = createRequire(path.join(root, 'package.json')).resolve(c);
        return createRequire(path.join(root, 'package.json'))(resolved);
      }
    } catch { /* try next */ }
  }
  throw new Error('Playwright not found. Install playwright or set PLAYWRIGHT_MODULE to its module path.');
}
const { chromium } = await loadPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const dist = path.join(root, 'dist');
const server = http.createServer((req, res) => {
  try {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/realm-wars\/?/, '');
    let file = path.resolve(dist, u || 'index.html');
    if (!file.startsWith(dist + path.sep)) { res.writeHead(403); res.end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch { res.writeHead(500); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port + '/realm-wars/';

const devices = [
  { name: 'desktop', opts: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
  { name: 'mobile', opts: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
];
const shots = [];
const errors = [];
const executablePath = process.env.CHROME_PATH || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const browser = await chromium.launch({ executablePath, timeout: 30000 });
const deadline = setTimeout(() => { console.error('Screenshot timeout'); process.exit(1); }, 180000);
try {
  for (const d of devices) {
    const ctx = await browser.newContext({ ...d.opts, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await ctx.route('**/*', (route) => {
      const u = new URL(route.request().url());
      return ['localhost', '127.0.0.1'].includes(u.hostname) || ['data:', 'blob:'].includes(u.protocol) ? route.continue() : route.abort();
    });
    if (savePath) {
      const s = JSON.parse(fs.readFileSync(savePath, 'utf8'));
      s.lastTick = Date.now();
      await ctx.addInitScript((raw) => { if (!localStorage.getItem('realm-wars-save-v1')) localStorage.setItem('realm-wars-save-v1', raw); }, JSON.stringify(s));
    }
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    page.on('pageerror', (e) => errors.push(d.name + ': ' + e.message));
    const capture = async (name) => {
      const file = path.join(out, name + '-' + d.name + '.png');
      await page.screenshot({ path: file });
      shots.push({ file, label: name + ' — ' + d.name, device: d.name });
      console.log(file);
    };
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('.mode-screen').waitFor();
    await page.waitForTimeout(500);
    await capture('menu');
    await page.getByRole('button', { name: /Enter Solo Kingdom/ }).click({ timeout: 60000 });
    await page.waitForTimeout(1000);
    const skip = page.getByRole('button', { name: /^skip/i });
    if (await skip.count()) await skip.first().click().catch(() => {});
    await capture('city');
    const nav = page.locator('[data-nav="map"]');
    if (await nav.count()) await nav.first().click();
    else await page.getByRole('button', { name: /map/i }).first().click();
    await page.locator('canvas.pixi-map[data-ready="1"]').waitFor({ timeout: 30000 });
    await page.waitForTimeout(1000);
    await capture('map');
    await ctx.close();
  }
  const cells = shots.map((s) => '<figure class="' + s.device + '"><figcaption>' + s.label + '</figcaption><img src="data:image/png;base64,' + fs.readFileSync(s.file).toString('base64') + '"></figure>').join('');
  const page = await browser.newPage({ viewport: { width: 1800, height: 1400 } });
  await page.setContent('<style>body{margin:0;padding:16px;background:#211d17;color:#fff;font:16px Arial}main{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;align-items:start}figure{margin:0}figcaption{padding:0 0 6px}img{width:100%;display:block}.mobile img{width:62%;margin:auto}</style><main>' + cells + '</main>');
  const combined = path.join(out, 'combined.png');
  await page.screenshot({ path: combined, fullPage: true });
  console.log(combined);
} finally {
  clearTimeout(deadline);
  await browser.close();
  server.close();
}
if (errors.length) { console.error('Page errors:\n' + errors.join('\n')); process.exit(1); }
