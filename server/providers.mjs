// Streaming provider manager (server side). Keeps the provider registry, the admin-editable configuration, the credentials, the
// owner's own library, the diagnostics and the availability checks. Used by server/tmdb-proxy.mjs.
//
// Provider kinds and what each one actually does:
//   * "licensed": a source with a verifiable rights statement that Movees checks itself, per title, before offering it.
//       - internet-archive: an item is offered only if Wikidata links the title (by IMDb or TMDB id) to it AND the Archive's own metadata
//         carries a public-domain or Creative Commons licence URL AND it has a playable video file of plausible length. Without a stated
//         licence nothing is offered (the Archive hosts many uploads of copyrighted films; a Wikidata link alone proves nothing about rights).
//       - wikimedia-commons: files linked from the title's Wikidata item (property "video") are offered only if Commons reports a free licence
//         (public domain / CC without NC) and a full-length duration (trailers are excluded). Commons accepts only freely licensed media.
//   * "owned": owner-library, the site owner's own files (https URLs on origins listed in MEDIA_ORIGINS), each entry with a rights statement.
//   * "gated": third-party embed hosts (js/movees/playback.js). They publish no licence and no availability API, ship disabled, and need the
//     owner's rights statement. PlayIMDb / IMDb.su has no documentation or URL scheme, so it has no adapter.
// Nothing here scrapes, proxies or re-hosts a video, and no DRM, login, paywall or region control is bypassed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const IMDB = /^tt\d{5,10}$/;
const TMDB = /^[1-9]\d{0,8}$/;
const ARCHIVE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const ARCHIVE_FILE = /^[\w .,'()&+\-[\]]{1,200}\.(mp4|m4v|webm|ogv)$/i;
const COMMONS_FILE = /^[^/\\|#<>[\]{}?%]{1,200}\.(webm|ogv|mp4|ogg)$/i;
const LICENSE_URL = /^https?:\/\/(?:www\.)?creativecommons\.org\/(?:publicdomain\/(?:zero|mark)\/|licenses\/(?:publicdomain|by|by-sa|by-nd)\/)/i;
const TYPES = ['movie', 'tv'];
const DAY = 86400000;

const NATIVE = { fullscreen: true, native: true, seek: true, volume: true, speed: true, resume: true, seasonEpisode: false, availabilityCheck: true, subtitles: false, audioTracks: false, quality: false };

const gated = (id, name, origin) => ({
  id, name, kind: 'gated', origin, contentTypes: ['movie', 'tv'], idTypes: ['tmdb'],
  capabilities: { fullscreen: true, seasonEpisode: true, availabilityCheck: false, subtitles: false, audioTracks: false, quality: false, resume: false },
  verification: 'unverified', defaultEnabled: false, defaultPriority: 100, buildable: true,
  note: 'Third-party embed host with a URL builder in js/movees/playback.js. No licence, terms or availability API verified by Movees.',
  missing: 'Pending authorization: a licence or written permission from the rights holders covering the titles you show, and the host terms allowing embedding. Enter it as the rights statement to activate.'
});

export const REGISTRY = [
  {
    id: 'internet-archive', name: 'Internet Archive', kind: 'licensed', origin: 'https://archive.org', contentTypes: ['movie'], idTypes: ['imdb', 'tmdb'],
    capabilities: { ...NATIVE }, verification: 'verified', defaultEnabled: true, defaultPriority: 10,
    note: 'Movies whose Archive item states a public-domain or Creative Commons licence. Plays in the Movees player from the Archive\'s own file (iframe embed as fallback). TV episodes are not supported.'
  },
  {
    id: 'wikimedia-commons', name: 'Wikimedia Commons', kind: 'licensed', origin: 'https://upload.wikimedia.org', contentTypes: ['movie'], idTypes: ['imdb', 'tmdb'],
    capabilities: { ...NATIVE, quality: true }, verification: 'verified', defaultEnabled: true, defaultPriority: 5,
    note: 'Full-length films on Wikimedia Commons with a free licence (public domain or Creative Commons without NC), linked from Wikidata. Several quality levels. TV episodes are not supported.'
  },
  {
    id: 'owner-library', name: 'Movees library', kind: 'owned', origin: '', contentTypes: ['movie', 'tv'], idTypes: ['tmdb'],
    capabilities: { ...NATIVE, seasonEpisode: true, availabilityCheck: true }, verification: 'owner-attested', defaultEnabled: true, defaultPriority: 1,
    note: 'Files you own or are licensed to stream, added in the admin page with a rights statement per entry. Movies and TV episodes by TMDB id, season and episode. File hosts must be listed in MEDIA_ORIGINS.'
  },
  gated('vidlink', 'Vidlink', 'https://vidlink.pro'),
  gated('vidy', 'Vidy', 'https://vidy.st'),
  gated('vidsrc-cc', 'Vidsrc CC', 'https://vidsrc.cc'),
  gated('vidsrc-xyz', 'Vidsrc XYZ', 'https://vidsrc.xyz'),
  gated('embedsu', 'EmbedSU', 'https://embed.su'),
  gated('autoembed', 'AutoEmbed', 'https://player.autoembed.cc'),
  gated('multiembed', 'MultiEmbed', 'https://multiembed.mov'),
  gated('moviesapi', 'MoviesAPI Club', 'https://moviesapi.club'),
  gated('smashystream', 'SmashyStream', 'https://embed.smashystream.com'),
  gated('twoembed', '2Embed', 'https://www.2embed.cc'),
  {
    // Investigated 2026-11-04: no official documentation, embed API, terms or licence could be found for PlayIMDb / IMDb.su,
    // so no URL scheme is known. Listed so it is visible and tracked, but it cannot be enabled until documentation exists.
    id: 'playimdb', name: 'PlayIMDb / IMDb.su', kind: 'gated', origin: '', contentTypes: ['movie', 'tv'], idTypes: ['imdb'],
    capabilities: { fullscreen: false, seasonEpisode: false, availabilityCheck: false, subtitles: false, audioTracks: false, quality: false, resume: false },
    verification: 'unverified', defaultEnabled: false, defaultPriority: 100, buildable: false,
    note: 'No official integration documentation, embed URL scheme, terms or licence could be found. No URL is guessed.',
    missing: 'Not integrable yet: needs (1) official embed/API documentation with the URL format and the IMDb id, season and episode parameters, (2) terms permitting embedding, and (3) a licence or permission covering the titles. Then add a builder to js/movees/playback.js and a frame-src origin.'
  }
];

const sanitizeLogo = (v) => {
  if (typeof v !== 'string' || !v) return '';
  if (/^images\/[A-Za-z0-9_%.-]{1,120}$/.test(v)) return v;
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && v.length <= 300 ? u.href : ''; } catch { return ''; }
};
const fresh = (def) => ({ enabled: def.defaultEnabled, priority: def.defaultPriority, name: '', logo: '', contentTypes: [...def.contentTypes], rightsStatement: '', credential: '' });
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
const seconds = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v || '');
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const m = /^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(s);
  return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
};

export function createProviderManager(opts = {}) {
  const file = opts.file || '';
  const userAgent = opts.userAgent || 'movees-site/1.0 (streaming availability check; contact the site owner)';
  const wikidata = (opts.wikidataBase || 'https://query.wikidata.org').replace(/\/+$/, '');
  const archive = (opts.archiveBase || 'https://archive.org').replace(/\/+$/, '');
  const commons = (opts.commonsBase || 'https://commons.wikimedia.org').replace(/\/+$/, '');
  const mediaHosts = new Set((opts.mediaOrigins || []).filter((o) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(o)));
  const uploadOk = (u) => { try { const x = new URL(u); return x.protocol === (opts.allowHttpMedia ? x.protocol : 'https:') && /(^|\.)upload\.wikimedia\.org$/.test(x.hostname) || (!!opts.allowHttpMedia && x.hostname === '127.0.0.1'); } catch { return false; } };
  const timeoutMs = opts.timeoutMs || 15000;
  const adminToken = opts.adminToken && opts.adminToken.length >= 24 ? opts.adminToken : '';
  const now = opts.now || Date.now;

  let stored = { providers: {}, defaultProvider: 'wikimedia-commons', library: {} };
  let version = 1;
  const diag = new Map(REGISTRY.map((d) => [d.id, { checks: 0, ok: 0, failures: 0, lastError: '', lastErrorAt: 0, lastCheckAt: 0, lastOkAt: 0 }]));
  const memo = new Map();
  const inflight = new Map();

  if (file) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (j && typeof j === 'object') stored = { providers: j.providers || {}, defaultProvider: j.defaultProvider || 'wikimedia-commons', library: j.library && typeof j.library === 'object' ? j.library : {} };
    } catch { /* first run: defaults */ }
  }

  function cfgFor(def) {
    const s = stored.providers[def.id] || {};
    const base = fresh(def);
    return {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : base.enabled,
      priority: Number.isInteger(s.priority) ? s.priority : base.priority,
      name: typeof s.name === 'string' && s.name ? s.name.slice(0, 60) : '',
      logo: sanitizeLogo(s.logo),
      contentTypes: Array.isArray(s.contentTypes) ? s.contentTypes.filter((t) => TYPES.includes(t) && def.contentTypes.includes(t)) : base.contentTypes,
      rightsStatement: typeof s.rightsStatement === 'string' ? s.rightsStatement.slice(0, 400) : '',
      credential: typeof s.credential === 'string' ? s.credential : ''
    };
  }
  const libraryEntries = () => Object.values(stored.library);
  // gated: needs a rights statement. owned: needs at least one allowed media host (MEDIA_ORIGINS).
  const effectiveEnabled = (def, c) => c.enabled && (def.kind !== 'gated' || c.rightsStatement.trim().length >= 20) && c.contentTypes.length > 0 && (def.kind !== 'owned' || mediaHosts.size > 0);

  function persist() {
    version += 1;
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(stored, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  const publicView = (def) => {
    const c = cfgFor(def);
    return {
      id: def.id, name: c.name || def.name, kind: def.kind, origin: def.origin, logo: c.logo,
      enabled: effectiveEnabled(def, c), priority: c.priority, isDefault: stored.defaultProvider === def.id,
      contentTypes: c.contentTypes, idTypes: def.idTypes, capabilities: def.capabilities, verification: def.verification,
      rightsStatement: def.kind === 'gated' ? c.rightsStatement : ''
    };
  };
  const byPriority = (a, b) => a.priority - b.priority || a.name.localeCompare(b.name);

  // active = enabled AND a real health check succeeded in the last 24 h; enabled-unchecked = integrated but never proven;
  // failing = the latest check failed; pending-authorization / not-integrable / needs-config / disabled as named.
  function integrationStatus(def, c) {
    const d = diag.get(def.id);
    if (def.kind === 'gated') return !def.buildable ? 'not-integrable' : effectiveEnabled(def, c) ? stateOf(d) : 'pending-authorization';
    if (def.kind === 'owned' && mediaHosts.size === 0) return 'needs-config';
    if (!effectiveEnabled(def, c)) return 'disabled';
    return stateOf(d);
  }
  function stateOf(d) {
    if (d.lastErrorAt && d.lastErrorAt >= d.lastOkAt) return 'failing';
    if (d.lastOkAt && now() - d.lastOkAt < DAY) return 'active';
    return 'enabled-unchecked';
  }
  const authorization = (def) => def.kind === 'licensed' ? 'Licence checked per title (public domain / Creative Commons)' : def.kind === 'owned' ? 'Owner-attested: a rights statement is required per entry'
    : def.buildable ? 'Pending: needs your rights statement' : 'Pending: no documentation to integrate';

  function adminView(def) {
    const c = cfgFor(def), d = diag.get(def.id);
    return {
      ...publicView(def), note: def.note, integrationStatus: integrationStatus(def, c), authorization: authorization(def),
      missing: def.kind === 'gated' && !effectiveEnabled(def, c) ? def.missing : def.kind === 'owned' && mediaHosts.size === 0 ? 'Set MEDIA_ORIGINS (comma-separated https origins that host your files) in the server environment, and the same list as MOVEES_MEDIA_ORIGINS when building.' : '',
      movieSupport: c.contentTypes.includes('movie'), tvSupport: c.contentTypes.includes('tv'), requestedEnabled: c.enabled, defaultName: def.name, hasCredential: !!c.credential,
      libraryEntries: def.kind === 'owned' ? libraryEntries().length : undefined, canCheck: def.kind !== 'gated',
      needsRightsStatement: def.kind === 'gated' && c.enabled && c.rightsStatement.trim().length < 20,
      diagnostics: { ...d, status: !effectiveEnabled(def, c) ? 'disabled' : d.checks === 0 ? 'untested' : d.failures && !d.ok ? 'failing' : d.failures ? 'degraded' : 'healthy' }
    };
  }

  function record(id, ok, error) {
    const d = diag.get(id); if (!d) return;
    d.checks += 1; d.lastCheckAt = now();
    if (ok) { d.ok += 1; d.lastOkAt = now(); } else { d.failures += 1; d.lastError = String(error || 'failed').slice(0, 200); d.lastErrorAt = now(); }
  }

  async function getJson(url, headers = {}) {
    const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': userAgent, ...headers }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    if (text.length > 4_000_000) throw new Error('response too large');
    return JSON.parse(text);
  }
  // Caches (ok and "no match" results; never failures) and shares identical in-flight lookups.
  async function cached(key, ttlMs, fn) {
    const hit = memo.get(key);
    if (hit && hit.exp > now()) return hit.value;
    if (inflight.has(key)) return inflight.get(key);
    const p = fn().then((value) => { memo.set(key, { exp: now() + ttlMs, value }); if (memo.size > 2000) memo.delete(memo.keys().next().value); return value; })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }
  const minSeconds = (runtime) => (runtime ? Math.max(60, runtime * 30) : 1200);   // half the TMDB runtime; 20 min when unknown (excludes trailers)

  // ---- Wikidata: title ids -> Archive items and Commons files -------------------------------------------------
  const commonsName = (v) => {
    const m = /\/Special:FilePath\/(.+)$/.exec(String(v));
    try { const n = m ? decodeURIComponent(m[1]) : ''; return COMMONS_FILE.test(n) ? n : ''; } catch { return ''; }
  };
  const linksFor = (req) => cached('wd:' + (req.imdb || '') + ':' + (req.tmdb || ''), DAY, async () => {
    const parts = [];
    if (req.imdb && IMDB.test(req.imdb)) parts.push(`{ ?i wdt:P345 "${req.imdb}" }`);
    if (req.tmdb && TMDB.test(req.tmdb)) parts.push(`{ ?i wdt:P4947 "${req.tmdb}" }`);
    if (!parts.length) return { ia: [], commons: [] };
    const q = `SELECT ?ia ?video WHERE { ${parts.join(' UNION ')} OPTIONAL { ?i wdt:P724 ?ia } OPTIONAL { ?i wdt:P10 ?video } } LIMIT 30`;   // ids passed strict regexes: no injection
    const j = await getJson(wikidata + '/sparql?format=json&query=' + encodeURIComponent(q));
    const rows = j && j.results && Array.isArray(j.results.bindings) ? j.results.bindings : null;
    if (!rows) throw new Error('unexpected Wikidata response');
    const ia = [...new Set(rows.map((b) => b && b.ia && b.ia.value).filter((v) => typeof v === 'string' && ARCHIVE_ID.test(v)))].slice(0, 4);
    const cm = [...new Set(rows.map((b) => b && b.video && commonsName(b.video.value)).filter(Boolean))].slice(0, 3);
    return { ia, commons: cm };
  });

  // ---- Internet Archive: licence + playable file -------------------------------------------------------------
  const archiveItem = (id) => cached('ia:' + id, 6 * 3600000, async () => {
    const j = await getJson(archive + '/metadata/' + encodeURIComponent(id));
    if (!j || typeof j !== 'object') throw new Error('unexpected Archive response');
    if (!j.metadata) return { ok: false, reason: 'The Internet Archive has no public item with this id.' };
    const m = j.metadata;
    if (j.is_dark) return { ok: false, reason: 'The Internet Archive has taken this item down.' };
    if (m.mediatype !== 'movies') return { ok: false, reason: 'The Archive item is not a video.' };
    if (String(m['access-restricted-item']).toLowerCase() === 'true') return { ok: false, reason: 'The Archive item is access-restricted.' };
    const lic = typeof m.licenseurl === 'string' && LICENSE_URL.test(m.licenseurl) ? m.licenseurl.slice(0, 200) : '';
    if (!lic) return { ok: false, reason: 'The Archive item states no public-domain or Creative Commons licence, so it is not offered.' };
    const files = (Array.isArray(j.files) ? j.files : []).filter((f) => f && ARCHIVE_FILE.test(f.name || ''));
    if (!files.length) return { ok: false, reason: 'The Archive item has no playable video file.' };
    const rank = (f) => (/h\.?264/i.test(f.format || '') ? 0 : /mpeg4|mp4/i.test(f.format || '') || /\.mp4$/i.test(f.name) ? 1 : 2) * 10 + (f.source === 'derivative' ? 0 : 1);
    const best = files.slice().sort((a, b) => rank(a) - rank(b))[0];
    const mime = /\.webm$/i.test(best.name) ? 'video/webm' : /\.ogv$/i.test(best.name) ? 'video/ogg' : 'video/mp4';
    return { ok: true, title: String(Array.isArray(m.title) ? m.title[0] : m.title || '').slice(0, 200), licenseUrl: lic, rights: typeof m.rights === 'string' ? m.rights.slice(0, 100) : '',
      file: best.name, mime, duration: seconds(best.length), size: Number(best.size) || 0 };
  });

  // ---- Wikimedia Commons: free licence, full length, quality levels ------------------------------------------
  const commonsFile = (name) => cached('cm:' + name, 6 * 3600000, async () => {
    const q = new URLSearchParams({ action: 'query', titles: 'File:' + name, prop: 'videoinfo', viprop: 'url|size|mime|derivatives|extmetadata', format: 'json', formatversion: '2' });
    const j = await getJson(commons + '/w/api.php?' + q.toString());
    const page = j && j.query && Array.isArray(j.query.pages) ? j.query.pages[0] : null;
    const info = page && Array.isArray(page.videoinfo) ? page.videoinfo[0] : null;
    if (!info) return { ok: false, reason: 'Wikimedia Commons has no such file.' };
    const em = info.extmetadata || {};
    const val = (k) => (em[k] && typeof em[k].value === 'string' ? em[k].value : '');
    const short = val('LicenseShortName'), url = val('LicenseUrl');
    const free = (val('Copyrighted').toLowerCase() === 'false' || /^(public domain|pd\b|cc0|cc[- ]by(?![- ]nc)|cc[- ]by-sa(?![- ]nc))/i.test(short)) && !/\bNC\b/i.test(short) && !!short;
    if (!free) return { ok: false, reason: 'The Commons file shows no free licence (public domain or Creative Commons without NC).' };
    if (!/^video\/(webm|ogg|mp4)$/.test(info.mime || '')) return { ok: false, reason: 'The Commons file is not a playable video.' };
    const ders = (Array.isArray(info.derivatives) ? info.derivatives : []).filter((d) => d && /^video\/(webm|mp4)/.test(d.type || '') && uploadOk(d.src))
      .map((d) => ({ label: String(d.transcodekey || '').split('.')[0], url: d.src, mime: String(d.type).split(';')[0], height: Number(d.height) || 0 }))
      .filter((d) => /^\d{3,4}p$/.test(d.label)).sort((a, b) => a.height - b.height);
    const qualities = ders.filter((d) => d.mime === 'video/webm').length ? ders.filter((d) => d.mime === 'video/webm') : ders;
    const original = uploadOk(info.url) && info.size <= 1.5e9 ? { label: 'original', url: info.url, mime: info.mime, height: Number(info.height) || 0 } : null;
    const all = qualities.concat(original ? [original] : []);
    if (!all.length) return { ok: false, reason: 'The Commons file has no streamable version.' };
    return { ok: true, name, license: short, licenseUrl: /^https?:\/\//.test(url) ? url.slice(0, 200) : '', duration: Number(info.duration) || 0, qualities: all,
      descriptionUrl: /^https:\/\/commons\.wikimedia\.org\//.test(info.descriptionurl || '') ? info.descriptionurl : '',
      artist: val('Artist').replace(/<[^>]*>/g, '').slice(0, 120) };
  });

  async function probe(url, headers = {}) {
    const r = await fetch(url, { headers: { 'User-Agent': userAgent, Range: 'bytes=0-1023', ...headers }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    const ct = r.headers.get('content-type') || '';
    try { await r.body?.cancel(); } catch { /* ignore */ }
    if (r.status !== 200 && r.status !== 206) throw new Error('media HTTP ' + r.status);
    if (!/^(video|application\/(octet-stream|ogg))/.test(ct)) throw new Error('media is not video (' + ct.slice(0, 40) + ')');
    return true;
  }

  async function resolveArchive(def, req, links) {
    if (req.type !== 'movie') return { status: 'unavailable', reason: 'The Internet Archive adapter supports movies only.' };
    if (!req.imdb && !req.tmdb) return { status: 'unavailable', reason: 'No IMDb or TMDB id is known for this title, and titles are never matched by name.' };
    try {
      if (!links.ia.length) { record(def.id, true); return { status: 'unavailable', reason: 'Wikidata does not link this title to an Internet Archive item.' }; }
      let lastReason = '';
      for (const id of links.ia) {
        const item = await archiveItem(id);
        if (!item.ok) { lastReason = item.reason; continue; }
        if (item.duration && item.duration < minSeconds(req.runtime)) { lastReason = 'The Archive item is much shorter than the film (a clip or trailer), so it is not offered.'; continue; }
        record(def.id, true);
        const dl = archive + '/download/' + encodeURIComponent(id) + '/' + encPath(item.file);
        return { status: 'available', playback: 'native', media: { url: dl, mime: item.mime }, embedUrl: archive + '/embed/' + encodeURIComponent(id), itemUrl: archive + '/details/' + encodeURIComponent(id), archiveId: id,
          license: { name: item.rights || 'Public domain / Creative Commons', url: item.licenseUrl }, durationSeconds: item.duration || null,
          evidence: 'Wikidata links ' + (req.imdb ? 'IMDb ' + req.imdb : 'TMDB ' + req.tmdb) + ' to Internet Archive item “' + id + '”; the Archive states the licence ' + item.licenseUrl + ' and the item has a video file.',
          licenseUrl: item.licenseUrl };
      }
      record(def.id, true);
      return { status: 'unavailable', reason: lastReason || 'No playable, licensed Internet Archive item.' };
    } catch (e) {
      record(def.id, false, e && e.message);
      return { status: 'error', reason: 'The availability check failed (' + (e && e.name === 'TimeoutError' ? 'timed out' : 'service unreachable') + '). Try again later.' };
    }
  }

  async function resolveCommons(def, req, links) {
    if (req.type !== 'movie') return { status: 'unavailable', reason: 'The Wikimedia Commons adapter supports movies only.' };
    if (!req.imdb && !req.tmdb) return { status: 'unavailable', reason: 'No IMDb or TMDB id is known for this title, and titles are never matched by name.' };
    try {
      if (!links.commons.length) { record(def.id, true); return { status: 'unavailable', reason: 'Wikidata links no Wikimedia Commons film file to this title.' }; }
      let lastReason = '';
      for (const name of links.commons) {
        const f = await commonsFile(name);
        if (!f.ok) { lastReason = f.reason; continue; }
        if (f.duration && f.duration < minSeconds(req.runtime)) { lastReason = 'The Commons file is much shorter than the film (a trailer or clip), so it is not offered.'; continue; }
        record(def.id, true);
        return { status: 'available', playback: 'native', media: { url: f.qualities.find((q) => q.label === '480p')?.url || f.qualities[0].url, mime: (f.qualities.find((q) => q.label === '480p') || f.qualities[0]).mime },
          qualities: f.qualities.map((q) => ({ label: q.label, url: q.url, mime: q.mime })), itemUrl: f.descriptionUrl, license: { name: f.license, url: f.licenseUrl }, attribution: f.artist, durationSeconds: f.duration || null,
          evidence: 'Wikidata links ' + (req.imdb ? 'IMDb ' + req.imdb : 'TMDB ' + req.tmdb) + ' to the Commons file “' + name + '”, which Commons licenses as ' + f.license + '.', licenseUrl: f.licenseUrl };
      }
      record(def.id, true);
      return { status: 'unavailable', reason: lastReason || 'No free-licensed full-length Commons file.' };
    } catch (e) {
      record(def.id, false, e && e.message);
      return { status: 'error', reason: 'The availability check failed (' + (e && e.name === 'TimeoutError' ? 'timed out' : 'service unreachable') + '). Try again later.' };
    }
  }

  const libKey = (type, tmdb, season, episode) => (type === 'movie' ? 'movie-' + tmdb : 'tv-' + tmdb + '-' + season + '-' + episode);
  function resolveOwned(def, req) {
    if (!req.tmdb) return { status: 'unavailable', reason: 'The library is keyed by TMDB id.' };
    const e = stored.library[libKey(req.type, req.tmdb, req.season, req.episode)];
    if (!e) return { status: 'unavailable', reason: 'This ' + (req.type === 'tv' ? 'episode' : 'movie') + ' is not in the site library.' };
    if (!mediaHosts.has(new URL(e.url).origin)) return { status: 'unavailable', reason: 'The file host is no longer in MEDIA_ORIGINS.' };
    return { status: 'available', playback: 'native', mediaOrigin: new URL(e.url).origin, media: { url: e.url, mime: e.mime }, license: { name: 'Owner-attested rights', url: '' }, itemUrl: '', durationSeconds: null,
      evidence: 'The site owner added this file with the rights statement: ' + e.rights, rightsStatement: e.rights };
  }

  const defFor = (id) => REGISTRY.find((d) => d.id === id);
  const resolveFor = async (def, req, links) => def.id === 'internet-archive' ? resolveArchive(def, req, links) : def.id === 'wikimedia-commons' ? resolveCommons(def, req, links) : resolveOwned(def, req);

  return {
    get version() { return version; },
    adminEnabled: !!adminToken,
    authorize(header) {
      if (!adminToken || typeof header !== 'string') return false;
      const m = /^Bearer (.{1,300})$/.exec(header);
      if (!m) return false;
      const a = crypto.createHash('sha256').update(m[1]).digest(), b = crypto.createHash('sha256').update(adminToken).digest();
      return crypto.timingSafeEqual(a, b);
    },
    publicProviders() { return REGISTRY.map(publicView).sort(byPriority); },
    adminProviders() { return REGISTRY.map(adminView).sort(byPriority); },

    update(id, patch) {
      const def = defFor(id);
      if (!def) return { error: 'Unknown provider', status: 404 };
      if (def.buildable === false && patch && patch.enabled === true) return { error: def.missing };
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { error: 'Body must be a JSON object' };
      const cur = { ...stored.providers[id] };
      if ('enabled' in patch) { if (typeof patch.enabled !== 'boolean') return { error: 'enabled must be true or false' }; cur.enabled = patch.enabled; }
      if ('priority' in patch) { if (!Number.isInteger(patch.priority) || patch.priority < 0 || patch.priority > 999) return { error: 'priority must be a whole number from 0 to 999' }; cur.priority = patch.priority; }
      if ('name' in patch) { if (typeof patch.name !== 'string' || patch.name.length > 60) return { error: 'name must be at most 60 characters' }; cur.name = patch.name.trim(); }
      if ('logo' in patch) { if (patch.logo !== '' && !sanitizeLogo(patch.logo)) return { error: 'logo must be an https URL or an images/ file of this site' }; cur.logo = patch.logo; }
      if ('contentTypes' in patch) {
        if (!Array.isArray(patch.contentTypes) || !patch.contentTypes.length || !patch.contentTypes.every((t) => def.contentTypes.includes(t))) return { error: 'contentTypes must be a non-empty subset of: ' + def.contentTypes.join(', ') };
        cur.contentTypes = [...new Set(patch.contentTypes)];
      }
      if ('rightsStatement' in patch) { if (typeof patch.rightsStatement !== 'string' || patch.rightsStatement.length > 400) return { error: 'rightsStatement must be at most 400 characters' }; cur.rightsStatement = patch.rightsStatement.trim(); }
      if ('credential' in patch) { if (typeof patch.credential !== 'string' || patch.credential.length > 300 || /[\r\n]/.test(patch.credential)) return { error: 'credential must be a single line of at most 300 characters' }; cur.credential = patch.credential; }
      const merged = { ...fresh(def), ...cur };
      if (def.kind === 'gated' && merged.enabled && String(merged.rightsStatement).trim().length < 20) return { error: 'A third-party embed host cannot be enabled without a rights statement (20 to 400 characters) naming the licence or permission you hold.' };
      if ('isDefault' in patch && typeof patch.isDefault !== 'boolean') return { error: 'isDefault must be true or false' };
      if (patch.isDefault === true && !(merged.enabled && merged.contentTypes.length && (def.kind !== 'gated' || String(merged.rightsStatement).trim().length >= 20))) return { error: 'Only an enabled provider can be the default' };
      stored.providers[id] = cur;
      if (patch.isDefault === true) stored.defaultProvider = id;
      persist();
      return { ok: true, provider: adminView(def) };
    },

    // Owner library (admin only). Entries: { type, tmdb, season?, episode?, title?, url, mime, rights }.
    libraryList() { return libraryEntries().sort((a, b) => a.key.localeCompare(b.key)); },
    libraryPut(e) {
      if (!e || typeof e !== 'object') return { error: 'Body must be a JSON object' };
      if (!TYPES.includes(e.type)) return { error: 'type must be movie or tv' };
      if (!TMDB.test(String(e.tmdb))) return { error: 'tmdb must be a TMDB id' };
      let season = null, episode = null;
      if (e.type === 'tv') {
        if (!/^(0|[1-9]\d?)$/.test(String(e.season)) || !/^[1-9]\d{0,3}$/.test(String(e.episode))) return { error: 'TV entries need a season (0 to 99) and an episode (1 to 9999)' };
        season = Number(e.season); episode = Number(e.episode);
      }
      let u; try { u = new URL(e.url); } catch { return { error: 'url must be a valid https URL' }; }
      if (u.protocol !== 'https:' || u.username || u.password || u.hash || String(e.url).length > 500) return { error: 'url must be https without credentials' };
      if (!mediaHosts.has(u.origin)) return { error: 'The file host ' + u.origin + ' is not in MEDIA_ORIGINS' };
      if (!/^video\/(mp4|webm|ogg)$/.test(e.mime || '')) return { error: 'mime must be video/mp4, video/webm or video/ogg' };
      const rights = typeof e.rights === 'string' ? e.rights.trim() : '';
      if (rights.length < 20 || rights.length > 400) return { error: 'A rights statement of 20 to 400 characters is required for every library entry' };
      const key = libKey(e.type, String(e.tmdb), season, episode);
      if (!stored.library[key] && libraryEntries().length >= 5000) return { error: 'Library is full (5000 entries)' };
      stored.library[key] = { key, type: e.type, tmdb: String(e.tmdb), season, episode, title: typeof e.title === 'string' ? e.title.slice(0, 120) : '', url: u.href, mime: e.mime, rights };
      persist();
      return { ok: true, entry: stored.library[key] };
    },
    libraryDelete(key) {
      if (!/^(movie-\d{1,9}|tv-\d{1,9}-\d{1,2}-\d{1,4})$/.test(key) || !stored.library[key]) return { error: 'No such library entry', status: 404 };
      delete stored.library[key]; persist(); return { ok: true };
    },

    // Sources for one movie/episode: confirmed-available first, then by admin priority. TV is served only by the owner library and
    // gated hosts; the licensed adapters do not list themselves for TV.
    async sources(req) {
      const out = [];
      const wants = REGISTRY.filter((def) => { const c = cfgFor(def); return effectiveEnabled(def, c) && c.contentTypes.includes(req.type); });
      let links = { ia: [], commons: [] }, linkError = null;
      if (wants.some((d) => d.id === 'internet-archive' || d.id === 'wikimedia-commons') && req.type === 'movie') {
        try { links = await linksFor(req); } catch (e) { linkError = e; }
      }
      await Promise.all(wants.map(async (def) => {
        const base = publicView(def);
        if (def.kind === 'gated') {
          out.push(!req.tmdb ? { ...base, status: 'unavailable', reason: 'This provider needs a TMDB id.' } : { ...base, status: 'unknown', reason: 'This provider offers no availability API, so Movees cannot confirm the title is there.' });
        } else if (def.kind === 'owned') out.push({ ...base, ...resolveOwned(def, req) });
        else if (linkError) { record(def.id, false, linkError.message); out.push({ ...base, status: 'error', reason: 'The availability check failed (Wikidata unreachable). Try again later.' }); }
        else out.push({ ...base, ...(await resolveFor(def, req, links)) });
      }));
      return out.sort((a, b) => (a.status === 'available' ? 0 : 1) - (b.status === 'available' ? 0 : 1) || byPriority(a, b));
    },

    // Batch availability for a row of cards: { id: 'available' | 'none' | 'error' }. Cheap candidates come from ONE Wikidata query;
    // each candidate is then fully verified (licence, file, duration) exactly like a single-title check.
    async availability(type, ids) {
      const out = Object.fromEntries(ids.map((i) => [i, 'none']));
      const owned = (i) => libraryEntries().some((e) => e.type === type && e.tmdb === i);
      const cOwned = cfgFor(defFor('owner-library'));
      for (const i of ids) if (effectiveEnabled(defFor('owner-library'), cOwned) && cOwned.contentTypes.includes(type) && owned(i)) out[i] = 'available';
      if (type !== 'movie') return out;
      const useIa = effectiveEnabled(defFor('internet-archive'), cfgFor(defFor('internet-archive'))), useCm = effectiveEnabled(defFor('wikimedia-commons'), cfgFor(defFor('wikimedia-commons')));
      if (!useIa && !useCm) return out;
      const todo = ids.filter((i) => out[i] !== 'available');
      let rows;
      try {
        rows = await cached('wdb:' + todo.join(','), DAY, async () => {
          const q = `SELECT ?t ?ia ?video WHERE { VALUES ?t { ${todo.map((i) => `"${i}"`).join(' ')} } ?i wdt:P4947 ?t . OPTIONAL { ?i wdt:P724 ?ia } OPTIONAL { ?i wdt:P10 ?video } } LIMIT 400`;
          const j = await getJson(wikidata + '/sparql?format=json&query=' + encodeURIComponent(q));
          if (!j || !j.results || !Array.isArray(j.results.bindings)) throw new Error('unexpected Wikidata response');
          return j.results.bindings;
        });
      } catch (e) { record('internet-archive', false, e.message); for (const i of todo) out[i] = 'error'; return out; }
      const cand = {};
      for (const b of rows) {
        const t = b.t && b.t.value; if (!TMDB.test(t || '')) continue;
        const c = (cand[t] = cand[t] || { ia: new Set(), cm: new Set() });
        if (b.ia && ARCHIVE_ID.test(b.ia.value)) c.ia.add(b.ia.value);
        if (b.video) { const n = commonsName(b.video.value); if (n) c.cm.add(n); }
      }
      const jobs = [];
      for (const [t, c] of Object.entries(cand)) {
        jobs.push((async () => {
          try {
            if (useCm) for (const n of [...c.cm].slice(0, 2)) { const f = await commonsFile(n); if (f.ok && (!f.duration || f.duration >= minSeconds(0))) { out[t] = 'available'; return; } }
            if (useIa) for (const id of [...c.ia].slice(0, 3)) { const it = await archiveItem(id); if (it.ok && (!it.duration || it.duration >= minSeconds(0))) { out[t] = 'available'; return; } }
          } catch { out[t] = 'error'; }
        })());
      }
      for (let k = 0; k < jobs.length; k += 8) await Promise.all(jobs.slice(k, k + 8));
      return out;
    },

    // A real probe (not a flag): resolves a known title through the same code path and range-requests the video bytes.
    async check(id) {
      const def = defFor(id);
      if (!def || def.kind === 'gated') return { error: 'No health check exists for this provider: it offers no availability API and is never contacted by Movees.', status: 400 };
      try {
        if (id === 'internet-archive') {
          const it = await archiveItem(opts.archiveProbeId || 'Night.Of.The.Living.Dead_1080p');
          if (!it.ok) throw new Error(it.reason);
          await probe(archive + '/download/' + encodeURIComponent(opts.archiveProbeId || 'Night.Of.The.Living.Dead_1080p') + '/' + encPath(it.file));
        } else if (id === 'wikimedia-commons') {
          const f = await commonsFile(opts.commonsProbeFile || 'Big Buck Bunny 4K.webm');
          if (!f.ok) throw new Error(f.reason);
          await probe(f.qualities[0].url);
        } else {
          const e = libraryEntries()[0];
          if (!e) throw new Error('The library has no entries to probe.');
          await probe(e.url);
        }
        record(id, true);
      } catch (e) { record(id, false, e && e.message); }
      return { ok: true, provider: adminView(def) };
    },
    pendingCount() { return REGISTRY.filter((d) => d.kind === 'gated' && !effectiveEnabled(d, cfgFor(d))).length; },
    mediaOrigins() { return [...mediaHosts]; },
    credentialFor(id) { const def = defFor(id); return def ? cfgFor(def).credential : ''; },
    clearCache() { memo.clear(); }
  };
}
