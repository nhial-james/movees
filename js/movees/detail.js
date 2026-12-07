// Detail pages: one template for movie, TV, anime and manga (title.html) plus person profiles (person.html).
// Optional sections (ratings, music, episodes, user reviews, community discussion) load after the core page and
// stay hidden when their service is not configured, has nothing, or fails: the page is complete without them.
(function () {
  var M = window.Movees, h = M.h, ui = M.ui;
  M.pages = M.pages || {};

  // ---- SEO: title, description, canonical URL and structured data -------------------------------------------------
  // The canonical origin comes from MOVEES_CONFIG.siteUrl (set per deployment); without it no canonical is written.
  function meta(attr, name, content) {
    var el = document.head.querySelector('meta[' + attr + '="' + name + '"]');
    if (!el) { el = document.createElement('meta'); el.setAttribute(attr, name); document.head.appendChild(el); }
    el.setAttribute('content', content);
  }
  M.seo = function (o) {
    document.title = o.title;
    var desc = M.truncate(M.stripHtml(o.description || ''), 160);
    if (desc) { meta('name', 'description', desc); meta('property', 'og:description', desc); meta('name', 'twitter:description', desc); }
    meta('property', 'og:title', o.title); meta('name', 'twitter:title', o.title);
    if (o.image && /^https:\/\//.test(o.image)) meta('property', 'og:image', o.image);
    var site = String(M.config.siteUrl || '').replace(/\/+$/, '');
    if (/^https:\/\/[^/\s]+$/.test(site) && o.path) {
      var url = site + '/' + o.path.replace(/^\/+/, '');
      var link = document.head.querySelector('link[rel="canonical"]');
      if (!link) { link = document.createElement('link'); link.rel = 'canonical'; document.head.appendChild(link); }
      link.href = url; meta('property', 'og:url', url);
    }
    var old = document.head.querySelector('script[data-movees-ld]');
    if (old) old.remove();
    if (o.ld) {
      var s = document.createElement('script');
      s.type = 'application/ld+json'; s.setAttribute('data-movees-ld', '');
      s.textContent = JSON.stringify(o.ld); // text node, never parsed as HTML
      document.head.appendChild(s);
    }
  };

  function li(text) { return h('li', { text: text }); }
  function section(title, kids) { return h('div', {}, [h('h2', { text: title })].concat(kids)); }
  function bullet(items) { return h('ul', { role: 'list' }, items.map(li)); }
  function link(url, text) { return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: text }); }
  function note(text) { return h('p', { class: 'text-size-small', text: text }); }
  // A section that stays hidden until reveal() is called.
  function optional(title) {
    var body = h('div');
    var node = h('div', { hidden: true }, [h('h2', { text: title }), body]);
    return { node: node, body: body, reveal: function () { node.hidden = false; } };
  }
  // A section whose content is only fetched when the visitor asks (saves API quota). load() -> Promise<Node[]>.
  function lazy(title, buttonLabel, intro, load) {
    var s = optional(title), box = h('div');
    var btn = h('a', { href: '#', role: 'button', class: 'button is-link w-inline-block' }, [h('div', { class: 'text-color-gold', text: buttonLabel })]);
    var wrap = h('div', { class: 'margin-top margin-small' }, [btn]);
    s.body.appendChild(h('p', { text: intro })); s.body.appendChild(wrap); s.body.appendChild(box);
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      ui.state(box, 'loading', 'Loading…');
      load().then(function (kids) { M.clear(box); kids.forEach(function (k) { box.appendChild(k); }); wrap.remove(); },
        function (err) { ui.state(box, 'error', ui.errorText(err)); });
    });
    return s;
  }
  function date(d) { return d ? d.slice(0, 10) : ''; }

  // ---- title.html ------------------------------------------------------------------------------------------------
  function detail(root) {
    var p = M.params();
    var type = ['movie', 'tv', 'anime', 'manga'].indexOf(p.type) >= 0 ? p.type : '';
    var id = /^\d{1,9}$/.test(p.id || '') ? Number(p.id) : 0;
    var holder = h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-top padding-xxhuge' }, [h('div', { 'data-movees-detail-state': '' })])])]);
    root.appendChild(holder);
    var box = holder.querySelector('[data-movees-detail-state]');
    if (!type || !id) {
      document.head.querySelector('meta[name=robots]') || meta('name', 'robots', 'noindex');
      ui.state(box, 'empty', 'This link is missing a valid title. Use Search or Browse to find one.');
      return;
    }
    var isTmdb = type === 'movie' || type === 'tv';
    function load() {
      ui.state(box, 'loading', 'Loading details…');
      var req = isTmdb ? M.tmdb.detail(type, id) : M.anilist.detail(type, id);
      req.then(function (item) { M.clear(root); render(item); M.store.history.record(item); }).catch(function (err) {
        document.title = 'Title unavailable – Movees';
        meta('name', 'robots', 'noindex');
        ui.state(box, err.kind === 'notfound' ? 'empty' : 'error', ui.errorText(err), (err.kind === 'notfound' || err.kind === 'config' || err.kind === 'auth') ? null : load);
      });
    }
    load();

    function rows(item) {
      var d = item.detail, out = [];
      function add(l, v) { if (v !== '' && v != null && v !== false) out.push(l + ': ' + v); }
      if (isTmdb) {
        add('Release date', d.releaseDate); add(d.peopleLabel, d.people.join(', '));
        add('Runtime', d.runtime ? d.runtime + ' min' + (type === 'tv' ? ' per episode' : '') : '');
        add('Status', d.status); add('Original language', d.language.toUpperCase());
        add('Seasons', d.seasons); add('Episodes', d.episodes);
        add('Rating', item.rating != null ? M.ratingText(item.rating) + ' / 10 on TMDB' + (d.voteCount ? ' (' + d.voteCount + ' votes)' : '') : '');
      } else {
        add('Format', d.format); add('Status', d.status);
        add('Episodes', d.episodes); add('Chapters', d.chapters); add('Volumes', d.volumes);
        add('Episode length', d.duration ? d.duration + ' min' : '');
        add('Season', d.season && item.year ? d.season + ' ' + item.year : '');
        add('Started', d.start); add('Ended', d.end);
        add('Next episode', d.nextEpisode);
        add('Studio', d.studios.join(', ')); add('Staff', d.staff.join(', '));
        add('Source', d.sourceMaterial); add('Country', d.country);
        add('Average score', item.rating != null ? M.ratingText(item.rating) + ' / 10' : '');
      }
      return out;
    }

    function viewing(item) {
      var d = item.detail, kids = [];
      if (isTmdb) {
        // Provider availability is per country: the select re-queries TMDB's /watch/providers for the chosen region.
        var provBox = h('div');
        function drawProviders(pr, region) {
          M.clear(provBox);
          if (pr && pr.groups.length) {
            provBox.appendChild(bullet(pr.groups.map(function (g) { return g.label + ': ' + g.names.join(', '); })));
            if (pr.link) provBox.appendChild(h('p', {}, [link(pr.link, 'See every option for ' + region + ' on TMDB')]));
          } else {
            provBox.appendChild(h('p', { text: 'TMDB has no streaming, rental or purchase listing for this title in region ' + region + '.' }));
          }
        }
        drawProviders(d.providers, d.providersRegion);
        var regions = ['US', 'GB', 'CA', 'AU', 'IE', 'DE', 'FR', 'ES', 'IT', 'NL', 'SE', 'BR', 'MX', 'IN', 'JP', 'KR', 'ZA', 'NZ'];
        if (regions.indexOf(d.providersRegion) < 0) regions.unshift(d.providersRegion);
        var regionSel = h('select', { class: 'form-input w-select', id: 'prov-region', 'aria-label': 'Country for availability' }, regions.map(function (c) { return h('option', { value: c, text: c }); }));
        regionSel.value = d.providersRegion;
        regionSel.addEventListener('change', function () {
          var c = regionSel.value;
          ui.state(provBox, 'loading', 'Loading availability…');
          M.tmdb.providers(type, id, c).then(function (pr) { drawProviders(pr, c); }, function (err) { ui.state(provBox, 'error', ui.errorText(err)); });
        });
        kids.push(h('div', { class: 'form-field-wrapper' }, [h('label', { for: 'prov-region', class: 'form-label', text: 'Country' }), regionSel]));
        kids.push(provBox);
        kids.push(h('p', { text: 'Provider data comes from JustWatch via TMDB. A listing is not confirmation that the title is playable right now or in your country, and Movees does not host or stream video.' }));
        if (d.homepage) kids.push(h('p', {}, [link(d.homepage, 'Official website')]));
      } else {
        var main = d.streamingLinks;
        if (main.length) {
          kids.push(h('ul', { role: 'list' }, main.map(function (l) { return h('li', {}, [link(l.url, l.site)]); })));
        } else {
          kids.push(h('p', { text: 'AniList lists no official ' + (type === 'manga' ? 'reading' : 'viewing') + ' links for this title.' }));
        }
        if (d.infoLinks.length) {
          kids.push(h('p', { text: 'More information:' }));
          kids.push(h('ul', { role: 'list' }, d.infoLinks.map(function (l) { return h('li', {}, [link(l.url, l.site)]); })));
        }
        kids.push(h('p', { text: 'Links are listed by AniList contributors and are not verified by Movees. A link is not confirmation that the title is available in your region. Movees does not host or stream video or manga pages.' }));
      }
      return section(type === 'manga' ? 'Where to read' : 'Where to watch', kids);
    }

    // Background trailer: the title's YouTube trailer plays muted behind the header (like a streaming app),
    // over the backdrop image, with a sound on/off button. Skipped for reduced motion and data-saver.
    function bgTrailer(header, item) {
      var v = (item.detail.videos || [])[0];
      if (!v || !/^[A-Za-z0-9_-]{11}$/.test(v.key || '')) return;
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (navigator.connection && navigator.connection.saveData) return;
      var wrap = header.querySelector('.header-background-image-wrapper');
      if (!wrap) { wrap = h('div', { class: 'header-background-image-wrapper' }, [h('div', { class: 'image-overlay-layer' })]); header.appendChild(wrap); }
      var src = 'https://www.youtube-nocookie.com/embed/' + v.key + '?autoplay=1&mute=1&controls=0&loop=1&playlist=' + v.key +
        '&rel=0&modestbranding=1&iv_load_policy=3&disablekb=1&playsinline=1&enablejsapi=1&origin=' + encodeURIComponent(location.origin);
      var f = h('iframe', { src: src, title: (item.title || 'Title') + ' trailer (background, muted)', tabindex: '-1', 'aria-hidden': 'true',
        allow: 'autoplay; encrypted-media', referrerpolicy: 'strict-origin-when-cross-origin', class: 'mv-bg-trailer' });
      wrap.appendChild(f);
      function size() {   // cover the header like object-fit: cover (16:9)
        var w = header.clientWidth, hh = header.clientHeight;
        var cw = Math.max(w, hh * 16 / 9), ch = cw * 9 / 16;
        f.style.width = cw + 'px'; f.style.height = ch + 'px';
      }
      requestAnimationFrame(size); window.addEventListener('resize', size);
      f.addEventListener('load', function () { size(); setTimeout(function () { f.classList.add('is-playing'); }, 1200); });
      function cmd(func) { try { f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: func, args: [] }), 'https://www.youtube-nocookie.com'); } catch (e) { /* ignore */ } }
      var muted = true;
      // Speaker icon drawn as inline SVG (no innerHTML): body + cone, then either sound waves or a cross.
      var NS = 'http://www.w3.org/2000/svg';
      function svgEl(tag, attrs) { var e = document.createElementNS(NS, tag); Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); }); return e; }
      function icon(on) {
        var svg = svgEl('svg', { viewBox: '0 0 24 24', width: '20', height: '20', 'aria-hidden': 'true', focusable: 'false' });
        svg.appendChild(svgEl('path', { d: 'M3 9.5h3.6L11.5 5v14l-4.9-4.5H3z', fill: 'currentColor' }));
        var g = svgEl('g', { fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' });
        if (on) { g.appendChild(svgEl('path', { d: 'M15 9.2a4 4 0 0 1 0 5.6' })); g.appendChild(svgEl('path', { d: 'M17.8 6.6a7.6 7.6 0 0 1 0 10.8' })); }
        else { g.appendChild(svgEl('path', { d: 'M15.5 9.5l5 5' })); g.appendChild(svgEl('path', { d: 'M20.5 9.5l-5 5' })); }
        svg.appendChild(g);
        return svg;
      }
      var sound = h('button', { type: 'button', class: 'mv-sound-btn', 'aria-pressed': 'false', 'aria-label': 'Turn trailer sound on', title: 'Sound on' }, [icon(false)]);
      sound.addEventListener('click', function () {
        muted = !muted;
        cmd(muted ? 'mute' : 'unMute'); if (!muted) cmd('playVideo');
        M.clear(sound); sound.appendChild(icon(!muted)); sound.title = muted ? 'Sound on' : 'Sound off';
        sound.classList.toggle('is-on', !muted);
        sound.setAttribute('aria-pressed', muted ? 'false' : 'true');
        sound.setAttribute('aria-label', muted ? 'Turn trailer sound on' : 'Turn trailer sound off');
      });
      var row = header.querySelector('.margin-top.margin-small[style*="flex"]');
      (row || header).appendChild(sound);
      if (!row) sound.classList.add('is-floating');
      // Pause while the header is off screen; resume when it comes back.
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (es) { cmd(es[0].isIntersecting ? 'playVideo' : 'pauseVideo'); }, { threshold: 0.2 }).observe(header);
      }
    }

    function trailer(item) {
      var vids = item.detail.videos || [], kids = [];
      var main = vids[0];
      var player = main && ui.youtube(main);
      if (player) {
        kids.push(player);
        kids.push(note((main.official ? 'Official ' : '') + (main.type || 'video') + ' “' + main.name + '” on YouTube. The player loads only when you press play.'));
        if (vids.length > 1) {
          kids.push(h('p', { text: 'More videos:' }));
          kids.push(h('ul', { role: 'list' }, vids.slice(1).map(function (v) { return h('li', {}, [link('https://www.youtube.com/watch?v=' + v.key, (v.type ? v.type + ': ' : '') + v.name)]); })));
        }
      } else {
        kids.push(h('p', { text: 'No trailer is listed for this title.' }));
      }
      return section('Trailer', kids);
    }

    function castList(item) {
      var d = item.detail;
      if (isTmdb) {
        return section('Cast', [h('ul', { role: 'list' }, d.cast.map(function (c) {
          return h('li', {}, [h('a', { href: 'person.html?id=' + c.id, text: c.name }), c.character ? ' as ' + c.character : '']);
        }))]);
      }
      return section('Main characters', [bullet(d.characters)]);
    }

    function ratingsSection(item) {
      var s = optional('Ratings, awards and credits');
      M.omdb.enrich(item).then(function (r) {
        if (!r) return;
        var lines = [];
        if (r.imdbRating) lines.push('IMDb: ' + r.imdbRating + '/10' + (r.imdbVotes ? ' (' + r.imdbVotes + ' votes)' : ''));
        var hasMeta = false;
        r.ratings.forEach(function (x) {
          if (/internet movie database/i.test(x.source)) { if (!r.imdbRating) lines.push('IMDb: ' + x.value); return; }
          if (/metacritic/i.test(x.source)) hasMeta = true;
          lines.push(x.source + ': ' + x.value);
        });
        if (r.metascore && !hasMeta) lines.push('Metacritic: ' + r.metascore + '/100');
        if (r.awards) lines.push('Awards: ' + r.awards);
        if (r.boxOffice) lines.push('Box office: ' + r.boxOffice);
        if (r.rated) lines.push('Rated: ' + r.rated);
        if (r.runtime) lines.push('Runtime (OMDb): ' + r.runtime);
        if (r.genre) lines.push('Genre (OMDb): ' + r.genre);
        if (r.director) lines.push('Director: ' + r.director);
        if (r.writer) lines.push('Writer: ' + r.writer);
        if (r.actors) lines.push('Actors: ' + r.actors);
        if (r.country) lines.push('Country: ' + r.country);
        if (r.language) lines.push('Language: ' + r.language);
        if (!lines.length) return;
        s.body.appendChild(bullet(lines));
        if (r.imdbId) s.body.appendChild(h('p', {}, [link('https://www.imdb.com/title/' + r.imdbId + '/', 'IMDb page (' + r.imdbId + ')')]));
        s.body.appendChild(note('Ratings, awards, box-office figures and credits come from OMDb and the sources it names (IMDb, Rotten Tomatoes, Metacritic); Movees does not verify them. Lines that OMDb did not return are not shown.'));
        s.reveal();
      });
      return s;
    }

    function episodesSection(item) {
      var s = optional('Episodes');
      if (!item.imdbId) return s;
      var tvzId = 0;
      M.tvmaze.lookupImdb(item.imdbId).then(function (show) {
        if (show) tvzId = show.id;
        return show ? M.tvmaze.episodes(show.id) : null;
      }).then(function (eps) {
        if (!eps || !eps.length) return;
        var seasons = {};
        eps.forEach(function (e) { if (e.season != null) (seasons[e.season] = seasons[e.season] || []).push(e); });
        var nums = Object.keys(seasons).map(Number).sort(function (a, b) { return a - b; });
        if (!nums.length) return;
        var today = new Date().toISOString().slice(0, 10);
        var current = nums.filter(function (n) { return seasons[n].some(function (e) { return e.airdate && e.airdate <= today; }); }).pop() || nums[0];
        var sel = h('select', { class: 'form-input w-select', id: 'ep-season', 'aria-label': 'Season' }, nums.map(function (n) { return h('option', { value: String(n), text: 'Season ' + n }); }));
        sel.value = String(current);
        var out = h('div');
        function draw() {
          M.clear(out);
          out.appendChild(h('ul', { role: 'list' }, seasons[sel.value].map(function (e) {
            return li((e.number != null ? 'E' + e.number + ' · ' : '') + (e.name || 'Untitled') + (e.airdate ? ' — ' + e.airdate : '') + (e.runtime ? ' (' + e.runtime + ' min)' : ''));
          })));
        }
        sel.addEventListener('change', draw); draw();
        s.body.appendChild(h('div', { class: 'form-field-wrapper' }, [h('label', { for: 'ep-season', class: 'form-label', text: 'Season' }), sel]));
        s.body.appendChild(out);
        if (tvzId) s.body.appendChild(h('p', {}, [h('a', { href: 'show.html?id=' + tvzId, text: 'More about this show on TVmaze data (cast, summary)' })]));
        s.body.appendChild(note('Episode data from TVmaze (CC BY-SA). Air dates can change.'));
        s.reveal();
      }).catch(function () { /* optional */ });
      return s;
    }

    function musicSection(item) {
      var s = optional('Soundtrack and music');
      M.api.has('spotify').then(function (ok) {
        if (!ok) return;
        var q = item.title + ' soundtrack';
        return Promise.all([M.spotify.search('album', q, 4).catch(function () { return []; }), M.spotify.search('track', q, 5).catch(function () { return []; })]).then(function (r) {
          var albums = r[0], tracks = r[1];
          if (!albums.length && !tracks.length) return;
          if (albums.length) {
            s.body.appendChild(h('p', { text: 'Albums' }));
            s.body.appendChild(h('ul', { role: 'list' }, albums.map(function (a) {
              return h('li', {}, [link(a.url, a.name), (a.artists.length ? ' — ' + a.artists.join(', ') : '') + (a.year ? ' (' + a.year + ')' : '')]);
            })));
          }
          if (tracks.length) {
            s.body.appendChild(h('p', { text: 'Tracks' }));
            s.body.appendChild(h('ul', { role: 'list' }, tracks.map(function (t) {
              return h('li', {}, [link(t.url, t.name), t.artists.length ? ' — ' + t.artists.join(', ') : '',
                t.previewUrl ? h('div', {}, [h('audio', { controls: true, preload: 'none', style: 'max-width:100%', src: t.previewUrl, 'aria-label': 'Preview of ' + t.name })]) : h('span', { class: 'text-size-small', text: ' (no preview available; open it on Spotify)' })]);
            })));
          }
          var more = h('a', { href: '#', role: 'button', class: 'button is-link w-inline-block' }, [h('div', { class: 'text-color-gold', text: 'Find playlists' })]);
          var plBox = h('div');
          more.addEventListener('click', function (e) {
            e.preventDefault(); ui.state(plBox, 'loading', 'Loading…');
            M.spotify.search('playlist', q, 5).then(function (pl) {
              M.clear(plBox);
              plBox.appendChild(pl.length ? h('ul', { role: 'list' }, pl.map(function (x) { return h('li', {}, [link(x.url, x.name), x.owner ? ' by ' + x.owner : '']); })) : h('p', { text: 'No playlists found.' }));
              more.remove();
            }, function (err) { ui.state(plBox, 'error', ui.errorText(err)); });
          });
          s.body.appendChild(h('div', { class: 'margin-top margin-small' }, [more])); s.body.appendChild(plBox);
          s.body.appendChild(note('Music data from Spotify. These are search matches for the title, not confirmed official soundtracks; previews are only available for some tracks.'));
          s.reveal();
        });
      }).catch(function () { /* optional */ });
      return s;
    }

    function reviewsSection(item) {
      var s = lazy('User reviews', 'Show TMDB user reviews', 'Reviews written by TMDB community members. They are separate from Movees’ own editorial reviews.', function () {
        return M.tmdb.reviews(item.id).then(function (r) {
          if (!r.items.length) return [h('p', { text: 'TMDB has no user reviews for this title.' })];
          return r.items.slice(0, 5).map(function (x) {
            return h('div', { class: 'margin-bottom margin-small' }, [
              h('p', {}, [h('strong', { text: x.author }), x.rating != null ? ' · ' + x.rating + '/10' : '', x.date ? ' · ' + x.date : '']),
              h('p', { text: x.content }), x.url ? h('p', {}, [link(x.url, 'Read on TMDB')]) : null]);
          }).concat([note('User-generated content from TMDB. Movees does not moderate or verify it.')]);
        });
      });
      s.reveal();
      return s;
    }

    function discussionSection(item) {
      var s = lazy('Community discussion', 'Search Reddit for discussion', 'Posts about this title from Reddit, written by Reddit users.', function () {
        return M.reddit.search(item.title + (item.year && isTmdb ? ' ' + item.year : ''), 6).then(function (posts) {
          if (!posts.length) return [h('p', { text: 'No recent Reddit posts found for this title.' })];
          return [h('ul', { role: 'list' }, posts.map(function (x) {
            return h('li', {}, [link(x.url, x.title), ' — r/' + x.subreddit + ' · ' + x.score + ' points · ' + x.comments + ' comments']);
          })), note('Community content from Reddit, not written or verified by Movees. Opinions and claims in posts may be wrong.')];
        });
      });
      M.api.has('reddit').then(function (ok) { if (ok) s.reveal(); });
      return s;
    }

    // Watching happens on watch.html (player, source selector, episodes). Here: where to start, and an honest summary of what the
    // server could confirm. Sources come from the Movees server (server/providers.mjs); nothing is shown for them without it.
    function watchTarget(item) {
      var d = item.detail, saved = M.store.progress.get(item.key);
      if (type === 'movie') return { href: M.base + 'watch.html?type=movie&id=' + id, label: saved && !saved.done ? '▶ Continue watching' : '▶ Watch now', at: {} };
      var seasons = (d.seasonList || []).filter(function (x) { return x.episodes > 0; });
      var first = seasons.filter(function (x) { return x.number > 0; })[0] || seasons[0];
      if (!first) return null;
      var at = { season: first.number, episode: 1 }, label = '▶ Watch S' + first.number + ' E1';
      if (saved && saved.season != null && seasons.some(function (x) { return x.number === saved.season && saved.episode <= x.episodes; })) {
        at = { season: saved.season, episode: saved.episode }; label = '▶ ' + (saved.done ? 'Watch' : 'Continue') + ' S' + saved.season + ' E' + saved.episode;
      }
      return { href: M.base + 'watch.html?type=tv&id=' + id + '&s=' + at.season + '&e=' + at.episode, label: label, at: at };
    }
    // The hero Watch button appears only once at least one source has been verified (see watchSection).
    function watchButton(item) {
      var t = M.api.base() && isTmdb ? watchTarget(item) : null;
      return t ? h('a', { href: t.href, class: 'button is-link w-inline-block', hidden: true, 'data-hero-watch': '' }, [h('div', { class: 'text-color-gold', text: t.label })]) : null;
    }
    // Availability, separately for movies and for the episode that Watch would open. States: available, temporarily unavailable
    // (a check failed), no authorized source, with the number of providers awaiting authorization.
    function watchSection(item, hero) {
      var t = M.api.base() && isTmdb ? watchTarget(item) : null;
      if (!t) return null;
      var s = optional('Watch on Movees'), status = h('p', { text: 'Checking sources…' });
      s.body.appendChild(status);
      s.reveal();
      function check() {
        status.textContent = 'Checking sources…';
        M.sources.summary(item, t.at).then(function (r) {
          if (!r) { status.textContent = 'Streaming is not connected on this site.'; return; }
          M.clear(s.body); s.body.appendChild(status);
          var ep = type === 'tv' ? ' for S' + t.at.season + ' E' + t.at.episode : '';
          if (r.state === 'available') {
            var ready = r.sources.filter(function (x) { return x.url && x.status === 'available'; });
            status.textContent = 'Available to watch' + ep + ': ' + ready.map(function (x) { return x.name; }).join(', ') + ' (licence and file verified).';
            if (hero) hero.hidden = false;
            s.body.appendChild(h('div', { class: 'margin-top margin-small' }, [h('a', { href: t.href, class: 'button is-link w-inline-block' }, [h('div', { class: 'text-color-gold', text: t.label })])]));
          } else if (r.state === 'temporarily-unavailable') {
            status.textContent = 'Provider temporarily unavailable: a source check failed' + ep + '. Try again in a moment.';
            s.body.appendChild(h('div', { class: 'margin-top margin-small' }, [h('a', { href: '#', class: 'button is-link w-inline-block', onclick: function (e) { e.preventDefault(); check(); } }, [h('div', { class: 'text-color-gold', text: 'Check again' })])]));
          } else {
            status.textContent = 'No authorized source available' + ep + '. Movees lists a source only when its licence and file are verified; see “Where to watch” above for official services.' + (r.pending ? ' ' + r.pending + ' further providers are pending authorization.' : '');
          }
        });
      }
      check();
      return s.node;
    }

    function render(item) {
      var d = item.detail;
      var path = 'title.html?type=' + type + '&id=' + id;
      var ld = { '@context': 'https://schema.org', '@type': type === 'movie' ? 'Movie' : type === 'tv' ? 'TVSeries' : type === 'anime' ? 'TVSeries' : 'Book', name: item.title };
      if (item.overview) ld.description = M.truncate(item.overview, 300);
      if (item.poster) ld.image = item.poster;
      if (item.genres.length) ld.genre = item.genres;
      M.seo({ title: item.title + ' – Movees', description: item.overview || ('Details for ' + item.title), image: item.poster || item.backdrop, path: path, ld: ld });
      var back = item.backdrop || item.poster;
      var heroWatch = watchButton(item);
      var heroBtn = ui.watchButton(item, null, { on: '✓ In your watchlist', off: '+ Add to watchlist' });
      var posterSrc = item.poster || M.base + M.PLACEHOLDER;
      var header = h('header', { class: 'section-header' }, [
        h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'review-header-content' }, [
          h('div', {}, [h('div', { class: 'max-width-medium' }, [
            h('div', { class: 'margin-bottom margin-small' }, [h('h1', { class: 'heading-style-h1 text-color-white', text: item.title })]),
            h('p', { class: 'text-size-small text-color-white', text: ui.meta(item) }),
            h('p', { class: 'text-size-medium text-color-white', text: M.truncate(d.tagline ? d.tagline + ' — ' + item.overview : item.overview, 300) || 'No synopsis is available for this title.' }),
            h('div', { class: 'margin-top margin-small', style: 'display:flex;flex-wrap:wrap;gap:.75rem' }, [heroWatch, heroBtn])])]),
          h('div', { class: 'layout-lightbox' }, [
            h('img', { class: 'layout-lightbox-image', alt: item.title + ' poster', src: posterSrc }),
            h('div', { class: 'star-wrapper header' }, [
              h('img', { src: M.base + 'images/6592b02c764d512c267c5a94_Star.svg', alt: 'Star decoration' }),
              h('div', { class: 'star-review-text', text: M.ratingText(item.rating) })])])])])]),
        back ? h('div', { class: 'header-background-image-wrapper' }, [h('div', { class: 'image-overlay-layer' }), h('img', { class: 'header-background-image', alt: '', src: back })]) : null
      ]);
      bgTrailer(header, item);
      var parts = [section('Overview', [h('p', { text: item.overview || 'No synopsis is available for this title.' })]), trailer(item)];
      if (item.genres.length) parts.push(section('Genres', [bullet(item.genres)]));
      var r = rows(item); if (r.length) parts.push(section('Details', [bullet(r)]));
      if (type === 'tv' && d.seasonList && d.seasonList.length) {
        parts.push(section('Seasons', [bullet(d.seasonList.map(function (x) { return (x.name || 'Season ' + x.number) + ': ' + x.episodes + (x.episodes === 1 ? ' episode' : ' episodes') + (x.airDate ? ' (first aired ' + x.airDate + ')' : ''); }))]));
      }
      if (isTmdb) parts.push(ratingsSection(item).node);
      var people = isTmdb ? d.cast : d.characters;
      if (people.length) parts.push(castList(item));
      parts.push(viewing(item));
      var ws = watchSection(item, heroWatch);
      if (ws) parts.push(ws);
      if (type === 'tv') parts.push(episodesSection(item).node);
      if (isTmdb) parts.push(musicSection(item).node);
      if (type === 'movie') parts.push(reviewsSection(item).node);
      parts.push(discussionSection(item).node);
      parts.push(isTmdb
        ? h('p', { class: 'text-size-small', text: 'This product uses the TMDB API but is not endorsed or certified by TMDB.' })
        : h('p', { class: 'text-size-small' }, ['Data from ', d.siteUrl ? link(d.siteUrl, 'AniList') : 'AniList', '.']));
      var body = h('header', { class: 'section-blog-post-content' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-bottom' }, [
        h('div', { class: 'blog-post-content-component' }, [h('div', { class: 'blog-post-content-content' }, [h('div', { class: 'text-rich-text w-richtext' }, parts)])])])])])]);
      root.appendChild(header); root.appendChild(body);
      if (d.recommendations && d.recommendations.length) {
        root.appendChild(h('section', { class: 'section-reviews-blog-list' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-bottom padding-large' }, [
          h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h3', text: isTmdb ? 'Similar titles' : 'Recommended' })]),
          ui.grid(d.recommendations)])])])]));
      }
    }
  }

  // ---- person.html -----------------------------------------------------------------------------------------------
  function person(root) {
    var id = /^\d{1,9}$/.test(M.params().id || '') ? Number(M.params().id) : 0;
    var box = h('div');
    root.appendChild(h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-top padding-xxhuge' }, [box])])]));
    if (!id) { ui.state(box, 'empty', 'This link is missing a valid person. Use Search to find one.'); return; }
    function load() {
      ui.state(box, 'loading', 'Loading profile…');
      M.tmdb.person(id).then(render).catch(function (err) {
        document.title = 'Person unavailable – Movees';
        meta('name', 'robots', 'noindex');
        ui.state(box, err.kind === 'notfound' ? 'empty' : 'error', err.kind === 'notfound' ? 'That person could not be found.' : ui.errorText(err), (err.kind === 'notfound' || err.kind === 'config' || err.kind === 'auth') ? null : load);
      });
    }
    load();
    function render(p) {
      M.clear(root);
      M.seo({ title: p.name + ' – Movees', description: p.biography || ('Profile of ' + p.name), image: p.photo, path: 'person.html?id=' + id,
        ld: { '@context': 'https://schema.org', '@type': 'Person', name: p.name } });
      var header = h('header', { class: 'section-header' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'review-header-content' }, [
        h('div', {}, [h('div', { class: 'max-width-medium' }, [
          h('div', { class: 'margin-bottom margin-small' }, [h('h1', { class: 'heading-style-h1 text-color-white', text: p.name })]),
          h('p', { class: 'text-size-small text-color-white', text: p.department || 'Person' })])]),
        p.photo ? h('div', { class: 'layout-lightbox' }, [h('img', { class: 'layout-lightbox-image', alt: p.name, src: p.photo })]) : null])])])]);
      var facts = [];
      if (p.birthday) facts.push('Born: ' + p.birthday + (p.birthplace ? ' in ' + p.birthplace : ''));
      else if (p.birthplace) facts.push('Place of birth: ' + p.birthplace);
      if (p.deathday) facts.push('Died: ' + p.deathday);
      var parts = [section('Biography', p.biography ? p.biography.split(/\n{2,}/).slice(0, 6).map(function (t) { return h('p', { text: t }); }) : [h('p', { text: 'TMDB has no biography for this person.' })])];
      if (facts.length) parts.push(section('Details', [bullet(facts)]));
      var ext = (p.imdbUrl ? [{ label: 'IMDb profile', url: p.imdbUrl }] : []).concat(p.social || []);
      if (ext.length) parts.push(section('Elsewhere', [h('ul', { role: 'list' }, ext.map(function (x) { return h('li', {}, [link(x.url, x.label)]); }))]));
      parts.push(h('p', { class: 'text-size-small', text: 'This product uses the TMDB API but is not endorsed or certified by TMDB.' }));
      root.appendChild(header);
      root.appendChild(h('header', { class: 'section-blog-post-content' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-bottom' }, [
        h('div', { class: 'blog-post-content-component' }, [h('div', { class: 'blog-post-content-content' }, [h('div', { class: 'text-rich-text w-richtext' }, parts)])])])])])]));
      if (p.knownFor.length) {
        root.appendChild(h('section', { class: 'section-reviews-blog-list' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-bottom padding-large' }, [
          h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h3', text: 'Known for' })]), ui.grid(p.knownFor)])])])]));
      }
    }
  }

  M.pages.detail = detail;
  M.pages.person = person;
})();
