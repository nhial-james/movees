// Watchlist and history, persisted in localStorage.
// Entries: { key: 'movie-603', t: <ms>, snap: <content model subset> | null }.
// Stored data is untrusted: every read is validated, bad entries are dropped.
(function () {
  var M = window.Movees;
  var KEYS = { watchlist: 'movees.watchlist', history: 'movees.history', progress: 'movees.progress' };
  var HISTORY_LIMIT = 100;
  var KEY_RE = /^(review|movie|tv|anime|manga)-[A-Za-z0-9_-]{1,80}$/;

  function snapshot(item) {
    return {
      type: item.type, id: item.id, title: item.title, poster: item.poster,
      overview: M.truncate(item.overview, 300), genres: (item.genres || []).slice(0, 4),
      rating: item.rating, year: item.year, url: item.url || ''
    };
  }

  function clean(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var key = raw.key;
    // Entries written by the first version of the site: { slug, added|viewed }.
    if (typeof key !== 'string' && typeof raw.slug === 'string') key = 'review-' + raw.slug;
    if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
    var t = M.num(raw.t != null ? raw.t : raw.added != null ? raw.added : raw.viewed);
    var snap = null;
    if (raw.snap && typeof raw.snap === 'object') {
      var type = key.split('-')[0];
      snap = M.model(Object.assign({}, raw.snap, { type: type, id: key.slice(type.length + 1) }));
      snap.url = type === 'review' ? M.str(raw.snap.url, 300) : '';
    }
    // Only reviews can be rebuilt without a snapshot (from data/reviews.json); anything else would be
    // invisible in the UI yet still occupy storage, so it is dropped.
    if (!snap && key.indexOf('review-') !== 0) return null;
    return { key: key, t: t == null ? 0 : t, snap: snap };
  }

  function read(name) {
    var data;
    try { data = JSON.parse(localStorage.getItem(KEYS[name])); } catch (e) { return []; }
    if (!Array.isArray(data)) return [];
    var seen = {}, out = [];
    data.forEach(function (raw) {
      var e = clean(raw);
      if (e && !seen[e.key]) { seen[e.key] = 1; out.push(e); }
    });
    return out;
  }
  function write(name, list) {
    try { localStorage.setItem(KEYS[name], JSON.stringify(list)); return true; } catch (e) { return false; }
  }
  // ---- Watch progress (what the visitor opened in the watch page) ----------------------------------------
  // One entry per movie or TV show: { key, type, id, season, episode, src, t (last opened), started, done, snap }.
  // Embedded players do not report playback position or completion to the page, so only what the visitor did is recorded:
  // "opened", "which episode", "marked watched". Stored data is untrusted and re-validated on every read.
  var PROGRESS_LIMIT = 60;
  function cleanProgress(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var type = raw.type === 'tv' ? 'tv' : raw.type === 'movie' ? 'movie' : '';
    var id = String(raw.id == null ? '' : raw.id);
    if (!type || !/^[1-9]\d{0,8}$/.test(id) || raw.key !== type + '-' + id) return null;
    var season = type === 'tv' ? M.num(raw.season) : null, episode = type === 'tv' ? M.num(raw.episode) : null;
    if (type === 'tv' && (!Number.isInteger(season) || season < 0 || season > 99 || !Number.isInteger(episode) || episode < 1 || episode > 9999)) return null;
    var snap = raw.snap && typeof raw.snap === 'object' ? M.model(Object.assign({}, raw.snap, { type: type, id: id })) : null;
    if (!snap) return null;
    return { key: raw.key, type: type, id: id, season: season, episode: episode, src: /^[a-z0-9-]{2,40}$/.test(raw.src || '') ? raw.src : '',
      t: M.num(raw.t) || 0, started: M.num(raw.started) || M.num(raw.t) || 0, done: raw.done === true, snap: snap,
      // playback position in seconds: only ever written for sources whose player Movees can read (native video)
      pos: M.num(raw.pos) > 0 && M.num(raw.pos) < 1e6 ? M.num(raw.pos) : 0, dur: M.num(raw.dur) > 0 && M.num(raw.dur) < 1e6 ? M.num(raw.dur) : 0 };
  }
  function readProgress() {
    var data;
    try { data = JSON.parse(localStorage.getItem(KEYS.progress)); } catch (e) { return []; }
    if (!Array.isArray(data)) return [];
    var seen = {}, out = [];
    data.forEach(function (raw) { var e = cleanProgress(raw); if (e && !seen[e.key]) { seen[e.key] = 1; out.push(e); } });
    return out.sort(function (a, b) { return b.t - a.t; });
  }
  function notify() { document.dispatchEvent(new CustomEvent('movees:library')); }

  M.store = {
    watchlist: {
      list: function () { return read('watchlist'); },
      has: function (key) { return read('watchlist').some(function (e) { return e.key === key; }); },
      // Returns true when the item is now in the watchlist, false when it was removed,
      // and null when the browser refused to store the change (storage blocked or full).
      toggle: function (item) {
        var list = read('watchlist');
        var i = list.findIndex(function (e) { return e.key === item.key; });
        if (i >= 0) list.splice(i, 1);
        else list.unshift({ key: item.key, t: Date.now(), snap: snapshot(item) });
        if (!write('watchlist', list)) return null;
        notify();
        return i < 0;
      },
      remove: function (key) {
        write('watchlist', read('watchlist').filter(function (e) { return e.key !== key; })); notify();
      }
    },
    history: {
      list: function () { return read('history'); },
      // A revisit moves the entry to the top and refreshes its time (no duplicates).
      record: function (item) {
        var list = read('history').filter(function (e) { return e.key !== item.key; });
        list.unshift({ key: item.key, t: Date.now(), snap: snapshot(item) });
        write('history', list.slice(0, HISTORY_LIMIT)); notify();
      },
      remove: function (key) {
        write('history', read('history').filter(function (e) { return e.key !== key; })); notify();
      },
      clear: function () { write('history', []); notify(); }
    },
    progress: {
      list: function () { return readProgress(); },
      get: function (key) { return readProgress().filter(function (e) { return e.key === key; })[0] || null; },
      // Called when the watch page opens a movie or episode. Opening a different episode starts a new "not finished" entry;
      // reopening the same one keeps its start time and watched flag. Returns false when storage refused the write.
      open: function (item, at) {
        at = at || {};
        var list = readProgress(), prev = list.filter(function (e) { return e.key === item.key; })[0];
        var same = prev && prev.season === (at.season == null ? null : at.season) && prev.episode === (at.episode == null ? null : at.episode);
        var now = Date.now();
        var next = { key: item.key, type: item.type, id: item.id, season: item.type === 'tv' ? at.season : null, episode: item.type === 'tv' ? at.episode : null,
          src: at.src || (prev && prev.src) || '', t: now, started: same ? prev.started : now, done: same ? prev.done : false, snap: snapshot(item),
          pos: same ? prev.pos : 0, dur: same ? prev.dur : 0 };
        var clean = cleanProgress(next);
        if (!clean) return false;
        list = list.filter(function (e) { return e.key !== item.key; });
        list.unshift(clean);
        var ok = write('progress', list.slice(0, PROGRESS_LIMIT)); notify(); return ok;
      },
      // Save the playback position of the title/episode currently open (ignored if the entry moved to another episode).
      setPosition: function (key, season, episode, pos, dur) {
        var list = readProgress(), e = list.filter(function (x) { return x.key === key; })[0];
        if (!e || (e.type === 'tv' && (e.season !== season || e.episode !== episode)) || !(pos >= 0) || !(dur > 0)) return false;
        e.pos = Math.floor(pos); e.dur = Math.floor(dur); e.t = Date.now();
        if (pos / dur > 0.95) e.done = true;
        var ok = write('progress', list); return ok;
      },
      markWatched: function (key, done) {
        var list = readProgress(), e = list.filter(function (x) { return x.key === key; })[0];
        if (!e) return false;
        e.done = done !== false;
        var ok = write('progress', list); notify(); return ok;
      },
      remove: function (key) { write('progress', readProgress().filter(function (e) { return e.key !== key; })); notify(); },
      clear: function () { write('progress', []); notify(); }
    },
    // Turn a stored entry into a displayable content item (null if unrecoverable).
    toItem: function (entry, reviewsByKey) {
      if (entry.snap) return entry.snap.type === 'review' && reviewsByKey && reviewsByKey[entry.key] ? reviewsByKey[entry.key] : Object.assign(entry.snap, { key: entry.key });
      return reviewsByKey && reviewsByKey[entry.key] ? reviewsByKey[entry.key] : null;
    }
  };

  window.addEventListener('storage', function (e) {
    if (e.key === KEYS.watchlist || e.key === KEYS.history || e.key === KEYS.progress) notify();
  });
})();
