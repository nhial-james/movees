// Streaming administration (admin.html). Talks to the Movees server's /admin/providers API with a Bearer token that the
// administrator types in; the token lives in this page's memory only (never stored, never in a URL). Provider credentials are
// write-only: the server never sends them back, only whether one is set. Everything is rendered with textContent.
(function () {
  var M = window.Movees, h = M.h, ui = M.ui;
  M.pages = M.pages || {};

  function admin(root) {
    var token = '';
    var base = M.api.base();
    var out = h('div');
    root.appendChild(out);
    if (!base) { ui.state(out, 'empty', 'The administration dashboard needs the Movees server (tmdb.proxyUrl in js/config.js).'); return; }

    function call(method, path, body) {
      return M.fetchJson(base + path, { method: method, headers: { Accept: 'application/json', Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(function (e) {
        if (e.kind === 'auth') throw M.ApiError('auth', 'The admin token was rejected.');
        if (e.kind === 'notfound') throw M.ApiError('notfound', 'The admin API is switched off: set ADMIN_TOKEN (24+ characters) on the server.');
        if (e.kind === 'ratelimit') throw M.ApiError('ratelimit', 'Too many failed attempts. Wait ten minutes.');
        if (e.kind === 'http' && e.data && e.data.error) throw M.ApiError('http', e.data.error);
        throw e;
      });
    }

    function login() {
      var input = h('input', { class: 'form-input w-input', id: 'adm-token', type: 'password', autocomplete: 'off', maxlength: '300', 'aria-label': 'Admin token' });
      var msg = h('div');
      var go = h('a', { href: '#', role: 'button', class: 'button is-link w-inline-block' }, [h('div', { class: 'text-color-gold', text: 'Connect' })]);
      function submit(e) {
        e.preventDefault();
        token = input.value.trim(); input.value = '';
        if (!token) return;
        ui.state(msg, 'loading', 'Connecting…');
        call('GET', '/admin/providers').then(function (r) { dashboard(r.providers); }, function (err) { token = ''; ui.state(msg, 'error', ui.errorText(err)); });
      }
      go.addEventListener('click', submit);
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(e); });
      M.clear(out);
      out.appendChild(h('div', { style: 'max-width:28rem' }, [
        h('div', { class: 'form-field-wrapper' }, [h('label', { for: 'adm-token', class: 'form-label', text: 'Admin token' }), input]),
        h('div', { class: 'margin-top margin-small' }, [go]), h('div', { class: 'margin-top margin-small' }, [msg]),
        h('p', { class: 'text-size-small', text: 'The token is ADMIN_TOKEN from the server’s environment. It is kept in this page only until you leave or reload.' })]));
    }

    var STATUS = { active: 'Active: health check passed', 'enabled-unchecked': 'Integrated and enabled, not yet health-checked', failing: 'Failing: last check failed', disabled: 'Disabled',
      'pending-authorization': 'Pending authorization', 'not-integrable': 'No verified integration', 'needs-config': 'Needs configuration' };
    var KIND = { licensed: 'Licensed source', owned: 'Owner library', gated: 'Third-party host' };
    function chip(t) { return h('span', { class: 'mv-chip', text: t }); }

    function card(p, refresh) {
      var msg = h('div', { 'aria-live': 'polite' });
      var id = 'adm-' + p.id;
      var name = h('input', { class: 'form-input w-input', id: id + '-name', type: 'text', maxlength: '60', value: p.name });
      var logo = h('input', { class: 'form-input w-input', id: id + '-logo', type: 'text', maxlength: '300', value: p.logo, placeholder: 'https://… or images/…' });
      var prio = h('input', { class: 'form-input w-input', id: id + '-prio', type: 'number', min: '0', max: '999', value: String(p.priority) });
      var enabled = h('input', { type: 'checkbox', id: id + '-on' }); enabled.checked = p.requestedEnabled;
      var types = ['movie', 'tv'].map(function (t) {
        var cb = h('input', { type: 'checkbox', id: id + '-t-' + t, 'data-type': t }); cb.checked = p.contentTypes.indexOf(t) >= 0;
        var supported = (p.kind === 'licensed' ? ['movie'] : ['movie', 'tv']).indexOf(t) >= 0; if (!supported) cb.disabled = true;
        return h('label', { for: id + '-t-' + t, class: 'text-size-small', style: 'margin-right:1rem' }, [cb, ' ' + (t === 'tv' ? 'TV' : 'Movies')]);
      });
      var rights = p.kind === 'gated' ? h('textarea', { class: 'form-input w-input', id: id + '-rights', maxlength: '400', rows: '3', placeholder: 'The licence or permission under which you may use this host for the titles you show (20–400 characters)' }) : null;
      if (rights) rights.value = p.rightsStatement;
      var cred = h('input', { class: 'form-input w-input', id: id + '-cred', type: 'password', autocomplete: 'off', maxlength: '300', placeholder: p.hasCredential ? 'A credential is stored (hidden). Type to replace.' : 'None stored' });
      var d = p.diagnostics;
      function fact(k, v) { return h('div', { class: 'mv-fact' }, [h('dt', { text: k }), h('dd', { text: v })]); }
      function save(extra) {
        var body = { enabled: enabled.checked, priority: Number(prio.value), name: name.value, logo: logo.value.trim(),
          contentTypes: types.map(function (l) { return l.firstChild; }).filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-type'); }) };
        if (rights) body.rightsStatement = rights.value;
        if (cred.value) body.credential = cred.value;
        if (extra) Object.assign(body, extra);
        ui.state(msg, 'loading', 'Saving…');
        call('PUT', '/admin/providers/' + p.id, body).then(function () { refresh(); }, function (err) { ui.state(msg, 'error', ui.errorText(err)); });
      }
      function field(label, forId, el, hint) { return h('div', { class: 'form-field-wrapper' }, [h('label', { for: forId, class: 'form-label', text: label }), el, hint ? h('p', { class: 'text-size-small', text: hint }) : null]); }
      var save1 = h('a', { href: '#', role: 'button', class: 'button is-link w-inline-block', onclick: function (e) { e.preventDefault(); save(); } }, [h('div', { class: 'text-color-gold', text: 'Save' })]);
      var chk = p.canCheck ? h('a', { href: '#', role: 'button', class: 'button is-link w-inline-block', onclick: function (e) { e.preventDefault(); ui.state(msg, 'loading', 'Running a real playback probe…'); call('PUT', '/admin/providers/' + p.id + '/check').then(function () { refresh(); }, function (err) { ui.state(msg, 'error', ui.errorText(err)); }); } }, [h('div', { class: 'text-color-gold', text: 'Run health check' })]) : null;
      var def = h('a', { href: '#', role: 'button', class: 'button is-link w-inline-block', onclick: function (e) { e.preventDefault(); save({ isDefault: true }); } }, [h('div', { class: 'text-color-gold', text: p.isDefault ? '✓ Default source' : 'Make default' })]);
      return h('div', { class: 'mv-admin-card' }, [
        h('div', { class: 'margin-bottom margin-xsmall' }, [h('h3', { class: 'heading-style-h5', text: p.name + ' (' + p.id + ')' })]),
        h('div', { class: 'mv-chips' }, [chip(STATUS[p.integrationStatus] || p.integrationStatus), chip(KIND[p.kind] || p.kind), p.isDefault ? chip('Default source') : null, p.origin ? chip(p.origin) : null]),
        h('dl', { class: 'mv-facts text-size-small' }, [
          fact('Integration', STATUS[p.integrationStatus] || p.integrationStatus), fact('Authorization', p.authorization),
          fact('Movies', p.movieSupport ? 'supported' : 'not enabled'), fact('TV shows', p.tvSupport ? 'supported' : (p.contentTypes.indexOf('tv') < 0 && p.kind === 'licensed' ? 'not supported' : 'not enabled')),
          fact('Last successful health check', d.lastOkAt ? new Date(d.lastOkAt).toLocaleString() : 'never'),
          fact('Last error', d.lastError ? d.lastError + ' (' + new Date(d.lastErrorAt).toLocaleString() + ')' : 'none'),
          fact('Enabled', p.enabled ? 'yes' : (p.requestedEnabled ? 'requested, not active' : 'no')), fact('Priority', String(p.priority)),
          p.libraryEntries != null ? fact('Library entries', String(p.libraryEntries)) : null]),
        h('p', { class: 'text-size-small', text: p.note }),
        p.missing ? h('p', { class: 'text-size-small', role: 'note', text: 'What is missing: ' + p.missing }) : null,
        p.needsRightsStatement ? h('p', { class: 'text-size-small', role: 'alert', text: 'Switched on but not active: a rights statement is required.' }) : null,
        h('p', { class: 'text-size-small', text: 'Checks: ' + d.checks + ' · ok: ' + d.ok + ' · failures: ' + d.failures + (d.lastError ? ' · last error: ' + d.lastError + ' (' + new Date(d.lastErrorAt).toLocaleString() + ')' : '') +
          (p.kind === 'gated' ? ' · no availability API: checks apply to the Internet Archive adapter only' : '') }),
        h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:1rem' }, [
          field('Display name', id + '-name', name), field('Logo (https URL or images/ file)', id + '-logo', logo), field('Priority (lower comes first)', id + '-prio', prio)]),
        h('div', { class: 'margin-top margin-small' }, [h('label', { for: id + '-on', class: 'text-size-small', style: 'margin-right:1.5rem' }, [enabled, ' Enabled']), h('span', { class: 'text-size-small', text: 'Content types: ' })].concat(types)),
        rights ? field('Rights statement', id + '-rights', rights) : null,
        field('Credential / API key (write-only, stored on the server)', id + '-cred', cred, 'Never shown again and never sent to visitors. None of the current adapters needs one; it is stored for providers that do.'),
        h('div', { class: 'margin-top margin-small', style: 'display:flex;gap:.75rem;flex-wrap:wrap' }, [save1, def, chk]), msg]);
    }

    function dashboard(list) {
      M.clear(out);
      var counts = { active: 0, 'enabled-unchecked': 0, failing: 0, 'pending-authorization': 0, 'not-integrable': 0, 'needs-config': 0, disabled: 0 };
      list.forEach(function (p) { counts[p.integrationStatus] = (counts[p.integrationStatus] || 0) + 1; });
      out.appendChild(h('p', { class: 'heading-style-h6', text: counts.active + ' active (health check passed) · ' + counts['enabled-unchecked'] + ' enabled, not yet checked · ' + counts.failing + ' failing · ' + counts['pending-authorization'] + ' pending authorization · ' + counts['not-integrable'] + ' without verified integration · ' + counts['needs-config'] + ' need configuration · ' + counts.disabled + ' disabled' }));
      out.appendChild(h('div', { class: 'margin-bottom margin-small' }, [
        h('p', { text: 'Providers are listed in the order visitors see them. This page is the single switch: a third-party host becomes active when you enable it with a rights statement (the licence or permission you hold). Its embed origin must already be in the registry and the site’s Content-Security-Policy; an administrator cannot add a new embed origin from this page, by design.' })]));
      list.forEach(function (p) { out.appendChild(card(p, refresh)); });
      library();
    }
    // ---- owner library: your own files, by TMDB id (and season/episode), each with a rights statement ----
    function library() {
      var box = h('div', { class: 'mv-admin-card' });
      out.appendChild(box);
      box.appendChild(h('h3', { class: 'heading-style-h5', text: 'Movees library (your own files)' }));
      call('GET', '/admin/library').then(function (r) {
        if (!r.mediaOrigins.length) { box.appendChild(h('p', { class: 'text-size-small', role: 'note', text: 'Not configured: set MEDIA_ORIGINS in the server environment to the https origin(s) that host your video files (and MOVEES_MEDIA_ORIGINS when building the site).' })); return; }
        box.appendChild(h('p', { class: 'text-size-small', text: 'Allowed file hosts: ' + r.mediaOrigins.join(', ') + '. Only add files you own or are licensed to stream; every entry needs a rights statement. Formats: MP4 (H.264), WebM or Ogg.' }));
        function inp(id, label, attrs) { return h('div', { class: 'form-field-wrapper' }, [h('label', { for: id, class: 'form-label', text: label }), h('input', Object.assign({ class: 'form-input w-input', id: id }, attrs))]); }
        var type = h('select', { class: 'form-input w-select', id: 'lib-type' }, [h('option', { value: 'movie', text: 'Movie' }), h('option', { value: 'tv', text: 'TV episode' })]);
        var tmdb = inp('lib-tmdb', 'TMDB id', { type: 'number', min: '1', inputmode: 'numeric' }), season = inp('lib-season', 'Season (TV)', { type: 'number', min: '0', max: '99' }), episode = inp('lib-episode', 'Episode (TV)', { type: 'number', min: '1', max: '9999' });
        var url = inp('lib-url', 'File URL (https)', { type: 'url', maxlength: '500' });
        var mime = h('select', { class: 'form-input w-select', id: 'lib-mime' }, ['video/mp4', 'video/webm', 'video/ogg'].map(function (m) { return h('option', { value: m, text: m }); }));
        var rights = h('textarea', { class: 'form-input w-input', id: 'lib-rights', rows: '2', maxlength: '400', placeholder: 'Your rights basis, e.g. “Licensed from <rights holder>, agreement #…” (20–400 characters)' });
        var msg = h('div', { 'aria-live': 'polite' });
        var add = h('a', { href: '#', role: 'button', class: 'button is-link w-inline-block', onclick: function (e) {
          e.preventDefault();
          var body = { type: type.value, tmdb: Number(tmdb.querySelector('input').value), url: url.querySelector('input').value.trim(), mime: mime.value, rights: rights.value };
          if (type.value === 'tv') { body.season = Number(season.querySelector('input').value); body.episode = Number(episode.querySelector('input').value); }
          ui.state(msg, 'loading', 'Saving…');
          call('PUT', '/admin/library', body).then(function () { refresh(); }, function (err) { ui.state(msg, 'error', ui.errorText(err)); });
        } }, [h('div', { class: 'text-color-gold', text: 'Add to library' })]);
        box.appendChild(h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:1rem' }, [
          h('div', { class: 'form-field-wrapper' }, [h('label', { for: 'lib-type', class: 'form-label', text: 'Type' }), type]), tmdb, season, episode, url,
          h('div', { class: 'form-field-wrapper' }, [h('label', { for: 'lib-mime', class: 'form-label', text: 'Format' }), mime])]));
        box.appendChild(h('div', { class: 'form-field-wrapper' }, [h('label', { for: 'lib-rights', class: 'form-label', text: 'Rights statement' }), rights]));
        box.appendChild(h('div', { class: 'margin-top margin-small' }, [add])); box.appendChild(msg);
        if (r.entries.length) box.appendChild(h('ul', { role: 'list', class: 'margin-top margin-small' }, r.entries.map(function (e) {
          return h('li', { class: 'text-size-small' }, [e.key + ' · ' + e.url + ' · ' + e.rights + ' ', h('a', { href: '#', text: 'Remove', onclick: function (ev) { ev.preventDefault(); call('DELETE', '/admin/library/' + e.key).then(refresh, function (err) { ui.state(msg, 'error', ui.errorText(err)); }); } })]);
        })));
        else box.appendChild(h('p', { class: 'text-size-small', text: 'No entries yet.' }));
      }, function (err) { box.appendChild(h('p', { class: 'text-size-small', role: 'alert', text: ui.errorText(err) })); });
    }
    function refresh() { call('GET', '/admin/providers').then(function (r) { dashboard(r.providers); }, function (err) { token = ''; login(); out.appendChild(h('p', { role: 'alert', text: ui.errorText(err) })); }); }

    login();
  }
  M.pages.admin = admin;
})();
