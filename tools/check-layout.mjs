// Real-browser layout and journey check (headless Chrome via tools/cdp.mjs) against a RUNNING Movees (npm run dev).
//   node tools/check-layout.mjs            viewports desktop 1280x800, tablet 768x1024, mobile 375x812 on the main pages, plus the journey
// Environment: SITE, CHROME_PATH, SHOTS (folder for screenshots, default the OS temp folder), CDP_PORT.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from './cdp.mjs';

const SITE = process.env.SITE || 'http://127.0.0.1:8080';
const SHOTS = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'movees-shots-'));
const VIEWPORTS = [['desktop', 1280, 800, false], ['tablet', 768, 1024, true], ['mobile', 375, 812, true]];
const PAGES = [['home', '/index.html', '[data-movees-rows] .w-dyn-item'], ['movies', '/movies.html', '.w-dyn-item'], ['title', '/title.html?type=movie&id=3085', '[data-hero-watch], .section-blog-post-content'],
  ['watch-movie', '/watch.html?type=movie&id=3085', '.mv-stage'], ['watch-tv', '/watch.html?type=tv&id=6560&s=1&e=2', '.mv-episode'], ['watch-none', '/watch.html?type=movie&id=603', '.mv-stage'],
  ['history', '/history.html', '[data-movees-results]'], ['admin', '/admin.html', '#adm-token']];
const results = [];
const log = (ok, name, detail) => { results.push({ ok, name, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const c = await launch({ port: Number(process.env.CDP_PORT || 9333) });
try {
  for (const [vname, w, h, mobile] of VIEWPORTS) {
    await c.viewport(w, h, mobile);
    for (const [pname, url, ready] of PAGES) {
      await c.goto(SITE + url);
      await c.waitFor('!!document.querySelector(' + JSON.stringify(ready) + ')', 90000).catch(() => 0);
      await sleep(pname === 'home' || pname.startsWith('watch') || pname === 'title' ? 12000 : 3000);
      const m = await c.eval(`(()=>{const d=document.documentElement; const wide=[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect(); return r.width>0 && r.right>innerWidth+1 && getComputedStyle(e).position!=='fixed' && !e.closest('.w-nav-overlay,.w-nav-menu,.navbar-menu')}).slice(0,3).map(e=>e.tagName+'.'+String(e.className).slice(0,30));
        const st=document.querySelector('.mv-stage'); const sr=st&&st.getBoundingClientRect();
        const small=[...document.querySelectorAll('.mv-bar a, .mv-source-btn, .mv-episode, .button')].filter(e=>{const r=e.getBoundingClientRect(); return r.width>0 && (r.height<30)}).length;
        return {sw:d.scrollWidth, iw:innerWidth, wide, stage: sr? [Math.round(sr.width), Math.round(sr.height)] : null, cards: document.querySelectorAll('.w-dyn-item').length, errors:[...document.querySelectorAll('[data-state=error]')].map(e=>e.innerText.slice(0,60)), shortTargets: small}})()`);
      const file = path.join(SHOTS, vname + '-' + pname + '.png');
      await c.screenshot(file);
      const overflow = m.sw > m.iw + 1;
      const ratio = m.stage ? m.stage[0] / m.stage[1] : 16 / 9;
      log(!overflow && m.wide.length === 0 && Math.abs(ratio - 16 / 9) < 0.05 && !m.errors.length, vname + ' ' + pname, 'scrollWidth ' + m.sw + '/' + m.iw + (m.stage ? ', player ' + m.stage.join('x') : '') + ', cards ' + m.cards + (m.wide.length ? ', WIDE ' + m.wide.join(',') : '') + (m.errors.length ? ', errors ' + m.errors.join(';') : ''));
    }
  }
  // ---- journey (desktop): home -> search -> title -> Watch now -> Play -> video actually plays ----
  await c.viewport(1280, 800, false);
  await c.goto(SITE + '/index.html');
  await c.waitFor("document.querySelector('[data-movees-rows] .w-dyn-item')", 90000);
  log(true, 'journey: homepage shows streaming rows', await c.eval("[...document.querySelectorAll('[data-movees-rows] h2')].map(h=>h.textContent).join(' | ')"));
  await c.goto(SITE + '/search.html?q=' + encodeURIComponent('His Girl Friday'));
  await c.waitFor("[...document.querySelectorAll('.w-dyn-item')].some(n=>/His Girl Friday/.test(n.innerText))", 90000);
  const watchShown = await c.waitFor("(()=>{const n=[...document.querySelectorAll('.w-dyn-item')].find(n=>/His Girl Friday/.test(n.innerText)); const b=n&&n.querySelector('[data-avail-watch]'); return b && !b.hidden ? n.querySelector('[data-avail-note]').textContent : ''})()", 120000).catch(() => '');
  log(!!watchShown, 'journey: search card shows Watch now only after availability is verified', watchShown || 'never appeared');
  await c.eval("[...document.querySelectorAll('.w-dyn-item')].find(n=>/His Girl Friday/.test(n.innerText)).querySelector('[data-avail-watch]').click(); true");
  await c.waitFor("location.pathname.endsWith('watch.html')", 30000);
  await c.waitFor("document.querySelector('.mv-stage-play') && !document.querySelector('.mv-stage-play').disabled", 120000);
  await c.eval("document.querySelector('.mv-stage-play').click(); true");
  await c.waitFor("document.querySelector('video')", 60000);
  await c.eval("(()=>{const v=document.querySelector('video'); v.muted=true; v.play().catch(()=>{}); return true})()");
  const t = await c.waitFor("(()=>{const v=document.querySelector('video'); return v.readyState>=3 && v.currentTime>3 ? v.currentTime : 0})()", 180000).catch(() => 0);
  log(t > 3, 'journey: card -> watch page -> Play -> video plays', 'currentTime ' + Number(t).toFixed(1) + ' s');
  await c.screenshot(path.join(SHOTS, 'journey-playing.png'));
  // title page: hero Watch button only when verified
  await c.goto(SITE + '/title.html?type=movie&id=603');
  await sleep(15000);
  log(await c.eval("(()=>{const b=document.querySelector('[data-hero-watch]'); return !b || b.hidden})()"), 'journey: title page hides Watch for a title with no verified source', await c.eval("(([...document.querySelectorAll('h2')].find(h=>h.textContent==='Watch on Movees')||{parentElement:{innerText:'(section missing)'}}).parentElement.innerText).replace(/\\n+/g,' ').slice(0,200)"));
} finally { c.close(); }
console.log('\nscreenshots: ' + SHOTS);
const failed = results.filter((r) => !r.ok).length;
console.log((results.length - failed) + '/' + results.length + ' checks passed');
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
