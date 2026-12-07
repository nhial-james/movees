// Editorial reviews, loaded from data/reviews.json (regenerate with tools/build_reviews.py).
(function () {
  var M = window.Movees;
  var cache;

  M.reviews = {
    load: function () {
      if (!cache) {
        cache = M.fetchJson(M.base + 'data/reviews.json', {}, 8000).then(function (data) {
          if (!Array.isArray(data)) throw M.ApiError('malformed', 'data/reviews.json must be a list');
          var list = data.filter(function (r) { return r && typeof r === 'object' && r.id; }).map(function (r) {
            var m = M.model(Object.assign({}, r, { type: 'review', source: 'review' }));
            m.url = M.str(r.url, 300) || 'review/' + encodeURIComponent(r.id) + '.html';
            return m;
          });
          list.byKey = {};
          list.forEach(function (r) { list.byKey[r.key] = r; });
          return list;
        }).catch(function (err) {
          cache = null;
          if (err.kind === 'network' && location.protocol === 'file:') {
            throw M.ApiError('network', 'Open the site through a local web server (python -m http.server 8080); browsers block file:// data loading.');
          }
          throw err;
        });
      }
      return cache;
    },
    genres: function () {
      return M.reviews.load().then(function (list) {
        var g = {};
        list.forEach(function (r) { r.genres.forEach(function (x) { g[x] = 1; }); });
        return Object.keys(g).sort().map(function (n) { return { value: n, label: n }; });
      });
    },
    // Local search/filter/sort. One page: reviews are a small editorial set.
    query: function (o) {
      return M.reviews.load().then(function (list) {
        var terms = (o.q || '').toLowerCase().split(/\s+/).filter(Boolean);
        var out = list.filter(function (r) {
          var hay = [r.title, r.overview, r.genres.join(' ')].join(' ').toLowerCase();
          return terms.every(function (t) { return hay.indexOf(t) !== -1; }) &&
                 (!o.genre || r.genres.indexOf(o.genre) !== -1) &&
                 (r.rating || 0) >= (o.minRating || 0);
        });
        out.sort(function (a, b) {
          if (o.sort === 'rating') return (b.rating || 0) - (a.rating || 0);
          if (o.sort === 'title-desc') return b.title.localeCompare(a.title);
          return a.title.localeCompare(b.title);
        });
        return { items: out, hasNext: false, total: out.length };
      });
    }
  };
})();
