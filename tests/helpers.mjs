// Test helpers: load the browser modules (plain scripts that attach to window.Movees) into a
// Node vm context with just enough browser surface (fetch, localStorage, CustomEvent, DOMParser).
// These are unit tests of logic; DOM rendering is exercised in a real browser (see README "Testing").
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Objects created inside the vm have another realm's prototypes, so compare through JSON.
import os from 'node:os';
// A private, throw-away build output folder for tests that run tools/build-dist.mjs (test files run in parallel).
export const tempDist = () => fs.mkdtempSync(path.join(os.tmpdir(), 'movees-dist-'));
export const plain = (x) => JSON.parse(JSON.stringify(x));

export function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const s = {
    data, failWrites: false,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { if (s.failWrites) throw new Error('QuotaExceededError'); data.set(k, String(v)); },
    removeItem: (k) => data.delete(k)
  };
  return s;
}

// Build a fetch stub from a function (url, opts) -> Response | Promise<Response> | throws.
export function stubFetch(handler) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url: String(url), opts: opts || {} });
    return handler(String(url), opts || {}, calls.length);
  };
  fn.calls = calls;
  return fn;
}
export const json = (body, status = 200, headers = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export function loadMovees({ config = {}, fetch, storage, files = ['core', 'api', 'store', 'reviews', 'tmdb', 'anilist', 'tvmaze'], search = '' } = {}) {
  const events = [];
  const ctx = {
    console, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, Number, String, Error, Response, Headers,
    fetch: fetch || (async () => { throw new Error('fetch not stubbed'); }),
    localStorage: storage || memoryStorage(),
    CustomEvent: class { constructor(type) { this.type = type; } },
    // Minimal stand-in: strips tags. Real parsing is covered by the browser tests.
    DOMParser: class { parseFromString(html) { return { body: { textContent: html.replace(/<[^>]*>/g, '') } }; } },
    document: { currentScript: null, addEventListener() {}, removeEventListener() {}, dispatchEvent(e) { events.push(e.type); return true; } },
    location: { protocol: 'http:', search, pathname: '/' },
    history: { pushState() {}, replaceState() {} }
  };
  ctx.window = ctx;
  ctx.addEventListener = () => {};
  ctx.MOVEES_CONFIG = config;
  vm.createContext(ctx);
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(root, 'js/movees', f + '.js'), 'utf8'), ctx, { filename: f + '.js' });
  }
  ctx.events = events;
  return { M: ctx.Movees, ctx, events };
}
