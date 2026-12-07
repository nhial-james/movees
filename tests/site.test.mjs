// Static integrity of the site files and the build/config tooling. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { root, tempDist } from './helpers.mjs';
import { buildConfig, renderConfig } from '../tools/write-config.mjs';

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', 'dist', '.git'].includes(e.name)) walk(p, out); } else out.push(p);
  }
  return out;
}
const htmlFiles = fs.readdirSync(root).filter((f) => f.endsWith('.html')).map((f) => path.join(root, f))
  .concat(['review', 'genre', 'author'].flatMap((d) => (fs.existsSync(path.join(root, d)) ? walk(path.join(root, d)).filter((f) => f.endsWith('.html')) : [])));

test('every internal link, script, stylesheet and image in every page exists', () => {
  const missing = [];
  let checked = 0;
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8').replace(/<script[^>]*class="w-json"[\s\S]*?<\/script>/g, '');
    for (const m of html.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
      let ref = m[1].replace(/&amp;/g, '&');
      if (!ref || ref.startsWith('#') || /^(https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(ref)) continue;
      ref = decodeURIComponent(ref.split('#')[0].split('?')[0]);
      if (!ref) continue;
      checked++;
      const target = ref.startsWith('/') ? path.join(root, ref) : path.resolve(path.dirname(file), ref);
      const found = fs.existsSync(target) || fs.existsSync(target + '.html');
      if (!found) missing.push(path.relative(root, file) + ' -> ' + m[1]);
    }
  }
  assert.ok(checked > 500, 'checked ' + checked + ' references');
  assert.deepEqual(missing, []);
});

test('Movees pages load config.js and core.js before the page controllers, and form-handling after config', () => {
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    if (!html.includes('js/movees/')) continue;
    const order = ['js/config.js', 'js/movees/core.js', 'js/movees/api.js', 'js/movees/store.js', 'js/movees/reviews.js', 'js/movees/tmdb.js', 'js/movees/anilist.js', 'js/movees/tvmaze.js', 'js/movees/playback.js', 'js/movees/ui.js', 'js/movees/detail.js', 'js/movees/extras.js', 'js/movees/pages.js']
      .map((s) => html.search(new RegExp('src="(?:\\.\\./)*' + s.replace(/[.]/g, '\\.') + '"')));
    assert.ok(order.every((i) => i >= 0), path.relative(root, file) + ' misses a Movees script');
    assert.deepEqual(order, [...order].sort((a, b) => a - b), path.relative(root, file) + ' loads scripts out of order');
    const ff = html.search(/src="(?:\.\.\/)*js\/form-handling\.js"/);
    if (ff >= 0) assert.ok(ff > order[0], 'form-handling after config in ' + path.relative(root, file));
  }
});

test('every page declares a title, a viewport and exactly one h1 is not required but the title must not be empty', () => {
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    const t = html.match(/<title>([^<]*)<\/title>/);
    assert.ok(t && t[1].trim(), path.relative(root, file) + ' has no <title>');
    assert.match(html, /name="viewport"/, path.relative(root, file));
    assert.match(html, /<html[^>]*\blang="/, path.relative(root, file));
  }
});

test('navigation reaches every new page from every top-level page', () => {
  const need = ['search.html', 'browse.html', 'movies.html', 'tv.html', 'anime.html', 'manga.html', 'live.html', 'schedule.html', 'community.html', 'people.html', 'videos.html', 'music.html', 'watchlist.html', 'history.html', 'legal.html'];
  for (const f of ['index.html', 'reviews.html', 'contact.html', 'search.html', 'title.html', 'legal.html']) {
    const html = fs.readFileSync(path.join(root, f), 'utf8');
    for (const n of need.filter((x) => x !== f)) assert.match(html, new RegExp('href="' + n + '"'), f + ' lacks a link to ' + n);
  }
});

test('Movees code never uses unsafe DOM or evaluation APIs', () => {
  const files = walk(path.join(root, 'js/movees')).concat([path.join(root, 'js/form-handling.js'), path.join(root, 'js/config.js')]);
  const banned = [/\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new\s+Function\b/, /setTimeout\s*\(\s*['"`]/, /setInterval\s*\(\s*['"`]/];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
    for (const re of banned) assert.ok(!re.test(src), path.relative(root, f) + ' uses ' + re);
  }
});

test('the shipped browser config holds no credential', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js/config.js'), 'utf8'), sandbox);
  const c = sandbox.window.MOVEES_CONFIG;
  assert.equal(c.tmdb.apiKey, '');
  assert.equal(c.tmdb.accessToken, '');
  assert.equal(c.live.feedUrl, '', 'live feed is off until a licensed one is configured');
  assert.equal(c.forms.endpoint, '');
  assert.equal(c.siteUrl, '', 'no canonical origin is invented');
});

test('no secret-looking value or test fixture reference exists anywhere in the project', () => {
  const skip = /(jquery\.min|site|webfont)\.js$|[\\/]tests[\\/]|[\\/]dist[\\/]|[\\/][.]env$|\.(png|jpg|jpeg|svg|webp|woff2?|ttf|otf|ico|gif|mp4)$/i;
  const bad = [[/api_key=[0-9a-f]{20,}/i, 'api_key value'], [/Bearer\s+[A-Za-z0-9._-]{30,}/, 'bearer token'], [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./, 'JWT']];
  const hits = [];
  for (const f of walk(root)) {
    if (skip.test(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const [re, label] of bad) if (re.test(text)) hits.push(path.relative(root, f) + ': ' + label);
  }
  assert.deepEqual(hits, []);
  // A local .env is expected (it holds the owner's keys) but it must be git-ignored; .env.example must carry names only.
  const ign = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n').map((l) => l.trim());
  assert.ok(ign.includes('.env') && ign.includes('.env.*') && ign.includes('!.env.example'), '.gitignore must exclude .env files');
  for (const line of fs.readFileSync(path.join(root, '.env.example'), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && /KEY|SECRET|TOKEN/.test(m[1])) assert.ok(m[2] === '' || /^your_/.test(m[2]), '.env.example must not hold a real value for ' + m[1]);
  }
  for (const f of ['js/mock-tmdb.mjs', 'tools/mock-tmdb.mjs']) assert.equal(fs.existsSync(path.join(root, f)), false, f + ' must not exist in the project');
});

test('write-config accepts only safe public values and never emits a credential', () => {
  const c = buildConfig({ MOVEES_TMDB_PROXY_URL: 'https://tmdb.example.com/', MOVEES_TMDB_REGION: 'gb', TMDB_API_KEY: 'SHOULD_NOT_APPEAR', MOVEES_LIVE_FEED_URL: 'https://feed.example/e.json' });
  assert.equal(c.tmdb.proxyUrl, 'https://tmdb.example.com');
  assert.equal(c.tmdb.region, 'GB');
  assert.equal(c.live.feedUrl, 'https://feed.example/e.json');
  assert.ok(!renderConfig(c).includes('SHOULD_NOT_APPEAR'));
  assert.equal(buildConfig({ MOVEES_TMDB_PROXY_URL: 'http://localhost:8787' }).tmdb.proxyUrl, 'http://localhost:8787');
  for (const [k, v] of [['MOVEES_TMDB_PROXY_URL', 'http://tmdb.example.com'], ['MOVEES_TMDB_PROXY_URL', 'https://u:p@tmdb.example.com'], ['MOVEES_TMDB_PROXY_URL', 'https://tmdb.example.com/?api_key=abc'],
    ['MOVEES_LIVE_FEED_URL', 'http://feed.example'], ['MOVEES_LIVE_FEED_URL', 'not a url'], ['MOVEES_TMDB_REGION', 'USA'], ['MOVEES_TMDB_LANGUAGE', 'english']]) {
    assert.throws(() => buildConfig({ [k]: v }), Error, k + '=' + v);
  }
});

test('build-dist produces a clean deployable folder with a CSP', () => {
  const r = spawnSync(process.execPath, [path.join(root, 'tools/build-dist.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH, MOVEES_TMDB_PROXY_URL: 'https://tmdb.example.com' } });
  assert.equal(r.status, 0, r.stderr);
  const dist = path.join(root, 'dist');
  const files = walk(dist).map((f) => path.relative(dist, f).replace(/\\/g, '/'));
  for (const f of ['index.html', 'search.html', 'title.html', 'js/config.js', 'js/movees/core.js', 'data/reviews.json', '_headers', 'css/movees.css']) assert.ok(files.includes(f), f);
  for (const f of files) assert.ok(!/^(tools|server|tests|node_modules)\//.test(f) && !/^(README\.md|package\.json|\.env.*|\.gitignore)$/.test(f) && f !== 'data/live.sample.json', 'must not ship: ' + f);
  const cfg = fs.readFileSync(path.join(dist, 'js/config.js'), 'utf8');
  assert.match(cfg, /"proxyUrl": "https:\/\/tmdb\.example\.com"/);
  const headers = fs.readFileSync(path.join(dist, '_headers'), 'utf8');
  assert.match(headers, /Content-Security-Policy: default-src 'self'/);
  for (const o of ["connect-src 'self'", 'https://graphql.anilist.co', 'https://api.tvmaze.com', 'https://tmdb.example.com', 'frame-src https://cdn.embedly.com https://player.vimeo.com https://www.youtube.com https://www.youtube-nocookie.com https://archive.org', 'media-src https://*.scdn.co']) assert.ok(headers.includes(o), 'CSP lacks ' + o);
  assert.match(headers, /script-src 'self' 'sha256-/);
  assert.ok(!/unsafe-eval/.test(headers));
  assert.match(headers, /frame-ancestors 'none'/);
  assert.match(headers, /Strict-Transport-Security/);
});

test('build-dist refuses to ship a credential placed in the public config', () => {
  const cfgPath = path.join(root, 'js/config.js');
  const original = fs.readFileSync(cfgPath, 'utf8');
  try {
    fs.writeFileSync(cfgPath, original.replace("apiKey: ''", "apiKey: '0123456789abcdef0123456789abcdef'"));
    const r = spawnSync(process.execPath, [path.join(root, 'tools/build-dist.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /credential/);
  } finally {
    fs.writeFileSync(cfgPath, original);
  }
  assert.equal(spawnSync(process.execPath, [path.join(root, 'tools/build-dist.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH } }).status, 0, 'build recovers once the credential is removed');
});

test('JavaScript syntax check passes for every shipped and tooling file', () => {
  const r = spawnSync(process.execPath, [path.join(root, 'tools/check-syntax.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('production build with real-looking origins has no localhost/dev URLs, no secrets and a consistent SEO set', () => {
  const env = { PATH: process.env.PATH, MOVEES_TMDB_PROXY_URL: 'https://api.example.test', MOVEES_SITE_URL: 'https://movees.example.test' };
  const r = spawnSync(process.execPath, [path.join(root, 'tools/build-dist.mjs')], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  const dist = path.join(root, 'dist');
  const dev = new RegExp('127[.]0[.]0[.]1|localhost|0[.]0[.]0[.]0:|:8080|:8787|:8788|:8789');
  const vendored = new RegExp('(jquery[.]min|site|webfont)[.]js$');
  const hits = [];
  for (const f of walk(dist)) {
    if (vendored.test(f) || !/[.](html|js|json|css|txt)$|_headers$/.test(f)) continue;
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter((l) => dev.test(l));
    // The only allowed mention: pages.js lets a development feed on localhost use plain http (every other host must be https).
    const allowed = f.endsWith('pages.js') && lines.length <= 2 && lines.every((l) => l.includes('http'));
    if (lines.length && !allowed) hits.push(path.relative(dist, f));
  }
  assert.deepEqual(hits, [], 'dev/localhost references in the build');
  const cfg = fs.readFileSync(path.join(dist, 'js/config.js'), 'utf8');
  assert.ok(cfg.includes('"proxyUrl": "https://api.example.test"') && cfg.includes('"siteUrl": "https://movees.example.test"'));
  assert.ok(fs.readFileSync(path.join(dist, 'robots.txt'), 'utf8').includes('Sitemap: https://movees.example.test/sitemap.xml'));
  const sitemap = fs.readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
  assert.ok(!sitemap.includes('title.html') && !sitemap.includes('watchlist.html'), 'dynamic and private pages are not in the sitemap');
  assert.ok(fs.readFileSync(path.join(dist, 'watchlist.html'), 'utf8').includes('noindex'));
  assert.ok(fs.readFileSync(path.join(dist, '_headers'), 'utf8').includes('https://api.example.test'), 'CSP allows the proxy origin');
});
