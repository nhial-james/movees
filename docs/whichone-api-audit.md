# WhichOne API audit and Movees comparison

Source audited (read-only): `C:\Users\Nhial\Desktop\Nhial Projects\WhichOne` (Next.js 15 / React 19, 101 files outside `node_modules`, `.next`
and `.git`; no test suite). Method: the `/reverse-engineer-anything` workflow applied to a **source repository** (its own guidance says to use ordinary repository
tools there, and its MCP server is not registered here). Every row below was traced from a page or component, through the client module in `src/lib/`,
to the outgoing request, by reading the code and grepping importers and call sites. Previously supplied configuration notes were **not** relied on.

**No secret value appears in this document.** Credentials are recorded by variable name and by whether a value is set, never by value.
No live request was made with WhichOne's credentials (not authorised). A replay of WhichOne's Reddit request with its own User-Agent was declined by the
safety layer as a bot-check workaround, so WhichOne's Reddit behaviour is **not** verified at runtime.

Legend for *Status*: **Active** = reachable from a page a visitor can open. **Unused** = implemented but nothing imports/calls it. **Dead/Planned** = referenced in comments or config only.

## 1. Internal application routes (WhichOne)

| Route | Method | Parameters | What it does | Callers | Status | Notes |
|---|---|---|---|---|---|---|
| `/api/search` (`src/app/api/search/route.ts`) | GET | `q`, `page` | `searchMulti()` → TMDB `/search/multi`; `Cache-Control: s-maxage=300, stale-while-revalidate=600`; 502 with the upstream error text on failure | `src/app/search/page.tsx:103`, `src/components/layout/Header.tsx:55` (live suggestions) | Active | Returns the raw upstream error message to the browser; no input length limit; no rate limiting |
| `/api/trending` (`src/app/api/trending/route.ts`) | GET | `page` | `getTrendingMovies()` → TMDB `/trending/movie/week` | none (`grep "api/trending"` finds no caller) | **Unused** | – |
| `/tv/[id]` | page | – | redirect to `/tv-shows/[id]` | – | Active | – |

There is no middleware, no rate limiting, and no other API route.

## 2. External providers actually used

### 2.1 TMDB (primary catalogue) — **Active**
- Base URL `https://api.themoviedb.org/3`; images `https://image.tmdb.org/t/p/` (CSP and `next.config.ts` allow it).
- Client: `src/lib/tmdb.ts` → `tmdbFetch()` adds `api_key` (v3 key as a **query parameter**) and `language=en-US`; ISR `revalidate: 3600`; 10 s timeout; errors thrown as `TMDB <path> → <status>: <body>`.
- Credentials: `TMDB_API_KEY`, `NEXT_PUBLIC_TMDB_API_KEY`, then a **hardcoded fallback literal** (`DEFAULT_TMDB_KEY`) — see §4.

| Endpoint (GET) | Parameters used | Function | Callers | Status |
|---|---|---|---|---|
| `/trending/all/week` | `page` | `getTrendingAll`, `getTrendingAllPaged` | home `page.tsx`, `trending/page.tsx`, `videos/page.tsx`, `ai-recommendations.ts` | Active |
| `/trending/person/week` | `page` | `getTrendingPeople`, `getTrendingPeoplePaged` | home, `celebrities/page.tsx` | Active |
| `/trending/movie/week` | `page` | `getTrendingMovies` | only the unused `/api/trending` route; `sitemap.ts` | Unused by pages (sitemap only) |
| `/trending/tv/week` | `page` | – | `sitemap.ts` only | Sitemap only |
| `/movie/top_rated` | `page` | `getTopRatedMovies(+Paged)` | home, `movies`, `top-rated`, `browse`, `ai-recommendations` | Active |
| `/movie/popular`, `/tv/popular` | `page=1` | – | `sitemap.ts` only (not in `tmdb.ts`) | Sitemap only |
| `/discover/movie` | `with_genres`, `page` | `discoverMovies` | `browse/page.tsx` | Active |
| `/discover/tv` | `with_genres`, `sort_by=popularity.desc`, `page` | `discoverTV(+Paged)` | `browse`, `tv-shows/page.tsx` | Active |
| `/movie/{id}` | `append_to_response=credits,videos,similar` | `getMovieDetails` | `movie/[id]/page.tsx`, `videos/page.tsx` (batches of 6) | Active |
| `/tv/{id}` | `append_to_response=credits,videos,similar` | `getTVDetails` | `tv-shows/[id]/page.tsx` | Active |
| `/person/{id}` | `append_to_response=movie_credits,tv_credits,external_ids` | `getPersonDetails` | `celebrity/[id]/page.tsx` | Active |
| `/search/multi` | `query`, `page` | `searchMulti` | `/api/search` | Active |
| `/{movie\|tv}/{id}/watch/providers` | – | `getWatchProviders` | movie and TV pages | Active |
| `/movie/{id}/reviews` | – | `getMovieReviews` | movie page | Active |
| `/search/multi` via `searchMultiResults` | – | – | none | **Unused** |

Not used by WhichOne: `discover` year / network / status filters, TV reviews, `/genre/*/list` (a hardcoded genre map is used), TMDB bearer-token auth.

### 2.2 OMDb — implemented, **dormant** (no key configured locally)
- Base `https://www.omdbapi.com`; `GET /?t={title}&y={year}&apikey={key}&plot=full` (`getOmdbByTitle`, **movie page only**, ISR 24 h, no timeout); `GET /?i={imdbId}&apikey={key}&plot=full` (`getOmdbById`, **unused**).
- Credential: `OMDB_API_KEY`. `.env.local` has it **empty**, so the call returns `null` and Rotten Tomatoes / Metacritic / box office never render today.
- Displayed: Rotten Tomatoes (`Ratings[]`), Metacritic (`Metascore`/100), BoxOffice, Awards, imdbRating. TV pages do not use OMDb.

### 2.3 Spotify Web API — **Active** (credentials set locally; also hardcoded)
- Token: `POST https://accounts.spotify.com/api/token`, `Authorization: Basic base64(id:secret)`, body `grant_type=client_credentials`, 8 s timeout; token cached in module memory and refreshed when `expires_in − 60 s` passes (no refresh-on-401).
- API: `https://api.spotify.com/v1/search?q=…&type=track|album|playlist&limit=…&market=US` only (5 s timeout, ISR 1 h). Credentials: `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, else hardcoded literals.
- Callers: movie page (`searchSoundtrack` → album search `"<title> soundtrack"`, limit 4), `music/page.tsx` (`getTopTracks` = query "top hits popular"; `getNewReleases` = "new album **2026**"; `searchTracks("movie soundtrack")`; `getFeaturedPlaylists` = "top hits **2026**"; `searchPlaylists("film scores orchestral")`), home `MusicSection` / `SpotifyInsightsSection`, `ai-recommendations.ts`.
- Notes: "top", "new releases" and "featured" are **search queries, not charts**; the year is hardcoded; `preview_url` is mapped to `''` when absent.

### 2.4 TVmaze — implemented, **unused (dead code)**
- `src/lib/tvmaze.ts` defines `/search/shows`, `/schedule?country&date`, `/schedule/web?date`, `/shows/{id}?embed=cast`, `/shows/{id}/episodes`, `/search/people`, `/lookup/shows?imdb=`. **No file imports the module.** (It also builds the schedule date from `toISOString()`, i.e. UTC, not the visitor's day.)
- No key. CSP `connect-src` does not list `api.tvmaze.com`, so it could not run in a browser anyway.

### 2.5 Reddit — **Active** (server-side, no credential)
- `GET https://www.reddit.com/r/{movies|television|entertainment}/hot.json?limit={n}&raw_json=1`, `User-Agent: WhichOne/1.0`, 3 s timeout, ISR 30 min (`getEntertainmentNews`; callers: home `NewsSection`/`BuzzSection`, `news/page.tsx` with 20 items). `searchNews` → `/search.json?q&sort=relevance&t=month&limit&raw_json=1` is **unused**.
- Posts with `stickied`/`over_18` are skipped. Links go to the post's **external `url`** (any site), with Reddit preview images.
- On failure or empty result the pages silently fall back to **mock news** (`mock-data.ts`). The header comment mentions a TMDB-upcoming fallback that does not exist. `oauth.reddit.com` is allowed in the CSP but never called.

### 2.6 YouTube — **Active, no API key**
- Uses TMDB `videos` (`site === 'YouTube'`). `pickBestTrailer` order: official Trailer > Trailer > Teaser > any. Thumbnails `https://img.youtube.com/vi/{key}/hqdefault.jpg`. Movie page links out to `youtube.com/watch?v={key}`; TV page links the first `Trailer`; `videos/page.tsx` shows a thumbnail grid linking out. The embed URL (`youtube.com/embed/{key}?autoplay=1`) is built but **never rendered** (`embedUrl` unused). Keys are not validated. The comment mentions oEmbed; it is not called.

### 2.7 Streaming-embed hosts — **Active; unsuitable for Movees**
- `src/lib/streamingProviders.ts` registers 10 third-party embed hosts (vidlink.pro, vidy.st, vidsrc.cc, vidsrc.xyz, embed.su, player.autoembed.cc, multiembed.mov, moviesapi.club, embed.smashystream.com, 2embed.cc). `MoviePlayer.tsx` / `TVPlayer.tsx` render them in an `<iframe>` by TMDB id and season/episode; the CSP `frame-src` allow-lists them (plus `*.` variants and vidsrc.to/.me/.net). These are unlicensed streaming aggregators (no evidence of rights). **Not ported, and not to be ported without explicit authorisation and proof of rights.**

### 2.8 Other outbound links and services
- JustWatch and uNoGS **search links** in `WhereToWatch.tsx` (plain links, no API); TMDB provider logos. Google Fonts. schema.org JSON-LD (`JsonLd.tsx`). Adsterra appears only in the privacy/cookie text.
- **Fanart.tv: not present anywhere in the source** (so not a WhichOne integration). **NewsAPI.org: not used** despite the file name `newsapi.ts` (it is the Reddit client).
- Non-API features: "AI picks" (`ai-recommendations.ts`) are heuristics over TMDB/Spotify data with **no model call**; `studios.ts` is a static editorial list with invented ratings; both are labelled "AI-curated"/"best" without a data source.

## 3. Environment variables (names only)

| Variable | Used by | Local value (`.env.local`) | Notes |
|---|---|---|---|
| `TMDB_API_KEY` | `tmdb.ts`, `sitemap.ts` | set | server side |
| `NEXT_PUBLIC_TMDB_API_KEY` | `tmdb.ts`, `sitemap.ts` | set | `NEXT_PUBLIC_` prefix = would be inlined into client bundles if a client file imported the value; the built `.next/static` bundles were checked and do **not** contain the key (only type imports reach client components) |
| `OMDB_API_KEY` | `omdb.ts` | **empty** | OMDb disabled |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | `spotify.ts` | set | server side |
| `NEXT_PUBLIC_SITE_URL` | nothing (0 references) | set | unused; the domain is hardcoded 23 times as `https://whichone.app` |

## 4. Security and quality findings (no values reproduced)

1. **Hardcoded live credentials in source**: fallback literals in `src/lib/tmdb.ts`, `src/lib/spotify.ts` (ID **and secret**) and `src/app/sitemap.ts`; they equal the values in `.env.local`. They are present in `HEAD` and in git history (commit `cdbd339`), and the repository has a configured remote with a tracking branch (not checked whether it is public). **Treat the TMDB key and the Spotify client secret as exposed: rotate them at the providers, remove the literals, and purge or accept the history.** (`.env*` itself is ignored and never committed.)
2. Fallback chain defeats a missing-config failure: the app keeps working with the leaked defaults, hiding misconfiguration.
3. `/api/search` returns upstream error text to the browser and has no query-length cap or rate limit.
4. CSP uses `'unsafe-inline'` and `'unsafe-eval'` for scripts and `media-src https:`; `X-Frame-Options: SAMEORIGIN` while `frame-src` allows ten third-party video hosts.
5. Silent fabricated fallbacks: `mock-data.ts` (movies, celebrities, news) replaces failed API data on home, movies, top-rated, trending, TV, browse, celebrities and news pages.
6. Unused/duplicated code: TVmaze module, `getOmdbById`, `searchNews`, `searchMultiResults`, `/api/trending`, `getVideoList`, `embedUrl`, `NEXT_PUBLIC_SITE_URL`.
7. Hardcoded year in Spotify queries ("2026"); UTC date in the (unused) TVmaze schedule helper.
8. Reddit links open arbitrary external URLs from post bodies; no URL validation.
9. No tests, no CI, no rate limiting, no request validation beyond `parseInt`.

## 5. Verification evidence

| Item | Evidence type | Result |
|---|---|---|
| All rows above | Static code inspection (read, grep of importers and call sites) | complete |
| Hardcoded secrets / git exposure | Masked grep, `git log -S` counts, `git grep` file counts, `.next/static` and `.next/server` file counts | confirmed, values never displayed |
| Client-bundle exposure of keys | grep of built `.next/static` for the local values | **0 files** contain them (13 server files do) |
| WhichOne live requests | not performed (credentials not authorised; OMDb key empty) | **unverified** |
| WhichOne Reddit runtime | replay with its User-Agent declined by the safety layer | **unverified** (Movees' own honest-UA request gets HTTP 403 from this network) |

## 6. Comparison: WhichOne vs Movees

Legend: ✅ already in Movees and working · ➕ added in this pass · ⚠ differs · ⛔ deliberately not ported.

| WhichOne feature (actual use) | Movees before | Movees now | Notes |
|---|---|---|---|
| TMDB trending all/person/top-rated/discover/details(`credits,videos,similar`)/person/search-multi/providers/reviews | ✅ (proxy) | ✅ | Movees sends `include_video_language`, appends `recommendations,watch/providers,external_ids` in the same call instead of a second providers call; filters (year/network/status) are a superset of WhichOne's `with_genres` |
| `/movie/popular`, `/tv/popular`, `/trending/tv`, `/trending/movie` (sitemap / unused route) | ✅ proxy allow-list + home rows | ✅ | WhichOne never shows them to visitors; Movees does |
| Celebrities page (trending people, paged) and celebrity page | person page + empty-search people | ➕ `people.html` (trending person, paged); ➕ person social links from `external_ids` (validated handles) | |
| OMDb `?t&y&plot=full` on movie page | ✅ (id first, else title+year; movie **and** TV) | ✅ | `?i=` (unused in WhichOne) is used by Movees; fields reshaped server side |
| Spotify soundtrack albums on movie page | ✅ (albums + tracks, playlists on demand, movie and TV) | ✅ | |
| Spotify **music hub** (top tracks, "new releases", playlists, film scores) | missing | ➕ `music.html` (soundtrack albums/tracks, film-score and TV playlists) | Movees labels them as search matches; no "top"/"new releases" claims, no hardcoded year |
| TVmaze | ✅ schedule, episodes, IMDb lookup (WhichOne never calls it) | ✅ | Movees is ahead: WhichOne's module is dead code |
| Reddit hot (home buzz + news page) | `community.html` + per-title discussion | ➕ home "Community buzz" row (hides itself on failure) | permalink-only links, honest User-Agent, no silent mock fallback; Reddit returned HTTP 403 from the test network |
| Reddit search | ✅ (WhichOne never calls it) | ✅ | |
| YouTube trailers (TMDB `videos`) | ✅ click-to-load embed, ids validated | ✅ | WhichOne only links out |
| Trailer gallery (`/videos`) | missing | ➕ `videos.html` (trending movies, click-to-play, load more) | one TMDB detail call per title, cached |
| AniList anime/manga | ✅ (WhichOne has none) | ✅ | |
| Provider availability + JustWatch link | ✅ (TMDB providers, region setting) | ✅ | uNoGS search link not ported |
| 10 third-party streaming embed hosts | – | ➕ as a **disabled, rights-gated module** (`js/movees/playback.js`) | At the owner's explicit request the ten URL templates were implemented with strict validation, but every provider is disabled and unverified by default; nothing renders unless the owner enables ids and states the rights basis. Their legality and availability were not checked |
| "AI picks", mood, studios | – | ⛔ | no real AI/data source behind them; would be misleading |
| Mock-data silent fallbacks | – | ⛔ | Movees shows an explicit unavailable state instead |
| Sitemap with dynamic title ids, JSON-LD, canonical | static pages + runtime canonical/JSON-LD for detail pages | ✅ | production origin is `MOVEES_SITE_URL`, never WhichOne's domain; dynamic title ids are not added to `sitemap.xml` (would need a TMDB call at build time) |
| Hardcoded credentials | none | ✅ | tests fail the build on key-shaped strings |

Verification status of the Movees side (updated 2026-10-28): **live verified** TMDB, Spotify, AniList and TVmaze, **only for the endpoints listed** in the verification table of the README; **not live verified** OMDb, Reddit and the live feed; everything else is fixture-tested. See README, section "Verification status". Update 2026-10-28 (later): **OMDb is now live verified** (id and title lookups, errors, validation); Reddit and the live feed remain not live verified; the playback servers are untested and disabled. Update 2026-10-31: **TMDB and Spotify are live verified again** with the owner's own credentials in `.env` (`npm run test:live`: 8 pass, 2 skipped = Reddit refused with HTTP 403, and the live feed, which is not configured), and a real-browser pass of every page ran against the live services through `npm run dev`. Credentials found in WhichOne are not used by Movees.

## 7. Items needing your decision or credentials

- Rotate the WhichOne TMDB key and Spotify secret (hardcoded in source and present in git history); issue **new** credentials for Movees. Not done: it needs your approval, and the WhichOne project was not modified.
- One live test run (TMDB and Spotify) used those two keys through the test process environment only, with your approval; nothing was written or printed.
- Provide an OMDb key (WhichOne's is empty) to verify OMDb live: `npm run test:live` with `OMDB_API_KEY` set.
- Reddit: HTTP 403 from the test network; may need Reddit OAuth credentials in production (documented, not implemented).
- Streaming embeds: not ported; would require explicit rights evidence and your authorisation.
