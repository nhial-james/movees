// Real-browser playback check against a RUNNING Movees (npm run dev). It does not trust an iframe or a `load` event: for each source of a
// title it presses Play and requires the <video> to start, advance in real time and decode frames, then exercises the player controls.
//
//   node tools/check-playback.mjs movie 3085 10331 1994      (suite per TMDB movie id: every native source is played; controls tested on the first)
//   node tools/check-playback.mjs tv 1396 2 3                (TV: id season episode; plays it, then next/previous episode)
//   node tools/check-playback.mjs none 603                   (a title with no source: the status must say so and Play must be disabled)
//
// Environment: SITE (default http://127.0.0.1:8080), CHROME_PATH, OUT (JSON results file). Needs network access to the providers.
import fs from 'node:fs';
import { launch } from './cdp.mjs';

const SITE = process.env.SITE || 'http://127.0.0.1:8080';
const [mode, ...args] = process.argv.slice(2);
const results = [];
const log = (r) => { results.push(r); console.log((r.ok ? 'PASS ' : 'FAIL ') + r.title + ' :: ' + r.step + (r.detail ? ' :: ' + r.detail : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIDEO = "document.querySelector('video')";
async function playNow(c, label) {
  // Press the page's own Play button if the poster is showing, then require real playback on the <video>.
  await c.eval("(()=>{const b=document.querySelector('.mv-stage-play'); if(b&&!b.disabled) b.click(); return true;})()");
  await c.waitFor('!!' + VIDEO, 60000);
  await c.eval(VIDEO + '.muted = true; ' + VIDEO + '.play().catch(()=>{}); true');
  const t0 = Date.now();
  await c.waitFor(VIDEO + '.readyState >= 3 && ' + VIDEO + '.currentTime > 3', 120000, 500);
  const wall = (Date.now() - t0) / 1000;
  const s = await c.eval('(()=>{const v=' + VIDEO + ',q=v.getVideoPlaybackQuality();return {t:v.currentTime,d:v.duration,frames:q.totalVideoFrames,w:v.videoWidth,h:v.videoHeight,src:v.currentSrc}})()');
  return { ...s, wall };
}

async function movieSuite(c, tmdb) {
  const url = SITE + '/watch.html?type=movie&id=' + tmdb;
  await c.goto(url);
  await c.waitFor("document.querySelector('.mv-status') && document.querySelector('.mv-stage')", 60000);
  const title = await c.eval("document.querySelector('h1').textContent");
  const runtime = Number(await c.eval("(document.querySelector('.review-header-content p').textContent.match(/(\\d+) min/)||[])[1] || 0"));
  const status = await c.waitFor("(()=>{const t=document.querySelector('.mv-status').textContent; return /Available|No authorized|temporarily/.test(t) ? t : ''})()", 90000);
  const T = title + ' (' + tmdb + ')';
  log({ title: T, step: 'availability status', ok: /Available to watch/.test(status), detail: status });
  const sources = await c.eval("[...document.querySelectorAll('.mv-source')].map(e=>({name:e.querySelector('.mv-source-name').textContent.replace(' (default)',''), on:e.classList.contains('is-on'), off:e.classList.contains('is-off'), native:/Movees player/.test(e.innerText)}))");
  const native = sources.filter((s) => !s.off && s.native);
  let first = true;
  for (const src of native) {
    await c.eval("[...document.querySelectorAll('.mv-source-btn')].find(b=>b.textContent.indexOf(" + JSON.stringify(src.name) + ")>=0).click(); true");
    await sleep(800);
    let p;
    try { p = await playNow(c); } catch (e) { log({ title: T, step: 'play via ' + src.name, ok: false, detail: e.message }); first = false; continue; }
    const rightMovie = !runtime || Math.abs(p.d / 60 - runtime) / runtime < 0.3;
    log({ title: T, step: 'play via ' + src.name, ok: p.t > 3 && p.frames > 0 && rightMovie, detail: 'started in ' + p.wall.toFixed(1) + 's, t=' + p.t.toFixed(1) + 's, ' + p.frames + ' frames, ' + p.w + 'x' + p.h + ', duration ' + (p.d / 60).toFixed(0) + ' min vs TMDB ' + runtime + ' min' });
    if (!first || process.env.QUICK) { first = false; continue; }
    first = false;
    // pause
    await c.eval(VIDEO + '.pause(); true'); const a = await c.eval(VIDEO + '.currentTime'); await sleep(1500); const b = await c.eval(VIDEO + '.currentTime');
    log({ title: T, step: 'pause holds position', ok: Math.abs(b - a) < 0.2, detail: a.toFixed(1) + ' -> ' + b.toFixed(1) });
    // seek
    await c.eval(VIDEO + '.currentTime = 600; ' + VIDEO + '.play().catch(()=>{}); true');
    const seeked = await c.waitFor('Math.abs(' + VIDEO + '.currentTime - 600) < 8 && ' + VIDEO + '.readyState >= 3', 240000, 500).then(() => true, () => false);
    log({ title: T, step: 'seek to 10:00 and keep playing', ok: seeked, detail: 't=' + (await c.eval(VIDEO + '.currentTime')).toFixed(1) });
    // volume / mute
    await c.eval(VIDEO + '.muted = false; ' + VIDEO + '.volume = 0.3; true'); const vol = await c.eval(VIDEO + '.volume + "," + ' + VIDEO + '.muted');
    log({ title: T, step: 'volume and mute', ok: vol === '0.3,false', detail: vol }); await c.eval(VIDEO + '.muted = true; true');
    // speed via the page's own select
    await c.eval("(()=>{const s=document.querySelector('select[aria-label=\"Playback speed\"]'); s.value='2'; s.dispatchEvent(new Event('change')); return true})()");
    await c.waitFor(VIDEO + '.readyState >= 3', 240000, 500).catch(() => 0);
    const t1 = await c.eval(VIDEO + '.currentTime'); await sleep(5000); const t2 = await c.eval(VIDEO + '.currentTime');
    const rate = await c.eval(VIDEO + '.playbackRate');
    log({ title: T, step: 'playback speed 2x', ok: rate === 2 && t2 - t1 > 6, detail: 'rate ' + rate + ', advanced ' + (t2 - t1).toFixed(1) + 's in 5s of wall time' });
    await c.eval("(()=>{const s=document.querySelector('select[aria-label=\"Playback speed\"]'); s.value='1'; s.dispatchEvent(new Event('change')); return true})()");
    // fullscreen of the player stage
    const fs1 = await c.eval("(async()=>{try{await document.querySelector('.mv-stage').requestFullscreen(); const on=!!document.fullscreenElement; await document.exitFullscreen(); return on?'entered and exited':'did not enter'}catch(e){return 'error '+e.message}})()");
    log({ title: T, step: 'fullscreen', ok: fs1 === 'entered and exited', detail: fs1 });
    // quality levels (Commons)
    const hasQ = await c.eval("!!document.querySelector('select[aria-label=\"Quality\"]')");
    if (hasQ) {
      const pos = await c.eval(VIDEO + '.currentTime');
      await c.eval("(()=>{const s=document.querySelector('select[aria-label=\"Quality\"]'); s.selectedIndex=0; s.dispatchEvent(new Event('change')); return true})()");
      const okq = await c.waitFor('Math.abs(' + VIDEO + '.currentTime - ' + pos + ') < 10 && ' + VIDEO + '.readyState >= 3', 240000, 500).then(() => true, () => false);
      const label = await c.eval("document.querySelector('select[aria-label=\"Quality\"]').selectedOptions[0].textContent");
      log({ title: T, step: 'quality switch keeps position', ok: okq, detail: 'now ' + label + ', t=' + (await c.eval(VIDEO + '.currentTime')).toFixed(1) });
    }
    // keyboard
    await c.eval(VIDEO + '.play().catch(()=>{}); true'); await sleep(500);
    const k0 = await c.eval(VIDEO + '.currentTime');
    await c.eval("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'})); true"); await sleep(800);
    const k1 = await c.eval(VIDEO + '.currentTime');
    await c.eval("document.dispatchEvent(new KeyboardEvent('keydown',{key:' '})); true"); await sleep(500);
    const paused = await c.eval(VIDEO + '.paused');
    log({ title: T, step: 'keyboard: arrow seeks +10 s, space pauses', ok: k1 - k0 > 8 && paused, detail: k0.toFixed(1) + ' -> ' + k1.toFixed(1) + ', paused=' + paused });
    // resume after reload
    await c.eval(VIDEO + '.currentTime = 900; ' + VIDEO + '.play().catch(()=>{}); true'); await sleep(2500); await c.eval(VIDEO + '.pause(); true'); await sleep(400);
    const saved = await c.eval('(()=>{const e=JSON.parse(localStorage.getItem("movees.progress")||"[]")[0]; return e&&e.pos})()');
    await c.goto(url);
    await c.waitFor("document.querySelector('.mv-stage-play') && !document.querySelector('.mv-stage-play').disabled", 90000);
    await c.eval("document.querySelector('.mv-stage-play').click(); true");
    await c.waitFor('!!' + VIDEO + ' && ' + VIDEO + '.readyState >= 1', 90000);
    const back = await c.waitFor('(()=>{const t=' + VIDEO + '.currentTime; return t>600 ? t : 0})()', 60000, 500).catch(() => 0);
    log({ title: T, step: 'resume position after reload', ok: back > 600 && Math.abs(back - saved) < 30, detail: 'saved ' + saved + ' s, resumed at ' + (back || 0).toFixed ? Number(back).toFixed(1) : back });
    // error handling: a dead file URL
    await c.eval(VIDEO + ".src = 'https://upload.wikimedia.org/wikipedia/commons/0/00/Movees_missing_file_check.webm'; true");
    const err = await c.waitFor("(()=>{const e=document.querySelector('[data-state=error]'); return e? e.innerText : ''})()", 60000).catch(() => '');
    log({ title: T, step: 'broken file shows an error with retry', ok: /Retry|Try again/.test(err) && /choose another source|Retry/.test(err), detail: err.replace(/\n/g, ' ').slice(0, 140) });
    // source switching keeps the title and (roughly) the position
  }
  // source switching: with two native sources, the switch must keep the movie and position
  if (native.length > 1) {
    await c.goto(url); await c.waitFor("document.querySelector('.mv-stage-play') && !document.querySelector('.mv-stage-play').disabled", 90000);
    await c.eval("[...document.querySelectorAll('.mv-source-btn')].find(b=>b.textContent.indexOf(" + JSON.stringify(native[0].name) + ")>=0).click(); true");
    await playNow(c);
    await c.eval(VIDEO + '.currentTime = 300; true'); await c.waitFor('Math.abs(' + VIDEO + '.currentTime - 300) < 6 && ' + VIDEO + '.readyState >= 3', 90000, 500);
    const srcA = await c.eval(VIDEO + '.currentSrc'); const pos = await c.eval(VIDEO + '.currentTime');
    await c.eval("[...document.querySelectorAll('.mv-source-btn')].find(b=>b.textContent.indexOf(" + JSON.stringify(native[1].name) + ")>=0).click(); true");
    const ok = await c.waitFor('(()=>{const v=' + VIDEO + '; return v && v.currentSrc !== ' + JSON.stringify(srcA) + ' && v.readyState >= 1 && Math.abs(v.currentTime - ' + pos + ') < 15})()', 120000, 500).then(() => true, () => false);
    log({ title: T, step: 'switch source ' + native[0].name + ' -> ' + native[1].name + ' keeps position', ok, detail: 'before ' + pos.toFixed(1) + ' s, after ' + (await c.eval(VIDEO + '.currentTime')).toFixed(1) + ' s, same page, URL ' + (await c.eval('location.search')) });
  }
}

async function noneSuite(c, tmdb) {
  await c.goto(SITE + '/watch.html?type=movie&id=' + tmdb);
  const status = await c.waitFor("(()=>{const e=document.querySelector('.mv-status'); return e ? e.textContent : ''})()", 90000);
  const title = await c.eval("document.querySelector('h1').textContent");
  const disabled = await c.eval("!!(document.querySelector('.mv-stage-play') && document.querySelector('.mv-stage-play').disabled)");
  log({ title: title + ' (' + tmdb + ')', step: 'no source: clear message and no broken player', ok: /No authorized source|temporarily unavailable/.test(status) && disabled && !(await c.eval('!!' + VIDEO)), detail: status });
}

async function tvSuite(c, tmdb, season, episode) {
  const url = SITE + '/watch.html?type=tv&id=' + tmdb + '&s=' + season + '&e=' + episode;
  await c.goto(url);
  await c.waitFor("document.querySelector('.mv-status')", 60000);
  const title = await c.eval("document.querySelector('h1').textContent");
  const T = title + ' (' + tmdb + ')';
  await c.waitFor("(()=>{const t=document.querySelector('.mv-status').textContent; return /Available|No authorized|temporarily/.test(t)})()", 90000);
  const epName = () => c.eval("(document.querySelector('.mv-episode.is-on strong')||{}).textContent");
  const sub = () => c.eval("document.querySelector('.review-header-content p').textContent");
  log({ title: T, step: 'correct episode selected', ok: new RegExp('Season ' + season + ', episode ' + episode + ':').test(await c.waitFor("(()=>{const s=document.querySelector('.review-header-content p').textContent; return /episode \\d+:/.test(s)?s:''})()", 60000)), detail: await sub() });
  const p = await playNow(c);
  log({ title: T, step: 'S' + season + 'E' + episode + ' plays', ok: p.t > 3 && p.frames > 0, detail: 'started in ' + p.wall.toFixed(1) + 's, t=' + p.t.toFixed(1) + ', duration ' + (p.d / 60).toFixed(1) + ' min; ' + (await epName()) });
  const e1 = Number(episode);
  await c.eval("[...document.querySelectorAll('.mv-bar a')].find(a=>/Next episode/.test(a.textContent)).click(); true");
  await c.waitFor("/episode " + (e1 + 1) + ":/.test(document.querySelector('.review-header-content p').textContent)", 60000);
  const loadedNext = await c.waitFor("(()=>{const s=document.querySelector('.mv-status').textContent; return /Available|No authorized|temporarily/.test(s)})()", 90000).then(() => true, () => false);
  const p2 = await playNow(c).catch((e) => ({ err: e.message }));
  log({ title: T, step: 'Next episode loads E' + (e1 + 1) + ' and plays', ok: !!(loadedNext && p2.t > 3), detail: p2.err || ('t=' + p2.t.toFixed(1) + ', ' + (await epName()) + ', URL ' + (await c.eval('location.search'))) });
  await c.eval("[...document.querySelectorAll('.mv-bar a')].find(a=>/Previous episode/.test(a.textContent)).click(); true");
  await c.waitFor("/episode " + e1 + ":/.test(document.querySelector('.review-header-content p').textContent)", 60000);
  log({ title: T, step: 'Previous episode returns to E' + e1, ok: true, detail: await epName() });
}

const c = await launch({ port: Number(process.env.CDP_PORT || 9333) });
try {
  if (mode === 'movie') for (const id of args) { try { await movieSuite(c, id); } catch (e) { log({ title: 'movie ' + id, step: 'suite', ok: false, detail: e.message }); } }
  else if (mode === 'none') for (const id of args) await noneSuite(c, id);
  else if (mode === 'tv') await tvSuite(c, ...args);
  else console.log('usage: node tools/check-playback.mjs movie <tmdb ids> | tv <id> <season> <episode> | none <tmdb ids>');
} finally { c.close(); }
const out = process.env.OUT; if (out) fs.writeFileSync(out, JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' checks passed');
process.exit(failed ? 1 : 0);
