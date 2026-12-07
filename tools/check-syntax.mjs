// Syntax-check every JavaScript file the project ships or runs (no dependencies).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs = ['js', 'server', 'tools', 'tests'];
const skip = /(jquery\.min|site|webfont)\.js$/;
let failed = 0, n = 0;
function walk(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|mjs)$/.test(e.name) && !skip.test(e.name)) {
      n++;
      const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
      if (r.status !== 0) { failed++; console.error('FAIL ' + path.relative(root, p) + '\n' + r.stderr); }
    }
  }
}
dirs.forEach((d) => walk(path.join(root, d)));
console.log(`${n - failed}/${n} files pass syntax check`);
process.exit(failed ? 1 : 0);
