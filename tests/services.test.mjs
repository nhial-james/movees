// Frontend modules for the added services (TMDB extras, OMDb, Spotify, Reddit, TVmaze, trailers) against LOCAL FIXTURES.
// Fixtures are shaped like the documented responses; they prove parsing, validation and fail-soft behaviour only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMovees, stubFetch, json, plain } from './helpers.mjs';

const PROXY = 'https://api.example.test';
const qs = (u) => new URL(u).searchParams;
function withProxy(routes, caps = { tmdb: true, omdb: true, spotify: true, reddit: true }) {
  const fetch = stubFetch((url) => {
    const u = new URL(url);
    if (u.pathname === '/capabilities') return json(caps);
    for (const [re, fn] of routes) if (re.test(u.pathname)) return fn(u);
    return json({}, 404);
  });
  return { ...loadMovees({ config: { tmdb: { proxyUrl: PROXY, region: 'US' } }, fetch }), fetch };
}

// ---- capabilities and the optional proxied services -----------------------------------------------------------
test('capabilities: no proxy means no optional service, without any request', async () => {
  const fetch = stubFetch(() => json({}));
  const { M } = loadMovees({ config: {}, fetch });
  assert.deepEqual(plain(await M.api.capabilities()), { tmdb: false, omdb: false, spotify: false, reddit: false });
  assert.equal(await M.omdb.enrich({ imdbId: 'tt0133093' }), null);
  await assert.rejects(M.spotify.search('album', 'x'), (e) => e.kind === 'config');
  await assert.rejects(M.reddit.hot('movies'), (e) => e.kind === 'config');
  assert.equal(fetch.calls.length, 0);
});

test('capabilities: an unreachable or broken proxy degrades to "nothing optional", never an error', async () => {
  for (const handler of [() => { throw new TypeError('down'); }, () => new Response('<html>', { status: 200 }), () => json({}, 500)]) {
    const { M } = loadMovees({ config: { tmdb: { proxyUrl: PROXY } }, fetch: stubFetch(handler) });
    assert.equal(await M.api.has('omdb'), false);
    assert.equal(await M.omdb.enrich({ imdbId: 'tt0133093' }), null);
  }
});

test('OMDb enrich: uses the IMDb id, falls back to title+year, and returns only what OMDb gave', async () => {
  const seen = [];
  const { M } = withProxy([[/^\/omdb$/, (u) => { seen.push(u.search); return json({ imdbRating: '8.7', imdbVotes: '2,000,000', metascore: null, awards: 'Won 4 Oscars.', boxOffice: null, ratings: [{ source: 'Rotten Tomatoes', value: '83%' }, { source: 'x', value: null }, null] }); }]]);
  const r = await M.omdb.enrich({ imdbId: 'tt0133093', title: 'The Matrix', year: '1999' });
  assert.equal(r.imdbRating, '8.7'); assert.equal(r.boxOffice, null); assert.equal(r.metascore, null);
  assert.deepEqual(plain(r.ratings), [{ source: 'Rotten Tomatoes', value: '83%' }]);
  await M.omdb.enrich({ imdbId: '', title: 'The Matrix', year: '1999' });
  assert.deepEqual(seen, ['?i=tt0133093', '?t=The+Matrix&y=1999']);
  assert.equal(await M.omdb.enrich({ imdbId: '', title: '', year: '' }), null);
});

test('OMDb enrich: unknown title, bad key, empty record and malformed data all resolve to null', async () => {
  for (const handler of [() => json({ error: 'Not found' }, 404), () => json({ error: 'x' }, 502), () => json({}), () => json({ ratings: 'x', imdbRating: 5 }), () => new Response('nope', { status: 200 })]) {
    const { M } = withProxy([[/^\/omdb$/, handler]]);
    assert.equal(await M.omdb.enrich({ imdbId: 'tt0000001' }), null);
  }
});

const sp = (o) => ({ id: 'x', name: 'N', url: 'https://open.spotify.com/track/x', image: 'https://i.scdn.co/a.jpg', artists: ['A'], album: 'Alb', previewUrl: null, ...o });
test('Spotify search: validates hosts and never assumes a preview exists', async () => {
  const items = [sp({ id: '1' }), sp({ id: '2', previewUrl: 'https://p.scdn.co/mp3-preview/abc' }), sp({ id: '3', url: 'https://evil.example/track/3' }), sp({ id: '4', url: 'javascript:alert(1)' }),
    sp({ id: '5', previewUrl: 'https://evil.example/a.mp3', image: 'http://i.scdn.co/insecure.jpg' }), { id: '6' }, null];
  const { M, fetch } = withProxy([[/^\/spotify\/search$/, () => json({ type: 'track', items })]]);
  const out = await M.spotify.search('track', 'matrix soundtrack', 5);
  assert.deepEqual(plain(out.map((x) => x.id)), ['1', '2', '5']);
  assert.equal(out[0].previewUrl, null); assert.match(out[1].previewUrl, /scdn\.co/);
  assert.equal(out[2].previewUrl, null, 'preview from a non-Spotify host dropped'); assert.equal(out[2].image, '', 'insecure image dropped');
  assert.deepEqual([...qs(fetch.calls.find((c) => /spotify/.test(c.url)).url).entries()].sort(), [['limit', '5'], ['q', 'matrix soundtrack'], ['type', 'track']]);
  await assert.rejects(M.spotify.search('artist', 'x'), (e) => e.kind === 'malformed');
});

test('Spotify search: server errors, rate limits and malformed answers are typed errors', async () => {
  for (const [h, kind] of [[() => json({ error: 'x' }, 502), 'http'], [() => json({}, 429, { 'Retry-After': '9' }), 'ratelimit'], [() => json({ nope: 1 }), 'malformed']]) {
    const { M } = withProxy([[/^\/spotify\/search$/, h]]);
    await assert.rejects(M.spotify.search('album', 'x'), (e) => e.kind === kind, kind);
  }
  const off = withProxy([], { tmdb: true, omdb: false, spotify: false, reddit: true });
  await assert.rejects(off.M.spotify.search('album', 'x'), (e) => e.kind === 'config');
});

test('Reddit: only reddit.com post links are accepted and the communities are fixed', async () => {
  const posts = [{ id: 'a', title: 'Good', subreddit: 'movies', author: 'u', score: 5, comments: 2, created: 1, url: 'https://www.reddit.com/r/movies/comments/a/x/' },
    { id: 'b', title: 'Bad host', url: 'https://evil.example/r/movies/comments/b/' }, { id: 'c', title: 'JS', url: 'javascript:alert(1)' }, { id: 'd', title: 'Not a post', url: 'https://www.reddit.com/user/x' }, { id: 'e', url: 'https://www.reddit.com/r/a/comments/e/' }, null];
  const { M, fetch } = withProxy([[/^\/reddit\/(hot|search)$/, () => json({ posts })]]);
  assert.deepEqual(plain((await M.reddit.hot('movies', 5)).map((p) => p.id)), ['a']);
  assert.deepEqual(plain((await M.reddit.search('dune')).map((p) => p.id)), ['a']);
  await assert.rejects(M.reddit.hot('news'), (e) => e.kind === 'malformed');
  await assert.rejects(M.reddit.search(''), (e) => e.kind === 'malformed');
  assert.equal(fetch.calls.filter((c) => /reddit/.test(c.url)).length, 2);
  const bad = withProxy([[/^\/reddit\/hot$/, () => json({ nope: 1 })]]);
  await assert.rejects(bad.M.reddit.hot('movies'), (e) => e.kind === 'malformed');
});

// ---- TVmaze -----------------------------------------------------------------------------------------------------
const show = (id, o = {}) => ({ id, name: 'Show ' + id, url: 'https://www.tvmaze.com/shows/' + id, image: { medium: 'http://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg' }, genres: ['Drama'], rating: { average: 8.1 }, status: 'Running', network: { name: 'HBO' }, externals: { imdb: 'tt0944947' }, summary: '<p>Plot <b>text</b></p>', ...o });
const ep = (id, o = {}) => ({ id, name: 'Ep ' + id, season: 1, number: id, airdate: '2024-05-06', airstamp: '2024-05-06T21:00:00+00:00', runtime: 60, url: 'https://www.tvmaze.com/episodes/' + id, ...o });
function tvmaze(handler) { const fetch = stubFetch(handler); return { ...loadMovees({ fetch }), fetch }; }

test('TVmaze schedule: validates input, normalises both schedule shapes and upgrades image URLs', async () => {
  const { M, fetch } = tvmaze((url) => {
    const u = new URL(url);
    if (u.pathname === '/schedule') return json([{ ...ep(1), show: show(10) }, { ...ep(2), show: null }, { id: 'bad' }, null]);
    if (u.pathname === '/schedule/web') return json([{ ...ep(3), _embedded: { show: show(11, { network: null, webChannel: { name: 'Netflix' } }) } }]);
    return json({}, 404);
  });
  const a = await M.tvmaze.schedule('country', '2024-05-06', 'US');
  assert.equal(a.length, 2); assert.equal(a[0].show.channel, 'HBO'); assert.equal(a[0].show.image, 'https://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg');
  assert.equal(a[0].show.summary, 'Plot text'); assert.equal(a[1].show, null);
  const w = await M.tvmaze.schedule('web', '2024-05-06');
  assert.equal(w[0].show.channel, 'Netflix');
  assert.equal(fetch.calls[0].url, 'https://api.tvmaze.com/schedule?country=US&date=2024-05-06');
  assert.equal(fetch.calls[1].url, 'https://api.tvmaze.com/schedule/web?date=2024-05-06');
  for (const args of [['country', '2024-5-6', 'US'], ['country', 'today', 'US'], ['country', '2024-05-06', 'usa'], ['country', '2024-05-06', ''], ['web', '../x']]) {
    await assert.rejects(M.tvmaze.schedule(...args), (e) => e.kind === 'malformed', JSON.stringify(args));
  }
  assert.equal(fetch.calls.length, 2, 'invalid input never reaches the network');
});

test('TVmaze: show with cast, episodes, people search and IMDb lookup', async () => {
  const { M } = tvmaze((url) => {
    const u = new URL(url);
    if (u.pathname === '/shows/1') return json({ ...show(1), _embedded: { cast: [{ person: { name: 'Actor' }, character: { name: 'Role' } }, { person: null }] } });
    if (u.pathname === '/shows/1/episodes') return json([ep(1), ep(2, { season: 2 }), null, { id: 'x' }]);
    if (u.pathname === '/search/people') return json([{ score: 1, person: { id: 5, name: 'Pat', image: { medium: 'https://static.tvmaze.com/p.jpg' }, url: 'https://www.tvmaze.com/people/5' } }, { person: { id: 'x' } }]);
    if (u.pathname === '/search/shows') return json([{ score: 1, show: show(2) }, { show: null }]);
    if (u.pathname === '/lookup/shows') return u.searchParams.get('imdb') === 'tt0944947' ? json(show(1)) : json({}, 404);
    return json({}, 404);
  });
  const s = await M.tvmaze.show(1);
  assert.deepEqual(plain(s.cast), [{ name: 'Actor', character: 'Role' }]);
  assert.equal((await M.tvmaze.episodes(1)).length, 2);
  assert.deepEqual(plain((await M.tvmaze.searchPeople('pat')).map((p) => p.id)), [5]);
  assert.equal((await M.tvmaze.searchShows('got'))[0].id, 2);
  assert.equal((await M.tvmaze.lookupImdb('tt0944947')).id, 1);
  assert.equal(await M.tvmaze.lookupImdb('tt1234567'), null, '404 means "not on TVmaze", not an error');
  for (const bad of [() => M.tvmaze.show(0), () => M.tvmaze.show('1'), () => M.tvmaze.episodes(-1), () => M.tvmaze.lookupImdb('abc'), () => M.tvmaze.searchShows('')]) await assert.rejects(bad(), (e) => e.kind === 'malformed');
});

test('TVmaze: rate limit, server error and malformed JSON are typed errors; foreign images are dropped', async () => {
  for (const [h, kind] of [[() => json({}, 429, { 'Retry-After': '10' }), 'ratelimit'], [() => json({}, 503), 'http'], [() => new Response('<html>', { status: 200 }), 'malformed'], [() => { throw new TypeError('x'); }, 'network']]) {
    const { M } = tvmaze(h);
    await assert.rejects(M.tvmaze.schedule('web', '2024-05-06'), (e) => e.kind === kind, kind);
  }
  const { M } = tvmaze(() => json([{ ...ep(1), show: show(1, { image: { medium: 'https://evil.example/x.jpg' }, url: 'javascript:alert(1)' }) }]));
  const [e] = await M.tvmaze.schedule('web', '2024-05-07');
  assert.equal(e.show.image, ''); assert.equal(e.show.url, '');
});

// ---- TMDB additions -------------------------------------------------------------------------------------------------
const tm = (routes) => {
  const fetch = stubFetch((url) => {
    const u = new URL(url);
    if (/\/genre\//.test(u.pathname)) return json({ genres: [{ id: 28, name: 'Action' }] });
    for (const [re, fn] of routes) if (re.test(u.pathname)) return fn(u);
    return json({}, 404);
  });
  return { ...loadMovees({ config: { tmdb: { apiKey: 'K' } }, fetch }), fetch };
};
const mov = (id, o = {}) => ({ id, title: 'Movie ' + id, overview: 'ov', poster_path: '/p.jpg', genre_ids: [28], vote_average: 7, vote_count: 10, release_date: '2020-01-01', ...o });

test('TMDB trending/all and search/multi type each row by media_type and keep people', async () => {
  const rows = [{ ...mov(1), media_type: 'movie' }, { id: 2, name: 'Show', media_type: 'tv', first_air_date: '2019-02-02', vote_count: 5, vote_average: 8, genre_ids: [28] },
    { id: 3, name: 'Pat Actor', media_type: 'person', profile_path: '/face.jpg', known_for_department: 'Acting', known_for: [{ title: 'A' }, { name: 'B' }, null] }, { id: 4, media_type: 'collection' }, { id: 'x', media_type: 'movie' }];
  const { M, fetch } = tm([[/trending\/all/, () => json({ page: 1, total_pages: 2, total_results: 40, results: rows })], [/search\/multi/, () => json({ page: 1, total_pages: 1, total_results: 3, results: rows })]]);
  const t = await M.tmdb.trending('all');
  assert.deepEqual(plain(t.items.map((i) => i.key)), ['movie-1', 'tv-2', 'person-3']);
  assert.equal(t.items[2].poster, 'https://image.tmdb.org/t/p/w342/face.jpg'); assert.equal(t.items[2].rating, null);
  assert.match(t.items[2].overview, /Acting · Known for A, B/);
  assert.equal(M.model(t.items[2]).type, 'person'); assert.equal(M.detailUrl(t.items[2]), 'person.html?id=3');
  const m = await M.tmdb.multi('pat', 2);
  assert.equal(m.items.length, 3);
  assert.equal(qs(fetch.calls.find((c) => /search\/multi/.test(c.url)).url).get('page'), '2');
  assert.equal(qs(fetch.calls.find((c) => /search\/multi/.test(c.url)).url).get('include_adult'), 'false');
});

test('TMDB popular, top rated and trending person use the documented paths', async () => {
  const { M, fetch } = tm([[/./, () => json({ page: 1, total_pages: 1, total_results: 1, results: [{ ...mov(1), media_type: 'person', name: 'P' }] })]]);
  await M.tmdb.popular('movie'); await M.tmdb.popular('tv', 2); await M.tmdb.topRated(); await M.tmdb.trending('person'); await M.tmdb.trending('movie'); await M.tmdb.trending('tv');
  const paths = fetch.calls.filter((c) => !/genre/.test(c.url)).map((c) => new URL(c.url).pathname);
  assert.deepEqual(paths, ['/3/movie/popular', '/3/tv/popular', '/3/movie/top_rated', '/3/trending/person/week', '/3/trending/movie/week', '/3/trending/tv/week']);
});

test('TMDB discover sends year, network and status filters; search filters by year client-side', async () => {
  const { M, fetch } = tm([[/discover|search/, () => json({ page: 1, total_pages: 1, total_results: 2, results: [mov(1, { release_date: '2020-01-01' }), mov(2, { release_date: '2021-01-01' })] })]]);
  await M.tmdb.list('tv', { year: '2020', network: '213', status: '0' });
  let q = qs(fetch.calls.find((c) => /discover\/tv/.test(c.url)).url);
  assert.equal(q.get('first_air_date_year'), '2020'); assert.equal(q.get('with_networks'), '213'); assert.equal(q.get('with_status'), '0');
  await M.tmdb.list('movie', { year: '1999', network: '213', status: '0' });
  q = qs(fetch.calls.find((c) => /discover\/movie/.test(c.url)).url);
  assert.equal(q.get('primary_release_year'), '1999'); assert.equal(q.has('with_networks'), false, 'TV-only filters are not sent for movies');
  await M.tmdb.list('tv', { year: 'abc', network: 'x', status: '9' });
  q = qs(fetch.calls.filter((c) => /discover\/tv/.test(c.url)).at(-1).url);
  assert.equal(q.has('first_air_date_year') || q.has('with_networks') || q.has('with_status'), false, 'invalid filter values are dropped');
  const s = await M.tmdb.list('movie', { q: 'movie', year: '2021' });
  assert.deepEqual(plain(s.items.map((i) => i.year)), ['2021']);
});

test('TMDB videos: only valid YouTube ids, official trailers first, nothing invented', async () => {
  const { M } = tm([]);
  const v = M.tmdb.videos([
    { site: 'YouTube', key: 'AAAAAAAAAAA', type: 'Clip', name: 'Clip', official: true }, { site: 'YouTube', key: 'BBBBBBBBBBB', type: 'Teaser', name: 'Teaser' },
    { site: 'YouTube', key: 'CCCCCCCCCCC', type: 'Trailer', name: 'Unofficial trailer', official: false }, { site: 'YouTube', key: 'DDDDDDDDDDD', type: 'Trailer', name: 'Official trailer', official: true },
    { site: 'Vimeo', key: 'EEEEEEEEEEE', type: 'Trailer', name: 'Vimeo' }, { site: 'YouTube', key: 'short', type: 'Trailer', name: 'Bad id' }, { site: 'YouTube', key: '"><script>x', type: 'Trailer' }, null]);
  assert.deepEqual(plain(v.map((x) => x.key)), ['DDDDDDDDDDD', 'CCCCCCCCCCC', 'BBBBBBBBBBB', 'AAAAAAAAAAA']);
  assert.deepEqual(plain(M.tmdb.videos(undefined)), []);
});

test('TMDB detail: trailers, IMDb id, cast ids, similar titles filling recommendations', async () => {
  const d = { ...mov(603, { genre_ids: undefined }), genres: [{ id: 28, name: 'Action' }], imdb_id: 'tt0133093', credits: { cast: [{ id: 6384, name: 'Keanu', character: 'Neo' }], crew: [] },
    videos: { results: [{ site: 'YouTube', key: 'DDDDDDDDDDD', type: 'Trailer', name: 'T', official: true }] },
    recommendations: { results: [mov(2)] }, similar: { results: [mov(2), mov(3), { id: 'bad' }] } };
  const { M, fetch } = tm([[/\/movie\/603$/, () => json(d)], [/\/tv\/1396$/, () => json({ id: 1396, name: 'BB', first_air_date: '2008-01-20', external_ids: { imdb_id: 'tt0903747' }, vote_count: 1, vote_average: 9, genres: [] })]]);
  const m = await M.tmdb.detail('movie', 603);
  assert.equal(m.imdbId, 'tt0133093'); assert.equal(m.detail.videos[0].key, 'DDDDDDDDDDD'); assert.equal(m.detail.cast[0].id, 6384);
  assert.deepEqual(plain(m.detail.recommendations.map((x) => x.id)), ['2', '3'], 'deduplicated across recommendations and similar');
  assert.equal(qs(fetch.calls.find((c) => /\/movie\/603/.test(c.url)).url).get('include_video_language'), 'en,null');
  const t = await M.tmdb.detail('tv', 1396);
  assert.equal(t.imdbId, 'tt0903747'); assert.deepEqual(plain(t.detail.videos), []);
});

test('TMDB person: profile, known-for credits by popularity, https IMDb link only', async () => {
  const p = { id: 6384, name: 'Keanu Reeves', biography: 'Bio', birthday: '1964-09-02', place_of_birth: 'Beirut', profile_path: '/k.jpg', known_for_department: 'Acting', external_ids: { imdb_id: 'nm0000206' },
    movie_credits: { cast: [{ ...mov(1), popularity: 5 }, { ...mov(2), popularity: 50 }, { id: 'bad' }] }, tv_credits: { cast: [{ id: 9, name: 'Show', popularity: 20, first_air_date: '2010-01-01', genre_ids: [] }, { ...mov(2), popularity: 99 }] } };
  const { M } = tm([[/\/person\/6384$/, () => json(p)], [/\/person\/1$/, () => json({ id: 1, name: 'Hostile', external_ids: { imdb_id: 'javascript:1' }, profile_path: 'https://evil.example/x' })]]);
  const r = await M.tmdb.person(6384);
  assert.equal(r.imdbUrl, 'https://www.imdb.com/name/nm0000206/'); assert.equal(r.photo, 'https://image.tmdb.org/t/p/w500/k.jpg');
  assert.deepEqual(plain(r.knownFor.map((x) => x.key)), ['tv-2', 'movie-2', 'tv-9', 'movie-1']);
  const h = await M.tmdb.person(1);
  assert.equal(h.imdbUrl, ''); assert.equal(h.photo, ''); assert.deepEqual(plain(h.knownFor), []);
  const { M: M2 } = tm([[/person/, () => json({ nope: 1 })]]);
  await assert.rejects(M2.tmdb.person(5), (e) => e.kind === 'malformed');
});

test('TMDB reviews and explicit watch providers', async () => {
  const { M } = tm([[/\/movie\/1\/reviews/, () => json({ page: 1, total_pages: 2, results: [{ id: 'r1', author: 'Ann', content: '**Great** <b>film</b>\n\nloved it', created_at: '2023-01-02T00:00:00Z', url: 'https://www.themoviedb.org/review/r1', author_details: { rating: 9 } },
    { id: 'r2', author: 'Eve', content: 'x', url: 'https://evil.example/r', author_details: { rating: null } }, { id: 'r3' }, null] })],
    [/watch\/providers/, () => json({ results: { US: { link: 'https://www.themoviedb.org/movie/1/watch', flatrate: [{ provider_name: 'StreamCo' }] }, GB: { link: 'javascript:1', rent: [{ provider_name: 'RentCo' }] } } })]]);
  const r = await M.tmdb.reviews(1);
  assert.equal(r.items.length, 2); assert.equal(r.hasNext, true);
  assert.ok(!/[*<>]/.test(r.items[0].content), r.items[0].content); assert.equal(r.items[0].rating, 9); assert.equal(r.items[0].url, 'https://www.themoviedb.org/review/r1'); assert.equal(r.items[1].url, '', 'foreign review link dropped');
  const us = await M.tmdb.providers('movie', 1, 'US');
  assert.deepEqual(plain(us.groups), [{ label: 'Stream', names: ['StreamCo'] }]);
  assert.equal((await M.tmdb.providers('movie', 1, 'gb')).link, '', 'non-https provider link dropped');
  assert.deepEqual(plain((await M.tmdb.providers('movie', 1, 'FR')).groups), [], 'no data for the region is an empty list, not a guess');
});

test('TMDB trending pages and person social links are validated', async () => {
  const rows = { page: 2, total_pages: 3, total_results: 60, results: [{ id: 7, name: 'P', media_type: 'person', profile_path: '/a.jpg' }] };
  const trendingRe = new RegExp('trending/person');
  const { M, fetch } = tm([[trendingRe, () => json(rows)], [new RegExp('/person/9$'), () => json({ id: 9, name: 'Soc', external_ids: { instagram_id: 'good.handle_1', twitter_id: 'ok_name', imdb_id: 'nm0000001' } })], [new RegExp('/person/10$'), () => json({ id: 10, name: 'Bad', external_ids: { instagram_id: '../evil', twitter_id: 'javascript:alert(1)' } })]]);
  const r = await M.tmdb.trending('person', 2);
  assert.equal(r.hasNext, true); assert.equal(r.items[0].key, 'person-7');
  assert.equal(qs(fetch.calls.find((c) => c.url.includes('trending/person')).url).get('page'), '2');
  await M.tmdb.trending('person', 99999);
  assert.equal(qs(fetch.calls.filter((c) => c.url.includes('trending/person')).at(-1).url).get('page'), '500', 'page clamped to TMDB maximum');
  const s = await M.tmdb.person(9);
  assert.deepEqual(plain(s.social.map((x) => x.url)), ['https://www.instagram.com/good.handle_1/', 'https://twitter.com/ok_name']);
  assert.deepEqual(plain((await M.tmdb.person(10)).social), [], 'hostile handles produce no links');
});

test('OMDb enrich: a title lookup must return the same title, an id lookup the same IMDb id; extra fields pass through', async () => {
  const body = { title: 'The Matrix', imdbId: 'tt0133093', imdbRating: '8.7', director: 'D', actors: 'A, B', genre: 'Action', runtime: '136 min', rated: 'R', country: 'US', language: 'English', ratings: [] };
  const a = withProxy([[new RegExp('^/omdb$'), () => json(body)]]);
  const hit = await a.M.omdb.enrich({ imdbId: 'tt0133093', title: 'Anything', year: '1999' });
  assert.equal(hit.director, 'D'); assert.equal(hit.actors, 'A, B'); assert.equal(hit.imdbId, 'tt0133093'); assert.equal(hit.runtime, '136 min');
  assert.equal(await a.M.omdb.enrich({ imdbId: 'tt0000001', title: 'X' }), null, 'OMDb answered for a different IMDb id: rejected');
  assert.equal((await a.M.omdb.enrich({ imdbId: '', title: 'The Matrix', year: '1999' })).title, 'The Matrix');
  assert.equal(await a.M.omdb.enrich({ imdbId: '', title: 'The Matrix Reloaded', year: '2003' }), null, 'a different title is rejected, never shown under the wrong page');
});

test('TMDB TV detail exposes the season list with episode counts', async () => {
  const { M } = tm([[new RegExp('/tv/5$'), () => json({ id: 5, name: 'S', number_of_seasons: 2, number_of_episodes: 13, seasons: [{ season_number: 0, name: 'Specials', episode_count: 1 }, { season_number: 1, name: 'Season 1', episode_count: 6, air_date: '2020-01-01' }, { season_number: -1 }, null], vote_count: 1, vote_average: 5, genres: [] })]]);
  const d = (await M.tmdb.detail('tv', 5)).detail;
  assert.deepEqual(plain(d.seasonList.map((x) => [x.number, x.episodes, x.airDate])), [[0, 1, ''], [1, 6, '2020-01-01']]);
});
