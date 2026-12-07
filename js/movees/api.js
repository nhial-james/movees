// Services that need a server-side secret (or a server-side User-Agent) are reached through the Movees proxy
// (server/tmdb-proxy.mjs): OMDb, Spotify and Reddit. They are OPTIONAL: when the proxy or a service is not configured,
// every function here fails soft (rejects with a 'config' error or resolves to null) and the rest of the site keeps working.
(function () {
  var M = window.Movees;

  function base() {
    var u = M.config.tmdb && M.config.tmdb.proxyUrl;
    return u ? String(u).replace(/\/+$/, '') : '';
  }

  // GET <proxy><path>?params, cached in memory for ttlMs.
  function get(path, params, ttlMs) {
    var b = base();
    if (!b) return Promise.reject(M.ApiError('config', 'This feature needs the Movees server.'));
    var q = new URLSearchParams(params || {});
    var url = b + path + (q.toString() ? '?' + q.toString() : '');
    return M.memo('api:' + url, ttlMs || 300000, function () {
      return M.fetchJson(url, { headers: { Accept: 'application/json' } });
    });
  }

  // Which optional services the server has credentials for. Never rejects: no proxy or an unreachable proxy means "none".
  function capabilities() {
    var none = { tmdb: false, omdb: false, spotify: false, reddit: false };
    if (!base()) return Promise.resolve(none);
    return M.memo('api:capabilities', 300000, function () {
      return M.fetchJson(base() + '/capabilities', { headers: { Accept: 'application/json' } }, 6000).then(function (c) {
        return { tmdb: c.tmdb === true, omdb: c.omdb === true, spotify: c.spotify === true, reddit: c.reddit === true };
      });
    }).catch(function () { return none; });
  }
  function has(name) { return capabilities().then(function (c) { return !!c[name]; }); }

  function needs(name) {
    return has(name).then(function (ok) {
      if (!ok) throw M.ApiError('config', name + ' is not configured on the server.');
    });
  }
  var host = function (re) { return function (u) { var s = M.safeUrl(u); return /^https:\/\//.test(s) && re.test(new URL(s).hostname) ? s : ''; }; };
  var spotifyUrl = host(/^open\.spotify\.com$/);
  var anyHttps = host(/./);

  // A 5xx/4xx from the proxy for an optional service means that service is refusing us: say so plainly.
  function unavailable(name, extra) {
    return function (e) {
      if (e && e.kind === 'http') throw M.ApiError('http', name + ' is not available right now' + (extra || '') + '. Please try again later.');
      throw e;
    };
  }

  M.api = { base: base, get: get, capabilities: capabilities, has: has };

  // ---- OMDb: IMDb / Rotten Tomatoes / Metacritic ratings, awards, box office -----------------------------------
  M.omdb = {
    // Resolves to the shaped record, or null when OMDb is off, has no match or fails. Never invents a value.
    enrich: function (item) {
      var params = item.imdbId && /^tt\d{5,10}$/.test(item.imdbId) ? { i: item.imdbId } : (item.title ? { t: item.title.slice(0, 100), y: /^\d{4}$/.test(item.year) ? item.year : '' } : null);
      if (!params) return Promise.resolve(null);
      if (!params.y) delete params.y;
      var byId = !!params.i;
      var norm = function (t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
      return needs('omdb').then(function () { return get('/omdb', params, 3600000); }).then(function (r) {
        if (!r || typeof r !== 'object') return null;
        // A title lookup can match a different work; only accept it when the returned title is the same one.
        if (!byId && norm(r.title) !== norm(item.title)) return null;
        if (byId && r.imdbId && r.imdbId !== item.imdbId) return null;
        var s = function (v, n) { return typeof v === 'string' && v ? v.slice(0, n) : null; };
        var out = {
          title: s(r.title, 200), imdbId: /^tt[0-9]{5,10}$/.test(r.imdbId || '') ? r.imdbId : null, rated: s(r.rated, 20), runtime: s(r.runtime, 20), genre: s(r.genre, 120), director: s(r.director, 200), writer: s(r.writer, 300),
          actors: s(r.actors, 300), country: s(r.country, 120), language: s(r.language, 120), released: s(r.released, 20), totalSeasons: s(r.totalSeasons, 4),
          imdbRating: s(r.imdbRating, 6), imdbVotes: s(r.imdbVotes, 20), metascore: s(r.metascore, 6), awards: s(r.awards, 300), boxOffice: s(r.boxOffice, 40),
          ratings: (Array.isArray(r.ratings) ? r.ratings : []).filter(function (x) { return x && s(x.source, 40) && s(x.value, 20); }).map(function (x) { return { source: x.source.slice(0, 40), value: x.value.slice(0, 20) }; }).slice(0, 6)
        };
        return out.imdbRating || out.metascore || out.awards || out.boxOffice || out.ratings.length || out.director || out.actors || out.genre ? out : null;
      }).catch(function () { return null; });
    }
  };

  // ---- Spotify: soundtrack and music discovery (token handled by the server) -------------------------------------
  M.spotify = {
    // type: track | album | playlist. Resolves to a validated list; rejects with a typed error.
    search: function (type, q, limit) {
      if (['track', 'album', 'playlist'].indexOf(type) < 0 || !q) return Promise.reject(M.ApiError('malformed', 'Bad Spotify query'));
      return needs('spotify').then(function () {
        return get('/spotify/search', { q: String(q).slice(0, 100), type: type, limit: limit || 6 }, 3600000);
      }).catch(unavailable('Spotify')).then(function (r) {
        if (!r || !Array.isArray(r.items)) throw M.ApiError('malformed', 'Unexpected Spotify response');
        return r.items.map(function (x) {
          var url = x && spotifyUrl(x.url);
          if (!url || typeof x.name !== 'string') return null;
          var preview = x.previewUrl ? host(/(^|\.)scdn\.co$/)(x.previewUrl) : '';
          return {
            id: M.str(x.id, 40), name: M.str(x.name, 200), url: url, image: x.image ? anyHttps(x.image) : '',
            artists: Array.isArray(x.artists) ? x.artists.filter(function (a) { return typeof a === 'string'; }).slice(0, 4) : [],
            album: M.str(x.album, 200), year: M.str(x.year, 4), owner: M.str(x.owner, 120), previewUrl: preview || null
          };
        }).filter(Boolean);
      });
    }
  };

  // ---- Reddit: community discussion (user-generated, unverified) ------------------------------------------------
  function posts(r) {
    if (!r || !Array.isArray(r.posts)) throw M.ApiError('malformed', 'Unexpected Reddit response');
    return r.posts.map(function (p) {
      var url = p && /^https:\/\/www\.reddit\.com\/r\/[A-Za-z0-9_]{1,40}\/comments\//.test(p.url || '') ? M.safeUrl(p.url) : '';
      if (!url || typeof p.title !== 'string') return null;
      return { id: M.str(p.id, 20), title: M.str(p.title, 300), subreddit: M.str(p.subreddit, 40), author: M.str(p.author, 40), score: M.num(p.score) || 0, comments: M.num(p.comments) || 0, created: M.num(p.created) || 0, url: url };
    }).filter(Boolean);
  }
  M.reddit = {
    SUBS: ['movies', 'television', 'entertainment'],
    hot: function (sub, limit) {
      if (M.reddit.SUBS.indexOf(sub) < 0) return Promise.reject(M.ApiError('malformed', 'Unknown community'));
      return needs('reddit').then(function () { return get('/reddit/hot', { sub: sub, limit: limit || 10 }, 600000); }).catch(unavailable('Reddit', ' (it may be limiting automated access)')).then(posts);
    },
    search: function (q, limit) {
      if (!q) return Promise.reject(M.ApiError('malformed', 'Empty query'));
      return needs('reddit').then(function () { return get('/reddit/search', { q: String(q).slice(0, 100), limit: limit || 6 }, 600000); }).catch(unavailable('Reddit', ' (it may be limiting automated access)')).then(posts);
    }
  };
})();
