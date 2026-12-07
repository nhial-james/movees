import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMovees, stubFetch, json, plain } from './helpers.mjs';

const { M } = loadMovees({ files: ['core'] });

test('safeUrl accepts http(s) and plain relative URLs only', () => {
  for (const ok of ['https://a.example/x.png', 'HTTP://a.example', 'images/a%20b.png', 'review/mars.html', 'title.html?type=anime&id=1']) {
    assert.equal(M.safeUrl(ok), ok, ok);
  }
  const bad = [
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)',
    'data:text/html,<script>1</script>', 'vbscript:x', '//evil.example/x', '/\\evil.example', '\\\\evil.example', 'file:///etc/passwd',
    '\u0000https://a', '', null, undefined, 42, {}, []
  ];
  for (const b of bad) assert.equal(M.safeUrl(b), '', JSON.stringify(b));
});

test('model coerces untrusted objects into the content model', () => {
  const m = M.model({ type: 'movie', id: 603, title: 'T'.repeat(500), poster: 'javascript:alert(1)', backdrop: 'https://img.example/b.jpg',
    overview: 42, genres: ['Action', 7, null, { x: 1 }], rating: 'abc', year: '1999-03-31' });
  assert.equal(m.key, 'movie-603');
  assert.equal(m.title.length, 300);
  assert.equal(m.poster, '');
  assert.equal(m.backdrop, 'https://img.example/b.jpg');
  assert.equal(m.overview, '');
  assert.deepEqual(plain(m.genres), ['Action']);
  assert.equal(m.rating, null);
  assert.equal(m.year, '1999');
  assert.equal(M.model({ type: 'nope', id: 1 }).type, 'review', 'unknown types fall back to review');
  assert.equal(M.model({ type: 'anime', id: 1 }).title, 'Untitled');
});

test('ratingText and truncate', () => {
  assert.equal(M.ratingText(null), '–');
  assert.equal(M.ratingText(8), '8');
  assert.equal(M.ratingText(7.94), '7.9');
  assert.equal(M.truncate('one two three four', 10), 'one two…');
  assert.equal(M.truncate(undefined, 10), '');
});

test('fetchJson returns parsed JSON', async () => {
  const { M } = loadMovees({ files: ['core'], fetch: stubFetch(() => json({ a: 1 })) });
  assert.deepEqual(plain(await M.fetchJson('http://x/y')), { a: 1 });
});

const kinds = [
  ['429 with Retry-After', () => json({}, 429, { 'Retry-After': '12' }), 'ratelimit', (e) => assert.equal(e.retryAfter, 12)],
  ['429 without Retry-After', () => json({}, 429), 'ratelimit', (e) => assert.equal(e.retryAfter, 60)],
  ['401', () => json({}, 401), 'auth'],
  ['403', () => json({}, 403), 'auth'],
  ['404', () => json({}, 404), 'notfound'],
  ['500 with body', () => json({ status_code: 7 }, 500), 'http', (e) => assert.equal(e.data.status_code, 7)],
  ['200 with HTML body', () => new Response('<html>oops</html>', { status: 200 }), 'malformed'],
  ['200 empty body', () => new Response('', { status: 200 }), 'malformed'],
  ['network failure', () => { throw new TypeError('Failed to fetch'); }, 'network']
];
for (const [name, handler, kind, extra] of kinds) {
  test('fetchJson maps ' + name + ' to ' + kind, async () => {
    const { M } = loadMovees({ files: ['core'], fetch: stubFetch(handler) });
    await assert.rejects(M.fetchJson('http://x/y'), (e) => { assert.equal(e.kind, kind); extra && extra(e); return true; });
  });
}

test('fetchJson times out a request that never answers', async () => {
  const hang = (url, opts) => new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const { M } = loadMovees({ files: ['core'], fetch: hang });
  await assert.rejects(M.fetchJson('http://x/y', {}, 30), (e) => e.kind === 'timeout');
});

test('fetchJson times out a response whose body stalls', async () => {
  const stalled = (url, opts) => Promise.resolve({
    status: 200, ok: true, headers: new Headers(),
    text: () => new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
  });
  const { M } = loadMovees({ files: ['core'], fetch: stalled });
  await assert.rejects(M.fetchJson('http://x/y', {}, 30), (e) => e.kind === 'timeout');
});

test('memo shares identical in-flight work and never caches failures', async () => {
  let n = 0;
  const ok = () => { n++; return Promise.resolve(n); };
  assert.equal(await M.memo('k1', 1000, ok), 1);
  assert.equal(await M.memo('k1', 1000, ok), 1);
  let f = 0;
  const bad = () => { f++; return Promise.reject(new Error('x')); };
  await assert.rejects(M.memo('k2', 1000, bad));
  await new Promise((r) => setTimeout(r, 5));
  await assert.rejects(M.memo('k2', 1000, bad));
  assert.equal(f, 2);
});

test('detailUrl builds stable links', () => {
  assert.equal(M.detailUrl({ type: 'movie', id: '603' }), 'title.html?type=movie&id=603');
  assert.equal(M.detailUrl({ type: 'review', id: 'mars', url: 'review/mars.html' }), 'review/mars.html');
});
