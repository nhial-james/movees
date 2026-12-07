// TEST-ONLY fake upstream for TMDB, OMDb, Spotify and Reddit (documented shapes, invented data).
// Proves Movees' handling of responses; it says nothing about what the real services return.
// Control: GET /_mode?reddit=403|ok&omdb=off|ok  (and /_mode?reset=1) to simulate outages.
import http from 'node:http';
const mv = (id, t, v, g = [28]) => ({ id, title: t, overview: 'Fixture overview for ' + t, poster_path: '/p' + id + '.jpg', backdrop_path: '/b' + id + '.jpg', genre_ids: g, vote_average: v, vote_count: 900, release_date: '2020-05-0' + (id % 9 + 1), popularity: 100 - id });
const tv = (id, t, v) => ({ id, name: t, overview: 'Fixture overview for ' + t, poster_path: '/t' + id + '.jpg', genre_ids: [18], vote_average: v, vote_count: 900, first_air_date: '2019-02-0' + (id % 9 + 1), popularity: 90 - id });
const person = (id, n) => ({ id, name: n, profile_path: '/f' + id + '.jpg', known_for_department: 'Acting', known_for: [{ title: 'Fixture Movie One' }] });
const MOVIES = [mv(1, 'Fixture Movie One', 8.1), mv(2, 'Fixture Movie Two', 6.4), mv(603, 'The Matrix Fixture', 8.7)];
const TVS = [tv(1396, 'Fixture Drama', 9.0), tv(2, 'Fixture Comedy', 7.2)];
const list = (r) => ({ page: 1, total_pages: 2, total_results: r.length * 2, results: r });
const J = (res, o, code = 200) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
let tokens = 0;
const mode = { reddit: 'ok', omdb: 'ok' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const p = u.pathname; const q = u.searchParams;
  if (p === '/_stats') return J(res, { tokens });
  if (p === '/_mode') { if (q.get('reset')) { mode.reddit = 'ok'; mode.omdb = 'ok'; } if (q.get('reddit')) mode.reddit = q.get('reddit'); if (q.get('omdb')) mode.omdb = q.get('omdb'); return J(res, mode); }
  if (/^\/3\/genre\/(movie|tv)\/list$/.test(p)) return J(res, { genres: [{ id: 28, name: 'Action' }, { id: 18, name: 'Drama' }] });
  if (/^\/3\/discover\/movie$/.test(p) || /^\/3\/movie\/(top_rated|popular)$/.test(p)) return J(res, list(MOVIES));
  if (/^\/3\/discover\/tv$/.test(p) || /^\/3\/tv\/popular$/.test(p)) return J(res, list(TVS));
  if (/^\/3\/trending\/movie\/week$/.test(p)) return J(res, list(MOVIES));
  if (/^\/3\/trending\/tv\/week$/.test(p)) return J(res, list(TVS));
  if (/^\/3\/trending\/person\/week$/.test(p)) return J(res, list([person(6384, 'Fixture Actor'), person(2, 'Fixture Director')]));
  if (/^\/3\/trending\/all\/week$/.test(p)) return J(res, list([{ ...MOVIES[0], media_type: 'movie' }, { ...TVS[0], media_type: 'tv' }, { ...person(6384, 'Fixture Actor'), media_type: 'person' }]));
  if (/^\/3\/search\/multi$/.test(p)) return J(res, list([{ ...MOVIES[2], media_type: 'movie' }, { ...person(6384, 'Matrix Fixture Actor'), media_type: 'person' }]));
  if (/^\/3\/search\/movie$/.test(p)) return J(res, list(MOVIES.filter((m) => m.title.toLowerCase().includes((q.get('query') || '').toLowerCase()))));
  if (/^\/3\/search\/tv$/.test(p)) return J(res, list(TVS.filter((m) => m.name.toLowerCase().includes((q.get('query') || '').toLowerCase()))));
  if (p === '/3/movie/603') return J(res, { ...MOVIES[2], genre_ids: undefined, genres: [{ id: 28, name: 'Action' }], tagline: 'Fixture tagline', runtime: 136, status: 'Released', original_language: 'en', homepage: 'https://example.com/official', imdb_id: 'tt0133093',
    credits: { cast: [{ id: 6384, name: 'Fixture Actor', character: 'Neo' }], crew: [{ job: 'Director', name: 'Fixture Director' }] },
    videos: { results: [{ site: 'YouTube', key: 'AAAAAAAAAAA', type: 'Trailer', name: 'Official Trailer', official: true }, { site: 'YouTube', key: 'BBBBBBBBBBB', type: 'Teaser', name: 'Teaser' }] },
    similar: { results: [MOVIES[0], MOVIES[1]] }, recommendations: { results: [MOVIES[1]] },
    'watch/providers': { results: { US: { link: 'https://www.themoviedb.org/movie/603/watch?locale=US', flatrate: [{ provider_name: 'Fixture Stream' }] } } }, external_ids: { imdb_id: 'tt0133093' } });
  if (p === '/3/movie/1') return J(res, { ...MOVIES[0], genre_ids: undefined, genres: [], credits: { cast: [], crew: [] }, videos: { results: [] }, similar: { results: [] }, recommendations: { results: [] }, 'watch/providers': { results: {} } });
  if (p === '/3/tv/1396') return J(res, { ...TVS[0], genre_ids: undefined, genres: [{ id: 18, name: 'Drama' }], created_by: [{ name: 'Fixture Creator' }], number_of_seasons: 2, number_of_episodes: 5, seasons: [{ season_number: 0, name: 'Specials', episode_count: 1 }, { season_number: 1, name: 'Season 1', episode_count: 3, air_date: '2019-02-01' }, { season_number: 2, name: 'Season 2', episode_count: 2, air_date: '2020-02-01' }], status: 'Ended', original_language: 'en',
    credits: { cast: [{ id: 6384, name: 'Fixture Actor', character: 'Walter' }] }, videos: { results: [] }, similar: { results: [TVS[1]] }, recommendations: { results: [] }, 'watch/providers': { results: {} }, external_ids: { imdb_id: 'tt0903747' } });
  if (p.startsWith('/3/') && p.endsWith('/watch/providers')) return J(res, { id: 1, results: { US: { link: 'https://www.themoviedb.org/x/watch?locale=US', flatrate: [{ provider_name: 'Fixture US Stream' }] }, GB: { link: 'https://www.themoviedb.org/x/watch?locale=GB', rent: [{ provider_name: 'Fixture GB Rent' }] } } });
  if (p === '/3/movie/603/reviews') return J(res, { page: 1, total_pages: 1, results: [{ id: 'r1', author: 'Fixture Reviewer', content: 'A **great** fixture <script>window.__xss=9</script> review.', created_at: '2023-01-02T00:00:00Z', url: 'https://www.themoviedb.org/review/r1', author_details: { rating: 9 } }] });
  if (p === '/3/person/6384') return J(res, { ...person(6384, 'Fixture Actor'), biography: 'Fixture biography paragraph one.\n\nParagraph two.', birthday: '1964-09-02', place_of_birth: 'Fixtureville', external_ids: { imdb_id: 'nm0000206', instagram_id: 'fixture.actor', twitter_id: 'fixture_actor' },
    movie_credits: { cast: [MOVIES[0], MOVIES[2]] }, tv_credits: { cast: [TVS[0]] } });
  if (/^\/3\//.test(p)) return J(res, { status_code: 34, status_message: 'not found' }, 404);
  if (p === '/omdb/' && mode.omdb === 'off') return J(res, { Response: 'False', Error: 'Invalid API key!' }, 401);
  if (p === '/omdb/') {
    if (q.get('i') === 'tt0133093' || q.get('t')) return J(res, { Title: 'The Matrix', Year: '1999', imdbID: 'tt0133093', Rated: 'R', Plot: 'p', Awards: 'Won 4 Oscars. 42 wins.', Director: 'Fixture Director', Actors: 'Fixture Actor, Fixture Actress', Genre: 'Action, Sci-Fi', Rated: 'R', Runtime: '136 min', Country: 'Fixtureland', Language: 'English', BoxOffice: 'N/A', imdbRating: '8.7', imdbVotes: '2,000,000', Metascore: '73', Ratings: [{ Source: 'Internet Movie Database', Value: '8.7/10' }, { Source: 'Rotten Tomatoes', Value: '83%' }], Response: 'True' });
    return J(res, { Response: 'False', Error: 'Incorrect IMDb ID.' });
  }
  if (p === '/spotify/token') { tokens++; return J(res, { access_token: 'FAKE' + tokens, expires_in: 3600, token_type: 'Bearer' }); }
  if (p === '/spotify/v1/search') {
    const type = q.get('type');
    if (type === 'track') return J(res, { tracks: { items: [{ id: 't1', name: 'Fixture Track (no preview)', artists: [{ name: 'Fixture Artist' }], album: { name: 'Fixture Album', images: [] }, preview_url: null, external_urls: { spotify: 'https://open.spotify.com/track/t1' } }, { id: 't2', name: 'Fixture Track (preview)', artists: [{ name: 'Fixture Artist' }], album: { name: 'Fixture Album', images: [] }, preview_url: 'https://p.scdn.co/mp3-preview/fixture', external_urls: { spotify: 'https://open.spotify.com/track/t2' } }] } });
    if (type === 'album') return J(res, { albums: { items: [{ id: 'a1', name: 'The Matrix Fixture (Original Soundtrack)', artists: [{ name: 'Fixture Composer' }], release_date: '1999-03-31', images: [], external_urls: { spotify: 'https://open.spotify.com/album/a1' } }] } });
    return J(res, { playlists: { items: [null, { id: 'p1', name: 'Fixture Playlist', owner: { display_name: 'Fixture Owner' }, images: [], external_urls: { spotify: 'https://open.spotify.com/playlist/p1' } }] } });
  }
  if (p.startsWith('/reddit/') && mode.reddit !== 'ok') { res.statusCode = Number(mode.reddit) || 403; return res.end('blocked'); }
  if (/^\/reddit\//.test(p)) return J(res, { data: { children: [{ data: { id: 'rr1', title: 'Fixture community post <img src=x onerror=window.__xss=8>', subreddit: 'movies', author: 'fixture_user', score: 123, num_comments: 45, created_utc: Math.floor(Date.now() / 1000) - 7200, permalink: '/r/movies/comments/rr1/fixture/', over_18: false, stickied: false } }] } });
  res.statusCode = 404; res.end('{}');
});
export function startFakeUpstream(port = 8810) {
  return new Promise((resolve) => { server.listen(port, '127.0.0.1', () => resolve(server)); });
}
if (process.argv[1] && process.argv[1].endsWith('fake-upstream.mjs')) startFakeUpstream().then(() => console.log('fake upstream on 8810'));
