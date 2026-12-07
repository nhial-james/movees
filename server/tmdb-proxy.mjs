// Movees API proxy: keeps every secret on the server and exposes a small, validated, cached surface.
//
//   node --env-file=.env server/tmdb-proxy.mjs
//
// Services (each optional except that at least TMDB, or nothing else, must be sensible for the site):
//   /3/...              TMDB v3 (needs TMDB_API_KEY or TMDB_ACCESS_TOKEN)
//   /omdb               OMDb ratings/awards/box office (needs OMDB_API_KEY)
//   /spotify/search     Spotify tracks/albums/playlists via Client Credentials (needs SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET)
//   /reddit/hot|search  Reddit community posts (no credential; the server sends the required User-Agent)
//   /providers, /sources, /availability   streaming provider registry, per-title sources and batch availability for card rows (see server/providers.mjs)
//   /admin/providers    GET list / PUT /admin/providers/<id> update; Bearer ADMIN_TOKEN required (404 when ADMIN_TOKEN is unset)
//   /capabilities       which of the above are configured (no secrets), /healthz
// Only read-only GET requests are accepted. Every parameter is validated, nothing is forwarded to an arbitrary URL,
// adult content is always excluded, responses are cached, and each client is rate limited.
// No dependencies; requires Node 18+.
//
// Environment:
//   TMDB_API_KEY | TMDB_ACCESS_TOKEN   TMDB credential (the access token wins when both are set)
//   OMDB_API_KEY                       optional
//   SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET   optional (both required to enable Spotify)
//   SPOTIFY_MARKET                     ISO country for Spotify search, default US
//   ALLOW_ORIGIN    comma-separated site origins allowed to call the proxy. REQUIRED when NODE_ENV=production ("*" refused)
//   PORT (8787), HOST (127.0.0.1), RATE_LIMIT (120/min/client), TRUST_PROXY=1, LOG=0
//   REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET   optional: Reddit application-only OAuth (use when public .json is refused); REDDIT_USER_AGENT identifies your site
//   MEDIA_ORIGINS  comma-separated https origins that host YOUR video files (owner library); the same list is needed as MOVEES_MEDIA_ORIGINS at build (CSP)
//   ADMIN_TOKEN (24+ chars) enables the admin API; PROVIDERS_FILE (default server/data/providers.json) stores provider settings and credentials server side
//   TMDB_API_BASE, OMDB_API_BASE, SPOTIFY_API_BASE, SPOTIFY_TOKEN_URL, REDDIT_BASE   upstream overrides (tests)
import http from 'node:http';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createProviderManager } from './providers.mjs';

const TMDB = [
  { re: /^\/3\/genre\/(movie|tv)\/list$/, ttl: 86400 },
  { re: /^\/3\/discover\/(movie|tv)$/, ttl: 600 },
  { re: /^\/3\/search\/(movie|tv|multi)$/, ttl: 600 },
  { re: /^\/3\/trending\/(movie|tv|all|person)\/(day|week)$/, ttl: 3600 },
  { re: /^\/3\/(movie\/(top_rated|popular|now_playing)|tv\/(popular|on_the_air))$/, ttl: 3600 },
  { re: /^\/3\/(movie|tv)\/\d{1,9}$/, ttl: 3600 },
  { re: /^\/3\/(movie|tv)\/\d{1,9}\/watch\/providers$/, ttl: 3600 },
  { re: /^\/3\/tv\/\d{1,9}\/season\/\d{1,2}$/, ttl: 3600 },
  { re: /^\/3\/movie\/\d{1,9}\/reviews$/, ttl: 3600 },
  { re: /^\/3\/person\/\d{1,9}$/, ttl: 3600 }
];
const SORTS = new Set(['popularity.desc', 'vote_average.desc', 'primary_release_date.desc', 'first_air_date.desc', 'revenue.desc']);
const APPENDS = new Set(['credits', 'videos', 'similar', 'recommendations', 'watch/providers', 'movie_credits', 'tv_credits', 'external_ids']);
const date = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
// Every accepted parameter and the exact shape of its value. Unknown parameters are dropped; bad values are a 400.
const TMDB_PARAMS = {
  language: (v) => /^[a-z]{2}(-[A-Z]{2})?$/.test(v),
  region: (v) => /^[A-Z]{2}$/.test(v),
  page: (v) => /^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 500,
  query: (v) => v.length >= 1 && v.length <= 100,
  include_adult: (v) => v === 'false',
  include_video_language: (v) => /^[a-z]{2}(,(null|[a-z]{2}))*$/.test(v),
  sort_by: (v) => SORTS.has(v),
  with_genres: (v) => /^\d{1,6}(,\d{1,6}){0,4}$/.test(v),
  with_networks: (v) => /^\d{1,6}$/.test(v),
  with_status: (v) => /^[0-5]$/.test(v),
  with_watch_providers: (v) => /^\d{1,6}(\|\d{1,6}){0,5}$/.test(v),
  watch_region: (v) => /^[A-Z]{2}$/.test(v),
  primary_release_year: (v) => /^\d{4}$/.test(v),
  first_air_date_year: (v) => /^\d{4}$/.test(v),
  'vote_average.gte': (v) => /^(10|\d(\.\d)?)$/.test(v),
  'vote_count.gte': (v) => /^\d{1,5}$/.test(v),
  'primary_release_date.lte': date,
  'first_air_date.lte': date,
  append_to_response: (v) => v.split(',').every((x) => APPENDS.has(x))
};
const SUBREDDITS = new Set(['movies', 'television', 'entertainment']);
const MAX_BODY = 2 * 1024 * 1024;
const MAX_CACHE = 500;

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const httpsUrl = (v, host) => {
  try { const u = new URL(v); return u.protocol === 'https:' && (!host || host.test(u.hostname)) ? u.href : ''; } catch { return ''; }
};

export function createProxy(opts = {}) {
  const key = opts.apiKey || '';
  const token = opts.accessToken || '';
  const omdbKey = opts.omdbKey || '';
  const spId = opts.spotifyId || '', spSecret = opts.spotifySecret || '';
  const rdId = opts.redditClientId || '', rdSecret = opts.redditClientSecret || '';
  const tmdbOn = !!(key || token), omdbOn = !!omdbKey, spotifyOn = !!(spId && spSecret), redditOauth = !!(rdId && rdSecret);
  if (!tmdbOn && !omdbOn && !spotifyOn) throw new Error('Set TMDB_API_KEY (or TMDB_ACCESS_TOKEN) before starting the proxy.');
  const origins = new Set(opts.origins || []);
  const providers = opts.providers || createProviderManager({ file: opts.providersFile, adminToken: opts.adminToken, wikidataBase: opts.wikidataBase, archiveBase: opts.archiveBase, commonsBase: opts.commonsBase, mediaOrigins: opts.mediaOrigins, allowHttpMedia: opts.allowHttpMedia, timeoutMs: opts.providerTimeoutMs });
  const authFails = new Map();
  const base = {
    tmdb: (opts.upstream || 'https://api.themoviedb.org').replace(/\/+$/, ''),
    omdb: (opts.omdbBase || 'https://www.omdbapi.com').replace(/\/+$/, ''),
    spotify: (opts.spotifyApi || 'https://api.spotify.com/v1').replace(/\/+$/, ''),
    spotifyToken: opts.spotifyTokenUrl || 'https://accounts.spotify.com/api/token',
    reddit: (opts.redditBase || 'https://www.reddit.com').replace(/\/+$/, ''),
    redditAuth: (opts.redditAuthBase || 'https://www.reddit.com').replace(/[/]+$/, ''),
    redditOauth: (opts.redditOauthBase || 'https://oauth.reddit.com').replace(/[/]+$/, '')
  };
  const market = /^[A-Z]{2}$/.test(opts.spotifyMarket || '') ? opts.spotifyMarket : 'US';
  const limit = opts.rateLimit || 120;
  const trustProxy = !!opts.trustProxy;
  const log = opts.log === false ? () => {} : (line) => console.log(line);
  const cache = new Map();
  const hits = new Map();
  // Browsers may cache proxy answers for the same time the proxy does; tests that simulate outages turn that off.
  const cacheHeader = (ttl) => (opts.browserCache === false ? 'no-store' : 'public, max-age=' + ttl);
  const tok = { value: '', exp: 0, pending: null };

  const timeout = () => AbortSignal.timeout(10000);
  function client(req) {
    if (trustProxy) {
      const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (xf) return xf;
    }
    return req.socket.remoteAddress || 'unknown';
  }
  function limited(ip) {
    const now = Date.now();
    let e = hits.get(ip);
    if (!e || now - e.start >= 60000) { e = { start: now, n: 0 }; hits.set(ip, e); }
    e.n += 1;
    if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start >= 60000) hits.delete(k);
    return e.n > limit ? Math.max(1, Math.ceil((e.start + 60000 - now) / 1000)) : 0;
  }
  // Validate a query string against a { name: predicate } table. Returns [pairs] or { error }.
  function validate(sp, table, required = []) {
    const pairs = [];
    for (const [k, v] of sp) {
      if (!Object.hasOwn(table, k)) continue;
      if (!table[k](v)) return { error: 'Invalid parameter: ' + k };
      pairs.push([k, v]);
    }
    for (const r of required) if (!pairs.some((p) => p[0] === r)) return { error: 'Missing parameter: ' + r };
    pairs.sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
    return pairs;
  }

  // ---- Spotify -----------------------------------------------------------------------------
  async function spotifyToken(force) {
    if (!force && tok.value && Date.now() < tok.exp) return tok.value;
    if (tok.pending) return tok.pending;
    tok.pending = (async () => {
      const r = await fetch(base.spotifyToken, {
        method: 'POST', signal: timeout(),
        headers: { Authorization: 'Basic ' + Buffer.from(spId + ':' + spSecret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials'
      });
      if (!r.ok) throw Object.assign(new Error('spotify token'), { status: r.status });
      const j = await r.json();
      if (typeof j.access_token !== 'string') throw new Error('spotify token malformed');
      tok.value = j.access_token;
      const life = Number(j.expires_in) > 0 ? Number(j.expires_in) : 3600;
      tok.exp = Date.now() + (life - Math.min(60, life / 2)) * 1000; // renew a little early, never later than the real expiry
      return tok.value;
    })().finally(() => { tok.pending = null; });
    return tok.pending;
  }
  const image = (arr) => { const i = Array.isArray(arr) ? arr.find((x) => x && x.width && x.width <= 400 && x.width >= 150) || arr[0] : null; return i ? httpsUrl(i.url) : ''; };
  const spUrl = (o) => httpsUrl(o && o.external_urls && o.external_urls.spotify, /^open\.spotify\.com$/);
  const names = (a) => (Array.isArray(a) ? a.map((x) => str(x && x.name, 120)).filter(Boolean).slice(0, 5) : []);
  function mapSpotify(type, data) {
    const bucket = data && data[type + 's'];
    const items = bucket && Array.isArray(bucket.items) ? bucket.items.filter((x) => x && typeof x.id === 'string') : null;
    if (!items) return null;
    return items.map((x) => {
      const link = spUrl(x);
      if (!link) return null;
      if (type === 'track') return { id: x.id, name: str(x.name, 200), artists: names(x.artists), album: str(x.album && x.album.name, 200), image: image(x.album && x.album.images), previewUrl: httpsUrl(x.preview_url) || null, url: link };
      if (type === 'album') return { id: x.id, name: str(x.name, 200), artists: names(x.artists), image: image(x.images), year: str(x.release_date, 4), url: link };
      return { id: x.id, name: str(x.name, 200), owner: str(x.owner && x.owner.display_name, 120), image: image(x.images), url: link };
    }).filter(Boolean);
  }

  // ---- Reddit ------------------------------------------------------------------------------
  // Reddit's public .json endpoints are often refused to automated clients (HTTP 403). The authorised alternative is Reddit's
  // application-only OAuth (client credentials) against oauth.reddit.com, used automatically when REDDIT_CLIENT_ID and
  // REDDIT_CLIENT_SECRET are set. No bot-check workaround is attempted either way; the User-Agent is honest and identifies this site.
  const redditUa = opts.redditUserAgent || 'web:movees-site:1.0 (community links for a movie site)';
  const rtok = { value: '', exp: 0, pending: null };
  async function redditToken(force) {
    if (!force && rtok.value && Date.now() < rtok.exp) return rtok.value;
    if (rtok.pending) return rtok.pending;
    rtok.pending = (async () => {
      const r = await fetch(base.redditAuth + '/api/v1/access_token', {
        method: 'POST', signal: timeout(),
        headers: { Authorization: 'Basic ' + Buffer.from(rdId + ':' + rdSecret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': redditUa },
        body: 'grant_type=client_credentials'
      });
      if (!r.ok) throw Object.assign(new Error('reddit token'), { status: r.status });
      const j = await r.json();
      if (typeof j.access_token !== 'string') throw new Error('reddit token malformed');
      rtok.value = j.access_token;
      const life = Number(j.expires_in) > 0 ? Number(j.expires_in) : 3600;
      rtok.exp = Date.now() + (life - Math.min(60, life / 2)) * 1000;
      return rtok.value;
    })().finally(() => { rtok.pending = null; });
    return rtok.pending;
  }
  async function redditFetch(out) {
    if (!redditOauth) return fetch(out, { headers: { 'User-Agent': redditUa, Accept: 'application/json' }, signal: timeout() });
    const target = new URL(base.redditOauth + out.pathname.replace(/[.]json$/, '') + out.search);
    const call = async (force) => fetch(target, { headers: { Authorization: 'Bearer ' + (await redditToken(force)), 'User-Agent': redditUa, Accept: 'application/json' }, signal: timeout() });
    let r = await call(false);
    if (r.status === 401) r = await call(true);
    return r;
  }

  function mapReddit(data) {
    const kids = data && data.data && Array.isArray(data.data.children) ? data.data.children : null;
    if (!kids) return null;
    return kids.map((c) => c && c.data).filter((d) => d && !d.over_18 && !d.stickied && /^\/r\/[A-Za-z0-9_]{1,40}\/comments\/[A-Za-z0-9]+\//.test(d.permalink || ''))
      .map((d) => ({
        id: str(d.id, 20), title: str(d.title, 300), subreddit: str(d.subreddit, 40), author: str(d.author, 40),
        score: Number.isFinite(d.score) ? d.score : 0, comments: Number.isFinite(d.num_comments) ? d.num_comments : 0,
        created: Number.isFinite(d.created_utc) ? d.created_utc : 0, url: 'https://www.reddit.com' + d.permalink
      })).filter((p) => p.id && p.title);
  }

  const server = http.createServer(async (req, res) => {
    const t0 = Date.now();
    const origin = req.headers.origin;
    const hdr = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'cross-origin', Vary: 'Origin' };
    if (origin && origins.has(origin)) { hdr['Access-Control-Allow-Origin'] = origin; hdr['Access-Control-Expose-Headers'] = 'Retry-After'; }
    let path = '';
    const send = (code, body, extra = {}) => {
      res.writeHead(code, { ...hdr, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
      log(`${req.method} ${path} ${code} ${Date.now() - t0}ms`);
    };
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204, { ...hdr, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' }); return res.end(); }
      const isAdmin = (req.url || '').startsWith('/admin/');
      if (req.method !== 'GET' && !((req.method === 'PUT' || req.method === 'DELETE') && isAdmin)) return send(405, { error: 'GET only' }, { Allow: 'GET, OPTIONS' });
      if ((req.url || '').length > 2000) return send(414, { error: 'URL too long' });

      const url = new URL(req.url, 'http://localhost');
      path = url.pathname.slice(0, 80);
      if (url.pathname === '/healthz') return send(200, { ok: true });
      // A browser sending an Origin we do not know is not our site: refuse instead of serving it.
      if (origin && !origins.has(origin)) return send(403, { error: 'Origin not allowed' });
      if (url.pathname === '/capabilities') {
        return send(200, { tmdb: tmdbOn, omdb: omdbOn, spotify: spotifyOn, reddit: true, redditMode: redditOauth ? 'oauth' : 'public', streaming: true, admin: providers.adminEnabled }, { 'Cache-Control': 'public, max-age=300' });
      }

      // ---- Admin API: provider configuration. Bearer token only; failures are rate limited per client; no secret is ever returned.
      if (isAdmin) {
        const ip = client(req), f = authFails.get(ip) || { n: 0, start: Date.now() };
        if (Date.now() - f.start > 600000) { f.n = 0; f.start = Date.now(); }
        if (!providers.adminEnabled) return send(404, { error: 'Not found' });
        if (f.n >= 10) return send(429, { error: 'Too many failed attempts' }, { 'Retry-After': '600' });
        if (!providers.authorize(req.headers.authorization)) { f.n += 1; authFails.set(ip, f); if (authFails.size > 2000) authFails.delete(authFails.keys().next().value); return send(401, { error: 'Admin token required' }, { 'WWW-Authenticate': 'Bearer' }); }
        const readBody = async () => {
          let body = '';
          for await (const chunk of req) { body += chunk; if (body.length > 10000) return { tooLarge: true }; }
          try { return { json: JSON.parse(body) }; } catch { return { bad: true }; }
        };
        const reply = (r, key) => (r.ok ? send(200, { [key]: r[key] }) : send(r.status || 400, { error: r.error }));
        const m = /^\/admin\/providers(?:\/([a-z0-9-]{2,40})(\/check)?)?$/.exec(url.pathname);
        const lib = /^\/admin\/library(?:\/([a-z0-9-]{3,40}))?$/.exec(url.pathname);
        if (lib) {
          if (req.method === 'GET' && !lib[1]) return send(200, { entries: providers.libraryList(), mediaOrigins: providers.mediaOrigins() });
          if (req.method === 'PUT' && !lib[1]) { const b = await readBody(); if (b.tooLarge) return send(413, { error: 'Body too large' }); if (b.bad) return send(400, { error: 'Body is not valid JSON' }); return reply(providers.libraryPut(b.json), 'entry'); }
          if (req.method === 'DELETE' && lib[1]) { const r = providers.libraryDelete(lib[1]); return r.ok ? send(200, { ok: true }) : send(r.status || 400, { error: r.error }); }
          return send(405, { error: 'Method not allowed' });
        }
        if (!m) return send(404, { error: 'Not found' });
        if (req.method === 'GET' && !m[1]) return send(200, { providers: providers.adminProviders() });
        if (req.method === 'PUT' && m[1] && m[2]) return reply(await providers.check(m[1]), 'provider');
        if (req.method === 'PUT' && m[1]) {
          const b = await readBody();
          if (b.tooLarge) return send(413, { error: 'Body too large' });
          if (b.bad) return send(400, { error: 'Body is not valid JSON' });
          return reply(providers.update(m[1], b.json), 'provider');
        }
        return send(405, { error: 'Method not allowed' });
      }

      // Resolve the request into { ttl, cacheKey, fetchUp(): Promise<{status, text, retryAfter}>, shape?(status, text) }.
      let job = null;
      const p = url.pathname;
      const sp = url.searchParams;
      let bad = '';

      const tm = tmdbOn && TMDB.find((e) => e.re.test(p));
      if (tm) {
        const pairs = validate(sp, TMDB_PARAMS);
        if (pairs.error) bad = pairs.error;
        else {
          const out = new URL(base.tmdb + p);
          for (const [k, v] of pairs) out.searchParams.set(k, v);
          if (/\/(discover|search)\//.test(p)) out.searchParams.set('include_adult', 'false');
          const cacheKey = 'tmdb ' + out.pathname + '?' + out.searchParams.toString();
          job = { ttl: tm.ttl, cacheKey, fetchUp: async () => {
            const headers = { Accept: 'application/json' };
            if (token) headers.Authorization = 'Bearer ' + token; else out.searchParams.set('api_key', key);
            const r = await fetch(out, { headers, signal: timeout() });
            return { status: r.status, text: await r.text(), retryAfter: r.headers.get('retry-after') };
          } };
        }
      } else if (p === '/omdb' && omdbOn) {
        const pairs = validate(sp, {
          t: (v) => v.length >= 1 && v.length <= 100, y: (v) => /^\d{4}$/.test(v), i: (v) => /^tt\d{5,10}$/.test(v)
        });
        if (pairs.error) bad = pairs.error;
        else if (!pairs.some((x) => x[0] === 'i' || x[0] === 't')) bad = 'Missing parameter: t or i';
        else {
          const q = Object.fromEntries(pairs);
          const out = new URL(base.omdb + '/');
          if (q.i) out.searchParams.set('i', q.i); else { out.searchParams.set('t', q.t); if (q.y) out.searchParams.set('y', q.y); }
          out.searchParams.set('plot', 'full'); out.searchParams.set('r', 'json');
          job = { ttl: 86400, cacheKey: 'omdb ' + out.search, fetchUp: async () => {
            out.searchParams.set('apikey', omdbKey); // OMDb only accepts the key as a query parameter; it never leaves the server
            const r = await fetch(out, { headers: { Accept: 'application/json' }, signal: timeout() });
            const text = await r.text();
            let j; try { j = JSON.parse(text); } catch { return { status: 502, text: '{"error":"OMDb sent an invalid response"}' }; }
            // OMDb signals problems inside a JSON body, often with HTTP 401: a spent daily quota ("Request limit reached!")
            // is not a bad key, so it maps to 429; a missing/invalid key maps to 502 without revealing which.
            if (j && /limit/i.test(j.Error || '')) return { status: 429, text: '{"error":"OMDb request limit reached"}', retryAfter: '3600' };
            if (r.status === 401 || (j && /api key/i.test(j.Error || ''))) return { status: 502, text: '{"error":"OMDb credentials rejected"}' };
            if (!j || j.Response === 'False') return { status: 404, text: '{"error":"Not found"}' };
            const val = (v, n) => (typeof v === 'string' && v !== 'N/A' ? v.slice(0, n) : null);
            const ratings = Array.isArray(j.Ratings) ? j.Ratings.filter((x) => x && val(x.Source, 40) && val(x.Value, 20)).map((x) => ({ source: x.Source.slice(0, 40), value: x.Value.slice(0, 20) })).slice(0, 6) : [];
            return { status: r.status === 200 ? 200 : 502, text: JSON.stringify({
              title: val(j.Title, 200), year: val(j.Year, 12), imdbId: /^tt\d+$/.test(j.imdbID || '') ? j.imdbID : null, rated: val(j.Rated, 20), runtime: val(j.Runtime, 20),
              plot: val(j.Plot, 4000), awards: val(j.Awards, 300), boxOffice: val(j.BoxOffice, 40), imdbRating: val(j.imdbRating, 6), imdbVotes: val(j.imdbVotes, 20), metascore: val(j.Metascore, 6),
              genre: val(j.Genre, 120), director: val(j.Director, 200), writer: val(j.Writer, 300), actors: val(j.Actors, 300), country: val(j.Country, 120), language: val(j.Language, 120),
              released: val(j.Released, 20), type: val(j.Type, 12), totalSeasons: val(j.totalSeasons, 4), ratings
            }) };
          } };
        }
      } else if (p === '/providers') {
        job = { ttl: 60, cacheKey: 'providers v' + providers.version, fetchUp: async () => ({ status: 200, text: JSON.stringify({ providers: providers.publicProviders() }) }) };
      } else if (p === '/sources') {
        const pairs = validate(sp, {
          type: (v) => v === 'movie' || v === 'tv', tmdb: (v) => /^[1-9]\d{0,8}$/.test(v), imdb: (v) => /^tt\d{5,10}$/.test(v),
          season: (v) => /^(0|[1-9]\d?)$/.test(v), episode: (v) => /^[1-9]\d{0,3}$/.test(v), runtime: (v) => /^[1-9]\d{0,3}$/.test(v)
        }, ['type']);
        if (pairs.error) bad = pairs.error;
        else {
          const q = Object.fromEntries(pairs);
          if (!q.tmdb && !q.imdb) bad = 'Missing parameter: tmdb or imdb';
          else if (q.type === 'tv' && (q.season == null || !q.episode)) bad = 'Missing parameter: season and episode';
          else job = { ttl: 300, cacheKey: 'sources v' + providers.version + ' ' + JSON.stringify(q), fetchUp: async () => {
            const sources = await providers.sources({ type: q.type, tmdb: q.tmdb || '', imdb: q.imdb || '', season: q.season, episode: q.episode, runtime: q.runtime ? Number(q.runtime) : 0 });
            return { status: 200, noCache: sources.some((x) => x.status === 'error'), text: JSON.stringify({ identifiers: { tmdb: q.tmdb || null, imdb: q.imdb || null, season: q.season == null ? null : Number(q.season), episode: q.episode ? Number(q.episode) : null }, pendingAuthorization: providers.pendingCount(), sources }) };
          } };
        }
      } else if (p === '/availability') {
        const pairs = validate(sp, { type: (v) => v === 'movie' || v === 'tv', ids: (v) => /^[1-9]\d{0,8}(,[1-9]\d{0,8}){0,39}$/.test(v) }, ['type', 'ids']);
        if (pairs.error) bad = pairs.error;
        else {
          const q = Object.fromEntries(pairs); const ids = [...new Set(q.ids.split(','))].sort();
          job = { ttl: 300, cacheKey: 'availability v' + providers.version + ' ' + q.type + ' ' + ids.join(','), fetchUp: async () => {
            const result = await providers.availability(q.type, ids);
            return { status: 200, noCache: Object.values(result).includes('error'), text: JSON.stringify({ type: q.type, availability: result }) };
          } };
        }
      } else if (p === '/spotify/search' && spotifyOn) {
        const pairs = validate(sp, {
          q: (v) => v.length >= 1 && v.length <= 100, type: (v) => ['track', 'album', 'playlist'].includes(v), limit: (v) => /^\d{1,2}$/.test(v) && v >= 1 && v <= 20
        }, ['q', 'type']);
        if (pairs.error) bad = pairs.error;
        else {
          const q = Object.fromEntries(pairs); const lim = q.limit || '10';
          job = { ttl: 3600, cacheKey: `spotify ${q.type} ${lim} ${q.q}`, fetchUp: async () => {
            const call = async (force) => {
              const out = new URL(base.spotify + '/search');
              out.searchParams.set('q', q.q); out.searchParams.set('type', q.type); out.searchParams.set('limit', lim); out.searchParams.set('market', market);
              return fetch(out, { headers: { Authorization: 'Bearer ' + (await spotifyToken(force)), Accept: 'application/json' }, signal: timeout() });
            };
            let r;
            try { r = await call(false); if (r.status === 401) r = await call(true); } catch (e) { return { status: 502, text: '{"error":"Spotify request failed"}' }; }
            const retryAfter = r.headers.get('retry-after');
            if (r.status !== 200) return { status: r.status === 429 ? 429 : 502, text: '{"error":"Spotify request failed"}', retryAfter };
            let j; try { j = await r.json(); } catch { return { status: 502, text: '{"error":"Spotify sent an invalid response"}' }; }
            const items = mapSpotify(q.type, j);
            return items ? { status: 200, text: JSON.stringify({ type: q.type, items }) } : { status: 502, text: '{"error":"Spotify sent an unexpected response"}' };
          } };
        }
      } else if ((p === '/reddit/hot' || p === '/reddit/search')) {
        const pairs = validate(sp, {
          sub: (v) => SUBREDDITS.has(v), q: (v) => v.length >= 1 && v.length <= 100, limit: (v) => /^\d{1,2}$/.test(v) && v >= 1 && v <= 25
        }, p === '/reddit/hot' ? ['sub'] : ['q']);
        if (pairs.error) bad = pairs.error;
        else {
          const q = Object.fromEntries(pairs); const lim = q.limit || '10';
          const out = new URL(base.reddit + (p === '/reddit/hot' ? `/r/${q.sub}/hot.json` : '/search.json'));
          if (p === '/reddit/search') { out.searchParams.set('q', q.q); out.searchParams.set('sort', 'relevance'); out.searchParams.set('t', 'month'); }
          out.searchParams.set('limit', lim); out.searchParams.set('raw_json', '1');
          job = { ttl: 600, cacheKey: 'reddit ' + out.pathname + out.search, fetchUp: async () => {
            const r = await redditFetch(out);
            const retryAfter = r.headers.get('retry-after');
            if (r.status !== 200) return { status: r.status === 429 ? 429 : 502, text: '{"error":"Reddit is unavailable"}', retryAfter };
            let j; try { j = await r.json(); } catch { return { status: 502, text: '{"error":"Reddit sent an invalid response"}' }; }
            const posts = mapReddit(j);
            return posts ? { status: 200, text: JSON.stringify({ posts }) } : { status: 502, text: '{"error":"Reddit sent an unexpected response"}' };
          } };
        }
      }

      if (bad) return send(400, { error: bad });
      if (!job) return send(404, { error: 'Endpoint not proxied' });

      const wait = limited(client(req));
      if (wait) return send(429, { error: 'Too many requests' }, { 'Retry-After': String(wait) });

      const hit = cache.get(job.cacheKey);
      if (hit && hit.exp > Date.now()) return send(200, hit.body, { 'Cache-Control': cacheHeader(job.ttl), 'X-Proxy-Cache': 'HIT' });

      let up;
      try { up = await job.fetchUp(); } catch { return send(502, { error: 'Upstream request failed' }); }
      if (up.text.length > MAX_BODY) return send(502, { error: 'Upstream response too large' });
      if (up.status === 200) {
        // A source check that failed upstream ("error") is a temporary condition: never cache it, here or in the browser.
        if (up.noCache) return send(200, up.text, { 'Cache-Control': 'no-store', 'X-Proxy-Cache': 'BYPASS' });
        cache.set(job.cacheKey, { exp: Date.now() + job.ttl * 1000, body: up.text });
        if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
        return send(200, up.text, { 'Cache-Control': cacheHeader(job.ttl), 'X-Proxy-Cache': 'MISS' });
      }
      const extra = {};
      if (up.retryAfter && /^\d{1,5}$/.test(up.retryAfter)) extra['Retry-After'] = up.retryAfter;
      // Upstream error bodies are relayed (the client reads TMDB's status_code); credentials never appear in them.
      return send(up.status >= 400 && up.status < 600 ? up.status : 502, up.text, extra);
    } catch {
      if (!res.headersSent) send(500, { error: 'Internal error' });
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.cache = cache;
  return server;
}

// Empty values and copied-from-.env.example placeholders ("your_...") count as not configured.
function real(v) { v = String(v || '').trim(); return v && !/^your_/i.test(v) ? v : ''; }

export function readEnv(env) {
  const production = env.NODE_ENV === 'production';
  const origins = (env.ALLOW_ORIGIN || (production ? '' : 'http://127.0.0.1:8080,http://localhost:8080'))
    .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (production && (!origins.length || origins.includes('*'))) {
    throw new Error('In production set ALLOW_ORIGIN to your site origin(s), e.g. https://movees.example.com (wildcards are refused).');
  }
  return {
    apiKey: real(env.TMDB_API_KEY), accessToken: real(env.TMDB_ACCESS_TOKEN), omdbKey: real(env.OMDB_API_KEY),
    spotifyId: real(env.SPOTIFY_CLIENT_ID), spotifySecret: real(env.SPOTIFY_CLIENT_SECRET), spotifyMarket: env.SPOTIFY_MARKET,
    origins, upstream: env.TMDB_API_BASE || undefined, omdbBase: env.OMDB_API_BASE || undefined,
    spotifyApi: env.SPOTIFY_API_BASE || undefined, spotifyTokenUrl: env.SPOTIFY_TOKEN_URL || undefined, redditBase: env.REDDIT_BASE || undefined,
    redditClientId: real(env.REDDIT_CLIENT_ID), redditClientSecret: real(env.REDDIT_CLIENT_SECRET), redditUserAgent: env.REDDIT_USER_AGENT || undefined,
    rateLimit: Number(env.RATE_LIMIT) || 120, trustProxy: env.TRUST_PROXY === '1', log: env.LOG !== '0',
    adminToken: real(env.ADMIN_TOKEN), providersFile: env.PROVIDERS_FILE || fileURLToPath(new URL('./data/providers.json', import.meta.url)),
    wikidataBase: env.WIKIDATA_BASE || undefined, archiveBase: env.ARCHIVE_BASE || undefined, commonsBase: env.COMMONS_BASE || undefined,
    mediaOrigins: (env.MEDIA_ORIGINS || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const cfg = readEnv(process.env);
    const port = Number(process.env.PORT || 8787);
    const host = process.env.HOST || '127.0.0.1';
    const server = createProxy(cfg);
    const on = [cfg.apiKey || cfg.accessToken ? 'tmdb' : '', cfg.omdbKey ? 'omdb' : '', cfg.spotifyId && cfg.spotifySecret ? 'spotify' : '', 'reddit'].filter(Boolean).join(', ');
    server.listen(port, host, () => console.log(`Movees proxy listening on http://${host}:${port} (services: ${on}; allowed origins: ${cfg.origins.join(', ')})`));
    const stop = () => server.close(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
