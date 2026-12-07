// Movees core: namespace, DOM helpers, validated fetch, URL-state helpers.
(function () {
  var M = (window.Movees = window.Movees || {});
  var cs = document.currentScript;
  M.base = ((cs && cs.getAttribute && cs.getAttribute('src')) || 'js/movees/core.js').replace(/js\/movees\/core\.js.*$/, '');
  M.config = window.MOVEES_CONFIG || {};
  // BROWSE_TYPES can be searched, saved to the watchlist and recorded in history; 'person' only has a profile page.
  M.BROWSE_TYPES = ['review', 'movie', 'tv', 'anime', 'manga'];
  M.TYPES = M.BROWSE_TYPES.concat(['person']);
  M.TYPE_LABEL = { review: 'Review', movie: 'Movie', tv: 'TV show', anime: 'Anime', manga: 'Manga', person: 'Person' };
  M.PLACEHOLDER = 'images/6581a2d5e138528f8e62d835_Placeholder%20Image.png';

  // Typed error so the UI can explain what went wrong and what to do.
  function ApiError(kind, message, extra) {
    var e = new Error(message);
    e.name = 'ApiError';
    e.kind = kind; // config | network | timeout | auth | ratelimit | notfound | http | malformed
    if (extra) for (var k in extra) e[k] = extra[k];
    return e;
  }
  M.ApiError = ApiError;

  // Only http(s) and site-relative URLs may reach href/src attributes.
  // Control characters and backslashes are refused outright: browsers strip tabs/newlines
  // inside a scheme ("java<TAB>script:") and treat a slash-backslash prefix like "//host".
  var UNSAFE_START = /[\u0000- \u007f\x5c]/;
  var UNSAFE_ANY = /[\u0000-\u001f\u007f\x5c]/;
  M.safeUrl = function (u) {
    if (typeof u !== 'string' || !u) return '';
    if (UNSAFE_START.test(u.charAt(0)) || UNSAFE_ANY.test(u)) return '';
    if (/^https?:\/\//i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.indexOf('//') === 0) return '';
    return u;
  };

  // Short-lived in-memory cache of in-flight/finished promises: dedupes identical requests and
  // makes back/forward and filter toggling instant. Failures are never cached.
  var memo = {};
  M.memo = function (key, ttlMs, fn) {
    var hit = memo[key];
    if (hit && Date.now() - hit.t < ttlMs) return hit.p;
    var p = fn();
    memo[key] = { t: Date.now(), p: p };
    p.catch(function () { if (memo[key] && memo[key].p === p) delete memo[key]; });
    var keys = Object.keys(memo);
    if (keys.length > 80) delete memo[keys[0]];
    return p;
  };

  // DOM builder. Text is always set via textContent, never innerHTML.
  M.h = function (tag, attrs, kids) {
    var el = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') el.textContent = v;
      else if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'href' || k === 'src') { var s = M.safeUrl(v); if (s) el.setAttribute(k, s); }
      else el.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) {
      if (c == null || c === false) return;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return el;
  };

  M.clear = function (el) { while (el.firstChild) el.removeChild(el.firstChild); };

  M.stripHtml = function (s) {
    if (typeof s !== 'string') return '';
    var doc = new DOMParser().parseFromString(s.replace(/<br\s*\/?>/gi, '\n'), 'text/html');
    return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  };
  M.truncate = function (s, n) {
    s = typeof s === 'string' ? s : '';
    return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
  };
  M.str = function (v, max) { return typeof v === 'string' ? v.slice(0, max || 2000) : ''; };
  M.num = function (v) {
    if (v === null || v === undefined || v === '') return null;
    v = Number(v);
    return isFinite(v) ? v : null;
  };
  M.ratingText = function (r) {
    return r == null ? '–' : (Math.round(r * 10) / 10).toFixed(r % 1 === 0 ? 0 : 1);
  };

  // fetch -> JSON with timeout and typed errors.
  M.fetchJson = function (url, opts, timeoutMs) {
    opts = opts || {};
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs || 12000) : null;
    if (ctl) opts.signal = ctl.signal;
    return fetch(url, opts).then(function (res) {
      if (res.status === 429) {
        var ra = Number(res.headers.get('Retry-After'));
        throw ApiError('ratelimit', 'Rate limit reached', { retryAfter: isFinite(ra) && ra > 0 ? ra : 60 });
      }
      if (res.status === 401 || res.status === 403) throw ApiError('auth', 'Credentials rejected (HTTP ' + res.status + ')');
      if (res.status === 404) throw ApiError('notfound', 'Not found');
      // The timeout stays armed while the body downloads, so a stalled body cannot hang the UI.
      return res.text().then(function (text) {
        var data;
        try { data = JSON.parse(text); } catch (e) { data = undefined; }
        if (!res.ok) throw ApiError('http', 'Request failed (HTTP ' + res.status + ')', { data: data });
        if (data === undefined) throw ApiError('malformed', 'The server sent a response that is not valid JSON');
        return data;
      });
    }).then(function (data) {
      if (timer) clearTimeout(timer);
      return data;
    }, function (err) {
      if (timer) clearTimeout(timer);
      if (err && err.name === 'ApiError') throw err;
      if (err && err.name === 'AbortError') throw ApiError('timeout', 'The request timed out');
      throw ApiError('network', 'Network request failed');
    });
  };

  // URL state: filters live in the query string so refresh/back/forward work.
  M.params = function () {
    var p = new URLSearchParams(location.search), o = {};
    p.forEach(function (v, k) { o[k] = v; });
    return o;
  };
  M.writeParams = function (obj, push) {
    var p = new URLSearchParams();
    Object.keys(obj).forEach(function (k) { if (obj[k] !== '' && obj[k] != null) p.set(k, obj[k]); });
    var url = location.pathname + (p.toString() ? '?' + p.toString() : '');
    if (url !== location.pathname + location.search) history[push ? 'pushState' : 'replaceState'](null, '', url);
  };

  // Stable detail URL for any content item (relative to the site root).
  M.detailUrl = function (item) {
    if (item.type === 'person') return 'person.html?id=' + encodeURIComponent(item.id);
    if (item.type === 'review') return item.url || 'review/' + encodeURIComponent(item.id) + '.html';
    return 'title.html?type=' + encodeURIComponent(item.type) + '&id=' + encodeURIComponent(item.id);
  };

  // Coerce any provider object into the internal content model:
  // { key, type, id, title, poster, backdrop, overview, genres[], rating (0-10 | null), year, source, url }
  M.model = function (o) {
    var type = M.TYPES.indexOf(o.type) >= 0 ? o.type : 'review';
    var item = {
      type: type,
      id: String(o.id == null ? '' : o.id).slice(0, 80),
      title: M.str(o.title, 300) || 'Untitled',
      poster: M.safeUrl(M.str(o.poster, 600)),
      backdrop: M.safeUrl(M.str(o.backdrop, 600)),
      overview: M.str(o.overview, 4000),
      genres: Array.isArray(o.genres) ? o.genres.filter(function (g) { return typeof g === 'string'; }).slice(0, 12) : [],
      rating: M.num(o.rating),
      year: o.year ? String(o.year).slice(0, 4) : '',
      source: M.str(o.source, 20) || type,
      url: M.str(o.url, 300)
    };
    item.key = type + '-' + item.id;
    return item;
  };
})();
