// Netlify Function: runs the Movees API proxy (server/tmdb-proxy.mjs) at /api/* on the site's own origin.
// The proxy is a Node http.Server; it is started once per warm function instance on a loopback port
// and each request is forwarded to it, so the proxy code (validation, caching, rate limits) is used unchanged.
// Credentials (TMDB_API_KEY, OMDB_API_KEY, SPOTIFY_CLIENT_ID/SECRET, ...) come from Netlify environment variables.
import { createProxy, readEnv } from '../../server/tmdb-proxy.mjs';

let ready = null;
function start() {
  if (!ready) {
    ready = new Promise((resolve, reject) => {
      const origins = [process.env.ALLOW_ORIGIN, process.env.URL, process.env.DEPLOY_PRIME_URL].filter(Boolean).join(',');
      const env = { ...process.env, ALLOW_ORIGIN: origins, TRUST_PROXY: '1', PROVIDERS_FILE: process.env.PROVIDERS_FILE || '/tmp/movees-providers.json' };
      const server = createProxy(readEnv(env));
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    }).catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export default async (req) => {
  let port;
  try { port = await start(); } catch (e) {
    return Response.json({ error: 'API not configured' }, { status: 503 });
  }
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
  const headers = new Headers(req.headers);
  headers.delete('host');
  const ip = req.headers.get('x-nf-client-connection-ip');
  if (ip) headers.set('x-forwarded-for', ip);
  const up = await fetch('http://127.0.0.1:' + port + path + url.search, {
    method: req.method, headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer()
  });
  const out = new Headers(up.headers);
  out.delete('content-encoding'); out.delete('content-length'); out.delete('connection'); out.delete('transfer-encoding');
  return new Response(up.body, { status: up.status, headers: out });
};

export const config = { path: '/api/*' };
