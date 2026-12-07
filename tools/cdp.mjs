// Minimal Chrome DevTools Protocol client (no dependencies; Node 22+ has WebSocket). Used by tools/check-playback.mjs to drive a real
// headless Chrome: real media decoding, real fullscreen API, real viewport emulation, none of the throttling of a hidden browser pane.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find((p) => fs.existsSync(p));

export async function launch({ port = 9333, width = 1280, height = 800 } = {}) {
  if (!CHROME) throw new Error('No Chrome/Edge found: set CHROME_PATH');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movees-cdp-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + dir, '--autoplay-policy=no-user-gesture-required', '--no-first-run',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=' + width + ',' + height, 'about:blank'], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 60; i++) {
    try { targets = await (await fetch('http://127.0.0.1:' + port + '/json')).json(); if (targets.some((t) => t.type === 'page')) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  const page = targets && targets.find((t) => t.type === 'page');
  if (!page) { proc.kill(); throw new Error('Chrome did not start'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(); const listeners = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const { res, rej } = pending.get(d.id); pending.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); }
    else listeners.forEach((l) => l(d));
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  const api = {
    send,
    async goto(url) { const loaded = new Promise((r) => { const l = (d) => { if (d.method === 'Page.loadEventFired') { listeners.splice(listeners.indexOf(l), 1); r(); } }; listeners.push(l); }); await send('Page.navigate', { url }); await loaded; },
    // Evaluate an expression (awaited). Returns the JSON value.
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expr, ms = 30000, step = 250) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { try { const v = await api.eval(expr); if (v) return v; } catch { /* not ready */ } await new Promise((r) => setTimeout(r, step)); }
      throw new Error('Timed out waiting for: ' + expr.slice(0, 100));
    },
    async viewport(width, height, mobile = false) { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }); },
    async screenshot(file) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); },
    close() { try { ws.close(); } catch { /* ignore */ } proc.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  };
  return api;
}
