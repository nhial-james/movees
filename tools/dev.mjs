// One-command local run: the static site on http://127.0.0.1:8080 AND the API proxy on http://127.0.0.1:8787, wired together.
//
//   npm run dev            (loads .env through node --env-file=.env)
//
// js/config.js on disk is never edited: this server answers /js/config.js with the same settings plus tmdb.proxyUrl pointing at the local
// proxy (unless you already set one). Secrets stay in the proxy process; the browser only ever sees the public config.
// Local development only: for production use `npm run build` and deploy dist/ plus the proxy (see README).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createProxy, readEnv } from '../server/tmdb-proxy.mjs';
import { renderConfig } from './write-config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_PORT = Number(process.env.SITE_PORT || 8080);
const PROXY_PORT = Number(process.env.PORT || 8787);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.ico': 'image/x-icon', '.txt': 'text/plain', '.xml': 'application/xml' };

let cfg;
try { cfg = readEnv(process.env); } catch (e) { console.error(e.message); process.exit(1); }
const hasAny = cfg.apiKey || cfg.accessToken || cfg.omdbKey || (cfg.spotifyId && cfg.spotifySecret);
if (!hasAny) {
  console.error('No credentials found. Copy .env.example to .env, add TMDB_API_KEY (and optionally OMDB_API_KEY, SPOTIFY_CLIENT_ID/SECRET), then run: npm run dev');
  process.exit(1);
}
// The local site is its own allowed origin.
cfg.origins = [...new Set([...cfg.origins, 'http://127.0.0.1:' + SITE_PORT, 'http://localhost:' + SITE_PORT])];
const proxy = createProxy({ ...cfg, log: process.env.LOG !== '0' });
await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(PROXY_PORT, '127.0.0.1', resolve); });

function publicConfig() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js/config.js'), 'utf8'), sandbox, { timeout: 1000 });
  const c = sandbox.window.MOVEES_CONFIG;
  if (!c.tmdb.proxyUrl) c.tmdb.proxyUrl = 'http://127.0.0.1:' + PROXY_PORT;
  return renderConfig(c);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/js/config.js') { res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' }); return res.end(publicConfig()); }
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { res.writeHead(400); return res.end(); }
  if (p.endsWith('/')) p += 'index.html';
  let file = path.join(root, p);
  // Never serve secrets, dependencies, server code or dotfiles.
  if (!file.startsWith(root + path.sep) || /(^|[\\/])(\.[^\\/]+|node_modules|server)([\\/]|$)/.test(path.relative(root, file))) { res.writeHead(403); return res.end('Forbidden'); }
  if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'Content-Type': TYPES['.html'] }); return res.end(fs.existsSync(path.join(root, '404.html')) ? fs.readFileSync(path.join(root, '404.html')) : 'Not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(SITE_PORT, '127.0.0.1', resolve); });

const on = [cfg.apiKey || cfg.accessToken ? 'TMDB' : '', cfg.omdbKey ? 'OMDb' : '', cfg.spotifyId && cfg.spotifySecret ? 'Spotify' : '', cfg.redditClientId ? 'Reddit OAuth' : 'Reddit (public)'].filter(Boolean).join(', ');
console.log('Movees is running:');
console.log('  site   http://127.0.0.1:' + SITE_PORT + '/');
console.log('  proxy  http://127.0.0.1:' + PROXY_PORT + '/capabilities   (services: ' + on + ')');
console.log('Press Ctrl+C to stop.');
const stop = () => { server.close(); proxy.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
