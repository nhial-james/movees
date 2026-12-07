// TV schedule (TVmaze) and community discussion (Reddit via the Movees proxy).
(function () {
  var M = window.Movees, h = M.h, ui = M.ui;
  M.pages = M.pages || {};

  function opt(value, label) { return h('option', { value: value, text: label }); }
  function field(root, name) { return root.querySelector('[data-f="' + name + '"]'); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  var COUNTRIES = [['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['IE', 'Ireland'], ['DE', 'Germany'], ['FR', 'France'], ['ES', 'Spain'], ['IT', 'Italy'], ['NL', 'Netherlands'], ['SE', 'Sweden'], ['JP', 'Japan'], ['KR', 'South Korea'], ['IN', 'India'], ['BR', 'Brazil'], ['MX', 'Mexico'], ['ZA', 'South Africa'], ['NZ', 'New Zealand']];
  var PAGE = 24;

  // ---- schedule.html -----------------------------------------------------------------------------------------------
  function schedule(root) {
    var f = { date: field(root, 'date'), country: field(root, 'country'), kind: field(root, 'kind') };
    var results = root.querySelector('[data-movees-results]'), more = root.querySelector('[data-movees-more]'), count = root.querySelector('[data-movees-count]');
    var st, token = 0;
    M.clear(f.country); COUNTRIES.forEach(function (c) { f.country.appendChild(opt(c[0], c[1])); });

    function readUrl() {
      var p = M.params();
      st = {
        date: /^\d{4}-\d{2}-\d{2}$/.test(p.date || '') && !isNaN(Date.parse(p.date)) ? p.date : today(),
        country: COUNTRIES.some(function (c) { return c[0] === p.country; }) ? p.country : 'US',
        kind: p.kind === 'web' ? 'web' : 'country'
      };
    }
    function sync() { f.date.value = st.date; f.country.value = st.country; f.kind.value = st.kind; show(f.country, st.kind === 'country'); }
    function show(el, on) { (el.closest('.form-field-wrapper') || el).style.display = on ? '' : 'none'; }
    function writeUrl(push) { M.writeParams({ date: st.date === today() ? '' : st.date, country: st.country === 'US' || st.kind === 'web' ? '' : st.country, kind: st.kind === 'web' ? 'web' : '' }, push); }
    function fromFields() {
      st.date = /^\d{4}-\d{2}-\d{2}$/.test(f.date.value) ? f.date.value : today();
      st.country = f.country.value; st.kind = f.kind.value === 'web' ? 'web' : 'country';
    }

    function run() {
      var my = ++token;
      M.clear(more); count.textContent = '';
      ui.state(results, 'loading', 'Loading schedule…');
      M.tvmaze.schedule(st.kind, st.date, st.country).then(function (eps) {
        if (my !== token) return;
        var items = eps.filter(function (e) { return e.show; }).sort(function (a, b) { return Date.parse(a.airstamp || 0) - Date.parse(b.airstamp || 0); });
        if (!items.length) { ui.state(results, 'empty', 'TVmaze lists no episodes for this day' + (st.kind === 'country' ? ' in ' + f.country.options[f.country.selectedIndex].text : '') + '.'); return; }
        M.clear(results);
        var grid = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
        results.appendChild(grid);
        var shown = 0;
        function more_() {
          items.slice(shown, shown + PAGE).forEach(function (e) {
            var s = e.show, time = e.airstamp ? new Date(e.airstamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
            grid.appendChild(ui.eventCard({
              title: s.name,
              text: [e.season != null && e.number != null ? 'S' + e.season + 'E' + e.number : '', e.name].filter(Boolean).join(' · '),
              meta: [s.channel, time, s.genres.slice(0, 2).join(', ')].filter(Boolean).join(' · '), image: s.image, internal: 'show.html?id=' + s.id, label: 'Show details →'
            }));
          });
          shown = Math.min(items.length, shown + PAGE);
          count.textContent = 'Showing ' + shown + ' of ' + items.length + ' episodes · times in your local time zone';
          M.clear(more);
          if (shown < items.length) {
            more.appendChild(h('a', { href: '#', class: 'button w-button', onclick: function (ev) {
              ev.preventDefault(); var first = grid.children.length; more_(); var a = grid.children[first] && grid.children[first].querySelector('a'); if (a) a.focus();
            } }, ['Show more']));
          }
        }
        more_();
      }).catch(function (err) {
        if (my !== token) return;
        ui.state(results, 'error', ui.errorText(err), run);
      });
    }

    [f.date, f.country, f.kind].forEach(function (el) { el.addEventListener('change', function () { fromFields(); writeUrl(true); sync(); run(); }); });
    root.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); fromFields(); writeUrl(true); sync(); run(); });
    window.addEventListener('popstate', function () { readUrl(); sync(); run(); });
    readUrl(); sync(); run();
  }

  // ---- community.html ----------------------------------------------------------------------------------------------
  function community(root) {
    var f = { sub: field(root, 'sub'), q: field(root, 'q') };
    var results = root.querySelector('[data-movees-results]'), count = root.querySelector('[data-movees-count]');
    var st, token = 0, timer;
    M.reddit.SUBS.forEach(function (s) { f.sub.appendChild(opt(s, 'r/' + s)); });

    function readUrl() {
      var p = M.params();
      st = { sub: M.reddit.SUBS.indexOf(p.sub) >= 0 ? p.sub : 'movies', q: (p.q || '').trim().slice(0, 100) };
    }
    function sync() { f.sub.value = st.sub; f.q.value = st.q; (f.sub.closest('.form-field-wrapper') || f.sub).style.display = st.q ? 'none' : ''; }
    function ago(t) {
      var s = Math.max(0, Date.now() / 1000 - t);
      return s < 3600 ? Math.max(1, Math.floor(s / 60)) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' d ago';
    }
    function run() {
      var my = ++token;
      count.textContent = '';
      ui.state(results, 'loading', 'Loading posts…');
      M.api.has('reddit').then(function (ok) {
        if (!ok) throw M.ApiError('config', 'Community discussion needs the Movees server. It is not connected on this site.');
        return st.q ? M.reddit.search(st.q, 20) : M.reddit.hot(st.sub, 20);
      }).then(function (posts) {
        if (my !== token) return;
        if (!posts.length) { ui.state(results, 'empty', st.q ? 'No recent posts match “' + st.q + '”.' : 'No posts to show right now.'); return; }
        M.clear(results);
        var grid = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
        posts.forEach(function (p) {
          grid.appendChild(ui.eventCard({ title: p.title, meta: 'r/' + p.subreddit + ' · u/' + p.author + ' · ' + p.score + ' points · ' + p.comments + ' comments' + (p.created ? ' · ' + ago(p.created) : ''), url: p.url, label: 'Open on Reddit →' }));
        });
        results.appendChild(grid);
        count.textContent = posts.length + ' community posts';
      }).catch(function (err) {
        if (my !== token) return;
        ui.state(results, err.kind === 'config' ? 'empty' : 'error', err.kind === 'config' && /server/.test(err.message) ? err.message : ui.errorText(err), err.kind === 'config' ? null : run);
      });
    }
    function fromFields() { st.q = f.q.value.trim().slice(0, 100); st.sub = f.sub.value; }
    function write(push) { M.writeParams({ q: st.q, sub: st.q || st.sub === 'movies' ? '' : st.sub }, push); }
    f.q.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { fromFields(); write(false); sync(); run(); }, 500); });
    f.sub.addEventListener('change', function () { fromFields(); write(true); sync(); run(); });
    root.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); clearTimeout(timer); fromFields(); write(true); sync(); run(); });
    window.addEventListener('popstate', function () { readUrl(); sync(); run(); });
    readUrl(); sync(); run();
  }

  // ---- music.html: film and TV music from Spotify search ------------------------------------------------------------
  // These are Spotify SEARCH results for film/TV music terms, not charts or "new releases": the page says so.
  function music(root) {
    var results = root.querySelector('[data-movees-results]');
    var SECTIONS = [
      ['Soundtrack albums', 'album', 'movie soundtrack', 8],
      ['Soundtrack tracks', 'track', 'movie soundtrack', 10],
      ['Film score playlists', 'playlist', 'film scores orchestral', 6],
      ['TV series playlists', 'playlist', 'tv series soundtrack', 6]
    ];
    M.api.has('spotify').then(function (ok) {
      if (!ok) { ui.state(results, 'empty', 'Music needs the Movees server with Spotify connected. It is not available on this site yet.'); return; }
      M.clear(results);
      SECTIONS.forEach(function (s) {
        var body = h('div');
        results.appendChild(h('div', { class: 'margin-bottom margin-medium' }, [h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h4', text: s[0] })]), body]));
        function go() {
          ui.state(body, 'loading', 'Loading…');
          M.spotify.search(s[1], s[2], s[3]).then(function (items) {
            if (!items.length) { ui.state(body, 'empty', 'Spotify returned nothing for this search.'); return; }
            M.clear(body);
            if (s[1] === 'track') {
              body.appendChild(h('ul', { role: 'list' }, items.map(function (t) {
                return h('li', {}, [h('a', { href: t.url, target: '_blank', rel: 'noopener noreferrer', text: t.name }), t.artists.length ? ' — ' + t.artists.join(', ') : '',
                  t.previewUrl ? h('div', {}, [h('audio', { controls: true, preload: 'none', style: 'max-width:100%', src: t.previewUrl, 'aria-label': 'Preview of ' + t.name })]) : h('span', { class: 'text-size-small', text: ' (no preview available; open it on Spotify)' })]);
              })));
              return;
            }
            var g = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
            items.forEach(function (x) {
              g.appendChild(ui.eventCard({ title: x.name, meta: [x.artists.join(', '), x.owner ? 'by ' + x.owner : '', x.year].filter(Boolean).join(' · '), image: x.image, url: x.url, label: 'Open on Spotify →' }));
            });
            body.appendChild(g);
          }).catch(function (err) { ui.state(body, 'error', ui.errorText(err), go); });
        }
        go();
      });
    });
  }

  // ---- videos.html: trailers for this week's trending movies (TMDB videos, played from YouTube on request) ------------
  function videos(root) {
    var results = root.querySelector('[data-movees-results]'), more = root.querySelector('[data-movees-more]');
    var queue = [], shown = 0, grid = null;
    var STEP = 6;
    if (!M.tmdb.configured()) { ui.state(results, 'empty', 'Movie and TV listings are not available yet: this site is not connected to its movie database.'); return; }
    ui.state(results, 'loading', 'Loading trailers…');
    M.tmdb.trending('movie').then(function (res) {
      queue = res.items;
      if (!queue.length) { ui.state(results, 'empty', 'Nothing is trending right now.'); return; }
      M.clear(results);
      grid = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
      results.appendChild(grid);
      next();
    }).catch(function (err) { ui.state(results, err.kind === 'config' || err.kind === 'auth' ? 'empty' : 'error', ui.errorText(err), err.kind === 'config' || err.kind === 'auth' ? null : function () { location.reload(); }); });

    // Each title needs its own TMDB detail call (videos come with it); load a few at a time and skip titles without a trailer.
    function next() {
      M.clear(more);
      var batch = queue.slice(shown, shown + STEP); shown += batch.length;
      Promise.all(batch.map(function (it) {
        return M.tmdb.detail('movie', Number(it.id)).then(function (d) { return d; }, function () { return null; });
      })).then(function (items) {
        var added = 0;
        items.forEach(function (d) {
          var v = d && d.detail.videos && d.detail.videos[0], player = v && ui.youtube(v);
          if (!player) return;
          added++;
          grid.appendChild(h('div', { role: 'listitem', class: 'w-dyn-item' }, [h('div', { class: 'reviews-blog-list-item' }, [
            h('div', { class: 'padding-leftandright' }, [
              h('div', { class: 'margin-bottom margin-xxsmall' }, [h('a', { href: M.base + M.detailUrl(d), class: 'heading-style-h5', text: d.title })]),
              h('div', { class: 'margin-bottom margin-xxsmall text-size-small', text: [v.type, d.year].filter(Boolean).join(' · ') }), player])])]));
        });
        if (!grid.children.length && shown >= queue.length) ui.state(results, 'empty', 'TMDB lists no trailers for this week’s trending movies.');
        if (shown < queue.length) {
          more.appendChild(h('a', { href: '#', class: 'button w-button', onclick: function (e) { e.preventDefault(); var n = grid.children.length; next(); setTimeout(function () { var a = grid.children[n] && grid.children[n].querySelector('a,button'); if (a) a.focus(); }, 1200); } }, ['Show more trailers']));
        }
      });
    }
  }

  // ---- people.html: trending people (TMDB /trending/person/week), paged ---------------------------------------------
  function people(root) {
    var results = root.querySelector('[data-movees-results]'), more = root.querySelector('[data-movees-more]'), count = root.querySelector('[data-movees-count]');
    var pageNo = 1, grid = null;
    function load() {
      M.clear(more);
      if (!grid) ui.state(results, 'loading', 'Loading…');
      M.tmdb.trending('person', pageNo).then(function (res) {
        if (!grid) {
          M.clear(results);
          if (!res.items.length) { ui.state(results, 'empty', 'No trending people right now.'); return; }
          grid = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
          results.appendChild(grid);
        }
        var first = grid.children.length;
        res.items.forEach(function (i) { grid.appendChild(ui.card(i)); });
        if (pageNo > 1 && grid.children[first]) { var a = grid.children[first].querySelector('a'); if (a) a.focus(); }
        count.textContent = grid.children.length + ' people trending this week';
        if (res.hasNext) more.appendChild(h('a', { href: '#', class: 'button w-button', onclick: function (e) { e.preventDefault(); pageNo += 1; load(); } }, ['Load more']));
      }).catch(function (err) {
        var cfg = err.kind === 'config' || err.kind === 'auth';
        if (grid) { pageNo -= 1; more.appendChild(h('a', { href: '#', class: 'button w-button', onclick: function (e) { e.preventDefault(); pageNo += 1; load(); } }, ['Try again'])); count.textContent = ui.errorText(err); }
        else ui.state(results, cfg ? 'empty' : 'error', ui.errorText(err), cfg ? null : load);
      });
    }
    load();
  }

  // ---- show.html?id=<tvmaze id>: TVmaze show details, cast and episodes ---------------------------------------------------
  function tvshow(root) {
    var id = /^[0-9]{1,8}$/.test(M.params().id || '') ? Number(M.params().id) : 0;
    var box = h('div');
    root.appendChild(h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-top padding-xxhuge' }, [box])])]));
    if (!id) { ui.state(box, 'empty', 'This link is missing a valid show. Use the schedule or search to find one.'); return; }
    function link(url, text) { return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: text }); }
    function section(title, kids) { return h('div', {}, [h('h2', { text: title })].concat(kids)); }
    function load() {
      ui.state(box, 'loading', 'Loading show…');
      Promise.all([M.tvmaze.show(id), M.tvmaze.episodes(id).catch(function () { return null; })]).then(function (r) { render(r[0], r[1]); }).catch(function (err) {
        document.title = 'Show unavailable – Movees';
        ui.state(box, err.kind === 'notfound' ? 'empty' : 'error', err.kind === 'notfound' ? 'That show could not be found on TVmaze.' : ui.errorText(err), err.kind === 'notfound' ? null : load);
      });
    }
    load();
    function render(s, eps) {
      M.clear(root);
      document.title = s.name + ' – Movees';
      var facts = [s.status && 'Status: ' + s.status, s.premiered && 'Premiered: ' + s.premiered, s.channel && 'Network / channel: ' + s.channel, s.language && 'Language: ' + s.language,
        s.rating != null && 'TVmaze rating: ' + s.rating + ' / 10', s.genres.length && 'Genres: ' + s.genres.join(', ')].filter(Boolean);
      var header = h('header', { class: 'section-header' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'review-header-content' }, [
        h('div', {}, [h('div', { class: 'max-width-medium' }, [h('div', { class: 'margin-bottom margin-small' }, [h('h1', { class: 'heading-style-h1 text-color-white', text: s.name })]),
          h('p', { class: 'text-size-small text-color-white', text: [s.channel, s.status].filter(Boolean).join(' · ') || 'TV show' })])]),
        s.image ? h('div', { class: 'layout-lightbox' }, [h('img', { class: 'layout-lightbox-image', alt: s.name + ' poster', src: s.image })]) : null])])])]);
      var parts = [section('Summary', [h('p', { text: s.summary || 'TVmaze has no summary for this show.' })])];
      if (facts.length) parts.push(section('Details', [h('ul', { role: 'list' }, facts.map(function (t) { return h('li', { text: t }); }))]));
      if (s.cast.length) parts.push(section('Cast', [h('ul', { role: 'list' }, s.cast.map(function (c) { return h('li', { text: c.name + (c.character ? ' as ' + c.character : '') }); }))]));
      if (eps && eps.length) {
        var seasons = {};
        eps.forEach(function (e) { if (e.season != null) (seasons[e.season] = seasons[e.season] || []).push(e); });
        var nums = Object.keys(seasons).map(Number).sort(function (a, b) { return a - b; });
        if (nums.length) {
          var sel = h('select', { class: 'form-input w-select', id: 'show-season', 'aria-label': 'Season' }, nums.map(function (n) { return opt(String(n), 'Season ' + n); }));
          sel.value = String(nums[nums.length - 1]);
          var list = h('div');
          var draw = function () {
            M.clear(list);
            list.appendChild(h('ul', { role: 'list' }, seasons[sel.value].map(function (e) { return h('li', { text: (e.number != null ? 'E' + e.number + ' · ' : '') + (e.name || 'Untitled') + (e.airdate ? ' — ' + e.airdate : '') }); })));
          };
          sel.addEventListener('change', draw); draw();
          parts.push(section('Episodes', [h('div', { class: 'form-field-wrapper' }, [h('label', { for: 'show-season', class: 'form-label', text: 'Season' }), sel]), list]));
        }
      } else if (eps === null) {
        parts.push(section('Episodes', [h('p', { text: 'The episode list could not be loaded right now.' })]));
      }
      if (s.url) parts.push(h('p', {}, [link(s.url, 'Open on TVmaze')]));
      parts.push(h('p', { class: 'text-size-small' }, ['Show data from ', link('https://www.tvmaze.com', 'TVmaze'), ' (CC BY-SA). Times and air dates can change.']));
      root.appendChild(header);
      root.appendChild(h('header', { class: 'section-blog-post-content' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-bottom' }, [
        h('div', { class: 'blog-post-content-component' }, [h('div', { class: 'blog-post-content-content' }, [h('div', { class: 'text-rich-text w-richtext' }, parts)])])])])])]));
      if (M.seo) M.seo({ title: s.name + ' – Movees', description: s.summary || ('Details for ' + s.name), image: s.image, path: 'show.html?id=' + id });
    }
  }

  // ---- schedule.html search: TVmaze show and people search ------------------------------------------------------------
  function tvsearch(root) {
    var form = root.querySelector('form'), q = root.querySelector('[data-f="tvq"]'), results = root.querySelector('[data-movees-results]');
    var token = 0;
    function run() {
      var term = q.value.trim().slice(0, 100), my = ++token;
      if (!term) { M.clear(results); return; }
      ui.state(results, 'loading', 'Searching TVmaze…');
      Promise.all([M.tvmaze.searchShows(term), M.tvmaze.searchPeople(term)]).then(function (r) {
        if (my !== token) return;
        M.clear(results);
        var shows = r[0].slice(0, 12), people = r[1].slice(0, 8);
        if (!shows.length && !people.length) { ui.state(results, 'empty', 'TVmaze found no shows or people for “' + term + '”.'); return; }
        function block(title, items) {
          if (!items.length) return;
          var g = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
          items.forEach(function (x) { g.appendChild(x); });
          results.appendChild(h('div', { class: 'margin-bottom margin-medium' }, [h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h4', text: title })]), g]));
        }
        block('Shows', shows.map(function (s) { return ui.eventCard({ title: s.name, text: s.summary, meta: [s.channel, s.status, s.premiered && s.premiered.slice(0, 4), s.genres.slice(0, 2).join(', ')].filter(Boolean).join(' · '), image: s.image, internal: 'show.html?id=' + s.id, label: 'Show details →' }); }));
        block('People', people.map(function (p) { return ui.eventCard({ title: p.name, meta: 'Person on TVmaze', image: p.image, url: p.url, label: 'Open on TVmaze →' }); }));
      }).catch(function (err) { if (my === token) ui.state(results, 'error', ui.errorText(err), run); });
    }
    form.addEventListener('submit', function (e) { e.preventDefault(); run(); });
  }

  M.pages.tvshow = tvshow;
  M.pages.tvsearch = tvsearch;
  M.pages.schedule = schedule;
  M.pages.community = community;
  M.pages.music = music;
  M.pages.videos = videos;
  M.pages.people = people;
})();
