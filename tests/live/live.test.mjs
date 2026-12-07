// LIVE integration checks. These call real services, so they are not part of `npm test`:
//   npm run test:live
// AniList needs no credentials and always runs. TMDB runs only when TMDB_API_KEY or TMDB_ACCESS_TOKEN is in the
// environment (the key is given to the local proxy, exactly like production, and never to the browser modules).
// The live feed runs only when MOVEES_LIVE_FEED_URL is set. Anything else is reported as SKIPPED, never as passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMovees } from '../helpers.mjs';
import { createProxy } from '../../server/tmdb-proxy.mjs';

const nodeFetch = (url, opts) => fetch(url, opts);

// ---- AniList (public, no key) ------------------------------------------------------------
test('AniList live: anime and manga lists, search, genre, rating and sort filters', async () => {
  const { M } = loadMovees({ config: { anilist: { endpoint: 'https://graphql.anilist.co' } }, fetch: nodeFetch });
  const anime = await M.anilist.list('anime', { page: 1, sort: 'popularity' });
  assert.ok(anime.items.length >= 10, 'anime page has items');
  assert.ok(anime.items.every((i) => i.type === 'anime' && i.title && i.key.startsWith('anime-')));
  assert.equal(anime.hasNext, true);
  const p2 = await M.anilist.list('anime', { page: 2, sort: 'popularity' });
  assert.notEqual(p2.items[0].key, anime.items[0].key, 'page 2 differs from page 1');

  const manga = await M.anilist.list('manga', { page: 1, sort: 'trending' });
  assert.ok(manga.items.length >= 10 && manga.items.every((i) => i.type === 'manga'));

  const found = await M.anilist.list('anime', { q: 'cowboy bebop' });
  assert.ok(found.items.some((i) => /cowboy bebop/i.test(i.title)), 'search finds Cowboy Bebop');

  const genres = await M.anilist.genres();
  assert.ok(genres.some((g) => g.value === 'Action') && !genres.some((g) => g.value === 'Hentai'));
  const action = await M.anilist.list('anime', { genre: 'Action', minRating: 8, sort: 'rating' });
  assert.ok(action.items.length > 0);
  for (const i of action.items) { assert.ok(i.genres.includes('Action'), i.title); assert.ok(i.rating >= 8, i.title + ' ' + i.rating); }
  const scores = action.items.map((i) => i.rating);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a), 'sorted by score descending');
});

test('AniList live: detail pages return characters, recommendations and only https links', async () => {
  const { M } = loadMovees({ fetch: nodeFetch });
  const bebop = await M.anilist.detail('anime', 1);
  assert.match(bebop.title, /bebop/i);
  assert.ok(bebop.detail.characters.length > 0);
  assert.ok(bebop.detail.recommendations.length > 0);
  for (const l of [...bebop.detail.streamingLinks, ...bebop.detail.infoLinks]) assert.match(l.url, /^https:\/\//);
  const berserk = await M.anilist.detail('manga', 30002);
  assert.equal(berserk.type, 'manga');
  assert.ok(berserk.detail.chapters === null || berserk.detail.chapters > 0);
  await assert.rejects(M.anilist.detail('anime', 999999999), (e) => e.kind === 'notfound');
});

test('AniList live: an unreachable endpoint reports a network error instead of hanging', async () => {
  const { M } = loadMovees({ config: { anilist: { endpoint: 'https://graphql.invalid.example' } }, fetch: nodeFetch });
  await assert.rejects(M.anilist.list('anime', {}), (e) => e.kind === 'network' || e.kind === 'timeout');
});

// ---- TMDB (needs a credential, used server-side through the proxy) -----------------------------
const hasTmdb = !!(process.env.TMDB_API_KEY || process.env.TMDB_ACCESS_TOKEN);
test('TMDB live through the proxy: discover, search, detail, genres, recommendations, providers', { skip: hasTmdb ? false : 'SKIPPED: set TMDB_API_KEY or TMDB_ACCESS_TOKEN to run' }, async (t) => {
  const site = 'https://site.test';
  const proxy = createProxy({ apiKey: process.env.TMDB_API_KEY || '', accessToken: process.env.TMDB_ACCESS_TOKEN || '', origins: [site], log: false });
  const port = await new Promise((r) => proxy.listen(0, '127.0.0.1', () => r(proxy.address().port)));
  t.after(() => { proxy.close(); proxy.closeAllConnections?.(); });
  // The browser modules talk to the proxy; the Origin header is added the way a browser would.
  const viaBrowser = (url, opts = {}) => fetch(url, { ...opts, headers: { ...(opts.headers || {}), Origin: site } });
  const { M } = loadMovees({ config: { tmdb: { proxyUrl: 'http://127.0.0.1:' + port, region: 'US', language: 'en-US' } }, fetch: viaBrowser });

  const genres = await M.tmdb.genres('movie');
  assert.ok(genres.some((g) => g.label === 'Action'));
  const pop = await M.tmdb.list('movie', { page: 1, sort: 'popularity' });
  assert.ok(pop.items.length >= 10 && pop.items.every((i) => i.title && i.type === 'movie'));
  const action = await M.tmdb.list('movie', { genre: genres.find((g) => g.label === 'Action').value, minRating: 7, sort: 'rating' });
  for (const i of action.items) { assert.ok(i.genres.includes('Action')); assert.ok(i.rating >= 7); }
  const tv = await M.tmdb.list('tv', { page: 1 });
  assert.ok(tv.items.length > 0 && tv.items.every((i) => i.type === 'tv'));
  const found = await M.tmdb.list('movie', { q: 'the matrix' });
  assert.ok(found.items.some((i) => /matrix/i.test(i.title)));
  const matrix = await M.tmdb.detail('movie', 603);
  assert.match(matrix.title, /matrix/i);
  assert.ok(matrix.detail.cast.length > 0 && matrix.detail.people.length > 0 && matrix.detail.recommendations.length > 0);
  const show = await M.tmdb.detail('tv', 1396);
  assert.match(show.title, /breaking bad/i);
  const trending = await M.tmdb.trending('tv');
  assert.ok(trending.items.length > 0);
  t.diagnostic('providers for The Matrix in US: ' + JSON.stringify(matrix.detail.providers));
});

// ---- Live feed (needs a licensed feed URL) -----------------------------------------------------
const feed = process.env.MOVEES_LIVE_FEED_URL;
test('Live feed: the configured URL returns the documented format', { skip: feed ? false : 'SKIPPED: set MOVEES_LIVE_FEED_URL to run' }, async () => {
  const res = await fetch(feed, { headers: { Accept: 'application/json' } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.events), 'events[] present');
  const good = data.events.filter((e) => e && typeof e.title === 'string' && /^https:\/\//.test(e.url || '') && !isNaN(Date.parse(e.start)));
  assert.ok(good.length > 0, 'at least one event has title, https url and ISO start');
});

// ---- TVmaze (public, no key) ---------------------------------------------------------------------
test('TVmaze live: schedules, show + cast, episodes, people and IMDb lookup', async () => {
  const { M } = loadMovees({ fetch: nodeFetch });
  const d = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const us = await M.tvmaze.schedule('country', d, 'US');
  assert.ok(us.length > 5 && us.every((e) => e.show && e.show.name), 'US schedule has episodes with shows');
  const web = await M.tvmaze.schedule('web', d);
  assert.ok(web.length > 0);
  const found = await M.tvmaze.searchShows('breaking bad');
  assert.ok(found.some((s) => /breaking bad/i.test(s.name)));
  const bb = await M.tvmaze.show(169);
  assert.match(bb.name, /breaking bad/i); assert.ok(bb.cast.length > 0);
  const eps = await M.tvmaze.episodes(169);
  assert.ok(eps.length > 50 && eps[0].season === 1);
  const look = await M.tvmaze.lookupImdb('tt0903747');
  assert.equal(look.id, 169);
  assert.equal(await M.tvmaze.lookupImdb('tt0000001'), null);
  assert.ok((await M.tvmaze.searchPeople('bryan cranston')).length > 0);
});

// ---- Reddit through the proxy (no key; Reddit may block or rate-limit some networks) -------------------
test('Reddit live through the proxy: hot and search (reports Reddit blocking instead of failing the suite)', async (t) => {
  const site = 'https://site.test';
  // The proxy needs one credential to start; Reddit itself needs none, so a placeholder TMDB key is enough here.
  const proxy = createProxy({ apiKey: 'unused-placeholder-key', origins: [site], log: false });
  const port = await new Promise((r) => proxy.listen(0, '127.0.0.1', () => r(proxy.address().port)));
  t.after(() => { proxy.close(); proxy.closeAllConnections?.(); });
  const get = (p) => fetch('http://127.0.0.1:' + port + p, { headers: { Origin: site } });
  const hot = await get('/reddit/hot?sub=movies&limit=5');
  if (hot.status === 429 || hot.status === 502) return t.skip('Reddit refused this network (HTTP ' + hot.status + '): not verified live');
  assert.equal(hot.status, 200);
  const j = await hot.json();
  assert.ok(Array.isArray(j.posts) && j.posts.length > 0);
  for (const p of j.posts) { assert.match(p.url, /^https:\/\/www\.reddit\.com\/r\/[A-Za-z0-9_]+\/comments\//); assert.ok(p.title); }
  const s = await get('/reddit/search?q=dune&limit=5');
  if (s.status === 200) assert.ok(Array.isArray((await s.json()).posts));
});

// ---- Keyed services through the proxy: skipped unless the credentials are in the environment ---------------
const needKeys = (...names) => (names.every((n) => process.env[n]) ? false : 'SKIPPED: set ' + names.join(' + ') + ' to run');
function liveProxy(t) {
  const site = 'https://site.test';
  const proxy = createProxy({ apiKey: process.env.TMDB_API_KEY || '', accessToken: process.env.TMDB_ACCESS_TOKEN || '', omdbKey: process.env.OMDB_API_KEY || '',
    spotifyId: process.env.SPOTIFY_CLIENT_ID || '', spotifySecret: process.env.SPOTIFY_CLIENT_SECRET || '', origins: [site], log: false });
  return new Promise((r) => proxy.listen(0, '127.0.0.1', () => {
    t.after(() => { proxy.close(); proxy.closeAllConnections?.(); });
    r((p) => fetch('http://127.0.0.1:' + proxy.address().port + p, { headers: { Origin: site } }));
  }));
}

test('TMDB live (extended endpoints): trending all/person, top rated, popular, multi search, person, reviews, providers, videos', { skip: hasTmdb ? false : 'SKIPPED: set TMDB_API_KEY or TMDB_ACCESS_TOKEN to run' }, async (t) => {
  const get = await liveProxy(t);
  const J = async (p) => { const r = await get(p); assert.equal(r.status, 200, p); return r.json(); };
  for (const p of ['/3/trending/all/week', '/3/trending/person/week', '/3/movie/top_rated', '/3/movie/popular', '/3/tv/popular', '/3/search/multi?query=matrix']) assert.ok((await J(p)).results.length > 0, p);
  const movie = await J('/3/movie/603?append_to_response=credits,videos,similar,external_ids&include_video_language=en,null');
  assert.equal(movie.imdb_id, 'tt0133093'); assert.ok(movie.credits.cast.length > 0);
  t.diagnostic('videos for The Matrix: ' + movie.videos.results.filter((v) => v.site === 'YouTube').length + ' YouTube');
  const tv = await J('/3/tv/1396?append_to_response=credits,videos,similar,external_ids');
  assert.equal(tv.external_ids.imdb_id, 'tt0903747');
  assert.ok((await J('/3/person/6384?append_to_response=movie_credits,tv_credits,external_ids')).movie_credits.cast.length > 0);
  assert.ok((await J('/3/movie/603/watch/providers')).results);
  assert.ok(Array.isArray((await J('/3/movie/603/reviews')).results));
  assert.ok((await J('/3/discover/tv?with_networks=213&with_status=0&first_air_date_year=2020')).results.length >= 0);
  assert.ok((await J('/3/discover/movie?primary_release_year=1999&sort_by=revenue.desc')).results.length > 0);
});

test('OMDb live: ratings, awards and box office by IMDb id and by title', { skip: needKeys('OMDB_API_KEY') }, async (t) => {
  const get = await liveProxy(t);
  const byId = await (await get('/omdb?i=tt0133093')).json();
  assert.equal(byId.imdbId, 'tt0133093'); assert.ok(byId.imdbRating);
  const byTitle = await (await get('/omdb?t=The%20Matrix&y=1999')).json();
  assert.equal(byTitle.imdbId, 'tt0133093');
  // The IMDb id given in the task's example request: all documented fields are checked by shape, nothing is printed.
  const gotg = await (await get('/omdb?i=tt3896198')).json();
  assert.equal(gotg.imdbId, 'tt3896198');
  assert.match(gotg.title, /guardians/i);
  for (const k of ['director', 'actors', 'genre', 'runtime', 'imdbRating', 'awards']) assert.ok(gotg[k] === null || typeof gotg[k] === 'string', k);
  assert.ok(gotg.director && gotg.actors && gotg.genre && gotg.runtime && gotg.imdbRating, 'core fields present');
  assert.ok(Array.isArray(gotg.ratings) && gotg.ratings.every((r) => r.source && r.value));
  const keys = Object.keys(gotg).sort().join(',');
  assert.ok(!/apikey|key/i.test(keys), 'no credential-like field in the response');
  assert.equal((await get('/omdb?i=tt0000000')).status, 404);
  assert.equal((await get('/omdb?i=notanid')).status, 400, 'invalid ids are rejected before any upstream call');
  assert.equal((await get('/omdb?t=zzzzzzzz-not-a-real-title-qq')).status, 404);
});

test('Spotify live: token + track, album and playlist search', { skip: needKeys('SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET') }, async (t) => {
  const get = await liveProxy(t);
  for (const type of ['track', 'album', 'playlist']) {
    const r = await get('/spotify/search?q=inception%20soundtrack&type=' + type + '&limit=3');
    assert.equal(r.status, 200, type);
    const j = await r.json();
    assert.ok(j.items.length > 0 && j.items.every((x) => /^https:\/\/open\.spotify\.com\//.test(x.url)), type);
    if (type === 'track') t.diagnostic('tracks with a preview URL: ' + j.items.filter((x) => x.previewUrl).length + ' of ' + j.items.length);
  }
});
