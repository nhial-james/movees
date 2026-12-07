// Provider modules against LOCAL FIXTURES (TMDB- and AniList-shaped objects written for these tests).
// They prove parsing, request construction and error handling. They do NOT prove the live services behave
// this way: see tests/live/ for the opt-in live checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadMovees, stubFetch, json, plain, root } from './helpers.mjs';

const qs = (url) => new URL(url).searchParams;

// ---- TMDB ---------------------------------------------------------------------------------
const GENRES = { genres: [{ id: 28, name: 'Action' }, { id: 35, name: 'Comedy' }] };
const movie = (id, o = {}) => ({ id, title: 'Movie ' + id, overview: 'ov', poster_path: '/p' + id + '.jpg', backdrop_path: '/b' + id + '.jpg', genre_ids: [28], vote_average: 8.04, vote_count: 900, release_date: '2020-05-06', ...o });
function tmdbRoutes(extra = {}) {
  return (url) => {
    const u = new URL(url);
    if (extra[u.pathname]) return extra[u.pathname](u);
    if (/\/genre\/(movie|tv)\/list/.test(u.pathname)) return json(GENRES);
    if (/(discover|search|trending)\/(movie|tv)/.test(u.pathname)) return json({ page: 1, total_pages: 3, total_results: 50, results: [movie(1), movie(2, { vote_count: 0, vote_average: 0 }), { id: 'bad' }, null] });
    return json({}, 404);
  };
}
const tmdb = (config, handler) => {
  const fetch = stubFetch(handler || tmdbRoutes());
  return { ...loadMovees({ config: { tmdb: config }, fetch }), fetch };
};

test('TMDB without credentials rejects with a config error and makes no request', async () => {
  const { M, fetch } = tmdb({});
  assert.equal(M.tmdb.configured(), false);
  for (const call of [() => M.tmdb.list('movie', {}), () => M.tmdb.trending('movie'), () => M.tmdb.detail('movie', 1), () => M.tmdb.genres('movie')]) {
    await assert.rejects(call(), (e) => e.kind === 'config');
  }
  assert.equal(fetch.calls.length, 0);
});

test('TMDB proxy mode never attaches a credential in the browser', async () => {
  const { M, fetch } = tmdb({ proxyUrl: 'https://tmdb.example.com/', language: 'en-US' });
  await M.tmdb.list('movie', { page: 1 });
  for (const c of fetch.calls) {
    assert.ok(c.url.startsWith('https://tmdb.example.com/3/'), c.url);
    assert.equal(qs(c.url).has('api_key'), false);
    assert.equal((c.opts.headers || {}).Authorization, undefined);
  }
});

test('TMDB direct modes use the key or the bearer token from config', async () => {
  let r = tmdb({ apiKey: 'KEY' }); await r.M.tmdb.genres('movie');
  assert.equal(qs(r.fetch.calls[0].url).get('api_key'), 'KEY');
  r = tmdb({ accessToken: 'TOK' }); await r.M.tmdb.genres('movie');
  assert.equal(r.fetch.calls[0].opts.headers.Authorization, 'Bearer TOK');
  assert.equal(qs(r.fetch.calls[0].url).has('api_key'), false);
});

test('TMDB list normalises results, drops malformed rows and maps genres and ratings', async () => {
  const { M } = tmdb({ apiKey: 'K' });
  const res = await M.tmdb.list('movie', { page: 1 });
  assert.equal(res.items.length, 2, 'rows without a numeric id are dropped');
  assert.deepEqual(plain(res.items[0]), plain(M.model({ type: 'movie', id: 1, source: 'tmdb', title: 'Movie 1', poster: 'https://image.tmdb.org/t/p/w500/p1.jpg', backdrop: 'https://image.tmdb.org/t/p/w1280/b1.jpg', overview: 'ov', genres: ['Action'], rating: 8.04, year: '2020' })));
  assert.equal(res.items[1].rating, null, 'unrated titles show no rating instead of 0');
  assert.equal(res.hasNext, true);
  assert.equal(res.total, 50);
});

test('TMDB discover sends the filters and a vote floor for rating sorts', async () => {
  const { M, fetch } = tmdb({ apiKey: 'K' });
  await M.tmdb.list('movie', { page: 2, genre: '28', minRating: 7, sort: 'rating' });
  const q = qs(fetch.calls.find((c) => /discover/.test(c.url)).url);
  assert.equal(q.get('with_genres'), '28');
  assert.equal(q.get('vote_average.gte'), '7');
  assert.equal(q.get('sort_by'), 'vote_average.desc');
  assert.equal(q.get('vote_count.gte'), '200');
  assert.equal(q.get('page'), '2');
  assert.equal(q.get('include_adult'), 'false');
  await M.tmdb.list('tv', { sort: 'newest' });
  assert.match(fetch.calls.find((c) => c.url.includes('/discover/tv')).url, /first_air_date\.lte=\d{4}-\d{2}-\d{2}/);
});

test('TMDB page numbers are clamped and search filters the fetched page client-side', async () => {
  const { M, fetch } = tmdb({ apiKey: 'K' });
  await M.tmdb.list('movie', { page: 9999 });
  assert.equal(qs(fetch.calls.find((c) => /discover/.test(c.url)).url).get('page'), '500');
  const res = await M.tmdb.list('movie', { q: 'movie', genre: '35', genreLabel: 'Comedy', minRating: 0 });
  assert.equal(res.items.length, 0, 'no Comedy in the fixture page');
  const res2 = await M.tmdb.list('movie', { q: 'movie', minRating: 9 });
  assert.equal(res2.items.length, 0);
});

test('TMDB image paths that are not plain paths are rejected', async () => {
  const handler = tmdbRoutes({ '/3/discover/movie': () => json({ page: 1, total_pages: 1, total_results: 1, results: [movie(1, { poster_path: 'https://evil.example/x.js', backdrop_path: '/../../x' })] }) });
  const { M } = tmdb({ apiKey: 'K' }, handler);
  const res = await M.tmdb.list('movie', { page: 1 });
  assert.equal(res.items[0].poster, '');
  assert.equal(res.items[0].backdrop, '');
});

const failures = [
  ['malformed list', () => json({ nothing: true }), 'malformed'],
  ['non-JSON', () => new Response('<html>', { status: 200 }), 'malformed'],
  ['invalid key (TMDB status 7 body)', () => json({ status_code: 7, status_message: 'Invalid API key' }, 401), 'auth'],
  ['TMDB status 7 body on a non-401 status', () => json({ status_code: 7 }, 500), 'auth'],
  ['rate limit', () => json({}, 429, { 'Retry-After': '9' }), 'ratelimit'],
  ['server error', () => json({}, 503), 'http'],
  ['network failure', () => { throw new TypeError('down'); }, 'network']
];
for (const [name, h, kind] of failures) {
  test('TMDB list: ' + name + ' -> ' + kind, async () => {
    const { M } = tmdb({ apiKey: 'K' }, (url) => (/genre/.test(url) ? json(GENRES) : h(url)));
    await assert.rejects(M.tmdb.list('movie', { page: 1 }), (e) => e.kind === kind);
  });
}

test('TMDB detail builds cast, director, providers for the configured region and https-only links', async () => {
  const detail = {
    ...movie(603, { genre_ids: undefined }), genres: [{ id: 28, name: 'Action' }], tagline: 'tag', runtime: 136, status: 'Released', original_language: 'en',
    homepage: 'http://insecure.example/', vote_count: 1200,
    credits: { cast: [{ id: 11, name: 'A', character: 'X' }, { id: 12, name: 'B' }, { nope: 1 }, { name: 'No id' }], crew: [{ job: 'Director', name: 'D' }, { job: 'Writer', name: 'W' }] },
    recommendations: { results: [movie(2), { id: 'bad' }] },
    'watch/providers': { results: { GB: { link: 'https://www.themoviedb.org/movie/603/watch?locale=GB', flatrate: [{ provider_name: 'StreamCo' }], rent: [{ provider_name: 'RentCo' }, { x: 1 }] }, US: { link: 'javascript:alert(1)', buy: [{ provider_name: 'BuyCo' }] } } }
  };
  const handler = tmdbRoutes({ '/3/movie/603': () => json(detail), '/3/movie/404': () => json({ status_code: 34 }, 404) });
  const { M, fetch } = tmdb({ apiKey: 'K', region: 'gb' }, handler);
  const item = await M.tmdb.detail('movie', 603);
  assert.equal(qs(fetch.calls.find((c) => /\/movie\/603/.test(c.url)).url).get('append_to_response'), 'credits,videos,similar,recommendations,watch/providers,external_ids');
  assert.equal(item.key, 'movie-603');
  assert.deepEqual(plain(item.detail.people), ['D']);
  assert.deepEqual(plain(item.detail.cast), [{ id: 11, name: 'A', character: 'X' }, { id: 12, name: 'B', character: '' }]);
  assert.equal(item.detail.homepage, '', 'non-https homepage dropped');
  assert.equal(item.detail.providers.region, 'GB');
  assert.deepEqual(plain(item.detail.providers.groups), [{ label: 'Stream', names: ['StreamCo'] }, { label: 'Rent', names: ['RentCo'] }]);
  assert.equal(item.detail.recommendations.length, 1);
  await assert.rejects(M.tmdb.detail('movie', 404), (e) => e.kind === 'notfound');
  const us = tmdb({ apiKey: 'K', region: 'US' }, handler);
  assert.equal((await us.M.tmdb.detail('movie', 603)).detail.providers.link, '', 'javascript: provider link dropped');
});

test('TMDB repeated identical requests are served from the in-memory cache', async () => {
  const { M, fetch } = tmdb({ apiKey: 'K' });
  await M.tmdb.list('movie', { page: 1 }); await M.tmdb.list('movie', { page: 1 });
  assert.equal(fetch.calls.filter((c) => /discover/.test(c.url)).length, 1);
  assert.equal(fetch.calls.filter((c) => /genre/.test(c.url)).length, 1);
});

// ---- AniList ------------------------------------------------------------------------------
const media = (id, o = {}) => ({ id, type: 'ANIME', title: { romaji: 'Romaji ' + id, english: null }, coverImage: { large: 'https://s4.anilist.co/c' + id + '.jpg', extraLarge: 'https://s4.anilist.co/x' + id + '.jpg' },
  bannerImage: 'http://insecure.example/banner.jpg', description: 'Line<br>two <b>bold</b>', genres: ['Action', 'Drama'], averageScore: 79, status: 'RELEASING', format: 'TV', episodes: 12, seasonYear: 2021, startDate: { year: 2021 }, ...o });
const page = (list, hasNext = true) => ({ data: { Page: { pageInfo: { total: 100, hasNextPage: hasNext }, media: list } } });
const ani = (handler) => {
  const fetch = stubFetch(handler);
  return { ...loadMovees({ config: {}, fetch }), fetch };
};
const body = (c) => JSON.parse(c.opts.body);

test('AniList list omits unset filters (null variables are rejected upstream) and keeps the rating inclusive', async () => {
  const { M, fetch } = ani(() => json(page([media(1), { id: 'bad' }, null])));
  const res = await M.anilist.list('anime', { page: 1, sort: 'popularity' });
  let v = body(fetch.calls[0]).variables;
  assert.deepEqual(Object.keys(v).sort(), ['page', 'perPage', 'sort', 'type']);
  assert.equal(v.type, 'ANIME');
  assert.match(body(fetch.calls[0]).query, /isAdult:false/);
  assert.equal(res.items.length, 1);
  assert.equal(res.hasNext, true);
  await M.anilist.list('manga', { page: 3, q: 'berserk', genre: 'Action', minRating: 8, sort: 'rating' });
  v = body(fetch.calls[1]).variables;
  assert.deepEqual(plain(v), { page: 3, perPage: 24, type: 'MANGA', sort: ['SCORE_DESC'], search: 'berserk', genre: 'Action', min: 80 });
});

test('AniList normalises scores, titles, html descriptions and refuses insecure image URLs', async () => {
  const { M } = ani(() => json(page([media(7)])));
  const [i] = (await M.anilist.list('anime', {})).items;
  assert.equal(i.key, 'anime-7');
  assert.equal(i.title, 'Romaji 7');
  assert.equal(i.rating, 7.9);
  assert.equal(i.backdrop, '', 'http banner rejected');
  assert.equal(i.poster, 'https://s4.anilist.co/c7.jpg');
  assert.ok(!/<|>/.test(i.overview), 'html stripped');
  assert.equal(i.year, '2021');
});

test('AniList genres exclude adult genres and are fetched once', async () => {
  const { M, fetch } = ani(() => json({ data: { GenreCollection: ['Action', 'Hentai', 'Comedy', 5] } }));
  assert.deepEqual(plain((await M.anilist.genres()).map((g) => g.value)), ['Action', 'Comedy']);
  await M.anilist.genres();
  assert.equal(fetch.calls.length, 1);
});

test('AniList detail: links, characters, recommendations and adult/unknown handling', async () => {
  const full = media(9, { isAdult: false, duration: 24, season: 'SPRING', countryOfOrigin: 'JP', siteUrl: 'https://anilist.co/anime/9', source: 'MANGA',
    studios: { nodes: [{ name: 'Studio X' }] }, staff: { edges: [{ role: 'Director', node: { name: { full: 'Dir' } } }, { node: null }] },
    characters: { nodes: [{ name: { full: 'Char A' } }, null] },
    externalLinks: [{ site: 'Crunchy', url: 'https://crunchy.example/x', type: 'STREAMING' }, { site: 'Plain', url: 'http://plain.example', type: 'STREAMING' }, { site: 'Js', url: 'javascript:alert(1)', type: 'STREAMING' }, { site: 'Wiki', url: 'https://wiki.example', type: 'INFO' }, { site: 'Social', url: 'https://s.example', type: 'SOCIAL' }],
    recommendations: { nodes: [{ mediaRecommendation: media(10) }, { mediaRecommendation: null }] } });
  let next = full;
  const { M } = ani(() => json({ data: { Media: next } }));
  const d = (await M.anilist.detail('anime', 9)).detail;
  assert.deepEqual(plain(d.streamingLinks), [{ site: 'Crunchy', url: 'https://crunchy.example/x' }]);
  assert.deepEqual(plain(d.infoLinks), [{ site: 'Wiki', url: 'https://wiki.example' }]);
  assert.deepEqual(plain(d.characters), ['Char A']);
  assert.deepEqual(plain(d.staff), ['Dir (Director)']);
  assert.equal(d.recommendations.length, 1);
  assert.equal(d.siteUrl, 'https://anilist.co/anime/9');
  assert.equal(d.sourceMaterial, 'Manga');
  next = { ...full, isAdult: true };
  await assert.rejects(M.anilist.detail('anime', 11), (e) => e.kind === 'notfound');
  next = null;
  await assert.rejects(M.anilist.detail('anime', 12), (e) => e.kind === 'notfound');
});

test('AniList errors: GraphQL 404, GraphQL error, malformed, rate limit, network', async () => {
  const cases = [
    [() => json({ errors: [{ status: 404, message: 'Not Found.' }], data: { Media: null } }, 404), 'notfound'],
    [() => json({ errors: [{ status: 400, message: 'validation' }] }, 400), 'http'],
    [() => json({ errors: [{ message: 'boom' }] }), 'http'],
    [() => json({ data: null }), 'malformed'],
    [() => json({ data: { Page: { media: 'x' } } }), 'malformed'],
    [() => new Response('<html>', { status: 200 }), 'malformed'],
    [() => json({}, 429, { 'Retry-After': '60' }), 'ratelimit'],
    [() => { throw new TypeError('offline'); }, 'network']
  ];
  let i = 0;
  for (const [h, kind] of cases) {
    const { M } = ani(h);
    await assert.rejects(M.anilist.list('anime', { q: 'x' + i++ }), (e) => e.kind === kind, kind);
  }
});

test('AniList retries once automatically when the rate-limit wait is short', async () => {
  const { M, fetch } = ani((u, o, n) => (n === 1 ? json({}, 429, { 'Retry-After': '1' }) : json(page([media(1)]))));
  const res = await M.anilist.list('anime', {});
  assert.equal(res.items.length, 1);
  assert.equal(fetch.calls.length, 2);
});

test('AniList identical queries share one request', async () => {
  const { M, fetch } = ani(() => json(page([media(1)])));
  await Promise.all([M.anilist.list('anime', { sort: 'trending', perPage: 4 }), M.anilist.list('anime', { sort: 'trending', perPage: 4 })]);
  assert.equal(fetch.calls.length, 1);
});

// ---- Editorial reviews ---------------------------------------------------------------------
test('editorial reviews load from data/reviews.json and filter locally', async () => {
  const file = fs.readFileSync(path.join(root, 'data/reviews.json'), 'utf8');
  const { M } = loadMovees({ fetch: stubFetch(() => json(file)) });
  const list = await M.reviews.load();
  assert.ok(list.length >= 6);
  assert.ok(list.every((r) => r.type === 'review' && r.key.startsWith('review-') && r.url.startsWith('review/')));
  assert.equal((await M.reviews.query({ q: list[0].title.split(' ')[0] })).items.length >= 1, true);
  assert.equal((await M.reviews.query({ q: 'zzzz-no-match' })).items.length, 0);
  assert.equal((await M.reviews.query({ minRating: 11 })).items.length, 0);
  const rated = (await M.reviews.query({ sort: 'rating' })).items.map((r) => r.rating || 0);
  assert.deepEqual(rated, [...rated].sort((a, b) => b - a));
});

test('editorial reviews: broken data file is reported, not rendered', async () => {
  const bad = loadMovees({ fetch: stubFetch(() => json({ not: 'a list' })) });
  await assert.rejects(bad.M.reviews.load(), (e) => e.kind === 'malformed');
  const junk = loadMovees({ fetch: stubFetch(() => json([null, 5, { id: 'ok', title: 'Fine', poster: 'javascript:1' }])) });
  const list = await junk.M.reviews.load();
  assert.equal(list.length, 1);
  assert.equal(list[0].poster, '');
});

test('every review in data/reviews.json points at real files', () => {
  const list = JSON.parse(fs.readFileSync(path.join(root, 'data/reviews.json'), 'utf8'));
  for (const r of list) {
    assert.ok(fs.existsSync(path.join(root, r.url)), 'page ' + r.url);
    if (r.poster) assert.ok(fs.existsSync(path.join(root, decodeURIComponent(r.poster))), 'poster ' + r.poster);
  }
});
