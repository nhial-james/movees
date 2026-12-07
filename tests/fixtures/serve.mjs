// FIXTURE ENVIRONMENT for browser tests of the optional services (TMDB, OMDb, Spotify, Reddit).
//
//   node tests/fixtures/serve.mjs          then open  http://127.0.0.1:8085/tests/browser/e2e-fixture.html
//
// Starts (1) a fake upstream with invented data (tests/fixtures/fake-upstream.mjs, port 8810), (2) the REAL proxy
// (server/tmdb-proxy.mjs) pointed at it with obviously fake credentials (port 8788), and (3) a static server for this project
// (port 8085) that serves everything unchanged except /js/config.js, which points the site at the proxy and at a deliberately
// invalid live-feed URL. js/config.js on disk is never edited. Nothing here talks to a real service or uses a real credential.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeUpstream } from './fake-upstream.mjs';
import { createProxy } from '../../server/tmdb-proxy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SITE_PORT = 8085, PROXY_PORT = 8789, UP = 'http://127.0.0.1:8810';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.ico': 'image/x-icon', '.txt': 'text/plain' };

await startFakeUpstream(8810);
// FIXTURE_REAL_OMDB=1 (with OMDB_API_KEY in the environment) sends OMDb calls to the REAL service; TMDB etc. stay fake.
const realOmdb = !!(process.env.FIXTURE_REAL_OMDB && process.env.OMDB_API_KEY);
const proxy = createProxy({
  apiKey: 'FIXTURE_TMDB_KEY_not_real', omdbKey: realOmdb ? process.env.OMDB_API_KEY : 'FIXTURE_OMDB_not_real', spotifyId: 'FIXTURE_SPOTIFY_ID', spotifySecret: 'FIXTURE_SPOTIFY_SECRET',
  origins: ['http://127.0.0.1:' + SITE_PORT], log: false, browserCache: false,
  upstream: UP, omdbBase: realOmdb ? undefined : UP + '/omdb', spotifyApi: UP + '/spotify/v1', spotifyTokenUrl: UP + '/spotify/token', redditBase: process.env.FIXTURE_REAL_REDDIT ? undefined : UP + '/reddit' // FIXTURE_REAL_REDDIT=1 sends Reddit calls to the real service (honest User-Agent)
});
await new Promise((r) => proxy.listen(PROXY_PORT, '127.0.0.1', r));

const FIXTURE_CONFIG = 'window.MOVEES_CONFIG = ' + JSON.stringify({
  tmdb: { apiKey: '', accessToken: '', proxyUrl: 'http://127.0.0.1:' + PROXY_PORT, language: 'en-US', region: 'US' },
  anilist: { endpoint: 'https://graphql.anilist.co' },
  live: { feedUrl: 'http://insecure.example/feed.json' }, // not https and not localhost: must be ignored, never requested
  forms: { endpoint: '' }, siteUrl: '',
  // FIXTURE ONLY: lets the browser tests exercise the gated player UI. The tests block the iframe request; nothing is streamed.
  playback: { enabled: ['vidlink'], rightsStatement: 'FIXTURE ONLY: test configuration, no real stream is ever loaded.' }
}) + ';\n';

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  // Test controls: /_ctl/mode?reddit=403&omdb=off (or ?reset=1) switches the fake upstream and clears the proxy cache.
  if (u.pathname === '/_ctl/mode') {
    fetch(UP + '/_mode' + u.search).then((r) => r.text()).then((t) => { proxy.cache.clear(); res.end(t); }, () => { res.statusCode = 502; res.end('fake upstream down'); });
    return;
  }
  if (u.pathname === '/js/config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }); return res.end(FIXTURE_CONFIG); }
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/')) p += 'index.html';
  let file = path.join(root, p);
  if (!file.startsWith(root + path.sep) || /[\\/](\.env|node_modules)([\\/]|$)/.test(file)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(SITE_PORT, '127.0.0.1', () => console.log('Fixture site on http://127.0.0.1:' + SITE_PORT + '  (proxy ' + PROXY_PORT + ', fake upstream 8810)'));
