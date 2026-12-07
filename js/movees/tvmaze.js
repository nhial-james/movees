// TVmaze: TV schedules, episode lists and show/people lookups. Public API, no key, CORS enabled, so the browser calls it
// directly (rate limit: 20 calls per 10 s per IP; HTTP 429 is mapped to a 'ratelimit' error).
// Docs: https://www.tvmaze.com/api   Attribution: data by TVmaze.com (CC BY-SA).
(function () {
  var M = window.Movees;
  var API = 'https://api.tvmaze.com';

  function req(path) {
    return M.memo('tvmaze:' + path, 600000, function () { return M.fetchJson(API + path, { headers: { Accept: 'application/json' } }); });
  }
  var DATE = /^\d{4}-\d{2}-\d{2}$/, COUNTRY = /^[A-Z]{2}$/;
  function reject(msg) { return Promise.reject(M.ApiError('malformed', msg)); }
  function img(o) {
    var u = o && (o.medium || o.original);
    if (typeof u !== 'string') return '';
    u = u.replace(/^http:\/\/static\.tvmaze\.com\//, 'https://static.tvmaze.com/');
    return /^https:\/\/static\.tvmaze\.com\//.test(u) ? u : '';
  }
  function tvmazeUrl(u) { return typeof u === 'string' && /^https:\/\/www\.tvmaze\.com\//.test(u) ? u : ''; }
  function list(v) { return Array.isArray(v) ? v : []; }

  function show(s) {
    if (!s || typeof s !== 'object' || !Number.isInteger(s.id)) return null;
    var chan = s.network || s.webChannel || null;
    return {
      id: s.id, name: M.str(s.name, 200) || 'Untitled', image: img(s.image), url: tvmazeUrl(s.url),
      genres: list(s.genres).filter(function (g) { return typeof g === 'string'; }).slice(0, 4),
      rating: s.rating && typeof s.rating.average === 'number' ? s.rating.average : null,
      status: M.str(s.status, 40), premiered: M.str(s.premiered, 10), language: M.str(s.language, 40),
      channel: chan && typeof chan.name === 'string' ? chan.name.slice(0, 80) : '',
      imdb: s.externals && /^tt\d{5,10}$/.test(s.externals.imdb || '') ? s.externals.imdb : '',
      summary: M.stripHtml(s.summary || '')
    };
  }
  function episode(e) {
    if (!e || typeof e !== 'object' || !Number.isInteger(e.id)) return null;
    return {
      id: e.id, name: M.str(e.name, 200), season: M.num(e.season), number: M.num(e.number), airdate: M.str(e.airdate, 10),
      airstamp: typeof e.airstamp === 'string' && !isNaN(Date.parse(e.airstamp)) ? e.airstamp : '', runtime: M.num(e.runtime),
      url: tvmazeUrl(e.url), show: show(e.show || (e._embedded && e._embedded.show))
    };
  }

  M.tvmaze = {
    // Schedule items are episodes with their show attached. kind: 'country' | 'web'.
    schedule: function (kind, date, country) {
      if (!DATE.test(date || '')) return reject('Bad date');
      if (kind === 'web') return req('/schedule/web?date=' + date).then(function (r) { return list(r).map(episode).filter(Boolean); });
      if (!COUNTRY.test(country || '')) return reject('Bad country');
      return req('/schedule?country=' + country + '&date=' + date).then(function (r) { return list(r).map(episode).filter(Boolean); });
    },
    searchShows: function (q) {
      if (!q) return reject('Empty query');
      return req('/search/shows?q=' + encodeURIComponent(String(q).slice(0, 100))).then(function (r) {
        return list(r).map(function (x) { return x && show(x.show); }).filter(Boolean);
      });
    },
    searchPeople: function (q) {
      if (!q) return reject('Empty query');
      return req('/search/people?q=' + encodeURIComponent(String(q).slice(0, 100))).then(function (r) {
        return list(r).map(function (x) {
          var p = x && x.person;
          return p && Number.isInteger(p.id) && typeof p.name === 'string' ? { id: p.id, name: p.name.slice(0, 120), image: img(p.image), url: tvmazeUrl(p.url) } : null;
        }).filter(Boolean);
      });
    },
    // /shows/{id}?embed=cast
    show: function (id) {
      if (!Number.isInteger(id) || id < 1) return reject('Bad show id');
      return req('/shows/' + id + '?embed=cast').then(function (r) {
        var s = show(r);
        if (!s) throw M.ApiError('malformed', 'Unexpected TVmaze response');
        s.cast = list(r._embedded && r._embedded.cast).map(function (c) {
          return c && c.person && typeof c.person.name === 'string' ? { name: c.person.name.slice(0, 120), character: c.character && typeof c.character.name === 'string' ? c.character.name.slice(0, 120) : '' } : null;
        }).filter(Boolean).slice(0, 12);
        return s;
      });
    },
    episodes: function (id) {
      if (!Number.isInteger(id) || id < 1) return reject('Bad show id');
      return req('/shows/' + id + '/episodes').then(function (r) { return list(r).map(episode).filter(Boolean); });
    },
    // /lookup/shows?imdb=tt... -> show or null (TVmaze answers 404 when it does not know the title)
    lookupImdb: function (imdb) {
      if (!/^tt\d{5,10}$/.test(imdb || '')) return reject('Bad IMDb id');
      return req('/lookup/shows?imdb=' + imdb).then(show, function (e) { if (e.kind === 'notfound') return null; throw e; });
    }
  };
})();
