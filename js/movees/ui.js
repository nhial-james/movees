// Shared rendering. Reuses the Movees template's own card/button classes and
// builds DOM nodes (no innerHTML), so API text can never inject markup.
(function () {
  var M = window.Movees, h = M.h;

  function star(rating) {
    return h('div', { class: 'star-wrapper' }, [
      h('img', { src: M.base + 'images/6592b02c764d512c267c5a94_Star.svg', loading: 'lazy', alt: 'Star decoration' }),
      h('div', { class: 'star-review-text', text: M.ratingText(rating) })
    ]);
  }

  function meta(item) {
    return [M.TYPE_LABEL[item.type], item.year, item.genres.slice(0, 2).join(', ')].filter(Boolean).join(' · ');
  }

  // Watchlist toggle button. `after` runs once the stored state changed.
  function watchButton(item, after, labels) {
    labels = labels || { on: '✓ In watchlist', off: '+ Watchlist' };
    var label = h('div', { class: 'text-color-gold' });
    var btn = h('a', { href: '#', class: 'button is-link w-inline-block', role: 'button' }, [label]);
    var seen = false;
    function paint() {
      if (seen && !btn.isConnected) { document.removeEventListener('movees:library', paint); return; }
      seen = seen || btn.isConnected;
      var on = M.store.watchlist.has(item.key);
      label.textContent = on ? labels.on : labels.off;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      var res = M.store.watchlist.toggle(item);
      paint();
      if (res === null) {
        // Storage is blocked or full: say so instead of pretending the click worked.
        label.textContent = 'Could not save (browser storage unavailable)';
        btn.setAttribute('aria-live', 'polite');
        setTimeout(paint, 4000);
      }
      if (after) after();
    });
    document.addEventListener('movees:library', paint);
    paint();
    return btn;
  }

  // opts.remove: { label, fn } adds a remove button instead of the watchlist toggle.
  function card(item, opts) {
    opts = opts || {};
    var url = M.base + M.detailUrl(item);
    var poster = M.safeUrl(item.poster) ? (item.type === 'review' ? M.base + item.poster : item.poster) : M.base + M.PLACEHOLDER;
    var image = h('img', { alt: item.type === 'person' ? item.title : item.title + ' poster', loading: 'lazy', src: poster, class: 'reviews-blog-list-item-image-wrap' });
    image.addEventListener('error', function () {
      if (image.getAttribute('data-fallback')) return;
      image.setAttribute('data-fallback', '1'); image.src = M.base + M.PLACEHOLDER;
    });
    var actions = [];
    if ((item.type === 'movie' || item.type === 'tv') && M.api && M.api.base()) {
      // Hidden until the batch availability check confirms a verified source (ui.avail): Watch now is never offered blindly.
      actions.push(h('a', { href: M.base + 'watch.html?type=' + item.type + '&id=' + encodeURIComponent(item.id), class: 'button is-link w-inline-block', hidden: true, 'data-avail-watch': '' }, [h('div', { class: 'text-color-gold', text: '▶ Watch now' })]));
    }
    actions.push(h('a', { href: url, class: 'button is-link w-inline-block' }, [
      h('div', { class: 'text-color-gold', text: item.type === 'review' ? 'Read full review →' : item.type === 'person' ? 'View profile →' : 'View details →' })]));
    if (item.type === 'person') {
      // people have a profile page but are not saved to the watchlist
    } else if (opts.remove) {
      actions.push(h('a', { href: '#', class: 'button is-link w-inline-block', onclick: function (e) { e.preventDefault(); opts.remove.fn(item); } },
        [h('div', { class: 'text-color-gold', text: opts.remove.label })]));
    } else {
      actions.push(watchButton(item, opts.onToggle));
    }
    var streamable = (item.type === 'movie' || item.type === 'tv') && M.api && M.api.base();
    return h('div', { role: 'listitem', class: 'w-dyn-item', 'data-avail-type': streamable ? item.type : null, 'data-avail-id': streamable ? item.id : null }, [
      h('div', { class: 'reviews-blog-list-item' }, [
        h('div', {}, [
          h('a', { href: url, class: 'reviews-blog-list-image-link w-inline-block', 'aria-label': item.title }, [
            h('div', { class: 'reviews-blog-list-image-wrapper' }, item.type === 'person' ? [image] : [image, star(item.rating)])]),
          h('a', { href: url, class: 'reviews-blog-list-title-link w-inline-block' }, [
            h('div', { class: 'padding-leftandright' }, [
              h('div', { class: 'margin-bottom margin-xxsmall' }, [h('div', { class: 'heading-style-h5', text: item.title })]),
              h('div', { class: 'text-size-regular text-style-2lines', text: M.truncate(item.overview, 160) || meta(item) }),
              h('div', { class: 'text-size-small', text: meta(item) }),
              streamable ? h('div', { class: 'text-size-small mv-avail', 'data-avail-note': '', 'aria-live': 'polite' }) : null])])]),
        h('div', { class: 'reviews-blog-list-button-wrapper' }, actions)])]);
  }

  // Friendly text for a typed error.
  function errorText(err) {
    switch (err && err.kind) {
      case 'config': return err.message;
      case 'auth': return err.message;
      case 'ratelimit': return 'The data provider is rate limiting requests. Please try again in about ' + Math.min(err.retryAfter || 60, 600) + ' seconds.';
      case 'timeout': return 'The data provider took too long to respond. Check your connection and try again.';
      case 'network': return err.message && /local web server/.test(err.message) ? err.message : 'Could not reach the data provider. Check your connection and try again.';
      case 'notfound': return 'That title could not be found.';
      case 'malformed': return 'The data provider sent an unexpected response, so nothing could be shown.';
      default: return (err && err.message) || 'Something went wrong. Please try again.';
    }
  }

  // Loading / empty / error panel using the template's empty-state block.
  function state(container, kind, message, retry) {
    M.clear(container);
    var box = h('div', { class: 'w-dyn-empty', role: kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite', 'data-state': kind }, [h('div', { text: message })]);
    if (kind === 'error' && retry) {
      box.appendChild(h('div', { class: 'margin-top margin-small' }, [
        h('a', { href: '#', class: 'button is-link w-inline-block', onclick: function (e) { e.preventDefault(); retry(); } }, [h('div', { class: 'text-color-gold', text: 'Try again' })])]));
    }
    container.appendChild(box);
  }

  // Resolve availability for every movie/TV card under `root` with one request per type (a single Wikidata query on the server, then
  // licence and file checks on the few candidates). Cards gain a Watch now button only when a source was verified.
  function avail(root) {
    ['movie', 'tv'].forEach(function (type) {
      var nodes = [].slice.call(root.querySelectorAll('[data-avail-type="' + type + '"]'));
      if (!nodes.length) return;
      M.sources.availability(type, nodes.map(function (n) { return n.getAttribute('data-avail-id'); })).then(function (res) {
        if (!res) return;
        nodes.forEach(function (n) {
          var st = res[n.getAttribute('data-avail-id')], note = n.querySelector('[data-avail-note]'), btn = n.querySelector('[data-avail-watch]');
          if (!note) return;
          if (st === 'available') { if (btn) btn.hidden = false; note.textContent = 'Free to watch · verified source'; note.className = 'text-size-small mv-avail is-ok'; }
          else if (st === 'error') note.textContent = 'Availability check failed; open the title to retry';
          else note.textContent = 'No authorized source available';
        });
      });
    });
  }

  function grid(items, opts) {
    var g = h('div', { role: 'list', class: 'reviews-blog-list-list w-dyn-items' });
    items.forEach(function (i) { g.appendChild(card(i, opts)); });
    // Run once the grid is in the page (callers append it right after this returns).
    setTimeout(function () { avail(g); }, 0);
    return g;
  }

  // Generic list entry for things that are not catalogue titles (live events, scheduled episodes, community posts).
  // spec: { title, text, meta, image, url, label }. The link opens in a new tab and must be https.
  function eventCard(spec) {
    var img = spec.image && /^https:\/\//i.test(spec.image) ? M.safeUrl(spec.image) : '';
    return h('div', { role: 'listitem', class: 'w-dyn-item' }, [h('div', { class: 'reviews-blog-list-item' }, [
      h('div', {}, [
        img ? h('div', { class: 'reviews-blog-list-image-wrapper' }, [h('img', { alt: '', loading: 'lazy', src: img, class: 'reviews-blog-list-item-image-wrap' })]) : null,
        h('div', { class: 'padding-leftandright' }, [
          h('div', { class: 'margin-bottom margin-xxsmall' }, [h('div', { class: 'heading-style-h5', text: M.str(spec.title, 300) })]),
          spec.text ? h('div', { class: 'text-size-regular text-style-2lines', text: M.str(spec.text, 300) }) : null,
          h('div', { class: 'text-size-small', text: M.str(spec.meta, 300) })])]),
      spec.url && /^https:\/\//i.test(spec.url) ? h('div', { class: 'reviews-blog-list-button-wrapper' }, [
        h('a', { href: spec.url, target: '_blank', rel: 'noopener noreferrer', class: 'button is-link w-inline-block' }, [h('div', { class: 'text-color-gold', text: spec.label || 'Open →' })])]) :
      // spec.internal: a page of this site (relative URL), opened in the same tab
      spec.internal && M.safeUrl(spec.internal) ? h('div', { class: 'reviews-blog-list-button-wrapper' }, [
        h('a', { href: M.base + spec.internal, class: 'button is-link w-inline-block' }, [h('div', { class: 'text-color-gold', text: spec.label || 'Open →' })])]) : null])]);
  }

  // Click-to-load YouTube player: a thumbnail first (no request to YouTube's player until the visitor asks for it),
  // then a responsive 16:9 embed. The key must be an 11-character YouTube id.
  function youtube(video) {
    if (!video || !/^[A-Za-z0-9_-]{11}$/.test(video.key || '')) return null;
    var box = h('div', { style: 'position:relative;width:100%;min-width:0;max-width:48rem;aspect-ratio:16/9;background:#151515;overflow:hidden' });
    var play = h('button', { type: 'button', class: 'button w-button', 'aria-label': 'Play video: ' + (video.name || 'trailer'), style: 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)', text: '▶ Play on YouTube' });
    var thumb = h('img', { alt: '', loading: 'lazy', src: 'https://img.youtube.com/vi/' + video.key + '/hqdefault.jpg', style: 'position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;display:block' });
    box.appendChild(thumb); box.appendChild(play);
    play.addEventListener('click', function () {
      M.clear(box);
      var f = h('iframe', { src: 'https://www.youtube.com/embed/' + video.key + '?autoplay=1&rel=0', title: video.name || 'Trailer', allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin', style: 'position:absolute;inset:0;width:100%;height:100%;border:0' });
      box.appendChild(f);
    });
    return box;
  }

  M.ui = { avail: avail, eventCard: eventCard, youtube: youtube, card: card, grid: grid, state: state, errorText: errorText, watchButton: watchButton, star: star, meta: meta };
})();
