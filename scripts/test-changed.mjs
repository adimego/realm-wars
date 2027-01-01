#!/usr/bin/env node
// Run tests directly related to changes since origin/main, including uncommitted and untracked files.
// Usage: node scripts/test-changed.mjs [--dry-run] [--base <ref>]
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const args = process.argv.slice(2);
const baseIndex = args.indexOf('--base');
const base = baseIndex >= 0 ? args[baseIndex + 1] : 'origin/main';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).split('\n').filter(Boolean);
const mergeBase = git('merge-base', base, 'HEAD')[0];
const changed = [...new Set([...git('diff', '--name-only', mergeBase), ...git('ls-files', '--others', '--exclude-standard')])];
const isTest = (f) => /^(tests\/.*|src\/.*\/__tests__\/.*)\.test\.tsx?$/.test(f);
const tests = [...new Set([...git('ls-files'), ...git('ls-files', '--others', '--exclude-standard')])].filter((f) => isTest(f) && fs.existsSync(f));
const strip = (f) => f.replace(/\.(tsx?|jsx?|mjs)$/, '').replace(/\/index$/, '');
const scored = [];

for (const t of tests) {
  let score = changed.includes(t) ? 100 : 0;
  const text = fs.readFileSync(t, 'utf8');
  const imports = [...text.matchAll(/(?:from\s*|import\s*\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)]
    .map((m) => strip(path.posix.normalize(path.posix.join(path.posix.dirname(t), m[1]))));
  for (const f of changed) {
    if (!/^(src|server)\//.test(f)) continue;
    const name = path.posix.basename(strip(f)).toLowerCase();
    if (path.posix.basename(t).toLowerCase().includes(name)) score += 10;
    if (imports.includes(strip(f))) score += /^(src\/App\.tsx|src\/game\/sim\/(engine|types)\.ts)$/.test(f) ? 0.1 : 1;
  }
  if (score > 0) scored.push({ t, score });
}
console.log('Changed files:', changed.length ? changed.join(', ') : '(none)');
scored.sort((a, b) => b.score - a.score || a.t.localeCompare(b.t));
const MAX = 16;
const run = scored.slice(0, MAX).map((x) => x.t).sort();
if (!run.length) {
  console.log('No directly related tests.');
  process.exit(0);
}
if (scored.length > MAX) console.log('Selected the ' + MAX + ' most specific of ' + scored.length + ' related tests; run the full suite before release.');
console.log('Tests:', run.join(' '));
if (args.includes('--dry-run')) process.exit(0);
const r = spawnSync('timeout', ['180', 'npx', 'vitest', 'run', ...run], { stdio: 'inherit' });
process.exit(r.status ?? 1);
