// AniList (anime + manga) via its public GraphQL API. No credentials needed.
// Docs: https://docs.anilist.co/  (rate limit: 90 requests/minute, HTTP 429 + Retry-After)
(function () {
  var M = window.Movees;
  var genreCache;

  var CARD = 'id type title{romaji english} coverImage{large extraLarge} bannerImage description(asHtml:false) ' +
    'genres averageScore status format episodes chapters volumes seasonYear startDate{year}';

  function endpoint() { return (M.config.anilist && M.config.anilist.endpoint) || 'https://graphql.anilist.co'; }

  // Identical queries within five minutes share one request (filter toggling, back/forward, repeat rows).
  function gql(query, variables, retried) {
    if (retried) return gqlOnce(query, variables, true);
    return M.memo('anilist:' + query + JSON.stringify(variables), 300000, function () { return gqlOnce(query, variables, false); });
  }

  function gqlOnce(query, variables, retried) {
    return M.fetchJson(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: query, variables: variables })
    }).then(function (res) {
      if (res.errors && res.errors.length) {
        var status = res.errors[0].status;
        if (status === 404) throw M.ApiError('notfound', 'Not found');
        throw M.ApiError('http', M.str(res.errors[0].message, 200) || 'AniList returned an error');
      }
      if (!res.data) throw M.ApiError('malformed', 'Unexpected AniList response');
      return res.data;
    }, null).catch(function (err) {
      // One automatic retry when the wait is short; otherwise surface it.
      if (err.kind === 'ratelimit' && !retried && err.retryAfter <= 5) {
        return new Promise(function (r) { setTimeout(r, err.retryAfter * 1000 + 100); }).then(function () { return gql(query, variables, true); });
      }
      throw err;
    });
  }

  var STATUS = { FINISHED: 'Finished', RELEASING: 'Releasing', NOT_YET_RELEASED: 'Not yet released', CANCELLED: 'Cancelled', HIDIATUS: 'On hiatus', HIATUS: 'On hiatus' };
  var ACRONYMS = { TV: 'TV', TV_SHORT: 'TV short', OVA: 'OVA', ONA: 'ONA', ONE_SHOT: 'One shot' };
  function pretty(s) {
    if (typeof s !== 'string') return '';
    if (ACRONYMS[s]) return ACRONYMS[s];
    return s.toLowerCase().replace(/_/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); });
  }

  function normalize(m) {
    if (!m || typeof m !== 'object' || !Number.isInteger(m.id)) return null;
    var type = m.type === 'MANGA' ? 'manga' : 'anime';
    var t = m.title || {};
    var cover = m.coverImage || {};
    var item = M.model({
      type: type, id: m.id, source: 'anilist',
      title: t.english || t.romaji,
      poster: /^https:\/\//.test(cover.extraLarge || cover.large || '') ? (cover.large || cover.extraLarge) : '',
      backdrop: /^https:\/\//.test(m.bannerImage || '') ? m.bannerImage : '',
      overview: M.stripHtml(m.description), genres: m.genres,
      rating: m.averageScore != null ? m.averageScore / 10 : null,
      year: (m.seasonYear || (m.startDate && m.startDate.year) || '')
    });
    item.extra = {
      status: STATUS[m.status] || pretty(m.status), format: pretty(m.format),
      episodes: M.num(m.episodes), chapters: M.num(m.chapters), volumes: M.num(m.volumes)
    };
    return item;
  }

  var SORTS = { popularity: 'POPULARITY_DESC', rating: 'SCORE_DESC', trending: 'TRENDING_DESC', newest: 'START_DATE_DESC', title: 'TITLE_ROMAJI' };

  M.anilist = {
    genres: function () {
      if (!genreCache) {
        genreCache = gql('query{GenreCollection}', {}).then(function (d) {
          if (!Array.isArray(d.GenreCollection)) throw M.ApiError('malformed', 'Unexpected AniList genre list');
          return d.GenreCollection.filter(function (g) { return typeof g === 'string'; })
            .filter(function (g) { return g !== 'Hentai'; })
            .map(function (g) { return { value: g, label: g }; });
        }).catch(function (e) { genreCache = null; throw e; });
      }
      return genreCache;
    },
    // o: { q, genre, minRating (0-10), sort, page }
    list: function (type, o) {
      var perPage = o.perPage || 24;
      var min = o.minRating ? Math.round(o.minRating * 10) : null; // verified live: averageScore_greater is inclusive (>=)
      var q = 'query($page:Int,$perPage:Int,$type:MediaType,$search:String,$genre:String,$min:Int,$sort:[MediaSort]){' +
        'Page(page:$page,perPage:$perPage){pageInfo{total hasNextPage} media(type:$type,search:$search,genre:$genre,' +
        'averageScore_greater:$min,sort:$sort,isAdult:false){' + CARD + '}}}';
      var sort = o.q && !o.sort ? 'SEARCH_MATCH' : (SORTS[o.sort] || 'POPULARITY_DESC');
      // AniList rejects explicit nulls for some filters (e.g. averageScore_greater), so unset ones are omitted.
      var vars = { page: Math.max(1, o.page || 1), perPage: perPage, type: type === 'manga' ? 'MANGA' : 'ANIME', sort: [sort] };
      if (o.q) vars.search = o.q;
      if (o.genre) vars.genre = o.genre;
      if (min != null && min > 0) vars.min = min;
      return gql(q, vars).then(function (d) {
        var p = d.Page;
        if (!p || !Array.isArray(p.media)) throw M.ApiError('malformed', 'Unexpected AniList response');
        return {
          items: p.media.map(normalize).filter(Boolean),
          hasNext: !!(p.pageInfo && p.pageInfo.hasNextPage),
          total: p.pageInfo ? M.num(p.pageInfo.total) : null
        };
      });
    },
    detail: function (type, id) {
      var q = 'query($id:Int,$type:MediaType){Media(id:$id,type:$type){' + CARD +
        ' isAdult duration season countryOfOrigin siteUrl endDate{year month day} startDate{year month day} source ' +
        'nextAiringEpisode{episode} studios(isMain:true){nodes{name}} ' +
        'staff(perPage:4,sort:RELEVANCE){edges{role node{name{full}}}} characters(perPage:8,sort:ROLE){nodes{name{full}}} ' +
        'externalLinks{site url type} trailer{id site} ' +
        'recommendations(perPage:6,sort:RATING_DESC){nodes{mediaRecommendation{' + CARD + '}}}}}';
      return gql(q, { id: id, type: type === 'manga' ? 'MANGA' : 'ANIME' }).then(function (d) {
        var m = d.Media;
        if (!m) throw M.ApiError('notfound', 'Not found');
        if (m.isAdult) throw M.ApiError('notfound', 'This title is not available on Movees.');
        var item = normalize(m);
        if (!item) throw M.ApiError('malformed', 'Unexpected AniList response');
        function date(x) {
          if (!x || !x.year) return '';
          return [x.year, x.month, x.day].filter(Boolean).map(function (n, i) { return i ? String(n).padStart(2, '0') : n; }).join('-');
        }
        var links = Array.isArray(m.externalLinks) ? m.externalLinks : [];
        function pick(kind) {
          return links.filter(function (l) { return l && l.type === kind && /^https:\/\//i.test(l.url || '') && typeof l.site === 'string'; })
            .map(function (l) { return { site: l.site, url: l.url }; });
        }
        var nodes = function (x) { return x && Array.isArray(x.nodes) ? x.nodes : []; };
        item.detail = {
          status: item.extra.status, format: item.extra.format,
          episodes: item.extra.episodes, chapters: item.extra.chapters, volumes: item.extra.volumes,
          duration: M.num(m.duration), season: pretty(m.season),
          nextEpisode: m.nextAiringEpisode ? M.num(m.nextAiringEpisode.episode) : null,
          start: date(m.startDate), end: date(m.endDate), country: M.str(m.countryOfOrigin, 4), sourceMaterial: pretty(m.source),
          studios: nodes(m.studios).map(function (s) { return s && s.name; }).filter(Boolean),
          staff: ((m.staff && m.staff.edges) || []).filter(function (e) { return e && e.node && e.node.name; })
            .map(function (e) { return e.node.name.full + (e.role ? ' (' + e.role + ')' : ''); }),
          characters: nodes(m.characters).map(function (c) { return c && c.name && c.name.full; }).filter(Boolean),
          streamingLinks: pick('STREAMING'), infoLinks: pick('INFO'),
          videos: m.trailer && m.trailer.site === 'youtube' && /^[A-Za-z0-9_-]{11}$/.test(m.trailer.id || '') ? [{ key: m.trailer.id, name: 'Trailer', type: 'Trailer', official: false }] : [],
          siteUrl: /^https:\/\/anilist\.co\//.test(m.siteUrl || '') ? m.siteUrl : '',
          recommendations: nodes(m.recommendations).map(function (n) { return normalize(n && n.mediaRecommendation); }).filter(Boolean)
        };
        return item;
      });
    }
  };
})();
