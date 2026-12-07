// Playback server module: URL construction for all ten configured providers, input validation, and the default-OFF,
// rights-gated enabling rule. No request is ever made to any provider; availability and legality are NOT tested here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadMovees, plain, root, tempDist } from './helpers.mjs';
import { buildConfig } from '../tools/write-config.mjs';

const load = (config = {}) => loadMovees({ config, files: ['core', 'playback'] }).M;

const EXPECT = {
  vidlink: ['https://vidlink.pro/movie/603?primaryColor=84b975&secondaryColor=18181b', 'https://vidlink.pro/tv/1396/2/5?primaryColor=84b975&secondaryColor=18181b'],
  vidy: ['https://vidy.st/movie/603?color=84b975', 'https://vidy.st/tv/1396/2/5?color=84b975'],
  'vidsrc-cc': ['https://vidsrc.cc/v2/embed/movie/603', 'https://vidsrc.cc/v2/embed/tv/1396/2/5'],
  'vidsrc-xyz': ['https://vidsrc.xyz/embed/movie?tmdb=603', 'https://vidsrc.xyz/embed/tv?tmdb=1396&season=2&episode=5'],
  embedsu: ['https://embed.su/embed/movie/603', 'https://embed.su/embed/tv/1396/2/5'],
  autoembed: ['https://player.autoembed.cc/embed/movie/603', 'https://player.autoembed.cc/embed/tv/1396/2/5'],
  multiembed: ['https://multiembed.mov/?video_id=603&tmdb=1', 'https://multiembed.mov/?video_id=1396&tmdb=1&s=2&e=5'],
  moviesapi: ['https://moviesapi.club/movie/603', 'https://moviesapi.club/tv/1396-2-5'],
  smashystream: ['https://embed.smashystream.com/playere.php?tmdb=603', 'https://embed.smashystream.com/playere.php?tmdb=1396&season=2&episode=5'],
  twoembed: ['https://www.2embed.cc/embed/603', 'https://www.2embed.cc/embedtv/1396&s=2&e=5']
};

test('all ten providers build the specified movie and TV URLs from the TMDB id, season and episode', () => {
  const M = load();
  assert.deepEqual(plain(M.playback.PROVIDERS.map((p) => p.id)), Object.keys(EXPECT));
  for (const [id, [movie, tv]] of Object.entries(EXPECT)) {
    assert.equal(M.playback.movieUrl(id, 603), movie, id + ' movie');
    assert.equal(M.playback.tvUrl(id, 1396, 2, 5), tv, id + ' tv');
    assert.equal(M.playback.movieUrl(id, '603'), movie, 'string ids work too');
  }
});

test('every provider is disabled and unverified by default, and nothing is available without explicit enabling', () => {
  const M = load();
  for (const p of M.playback.PROVIDERS) { assert.equal(p.status, 'disabled'); assert.equal(p.verification, 'unverified'); }
  assert.deepEqual(plain(M.playback.available()), []);
  assert.deepEqual(plain(load({ playback: { enabled: [], rightsStatement: '' } }).playback.available()), []);
});

test('enabling needs a rights statement; unknown ids are ignored', () => {
  const noStatement = load({ playback: { enabled: ['vidlink'], rightsStatement: '' } });
  assert.deepEqual(plain(noStatement.playback.available()), []);
  assert.deepEqual(plain(load({ playback: { enabled: ['vidlink'], rightsStatement: 'too short' } }).playback.available()), []);
  const ok = load({ playback: { enabled: ['vidlink', 'nope', 'twoembed'], rightsStatement: 'Licensed through agreement #123 with the rights holder for these titles.' } });
  assert.deepEqual(plain(ok.playback.available().map((p) => p.id)), ['vidlink', 'twoembed']);
  assert.match(ok.playback.rightsStatement(), /agreement #123/);
});

test('invalid ids, seasons, episodes and providers produce no URL', () => {
  const M = load();
  const badIds = [0, '0', -1, '-1', 1.5, '1.5', 'abc', '', null, undefined, '603/../x', '603?x=1', '603&x', '603 ', ' 603', '1234567890', [], {}, true, '٣'];
  for (const id of badIds) {
    assert.equal(M.playback.movieUrl('vidlink', id), '', 'movie id ' + JSON.stringify(id));
    assert.equal(M.playback.tvUrl('vidlink', id, 1, 1), '', 'tv id ' + JSON.stringify(id));
  }
  for (const [s, e] of [[-1, 1], [100, 1], [1.5, 1], ['a', 1], ['', 1], [1, 0], [1, -1], [1, 10000], [1, 'x'], [1, ''], ['1/2', 1], [1, '1&s=9'], [null, 1], [1, null]]) {
    assert.equal(M.playback.tvUrl('vidlink', 603, s, e), '', 'season/episode ' + JSON.stringify([s, e]));
  }
  for (const p of ['', 'unknown', 'VIDLINK', 'vidlink ', '__proto__', 'constructor', null, undefined, 7]) {
    assert.equal(M.playback.movieUrl(p, 603), '', 'provider ' + JSON.stringify(p));
    assert.equal(M.playback.tvUrl(p, 603, 1, 1), '');
  }
  assert.equal(M.playback.tvUrl('vidlink', 603, 0, 1), 'https://vidlink.pro/tv/603/0/1?primaryColor=84b975&secondaryColor=18181b', 'season 0 (specials) is valid');
});

test('built URLs always stay on the provider origin and use https', () => {
  const M = load();
  for (const p of M.playback.PROVIDERS) {
    for (const url of [M.playback.movieUrl(p.id, 123456789), M.playback.tvUrl(p.id, 123456789, 99, 9999)]) {
      assert.ok(url.startsWith(p.origin + '/'), url);
      assert.equal(new URL(url).origin, p.origin);
    }
  }
});

test('write-config refuses to enable playback without a rights statement and validates provider ids', () => {
  assert.deepEqual(plain(buildConfig({}).playback), { enabled: [], rightsStatement: '' });
  assert.throws(() => buildConfig({ MOVEES_PLAYBACK_PROVIDERS: 'vidlink' }), /RIGHTS_STATEMENT/);
  assert.throws(() => buildConfig({ MOVEES_PLAYBACK_PROVIDERS: 'vid link', MOVEES_PLAYBACK_RIGHTS_STATEMENT: 'x'.repeat(30) }), /invalid provider id/);
  const ok = buildConfig({ MOVEES_PLAYBACK_PROVIDERS: 'vidlink,vidy', MOVEES_PLAYBACK_RIGHTS_STATEMENT: 'Licensed by agreement with the rights holder.' });
  assert.deepEqual(plain(ok.playback.enabled), ['vidlink', 'vidy']);
});

function build(env, dist) {
  return spawnSync(process.execPath, [path.join(root, 'tools/build-dist.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH, MOVEES_DIST_DIR: dist, ...env } });
}

test('the production CSP allows the fixed registry embed origins (activation is a server-side switch) and nothing else new', () => {
  const dist = tempDist();
  const r = build({}, dist);
  assert.equal(r.status, 0, r.stderr);
  const headers = fs.readFileSync(path.join(dist, '_headers'), 'utf8');
  const frame = /frame-src ([^;]*)/.exec(headers)[1].split(' ');
  assert.ok(frame.includes('https://archive.org') && frame.includes('https://vidlink.pro') && frame.includes('https://www.2embed.cc'));
  for (const o of frame) assert.match(o, /^https:\/\/[a-z0-9.-]+$/, 'only plain https origins, no wildcards: ' + o);
  assert.ok(!frame.includes('*') && !/frame-src[^;]*http:/.test(headers));
  assert.ok(headers.includes("frame-ancestors 'none'"));
  fs.rmSync(dist, { recursive: true, force: true });
});

test('the build refuses unknown providers', () => {
  const dist = tempDist();
  const r = build({ MOVEES_TMDB_PROXY_URL: 'https://api.example.test', MOVEES_PLAYBACK_PROVIDERS: 'not-a-provider', MOVEES_PLAYBACK_RIGHTS_STATEMENT: 'Licensed by agreement with the rights holder.' }, dist);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown playback provider/);
  fs.rmSync(dist, { recursive: true, force: true });
});
