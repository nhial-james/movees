# Movees

Movees is a movie and TV streaming and discovery site: search, browse, detail
pages, people profiles, TV schedules, watchlist and history for movies, TV, anime and manga. Static HTML/CSS/vanilla JS,
no framework and no build step required to develop. The Movees design (CSS, components, fonts, images) is kept; the only
CSS change is one additive keyboard-focus rule at the end of `css/movees.css`.

Movees hosts and re-streams **no** video. Its watch page (`watch.html`) plays a title only through a provider's own official embed, and only when
the source is licensed and its availability can be evidenced (today: the Internet Archive's public-domain/openly licensed films, matched by IMDb id),
or when the site owner has explicitly enabled a third-party host and stated the rights they hold (see "Streaming" below). "Where to watch/read" shows the
official links that TMDB (JustWatch) and AniList return, with a notice that a listing is not confirmation of availability. Trailers are YouTube videos listed
by TMDB/AniList and load only when the visitor presses play.

The APIs and endpoints were reconciled against the actual source of the WhichOne project; see [docs/whichone-api-audit.md](docs/whichone-api-audit.md)
for the evidence-based inventory, security findings and the WhichOne-vs-Movees comparison.

## Requirements

| For | You need |
| --- | --- |
| Running the site locally | any static file server (the examples use Python 3) |
| Tests, the API proxy, the production build | Node.js 20.6 or newer (no `npm install`: there are no dependencies) |
| Movie, TV and people data | a free TMDB API key (see below). Anime, manga and TV schedules need nothing |

## Run locally

```bash
cp .env.example .env     # then put your own keys in .env (it is git-ignored); never put real values in .env.example
npm run dev
```

Open http://127.0.0.1:8080/ . `npm run dev` starts the static site on port 8080 **and** the API proxy on port 8787 from your `.env`, wired together: it answers `/js/config.js` with
`tmdb.proxyUrl` pointing at the local proxy, so the files on disk are never edited and no secret reaches the browser. It refuses to start with no credentials, and it never serves `.env`,
`server/` or dotfiles. Without any keys the site still runs as a plain static site (`python -m http.server 8080`): anime, manga, TV schedules and the reviews work; movie/TV pages say they are not connected.
Use a web server; opening files with `file://` blocks the data loading.

## Pages

| Page | Purpose |
| --- | --- |
| `index.html` | Editorial reviews + "Discover more" rows (trending movies/TV, top rated, popular on TV, popular anime/manga) |
| `search.html` | Cross-type search (`?q=batman`, `?type=anime&q=...`) incl. people; empty search shows trending titles and people |
| `browse.html` | Filter by type, genre, minimum rating (+ release year; network and status for TV); sort; "Load more"; state kept in the URL |
| `movies.html`, `tv.html`, `anime.html`, `manga.html` | Category pages (same explorer, type locked) |
| `title.html?type=movie\|tv\|anime\|manga&id=<id>` | Detail page: trailer, details, ratings, cast/characters, where to watch, episodes, soundtrack, user reviews, discussion, similar titles |
| `person.html?id=<tmdb id>` | Actor/creator profile with biography and "known for" |
| `people.html` | Trending people (TMDB), paged |
| `videos.html` | Trailers for trending movies (TMDB videos, played from YouTube on request) |
| `music.html` | Film and TV soundtrack albums, tracks and playlists (Spotify search; needs the proxy) |
| `schedule.html` | TV schedule by day: broadcast by country, or web/streaming (TVmaze) |
| `show.html?id=<tvmaze id>` | TV show details, cast and episodes by season (TVmaze); reached from the schedule, from the TVmaze search on the schedule page, and from TV detail pages |
| `community.html` | Recent Reddit discussion (optional; needs the proxy); the home page also shows a small "Community buzz" row when Reddit answers |
| `review/*.html` | Original editorial reviews (they gain a watchlist button and write to history) |
| `watchlist.html`, `history.html` | Local library, stored in `localStorage` |
| `live.html` | Live events from a licensed feed; says "not available" until one is configured |
| `legal.html` | Sources, attribution, what the service does not do |

## Services and endpoints

| Service | Used for | Credentials | Where it runs |
| --- | --- | --- | --- |
| **TMDB** (`api.themoviedb.org/3`) | trending movie/tv/all/person (week), movie top rated + popular, tv popular, discover movie/tv (genre, rating, year, sort; TV network, status), movie/tv details with `credits,videos,similar` (+ recommendations, providers, external ids), person with `movie_credits,tv_credits,external_ids`, `search/multi`, `watch/providers`, `movie/{id}/reviews`, genre lists | **required**, server side | proxy |
| **OMDb** (`https://www.omdbapi.com/`) | Lookup by IMDb id (`i`) or title (`t`, with `y`), `plot=full`, `r=json`. Shown on movie **and** TV detail pages: IMDb rating and votes, Rotten Tomatoes, Metacritic/Metascore, awards, box office, rated, runtime, genre, director, writer, actors, country, language and the IMDb id. TMDB stays the source for discovery, artwork and the rest; the IMDb id comes from TMDB `external_ids`/`imdb_id`, never from the TMDB id. A title lookup is accepted only if OMDb returns the same title; an id lookup only if it returns the same IMDb id. One request per opened detail page, cached 24 h; nothing on listing pages | optional, server side | proxy |
| **Spotify** (`accounts.spotify.com` token, `api.spotify.com/v1/search`) | soundtrack albums, tracks (with preview only when Spotify provides one), playlists; Client Credentials flow, token cached and refreshed | optional, server side | proxy |
| **TVmaze** (`api.tvmaze.com`) | `/schedule?country&date`, `/schedule/web?date` (schedule page), `/search/shows` and `/search/people` (search on the schedule page), `/shows/{id}?embed=cast` and `/shows/{id}/episodes` (`show.html`), `/lookup/shows?imdb=` (episode list on TV detail pages) | none | browser, directly |
| **Reddit** (`www.reddit.com`, or `oauth.reddit.com` when configured) | `r/{movies,television,entertainment}/hot.json`, `search.json`; community page, home "Community buzz" row and per-title discussion (on request). Public `.json` is tried by default with an honest User-Agent; if Reddit refuses it (HTTP 403 is common for servers), set `REDDIT_CLIENT_ID` + `REDDIT_CLIENT_SECRET` to use Reddit's application-only OAuth instead. No bot-check workaround is attempted | none for public JSON; OAuth credentials optional | proxy (server-side User-Agent and OAuth) |
| **YouTube** | embed `youtube.com/embed/{id}` and thumbnail `img.youtube.com/vi/{id}/hqdefault.jpg` for ids from TMDB/AniList (validated, click to load) | none | browser |
| **Internet Archive + Wikidata** (server side, `/sources`) | Public-domain/openly licensed films: Wikidata `P345 -> P724` lookup, Archive `metadata/<id>`, official `archive.org/embed/<id>` player | none | proxy (lookups); browser iframe (sandboxed) |
| **Playback servers** (ten third-party embed hosts: Vidlink, Vidy, Vidsrc CC, Vidsrc XYZ, EmbedSU, AutoEmbed, MultiEmbed, MoviesAPI Club, SmashyStream, 2Embed) | URL builders for movie and TV (TMDB id, season, episode) with strict validation in `js/movees/playback.js`; **all ten are DISABLED and unverified by default**. See "Playback servers" below | none | browser iframe (sandboxed) |
| **AniList** (GraphQL) | anime and manga lists, details, characters, recommendations, official links, trailers | none | browser |
| Fanart.tv | **not integrated**: no key, and the benefit (logos/disc art) does not justify another dependency | – | – |

Everything optional fails soft: with no proxy, no key, or an unreachable service, the related section stays hidden or says it is
unavailable and the rest of the page works. Nothing is ever filled in with invented ratings, figures or links.

## Configuration

Browser configuration is the public file `js/config.js` (`window.MOVEES_CONFIG`). **Everything in it is readable by every visitor, so
nothing secret may be put there.** Edit it by hand or generate it from environment variables:

```bash
MOVEES_TMDB_PROXY_URL=https://api.example.com node tools/write-config.mjs js/config.js
```

| Setting (config.js) | Environment variable for `write-config` / `build` | Meaning |
| --- | --- | --- |
| `tmdb.proxyUrl` | `MOVEES_TMDB_PROXY_URL` | public URL of the Movees proxy (https, or http for localhost). Serves TMDB, OMDb, Spotify and Reddit |
| `tmdb.region` / `tmdb.language` | `MOVEES_TMDB_REGION` / `MOVEES_TMDB_LANGUAGE` | "where to watch" country (default `US`) and language (`en-US`) |
| `siteUrl` | `MOVEES_SITE_URL` | **your real production origin** (https, no path): enables canonical URLs, `sitemap.xml` and structured data. Left empty, none are written (no domain is ever assumed) |
| `playback.enabled` + `playback.rightsStatement` | `MOVEES_PLAYBACK_PROVIDERS` + `MOVEES_PLAYBACK_RIGHTS_STATEMENT` | provider ids to switch on AND the stated rights basis (20-400 characters). Both are required; see "Playback servers" |
| `live.feedUrl` | `MOVEES_LIVE_FEED_URL` | licensed live-events feed (https) |
| `forms.endpoint` | `MOVEES_FORMS_ENDPOINT` | https endpoint that accepts a form POST (e.g. a Formspree form) |
| `anilist.endpoint` | `MOVEES_ANILIST_ENDPOINT` | default `https://graphql.anilist.co` |

`write-config` refuses http URLs (except localhost), URLs with credentials, query strings or paths where only an origin is expected, and
never writes a key.

### The API proxy (`server/tmdb-proxy.mjs`)

1. Get credentials you control: a TMDB key (https://www.themoviedb.org/settings/api), optionally an OMDb key and Spotify app credentials.
   **If any credential was ever pasted into a document, chat or repository, treat it as exposed and rotate it at the provider; never reuse it.**
2. Put them in `.env` (git-ignored; copy `.env.example`, which lists names only) and start the proxy:

   ```bash
   cp .env.example .env
   node --env-file=.env server/tmdb-proxy.mjs
   ```

   (PowerShell one-off: `$env:TMDB_API_KEY='...'; node server/tmdb-proxy.mjs`.)
3. Set `tmdb.proxyUrl` to `http://127.0.0.1:8787` (local) or your deployed proxy URL.
4. `curl http://127.0.0.1:8787/capabilities` shows which services are configured (booleans only); `/healthz` returns `{"ok":true}`.
5. Verify against the real services: `npm run test:live` with the same variables in the environment.

| Variable | Default | Meaning |
| --- | --- | --- |
| `TMDB_API_KEY` or `TMDB_ACCESS_TOKEN` | – | **secret**; TMDB credential (the token wins if both are set) |
| `OMDB_API_KEY` | – | **secret**, optional |
| `REDDIT_CLIENT_ID` + `REDDIT_CLIENT_SECRET` | – | **secret**, optional: Reddit application-only OAuth (create a "web app" at reddit.com/prefs/apps); `REDDIT_USER_AGENT` (default `web:movees-site:1.0 (community links for a movie site)`; Reddit asks for a unique, honest value that names your site/account) |
| `SPOTIFY_CLIENT_ID` + `SPOTIFY_CLIENT_SECRET` | – | **secret**, optional (both needed); `SPOTIFY_MARKET` (default `US`) |
| `ALLOW_ORIGIN` | `http://127.0.0.1:8080,http://localhost:8080` (dev only) | comma-separated site origins allowed to call the proxy. **Required** when `NODE_ENV=production`; `*` is refused |
| `NODE_ENV` | – | `production` turns on the strict start-up checks |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | use `HOST=0.0.0.0` only inside a container, with TLS in front |
| `RATE_LIMIT` | `120` | requests per client per minute (429 + `Retry-After` beyond it) |
| `TRUST_PROXY` | off | `1` to read the client IP from `X-Forwarded-For` (only behind your own reverse proxy) |
| `LOG` | on | `0` silences the access log (it never contains query strings or credentials) |

What the proxy does: forwards only GET requests to a fixed list of TMDB endpoints and its own `/omdb`, `/spotify/search`, `/reddit/hot`
and `/reddit/search` routes (it never fetches an arbitrary URL); validates every parameter against a strict pattern (a bad value is a
400; unknown parameters, including a client-sent `api_key`, are dropped); always excludes adult content; reshapes OMDb, Spotify and
Reddit answers to a few validated fields (no raw upstream bodies, `N/A` becomes `null`); answers only the allowed origins; caches
successful responses in memory (TMDB genres 24 h, details/trending 1 h, lists/search 10 min, OMDb 24 h, Spotify 1 h, Reddit 10 min);
relays upstream errors and `Retry-After`; 10 s upstream timeout and 2 MB response cap. Spotify tokens are requested server side with
the Client Credentials flow, reused until shortly before they expire, and refreshed once on a 401.

Quick start without a server (**public key**): putting `apiKey` or `accessToken` in `js/config.js` makes TMDB work, but the key is visible
to every visitor, and OMDb/Spotify/Reddit stay off (they need the proxy). `tools/build-dist.mjs` refuses to build with a credential in the config.

### Live feed

Set `live.feedUrl` to a URL returning JSON shaped like `data/live.sample.json`: `events[]` with `title`, `start` (ISO date), `url` (https)
and optional `category`, `thumbnail`, `description`. Invalid events are skipped; the rest are listed by start time with a category
filter. The feed must allow CORS from your site. **Only enable a feed you are licensed to display**; Movees links to the provider's page
and never embeds a player.

### Forms

The newsletter and contact forms of the template need a backend. A static site has none, so they only report success after a 2xx answer
from `forms.endpoint`. Without it they say the form is not connected instead of pretending to send.

## Adding or editing reviews

1. Add the review page under `review/` (copy an existing one), and list it on the relevant `genre/*.html` pages and `reviews.html`.
2. Run `python tools/build_reviews.py` to regenerate `data/reviews.json` (you can also edit that file by hand).
3. Run `python tools/build_site.py` if you add pages or want nav/footer/script snippets applied to them (it only touches site pages, never `tests/`).

## Verification status (what was tested against what)

Last updated 2026-10-31. **"Live" means a request to the real service succeeded and the response was checked.** A service is listed as
verified only for the endpoints actually exercised; passing some endpoints says nothing about the others.

| Service | Live verified (real service) | Not live verified | Fixture / fake-upstream tested only |
| --- | --- | --- | --- |
| **TMDB** (through the Movees proxy; automated in `tests/live/`) | `genre/movie/list`; `discover/movie` (genre, minimum rating, `vote_average` sort, `primary_release_year`, `revenue.desc`); `discover/tv` (`with_networks`, `with_status`, `first_air_date_year`: the calls succeed); `search/movie`; `search/multi`; `trending/tv`, `trending/all`, `trending/person`; `movie/top_rated`, `movie/popular`, `tv/popular`; movie and TV details with `credits,videos,similar,external_ids`; `person/{id}` with `movie_credits,tv_credits,external_ids`; `movie/{id}/watch/providers`; `movie/{id}/reviews`. Re-verified 2026-10-31 with the owner's own key from `.env` (`npm run test:live`: both TMDB tests pass) and in a real browser through `npm run dev` (home rows, movies, TV with network/status filters, movie, TV and person pages, people, trailers page, search incl. people, empty-search trending). Earlier: the real service answered 401 `status_code 7` to a deliberately invalid key through the proxy | `trending/movie`; `tv/{id}/watch/providers`; per-region provider contents; that the network ids in the Browse filter (213, 49, 2739, …) are the networks named; v4 access-token mode; any browser rendering of **real** TMDB data; rate-limit (429) behaviour | Parsing and rendering of every TMDB page, filters, trailers, reviews, person page and the proxy's validation, caching and error relay (offline suite, fake upstream, `e2e-fixture.html`) |
| **Spotify** (through the proxy) | Client-credentials token request; `search` for `track`, `album` and `playlist` (query "inception soundtrack", limit 3, market US): answers parsed, links on `open.spotify.com`. Re-verified 2026-10-31 with the owner's credentials from `.env` (`npm run test:live`), and the music page plus a movie and a TV page rendered real Spotify results in a real browser | Token refresh after expiry and the retry on a 401; preview clips (none of the sampled real tracks had one; the UI says so); rate limits | Token cache/refresh logic, error and rate-limit mapping, music page and per-title music (fake upstream) |
| **AniList** (browser/Node) | Anime and manga lists, search, genres, genre + score + sort filters, page 2, details for anime 1 and manga 30002 (characters, recommendations, official links), unknown id, unreachable endpoint; trailers on three titles and the list/detail/filter pages in a real browser | Rate limiting (429), the adult-content exclusion beyond the query flag | Parsing edge cases (offline suite) |
| **TVmaze** (browser/Node) | Country and web schedule (a past date), show search, show 169 with cast, its episodes, IMDb lookup (hit and unknown id), people search; in a real browser: the schedule page, `show.html` (details, cast, episodes by season, unknown and invalid ids) and the show search on the schedule page | Rate limiting (429) | Parsing edge cases (offline suite) |
| **OMDb** (through the proxy; `tests/live/`) | Lookup by IMDb id (`tt0133093`, and `tt3896198` from the task's example), lookup by title+year, unknown id (404), invalid id (400, rejected before any upstream call), unknown title (404); fields director, actors, genre, runtime, IMDb rating, awards and ratings returned and shaped; no credential in any response or test output. Verified 2026-10-28 with a key supplied for this project, loaded from `.env` | Box-office availability per title; quota/limit behaviour of the real service (the 401 "Request limit reached!" mapping is fixture only); displaying **real** OMDb data on a **real** TMDB title page (no TMDB key was available, so that page was checked against the fake TMDB plus real OMDb only where noted in the release report) | Request shape, every documented error body, title/id cross-checks, display and "OMDb down / no key" behaviour |
| **Reddit** | - (the real service answered HTTP 403 to unauthenticated requests from the test network; no workaround was attempted) | Everything against the real service, including the OAuth path (no Reddit credentials configured) | Response shaping, HTTP 403/429/502 handling, OAuth token and 401-refresh logic, community page, home row hiding itself, per-title discussion. Also checked end to end against the **real** Reddit refusal: community page, home and movie page degrade gracefully |
| **YouTube** | Embed and thumbnail ids from real AniList trailers loaded in a real browser (player iframe created on click; production CSP showed no violation) | Playback itself (embedding is YouTube's, ids from TMDB trailers were fixture only) | Trailer ranking, id validation, click-to-load |
| **Live feed** | – (no licensed feed exists, so nothing real can be tested) | Everything against a real feed | Unset and non-https URLs are ignored without any request (automated, `e2e-fixture.html`); valid, empty, malformed, 404/429/500 and timeout feeds were checked by hand against a throw-away local server (not part of the automated suite) |
| **Streaming (Internet Archive via Wikidata)** | 2026-11-04, real services through the Movees proxy and a real browser: `tt0063350` resolved to `Night.Of.The.Living.Dead_1080p` and was listed `available` with evidence; `tt0133093` reported `unavailable` (no Wikidata link); the watch page created the sandboxed `archive.org/embed/...` iframe and its `load` event fired (slowly on the test network); admin sign-in, wrong-token rejection and the rights-statement rule against the real server; TV episode selection and previous/next with real TMDB episode lists. Report: [docs/streaming-implementation-report.md](docs/streaming-implementation-report.md) | Actual video playback inside the Archive player; the Archive player's own subtitle/quality features; titles beyond the two ids above; Wikidata/Archive rate limits; a browser run under the production CSP | Everything in `tests/streaming.test.mjs` (fake Wikidata/Archive: evidence rules, dark and video-less items, caching, admin validation, auth lock-out, persistence, URL allow-listing, progress storage) |
| **Playback servers** | - | All ten providers: availability, terms, legality and behaviour are **unverified and unchecked** (no request was made to any of them) | URL construction for every provider (movie and TV), input validation, default-off and rights gating, CSP, sandboxed iframe, loading/timeout/"loaded is not success" messaging (iframe request blocked in tests) |

Not deployed: no production host, TLS, DNS or deployed proxy has been tested. Responsive layouts, links, assets, console output and the production
build (`dist/` with its CSP) were checked locally.

## Tests

```bash
npm test            # offline tests (about 8 s): units, proxy routes, build and static integrity
npm run test:live   # live checks: AniList and TVmaze always; Reddit if it answers; TMDB, OMDb, Spotify and the feed only with credentials
npm run check       # JavaScript syntax check of every shipped and tooling file
```

* `tests/*.test.mjs` use **local fixtures and fakes** (documented response shapes, fake upstreams for the proxy). They prove parsing,
  request construction, validation, token handling and error paths, not what the real services return.
* `tests/live/live.test.mjs` calls the real services. Tests that need a credential or URL report `SKIPPED`; a skipped test is not a pass.
  The Reddit test is skipped with a message when Reddit refuses the network.
* `tests/browser/e2e.html` drives the real pages in a browser. Serve the project and open http://127.0.0.1:8080/tests/browser/e2e.html .
  Its anime/manga and schedule steps use the **live AniList and TVmaze APIs**. It expects an unconfigured `js/config.js` (no proxy).
* `tests/browser/e2e-fixture.html` is the **fixture** browser suite for the optional services: run `node tests/fixtures/serve.mjs` (fake upstream with invented data +
  the real proxy + a static server that overrides only `config.js`) and open http://127.0.0.1:8085/tests/browser/e2e-fixture.html . It covers movie/TV/person/people/videos/music pages,
  OMDb and Reddit outages, TV filters, watchlist/history with API titles and an invalid live-feed URL. It uses no real service and no real credential.
* Keyboard focus, the production headers and visual comparison are manual checks; see the release report for what was run.

## Streaming (watch page, provider manager, admin)

| Piece | Where |
| --- | --- |
| Watch page: player, source selector, season/episode list, previous/next, mark as watched, recommendations | `watch.html`, `js/movees/watch.js` |
| Browser-side source loader (validates every embed URL, applies the owner's second key for third-party hosts) | `js/movees/sources.js` |
| Provider registry, availability checks, admin-editable config, credentials, diagnostics | `server/providers.mjs` |
| Routes `GET /providers`, `GET /sources`, `GET /admin/providers`, `PUT /admin/providers/<id>` | `server/tmdb-proxy.mjs` |
| Administration dashboard | `admin.html`, `js/movees/admin.js` |
| Continue watching / watch progress (localStorage, `movees.progress`) | `js/movees/store.js`, History page and home row |

**How a source is found.** The page sends the TMDB id (and IMDb id when known, the TMDB runtime, and for TV the season and episode) to `/sources`; titles are never matched by name. Wikidata is asked for the Internet Archive items (P724) and
Wikimedia Commons film files (P10) linked to that IMDb or TMDB id (P345 / P4947). Each candidate is then **verified before it is offered**:
* *Internet Archive:* the item must carry a public-domain or Creative Commons (no NC) `licenseurl`, be a public video with an MP4/WebM/Ogg file, and be at least half the TMDB runtime long (clips and trailers are refused). Many Archive uploads of copyrighted films have no licence statement; those are refused with that reason. The licence is the uploader's statement on the Archive; Movees records and shows it but cannot independently confirm it.
* *Wikimedia Commons:* the file must show a free licence (public domain or CC without NC) and a full-length duration; Commons accepts only freely licensed media. Several quality levels (240p to 1080p) are offered.
* *Movees library (owner):* files you added in `admin.html` with a rights statement each, by TMDB id and, for TV, season and episode. The file hosts must be listed in `MEDIA_ORIGINS` (and `MOVEES_MEDIA_ORIGINS` at build for the CSP).
Verified sources play in Movees' own `<video>` player. Results are cached (24 h Wikidata, 6 h Archive/Commons items, 5 min the answer); a failed check is never cached and shows as "Provider temporarily unavailable" with a retry. Card rows ask `/availability` once per row (one Wikidata query, then the few candidates are verified), so **Watch now appears on a card only for titles with a verified source.**

**Providers.** `wikimedia-commons`, `internet-archive` (licensed, movies only) and `owner-library` (movies and TV) can really play. The ten third-party hosts (disabled, unverified) keep their adapters and need your rights statement. PlayIMDb / IMDb.su and any host whose terms and URL scheme could not
be verified have **no adapter on purpose**: a guessed URL would be an invention. To add a provider, add an entry to `REGISTRY` in `server/providers.mjs` (id, name, origin, content types, id types, capabilities, verification), resolve it in `sources()` (return evidence, `media` and licence), allow its media host in `js/movees/sources.js` (`mediaOk`) and the CSP `media-src` in `tools/build-dist.mjs`, and add tests. Only providers with verifiable rights and evidence should be `licensed`.

**One switch for a third-party host.** Activation is a single server-side setting in `admin.html`: enable the host and enter the rights statement (the licence or permission you hold, 20 to 400 characters; the server refuses to enable it without one, and the statement is shown next to the player). The old `playback.enabled` entries in `js/config.js` are no longer needed. The fixed, code-reviewed embed origins of all registry hosts are in the production CSP `frame-src`, but a host that is not enabled is never put in an iframe. An administrator cannot add a new embed origin from the dashboard, by design.

**Provider states shown in the dashboard.** *Active* means enabled **and** a real health check passed in the last 24 hours (the check resolves a known title through the same code and range-requests the video bytes); *Enabled, not yet checked* means integrated but unproven; *Failing* means the last check failed; *Pending authorization* (a URL builder exists, no rights statement yet); *No verified integration* (PlayIMDb / IMDb.su: no documentation, URL scheme or terms found on 2026-11-04, so no URL is guessed and it cannot be enabled); *Needs configuration* (owner library without `MEDIA_ORIGINS`); *Disabled*. Each entry lists authorization, movie and TV support, the last successful check and the last error, and non-third-party providers have a **Run health check** button. Third-party hosts are never contacted by Movees, so they can never be "Active".

**Homepage.** Streaming first: hero with Browse movies / Browse TV shows, search, Continue watching, Recently watched, Recommended (TMDB recommendations for the movie and TV show you opened last), Featured/Popular/Latest/Top-rated movies, Featured/Popular/New TV shows, and Browse by genre. Movie and TV cards have a Watch now button. The template's editorial hero, editorial review list and the Reviews/Genres links were removed from the main navigation; the review pages themselves still exist.

**Admin.** Set `ADMIN_TOKEN` (24+ random characters) in the server's environment; without it `/admin/*` answers 404 and `admin.html` says so. Open `admin.html`, enter the token (kept in page memory only).
You can enable/disable, set priority (lower first), default source, display name, logo (https URL or `images/` file), content types, rights statement, and a write-only credential. Settings are stored in
`PROVIDERS_FILE` (default `server/data/providers.json`, git-ignored, written with mode 0600); credentials are never returned by any endpoint. Ten failed token attempts lock an address out for ten minutes.

**What the player can and cannot do.** Sources marked "Plays in the Movees player" use a real `<video>` element: play/pause, seek, volume, fullscreen, playback speed, quality levels (Commons), resume at the saved position (also after reload and when switching source or quality), "Playing" confirmation only after the browser reports it is playing, error messages by cause with retry, previous/next episode, and optional autoplay of the next episode. Space, arrow keys, M, F, N and P work. Iframe sources (Archive embed fallback, third-party hosts) are cross-origin: Movees cannot see their position, subtitles, audio, quality or speed, and offers only what it can really do for them. No subtitle or audio-track menus exist: none of the current sources supplies tracks.

`node tools/check-playback.mjs movie <tmdb ids>` (also `tv`, `none`) drives a real headless Chrome against a running `npm run dev` and checks actual playback, controls, source switching and resume; results are in [docs/streaming-implementation-report.md](docs/streaming-implementation-report.md).

## Playback servers (disabled by default)

`js/movees/playback.js` defines ten third-party embed servers (Vidlink, Vidy, Vidsrc CC, Vidsrc XYZ, EmbedSU, AutoEmbed, MultiEmbed, MoviesAPI Club,
SmashyStream, 2Embed) with separate movie and TV URL builders. **Movees has not verified that any of them is licensed, available, or safe to use, and these
hosts are widely used for unlicensed streams. Every provider ships disabled ("unverified") and no request is ever made to one by the tests or the build.**

* Nothing renders unless the site owner lists provider ids in `playback.enabled` **and** writes a `playback.rightsStatement` (20 to 400 characters) naming the
  licence or permission under which each may be used for the titles shown. Without both, playback stays off (the page keeps the TMDB/JustWatch availability
  listing and official links as the legal alternative). Environment form: `MOVEES_PLAYBACK_PROVIDERS=vidlink,vidy` and `MOVEES_PLAYBACK_RIGHTS_STATEMENT="..."`.
* The production Content-Security-Policy allows only the origins of the providers you enabled; with none enabled, no playback host appears in it.
  The build refuses unknown provider ids or an enabled list without a statement.
* Inputs are validated before any URL is built (TMDB id 1 to 999,999,999; season 0 to 99; episode 1 to 9999); a built URL must still be https on the provider's
  own origin. TV playback uses the TMDB id with the chosen season and episode (season/episode counts come from TMDB).
* The player is a sandboxed iframe (scripts, same-origin, presentation and forms only: no popups, no top-level navigation), `referrerpolicy="no-referrer"`, loaded
  only after the visitor chooses a server and presses "Load player". There is a loading state, a 15-second no-response error with Retry, and no automatic failover.
  A loaded page is reported only as "the provider's page loaded; that does not confirm the title plays". The owner's rights statement is displayed beside the player.
* Not implemented, by design: scraping, proxying, downloading or re-hosting any stream, bypassing DRM, anti-bot or region controls.

## Deploy

Nothing is deployed or changed outside this folder by these tools.

```bash
npm run build       # writes dist/ (the only folder to publish)
npm run preview     # serves dist/ on http://127.0.0.1:8081 with the production headers
```

`npm run build` copies only what visitors need (pages, `css/`, `fonts/`, `images/`, `js/`, `data/reviews.json`, `robots.txt`), leaves
out `tools/`, `server/`, `tests/`, `deploy/`, this README, `.env*`, package files and `data/live.sample.json`, writes `dist/_headers`, and
**fails** if it finds a credential or test-fixture reference. Set the `MOVEES_*` variables when building to generate the production config:

```bash
MOVEES_TMDB_PROXY_URL=https://api.your-domain MOVEES_SITE_URL=https://your-domain npm run build
```

With `MOVEES_SITE_URL` the build also adds canonical and `og:url` tags, WebSite structured data (with a site-search action),
`noindex` on private/error pages, `sitemap.xml`, and a `Sitemap:` line in `robots.txt`. Detail pages (`title.html`, `person.html`) set their own
canonical URL, title, description and Movie/TVSeries/Person structured data at runtime from the same origin.

Pre-deploy checklist:

1. Host `dist/` on any static host over **HTTPS** (Netlify and Cloudflare Pages read `dist/_headers`; for nginx see `deploy/nginx.conf.example`).
   The headers set a Content-Security-Policy (script hashes computed per build; `connect-src` limited to the site, AniList, TVmaze and your
   proxy/feed/forms origins; `frame-src` YouTube, Vimeo/Embedly for the template's review trailers; `media-src` Spotify previews), HSTS, `nosniff`,
   a referrer policy, a permissions policy and `frame-ancestors 'none'`, plus cache lifetimes.
2. Deploy the proxy (`deploy/tmdb-proxy.service.example`) on Node 20.6+, behind TLS, with credentials in its environment,
   `NODE_ENV=production`, `ALLOW_ORIGIN=https://your-site`, and `TRUST_PROXY=1` if a reverse proxy sits in front.
3. Rebuild with `MOVEES_TMDB_PROXY_URL` and `MOVEES_SITE_URL` (the CSP then allows exactly the proxy origin).
4. Run `npm run test:live` with the credentials once, then open the deployed site and check a movie, a TV show and an anime page.
5. Replace template placeholders (see Known limitations) and have the legal, privacy, cookie and terms pages reviewed for your jurisdiction;
   none of them states real business details.
6. Review each provider's terms for your use (TMDB attribution and commercial-use rules, Spotify developer terms, OMDb plan limits, Reddit API terms,
   TVmaze CC BY-SA attribution, YouTube embed policies). Attribution is shown on the relevant pages and in `legal.html`.

## Security model

* API and storage data is untrusted: DOM nodes are built with `textContent` (no `innerHTML`, `eval`, `document.write`; a test enforces it), URLs are
  limited to http(s)/relative and reject control characters and backslashes, external links get `rel="noopener noreferrer"`, TMDB image paths must be
  plain paths, provider, Spotify and Reddit links must be https on the expected hosts, YouTube ids must match `[A-Za-z0-9_-]{11}`, structured data is written
  as text, stored library entries are re-validated on every read.
* Secrets (TMDB, OMDb, Spotify) exist only in the proxy's environment. The proxy never echoes them (tests assert this for each service), never logs
  them or query strings, and the build and test suite fail if a key-shaped value appears in shipped files.
* Network failures, timeouts (12 s, including a stalled body), 401/403/404/429, malformed JSON and bad URL parameters each produce an explanatory
  message with a retry where it helps.

## Dummy and placeholder data

No production code contains mock titles, fake lists, random values or fixture fallbacks: failed requests show an explicit error with a retry, unconfigured services say so, and optional sections
stay hidden. Fixtures exist only under `tests/` (fake upstream, fixture server) and are excluded from `dist/`; a test fails the build if a fixture reference appears there.
Remaining placeholder content, all in the template and not generated by Movees: the six editorial review pages, author and genre pages and `style-guide.html` still contain the template's
placeholder text (8 pages with Latin filler) which you must replace with your own writing; the shared newsletter call-to-action sentence was replaced with a plain one. The "no image" poster
(`images/..._Placeholder Image.png`) is a design asset used when a real poster is missing. `data/live.sample.json` documents a feed format and is not shipped.

## Credential security and rotation

Audited 2026-10-28 (values were never printed; checks used counts and masked output):

* `.env`, `.env.*` (except `.env.example`), `*.pem`, `*.key` and `dist/` are in `.gitignore`. This project is **not currently a Git repository**, so there is no history
  to leak; run `git init` only after confirming `.gitignore` is in place, and check `git status` shows no `.env` before the first commit.
* `.env.example` contains variable names only: every credential variable is empty and the rest are harmless defaults.
* TMDB, OMDb and Spotify credentials are read only by `server/tmdb-proxy.mjs` (and the live tests, from the environment). No browser file, `js/config.js`, HTML page or
  generated `dist/` bundle contains or reads them; `tools/build-dist.mjs` and `tests/site.test.mjs` fail on key-shaped strings, and `write-config` refuses to emit a key.
* None of the values found in the separate WhichOne project exists anywhere in this project (checked by value, file counts only).
* WhichOne's TMDB key and Spotify client secret are hardcoded in that project's source and git history. **They should be treated as exposed: rotate them at TMDB and
  Spotify and issue new credentials for Movees.** Rotating them, or editing the WhichOne project, was not done and needs your approval. (If the keys now in this project's `.env` are
  those same values, the same advice applies to them.)
* **Incident, 2026-10-31:** real TMDB and Spotify values were found pasted into `.env.example` (the shared template) together with a `NEXT_PUBLIC_TMDB_API_KEY` entry. They were moved into the
  git-ignored `.env`, the public-variable entry was dropped (Movees never uses `NEXT_PUBLIC_*`), and `.env.example` was restored to names and placeholders; a test now fails if that file holds a real
  value. This folder is not a git repository, so nothing was committed. If `.env.example` was copied, emailed or synced anywhere while it held the values, rotate those credentials.
* Live test runs read credentials from the environment (`node --env-file=.env --test tests/live/live.test.mjs`) and print nothing secret; output was scrubbed and checked for the values.

## Known limitations

* **Not live verified: Reddit, the live feed and the playback servers** (see the verification table). Reddit refused unauthenticated requests (HTTP 403) from the test
  network and no workaround was attempted; its OAuth alternative (`REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET`, application-only client credentials) is implemented and
  fixture-tested but **not configured**, so it has never run against the real service. No licensed live feed exists. No playback server has been contacted.
* **OMDb is live verified** through the proxy (lookups by id and by title, errors, validation). Limits: free keys have a daily quota (the proxy reports a spent quota as HTTP 429);
  fields OMDb reports as `N/A` are omitted, never filled in; OMDb data is shown only on detail pages, never on listing cards.
* **TMDB and Spotify are live verified** (see the table) for the endpoints listed; what is not covered: `trending/movie`, per-region provider contents, the meaning of the Browse network ids, v4 token mode and rate limits.
* **The sitemap lists static pages only, not title or person pages.** `title.html?type=…&id=…` and `person.html?id=…` are rendered by JavaScript and have no
  static file per title. Practical options: (a) accept it: search engines can still discover titles through internal links and canonical tags; (b) add a build step
  that reads trending/popular/top-rated ids from TMDB with the **server-side** key and appends `title.html?type=…&id=…` URLs to `sitemap.xml`
  (keep it to a few hundred URLs and regenerate daily); (c) pre-render the top titles to static HTML. Option (b) is the smallest change and is not implemented yet.
* The TV network ids in the Browse filter (Netflix 213, HBO 49, Disney+ 2739, Prime Video 1024, Apple TV+ 2552, Hulu 453, BBC One 4, NBC 6, CBS 16, ABC 2)
  come from TMDB's public network pages and are untested against the live API.
* Spotify previews exist only for some tracks (often none for newer apps); the UI shows an "open on Spotify" link instead. Spotify results are search
  matches, not confirmed official soundtracks. OMDb returns `N/A` for missing values, which are simply not shown.
* TMDB search cannot be sorted, and its genre/rating/year filters apply only to the fetched page. `search/multi` is used for the People section only.
* AniList's `Retry-After` may not be readable from the browser; the message then says "about 60 seconds". TVmaze allows 20 calls per 10 s per IP.
* Watchlist and history are per browser (`localStorage`); there are no accounts or sync. People pages are not saved to the watchlist.
* There is no live provider; `live.html` lists nothing until you connect a feed you are licensed to show.
* Template leftovers to replace: placeholder review text and Lorem ipsum, the template's privacy/terms/cookies pages, the review pages' Vimeo
  trailer lightboxes (confirm you may show them), and the footer credits. Two template PNGs are 1.5-2.1 MB.
* Not done on purpose: unauthorised streaming embeds, a manga reader, scraping, and copying any other site's branding or domain.

## Code layout

- `js/config.js` – settings (public).
- `js/movees/core.js` – helpers, safe DOM builder, validated fetch, request cache, content model.
- `js/movees/api.js` – proxied optional services: capabilities, OMDb, Spotify, Reddit. `tvmaze.js` – TVmaze client.
- `js/movees/store.js` – watchlist/history with validation and migration of the first version's data.
- `js/movees/reviews.js`, `tmdb.js`, `anilist.js` – data sources, each normalised to the same content model.
- `js/movees/ui.js` – cards, event cards, YouTube click-to-load player, loading/empty/error panels (the template's own classes).
- `js/movees/detail.js` – title and person pages, SEO helper. `extras.js` – schedule and community. `pages.js` – explorer, library, home, live.
- `js/form-handling.js` – template forms (honest success/failure).
- `server/tmdb-proxy.mjs` – the API proxy. `tools/` – generators, build, config writer, preview, syntax check.
- `tests/` – offline, live and browser tests. `deploy/` – example nginx and systemd files (not shipped in `dist/`).
