// The TMDB proxy against a LOCAL FAKE upstream (a Node server standing in for api.themoviedb.org).
// This proves the proxy's own behaviour (validation, credential handling, CORS, caching, limits).
// It says nothing about real TMDB responses: see tests/live/.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createProxy } from '../server/tmdb-proxy.mjs';
import { root } from './helpers.mjs';

const SECRET = 'SECRET_KEY_0123456789abcdef';
const SITE = 'https://site.test';

function listen(server) {
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res(server.address().port)));
}
async function setup(opts = {}, upstreamHandler) {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    if (upstreamHandler) return upstreamHandler(req, res, seen.length);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ page: 1, results: [{ id: 1, title: 'Fixture' }] }));
  });
  const up = await listen(upstream);
  const proxy = createProxy({ apiKey: SECRET, origins: [SITE], upstream: 'http://127.0.0.1:' + up, log: false, ...opts });
  const port = await listen(proxy);
  const get = (p, headers = {}, method = 'GET') => fetch('http://127.0.0.1:' + port + p, { method, headers });
  const close = () => { proxy.close(); upstream.close(); proxy.closeAllConnections?.(); upstream.closeAllConnections?.(); };
  return { get, seen, close, proxy };
}
const withSite = { Origin: SITE };

test('forwards an allowed request, adds the key server-side and forces adult content off', async (t) => {
  const { get, seen, close } = await setup(); t.after(close);
  const r = await get('/3/discover/movie?page=2&with_genres=28&sort_by=popularity.desc&include_adult=false&language=en-US', withSite);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), SITE);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const u = new URL(seen[0].url, 'http://x');
  assert.equal(u.searchParams.get('api_key'), SECRET);
  assert.equal(u.searchParams.get('include_adult'), 'false');
  assert.equal(u.searchParams.get('with_genres'), '28');
  const everything = JSON.stringify([...r.headers]) + (await r.text());
  assert.ok(!everything.includes(SECRET), 'the credential never appears in what the browser receives');
});

test('search always sends include_adult=false even when the client omits it', async (t) => {
  const { get, seen, close } = await setup(); t.after(close);
  await get('/3/search/tv?query=batman', withSite);
  assert.equal(new URL(seen[0].url, 'http://x').searchParams.get('include_adult'), 'false');
});

test('bearer-token mode sends Authorization and no api_key', async (t) => {
  const { get, seen, close } = await setup({ apiKey: '', accessToken: 'TOKEN_abcdefghijklmnop' }); t.after(close);
  await get('/3/movie/603', withSite);
  assert.equal(seen[0].headers.authorization, 'Bearer TOKEN_abcdefghijklmnop');
  assert.equal(new URL(seen[0].url, 'http://x').searchParams.has('api_key'), false);
});

test('client-supplied credentials and unknown parameters never reach the upstream', async (t) => {
  const { get, seen, close } = await setup(); t.after(close);
  await get('/3/movie/603?api_key=attacker&session_id=1&append_to_response=credits,recommendations', withSite);
  const u = new URL(seen[0].url, 'http://x');
  assert.equal(u.searchParams.get('api_key'), SECRET);
  assert.equal(u.searchParams.has('session_id'), false);
  assert.equal(u.searchParams.get('append_to_response'), 'credits,recommendations');
});

test('only the proxied endpoints are reachable', async (t) => {
  const { get, seen, close } = await setup(); t.after(close);
  for (const p of ['/', '/3/account', '/3/movie/abc', '/3/movie/1/credits', '/3/movie/1/../../account', '/3/movie/%2e%2e/account', '/3/person/1/images', '/3/tv/1/credits', '/4/list/1', '/3/discover/movie/extra', '/3/authentication/guest_session/new', '/3/search/person', '/3/movie/popular/extra', '/3/discover/all', '/omdb', '/spotify/search', '/reddit/hot.json']) {
    const r = await get(p, withSite);
    assert.equal(r.status, 404, p);
  }
  assert.equal(seen.length, 0, 'nothing was forwarded');
});

test('only GET (and OPTIONS preflight) are allowed', async (t) => {
  const { get, seen, close } = await setup(); t.after(close);
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await get('/3/movie/1', withSite, m)).status, 405, m);
  const pre = await get('/3/movie/1', { ...withSite, 'Access-Control-Request-Method': 'GET' }, 'OPTIONS');
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), SITE);
  assert.equal(seen.length, 0);
});

test('parameters are validated strictly', async (t) => {
  const { get, seen, close } = await setup(); t.after(close);
  const bad = ['page=0', 'page=501', 'page=abc', 'page=1;2', 'sort_by=evil', 'sort_by=popularity.desc,x', 'include_adult=true', 'with_genres=1;2',
    'with_genres=1,2,3,4,5,6', 'with_genres=abc', 'vote_average.gte=11', 'vote_average.gte=x', 'vote_count.gte=-1', 'primary_release_date.lte=today',
    'language=english', 'language=en_US', 'append_to_response=images', 'append_to_response=credits,../x', 'query=' + 'a'.repeat(101), 'query='];
  for (const q of bad) {
    const r = await get('/3/discover/movie?' + q, withSite);
    assert.equal(r.status, 400, q);
  }
  assert.equal(seen.length, 0);
  assert.equal((await get('/3/discover/movie?' + 'x'.repeat(2100), withSite)).status, 414);
});

test('CORS: unknown browser origins are refused, server-to-server calls without Origin work', async (t) => {
  const { get, close } = await setup(); t.after(close);
  const evil = await get('/3/movie/1', { Origin: 'https://evil.test' });
  assert.equal(evil.status, 403);
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  assert.equal((await get('/3/movie/1')).status, 200);
  assert.equal((await get('/healthz', { Origin: 'https://evil.test' })).status, 200, 'health check is origin-independent');
});

test('responses are cached and the second identical request does not reach TMDB', async (t) => {
  const { get, seen, close } = await setup(); t.after(close);
  const a = await get('/3/discover/movie?page=1&with_genres=28', withSite);
  const b = await get('/3/discover/movie?with_genres=28&page=1', withSite); // same query, different order
  assert.equal(a.headers.get('x-proxy-cache'), 'MISS');
  assert.equal(b.headers.get('x-proxy-cache'), 'HIT');
  assert.match(a.headers.get('cache-control'), /public, max-age=\d+/);
  assert.equal(seen.length, 1);
});

test('upstream errors are relayed, never cached, and 429 keeps Retry-After', async (t) => {
  let n = 0;
  const { get, seen, close } = await setup({}, (req, res) => {
    n++;
    if (n === 1) { res.writeHead(429, { 'Retry-After': '30', 'Content-Type': 'application/json' }); return res.end('{}'); }
    if (n === 2) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"status_code":7,"status_message":"Invalid API key"}'); }
    res.end('{"ok":true}');
  });
  t.after(close);
  const r429 = await get('/3/movie/1', withSite);
  assert.equal(r429.status, 429);
  assert.equal(r429.headers.get('retry-after'), '30');
  const r401 = await get('/3/movie/1', withSite);
  assert.equal(r401.status, 401);
  assert.equal((await r401.json()).status_code, 7);
  assert.equal((await get('/3/movie/1', withSite)).status, 200, 'failures were not cached');
  assert.equal(seen.length, 3);
});

test('an unreachable or oversized upstream becomes a 502 without leaking details', async (t) => {
  const dead = createProxy({ apiKey: SECRET, origins: [SITE], upstream: 'http://127.0.0.1:1', log: false });
  const port = await listen(dead); t.after(() => dead.close());
  const r = await fetch('http://127.0.0.1:' + port + '/3/movie/1', { headers: withSite });
  assert.equal(r.status, 502);
  assert.deepEqual(await r.json(), { error: 'Upstream request failed' });
  const { get, close } = await setup({}, (req, res) => res.end('x'.repeat(2 * 1024 * 1024 + 10))); t.after(close);
  assert.equal((await get('/3/movie/2', withSite)).status, 502);
});

test('each client is rate limited with a Retry-After hint', async (t) => {
  const { get, close } = await setup({ rateLimit: 3 }); t.after(close);
  for (let i = 0; i < 3; i++) assert.equal((await get('/3/movie/' + i, withSite)).status, 200);
  const r = await get('/3/movie/9', withSite);
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) >= 1);
});

test('refuses to start without a credential', () => {
  assert.throws(() => createProxy({ origins: [SITE] }), /TMDB_API_KEY/);
});

function run(env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(root, 'server/tmdb-proxy.mjs')], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => resolve({ code, out, err }));
    setTimeout(() => p.kill(), 1500);
  });
}

test('production start-up requires explicit origins, refuses wildcards and never prints the key', async () => {
  const noOrigin = await run({ NODE_ENV: 'production', TMDB_API_KEY: SECRET, PORT: '0' });
  assert.equal(noOrigin.code, 1);
  assert.match(noOrigin.err, /ALLOW_ORIGIN/);
  const wild = await run({ NODE_ENV: 'production', TMDB_API_KEY: SECRET, ALLOW_ORIGIN: '*', PORT: '0' });
  assert.equal(wild.code, 1);
  const noKey = await run({ PORT: '0' });
  assert.equal(noKey.code, 1);
  assert.match(noKey.err, /TMDB_API_KEY/);
  const ok = await run({ NODE_ENV: 'production', TMDB_API_KEY: SECRET, ALLOW_ORIGIN: SITE, PORT: '0' });
  assert.match(ok.out, /listening on http:\/\/127\.0\.0\.1:0/);
  for (const r of [noOrigin, wild, noKey, ok]) assert.ok(!(r.out + r.err).includes(SECRET), 'key never logged');
});
