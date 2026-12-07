// `npm run dev` (tools/dev.mjs): site + proxy wired together, secrets kept server side. Uses a fake credential and
// private ports; nothing is sent to any real service (only /capabilities and local files are requested).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { root } from './helpers.mjs';

const SECRET = 'DEV_TEST_SECRET_0123456789abcdef';

function start(env) {
  const p = spawn(process.execPath, [path.join(root, 'tools/dev.mjs')], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
  const ready = new Promise((resolve) => {
    const t = setInterval(() => { if (/Press Ctrl\+C/.test(out) || p.exitCode !== null) { clearInterval(t); resolve(); } }, 50);
    setTimeout(() => { clearInterval(t); resolve(); }, 8000);
  });
  return { p, ready, get out() { return out; }, get err() { return err; } };
}

test('dev server: serves a config pointing at the local proxy, never the secret, and refuses sensitive paths', async (t) => {
  const d = start({ TMDB_API_KEY: SECRET, SITE_PORT: '18080', PORT: '18787', LOG: '0' });
  t.after(() => d.p.kill());
  await d.ready;
  assert.match(d.out, /site\s+http:\/\/127\.0\.0\.1:18080/);
  const site = 'http://127.0.0.1:18080';
  const cfg = await (await fetch(site + '/js/config.js')).text();
  assert.ok(cfg.includes('"proxyUrl": "http://127.0.0.1:18787"'), 'config points at the local proxy');
  assert.ok(!cfg.includes(SECRET), 'secret never in the browser config');
  assert.equal((await fetch(site + '/')).status, 200);
  assert.equal((await fetch(site + '/css/movees.css')).status, 200);
  for (const p of ['/.env', '/.env.example', '/server/tmdb-proxy.mjs', '/node_modules/x', '/..%2F..%2Fpackage.json', '/%2e%2e%2f.env']) {
    const r = await fetch(site + p);
    assert.ok([403, 404].includes(r.status), p + ' -> ' + r.status);
  }
  const caps = await fetch('http://127.0.0.1:18787/capabilities', { headers: { Origin: site } });
  assert.deepEqual((await caps.json()).tmdb, true);
  assert.equal(caps.headers.get('access-control-allow-origin'), site, 'the local site is an allowed origin');
  assert.ok(!(d.out + d.err).includes(SECRET), 'the secret is never logged');
});

test('dev server: refuses to start without any credential and says how to fix it', async () => {
  const d = start({ SITE_PORT: '18081', PORT: '18788' });
  await new Promise((r) => d.p.on('exit', r));
  assert.equal(d.p.exitCode, 1);
  assert.match(d.err, /No credentials found/);
});
