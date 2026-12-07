// Build the deployable static site into dist/ (no bundler: it copies only what visitors need).
//
//   node tools/build-dist.mjs                 # dist/ with the checked-in js/config.js
//   MOVEES_TMDB_PROXY_URL=https://tmdb.example.com node tools/build-dist.mjs   # config generated from env
//
// Excluded on purpose: tools/, server/, tests/, package files, README, .env files, data/live.sample.json.
// Also writes dist/_headers (Netlify / Cloudflare Pages format) with a CSP whose inline-script hashes are
// computed from the built pages, and fails the build if a credential-looking value or test fixture leaks in.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildConfig, renderConfig } from './write-config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// MOVEES_DIST_DIR lets tests (and CI) build into a private folder; the default is ./dist
const dist = process.env.MOVEES_DIST_DIR ? path.resolve(process.env.MOVEES_DIST_DIR) : path.join(root, 'dist');
const INCLUDE_DIRS = ['css', 'fonts', 'images', 'js', 'review', 'genre', 'author'];
const INCLUDE_FILES = ['robots.txt', 'data/reviews.json'];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
function copy(rel) {
  const from = path.join(root, rel), to = path.join(dist, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
for (const f of fs.readdirSync(root)) if (f.endsWith('.html')) copy(f);
for (const d of INCLUDE_DIRS) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d)).forEach((p) => copy(path.relative(root, p)));
INCLUDE_FILES.forEach((f) => fs.existsSync(path.join(root, f)) && copy(f));

// Generated config only when the deployer supplied MOVEES_* variables; otherwise the checked-in file ships.
const envKeys = Object.keys(process.env).filter((k) => k.startsWith('MOVEES_'));
let cfg;
if (envKeys.length) {
  cfg = buildConfig(process.env);
  fs.writeFileSync(path.join(dist, 'js/config.js'), renderConfig(cfg));
} else {
  const m = fs.readFileSync(path.join(root, 'js/config.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(m, sandbox, { timeout: 1000 });
  cfg = sandbox.window.MOVEES_CONFIG;
}

// ---- SEO: canonical URLs, structured data, sitemap (only when the real production origin is known) -------------
// Pages that are private to the visitor or are error pages are marked noindex. Dynamic pages (title.html, person.html)
// get their canonical URL and structured data from js/movees/detail.js at runtime.
const NOINDEX = new Set(['watchlist.html', 'history.html', 'watch.html', 'admin.html', '404.html', '401.html', 'style-guide.html', 'changelog.html', 'licences.html']);
const DYNAMIC = new Set(['title.html', 'person.html', 'watch.html', 'admin.html']);
if (cfg.siteUrl) {
  const site = cfg.siteUrl.replace(/[/]+$/, '');
  const urls = [];
  for (const p of walk(dist).filter((f) => f.endsWith('.html'))) {
    const rel = path.relative(dist, p).split(path.sep).join('/');
    let html = fs.readFileSync(p, 'utf8');
    let extra = '';
    if (NOINDEX.has(rel)) extra = '<meta name="robots" content="noindex"/>';
    else if (!DYNAMIC.has(rel)) {
      const url = rel === 'index.html' ? site + '/' : site + '/' + rel;
      urls.push(url);
      extra = '<link rel="canonical" href="' + url + '"/><meta property="og:url" content="' + url + '"/>';
      if (rel === 'index.html') {
        const ld = { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Movees', url: site + '/',
          potentialAction: { '@type': 'SearchAction', target: site + '/search.html?q={search_term_string}', 'query-input': 'required name=search_term_string' } };
        extra += '<script type="application/ld+json">' + JSON.stringify(ld).replace(/</g, '\\u003c') + '</script>';
      }
    }
    html = html.replace('</head>', extra + '</head>');
    fs.writeFileSync(p, html);
  }
  const esc = (u) => u.replace(/&/g, '&amp;');
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    .concat(urls.sort().map((u) => '  <url><loc>' + esc(u) + '</loc></url>'), ['</urlset>', '']).join('\n');
  fs.writeFileSync(path.join(dist, 'sitemap.xml'), xml);
  const robots = path.join(dist, 'robots.txt');
  const base = fs.existsSync(robots) ? fs.readFileSync(robots, 'utf8').trimEnd() : ['User-agent: *', 'Allow: /'].join('\n');
  fs.writeFileSync(robots, base + '\nSitemap: ' + site + '/sitemap.xml\n');
}

// ---- Content-Security-Policy ------------------------------------------------------------
const hashes = new Set();
for (const p of walk(dist).filter((f) => f.endsWith('.html'))) {
  const html = fs.readFileSync(p, 'utf8');
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/type="application[/](ld[+])?json"/i.test(m[1])) continue; // data blocks, not executed
    hashes.add("'sha256-" + crypto.createHash('sha256').update(m[2]).digest('base64') + "'");
  }
}
const origin = (u) => { try { return new URL(u).origin; } catch { return ''; } };
const connect = ["'self'", 'https://graphql.anilist.co', 'https://api.tvmaze.com', origin(cfg.tmdb.proxyUrl), origin(cfg.live.feedUrl), origin(cfg.forms.endpoint), origin(cfg.anilist.endpoint)];
// Playback servers are off by default; only the origins of providers the owner enabled (with a rights statement) enter the CSP.
const pb = cfg.playback || { enabled: [], rightsStatement: '' };
const known = (() => {
  const sandbox = { window: { MOVEES_CONFIG: {} }, console, document: {} };
  sandbox.window.Movees = { config: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js/movees/playback.js'), 'utf8'), sandbox, { timeout: 1000 });
  return sandbox.window.Movees.playback.PROVIDERS;
})();
for (const id of pb.enabled || []) if (!known.some((p) => p.id === id)) { console.error('Build refused: unknown playback provider: ' + id); process.exit(1); }
if ((pb.enabled || []).length && String(pb.rightsStatement || '').trim().length < 20) { console.error('Build refused: playback providers are enabled without a rights statement'); process.exit(1); }
// Activation is a single server-side switch (admin.html, needs a rights statement), so the CSP allows the fixed, code-reviewed origins of
// the registry's embed hosts. A host that is not enabled is never put in an iframe.
const playbackOrigins = known.map((p) => p.origin);
// Hosts of the owner's own video files (owner library). Same list as the server's MEDIA_ORIGINS. Plain https origins only.
const mediaOrigins = (process.env.MOVEES_MEDIA_ORIGINS || '').split(',').map((o) => o.trim().replace(/[/]+$/, '')).filter(Boolean);
for (const o of mediaOrigins) if (!/^https:[/][/][a-z0-9.-]+(:\d+)?$/.test(o)) { console.error('Build refused: MOVEES_MEDIA_ORIGINS entry is not a plain https origin: ' + o); process.exit(1); }
const csp = [
  "default-src 'self'",
  "script-src 'self' " + [...hashes].join(' '),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  'img-src \'self\' data: https:',
  'connect-src ' + [...new Set(connect.filter(Boolean))].join(' '),
  'frame-src https://cdn.embedly.com https://player.vimeo.com https://www.youtube.com https://www.youtube-nocookie.com https://archive.org' + playbackOrigins.map((o) => ' ' + o).join(''),
  'media-src https://*.scdn.co https://archive.org https://*.archive.org https://upload.wikimedia.org' + mediaOrigins.map((o) => ' ' + o).join(''),
  "form-action 'self' " + (origin(cfg.forms.endpoint) || ''),
  "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'", 'upgrade-insecure-requests'
].map((s) => s.trim()).join('; ');

const headers = `# Netlify / Cloudflare Pages headers. For nginx/Apache see README.md ("Deploy").
/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Cross-Origin-Opener-Policy: same-origin
/js/*
  Cache-Control: public, max-age=3600
/css/*
  Cache-Control: public, max-age=86400
/images/*
  Cache-Control: public, max-age=604800
/fonts/*
  Cache-Control: public, max-age=604800
/data/*
  Cache-Control: public, max-age=300
/*.html
  Cache-Control: public, max-age=0, must-revalidate
`;
fs.writeFileSync(path.join(dist, '_headers'), headers);

// ---- Guard: nothing secret or test-only may ship -------------------------------------------
const BAD = [
  [/api_key=[0-9a-f]{20,}/i, 'TMDB api_key value'],
  [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./, 'JWT-like token (TMDB v4 token?)'],
  [/Bearer\s+[A-Za-z0-9._-]{20,}/, 'Bearer token'],
  [/127\.0\.0\.1:8799|mock-tmdb|fixture/i, 'test fixture reference']
];
const problems = [];
for (const p of walk(dist)) {
  if (!/\.(html|js|json|css|txt|_headers)$/.test(p) && !p.endsWith('_headers')) continue;
  if (p.endsWith('site.js') || p.endsWith('jquery.min.js') || p.endsWith('webfont.js')) continue; // vendored libraries
  const text = fs.readFileSync(p, 'utf8');
  for (const [re, label] of BAD) if (re.test(text)) problems.push(`${path.relative(dist, p)}: ${label}`);
}
if (cfg.tmdb.apiKey || cfg.tmdb.accessToken) problems.push('js/config.js contains a TMDB credential (it would be public)');
if (problems.length) {
  console.error('Build refused:\n - ' + problems.join('\n - '));
  process.exit(1);
}
const files = walk(dist).length;
console.log(`dist/ ready: ${files} files, ${hashes.size} inline-script hash(es), TMDB proxy: ${cfg.tmdb.proxyUrl || '(not set: movie/TV show "not configured")'}`);
