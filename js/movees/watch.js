// Watch page (watch.html?type=movie|tv&id=<tmdb id>[&s=<season>&e=<episode>][&src=<provider id>]).
// One page for the player, the source selector, season/episode navigation and recommendations. Players are the providers' own
// embeds in a sandboxed iframe; Movees cannot see inside them, so the controls shown here are only the ones Movees itself
// provides (source switching, reload, fullscreen of the player frame, previous/next episode, mark as watched). Subtitles, audio
// tracks, quality and playback speed are whatever the provider's player offers and are never advertised as Movees features.
(function () {
  var M = window.Movees, h = M.h, ui = M.ui;
  M.pages = M.pages || {};
  var SRC_KEY = 'movees.watch.source';

  function lastSource() { try { var v = localStorage.getItem(SRC_KEY); return /^[a-z0-9-]{2,40}$/.test(v || '') ? v : ''; } catch (e) { return ''; } }
  function rememberSource(id) { try { localStorage.setItem(SRC_KEY, id); } catch (e) { /* optional */ } }
  function btn(label, onclick, extra) {
    var a = h('a', { href: '#', role: 'button', class: 'button is-link w-inline-block' + (extra ? ' ' + extra : '') }, [h('div', { class: 'text-color-gold', text: label })]);
    a.addEventListener('click', function (e) { e.preventDefault(); if (a.getAttribute('aria-disabled') !== 'true') onclick(a); });
    a.setLabel = function (t) { a.firstChild.textContent = t; };
    a.setDisabled = function (d) { if (d) a.setAttribute('aria-disabled', 'true'); else a.removeAttribute('aria-disabled'); a.style.opacity = d ? '.4' : ''; a.style.pointerEvents = d ? 'none' : ''; };
    return a;
  }

  // Season/episode order for previous/next: ascending seasons with episodes; specials (season 0) only navigate within themselves.
  function sequence(seasons, season) {
    var list = seasons.filter(function (s) { return s.episodes > 0 && (season === 0 ? s.number === 0 : s.number > 0); }).sort(function (a, b) { return a.number - b.number; });
    var seq = [];
    list.forEach(function (s) { for (var i = 1; i <= Math.min(s.episodes, 999); i++) seq.push({ season: s.number, episode: i }); });
    return seq;
  }
  function indexOf(seq, season, episode) { for (var i = 0; i < seq.length; i++) if (seq[i].season === season && seq[i].episode === episode) return i; return -1; }

  function watch(root) {
    var p = M.params();
    var type = p.type === 'tv' ? 'tv' : p.type === 'movie' ? 'movie' : '';
    var id = /^[1-9]\d{0,8}$/.test(p.id || '') ? Number(p.id) : 0;
    var box = h('div', { class: 'padding-top padding-xxhuge' });
    root.appendChild(h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [box])]));
    if (!type || !id) {
      document.title = 'Watch – Movees';
      ui.state(box, 'empty', 'This link is missing a valid movie or TV show. Open a title from Search or Browse, then choose Watch.');
      return;
    }
    function load() {
      ui.state(box, 'loading', 'Loading…');
      M.tmdb.detail(type, id).then(function (item) { M.clear(root); render(item); }).catch(function (err) {
        document.title = 'Watch unavailable – Movees';
        ui.state(box, err.kind === 'notfound' ? 'empty' : 'error', err.kind === 'notfound' ? 'That title could not be found.' : ui.errorText(err), (err.kind === 'notfound' || err.kind === 'config' || err.kind === 'auth') ? null : load);
      });
    }
    load();

    function render(item) {
      var d = item.detail, isTv = type === 'tv';
      var seasons = (d.seasonList || []).filter(function (s) { return s.episodes > 0; });
      var state = { autoNext: (function () { try { return localStorage.getItem('movees.watch.autonext') === '1'; } catch (e) { return false; } })(), season: null, episode: null, src: p.src && /^[a-z0-9-]{2,40}$/.test(p.src) ? p.src : '', sources: [], started: false, current: null, episodes: {} };

      // ---- which episode? URL first, then Continue Watching, then the first regular episode ----
      if (isTv) {
        var s = M.num(p.s), e = M.num(p.e);
        if (Number.isInteger(s) && Number.isInteger(e) && s >= 0 && s <= 99 && e >= 1 && e <= 9999 && seasons.some(function (x) { return x.number === s && e <= x.episodes; })) { state.season = s; state.episode = e; }
        else {
          var saved = M.store.progress.get(item.key), start = null;
          if (saved && saved.season != null) {
            start = { season: saved.season, episode: saved.episode };
            if (saved.done) { var sq = sequence(seasons, saved.season), at = indexOf(sq, saved.season, saved.episode); if (at >= 0 && sq[at + 1]) start = sq[at + 1]; }
          }
          if (!start || !seasons.some(function (x) { return x.number === start.season && start.episode <= x.episodes; })) {
            var first = seasons.filter(function (x) { return x.number > 0; })[0] || seasons[0];
            start = first ? { season: first.number, episode: 1 } : null;
          }
          if (start) { state.season = start.season; state.episode = start.episode; }
        }
        if (state.season == null) { ui.state(box, 'empty', 'TMDB lists no episodes for this show yet.'); root.appendChild(h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [box])])); return; }
      }

      var detailHref = M.base + M.detailUrl(item);
      var epLabel = function () { return isTv ? 'S' + state.season + ' · E' + state.episode : ''; };
      M.seo({ title: 'Watch ' + item.title + ' – Movees', description: item.overview, image: item.backdrop || item.poster, path: '' });
      var robots = document.head.querySelector('meta[name=robots]') || document.head.appendChild(h('meta', { name: 'robots' })); robots.setAttribute('content', 'noindex');

      // ---- header ----
      var titleEl = h('h1', { class: 'heading-style-h1 text-color-white', text: item.title });
      var subEl = h('p', { class: 'text-size-small text-color-white' });
      var back = item.backdrop || item.poster;
      root.appendChild(h('header', { class: 'section-header' }, [
        h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'review-header-content' }, [
          h('div', {}, [h('div', { class: 'max-width-medium' }, [
            h('div', { class: 'margin-bottom margin-small' }, [titleEl]), subEl,
            h('div', { class: 'margin-top margin-small', style: 'display:flex;flex-wrap:wrap;gap:.75rem' }, [
              h('a', { href: detailHref, class: 'button is-link w-inline-block' }, [h('div', { class: 'text-color-gold', text: '← Details & where to watch' })]),
              ui.watchButton(item, null, { on: '✓ In your watchlist', off: '+ Add to watchlist' })])])])])])]),
        back ? h('div', { class: 'header-background-image-wrapper' }, [h('div', { class: 'image-overlay-layer' }), h('img', { class: 'header-background-image', alt: '', src: back })]) : null]));

      // ---- player ----
      var stage = h('div', { class: 'mv-stage' });
      var playerMsg = h('div', { 'aria-live': 'polite' });
      var statusBox = h('div', { 'aria-live': 'polite' });
      var ctlBox = h('div', { class: 'mv-bar', style: 'align-items:center' });
      var AUTONEXT = 'movees.watch.autonext';
      var bar = h('div', { class: 'mv-bar' });
      var fsBtn = btn('Fullscreen', function () { toggleFullscreen(); });
      var reloadBtn = btn('Reload player', function () { play({ keepPosition: true }); });
      var prevBtn = btn('‹ Previous episode', function () { step(-1); });
      var nextBtn = btn('Next episode ›', function () { step(1); });
      var watchedBtn = btn('Mark as watched', function () { toggleWatched(); });
      if (isTv) { bar.appendChild(prevBtn); bar.appendChild(nextBtn); }
      bar.appendChild(reloadBtn);
      if (document.fullscreenEnabled) bar.appendChild(fsBtn);
      bar.appendChild(watchedBtn);

      function toggleFullscreen() {
        if (document.fullscreenElement) { document.exitFullscreen(); return; }
        if (stage.requestFullscreen) stage.requestFullscreen().catch(function () { ui.state(playerMsg, 'error', 'Your browser blocked fullscreen. Use the fullscreen button inside the player instead.'); });
      }
      function paintWatched() {
        var e = M.store.progress.get(item.key);
        var done = !!(e && e.done && (!isTv || (e.season === state.season && e.episode === state.episode)));
        watchedBtn.setLabel(done ? '✓ Watched (undo)' : 'Mark as watched');
        watchedBtn.setDisabled(!state.started && !done);
        watchedBtn.setAttribute('aria-pressed', done ? 'true' : 'false');
      }
      function toggleWatched() {
        var e = M.store.progress.get(item.key);
        if (!e) return;
        M.store.progress.markWatched(item.key, !e.done);
        paintWatched();
      }

      function poster() {
        M.clear(stage);
        var img = item.backdrop || item.poster;
        if (img) stage.appendChild(h('img', { src: img, alt: '', class: 'mv-stage-img' }));
        var playable = state.sources.filter(function (x) { return x.url; });
        var play1 = h('button', { type: 'button', class: 'button w-button mv-stage-play', text: playable.length ? '▶ Play' + (isTv ? ' ' + epLabel() : '') : 'No source to play' });
        if (!playable.length) play1.disabled = true;
        play1.addEventListener('click', function () { play(); });
        stage.appendChild(play1);
      }

      function currentSource() { return state.sources.filter(function (x) { return x.id === state.src && x.url; })[0] || null; }

      function savePosition() {
        var v = state.video;
        if (v && v.duration > 0 && !isNaN(v.currentTime)) M.store.progress.setPosition(item.key, state.season, state.episode, v.currentTime, v.duration);
      }
      function mediaErrorText(v) {
        var c = v.error && v.error.code;
        return c === 2 ? 'A network error interrupted the video.' : c === 3 ? 'Your browser could not decode this video.' : c === 4 ? 'The video file is missing or its format is not supported by your browser.' : 'The video could not be played.';
      }

      // Native source: Movees' own <video> element, so play/pause, seek, volume, speed, fullscreen, resume and end-of-playback are real.
      function playNative(src, resumeAt) {
        M.clear(stage); M.clear(ctlBox);
        var v = h('video', { class: 'mv-stage-frame', controls: true, playsinline: true, preload: 'metadata', 'aria-label': item.title + (isTv ? ', ' + epLabel() : '') });
        if (item.backdrop || item.poster) v.setAttribute('poster', item.backdrop || item.poster);
        state.video = v; state.verified = false;
        var settled = false;
        var timer = setTimeout(function () { if (!settled) { settled = true; ui.state(playerMsg, 'error', src.name + ' is taking too long to start. Retry, or choose another source below.', function () { play({ keepPosition: true }); }); } }, 30000);
        ui.state(playerMsg, 'loading', 'Loading ' + src.name + '…');
        v.addEventListener('loadedmetadata', function () {
          var saved = M.store.progress.get(item.key);
          var at = resumeAt != null ? resumeAt : (saved && (type === 'movie' || (saved.season === state.season && saved.episode === state.episode)) && !saved.done ? saved.pos : 0);
          if (at > 5 && at < v.duration - 10) { try { v.currentTime = at; } catch (e) { /* not seekable yet */ } }
        });
        v.addEventListener('playing', function () {
          settled = true; clearTimeout(timer); state.verified = true;
          M.clear(playerMsg);
          playerMsg.appendChild(h('p', { class: 'text-size-small', text: 'Playing from ' + src.name + (src.license && src.license.name ? ' · licence: ' + src.license.name : '') + '.' }));
        });
        v.addEventListener('waiting', function () { if (state.verified) ui.state(playerMsg, 'loading', 'Buffering…'); });
        v.addEventListener('error', function () {
          settled = true; clearTimeout(timer);
          ui.state(playerMsg, 'error', src.name + ': ' + mediaErrorText(v) + ' Retry or choose another source below.', function () { play({ keepPosition: true }); });
        });
        var last = 0;
        v.addEventListener('timeupdate', function () { var t = Date.now(); if (t - last > 5000) { last = t; savePosition(); } });
        v.addEventListener('pause', savePosition);
        v.addEventListener('ended', function () {
          savePosition(); M.store.progress.markWatched(item.key, true); paintWatched();
          var seq = sequence(seasons, state.season), i = indexOf(seq, state.season, state.episode);
          if (isTv && state.autoNext && seq[i + 1]) { state.autoplayPending = true; step(1); }
        });
        v.src = src.media.url;
        stage.appendChild(v);
        // controls Movees really has for a native player
        var speed = h('select', { class: 'form-input w-select', 'aria-label': 'Playback speed', style: 'width:auto' }, [0.5, 0.75, 1, 1.25, 1.5, 2].map(function (x) { return h('option', { value: String(x), text: x + '×' }); }));
        speed.value = '1';
        speed.addEventListener('change', function () { v.playbackRate = Number(speed.value); });
        ctlBox.appendChild(h('label', { class: 'text-size-small' }, ['Speed ', speed]));
        if (src.qualities && src.qualities.length > 1) {
          var q = h('select', { class: 'form-input w-select', 'aria-label': 'Quality', style: 'width:auto' }, src.qualities.map(function (x) { return h('option', { value: x.url, text: x.label }); }));
          q.value = src.media.url;
          q.addEventListener('change', function () {
            var t = v.currentTime, wasPlaying = !v.paused, chosen = src.qualities.filter(function (x) { return x.url === q.value; })[0];
            if (!chosen) return;
            src.media = { url: chosen.url, mime: chosen.mime };
            v.src = chosen.url;
            v.addEventListener('loadedmetadata', function once() { v.removeEventListener('loadedmetadata', once); try { v.currentTime = t; } catch (e) { /* ignore */ } if (wasPlaying) v.play().catch(function () {}); });
          });
          ctlBox.appendChild(h('label', { class: 'text-size-small' }, ['Quality ', q]));
        }
        if (isTv) {
          var auto = h('input', { type: 'checkbox', id: 'wp-autonext' }); auto.checked = !!state.autoNext;
          auto.addEventListener('change', function () { state.autoNext = auto.checked; try { localStorage.setItem(AUTONEXT, auto.checked ? '1' : '0'); } catch (e) { /* optional */ } });
          ctlBox.appendChild(h('label', { class: 'text-size-small', for: 'wp-autonext' }, [auto, ' Autoplay next episode']));
        }
        ctlBox.appendChild(h('p', { class: 'text-size-small', style: 'flex-basis:100%;margin:0' }, [
          'Licence: ' + (src.license && src.license.name || 'see source') + ' · ', src.license && /^https:/.test(src.license.url || '') ? h('a', { href: src.license.url, target: '_blank', rel: 'noopener noreferrer', text: 'licence terms' }) : '',
          src.itemUrl && /^https:/.test(src.itemUrl) ? h('span', {}, [' · ', h('a', { href: src.itemUrl, target: '_blank', rel: 'noopener noreferrer', text: 'source page' })]) : '',
          src.attribution ? ' · ' + src.attribution : '']));
        if (state.autoplayPending) { state.autoplayPending = false; v.play().catch(function () { ui.state(playerMsg, 'empty', 'Press play to start the next episode (your browser blocked autoplay).'); }); }
      }

      function play(o) {
        o = o || {};
        var src = currentSource();
        if (!src) { ui.state(playerMsg, 'empty', 'Choose a source below first.'); return; }
        var resumeAt = o.keepPosition && state.video && state.video.currentTime > 0 ? state.video.currentTime : (o.resumeAt != null ? o.resumeAt : null);
        state.started = true;
        M.store.history.record(item);
        M.store.progress.open(item, { season: state.season, episode: state.episode, src: src.id });
        paintWatched();
        if (src.playback === 'native' && src.media) { playNative(src, resumeAt); return; }
        state.video = null; M.clear(ctlBox);
        M.clear(stage);
        ui.state(playerMsg, 'loading', 'Contacting ' + src.name + '…');
        var frame = h('iframe', { src: src.url, title: src.name + ' player' + (isTv ? ', ' + epLabel() : ''), allow: 'fullscreen; picture-in-picture; encrypted-media', allowfullscreen: true,
          referrerpolicy: 'no-referrer', sandbox: 'allow-scripts allow-same-origin allow-presentation allow-forms', class: 'mv-stage-frame' });
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return; settled = true;
          ui.state(playerMsg, 'error', src.name + ' did not respond. Reload the player or choose another source below.', play);
        }, 15000);
        frame.addEventListener('load', function () {
          // A slow provider that answers after the warning still wins: the warning is replaced.
          settled = true; clearTimeout(timer);
          M.clear(playerMsg);
          playerMsg.appendChild(h('p', { class: 'text-size-small', text: src.name + '’s page loaded. That does not confirm the title plays; if nothing happens, reload or switch source.' }));
        });
        stage.appendChild(frame);
      }

      // ---- availability status (separate for movies and for each episode) ----
      function drawStatus(res, playable) {
        M.clear(statusBox);
        var confirmed = playable.filter(function (x) { return x.status === 'available'; }).length;
        var failed = res.sources.some(function (x) { return x.status === 'error'; });
        var text, kind;
        if (confirmed) { text = 'Available to watch: ' + confirmed + (confirmed === 1 ? ' source has' : ' sources have') + ' been verified for this ' + (isTv ? 'episode' : 'movie') + '.'; kind = 'ok'; }
        else if (playable.length) { text = 'A source is listed but its availability could not be verified.'; kind = 'warn'; }
        else if (failed) { text = 'Provider temporarily unavailable: a source check failed. Try again in a moment.'; kind = 'warn'; }
        else { text = 'No authorized source available for this ' + (isTv ? 'episode' : 'movie') + '.' + (res.pending ? ' ' + res.pending + ' further providers are pending authorization.' : ''); kind = 'none'; }
        statusBox.appendChild(h('p', { class: 'mv-status is-' + kind, role: 'status', text: text }));
      }

      // ---- sources ----
      var sourceBox = h('div');
      function chip(text) { return h('span', { class: 'mv-chip', text: text }); }
      function logo(src) {
        var l = src.logo ? M.safeUrl(/^images\//.test(src.logo) ? M.base + src.logo : src.logo) : '';
        return l ? h('img', { src: l, alt: '', class: 'mv-logo', loading: 'lazy' }) : h('span', { class: 'mv-logo mv-logo-mono', 'aria-hidden': 'true', text: src.name.charAt(0).toUpperCase() });
      }
      function drawSources() {
        M.clear(sourceBox);
        if (!state.sources.length) return;
        var list = h('div', { role: 'radiogroup', 'aria-label': 'Streaming source', class: 'mv-sources' });
        state.sources.forEach(function (src) {
          var playable = !!src.url, on = playable && src.id === state.src;
          var caps = src.capabilities || {};
          var chips = [chip(src.kind === 'licensed' ? 'Licensed source' : src.kind === 'owned' ? 'Site library' : 'Third-party host')];
          chips.push(chip(src.status === 'available' ? 'Verified: licence and file checked' : playable ? 'Availability not verified' : src.status === 'error' ? 'Check failed' : 'Not available'));
          if (src.playback === 'native') chips.push(chip('Plays in the Movees player'));
          if (src.playback === 'native') chips.push(chip('Speed · seek · resume'));
          if (src.playback === 'native' && src.qualities && src.qualities.length > 1) chips.push(chip(src.qualities.length + ' quality levels'));
          if (src.playback === 'iframe' && playable && src.kind === 'licensed') chips.push(chip('Provider player (iframe)'));
          if (caps.fullscreen && playable) chips.push(chip('Fullscreen'));
          if (isTv && caps.seasonEpisode && playable) chips.push(chip('Season & episode'));
          var detail = src.status === 'available' ? src.evidence : src.reason;
          var row = h('div', { class: 'mv-source' + (on ? ' is-on' : '') + (playable ? '' : ' is-off') }, [
            h('button', { type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false', disabled: playable ? null : true, class: 'mv-source-btn',
              onclick: function () { choose(src.id); } }, [logo(src), h('span', { class: 'mv-source-name', text: src.name + (src.isDefault ? ' (default)' : '') })]),
            h('div', { class: 'mv-chips' }, chips),
            detail ? h('p', { class: 'text-size-small mv-source-note', text: M.str(detail, 400) }) : null,
            src.kind === 'gated' && src.rightsStatement ? h('p', { class: 'text-size-small mv-source-note', text: 'Basis stated by the site owner: ' + src.rightsStatement }) : null]);
          list.appendChild(row);
        });
        sourceBox.appendChild(list);
        if (state.sources.some(function (x) { return x.status === 'error'; })) sourceBox.appendChild(h('div', { class: 'margin-top margin-small' }, [btn('Check sources again', function () { loadSources(false, true); })]));
      }
      function choose(sid) {
        state.src = sid; rememberSource(sid);
        var q = { type: type, id: id, s: isTv ? state.season : '', e: isTv ? state.episode : '', src: sid }; M.writeParams(q, false);
        drawSources();
        if (state.started) play({ resumeAt: state.video && state.video.currentTime > 0 ? state.video.currentTime : null }); else paintHint();
      }
      function paintHint() {
        var src = currentSource();
        M.clear(playerMsg);
        if (src) playerMsg.appendChild(h('p', { class: 'text-size-small', text: 'Source: ' + src.name + '. You can switch source at any time; the movie or episode stays selected.' }));
      }

      function loadSources(keepPlaying, fresh) {
        M.clear(playerMsg); M.clear(sourceBox);
        ui.state(sourceBox, 'loading', 'Checking sources…');
        var mine = (state.req = (state.req || 0) + 1);   // only the newest request may draw (episode changes can overlap)
        M.sources.load(item, { season: state.season, episode: state.episode }, fresh).then(function (res) {
          if (mine !== state.req) return;
          state.sources = res.sources;
          var playable = res.sources.filter(function (x) { return x.url; });
          var want = [state.src, lastSource()].concat(res.sources.filter(function (x) { return x.isDefault; }).map(function (x) { return x.id; }));
          var pick = null;
          want.forEach(function (w) { if (!pick) pick = playable.filter(function (x) { return x.id === w; })[0] || null; });
          if (!pick) pick = playable[0] || null;
          state.src = pick ? pick.id : '';
          drawSources();
          drawStatus(res, playable);
          if (!playable.length) {
            sourceBox.appendChild(h('div', { class: 'w-dyn-empty', role: 'status' }, [h('div', { text: 'No streaming source is available for this ' + (isTv ? 'episode' : 'movie') + ' right now. Movees does not guess: a source appears only when it can be confirmed or the site owner has enabled it.' }),
              h('div', { class: 'margin-top margin-small' }, [h('a', { href: detailHref, class: 'button is-link w-inline-block' }, [h('div', { class: 'text-color-gold', text: 'See official places to watch →' })])])]));
          }
          if (res.pending) sourceBox.appendChild(h('p', { class: 'text-size-small', text: res.pending + (res.pending === 1 ? ' further provider is' : ' further providers are') + ' registered but awaiting authorization, so ' + (res.pending === 1 ? 'it is' : 'they are') + ' not used. Site administrators can see what each one needs in the streaming administration page.' }));
          if (keepPlaying && state.started && pick) play(); else { poster(); paintHint(); }
        }, function (err) {
          if (mine !== state.req) return;
          state.sources = [];
          poster();
          var msg = err && err.kind === 'config' ? 'Streaming needs the Movees server, which is not connected on this site.' : 'The streaming sources could not be loaded. ' + ui.errorText(err);
          ui.state(sourceBox, err && err.kind === 'config' ? 'empty' : 'error', msg, err && err.kind === 'config' ? null : function () { loadSources(keepPlaying); });
        });
      }

      // ---- episodes ----
      var epBox = h('div');
      var seasonSel;
      function go(season, episode) {
        state.season = season; state.episode = episode; state.started = false;
        M.writeParams({ type: type, id: id, s: season, e: episode, src: state.src }, true);
        paintEpisode(); loadSources(false);
      }
      function step(dir) {
        var seq = sequence(seasons, state.season), i = indexOf(seq, state.season, state.episode), nx = seq[i + dir];
        if (!nx) return;
        if (dir > 0 && state.started) M.store.progress.markWatched(item.key, true);
        go(nx.season, nx.episode);
      }
      function paintEpisode() {
        var seq = sequence(seasons, state.season), i = indexOf(seq, state.season, state.episode);
        subEl.textContent = [M.TYPE_LABEL[type], item.year, isTv ? 'Season ' + state.season + ', episode ' + state.episode + (state.episodes[state.season] ? ': ' + (state.episodes[state.season].filter(function (x) { return x.number === state.episode; })[0] || { name: '' }).name : '') : ''].filter(Boolean).join(' · ');
        prevBtn.setDisabled(i <= 0); nextBtn.setDisabled(i < 0 || i >= seq.length - 1);
        paintWatched(); drawEpisodes();
      }
      function drawEpisodes() {
        if (!isTv) return;
        M.clear(epBox);
        var eps = state.episodes[state.season];
        if (!eps) { ui.state(epBox, 'loading', 'Loading episodes…'); return; }
        if (!eps.length) { ui.state(epBox, 'empty', 'TMDB lists no episodes for this season.'); return; }
        var g = h('div', { class: 'mv-episodes', role: 'list' });
        eps.forEach(function (x) {
          var cur = x.number === state.episode;
          g.appendChild(h('button', { type: 'button', role: 'listitem', class: 'mv-episode' + (cur ? ' is-on' : ''), 'aria-current': cur ? 'true' : null, onclick: function () { if (!cur) go(state.season, x.number); } }, [
            x.still ? h('img', { src: x.still, alt: '', loading: 'lazy', class: 'mv-episode-img' }) : h('span', { class: 'mv-episode-img mv-episode-none', text: 'E' + x.number }),
            h('span', { class: 'mv-episode-text' }, [h('strong', { text: x.number + '. ' + x.name }), h('span', { class: 'text-size-small', text: [x.airDate, x.runtime ? x.runtime + ' min' : ''].filter(Boolean).join(' · ') }),
              x.overview ? h('span', { class: 'text-size-small text-style-2lines', text: x.overview }) : null])]));
        });
        epBox.appendChild(g);
      }
      function loadSeason(n) {
        if (state.episodes[n]) { paintEpisode(); return; }
        drawEpisodes();
        M.tmdb.season(id, n).then(function (eps) { state.episodes[n] = eps; paintEpisode(); }, function (err) {
          if (n === state.season) ui.state(epBox, 'error', ui.errorText(err), function () { loadSeason(n); });
        });
      }

      var playerCard = h('div', { class: 'mv-player' }, [statusBox, stage, bar, ctlBox, playerMsg]);
      var parts = [playerCard,
        h('div', { class: 'margin-top margin-small' }, [h('h2', { text: 'Sources' }), sourceBox]),
        h('p', { class: 'text-size-small', text: 'Sources that play in the Movees player (marked on each source) have real speed, seek, resume, quality levels where offered, and autoplay of the next episode. Iframe sources (provider players) keep their own controls: Movees cannot see or control their subtitles, audio, quality or speed, and cannot tell when they finish. Keyboard: ' + 'Space play/pause, ←/→ seek 10 s and M mute (Movees player only), ' + (document.fullscreenEnabled ? 'F fullscreen' : '') + (isTv ? (document.fullscreenEnabled ? ', ' : '') + 'N next episode, P previous episode' : '') + '.' })];
      if (isTv) {
        seasonSel = h('select', { class: 'form-input w-select', id: 'wp-season', 'aria-label': 'Season' }, seasons.map(function (x) { return h('option', { value: String(x.number), text: x.name || 'Season ' + x.number }); }));
        seasonSel.value = String(state.season);
        seasonSel.addEventListener('change', function () {
          var n = Number(seasonSel.value);
          state.season = n; state.episode = 1; state.started = false;
          M.writeParams({ type: type, id: id, s: n, e: 1, src: state.src }, true);
          loadSeason(n); loadSources(false);
        });
        parts.push(h('div', { class: 'margin-top margin-small' }, [h('h2', { text: 'Episodes' }),
          h('div', { class: 'form-field-wrapper', style: 'max-width:20rem' }, [h('label', { for: 'wp-season', class: 'form-label', text: 'Season' }), seasonSel]), epBox]));
      }
      // Full width (the detail page's two-column blog layout would squeeze the player into half the container).
      var body = h('header', { class: 'section-blog-post-content' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-bottom' }, [
        h('div', { class: 'text-rich-text w-richtext', style: 'max-width:none' }, parts)])])])]);
      root.appendChild(body);
      if (d.recommendations && d.recommendations.length) {
        root.appendChild(h('section', { class: 'section-reviews-blog-list' }, [h('div', { class: 'padding-global' }, [h('div', { class: 'container-large' }, [h('div', { class: 'padding-bottom padding-large' }, [
          h('div', { class: 'margin-bottom margin-small' }, [h('h2', { class: 'heading-style-h3', text: 'You might also like' })]), ui.grid(d.recommendations)])])])]));
      }

      document.addEventListener('keydown', function (ev) {
        if (!root.isConnected || ev.ctrlKey || ev.metaKey || ev.altKey) return;
        var t = ev.target && ev.target.tagName;
        if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA' || (ev.target && ev.target.isContentEditable)) return;
        var k = (ev.key || '').toLowerCase();
        var v = state.video;
        if (v && (k === ' ' || k === 'k')) { ev.preventDefault(); if (v.paused) v.play().catch(function () {}); else v.pause(); }
        else if (v && k === 'arrowright') { ev.preventDefault(); v.currentTime = Math.min(v.duration || 1e9, v.currentTime + 10); }
        else if (v && k === 'arrowleft') { ev.preventDefault(); v.currentTime = Math.max(0, v.currentTime - 10); }
        else if (v && k === 'm') { ev.preventDefault(); v.muted = !v.muted; }
        else if (k === 'f' && document.fullscreenEnabled) { ev.preventDefault(); toggleFullscreen(); }
        else if (isTv && k === 'n') { ev.preventDefault(); step(1); }
        else if (isTv && k === 'p') { ev.preventDefault(); step(-1); }
      });
      document.addEventListener('movees:library', paintWatched);

      if (isTv) { M.writeParams({ type: type, id: id, s: state.season, e: state.episode, src: state.src }, false); loadSeason(state.season); }
      else { subEl.textContent = [M.TYPE_LABEL[type], item.year, d.runtime ? d.runtime + ' min' : ''].filter(Boolean).join(' · '); paintWatched(); }
      loadSources(false);
    }
  }

  M.pages.watch = watch;
})();
