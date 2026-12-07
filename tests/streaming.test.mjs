// Streaming: provider manager, the proxy's /providers /sources /admin routes, the browser source loader and watch progress.
// Upstreams (Wikidata, Internet Archive) are LOCAL FAKES that follow the documented response shapes. That proves Movees' own logic
// (identifier matching, evidence rules, validation, auth, persistence). Real-service behaviour is checked in tests/live/.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProviderManager, REGISTRY } from '../server/providers.mjs';
import { createProxy } from '../server/tmdb-proxy.mjs';
import { loadMovees, memoryStorage, plain, stubFetch, json } from './helpers.mjs';

const SITE = 'https://site.test';
const TOKEN = 'a-long-random-admin-token-0123456789';
const listen = (server) => new Promise((res) => server.listen(0, '127.0.0.1', () => res(server.address().port)));

// Fake Wikidata + Internet Archive + Wikimedia Commons. IMDb/TMDB id -> candidate Archive items and Commons files.
const WD = {
  tt0000001: { ia: ['good-film'] }, tt0000002: { ia: ['dark-film'] }, tt0000003: { ia: ['no-video'] }, tt0000004: { ia: ['dark-film', 'good-film'] },
  tt0000005: { ia: ['unlicensed-film'] }, tt0000006: { ia: ['trailer-film'] },
  tt0000007: { video: ['Free Film.webm'] }, tt0000008: { video: ['Trailer.webm'] }, tt0000009: { video: ['NonFree.webm'] }
};
const WD_TMDB = { 70: 'tt0000007', 71: 'tt0000001', 72: 'tt0000005', 73: 'tt0000008' };
const IA = {
  'good-film': { metadata: { mediatype: 'movies', title: 'Good Film', licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/', rights: 'Public Domain' }, files: [{ name: 'good.mp4', format: 'h.264', source: 'derivative', length: '5400' }, { name: 'good.ogv', format: 'Ogg Video', source: 'derivative', length: '5400' }] },
  'dark-film': { is_dark: true, metadata: { mediatype: 'movies' }, files: [{ name: 'x.mp4' }] },
  'no-video': { metadata: { mediatype: 'movies', licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/' }, files: [{ name: 'readme.txt' }] },
  'unlicensed-film': { metadata: { mediatype: 'movies', title: 'Copyrighted upload' }, files: [{ name: 'u.mp4', format: 'h.264', length: '6000' }] },
  'trailer-film': { metadata: { mediatype: 'movies', licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/' }, files: [{ name: 't.mp4', format: 'h.264', length: '120' }] }
};
const CM = (dur, lic, copyrighted) => ({ size: 1e8, mime: 'video/webm', duration: dur, height: 720, url: '@BASE@/wikipedia/commons/a/ab/F.webm', descriptionurl: 'https://commons.wikimedia.org/wiki/File:F.webm',
  derivatives: [{ transcodekey: '360p.vp9.webm', type: 'video/webm; codecs="vp9, opus"', height: 360, src: '@BASE@/wikipedia/commons/transcoded/a/ab/F.webm/F.webm.360p.vp9.webm' },
    { transcodekey: '480p.vp9.webm', type: 'video/webm; codecs="vp9, opus"', height: 480, src: '@BASE@/wikipedia/commons/transcoded/a/ab/F.webm/F.webm.480p.vp9.webm' },
    { transcodekey: '360p.mpeg4.mov', type: 'video/quicktime; codecs="mp4v"', height: 360, src: '@BASE@/wikipedia/commons/transcoded/a/ab/F.webm/F.webm.360p.mov' }],
  extmetadata: { LicenseShortName: { value: lic }, Copyrighted: { value: copyrighted }, LicenseUrl: { value: 'https://creativecommons.org/publicdomain/mark/1.0' }, Artist: { value: '<b>A. Filmmaker</b>' } } });
const COMMONS = { 'Free Film.webm': CM(5400, 'Public domain', 'False'), 'Trailer.webm': CM(120, 'Public domain', 'False'), 'NonFree.webm': CM(5400, 'All rights reserved', 'True') };
async function fakeUpstream() {
  const calls = { wikidata: 0, archive: 0, commons: 0 };
  let base = '';
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    if (u.pathname === '/sparql') {
      calls.wikidata += 1;
      const q = u.searchParams.get('query') || '';
      const rows = [];
      const batch = /VALUES \?t \{([^}]*)\}/.exec(q);
      const keys = batch ? [...batch[1].matchAll(/"(\d+)"/g)].map((m) => ['t', m[1]]) : [...q.matchAll(/P345 "(tt\d+)"/g)].map((m) => ['imdb', m[1]]).concat([...q.matchAll(/P4947 "(\d+)"/g)].map((m) => ['tmdb', m[1]]));
      for (const [kind, v] of keys) {
        const rec = WD[kind === 'imdb' ? v : WD_TMDB[v]];
        if (!rec) continue;
        const t = kind === 't' ? { t: { value: v } } : {};
        for (const ia of rec.ia || []) rows.push({ ...t, ia: { value: ia } });
        for (const vd of rec.video || []) rows.push({ ...t, video: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(vd) } });
      }
      return res.end(JSON.stringify({ results: { bindings: rows } }));
    }
    const m = /^\/metadata\/([^/]+)$/.exec(u.pathname);
    if (m) { calls.archive += 1; const body = IA[decodeURIComponent(m[1])]; return res.end(JSON.stringify(body || {})); }
    if (u.pathname === '/w/api.php') {
      calls.commons += 1;
      const name = (u.searchParams.get('titles') || '').replace(/^File:/, '');
      const f = COMMONS[name];
      const body = JSON.stringify({ query: { pages: [f ? { title: 'File:' + name, videoinfo: [JSON.parse(JSON.stringify(f).replaceAll('@BASE@', base))] } : { title: 'File:' + name, missing: true }] } });
      return res.end(body);
    }
    if (u.pathname.startsWith('/download/') || u.pathname.startsWith('/wikipedia/') || u.pathname.startsWith('/owner/')) { res.statusCode = 206; res.setHeader('Content-Type', 'video/mp4'); return res.end('0123456789'); }
    res.statusCode = 500; res.end('{}');
  });
  const port = await listen(srv);
  base = 'http://127.0.0.1:' + port;
  return { base, calls, close: () => { srv.close(); srv.closeAllConnections?.(); } };
}
async function manager(extra = {}) {
  const up = await fakeUpstream();
  const m = createProviderManager({ wikidataBase: up.base, archiveBase: up.base, commonsBase: up.base, allowHttpMedia: true, archiveProbeId: 'good-film', commonsProbeFile: 'Free Film.webm', adminToken: TOKEN, ...extra });
  return { m, up };
}

test('registry: two licensed providers, the owner library, ten buildable third-party hosts and PlayIMDb tracked as not integrable', () => {
  const licensed = REGISTRY.filter((d) => d.kind === 'licensed'), gated = REGISTRY.filter((d) => d.kind === 'gated');
  assert.deepEqual(licensed.map((d) => d.id), ['internet-archive', 'wikimedia-commons']);
  assert.deepEqual(REGISTRY.filter((d) => d.kind === 'owned').map((d) => d.id), ['owner-library']);
  assert.equal(gated.length, 11);
  for (const d of gated.filter((x) => x.buildable)) { assert.equal(d.defaultEnabled, false); assert.equal(d.verification, 'unverified'); assert.match(d.origin, /^https:\/\/[a-z0-9.-]+$/); }
  const pi = REGISTRY.find((d) => d.id === 'playimdb');
  assert.equal(pi.buildable, false); assert.equal(pi.origin, '', 'no URL or origin is guessed'); assert.match(pi.missing, /documentation/);
});

test('Internet Archive: a movie is offered only with Wikidata + Archive evidence', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  const r = await m.sources({ type: 'movie', tmdb: '1', imdb: 'tt0000001' });
  const ia = r.find((s) => s.id === 'internet-archive');
  assert.equal(ia.status, 'available');
  assert.equal(ia.embedUrl, up.base + '/embed/good-film');
  assert.equal(ia.playback, 'native');
  assert.deepEqual(plain(ia.media), { url: up.base + '/download/good-film/good.mp4', mime: 'video/mp4' }, 'the h.264 derivative is preferred');
  assert.match(ia.evidence, /Wikidata links IMDb tt0000001/);
  assert.equal(ia.licenseUrl, 'https://creativecommons.org/publicdomain/mark/1.0/');
  assert.equal(r.filter((s) => s.kind === 'gated').length, 0, 'disabled hosts are not listed');
});

test('Internet Archive: taken-down, video-less, unlinked, TV and id-less titles are reported unavailable with a reason', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  const get = async (req) => (await m.sources(req)).find((s) => s.id === 'internet-archive');
  assert.match((await get({ type: 'movie', tmdb: '1', imdb: 'tt0000002' })).reason, /taken this item down/);
  assert.match((await get({ type: 'movie', tmdb: '1', imdb: 'tt0000003' })).reason, /no playable video/);
  assert.match((await get({ type: 'movie', tmdb: '1', imdb: 'tt0000005' })).reason, /states no public-domain or Creative Commons licence/, 'a Wikidata link alone is not a licence');
  assert.match((await get({ type: 'movie', tmdb: '1', imdb: 'tt0000006' })).reason, /shorter than the film/, 'a 2-minute item is a trailer, not the film');
  assert.equal((await get({ type: 'movie', tmdb: '71', imdb: '' })).status, 'available', 'TMDB id alone is enough (Wikidata P4947)');
  assert.equal((await get({ type: 'movie', tmdb: '', imdb: '' })).status, 'unavailable');
  assert.match((await get({ type: 'movie', tmdb: '1', imdb: 'tt9999999' })).reason, /does not link/);
  assert.equal((await get({ type: 'movie', tmdb: '1', imdb: 'tt0000004' })).status, 'available', 'second linked item is used when the first is dark');
  assert.equal((await m.sources({ type: 'tv', tmdb: '1', imdb: 'tt0000001', season: '1', episode: '1' })).find((s) => s.id === 'internet-archive'), undefined, 'adapter is movie-only: not even listed for TV');
  const noId = await get({ type: 'movie', tmdb: '', imdb: '' });
  assert.equal(noId.status, 'unavailable'); assert.match(noId.reason, /never matched by name/);
});

test('lookups are cached and de-duplicated: one title costs one Wikidata and one Archive request', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  await Promise.all([1, 2, 3].map(() => m.sources({ type: 'movie', tmdb: '1', imdb: 'tt0000001' })));
  await m.sources({ type: 'movie', tmdb: '1', imdb: 'tt0000001' });
  assert.deepEqual(up.calls, { wikidata: 1, archive: 1, commons: 0 });
});

test('an unreachable upstream is an "error" status (never "available") and is recorded in diagnostics', async (t) => {
  const m = createProviderManager({ wikidataBase: 'http://127.0.0.1:1', archiveBase: 'http://127.0.0.1:1', adminToken: TOKEN, timeoutMs: 500 });
  const ia = (await m.sources({ type: 'movie', tmdb: '1', imdb: 'tt0000001' })).find((s) => s.id === 'internet-archive');
  assert.equal(ia.status, 'error');
  const d = m.adminProviders().find((p) => p.id === 'internet-archive').diagnostics;
  assert.equal(d.failures, 1); assert.equal(d.status, 'failing'); assert.ok(d.lastError);
});

test('third-party hosts: disabled by default, need a rights statement, then listed as "unknown" (never "available")', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  assert.match(m.update('vidlink', { enabled: true }).error, /rights statement/);
  assert.equal(m.adminProviders().find((p) => p.id === 'vidlink').enabled, false);
  assert.ok(m.update('vidlink', { enabled: true, rightsStatement: 'Licence agreement 42 with the rights holder, covering these titles.', priority: 5 }).ok);
  const r = await m.sources({ type: 'tv', tmdb: '1396', imdb: '', season: '2', episode: '5' });
  const v = r.find((s) => s.id === 'vidlink');
  assert.equal(v.status, 'unknown'); assert.match(v.reason, /no availability API/);
  assert.equal(r.some((s) => s.id === 'internet-archive'), false);
  assert.equal(r.find((s) => s.id === 'vidlink').rightsStatement.includes('agreement 42'), true);
});

test('PlayIMDb/IMDb.su cannot be enabled (no documentation); statuses distinguish active, pending and not-integrable', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  assert.match(m.update('playimdb', { enabled: true, rightsStatement: 'Licence agreement 42 with the rights holder.' }).error, /documentation/);
  const st = Object.fromEntries(m.adminProviders().map((p) => [p.id, p.integrationStatus]));
  assert.equal(st['internet-archive'], 'enabled-unchecked', 'integrated is not proven working until a health check succeeds'); assert.equal(st['owner-library'], 'needs-config', 'no MEDIA_ORIGINS'); assert.equal(st.vidlink, 'pending-authorization'); assert.equal(st.playimdb, 'not-integrable');
  assert.match(m.adminProviders().find((p) => p.id === 'vidlink').missing, /Pending authorization/);
  m.update('vidlink', { enabled: true, rightsStatement: 'Licence agreement 42 with the rights holder.' });
  assert.equal(m.adminProviders().find((p) => p.id === 'vidlink').integrationStatus, 'enabled-unchecked', 'an enabled third-party host is never reported active: it cannot be health-checked');
  assert.equal(m.adminProviders().find((p) => p.id === 'vidlink').canCheck, false);
  assert.equal(m.adminProviders().find((p) => p.id === 'vidlink').missing, '');
  assert.equal(m.pendingCount(), 10, 'eleven third-party entries minus the one enabled');
});

test('admin updates are validated; unknown fields are not stored; credentials are never returned', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  for (const bad of [{ priority: -1 }, { priority: 1000 }, { priority: 1.5 }, { priority: '3' }, { enabled: 'yes' }, { name: 'x'.repeat(61) }, { logo: 'javascript:alert(1)' }, { logo: 'http://x.test/a.png' }, { logo: 'https://u:p@x.test/a.png' },
    { contentTypes: [] }, { contentTypes: ['tv'] }, { credential: 'a\nb' }, { rightsStatement: 'x'.repeat(401) }, { isDefault: 'true' }, []]) {
    assert.ok(m.update('internet-archive', bad).error, JSON.stringify(bad));
  }
  assert.equal(m.update('nope', {}).status, 404);
  const ok = m.update('internet-archive', { priority: 3, name: 'Archive', logo: 'images/x.svg', credential: 'SECRET-KEY-123', evil: '<script>' });
  assert.ok(ok.ok);
  const all = JSON.stringify([m.adminProviders(), m.publicProviders(), ok]);
  assert.ok(!all.includes('SECRET-KEY-123'), 'credential never leaves the manager');
  assert.ok(!all.includes('evil'));
  assert.equal(m.adminProviders().find((p) => p.id === 'internet-archive').hasCredential, true);
  assert.equal(m.credentialFor('internet-archive'), 'SECRET-KEY-123');
  assert.match(m.update('vidy', { isDefault: true }).error, /enabled/);
});

test('priority order, the default provider and disabling are applied', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  m.update('vidlink', { enabled: true, rightsStatement: 'Licence agreement 42 with the rights holder.', priority: 0 });
  m.update('internet-archive', { priority: 50, isDefault: true });
  const list = m.publicProviders();
  assert.equal(list[0].id, 'vidlink');
  assert.equal(list.find((p) => p.id === 'internet-archive').isDefault, true);
  m.update('internet-archive', { enabled: false });
  assert.equal((await m.sources({ type: 'movie', tmdb: '1', imdb: 'tt0000001' })).some((s) => s.id === 'internet-archive'), false);
});

test('Wikimedia Commons: free licence, full length, several quality levels; trailers and non-free files are refused', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  const get = async (req) => (await m.sources({ type: 'movie', ...req })).find((s) => s.id === 'wikimedia-commons');
  const ok = await get({ tmdb: '1', imdb: 'tt0000007', runtime: 90 });
  assert.equal(ok.status, 'available'); assert.equal(ok.playback, 'native');
  assert.equal(ok.media.url, up.base + '/wikipedia/commons/transcoded/a/ab/F.webm/F.webm.480p.vp9.webm', '480p webm is the default');
  assert.deepEqual(plain(ok.qualities.map((q) => q.label)), ['360p', '480p', 'original']);
  assert.equal(ok.license.name, 'Public domain'); assert.equal(ok.attribution, 'A. Filmmaker');
  assert.match((await get({ tmdb: '1', imdb: 'tt0000008', runtime: 90 })).reason, /shorter than the film/);
  assert.match((await get({ tmdb: '1', imdb: 'tt0000009' })).reason, /no free licence/);
  assert.match((await get({ tmdb: '1', imdb: 'tt0000001' })).reason, /links no Wikimedia Commons/);
  assert.equal((await get({ tmdb: '73', imdb: '' , runtime: 90 })).status, 'unavailable', 'TMDB-only lookup also applies the duration rule');
});

test('Commons derivative and original URLs must be on upload.wikimedia.org (https) in production mode', async (t) => {
  const up = await fakeUpstream(); t.after(up.close);
  const m = createProviderManager({ wikidataBase: up.base, archiveBase: up.base, commonsBase: up.base, adminToken: TOKEN });   // allowHttpMedia off
  const r = (await m.sources({ type: 'movie', tmdb: '1', imdb: 'tt0000007' })).find((s) => s.id === 'wikimedia-commons');
  assert.equal(r.status, 'unavailable'); assert.match(r.reason, /no streamable version/);
});

test('owner library: needs MEDIA_ORIGINS, validates entries, serves movies and exact TV episodes', async (t) => {
  const none = createProviderManager({ adminToken: TOKEN });
  assert.match(none.libraryPut({ type: 'movie', tmdb: 1, url: 'https://cdn.test/a.mp4', mime: 'video/mp4', rights: 'We own all rights to this title.' }).error, /MEDIA_ORIGINS/);
  const { m, up } = await manager({ mediaOrigins: ['https://cdn.test'] }); t.after(up.close);
  const entry = { type: 'tv', tmdb: 1396, season: 2, episode: 5, url: 'https://cdn.test/s2e5.mp4', mime: 'video/mp4', rights: 'Licensed from the producer, agreement 7.' };
  for (const bad of [{ ...entry, url: 'http://cdn.test/a.mp4' }, { ...entry, url: 'https://evil.test/a.mp4' }, { ...entry, url: 'https://u:p@cdn.test/a.mp4' }, { ...entry, mime: 'text/html' }, { ...entry, rights: 'short' },
    { ...entry, season: undefined }, { ...entry, episode: 0 }, { ...entry, type: 'anime' }, { ...entry, tmdb: 'abc' }, null]) assert.ok(m.libraryPut(bad).error, JSON.stringify(bad));
  assert.ok(m.libraryPut(entry).ok);
  assert.ok(m.libraryPut({ type: 'movie', tmdb: 603, url: 'https://cdn.test/matrix.mp4', mime: 'video/mp4', rights: 'Licensed from the producer, agreement 8.' }).ok);
  const ep = async (season, episode) => (await m.sources({ type: 'tv', tmdb: '1396', season: String(season), episode: String(episode) })).find((s) => s.id === 'owner-library');
  assert.equal((await ep(2, 5)).status, 'available'); assert.equal((await ep(2, 5)).media.url, 'https://cdn.test/s2e5.mp4'); assert.equal((await ep(2, 5)).mediaOrigin, 'https://cdn.test');
  assert.equal((await ep(2, 6)).status, 'unavailable', 'another episode is not the same entry'); assert.equal((await ep(1, 5)).status, 'unavailable');
  assert.equal((await m.sources({ type: 'movie', tmdb: '603' })).find((s) => s.id === 'owner-library').status, 'available');
  assert.deepEqual(plain(await m.availability('tv', ['1396', '5'])), { 1396: 'available', 5: 'none' });
  assert.equal(m.libraryDelete('tv-1396-2-5').ok, true); assert.equal(m.libraryDelete('tv-1396-2-5').status, 404);
  assert.equal(m.libraryDelete('../x').status, 404);
});

test('batch availability: one Wikidata query; only licensed, full-length candidates count', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  const r = await m.availability('movie', ['70', '71', '72', '73', '999']);
  assert.deepEqual(plain(r), { 70: 'available', 71: 'available', 72: 'none', 73: 'none', 999: 'none' });
  assert.equal(up.calls.wikidata, 1);
  assert.deepEqual(plain(await m.availability('tv', ['70'])), { 70: 'none' }, 'licensed adapters never claim TV');
  const down = createProviderManager({ wikidataBase: 'http://127.0.0.1:1', archiveBase: 'http://127.0.0.1:1', adminToken: TOKEN, timeoutMs: 400 });
  assert.deepEqual(plain(await down.availability('movie', ['70'])), { 70: 'error' }, 'an outage is "error", never "available" and never silently "none"');
});

test('health check: a real probe turns "enabled-unchecked" into "active", and a failing probe into "failing"', async (t) => {
  const { m, up } = await manager(); t.after(up.close);
  assert.equal(m.adminProviders().find((p) => p.id === 'wikimedia-commons').integrationStatus, 'enabled-unchecked');
  const r = await m.check('wikimedia-commons');
  assert.equal(r.provider.integrationStatus, 'active'); assert.ok(r.provider.diagnostics.lastOkAt > 0);
  assert.equal((await m.check('internet-archive')).provider.integrationStatus, 'active');
  assert.equal((await m.check('vidlink')).status, 400, 'third-party hosts are never contacted');
  const bad = createProviderManager({ wikidataBase: up.base, archiveBase: 'http://127.0.0.1:1', commonsBase: up.base, adminToken: TOKEN, timeoutMs: 400, archiveProbeId: 'good-film' });
  const f = await bad.check('internet-archive');
  assert.equal(f.provider.integrationStatus, 'failing'); assert.ok(f.provider.diagnostics.lastError);
  assert.equal((await m.check('owner-library')).provider.diagnostics.lastError, 'The library has no entries to probe.');
});

test('settings persist to a 0600-style file and reload; a corrupt file falls back to defaults', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movees-prov-')); const file = path.join(dir, 'p.json');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const a = createProviderManager({ file, adminToken: TOKEN });
  a.update('internet-archive', { priority: 7, credential: 'abc' });
  const b = createProviderManager({ file, adminToken: TOKEN });
  assert.equal(b.publicProviders().find((p) => p.id === 'internet-archive').priority, 7);
  assert.equal(b.credentialFor('internet-archive'), 'abc');
  fs.writeFileSync(file, '{not json');
  assert.equal(createProviderManager({ file, adminToken: TOKEN }).publicProviders().find((p) => p.id === 'internet-archive').enabled, true);
});

test('authorize: constant-time bearer check, off when the token is missing or too short', () => {
  const m = createProviderManager({ adminToken: TOKEN });
  assert.equal(m.authorize('Bearer ' + TOKEN), true);
  for (const h of ['Bearer wrong', TOKEN, 'bearer ' + TOKEN, 'Bearer ', undefined, null, 'Bearer ' + TOKEN + 'x']) assert.equal(m.authorize(h), false);
  assert.equal(createProviderManager({ adminToken: 'short' }).adminEnabled, false);
  assert.equal(createProviderManager({ adminToken: 'short' }).authorize('Bearer short'), false);
  assert.equal(createProviderManager({}).authorize('Bearer ' + TOKEN), false);
});

// ---- proxy routes --------------------------------------------------------------------------------------------------
async function proxyEnv(opts = {}) {
  const up = await fakeUpstream();
  const proxy = createProxy({ apiKey: 'SECRET_KEY_0123456789abcdef', origins: [SITE], log: false, wikidataBase: up.base, archiveBase: up.base, adminToken: TOKEN, ...opts });
  const port = await listen(proxy);
  const call = (p, init = {}) => fetch('http://127.0.0.1:' + port + p, { ...init, headers: { Origin: SITE, ...(init.headers || {}) } });
  return { call, up, proxy, close: () => { proxy.close(); proxy.closeAllConnections?.(); up.close(); } };
}

test('proxy /sources: validates input, returns evidence and identifiers, caches', async (t) => {
  const { call, up, close } = await proxyEnv(); t.after(close);
  const r = await call('/sources?type=movie&tmdb=603&imdb=tt0000001');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.identifiers, { tmdb: '603', imdb: 'tt0000001', season: null, episode: null });
  assert.equal(j.sources[0].id, 'internet-archive'); assert.equal(j.sources[0].status, 'available');
  assert.equal((await call('/sources?type=movie&tmdb=603&imdb=tt0000001')).headers.get('x-proxy-cache'), 'HIT');
  assert.equal(up.calls.archive, 1);
  for (const q of ['type=movie', 'type=anime&tmdb=1', 'type=movie&tmdb=0', 'type=movie&tmdb=1&imdb=tt1', 'type=movie&tmdb=1%27', 'type=tv&tmdb=1', 'type=tv&tmdb=1&season=1', 'type=tv&tmdb=1&season=-1&episode=1', 'type=tv&tmdb=1&season=1&episode=0', 'type=movie&tmdb=1234567890']) {
    assert.equal((await call('/sources?' + q)).status, 400, q);
  }
});

test('proxy /sources: a TV episode carries its season and episode; the Archive adapter stays out of TV', async (t) => {
  const { call, close } = await proxyEnv(); t.after(close);
  const j = await (await call('/sources?type=tv&tmdb=1396&imdb=tt0000001&season=2&episode=5')).json();
  assert.deepEqual(j.identifiers, { tmdb: '1396', imdb: 'tt0000001', season: 2, episode: 5 });
  assert.deepEqual(plain(j.sources), []);
});

test('proxy /providers is public and exposes no credential; /capabilities reports streaming', async (t) => {
  const { call, close, proxy } = await proxyEnv(); t.after(close);
  const j = await (await call('/providers')).json();
  assert.ok(j.providers.length >= 11);
  assert.ok(j.providers.every((p) => !('credential' in p) && !('hasCredential' in p)));
  const cap = await (await call('/capabilities')).json();
  assert.equal(cap.streaming, true); assert.equal(cap.admin, true);
});

test('proxy admin API: 404 without a token configured, 401 for a bad token, lock-out after repeated failures', async (t) => {
  const off = await proxyEnv({ adminToken: '' }); t.after(off.close);
  assert.equal((await off.call('/admin/providers', { headers: { Authorization: 'Bearer ' + TOKEN } })).status, 404);
  const { call, close } = await proxyEnv(); t.after(close);
  assert.equal((await call('/admin/providers')).status, 401);
  assert.equal((await call('/admin/providers', { headers: { Authorization: 'Bearer ' + TOKEN } })).status, 200);
  for (let i = 0; i < 10; i++) await call('/admin/providers', { headers: { Authorization: 'Bearer nope' } });
  assert.equal((await call('/admin/providers', { headers: { Authorization: 'Bearer nope' } })).status, 429);
  assert.equal((await call('/admin/providers', { headers: { Authorization: 'Bearer ' + TOKEN } })).status, 429, 'locked out even with the right token until the window passes');
});

test('proxy admin API: update through PUT changes what visitors get; bad bodies are rejected', async (t) => {
  const { call, close } = await proxyEnv(); t.after(close);
  const auth = { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' };
  assert.equal((await call('/admin/providers/internet-archive', { method: 'PUT', headers: auth, body: '{bad' })).status, 400);
  assert.equal((await call('/admin/providers/internet-archive', { method: 'PUT', headers: auth, body: JSON.stringify({ priority: 5000 }) })).status, 400);
  assert.equal((await call('/admin/providers/nope', { method: 'PUT', headers: auth, body: '{}' })).status, 404);
  assert.equal((await call('/admin/providers/internet-archive', { method: 'PUT', body: '{}' })).status, 401);
  assert.equal((await call('/admin/providers/internet-archive', { method: 'PUT', headers: auth, body: 'x'.repeat(20000) })).status, 413);
  const before = await (await call('/sources?type=movie&tmdb=1&imdb=tt0000001')).json();
  assert.equal(before.sources.length, 2, 'Archive and Commons are both enabled by default');
  assert.equal((await call('/admin/providers/internet-archive', { method: 'PUT', headers: auth, body: JSON.stringify({ enabled: false }) })).status, 200);
  assert.equal((await call('/admin/providers/wikimedia-commons', { method: 'PUT', headers: auth, body: JSON.stringify({ enabled: false }) })).status, 200);
  const after = await (await call('/sources?type=movie&tmdb=1&imdb=tt0000001')).json();
  assert.equal(after.sources.length, 0, 'config change invalidates the cached answer');
  assert.equal((await (await call('/providers')).json()).providers.find((p) => p.id === 'internet-archive').enabled, false);
});

test('proxy: PUT is accepted only under /admin; CORS preflight allows the Authorization header', async (t) => {
  const { call, close } = await proxyEnv(); t.after(close);
  assert.equal((await call('/sources?type=movie&tmdb=1', { method: 'PUT' })).status, 405);
  const pre = await call('/admin/providers', { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
});

// ---- browser modules -----------------------------------------------------------------------------------------------
const cfg = (extra = {}) => ({ tmdb: { proxyUrl: 'http://proxy.test' }, ...extra });
const movie = { type: 'movie', id: '603', imdbId: 'tt0133093' };
const archiveSrc = { id: 'internet-archive', name: 'Internet Archive', kind: 'licensed', status: 'available', embedUrl: 'https://archive.org/embed/good-film', priority: 10, capabilities: { fullscreen: true } };

test('sources.load passes the identifiers it already has and never a title', async () => {
  const f = stubFetch(() => json({ identifiers: {}, sources: [archiveSrc] }));
  const { M } = loadMovees({ config: cfg(), fetch: f, files: ['core', 'api', 'playback', 'sources'] });
  const r = await M.sources.load(movie, {});
  const q = new URL(f.calls[0].url).searchParams;
  assert.equal(q.get('type'), 'movie'); assert.equal(q.get('tmdb'), '603'); assert.equal(q.get('imdb'), 'tt0133093'); assert.equal(q.get('title'), null);
  assert.equal(r.sources[0].url, 'https://archive.org/embed/good-film');
});

test('sources.load: TV requests carry the selected season and episode', async () => {
  const f = stubFetch(() => json({ identifiers: {}, sources: [] }));
  const { M } = loadMovees({ config: cfg(), fetch: f, files: ['core', 'api', 'playback', 'sources'] });
  await M.sources.load({ type: 'tv', id: '1396', imdbId: '' }, { season: 2, episode: 5 });
  const q = new URL(f.calls[0].url).searchParams;
  assert.equal(q.get('season'), '2'); assert.equal(q.get('episode'), '5'); assert.equal(q.get('imdb'), null);
});

test('sources.load refuses embed URLs that are not the Internet Archive player (no arbitrary iframe injection)', async () => {
  const bad = ['https://evil.test/embed/good-film', 'http://archive.org/embed/good-film', 'https://archive.org.evil.test/embed/good-film', 'https://archive.org/embed/good-film?x=1', 'https://archive.org/details/good-film',
    'https://archive.org/embed/../x', 'javascript:alert(1)', 'https://archive.org/embed/a/b', 'https://user@archive.org/embed/x', 'https://archive.org:8443/embed/x'];
  for (const embedUrl of bad) {
    const { M } = loadMovees({ config: cfg(), fetch: stubFetch(() => json({ sources: [{ ...archiveSrc, embedUrl }] })), files: ['core', 'api', 'playback', 'sources'] });
    assert.equal((await M.sources.load(movie, {})).sources.length, 0, embedUrl);
  }
  // unavailable licensed sources are kept (with their reason) but have no URL; an "available" claim with no evidence URL is dropped
  const { M } = loadMovees({ config: cfg(), fetch: stubFetch(() => json({ sources: [{ ...archiveSrc, status: 'unavailable', embedUrl: undefined, reason: 'No.' }, { ...archiveSrc, id: 'second-one', embedUrl: undefined }] })), files: ['core', 'api', 'playback', 'sources'] });
  const r = await M.sources.load(movie, {});
  assert.deepEqual(plain(r.sources.map((s) => [s.id, s.url])), [['internet-archive', '']]);
});

test('sources.load: a third-party host is used only when the server sends it with a rights statement; URLs use validated ids', async () => {
  const gated = { id: 'vidlink', name: 'Vidlink', kind: 'gated', status: 'unknown', priority: 5, capabilities: {} };
  const files = ['core', 'api', 'playback', 'sources'];
  const without = loadMovees({ config: cfg(), fetch: stubFetch(() => json({ sources: [gated] })), files }).M;
  assert.equal((await without.sources.load(movie, {})).sources.length, 0, 'no rights statement: dropped');
  const on = loadMovees({ config: cfg(), fetch: stubFetch(() => json({ pendingAuthorization: 9, sources: [{ ...gated, rightsStatement: 'Licence agreement 42 with the rights holder.' }] })), files }).M;
  const r = await on.sources.load({ type: 'tv', id: '1396', imdbId: '' }, { season: 2, episode: 5 });
  assert.equal(r.sources[0].url, 'https://vidlink.pro/tv/1396/2/5?primaryColor=84b975&secondaryColor=18181b');
  assert.equal(r.pending, 9);
  assert.equal((await on.sources.load({ type: 'tv', id: '1396', imdbId: '' }, { season: 2, episode: 0 })).sources.length, 0, 'invalid episode: no URL');
  const unknownHost = loadMovees({ config: cfg(), fetch: stubFetch(() => json({ sources: [{ ...gated, id: 'playimdb', rightsStatement: 'Licence agreement 42 with the rights holder.' }] })), files }).M;
  assert.equal((await unknownHost.sources.load(movie, {})).sources.length, 0, 'a provider without a builder never gets a URL');
});

test('sources.load without a Movees server rejects with a config error; a server outage rejects, summary resolves null', async () => {
  const none = loadMovees({ config: {}, files: ['core', 'api', 'playback', 'sources'] }).M;
  await assert.rejects(() => none.sources.load(movie, {}), (e) => e.kind === 'config');
  assert.equal(await none.sources.summary(movie, {}), null);
  const down = loadMovees({ config: cfg(), fetch: stubFetch(() => json({ error: 'x' }, 502)), files: ['core', 'api', 'playback', 'sources'] }).M;
  await assert.rejects(() => down.sources.load(movie, {}), (e) => e.kind === 'http');
});

const show = { key: 'tv-1396', type: 'tv', id: '1396', title: 'Breaking Bad', poster: 'https://image.tmdb.org/t/p/w500/a.jpg', overview: '', genres: [], rating: 8, year: '2008' };
test('progress: opening an episode records it; reopening keeps the start; another episode resets "watched"', () => {
  const storage = memoryStorage();
  const { M } = loadMovees({ files: ['core', 'store'], storage });
  const P = M.store.progress;
  assert.equal(P.open(show, { season: 1, episode: 2, src: 'internet-archive' }), true);
  const first = P.get('tv-1396');
  assert.deepEqual(plain([first.season, first.episode, first.done, first.src]), [1, 2, false, 'internet-archive']);
  P.markWatched('tv-1396', true);
  P.open(show, { season: 1, episode: 2 });
  assert.equal(P.get('tv-1396').done, true, 'same episode keeps watched');
  assert.equal(P.get('tv-1396').started, first.started);
  P.open(show, { season: 1, episode: 3 });
  assert.equal(P.get('tv-1396').done, false, 'new episode starts unwatched');
  assert.equal(P.list().length, 1, 'one entry per show');
  P.remove('tv-1396'); assert.equal(P.list().length, 0);
  P.open(show, { season: 1, episode: 1 }); P.clear(); assert.equal(P.list().length, 0);
});

test('progress: stored data is re-validated (bad keys, seasons, episodes and missing snapshots are dropped)', () => {
  const good = { key: 'movie-603', type: 'movie', id: '603', t: 5, snap: { title: 'The Matrix', poster: '' } };
  const bad = [{ ...good, key: 'movie-604' }, { ...good, id: '0', key: 'movie-0' }, { key: 'tv-1', type: 'tv', id: '1', season: 1, episode: 0, t: 1, snap: { title: 'x' } }, { key: 'tv-1', type: 'tv', id: '1', season: 100, episode: 1, t: 1, snap: { title: 'x' } },
    { key: 'tv-1', type: 'tv', id: '1', season: 1, episode: 1, t: 1 }, { ...good, key: 'anime-5', type: 'anime', id: '5' }, null, 'x', 7];
  const { M } = loadMovees({ files: ['core', 'store'], storage: memoryStorage({ 'movees.progress': JSON.stringify([good, ...bad, good]) }) });
  assert.deepEqual(plain(M.store.progress.list().map((e) => e.key)), ['movie-603']);
  assert.equal(loadMovees({ files: ['core', 'store'], storage: memoryStorage({ 'movees.progress': '{oops' }) }).M.store.progress.list().length, 0);
});

test('progress: a blocked or full storage is reported, not hidden', () => {
  const storage = memoryStorage(); storage.failWrites = true;
  const { M } = loadMovees({ files: ['core', 'store'], storage });
  assert.equal(M.store.progress.open(show, { season: 1, episode: 1 }), false);
});

// ---- native media allow-list in the browser module -----------------------------------------------------------------
const nativeSrc = (id, media, extra = {}) => ({ id, name: id, kind: id === 'owner-library' ? 'owned' : 'licensed', status: 'available', priority: 1, capabilities: {}, media, ...extra });
const loadWith = (sources) => loadMovees({ config: cfg(), fetch: stubFetch(() => json({ sources })), files: ['core', 'api', 'playback', 'sources'] }).M;

test('native media: only the hosts each adapter uses are accepted, https only, with a video MIME', async () => {
  const ok = [
    nativeSrc('internet-archive', { url: 'https://archive.org/download/good-film/good.mp4', mime: 'video/mp4' }),
    nativeSrc('wikimedia-commons', { url: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/a/ab/F.webm/F.webm.480p.vp9.webm', mime: 'video/webm' }, { qualities: [
      { label: '480p', url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/F.480.webm', mime: 'video/webm' }, { label: 'x', url: 'https://evil.test/a.webm', mime: 'video/webm' }, { label: '720p', url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/F.webm', mime: 'text/html' }] }),
    nativeSrc('owner-library', { url: 'https://cdn.test/a.mp4', mime: 'video/mp4' }, { mediaOrigin: 'https://cdn.test' })
  ];
  const r = (await loadWith(ok).sources.load(movie, {})).sources;
  assert.deepEqual(plain(r.map((s) => [s.id, s.playback])), [['internet-archive', 'native'], ['wikimedia-commons', 'native'], ['owner-library', 'native']]);
  assert.deepEqual(plain(r[1].qualities.map((q) => q.label)), ['480p'], 'off-host and non-video qualities are dropped');
  const bad = [
    nativeSrc('internet-archive', { url: 'https://evil.test/download/x/a.mp4', mime: 'video/mp4' }), nativeSrc('internet-archive', { url: 'http://archive.org/download/x/a.mp4', mime: 'video/mp4' }),
    nativeSrc('internet-archive', { url: 'https://archive.org.evil.test/download/x/a.mp4', mime: 'video/mp4' }), nativeSrc('internet-archive', { url: 'https://archive.org/details/x', mime: 'video/mp4' }),
    nativeSrc('internet-archive', { url: 'https://archive.org/download/x/a.mp4', mime: 'text/html' }), nativeSrc('internet-archive', { url: 'https://u:p@archive.org/download/x/a.mp4', mime: 'video/mp4' }),
    nativeSrc('wikimedia-commons', { url: 'https://commons.wikimedia.org/wiki/Special:FilePath/x.webm', mime: 'video/webm' }), nativeSrc('wikimedia-commons', { url: 'https://upload.wikimedia.org.evil.test/wikipedia/commons/x.webm', mime: 'video/webm' }),
    nativeSrc('owner-library', { url: 'https://cdn.test/a.mp4', mime: 'video/mp4' }), nativeSrc('owner-library', { url: 'https://other.test/a.mp4', mime: 'video/mp4' }, { mediaOrigin: 'https://cdn.test' }),
    nativeSrc('owner-library', { url: 'https://cdn.test:8443/a.mp4', mime: 'video/mp4' }, { mediaOrigin: 'https://cdn.test:8443' })
  ];
  for (const b of bad) assert.equal((await loadWith([b]).sources.load(movie, {})).sources.filter((s) => s.url).length, 0, JSON.stringify(b.media));
});

test('availability: batch request for valid ids only; failures resolve to null (unknown), never to "available"', async () => {
  const f = stubFetch(() => json({ type: 'movie', availability: { 3085: 'available', 603: 'none' } }));
  const { M } = loadMovees({ config: cfg(), fetch: f, files: ['core', 'api', 'playback', 'sources'] });
  assert.deepEqual(plain(await M.sources.availability('movie', ['3085', '603', 'abc', '0', '1;drop'])), { 3085: 'available', 603: 'none' });
  assert.equal(new URL(f.calls[0].url).searchParams.get('ids'), '3085,603');
  assert.equal(await M.sources.availability('movie', ['bad']), null);
  const down = loadMovees({ config: cfg(), fetch: stubFetch(() => json({}, 502)), files: ['core', 'api', 'playback', 'sources'] }).M;
  assert.equal(await down.sources.availability('movie', ['3085']), null);
  assert.equal(await loadMovees({ config: {}, files: ['core', 'api', 'playback', 'sources'] }).M.sources.availability('movie', ['3085']), null);
});

test('summary states: available, temporarily unavailable, none, with pending-authorization count', async () => {
  const states = async (sources) => (await loadWith(sources).sources.summary(movie, {}));
  const A = nativeSrc('internet-archive', { url: 'https://archive.org/download/x/a.mp4', mime: 'video/mp4' });
  assert.equal((await states([A])).state, 'available');
  assert.equal((await states([{ ...A, status: 'error', media: undefined, reason: 'down' }])).state, 'temporarily-unavailable');
  assert.equal((await states([{ ...A, status: 'unavailable', media: undefined, reason: 'none' }])).state, 'none');
  assert.equal((await states([])).state, 'none');
});

test('progress positions: stored per episode, kept for the same episode, reset for another, validated on read', () => {
  const { M } = loadMovees({ files: ['core', 'store'], storage: memoryStorage() });
  const P = M.store.progress;
  P.open(show, { season: 1, episode: 2, src: 'owner-library' });
  assert.equal(P.setPosition('tv-1396', 1, 2, 600, 1500), true);
  assert.deepEqual(plain([P.get('tv-1396').pos, P.get('tv-1396').dur, P.get('tv-1396').done]), [600, 1500, false]);
  assert.equal(P.setPosition('tv-1396', 1, 3, 10, 1500), false, 'a position for another episode is ignored');
  assert.equal(P.setPosition('tv-1396', 1, 2, -5, 1500), false); assert.equal(P.setPosition('tv-1396', 1, 2, 5, 0), false);
  P.open(show, { season: 1, episode: 2 }); assert.equal(P.get('tv-1396').pos, 600, 'reopening the same episode keeps the position');
  P.setPosition('tv-1396', 1, 2, 1480, 1500); assert.equal(P.get('tv-1396').done, true, 'passing 95% marks it watched');
  P.open(show, { season: 1, episode: 3 }); assert.equal(P.get('tv-1396').pos, 0);
});


// ---- third-party adapter contract tests (offline; no provider requests) -------------------------------
test('all ten third-party adapters build deterministic HTTPS movie and TV URLs for validated identifiers', () => {
  const { M } = loadMovees({ config: cfg(), files: ['core', 'api', 'playback'] });
  const P = M.playback;
  const cases = [
    ['vidlink', 'https://vidlink.pro', '/movie/603?primaryColor=84b975&secondaryColor=18181b', '/tv/1396/2/5?primaryColor=84b975&secondaryColor=18181b'],
    ['vidy', 'https://vidy.st', '/movie/603?color=84b975', '/tv/1396/2/5?color=84b975'],
    ['vidsrc-cc', 'https://vidsrc.cc', '/v2/embed/movie/603', '/v2/embed/tv/1396/2/5'],
    ['vidsrc-xyz', 'https://vidsrc.xyz', '/embed/movie?tmdb=603', '/embed/tv?tmdb=1396&season=2&episode=5'],
    ['embedsu', 'https://embed.su', '/embed/movie/603', '/embed/tv/1396/2/5'],
    ['autoembed', 'https://player.autoembed.cc', '/embed/movie/603', '/embed/tv/1396/2/5'],
    ['multiembed', 'https://multiembed.mov', '/?video_id=603&tmdb=1', '/?video_id=1396&tmdb=1&s=2&e=5'],
    ['moviesapi', 'https://moviesapi.club', '/movie/603', '/tv/1396-2-5'],
    ['smashystream', 'https://embed.smashystream.com', '/playere.php?tmdb=603', '/playere.php?tmdb=1396&season=2&episode=5'],
    ['twoembed', 'https://www.2embed.cc', '/embed/603', '/embedtv/1396&s=2&e=5']
  ];
  assert.equal(P.PROVIDERS.length, 10);
  for (const [id, origin, moviePath, tvPath] of cases) {
    assert.equal(P.movieUrl(id, '603'), origin + moviePath, id + ' movie URL');
    assert.equal(P.tvUrl(id, '1396', 2, 5), origin + tvPath, id + ' TV URL');
    assert.equal(new URL(P.movieUrl(id, '603')).protocol, 'https:');
    assert.equal(new URL(P.movieUrl(id, '603')).origin, origin);
    assert.equal(new URL(P.tvUrl(id, '1396', 2, 5)).origin, origin);
    for (const bad of ['0', '-1', '603x', '1;drop', '1234567890']) {
      assert.equal(P.movieUrl(id, bad), '', id + ' rejects invalid TMDB id ' + bad);
      assert.equal(P.tvUrl(id, bad, 2, 5), '', id + ' rejects invalid TV TMDB id ' + bad);
    }
    for (const [season, episode] of [[-1, 1], [100, 1], [1, 0], [1, -1], [1, 10000], ['1x', 1], [1, '2x']]) {
      assert.equal(P.tvUrl(id, '1396', season, episode), '', id + ' rejects invalid season/episode');
    }
  }
});

test('third-party adapter generation is separate from authorization and never enables a provider', () => {
  const { M } = loadMovees({ config: cfg(), files: ['core', 'api', 'playback'] });
  assert.equal(M.playback.PROVIDERS.every((p) => p.verification === 'unverified' && p.status === 'disabled'), true);
  assert.deepEqual(plain(M.playback.available()), []);
  assert.equal(M.playback.movieUrl('playimdb', '603'), '', 'no undocumented PlayIMDb URL is fabricated');
  assert.equal(M.playback.tvUrl('unknown', '1396', 1, 1), '');
});
