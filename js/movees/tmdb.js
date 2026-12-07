// TMDB (movies, TV, people). Requires credentials: see js/config.js and README.md. Calls go through the Movees proxy
// (server/tmdb-proxy.mjs) so the key stays on the server; a key in js/config.js works too but is public.
// Docs: https://developer.themoviedb.org/reference/intro/getting-started
(function () {
  var M = window.Movees;
  var API = 'https://api.themoviedb.org/3';
  var IMG = 'https://image.tmdb.org/t/p/';
  var genreCache = {};
  var warned = false, authWarned = false;

  function cfg() { return (M.config && M.config.tmdb) || {}; }
  function configured() { var c = cfg(); return !!(c.proxyUrl || c.apiKey || c.accessToken); }

  function request(path, params) {
    var c = cfg();
    if (!configured()) {
      if (!warned) { warned = true; console.info('[Movees] TMDB is not configured: set tmdb.proxyUrl in js/config.js (see README.md).'); }
      return Promise.reject(M.ApiError('config', 'Movie and TV listings are not available yet: this site is not connected to its movie database.'));
    }
    var base = c.proxyUrl ? String(c.proxyUrl).replace(/\/+$/, '') + '/3' : API;
    var q = new URLSearchParams(Object.assign({ language: c.language || 'en-US' }, params || {}));
    var opts = { headers: { Accept: 'application/json' } };
    if (!c.proxyUrl) {
      if (c.accessToken) opts.headers.Authorization = 'Bearer ' + c.accessToken;
      else q.set('api_key', c.apiKey);
    }
    var url = base + path + '?' + q.toString();
    return M.memo('tmdb:' + url, 300000, function () {
      return M.fetchJson(url, opts).catch(function (err) {
        if (err.kind === 'auth' || (err.kind === 'http' && err.data && err.data.status_code === 7)) {
          if (!authWarned) { authWarned = true; console.warn('[Movees] TMDB rejected the configured credentials. Check the proxy key (TMDB_API_KEY) or js/config.js.'); }
          throw M.ApiError('auth', 'Movie and TV listings are temporarily unavailable. Please try again later.');
        }
        throw err;
      });
    });
  }

  function img(path, size) { return typeof path === 'string' && /^\/[\w.-]+$/.test(path) ? IMG + size + path : ''; }
  function providerNames(list) { return (Array.isArray(list) ? list : []).map(function (p) { return p && p.provider_name; }).filter(function (n) { return typeof n === 'string'; }); }
  function https(u) { return typeof u === 'string' && /^https:\/\//i.test(u) ? M.safeUrl(u) : ''; }

  function normalize(type, r, genreMap) {
    if (!r || typeof r !== 'object' || !Number.isInteger(r.id)) return null;
    if (type === 'person') {
      var known = Array.isArray(r.known_for) ? r.known_for.map(function (k) { return k && (k.title || k.name); }).filter(function (n) { return typeof n === 'string'; }).slice(0, 3) : [];
      return M.model({
        type: 'person', id: r.id, source: 'tmdb', title: r.name, poster: img(r.profile_path, 'w342'),
        overview: [M.str(r.known_for_department, 40), known.length ? 'Known for ' + known.join(', ') : ''].filter(Boolean).join(' · '), genres: [], rating: null, year: ''
      });
    }
    var genreNames = Array.isArray(r.genres)
      ? r.genres.map(function (g) { return g && g.name; })
      : (Array.isArray(r.genre_ids) ? r.genre_ids.map(function (id) { return genreMap && genreMap[id]; }) : []);
    return M.model({
      type: type, id: r.id, source: 'tmdb',
      title: type === 'movie' ? r.title : r.name,
      poster: img(r.poster_path, 'w500'), backdrop: img(r.backdrop_path, 'w1280'),
      overview: r.overview, genres: genreNames.filter(Boolean),
      rating: r.vote_count > 0 ? r.vote_average : null,
      year: String(type === 'movie' ? r.release_date || '' : r.first_air_date || '').slice(0, 4)
    });
  }
  // Mixed results (trending/all, search/multi) carry media_type.
  function normalizeAny(r, gm) {
    var t = r && r.media_type;
    return t === 'movie' || t === 'tv' || t === 'person' ? normalize(t, r, gm) : null;
  }

  function genreMap(type) {
    return M.tmdb.genres(type).then(function (list) {
      var m = {}; list.forEach(function (g) { m[g.value] = g.label; }); return m;
    });
  }
  function bothGenreMaps() {
    return Promise.all([genreMap('movie').catch(function () { return {}; }), genreMap('tv').catch(function () { return {}; })]).then(function (r) { return Object.assign({}, r[1], r[0]); });
  }

  // type: movie | tv | all | person. `all` and `person` results are mixed, so each row is typed by its media_type.
  function page(type, path, params) {
    var maps = type === 'movie' || type === 'tv' ? genreMap(type).catch(function () { return {}; }) : bothGenreMaps();
    return Promise.all([request(path, params), maps]).then(function (r) {
      var data = r[0];
      if (!data || !Array.isArray(data.results)) throw M.ApiError('malformed', 'Unexpected TMDB response');
      var items = data.results.map(function (x) {
        return type === 'movie' || type === 'tv' || type === 'person' ? normalize(type, x, r[1]) : normalizeAny(x, r[1]);
      }).filter(Boolean);
      return { items: items, hasNext: data.page < data.total_pages && data.page < 500, total: M.num(data.total_results) };
    });
  }

  // YouTube trailers/teasers/clips from TMDB's `videos`. Ids are validated; nothing is invented.
  function videos(list) {
    var rank = function (v) { return v.type === 'Trailer' ? (v.official ? 0 : 1) : v.type === 'Teaser' ? 2 : v.type === 'Clip' ? 3 : 4; };
    return (Array.isArray(list) ? list : []).filter(function (v) { return v && v.site === 'YouTube' && /^[A-Za-z0-9_-]{11}$/.test(v.key || ''); })
      .map(function (v) { return { key: v.key, name: M.str(v.name, 120), type: M.str(v.type, 30), official: v.official === true }; })
      .map(function (v, i) { return { v: v, i: i }; })
      .sort(function (a, b) { return rank(a.v) - rank(b.v) || a.i - b.i; }).map(function (x) { return x.v; }).slice(0, 6);
  }

  function providers(prov, region) {
    return prov ? {
      region: region, link: https(prov.link),
      groups: [{ label: 'Stream', names: providerNames(prov.flatrate) }, { label: 'Rent', names: providerNames(prov.rent) }, { label: 'Buy', names: providerNames(prov.buy) }].filter(function (g) { return g.names.length; })
    } : null;
  }

  M.tmdb = {
    configured: configured,
    videos: videos,
    genres: function (type) {
      if (!genreCache[type]) {
        genreCache[type] = request('/genre/' + type + '/list').then(function (d) {
          if (!d || !Array.isArray(d.genres)) throw M.ApiError('malformed', 'Unexpected TMDB genre list');
          return d.genres.filter(function (g) { return Number.isInteger(g.id) && typeof g.name === 'string'; })
            .map(function (g) { return { value: String(g.id), label: g.name }; });
        }).catch(function (err) { delete genreCache[type]; throw err; });
      }
      return genreCache[type];
    },
    // o: { q, genre, genreLabel, minRating, year, network (tv), status (tv), sort: popularity|rating|newest, page }
    list: function (type, o) {
      var p = Math.max(1, Math.min(500, o.page || 1));
      if (o.q) {
        return page(type, '/search/' + type, { query: o.q, page: p, include_adult: 'false' }).then(function (res) {
          // /search has no filter parameters, so filters apply to the fetched page only.
          res.items = res.items.filter(function (i) {
            return (!o.genre || i.genres.indexOf(o.genreLabel) !== -1) && (i.rating || 0) >= (o.minRating || 0) && (!o.year || i.year === String(o.year));
          });
          return res;
        });
      }
      var sorts = {
        popularity: 'popularity.desc', rating: 'vote_average.desc',
        newest: type === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc'
      };
      var params = { page: p, sort_by: sorts[o.sort] || sorts.popularity, include_adult: 'false' };
      if (o.genre) params.with_genres = o.genre;
      if (o.minRating) params['vote_average.gte'] = o.minRating;
      if (/^\d{4}$/.test(o.year || '')) params[type === 'movie' ? 'primary_release_year' : 'first_air_date_year'] = o.year;
      if (type === 'tv' && /^\d{1,6}$/.test(o.network || '')) params.with_networks = o.network;
      if (type === 'tv' && /^[0-5]$/.test(o.status || '')) params.with_status = o.status;
      // Streaming service filter (TMDB/JustWatch provider ids, '|' = any of), for the configured region.
      if (/^\d{1,6}(\|\d{1,6}){0,5}$/.test(o.provider || '')) { params.with_watch_providers = o.provider; params.watch_region = String(cfg().region || 'US').toUpperCase(); }
      // Rating sorts need a vote floor or obscure one-vote titles dominate.
      if (o.sort === 'rating' || o.minRating) params['vote_count.gte'] = 200;
      if (o.sort === 'newest') {
        params[type === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte'] = new Date().toISOString().slice(0, 10);
        params['vote_count.gte'] = 5;
      }
      return page(type, '/discover/' + type, params);
    },
    // movie | tv | all | person  (GET /trending/{type}/week)
    trending: function (type, pageNo, win) { return page(type, '/trending/' + type + '/' + (win === 'day' ? 'day' : 'week'), { page: Math.max(1, Math.min(500, pageNo || 1)) }); },
    // GET /movie/popular, /tv/popular, /movie/top_rated
    popular: function (type, pageNo) { return page(type, '/' + type + '/popular', { page: pageNo || 1 }); },
    topRated: function (pageNo) { return page('movie', '/movie/top_rated', { page: pageNo || 1 }); },
    // GET /movie/now_playing (in cinemas now), /tv/on_the_air (airing new episodes this week)
    latest: function (type) { return page(type, type === 'movie' ? '/movie/now_playing' : '/tv/on_the_air', { page: 1 }); },
    // GET /search/multi: movies, TV and people in one answer
    multi: function (q, pageNo) { return page('all', '/search/multi', { query: q, page: Math.max(1, Math.min(500, pageNo || 1)), include_adult: 'false' }); },
    // GET /{movie|tv}/{id}/watch/providers for one region
    providers: function (type, id, region) {
      region = String(region || cfg().region || 'US').toUpperCase();
      return request('/' + type + '/' + id + '/watch/providers').then(function (d) {
        return providers(d && d.results && d.results[region], region) || { region: region, link: '', groups: [] };
      });
    },
    // GET /movie/{id}/reviews: written by TMDB users, never by Movees
    reviews: function (id, pageNo) {
      return request('/movie/' + id + '/reviews', { page: pageNo || 1 }).then(function (d) {
        if (!d || !Array.isArray(d.results)) throw M.ApiError('malformed', 'Unexpected TMDB reviews');
        return {
          hasNext: d.page < d.total_pages,
          items: d.results.filter(function (r) { return r && typeof r.content === 'string' && typeof r.author === 'string'; }).map(function (r) {
            var url = https(r.url);
            return {
              id: M.str(r.id, 40), author: M.str(r.author, 80), content: M.truncate(M.stripHtml(r.content).replace(/[*_`#>]+/g, '').replace(/\s+/g, ' '), 600),
              rating: r.author_details && typeof r.author_details.rating === 'number' ? r.author_details.rating : null,
              date: M.str(r.created_at, 10), url: /^https:\/\/www\.themoviedb\.org\//.test(url) ? url : ''
            };
          })
        };
      });
    },
    // GET /person/{id}?append_to_response=movie_credits,tv_credits,external_ids
    person: function (id) {
      return request('/person/' + id, { append_to_response: 'movie_credits,tv_credits,external_ids' }).then(function (d) {
        if (!d || typeof d !== 'object' || !Number.isInteger(d.id) || typeof d.name !== 'string') throw M.ApiError('malformed', 'Unexpected TMDB person response');
        return bothGenreMaps().then(function (gm) {
          var seen = {}, credits = [];
          [['movie', d.movie_credits], ['tv', d.tv_credits]].forEach(function (pair) {
            (pair[1] && Array.isArray(pair[1].cast) ? pair[1].cast : []).forEach(function (c) {
              var it = normalize(pair[0], c, gm);
              if (it && !seen[it.key]) { seen[it.key] = 1; credits.push({ it: it, w: (c.popularity || 0) + (c.vote_count || 0) / 100 }); }
            });
          });
          credits.sort(function (a, b) { return b.w - a.w; });
          var imdb = d.external_ids && /^nm\d{5,10}$/.test(d.external_ids.imdb_id || '') ? d.external_ids.imdb_id : '';
          return {
            id: d.id, name: M.str(d.name, 120), department: M.str(d.known_for_department, 40), photo: img(d.profile_path, 'w500'),
            biography: M.str(d.biography, 3000), birthday: M.str(d.birthday, 10), deathday: M.str(d.deathday, 10), birthplace: M.str(d.place_of_birth, 120),
            imdbUrl: imdb ? 'https://www.imdb.com/name/' + imdb + '/' : '',
            // social handles from external_ids, rebuilt as links only when they look like real handles
            social: [
              d.external_ids && /^[A-Za-z0-9._]{1,30}$/.test(d.external_ids.instagram_id || '') ? { label: 'Instagram', url: 'https://www.instagram.com/' + d.external_ids.instagram_id + '/' } : null,
              d.external_ids && /^[A-Za-z0-9_]{1,15}$/.test(d.external_ids.twitter_id || '') ? { label: 'X (Twitter)', url: 'https://twitter.com/' + d.external_ids.twitter_id } : null
            ].filter(Boolean),
            knownFor: credits.slice(0, 12).map(function (c) { return c.it; })
          };
        });
      });
    },
    // GET /tv/{id}/season/{n}: episode numbers, titles, air dates and stills for the watch page's episode list.
    season: function (id, number) {
      return request('/tv/' + id + '/season/' + number).then(function (d) {
        if (!d || !Array.isArray(d.episodes)) throw M.ApiError('malformed', 'Unexpected TMDB season response');
        return d.episodes.filter(function (e) { return e && Number.isInteger(e.episode_number) && e.episode_number >= 1; }).map(function (e) {
          return { number: e.episode_number, name: M.str(e.name, 200) || 'Episode ' + e.episode_number, overview: M.str(e.overview, 600), airDate: M.str(e.air_date, 10),
            runtime: M.num(e.runtime), still: img(e.still_path, 'w300') };
        }).slice(0, 999);
      });
    },
    // GET /{movie|tv}/{id}?append_to_response=credits,videos,similar (+recommendations, providers, external ids in the same call)
    detail: function (type, id) {
      return request('/' + type + '/' + id, { append_to_response: 'credits,videos,similar,recommendations,watch/providers,external_ids', include_video_language: 'en,null' }).then(function (d) {
        var item = normalize(type, d);
        if (!item) throw M.ApiError('malformed', 'Unexpected TMDB detail response');
        var credits = d.credits || {};
        var region = String(cfg().region || 'US').toUpperCase();
        var prov = d['watch/providers'] && d['watch/providers'].results && d['watch/providers'].results[region];
        var recs = d.recommendations && Array.isArray(d.recommendations.results) ? d.recommendations.results : [];
        var similar = d.similar && Array.isArray(d.similar.results) ? d.similar.results : [];
        var imdb = type === 'movie' ? d.imdb_id : d.external_ids && d.external_ids.imdb_id;
        item.imdbId = /^tt\d{5,10}$/.test(imdb || '') ? imdb : '';
        item.detail = {
          tagline: M.str(d.tagline, 300),
          status: M.str(d.status, 60),
          releaseDate: M.str(type === 'movie' ? d.release_date : d.first_air_date, 12),
          runtime: type === 'movie' ? M.num(d.runtime) : (Array.isArray(d.episode_run_time) ? M.num(d.episode_run_time[0]) : null),
          language: M.str(d.original_language, 10),
          seasons: M.num(d.number_of_seasons), episodes: M.num(d.number_of_episodes),
          // season_number 0 is TMDB's "Specials"; kept, labelled by its own name
          seasonList: (Array.isArray(d.seasons) ? d.seasons : []).filter(function (x) { return x && Number.isInteger(x.season_number) && x.season_number >= 0; })
            .map(function (x) { return { number: x.season_number, name: M.str(x.name, 80), episodes: M.num(x.episode_count) || 0, airDate: M.str(x.air_date, 10) }; }).slice(0, 60),
          voteCount: M.num(d.vote_count),
          people: (type === 'movie'
            ? (credits.crew || []).filter(function (c) { return c && c.job === 'Director'; }).map(function (c) { return c.name; })
            : (d.created_by || []).map(function (c) { return c.name; })).filter(function (n) { return typeof n === 'string'; }).slice(0, 4),
          peopleLabel: type === 'movie' ? 'Director' : 'Created by',
          cast: (credits.cast || []).slice(0, 10).filter(function (c) { return c && typeof c.name === 'string' && Number.isInteger(c.id); })
            .map(function (c) { return { id: c.id, name: c.name.slice(0, 120), character: typeof c.character === 'string' ? c.character.slice(0, 120) : '' }; }),
          homepage: https(d.homepage),
          providers: providers(prov, region),
          providersRegion: region,
          videos: videos(d.videos && d.videos.results)
        };
        return genreMap(type).catch(function () { return {}; }).then(function (gm) {
          var seen = {};
          item.detail.recommendations = recs.concat(similar).map(function (r) { return normalize(type, r, gm); }).filter(function (x) {
            if (!x || seen[x.key]) return false; seen[x.key] = 1; return true;
          }).slice(0, 6);
          return item;
        });
      });
    }
  };
})();
