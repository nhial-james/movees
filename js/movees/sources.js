// Streaming sources for one movie or episode. The server (server/providers.mjs) decides which providers are enabled,
// in which order, and checks availability where a provider offers evidence (the Internet Archive). This module asks it,
// then turns each answer into something the player may load:
//   * "licensed" sources come with an embed URL from the server; it is accepted only if it is https://archive.org/embed/<id>.
//   * "gated" third-party hosts are usable only when js/config.js ALSO lists them in playback.enabled with a rights statement
//     (the owner's second key, see js/movees/playback.js); their URL is built client side from validated ids.
// A source is never shown as "available" unless the server returned evidence for it.
(function () {
  var M = window.Movees;
  var ARCHIVE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

  function licensedUrl(src) {
    try {
      var u = new URL(src.embedUrl);
      var m = /^\/embed\/([^/]+)$/.exec(u.pathname);
      return u.protocol === 'https:' && u.hostname === 'archive.org' && !u.port && !u.username && !u.password && !u.search && !u.hash && m && ARCHIVE_ID.test(decodeURIComponent(m[1])) ? u.href : '';
    } catch (e) { return ''; }
  }

  // Native media (played in Movees' own <video>): https only, on the hosts the licensed adapters use, or on the origin the server
  // declares for the owner's library (the Content-Security-Policy media-src is the final gate in the browser).
  function mediaOk(u, src) {
    try {
      var x = new URL(u);
      if (x.protocol !== 'https:' || x.username || x.password || x.port || x.hash) return false;
      if (src.id === 'internet-archive') return (x.hostname === 'archive.org' || /\.archive\.org$/.test(x.hostname)) && /^\/download\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\//.test(x.pathname);
      if (src.id === 'wikimedia-commons') return x.hostname === 'upload.wikimedia.org' && /^\/wikipedia\/commons\//.test(x.pathname);
      if (src.id === 'owner-library') return !!src.mediaOrigin && x.origin === src.mediaOrigin;
    } catch (e) { /* invalid */ }
    return false;
  }
  var MIMES = /^video\/(mp4|webm|ogg)$/;

  function usable(item, at, src) {
    if (src.kind === 'licensed' || src.kind === 'owned') {
      if (src.status !== 'available') return null;
      var m = src.media && MIMES.test(src.media.mime || '') && mediaOk(src.media.url, src) ? src.media : null;
      if (m) {
        var qs = (Array.isArray(src.qualities) ? src.qualities : []).filter(function (q) { return q && /^[0-9a-z]{3,10}$/.test(q.label || '') && MIMES.test(q.mime || '') && mediaOk(q.url, src); })
          .map(function (q) { return { label: q.label, url: q.url, mime: q.mime }; });
        return Object.assign({}, src, { url: m.url, playback: 'native', media: { url: m.url, mime: m.mime }, qualities: qs, embed: licensedUrl(src) });
      }
      var url = src.kind === 'licensed' ? licensedUrl(src) : '';
      return url ? Object.assign({}, src, { url: url, playback: 'iframe' }) : null;
    }
    // A third-party host reaches this point only if the administrator enabled it WITH a rights statement (server-enforced).
    if (src.kind !== 'gated' || !M.playback || !src.rightsStatement) return null;
    var url2 = item.type === 'movie' ? M.playback.movieUrl(src.id, item.id) : M.playback.tvUrl(src.id, item.id, at.season, at.episode);
    return url2 ? Object.assign({}, src, { url: url2, playback: 'iframe', rightsStatement: src.rightsStatement }) : null;
  }

  M.sources = {
    // Resolves { identifiers, sources: [{ id, name, kind, status, url, capabilities, evidence?, reason?, isDefault, ... }] }.
    // Rejects with a typed error (config: no server; network/timeout/http: server unreachable). Identifiers already on the item
    // are reused; no metadata request is made here.
    // fresh: true skips this browser's short-lived cache (used by "check again" after a failed availability check).
    load: function (item, at, fresh) {
      at = at || {};
      var q = { type: item.type, tmdb: item.id };
      if (item.imdbId) q.imdb = item.imdbId;
      if (item.type === 'tv') { q.season = String(at.season); q.episode = String(at.episode); }
      if (item.detail && item.detail.runtime) q.runtime = String(Math.round(item.detail.runtime));
      if (fresh) q.r = String(Date.now());
      return M.api.get('/sources', q, 300000).then(function (res) {
        var list = res && Array.isArray(res.sources) ? res.sources : [];
        var out = [];
        list.forEach(function (src) {
          if (!src || typeof src.id !== 'string' || !/^[a-z0-9-]{2,40}$/.test(src.id)) return;
          var u = usable(item, at, src);
          // Unavailable licensed sources are still listed so the visitor sees WHY nothing plays from them.
          if (u) out.push(u);
          else if ((src.kind === 'licensed' || src.kind === 'owned') && (src.status === 'unavailable' || src.status === 'error')) out.push(Object.assign({}, src, { url: '' }));
        });
        return { identifiers: res.identifiers || {}, pending: Number(res.pendingAuthorization) || 0, sources: out };
      });
    },
    // Title status for the details page: available (a source can play it), error (a check failed: provider temporarily unavailable),
    // none (no authorized source), with the count of providers awaiting authorization. Never rejects: null when streaming is not connected.
    summary: function (item, at) {
      return M.sources.load(item, at).then(function (r) {
        var playable = r.sources.filter(function (s) { return s.url; });
        var confirmed = playable.filter(function (s) { return s.status === 'available'; });
        var failed = r.sources.some(function (s) { return s.status === 'error'; });
        return { state: confirmed.length ? 'available' : failed ? 'temporarily-unavailable' : playable.length ? 'unverified' : 'none', pending: r.pending,
          playable: playable.length, confirmed: confirmed.length, sources: r.sources };
      }, function () { return null; });
    },
    // Batch availability for a row of cards: { id: 'available' | 'none' | 'error' }. Cached; never rejects (null = unknown).
    availability: function (type, ids) {
      var clean = ids.filter(function (i) { return /^[1-9]\d{0,8}$/.test(String(i)); }).map(String);
      if (!clean.length || !M.api.base()) return Promise.resolve(null);
      return M.api.get('/availability', { type: type, ids: clean.slice(0, 40).join(',') }, 300000).then(function (r) { return r && r.availability || null; }, function () { return null; });
    }
  };
})();
