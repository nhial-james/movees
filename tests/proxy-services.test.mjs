// New proxy routes (TMDB extras, OMDb, Spotify, Reddit) against LOCAL FAKE upstreams.
// These prove the proxy's validation, credential handling, token refresh and response shaping.
// They say nothing about the real services: see tests/live/.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createProxy } from '../server/tmdb-proxy.mjs';

const SITE = 'https://site.test';
const SECRETS = { omdb: 'OMDB_SECRET_abc123', spId: 'SPOTIFY_ID_abc123', spSecret: 'SPOTIFY_SECRET_xyz789', tmdb: 'TMDB_SECRET_0123456789' };
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));

async function setup(handler, extra = {}) {
  const seen = [];
  const up = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    handler(req, res, seen);
  });
  const port = await listen(up);
  const root = 'http://127.0.0.1:' + port;
  const proxy = createProxy({
    apiKey: SECRETS.tmdb, omdbKey: SECRETS.omdb, spotifyId: SECRETS.spId, spotifySecret: SECRETS.spSecret, origins: [SITE], log: false,
    upstream: root, omdbBase: root, spotifyApi: root + '/v1', spotifyTokenUrl: root + '/token', redditBase: root, ...(typeof extra === 'function' ? extra(root) : extra)
  });
  const pp = await listen(proxy);
  const get = (p, h = {}) => fetch('http://127.0.0.1:' + pp + p, { headers: { Origin: SITE, ...h } });
  const close = () => { proxy.close(); up.close(); proxy.closeAllConnections?.(); up.closeAllConnections?.(); };
  return { get, seen, close };
}
const ok = (res, obj) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
const noLeak = async (r) => { const all = JSON.stringify([...r.headers]) + (await r.clone().text()); for (const v of Object.values(SECRETS)) assert.ok(!all.includes(v), 'secret leaked'); };

test('capabilities reports what is configured and nothing else', async (t) => {
  const a = await setup(() => {}); t.after(a.close);
  assert.deepEqual(await (await a.get('/capabilities')).json(), { tmdb: true, omdb: true, spotify: true, reddit: true, redditMode: 'public', streaming: true, admin: false });
  const b = await setup(() => {}, { omdbKey: '', spotifyId: '' }); t.after(b.close);
  assert.deepEqual(await (await b.get('/capabilities')).json(), { tmdb: true, omdb: false, spotify: false, reddit: true, redditMode: 'public', streaming: true, admin: false });
  assert.throws(() => createProxy({ origins: [SITE] }), /TMDB_API_KEY/, 'cannot start with nothing configured');
});

test('TMDB: new endpoints are forwarded; others stay closed', async (t) => {
  const { get, seen, close } = await setup((req, res) => ok(res, { results: [] })); t.after(close);
  for (const p of ['/3/trending/all/week', '/3/trending/person/week', '/3/movie/top_rated', '/3/movie/popular', '/3/tv/popular', '/3/search/multi?query=x&page=2',
    '/3/person/287?append_to_response=movie_credits,tv_credits,external_ids', '/3/movie/603/watch/providers', '/3/tv/1396/watch/providers', '/3/movie/603/reviews?page=1',
    '/3/movie/603?append_to_response=credits,videos,similar&include_video_language=en,null', '/3/discover/tv?with_networks=213&with_status=0&first_air_date_year=2020',
    '/3/discover/movie?primary_release_year=1999&sort_by=revenue.desc']) {
    assert.equal((await get(p)).status, 200, p);
  }
  for (const p of ['/3/tv/popular/x', '/3/tv/top_rated', '/3/person/popular', '/3/movie/603/images', '/3/tv/1/reviews', '/3/movie/603/watch']) assert.equal((await get(p)).status, 404, p);
  for (const p of ['/3/discover/tv?with_networks=abc', '/3/discover/tv?with_status=9', '/3/discover/movie?primary_release_year=99', '/3/movie/1?append_to_response=images', '/3/movie/1?include_video_language=EN', '/3/movie/popular?region=usa']) {
    assert.equal((await get(p)).status, 400, p);
  }
  assert.equal(seen.length, 13);
  assert.ok(seen.every((s) => new URL(s.url, 'http://x').searchParams.get('api_key') === SECRETS.tmdb));
});

// ---- OMDb --------------------------------------------------------------------------------
const OMDB = { Title: 'The Matrix', Year: '1999', imdbID: 'tt0133093', Rated: 'R', Runtime: '136 min', Plot: 'A hacker learns.', Awards: 'Won 4 Oscars.', BoxOffice: '$172,076,928', imdbRating: '8.7', imdbVotes: '2,000,000', Metascore: '73',
  Ratings: [{ Source: 'Internet Movie Database', Value: '8.7/10' }, { Source: 'Rotten Tomatoes', Value: '83%' }, { Source: 'Bad', Value: 'N/A' }], Response: 'True', Evil: '<script>' };

test('OMDb: shapes the answer, drops N/A and unknown fields, keeps the key server-side', async (t) => {
  const { get, seen, close } = await setup((req, res) => ok(res, { ...OMDB, BoxOffice: 'N/A' })); t.after(close);
  const r = await get('/omdb?t=The%20Matrix&y=1999');
  assert.equal(r.status, 200); await noLeak(r);
  const j = await r.json();
  assert.equal(j.director, null, 'fields absent upstream stay null'); assert.equal(j.imdbRating, '8.7'); assert.equal(j.boxOffice, null, 'N/A becomes null, never a made-up figure');
  assert.deepEqual(j.ratings.map((x) => x.source), ['Internet Movie Database', 'Rotten Tomatoes']);
  assert.ok(!('Evil' in j) && !('evil' in j));
  const u = new URL(seen[0].url, 'http://x');
  assert.equal(u.searchParams.get('apikey'), SECRETS.omdb); assert.equal(u.searchParams.get('plot'), 'full'); assert.equal(u.searchParams.get('t'), 'The Matrix');
  const byId = await get('/omdb?i=tt0133093'); assert.equal(byId.status, 200);
  assert.equal(new URL(seen[1].url, 'http://x').searchParams.get('i'), 'tt0133093');
});

test('OMDb: validation, unknown title, bad key and cache', async (t) => {
  let n = 0;
  const { get, seen, close } = await setup((req, res) => { n++; const u = new URL(req.url, 'http://x'); if (u.searchParams.get('t') === 'Nope') return ok(res, { Response: 'False', Error: 'Movie not found!' }); if (u.searchParams.get('t') === 'BadKey') return ok(res, { Response: 'False', Error: 'Invalid API key!' }); ok(res, OMDB); }); t.after(close);
  for (const q of ['', '?t=', '?y=1999', '?i=123', '?i=tt12', '?t=x&y=99', '?t=' + 'a'.repeat(101)]) assert.equal((await get('/omdb' + q)).status, 400, q);
  assert.equal((await get('/omdb?t=Nope')).status, 404);
  const bad = await get('/omdb?t=BadKey'); assert.equal(bad.status, 502); await noLeak(bad);
  assert.equal((await get('/omdb?t=Cached')).headers.get('x-proxy-cache'), 'MISS');
  assert.equal((await get('/omdb?t=Cached')).headers.get('x-proxy-cache'), 'HIT');
  assert.equal(seen.filter((s) => /Cached/.test(s.url)).length, 1);
});

test('OMDb: documented error bodies map correctly (quota, missing key, bad id, 401 status)', async (t) => {
  const state = { body: null, status: 200 };
  const { get, close } = await setup((req, res) => { res.statusCode = state.status; ok(res, state.body); }); t.after(close);
  state.status = 401; state.body = { Response: 'False', Error: 'Request limit reached!' };
  const q = await get('/omdb?t=Quota'); assert.equal(q.status, 429); assert.equal(q.headers.get('retry-after'), '3600');
  state.body = { Response: 'False', Error: 'No API key provided.' };
  const nk = await get('/omdb?t=NoKey'); assert.equal(nk.status, 502); await noLeak(nk);
  state.body = { Response: 'False', Error: 'Invalid API key!' };
  assert.equal((await get('/omdb?t=BadKey2')).status, 502);
  state.status = 200; state.body = { Response: 'False', Error: 'Incorrect IMDb ID.' };
  assert.equal((await get('/omdb?i=tt0000009')).status, 404);
  state.body = { Response: 'False', Error: 'Movie not found!' };
  assert.equal((await get('/omdb?t=Nothing&y=1900')).status, 404);
});

test('OMDb: disabled without a key (404, not an error page)', async (t) => {
  const { get, close } = await setup(() => {}, { omdbKey: '' }); t.after(close);
  assert.equal((await get('/omdb?t=x')).status, 404);
});

// ---- Spotify -----------------------------------------------------------------------------
const track = (id, preview) => ({ id, name: 'Song ' + id, artists: [{ name: 'Artist' }], album: { name: 'Album', images: [{ url: 'https://i.scdn.co/a.jpg', width: 300 }] }, preview_url: preview, external_urls: { spotify: 'https://open.spotify.com/track/' + id } });
function spotifyHandler(state = {}) {
  return (req, res) => {
    if (req.url === '/token') { state.tokens = (state.tokens || 0) + 1; return ok(res, { access_token: 'TOKEN' + state.tokens, expires_in: state.expires ?? 3600, token_type: 'Bearer' }); }
    state.searches = (state.searches || 0) + 1;
    if (state.fail401Once && state.searches === 1) { res.statusCode = 401; return res.end('{}'); }
    if (state.status) { res.statusCode = state.status; if (state.retry) res.setHeader('Retry-After', state.retry); return res.end('{}'); }
    const u = new URL(req.url, 'http://x'); const type = u.searchParams.get('type');
    if (state.weird) return ok(res, { nope: 1 });
    if (type === 'track') return ok(res, { tracks: { items: [track('t1', null), track('t2', 'https://p.scdn.co/preview.mp3'), null, { id: 'x', external_urls: { spotify: 'javascript:alert(1)' } }] } });
    if (type === 'album') return ok(res, { albums: { items: [{ id: 'a1', name: 'Alb', artists: [{ name: 'Art' }], release_date: '1999-03-31', images: [], external_urls: { spotify: 'https://open.spotify.com/album/a1' } }] } });
    return ok(res, { playlists: { items: [null, { id: 'p1', name: 'List', owner: { display_name: 'Owner' }, images: [], external_urls: { spotify: 'https://open.spotify.com/playlist/p1' } }] } });
  };
}

test('Spotify: client-credentials token is fetched once, reused, and results are shaped without assuming previews', async (t) => {
  const state = {}; const { get, seen, close } = await setup(spotifyHandler(state)); t.after(close);
  const r = await get('/spotify/search?q=matrix%20soundtrack&type=track&limit=5'); await noLeak(r);
  const j = await r.json();
  assert.deepEqual(j.items.map((x) => x.id), ['t1', 't2'], 'unsafe or null items dropped');
  assert.equal(j.items[0].previewUrl, null); assert.match(j.items[1].previewUrl, /^https:/);
  assert.equal((await (await get('/spotify/search?q=matrix&type=album')).json()).items[0].year, '1999');
  assert.equal((await (await get('/spotify/search?q=matrix&type=playlist')).json()).items[0].owner, 'Owner');
  assert.equal(state.tokens, 1, 'token reused across searches');
  const tokenCall = seen.find((s) => s.url === '/token');
  assert.equal(tokenCall.method, 'POST'); assert.equal(tokenCall.body, 'grant_type=client_credentials');
  assert.equal(tokenCall.headers.authorization, 'Basic ' + Buffer.from(SECRETS.spId + ':' + SECRETS.spSecret).toString('base64'));
  const search = new URL(seen.find((s) => s.url.startsWith('/v1/search')).url, 'http://x');
  assert.equal(search.searchParams.get('market'), 'US'); assert.equal(search.searchParams.get('limit'), '5');
});

test('Spotify: an expired/rejected token is refreshed once and the request retried', async (t) => {
  const state = { fail401Once: true }; const { get, close } = await setup(spotifyHandler(state)); t.after(close);
  assert.equal((await get('/spotify/search?q=x&type=track')).status, 200);
  assert.equal(state.tokens, 2);
});

test('Spotify: an expired token is renewed before the next search', async (t) => {
  const state = { expires: 0.04 }; const { get, close } = await setup(spotifyHandler(state)); t.after(close);
  await get('/spotify/search?q=a&type=track'); await new Promise((r) => setTimeout(r, 60)); await get('/spotify/search?q=b&type=track');
  assert.equal(state.tokens, 2);
});

test('Spotify: errors, rate limits, malformed answers and validation', async (t) => {
  const state = { status: 429, retry: '7' }; const { get, close } = await setup(spotifyHandler(state)); t.after(close);
  const r = await get('/spotify/search?q=x&type=track'); assert.equal(r.status, 429); assert.equal(r.headers.get('retry-after'), '7');
  state.status = 500; assert.equal((await get('/spotify/search?q=y&type=track')).status, 502);
  state.status = 0; state.weird = true; assert.equal((await get('/spotify/search?q=z&type=track')).status, 502);
  for (const q of ['', '?q=x', '?type=track', '?q=x&type=artist', '?q=x&type=track&limit=0', '?q=x&type=track&limit=21', '?q=' + 'a'.repeat(101) + '&type=track']) assert.equal((await get('/spotify/search' + q)).status, 400, q);
});

test('Spotify: token endpoint failure is a 502 without leaking credentials', async (t) => {
  const { get, close } = await setup((req, res) => { res.statusCode = 400; res.end('{"error":"invalid_client"}'); }); t.after(close);
  const r = await get('/spotify/search?q=x&type=track'); assert.equal(r.status, 502); await noLeak(r);
});

// ---- Reddit ------------------------------------------------------------------------------
const post = (id, o = {}) => ({ data: { id, title: 'Post ' + id, subreddit: 'movies', author: 'u', score: 10, num_comments: 3, created_utc: 1700000000, permalink: `/r/movies/comments/${id}/slug/`, over_18: false, stickied: false, selftext: 'long', ...o } });

test('Reddit: hot and search send the required User-Agent, drop NSFW/sticky/odd links and expose only safe fields', async (t) => {
  const { get, seen, close } = await setup((req, res) => ok(res, { data: { children: [post('a1'), post('b2', { over_18: true }), post('c3', { stickied: true }), post('d4', { permalink: 'https://evil.example/x' }), post('e5', { title: '<img src=x>' })] } })); t.after(close);
  const r = await get('/reddit/hot?sub=movies&limit=5'); assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.posts.map((p) => p.id), ['a1', 'e5']);
  assert.equal(j.posts[0].url, 'https://www.reddit.com/r/movies/comments/a1/slug/');
  assert.ok(!('selftext' in j.posts[0]));
  assert.match(seen[0].headers['user-agent'], /movees/i);
  assert.equal(seen[0].url, '/r/movies/hot.json?limit=5&raw_json=1');
  const s = await get('/reddit/search?q=dune&limit=3'); assert.equal(s.status, 200);
  assert.equal(seen[1].url, '/search.json?q=dune&sort=relevance&t=month&limit=3&raw_json=1');
});

test('Reddit: validation, blocked or rate-limited upstream and malformed data', async (t) => {
  const state = { status: 200 }; const { get, close } = await setup((req, res) => { if (state.status !== 200) { res.statusCode = state.status; res.setHeader('Retry-After', '12'); return res.end('blocked'); } ok(res, state.body || { data: { children: [] } }); }); t.after(close);
  for (const q of ['/reddit/hot', '/reddit/hot?sub=news', '/reddit/hot?sub=../x', '/reddit/hot?sub=movies&limit=26', '/reddit/search', '/reddit/search?q=' + 'a'.repeat(101)]) assert.equal((await get(q)).status, 400, q);
  assert.equal((await get('/reddit/hot?sub=television')).status, 200);
  state.status = 429; const r = await get('/reddit/hot?sub=entertainment'); assert.equal(r.status, 429); assert.equal(r.headers.get('retry-after'), '12');
  state.status = 403; assert.equal((await get('/reddit/search?q=blocked')).status, 502);
  state.status = 200; state.body = { nope: 1 }; assert.equal((await get('/reddit/search?q=weird')).status, 502);
});

// ---- Reddit application-only OAuth (the authorised alternative when public .json is refused) -------------------------
const RID = 'REDDIT_ID_abc123', RSECRET = 'REDDIT_SECRET_xyz789';
const redditPost = { data: { id: 'o1', title: 'OAuth post', subreddit: 'movies', author: 'u', score: 3, num_comments: 1, created_utc: 1700000000, permalink: '/r/movies/comments/o1/x/' } };

test('Reddit OAuth: credentials use the token endpoint and the oauth host, refresh once on 401, and never leak', async (t) => {
  const state = { tokens: 0, fail401Once: true };
  const { get, seen, close } = await setup((req, res) => {
    if (req.url === '/api/v1/access_token') { state.tokens++; return ok(res, { access_token: 'RTOKEN' + state.tokens, expires_in: 3600, token_type: 'bearer' }); }
    if (state.fail401Once && req.url.startsWith('/r/')) { state.fail401Once = false; res.statusCode = 401; return res.end('{}'); }
    ok(res, { data: { children: [redditPost] } });
  }, (root) => ({ redditClientId: RID, redditClientSecret: RSECRET, redditAuthBase: root, redditOauthBase: root, redditUserAgent: 'web:test-site:1.0 (by /u/test)' }));
  t.after(close);
  assert.equal((await (await get('/capabilities')).json()).redditMode, 'oauth');
  const r = await get('/reddit/hot?sub=movies&limit=3'); await noLeak(r);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).posts.map((p) => p.id), ['o1']);
  const tokenCall = seen.find((x) => x.url === '/api/v1/access_token');
  assert.equal(tokenCall.headers.authorization, 'Basic ' + Buffer.from(RID + ':' + RSECRET).toString('base64'));
  const api = seen.filter((x) => x.url.startsWith('/r/'));
  assert.equal(api[0].url, '/r/movies/hot?limit=3&raw_json=1', 'oauth host takes the path without .json');
  assert.match(api[0].headers.authorization, /^Bearer RTOKEN1$/);
  assert.equal(api[1].headers.authorization, 'Bearer RTOKEN2', 'refreshed once after the 401');
  assert.equal(api[0].headers['user-agent'], 'web:test-site:1.0 (by /u/test)');
  assert.equal(state.tokens, 2);
  const s = await get('/reddit/search?q=dune&limit=2');
  assert.equal(s.status, 200);
  assert.equal(seen.filter((x) => x.url.startsWith('/search?q=dune&sort=relevance&t=month&limit=2&raw_json=1')).length, 1);
  assert.equal(state.tokens, 2, 'token reused');
});

test('Reddit OAuth: a refused token is a 502 without leaking credentials; unconfigured stays on the public endpoint', async (t) => {
  const bad = await setup((req, res) => { res.statusCode = 401; res.end('{"error":"invalid_grant"}'); }, (root) => ({ redditClientId: RID, redditClientSecret: RSECRET, redditAuthBase: root, redditOauthBase: root }));
  t.after(bad.close);
  const r = await bad.get('/reddit/hot?sub=movies'); assert.equal(r.status, 502); await noLeak(r);
  assert.ok(!(await r.clone().text()).includes(RSECRET));
  const pub = await setup((req, res) => ok(res, { data: { children: [redditPost] } })); t.after(pub.close);
  assert.equal((await (await pub.get('/capabilities')).json()).redditMode, 'public');
  const p = await pub.get('/reddit/hot?sub=movies'); assert.equal(p.status, 200);
  assert.equal(pub.seen[0].url, '/r/movies/hot.json?limit=10&raw_json=1', 'public mode keeps the documented .json path');
  assert.equal(pub.seen[0].headers.authorization, undefined);
});
