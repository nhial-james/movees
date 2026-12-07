import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMovees, memoryStorage, plain } from './helpers.mjs';

const item = (type, id, extra = {}) => ({ key: type + '-' + id, type, id: String(id), title: type + id, poster: '', overview: 'o', genres: ['G'], rating: 7, year: '2020', ...extra });
function setup(initial) {
  const storage = memoryStorage(initial);
  const env = loadMovees({ files: ['core', 'store'], storage });
  return { ...env, storage, S: env.M.store };
}

test('watchlist toggles, keeps several content types and survives a reload', () => {
  const { S, storage, M } = setup();
  assert.equal(S.watchlist.toggle(item('movie', 603)), true);
  assert.equal(S.watchlist.toggle(item('anime', 1)), true);
  assert.equal(S.watchlist.toggle(item('manga', 2)), true);
  assert.equal(S.watchlist.toggle(item('review', 'mars')), true);
  assert.equal(S.watchlist.has('movie-603'), true);
  assert.equal(S.watchlist.toggle(item('movie', 603)), false, 'second toggle removes');
  assert.equal(S.watchlist.has('movie-603'), false);
  // a fresh module instance reading the same storage sees the same list (persistence across page loads)
  const again = loadMovees({ files: ['core', 'store'], storage }).M.store;
  assert.deepEqual(plain(again.watchlist.list().map((e) => e.key)).sort(), ['anime-1', 'manga-2', 'review-mars']);
});

test('same title from the same source is never stored twice (stable ids)', () => {
  const { S } = setup();
  S.watchlist.toggle(item('anime', 5)); S.watchlist.toggle(item('anime', 5)); S.watchlist.toggle(item('anime', 5));
  assert.equal(S.watchlist.list().length, 1);
  S.watchlist.toggle(item('movie', 5)); // same numeric id, different type: a different title
  assert.equal(S.watchlist.list().length, 2);
});

test('history records, dedupes, refreshes time and moves a revisit to the top', async () => {
  const { S } = setup();
  S.history.record(item('movie', 1)); await new Promise((r) => setTimeout(r, 5));
  S.history.record(item('movie', 2)); await new Promise((r) => setTimeout(r, 5));
  const t1 = S.history.list().find((e) => e.key === 'movie-1').t;
  S.history.record(item('movie', 1));
  const list = S.history.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].key, 'movie-1');
  assert.ok(list[0].t > t1, 'time refreshed');
});

test('history removes one entry, clears all, and caps at 100', () => {
  const { S } = setup();
  for (let i = 0; i < 130; i++) S.history.record(item('movie', i));
  assert.equal(S.history.list().length, 100);
  assert.equal(S.history.list()[0].key, 'movie-129', 'newest first');
  S.history.remove('movie-129');
  assert.equal(S.history.list().some((e) => e.key === 'movie-129'), false);
  S.history.clear();
  assert.equal(S.history.list().length, 0);
});

test('legacy first-version entries ({slug, added|viewed}) are migrated', () => {
  const { S } = setup({
    'movees.watchlist': JSON.stringify([{ slug: 'mars', added: 111 }, { slug: 'addison', added: 222 }]),
    'movees.history': JSON.stringify([{ slug: 'mars', viewed: 333 }])
  });
  assert.deepEqual(plain(S.watchlist.list().map((e) => [e.key, e.t])), [['review-mars', 111], ['review-addison', 222]]);
  assert.deepEqual(plain(S.history.list().map((e) => [e.key, e.t])), [['review-mars', 333]]);
});

test('malformed storage never throws and bad entries are dropped', () => {
  const bad = [
    'not json', '{"a":1}', 'null', '42', '"str"', '[1,2,3]', '[null,{},{"key":5},{"key":"../etc"},{"key":"movie-"},{"key":"x-1"}]',
    JSON.stringify([{ key: 'movie-1', t: 'NaN' }, { key: 'movie-1', t: 5 }, { key: 'movie-<script>' }, { key: 'movie-' + 'a'.repeat(200) }])
  ];
  for (const raw of bad) {
    const { S } = setup({ 'movees.watchlist': raw, 'movees.history': raw });
    const w = S.watchlist.list(), h = S.history.list();
    assert.ok(Array.isArray(w) && Array.isArray(h));
    for (const e of [...w, ...h]) assert.match(e.key, /^(review|movie|tv|anime|manga)-[A-Za-z0-9_-]{1,80}$/);
    assert.doesNotThrow(() => S.watchlist.toggle(item('movie', 9)));
  }
  const { S } = setup({ 'movees.watchlist': JSON.stringify([{ key: 'review-x', t: 'NaN' }, { key: 'review-x', t: 5 }]) });
  assert.equal(S.watchlist.list().length, 1, 'duplicate keys collapse');
});

test('stored snapshots are re-sanitised (a poisoned poster URL cannot come back)', () => {
  const { S } = setup({ 'movees.watchlist': JSON.stringify([{ key: 'movie-7', t: 1, snap: { title: '<img src=x onerror=alert(1)>', poster: 'javascript:alert(1)', genres: 'x' } }]) });
  const e = S.watchlist.list()[0];
  assert.equal(e.snap.poster, '');
  assert.equal(e.snap.title, '<img src=x onerror=alert(1)>', 'kept as inert text; the UI only ever uses textContent');
  assert.deepEqual(plain(e.snap.genres), []);
});

test('writes that the browser refuses are reported, not hidden', () => {
  const { S, storage, events } = setup();
  storage.failWrites = true;
  assert.equal(S.watchlist.toggle(item('movie', 1)), null);
  assert.equal(S.watchlist.list().length, 0);
  assert.doesNotThrow(() => S.history.record(item('movie', 1)));
});

test('a throwing localStorage getter does not break reads', () => {
  const env = loadMovees({ files: ['core', 'store'], storage: { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } } });
  assert.deepEqual(plain(env.M.store.watchlist.list()), []);
  assert.equal(env.M.store.watchlist.toggle(item('movie', 1)), null);
});

test('library changes notify listeners', () => {
  const { S, events } = setup();
  S.watchlist.toggle(item('movie', 1)); S.history.record(item('movie', 1)); S.history.clear();
  assert.equal(events.filter((e) => e === 'movees:library').length, 3);
});

test('non-review entries without a snapshot are dropped (they could never be displayed)', () => {
  const { S } = setup({ 'movees.watchlist': JSON.stringify([{ key: 'movie-603', t: 7 }, { key: 'review-mars', t: 8 }, { key: 'anime-1', t: 9, snap: { title: 'Kept' } }]) });
  assert.deepEqual(plain(S.watchlist.list().map((e) => e.key)), ['review-mars', 'anime-1']);
});
