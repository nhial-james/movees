// Page controllers. Each page's HTML declares its role with a data-movees-* attribute.
(function () {
  var M = window.Movees, h = M.h, ui = M.ui;

  var SORTS = {
    review: [['title', 'Title A–Z'], ['title-desc', 'Title Z–A'], ['rating', 'Highest rated']],
    movie: [['popularity', 'Most popular'], ['rating', 'Highest rated'], ['newest', 'Newest']],
    tv: [['popularity', 'Most popular'], ['rating', 'Highest rated'], ['newest', 'Newest']],
    anime: [['popularity', 'Most popular'], ['rating', 'Highest rated'], ['trending', 'Trending'], ['newest', 'Newest'], ['title', 'Title A–Z']],
    manga: [['popularity', 'Most popular'], ['rating', 'Highest rated'], ['trending', 'Trending'], ['newest', 'Newest'], ['title', 'Title A–Z']]
  };
  var PLURAL = { review: 'Reviews', movie: 'Movies', tv: 'TV shows', anime: 'Anime', manga: 'Manga', person: 'People' };
  // Well-known TMDB network ids (https://www.themoviedb.org/network/<id>) offered as a TV filter.
  var NETWORKS = [['213', 'Netflix'], ['49', 'HBO'], ['2739', 'Disney+'], ['1024', 'Prime Video'], ['2552', 'Apple TV+'], ['453', 'Hulu'], ['4', 'BBC One'], ['6', 'NBC'], ['16', 'CBS'], ['2', 'ABC']];
  // Streaming services offered as "Pick a service" on the home page and as a filter on Movies/TV (TMDB/JustWatch provider ids, per region).
  var SERVICES = {
    US: [['8', 'Netflix'], ['9', 'Prime Video'], ['337', 'Disney+'], ['1899', 'HBO Max'], ['350', 'Apple TV+'], ['15', 'Hulu'], ['2303|2616|531', 'Paramount+'], ['386', 'Peacock'], ['283', 'Crunchyroll'], ['73', 'Tubi']],
    KE: [['8', 'Netflix'], ['119', 'Prime Video'], ['283', 'Crunchyroll'], ['704', 'IROKOTV'], ['232', 'Zee5'], ['538', 'Plex']]
  };
  function services() {
    var r = String(((M.config && M.config.tmdb) || {}).region || 'US').toUpperCase();
    return SERVICES[r] || SERVICES.US;
  }
  var STATUSES = [['0', 'Returning series'], ['3', 'Ended'], ['4', 'Canceled'], ['2', 'In production'], ['1', 'Planned'], ['5', 'Pilot']];
  function inList(list, v) { return list.some(function (x) { return x[0] === v; }); }

  function source(type) {
    return type === 'review' ? M.reviews : (type === 'movie' || type === 'tv') ? M.tmdb : M.anilist;
  }
  function list(type, o) {
    // People come from TMDB's multi-search (GET /search/multi), filtered to person results.
    if (type === 'person') return M.tmdb.multi(o.q, 1).then(function (r) { return { items: r.items.filter(function (i) { return i.type === 'person'; }), hasNext: false, total: null }; });
    return type === 'review' ? M.reviews.query(o) : source(type).list(type, o);
  }
  function genreOptions(type) {
    if (type === 'review') return M.reviews.genres();
    return source(type).genres(type);
  }
  function opt(value, label) { return h('option', { value: value, text: label }); }
  function setOptions(select, pairs, keep) {
    M.clear(select);
    pairs.forEach(function (p) { select.appendChild(opt(p[0], p[1])); });
    if (keep != null) select.value = keep;
  }
  function field(root, name) { return root.querySelector('[data-f="' + name + '"]'); }
  function show(el, on) { var w = el.closest('.form-field-wrapper') || el; w.style.display = on ? '' : 'none'; }
  function ago(t) {
    var s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return new Date(t).toLocaleDateString();
  }

  // ---- Explorer: search + browse + category pages ---------------------------
  function explorer(root) {
    var lock = root.getAttribute('data-movees-lock') || '';
    var mode = root.getAttribute('data-movees-explorer');
    var defaultType = lock || (mode === 'search' ? 'all' : 'review');
    var f = { type: field(root, 'type'), q: field(root, 'q'), genre: field(root, 'genre'), rating: field(root, 'rating'), sort: field(root, 'sort'), year: field(root, 'year'), network: field(root, 'network'), status: field(root, 'status') };
    var results = root.querySelector('[data-movees-results]');
    var more = root.querySelector('[data-movees-more]');
    var count = root.querySelector('[data-movees-count]');
    var form = root.querySelector('form');
    var st, page, token = 0, grid = null, genres = [];

    function readUrl() {
      var p = M.params();
      var type = lock || (p.type === 'all' && mode === 'search' ? 'all' : M.BROWSE_TYPES.indexOf(p.type) >= 0 ? p.type : defaultType);
      var r = Number(p.rating);
      st = {
        type: type, q: (p.q || '').trim().slice(0, 100), genre: (p.genre || '').slice(0, 60),
        rating: [5, 6, 7, 8, 9].indexOf(r) >= 0 ? String(r) : '',
        sort: (SORTS[type] || []).some(function (s) { return s[0] === p.sort; }) ? p.sort : '',
        year: (type === 'movie' || type === 'tv') && /^[0-9]{4}$/.test(p.year || '') && p.year >= '1880' && p.year <= '2100' ? p.year : '',
        network: type === 'tv' && inList(NETWORKS, p.network) ? p.network : '',
        status: type === 'tv' && inList(STATUSES, p.status) ? p.status : '',
        provider: (type === 'movie' || type === 'tv') && inList(services(), p.provider) ? p.provider : ''
      };
    }
    function writeUrl(push) {
      var o = { q: st.q, genre: st.genre, rating: st.rating, sort: st.sort, year: st.year, network: st.network, status: st.status, provider: st.provider };
      if (!lock && (st.type !== defaultType || mode === 'browse' || mode === 'search')) o.type = st.type === defaultType && mode !== 'search' ? '' : st.type;
      if (!lock && st.type === 'all') o.type = '';
      M.writeParams(o, push);
    }
    function syncFields() {
      f.q.value = st.q;
      if (f.type) { f.type.value = st.type; show(f.type, !lock); }
      var single = st.type !== 'all';
      show(f.genre, single); show(f.rating, single); show(f.sort, single);
      var tmdb = st.type === 'movie' || st.type === 'tv';
      if (f.year) { show(f.year, tmdb); f.year.value = st.year; }
      if (f.network) { show(f.network, st.type === 'tv'); setOptions(f.network, [['', 'Any network']].concat(NETWORKS), st.network); }
      if (f.status) { show(f.status, st.type === 'tv'); setOptions(f.status, [['', 'Any status']].concat(STATUSES), st.status); }
      if (single) {
        setOptions(f.sort, SORTS[st.type], st.sort || SORTS[st.type][0][0]);
        f.sort.disabled = (st.type === 'movie' || st.type === 'tv') && !!st.q;
        f.rating.value = st.rating;
        loadGenres();
      }
    }
    function loadGenres() {
      var type = st.type, want = st.genre;
      setOptions(f.genre, [['', 'All genres']], '');
      genreOptions(type).then(function (g) {
        if (type !== st.type) return;
        genres = g;
        setOptions(f.genre, [['', 'All genres']].concat(g.map(function (x) { return [x.value, x.label]; })), '');
        f.genre.value = g.some(function (x) { return x.value === want; }) ? want : '';
        if (f.genre.value !== want && want) { st.genre = ''; }
      }).catch(function () { /* the results panel reports the provider problem */ });
    }
    function genreLabel() {
      var m = genres.filter(function (g) { return g.value === st.genre; })[0];
      return m ? m.label : '';
    }
    function fields() {
      st.type = lock || (f.type && f.type.value) || defaultType;
      st.q = f.q.value.trim().slice(0, 100);
      st.genre = f.genre.value; st.rating = f.rating.value; st.sort = f.sort.value;
      var y = f.year ? f.year.value.trim() : '';
      st.year = (st.type === 'movie' || st.type === 'tv') && /^[0-9]{4}$/.test(y) ? y : '';
      st.network = st.type === 'tv' && f.network ? f.network.value : '';
      st.status = st.type === 'tv' && f.status ? f.status.value : '';
      if (st.type !== 'movie' && st.type !== 'tv') st.provider = '';
    }

    function setMore(show_, loader) {
      M.clear(more);
      if (!show_) return;
      more.appendChild(h('a', { href: '#', class: 'button w-button', onclick: function (e) { e.preventDefault(); loader(); } }, ['Load more']));
    }

    function run() {
      var my = ++token;
      page = 1; grid = null; M.clear(more); count.textContent = '';
      if (st.type === 'all') return runAll(my);
      // Active streaming-service filter (from "Pick a service"): say so, with a way out.
      var pnote = root.querySelector('[data-movees-provider]');
      if (!pnote) { pnote = h('div', { 'data-movees-provider': '' }); results.parentNode.insertBefore(pnote, results); }
      M.clear(pnote);
      var sv = services().filter(function (x) { return x[0] === st.provider; })[0];
      if (sv) {
        pnote.appendChild(h('div', { class: 'mv-chips margin-bottom margin-small' }, [
          h('span', { class: 'mv-chip', text: 'Streaming on ' + sv[1] }),
          h('a', { href: '#', class: 'text-color-gold text-size-small', style: 'align-self:center', text: 'Show all ×', onclick: function (e) { e.preventDefault(); st.provider = ''; writeUrl(true); run(); } })]));
      }
      ui.state(results, 'loading', 'Loading…');
      loadPage(my);
    }
    function loadPage(my) {
      var o = { q: st.q, genre: st.genre, genreLabel: genreLabel(), minRating: Number(st.rating) || 0, sort: st.sort, page: page, year: st.year, network: st.network, status: st.status, provider: st.provider };
      list(st.type, o).then(function (res) {
        if (my !== token) return;
        if (!grid) {
          M.clear(results);
          if (!res.items.length) {
            ui.state(results, 'empty', st.q ? 'No ' + PLURAL[st.type].toLowerCase() + ' match “' + st.q + '”. Try a different title or loosen the filters.' : 'Nothing matches these filters.');
            return;
          }
          grid = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
          results.appendChild(grid);
        }
        var firstNew = grid.children.length;
        res.items.forEach(function (i) { grid.appendChild(ui.card(i)); });
        // "Load more" removed the focused button; keyboard users continue from the first new card.
        if (page > 1 && grid.children[firstNew]) { var a = grid.children[firstNew].querySelector('a'); if (a) a.focus(); }
        var n = grid.children.length;
        count.textContent = res.total != null && res.hasNext ? 'Showing ' + n + ' of ' + res.total : n + (n === 1 ? ' title' : ' titles');
        setMore(res.hasNext, function () { page += 1; setMore(false); count.textContent += ' · loading…'; loadPage(my); });
        if (res.items.length === 0 && res.hasNext) { page += 1; loadPage(my); }
      }).catch(function (err) {
        if (my !== token) return;
        var retry = function () { if (!grid) { ui.state(results, 'loading', 'Loading…'); } loadPage(my); };
        if (!grid) ui.state(results, 'error', ui.errorText(err), err.kind === 'config' ? null : retry);
        else {
          page -= 1;
          setMore(false);
          more.appendChild(h('div', { class: 'w-dyn-empty', role: 'alert' }, [h('div', { text: ui.errorText(err) })]));
          more.appendChild(h('a', { href: '#', class: 'button w-button', onclick: function (e) { e.preventDefault(); page += 1; setMore(false); loadPage(my); } }, ['Try again']));
        }
      });
    }
    // Search page without a query: the message, plus this week's trending titles and people when TMDB is connected.
    function runTrending(my) {
      ui.state(results, 'empty', 'Type a title, genre or keyword to search reviews, movies, TV shows, people, anime and manga.');
      if (!M.tmdb.configured()) return;
      // Rows are placed in a fixed order up front and filled when their request finishes (arrival order must not decide layout).
      [['Trending this week', 'all'], ['Trending people', 'person']].forEach(function (row) {
        var slot = h('div', { class: 'margin-top margin-medium', hidden: true });
        results.appendChild(slot);
        M.tmdb.trending(row[1]).then(function (res) {
          if (my !== token || st.q || !res.items.length) return;
          slot.appendChild(h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h4', text: row[0] })]));
          slot.appendChild(ui.grid(res.items.slice(0, 6)));
          slot.hidden = false;
        }).catch(function () { /* the message above already explains what to do */ });
      });
    }
    function runAll(my) {
      M.clear(results);
      if (!st.q) { return runTrending(my); }
      ['review', 'movie', 'tv', 'person', 'anime', 'manga'].forEach(function (type) {
        var body = h('div');
        var head = h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h4', text: PLURAL[type] })]);
        results.appendChild(h('div', { class: 'margin-bottom margin-medium' }, [head, body]));
        ui.state(body, 'loading', 'Searching…');
        list(type, { q: st.q, page: 1, perPage: 6 }).then(function (res) {
          if (my !== token) return;
          M.clear(body);
          if (!res.items.length) { ui.state(body, 'empty', 'No ' + PLURAL[type].toLowerCase() + ' found.'); return; }
          body.appendChild(ui.grid(res.items.slice(0, 6)));
          if (type !== 'person' && (type !== 'review' || res.items.length > 6)) {
            body.appendChild(h('div', { class: 'margin-top margin-small' }, [h('a', { class: 'button is-link w-inline-block', href: M.base + 'search.html?type=' + type + '&q=' + encodeURIComponent(st.q) }, [
              h('div', { class: 'text-color-gold', text: 'See all ' + PLURAL[type].toLowerCase() + ' →' })])]));
          }
        }).catch(function (err) {
          if (my !== token) return;
          ui.state(body, 'error', ui.errorText(err));
        });
      });
    }

    var timer;
    f.q.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { fields(); writeUrl(false); syncFields(); run(); }, 350);
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); clearTimeout(timer); fields(); writeUrl(true); syncFields(); run(); });
    [f.type, f.genre, f.rating, f.sort, f.year, f.network, f.status].forEach(function (el) {
      if (!el) return;
      el.addEventListener('change', function () {
        var prevType = st.type;
        fields();
        if (st.type !== prevType) { st.genre = ''; st.sort = ''; st.year = ''; st.network = ''; st.status = ''; }
        writeUrl(true); syncFields(); run();
      });
    });
    window.addEventListener('popstate', function () { readUrl(); syncFields(); run(); });

    if (f.type && mode !== 'search') { var all = f.type.querySelector('option[value="all"]'); if (all) all.remove(); }
    readUrl(); syncFields(); run();
  }

  // ---- Watchlist and history ----------------------------------------------------
  function library(root) {
    var kind = root.getAttribute('data-movees-library');
    var results = root.querySelector('[data-movees-results]');
    var count = root.querySelector('[data-movees-count]');
    var typeSel = root.querySelector('[data-f="type"]');
    var clearBtn = root.querySelector('[data-movees-clear]');
    var store = M.store[kind];
    var reviews = null;
    var cwHost = root.querySelector('[data-movees-continue]');
    if (cwHost && kind === 'history') continueRow(cwHost, { limit: 12 });

    function draw() {
      var all = store.list();
      var t = typeSel ? typeSel.value : '';
      var items = [];
      all.forEach(function (e) {
        var item = M.store.toItem(e, reviews && reviews.byKey);
        if (item && (!t || item.type === t)) items.push({ item: item, t: e.t });
      });
      M.clear(results);
      if (clearBtn) clearBtn.style.display = all.length ? '' : 'none';
      count.textContent = items.length + (items.length === 1 ? ' title' : ' titles');
      if (!items.length) {
        ui.state(results, 'empty', all.length ? 'Nothing of that type here.' : (kind === 'watchlist'
          ? 'Your watchlist is empty. Use “+ Watchlist” on any title to save it here.'
          : 'Nothing here yet. Titles you open will appear in your history.'));
        return;
      }
      var g = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
      items.forEach(function (x) {
        var c = ui.card(x.item, { remove: { label: kind === 'watchlist' ? 'Remove ✕' : 'Remove from history ✕', fn: function (it) { store.remove(it.key); if (kind === 'history') M.store.progress.remove(it.key); } } });
        var inner = c.querySelector('.padding-leftandright');
        if (inner) inner.appendChild(h('div', { class: 'text-size-small', text: (kind === 'watchlist' ? 'Saved ' : 'Viewed ') + ago(x.t) }));
        g.appendChild(c);
      });
      results.appendChild(g);
      ui.avail(g);
    }
    if (clearBtn) clearBtn.addEventListener('click', function (e) {
      e.preventDefault();
      if (window.confirm('Clear your entire viewing history, including Continue watching?')) { store.clear(); if (kind === 'history') M.store.progress.clear(); }
    });
    if (typeSel) typeSel.addEventListener('change', draw);
    document.addEventListener('movees:library', draw);
    // Reviews supply fresh metadata for review entries; others render from stored snapshots.
    M.reviews.load().then(function (r) { reviews = r; }, function () { reviews = null; }).then(draw);
  }

  // ---- Continue watching ---------------------------------------------------------
  // Titles opened in the watch page, newest first. Only what the visitor did is known (opened, episode, marked watched):
  // embedded players report no playback position, so no percentage or "x minutes left" is ever shown.
  // For a TV show whose current episode is marked watched, the card offers the next episode instead.
  function continueRow(host, opts) {
    opts = opts || {};
    function draw() {
      M.clear(host);
      var list = M.store.progress.list().filter(function (e) { return !(opts.hideDone && e.done && e.type === 'movie'); });
      if (!list.length) { host.hidden = true; return; }
      host.hidden = false;
      var g = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
      list.slice(0, opts.limit || 8).forEach(function (e) {
        var href = 'watch.html?type=' + e.type + '&id=' + e.id + (e.type === 'tv' ? '&s=' + e.season + '&e=' + e.episode : '');
        var where = e.type === 'tv' ? 'S' + e.season + ' · E' + e.episode : 'Movie';
        var label = e.done ? (e.type === 'tv' ? 'Watch next episode →' : 'Watch again →') : 'Continue watching →';
        var card = ui.eventCard({ title: e.snap.title, image: e.snap.poster, meta: where + (e.done ? ' · watched' : '') + ' · last opened ' + ago(e.t), internal: href, label: label });
        var wrapBtns = card.querySelector('.reviews-blog-list-button-wrapper');
        if (wrapBtns) {
          if (e.done && e.type === 'tv') wrapBtns.firstChild.setAttribute('href', M.base + 'watch.html?type=tv&id=' + e.id);   // the watch page picks the next episode
          wrapBtns.appendChild(h('a', { href: '#', class: 'button is-link w-inline-block', onclick: function (ev) { ev.preventDefault(); M.store.progress.remove(e.key); } }, [h('div', { class: 'text-color-gold', text: 'Remove ✕' })]));
        }
        g.appendChild(card);
      });
      host.appendChild(h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h4', text: 'Continue watching' })]));
      host.appendChild(g);
      host.appendChild(h('p', { class: 'text-size-small', text: 'Stored in this browser only. Movees cannot see playback position inside a provider’s player, so it remembers which title and episode you opened.' }));
    }
    document.addEventListener('movees:library', draw);
    draw();
  }

  // ---- Home hero: latest movies (in cinemas) and shows (airing now), sliding --------------
  function hero(root) {
    if (!M.tmdb.configured()) return;   // the static hero stays as it is
    Promise.all(['movie', 'tv'].map(function (type) {
      return M.tmdb.latest(type).then(function (r) { return r.items; }).catch(function () { return []; });
    })).then(function (lists) {
      var items = [], m = lists[0].filter(ok), t = lists[1].filter(ok);
      // interleave movies and shows, 10 slides at most
      for (var i = 0; items.length < 10 && (i < m.length || i < t.length); i++) {
        if (m[i]) items.push(m[i]);
        if (t[i] && items.length < 10) items.push(t[i]);
      }
      if (items.length) build(items);
    });
    function ok(i) { return i && i.backdrop && i.title; }

    function build(items) {
      var cur = 0, timer = null, reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      var track = h('div', { class: 'mv-hero-track', 'aria-live': 'polite' });
      var dots = h('div', { class: 'mv-hero-dots', role: 'tablist', 'aria-label': 'Choose a slide' });
      var slides = items.map(function (it, n) {
        var meta = [it.type === 'movie' ? 'Movie · in cinemas' : 'TV show · new episodes', it.year, it.rating ? '★ ' + it.rating.toFixed(1) : ''].filter(Boolean).join(' · ');
        var slide = h('div', { class: 'mv-hero-slide' + (n === 0 ? ' is-active' : ''), role: 'group', 'aria-roledescription': 'slide', 'aria-label': (n + 1) + ' of ' + items.length + ': ' + it.title, 'aria-hidden': n === 0 ? 'false' : 'true' }, [
          h('img', { class: 'mv-hero-bg', src: it.backdrop, alt: '', loading: n === 0 ? 'eager' : 'lazy' }),
          h('div', { class: 'mv-hero-shade' }),
          h('div', { class: 'padding-global mv-hero-inner' }, [h('div', { class: 'container-large' }, [h('div', { class: 'max-width-medium' }, [
            h('div', { class: 'mv-hero-meta text-color-gold', text: meta }),
            h('h2', { class: 'heading-style-h1 text-color-white', text: it.title }),
            h('p', { class: 'text-size-medium text-color-white mv-hero-overview', text: it.overview || '' }),
            h('div', { class: 'header-button-row mv-hero-buttons' }, [
              h('a', { class: 'button w-button', href: M.base + 'watch.html?type=' + it.type + '&id=' + encodeURIComponent(it.id), text: '▶ Play now', tabindex: n === 0 ? '0' : '-1' }),
              h('a', { class: 'button is-secondary w-button', href: M.base + M.detailUrl(it), text: 'Details', tabindex: n === 0 ? '0' : '-1' })
            ])
          ])])])
        ]);
        track.appendChild(slide);
        var dot = h('button', { type: 'button', class: 'mv-hero-dot', role: 'tab', 'aria-label': 'Slide ' + (n + 1) + ': ' + it.title, 'aria-selected': n === 0 ? 'true' : 'false' });
        dot.addEventListener('click', function () { go(n); restart(); });
        dots.appendChild(dot);
        return slide;
      });
      function arrow(dir, label) {
        var b = h('button', { type: 'button', class: 'mv-hero-arrow is-' + (dir < 0 ? 'prev' : 'next'), 'aria-label': label, text: dir < 0 ? '‹' : '›' });
        b.addEventListener('click', function () { go(cur + dir); restart(); });
        return b;
      }
      function go(n) {
        n = (n + slides.length) % slides.length;
        slides.forEach(function (s, k) {
          var on = k === n;
          s.classList.toggle('is-active', on);
          s.setAttribute('aria-hidden', on ? 'false' : 'true');
          s.querySelectorAll('a').forEach(function (a) { a.tabIndex = on ? 0 : -1; });
          dots.children[k].setAttribute('aria-selected', on ? 'true' : 'false');
        });
        cur = n;
      }
      function restart() {
        clearInterval(timer);
        if (!reduce && slides.length > 1) timer = setInterval(function () { go(cur + 1); }, 7000);
      }
      var box = h('div', { class: 'mv-hero', role: 'region', 'aria-roledescription': 'carousel', 'aria-label': 'Latest movies and TV shows' }, [track, arrow(-1, 'Previous slide'), arrow(1, 'Next slide'), dots]);
      box.addEventListener('mouseenter', function () { clearInterval(timer); });
      box.addEventListener('mouseleave', restart);
      box.addEventListener('focusin', function () { clearInterval(timer); });
      box.addEventListener('focusout', restart);
      M.clear(root);
      root.classList.add('mv-hero-host');
      root.appendChild(box);
      restart();
    }
  }

  // ---- Home ----------------------------------------------------------------------
  function home(root) {
    // [title, "see all" page, loader, needs TMDB]. Cards on every row lead to details and, for movies and TV, straight to Watch.
    // Simple, streaming-first order: Top 10 today, trending (movies | TV), pick a service, then a few focused rows.
    var rows = [
      ['New in cinemas', 'movies.html?sort=newest', function () { return M.tmdb.latest('movie'); }, true],
      ['New episodes this week', 'tv.html?sort=newest', function () { return M.tmdb.latest('tv'); }, true],
      ['Top rated movies', 'movies.html?sort=rating', function () { return M.tmdb.topRated(); }, true],
      ['Trending anime', 'anime.html?sort=trending', function () { return M.anilist.list('anime', { sort: 'trending', perPage: 8 }); }, false]
    ];
    // Without TMDB, one note replaces four identical error panels.
    if (!M.tmdb.configured()) rows = rows.filter(function (r) { return !r[3]; });
    var wrap = root.querySelector('[data-movees-rows]');
    var cw = h('div', { class: 'margin-bottom margin-large', hidden: true });
    wrap.appendChild(cw); continueRow(cw, { limit: 4, hideDone: true });
    // Recently watched: the last movies and TV shows opened (stored in this browser).
    var rw = h('div', { class: 'margin-bottom margin-large', hidden: true });
    wrap.appendChild(rw);
    function drawRecent() {
      var items = M.store.history.list().map(function (e) { return M.store.toItem(e); }).filter(function (i) { return i && (i.type === 'movie' || i.type === 'tv'); }).slice(0, 4);
      M.clear(rw); rw.hidden = !items.length;
      if (!items.length) return;
      rw.appendChild(h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h4', text: 'Recently watched' }), ' ', h('a', { href: M.base + 'history.html', class: 'text-color-gold', text: 'See all →' })]));
      var rg = ui.grid(items); rg.classList.add('mv-rail'); rw.appendChild(rg);
    }
    document.addEventListener('movees:library', drawRecent); drawRecent();
    // Recommended: TMDB's recommendations for the title you opened last, one row per type. Nothing is shown without history.
    var rec = h('div'); wrap.appendChild(rec);
    if (M.tmdb.configured()) {
      ['movie', 'tv'].forEach(function (type) {
        var last = M.store.history.list().map(function (e) { return M.store.toItem(e); }).filter(function (i) { return i && i.type === type; })[0];
        if (!last) return;
        M.tmdb.detail(type, Number(last.id)).then(function (it) {
          var recs = (it.detail.recommendations || []).slice(0, 4);
          if (!recs.length) return;
          rec.appendChild(h('div', { class: 'margin-bottom margin-large' }, [h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h4', text: 'Recommended ' + (type === 'movie' ? 'movies' : 'TV shows') + ': because you opened ' + last.title })]), (function (g) { g.classList.add('mv-rail'); return g; })(ui.grid(recs))]));
        }).catch(function () { /* optional */ });
      });
    }
    function section(title, link, extra) {
      var body = h('div');
      wrap.appendChild(h('div', { class: 'margin-bottom margin-large' }, [
        h('div', { class: 'margin-bottom margin-small mv-row-head' }, [h('h2', { class: 'heading-style-h4', text: title }), extra || null,
          link ? h('a', { href: M.base + link, class: 'text-color-gold', text: 'See all →' }) : null]),
        body]));
      return body;
    }
    function fill(body, loader, n, cls) {
      ui.state(body, 'loading', 'Loading…');
      loader().then(function (res) {
        M.clear(body);
        var items = res.items.filter(function (i) { return i.type === 'movie' || i.type === 'tv' || i.type === 'anime'; }).slice(0, n);
        if (!items.length) { ui.state(body, 'empty', 'Nothing to show right now.'); return; }
        var g = ui.grid(items);
        g.classList.add('mv-rail');
        if (cls) g.classList.add(cls);
        body.appendChild(g);
        var head = body.previousElementSibling;
        if (head && !head.querySelector('.mv-rail-nav')) {
          var nav = h('div', { class: 'mv-rail-nav' });
          [[-1, '‹', 'Scroll left'], [1, '›', 'Scroll right']].forEach(function (d) {
            var b = h('button', { type: 'button', class: 'mv-rail-btn', 'aria-label': d[2], text: d[1] });
            b.addEventListener('click', function () { var r = body.querySelector('.mv-rail'); if (r) r.scrollBy({ left: d[0] * r.clientWidth * 0.85, behavior: 'smooth' }); });
            nav.appendChild(b);
          });
          head.appendChild(nav);
        }
      }).catch(function (err) { ui.state(body, 'error', ui.errorText(err), err.kind === 'config' || err.kind === 'auth' ? null : function () { fill(body, loader, n, cls); }); });
    }
    if (M.tmdb.configured()) {
      // Top 10 today: the day's most-watched movies and shows, numbered.
      fill(section('Top 10 today', 'browse.html'), function () { return M.tmdb.trending('all', 1, 'day'); }, 10, 'mv-top10');
      // Trending today, with a Movies | TV shows switch.
      var tabs = h('div', { class: 'mv-chips mv-row-tabs', role: 'tablist', 'aria-label': 'Trending type' });
      var tbody = section('Trending today', null, tabs);
      [['movie', 'Movies'], ['tv', 'TV shows']].forEach(function (t, n) {
        var b = h('button', { type: 'button', role: 'tab', class: 'mv-chip', 'aria-selected': n === 0 ? 'true' : 'false', text: t[1] });
        b.addEventListener('click', function () {
          tabs.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-selected', x === b ? 'true' : 'false'); });
          fill(tbody, function () { return M.tmdb.trending(t[0], 1, 'day'); }, 16);
        });
        tabs.appendChild(b);
      });
      fill(tbody, function () { return M.tmdb.trending('movie', 1, 'day'); }, 16);
      // Pick a service: opens Movies already filtered to that streaming service.
      var sbody = section('Pick a service');
      var chips = h('div', { class: 'mv-chips mv-services' });
      services().forEach(function (sv) { chips.appendChild(h('a', { class: 'mv-chip', href: M.base + 'movies.html?provider=' + encodeURIComponent(sv[0]), text: sv[1] })); });
      sbody.appendChild(chips);
    }
    rows.forEach(function (r) { fill(section(r[0], r[1]), r[2], 12); });
    // Browse by genre: chips that open the movie or TV explorer already filtered.
    if (M.tmdb.configured()) {
      var gbox = h('div', { class: 'margin-bottom margin-large' }, [h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h4', text: 'Browse by genre' })])]);
      wrap.appendChild(gbox);
      ['movie', 'tv'].forEach(function (type) {
        M.tmdb.genres(type).then(function (gs) {
          var chips = h('div', { class: 'mv-chips', style: 'margin-bottom:.75rem' }, [h('span', { class: 'text-size-small', style: 'align-self:center;margin-right:.25rem', text: (type === 'movie' ? 'Movies' : 'TV shows') + ':' })]);
          gs.forEach(function (g) { chips.appendChild(h('a', { class: 'mv-chip', href: M.base + (type === 'movie' ? 'movies.html' : 'tv.html') + '?genre=' + encodeURIComponent(g.value), text: g.label })); });
          gbox.appendChild(chips);
        }).catch(function () { /* optional */ });
      });
    }
    if (!M.tmdb.configured()) {
      var note = h('div', { class: 'margin-bottom margin-large' });
      wrap.insertBefore(note, wrap.firstChild);
      ui.state(note, 'empty', 'Movie and TV rows are not available yet: this site is not connected to its movie database.');
    }
  }

  // ---- Live ----------------------------------------------------------------------
  function live(root) {
    var results = root.querySelector('[data-movees-results]');
    var catSel = root.querySelector('[data-f="category"]');
    var url = M.config.live && M.config.live.feedUrl;
    // Only an https feed (or http on localhost, for development) is ever requested; anything else counts as "not connected".
    if (url && !(typeof url === 'string' && (/^https:\/\//i.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url)))) {
      console.warn('[Movees] live.feedUrl must be an https URL; ignoring it.');
      url = '';
    }
    if (!url) {
      show(catSel, false);
      ui.state(results, 'empty', 'Live content is not available. Movees only lists live events from a provider it is licensed to display, and none has been connected yet.');
      return;
    }
    var events = [];
    function valid(e) {
      return e && typeof e === 'object' && typeof e.title === 'string' && /^https:\/\//i.test(e.url || '') && !isNaN(Date.parse(e.start));
    }
    function draw() {
      var cat = catSel.value;
      var shown = events.filter(function (e) { return !cat || e.category === cat; });
      M.clear(results);
      if (!shown.length) { ui.state(results, 'empty', events.length ? 'No live events in this category right now.' : 'There are no live events listed right now.'); return; }
      var g = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
      shown.forEach(function (e) {
        g.appendChild(ui.eventCard({ title: e.title, text: e.description, meta: [M.str(e.category, 60), new Date(e.start).toLocaleString()].filter(Boolean).join(' · '), image: e.thumbnail, url: e.url, label: 'Open on provider →' }));
      });
      results.appendChild(g);
    }
    function go() {
      ui.state(results, 'loading', 'Loading live events…');
      M.fetchJson(url).then(function (data) {
        if (!data || !Array.isArray(data.events)) throw M.ApiError('malformed', 'bad feed');
        events = data.events.filter(valid).sort(function (x, y) { return Date.parse(x.start) - Date.parse(y.start); });
        var cats = {}; events.forEach(function (e) { if (e.category) cats[M.str(e.category, 60)] = 1; });
        setOptions(catSel, [['', 'All categories']].concat(Object.keys(cats).sort().map(function (c) { return [c, c]; })), '');
        draw();
      }).catch(function (err) {
        ui.state(results, 'error', err.kind === 'notfound' ? 'The live event feed could not be found.' : ui.errorText(err), go);
      });
    }
    catSel.addEventListener('change', draw);
    go();
  }

  // ---- Editorial review pages: watchlist button + history ------------------------
  function reviewPage() {
    var m = location.pathname.match(/\/review\/([^/]+?)(?:\.html)?$/);
    if (!m) return;
    M.reviews.load().then(function (list) {
      var item = list.byKey['review-' + decodeURIComponent(m[1])];
      if (!item) return;
      M.store.history.record(item);
      var host = document.querySelector('.review-header-content .max-width-medium');
      if (host) host.appendChild(h('div', { class: 'margin-top margin-small' }, [ui.watchButton(item, null, { on: '✓ In your watchlist', off: '+ Add to watchlist' })]));
    }).catch(function () { /* the review itself still reads fine without the extras */ });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var r;
    if ((r = document.querySelector('[data-movees-explorer]'))) explorer(r);
    ['detail', 'person', 'schedule', 'community', 'music', 'videos', 'people', 'tvshow', 'tvsearch', 'watch', 'admin'].forEach(function (name) {
      var el = document.querySelector('[data-movees-' + name + ']');
      if (el && M.pages && M.pages[name]) M.pages[name](el);
    });
    if ((r = document.querySelector('[data-movees-library]'))) library(r);
    if ((r = document.querySelector('[data-movees-home]'))) home(r);
    if ((r = document.querySelector('[data-movees-hero]'))) hero(r);
    if ((r = document.querySelector('[data-movees-live]'))) live(r);
    reviewPage();
  });
})();
