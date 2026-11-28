// Seilkart – server.
// Eier BarentsWatch-tokenet og én AIS-strøm, og serverer nettappen og et lite API.
// Kjør: node server/index.js   (se README.md for miljøvariabler)

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { VesselStore } from './store.js';
import { TokenProvider, BarentsWatchSource } from './barentswatch.js';
import { DemoSource } from './demo.js';

const ROOT = fileURLToPath(new URL('../public/', import.meta.url));
const PORT = Number(process.env.PORT) || 8080;
const CLIENT_ID = process.env.BW_CLIENT_ID || '';
const CLIENT_SECRET = process.env.BW_CLIENT_SECRET || '';
const FORCE_DEMO = process.env.DEMO === '1';
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';
const RATE_PER_MIN = Number(process.env.RATE_LIMIT_PER_MIN) || 240;

// Kartfliser kan byttes uten kodeendring.
const MAP_CONFIG = {
  // Antakelse: Kartverkets åpne cache-tjeneste (gråtone) med denne URL-malen.
  baseUrl: process.env.TILE_URL || 'https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png',
  baseAttribution: process.env.TILE_ATTRIBUTION || '© <a href="https://www.kartverket.no/" rel="noopener">Kartverket</a>',
  seaUrl: process.env.SEA_TILE_URL || 'https://cache.kartverket.no/v1/wmts/1.0.0/sjokartraster/default/webmercator/{z}/{y}/{x}.png',
};

const log = {
  info: (m) => console.log(new Date().toISOString(), m),
  warn: (m) => console.warn(new Date().toISOString(), m),
};

const store = new VesselStore();
const demo = FORCE_DEMO || !CLIENT_ID || !CLIENT_SECRET;
const source = demo
  ? new DemoSource({ store, log })
  : new BarentsWatchSource({ store, log, tokens: new TokenProvider({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET }) });

if (demo && !FORCE_DEMO) log.warn('BW_CLIENT_ID/BW_CLIENT_SECRET mangler – starter i demomodus med simulerte fartøy.');
source.start();
setInterval(() => store.prune(), 60_000).unref();

// ---------- hjelpere ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "img-src 'self' data: https:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
  ].join('; '),
};

function send(req, res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const headers = { 'Content-Type': type, ...SECURITY_HEADERS, ...extra };
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const compressible = /json|javascript|css|html|svg|text/.test(type);
  if (compressible && buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    buf = zlib.gzipSync(buf);
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  headers['Content-Length'] = buf.length;
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

const json = (req, res, status, obj, extra) => send(req, res, status, obj, undefined, { 'Cache-Control': 'no-store', ...extra });

// Enkel begrensning per IP (token bucket).
const buckets = new Map();
function rateLimited(req) {
  const fwd = TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  const ip = fwd || req.socket.remoteAddress || '?';
  const now = Date.now();
  let b = buckets.get(ip);
  if (!b) { b = { tokens: RATE_PER_MIN, at: now }; buckets.set(ip, b); }
  b.tokens = Math.min(RATE_PER_MIN, b.tokens + ((now - b.at) / 60000) * RATE_PER_MIN);
  b.at = now;
  if (b.tokens < 1) return true;
  b.tokens -= 1;
  return false;
}
setInterval(() => {
  const cutoff = Date.now() - 10 * 60000;
  for (const [ip, b] of buckets) if (b.at < cutoff) buckets.delete(ip);
}, 60_000).unref();

const startedAt = Date.now();

function statusPayload() {
  const s = source.status();
  const last = store.lastMessageAt;
  let state = 'ok';
  if (!s.connected) state = 'feil';
  else if (!last || Date.now() - last > 2 * 60 * 1000) state = 'varsel';
  return {
    mode: demo ? 'demo' : 'live',
    state,
    connected: s.connected,
    lastMessageAt: last,
    error: s.error ? 'Problem med datakilden' : null,
    ...store.stats(),
    serverTime: Date.now(),
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
  };
}

// ---------- API ----------

async function api(req, res, url) {
  const path = url.pathname;

  if (path === '/api/config') {
    return json(req, res, 200, { mode: demo ? 'demo' : 'live', map: MAP_CONFIG });
  }

  if (path === '/api/status') return json(req, res, 200, statusPayload());

  if (path === '/api/vessels') {
    const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
    const out = store.changedSince(since);
    return json(req, res, 200, { ...out, serverTime: Date.now(), state: statusPayload().state });
  }

  if (path === '/api/search') {
    const q = (url.searchParams.get('q') || '').slice(0, 60);
    return json(req, res, 200, { results: store.search(q) });
  }

  let m = path.match(/^\/api\/vessel\/(\d{6,9})$/);
  if (m) {
    const v = store.get(m[1]);
    if (!v) return json(req, res, 404, { error: 'Fant ikke fartøyet' });
    const { seq, ...rest } = v;
    return json(req, res, 200, rest);
  }

  m = path.match(/^\/api\/track\/(\d{6,9})$/);
  if (m) {
    const now = Date.now();
    const hours = Math.min(14 * 24, Math.max(1, Number(url.searchParams.get('hours')) || 24));
    const toMs = now;
    const fromMs = Math.max(now - hours * 3600 * 1000, now - 14 * 24 * 3600 * 1000);
    try {
      const points = await source.track(Number(m[1]), fromMs, toMs);
      return json(req, res, 200, { mmsi: Number(m[1]), from: fromMs, to: toMs, points });
    } catch (e) {
      log.warn(`Spor feilet: ${e.message}`);
      return json(req, res, 502, { error: 'Kunne ikke hente sporet akkurat nå' });
    }
  }

  return json(req, res, 404, { error: 'Ukjent adresse' });
}

// ---------- statiske filer ----------

async function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const full = normalize(join(ROOT, p));
  if (!full.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) return send(req, res, 403, 'Forbudt', 'text/plain');
  try {
    const st = await stat(full);
    if (!st.isFile()) throw new Error('ikke fil');
    const body = await readFile(full);
    const ext = extname(full);
    const cache = ext === '.html' || p === '/sw.js' || ext === '.webmanifest'
      ? 'no-cache'
      : p.startsWith('/vendor/') ? 'public, max-age=604800' : 'public, max-age=3600';
    return send(req, res, 200, body, MIME[ext] || 'application/octet-stream', { 'Cache-Control': cache });
  } catch {
    return send(req, res, 404, 'Fant ikke siden', 'text/plain; charset=utf-8');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(req, res, 405, { error: 'Bare GET er støttet' });
    }
    if (url.pathname === '/healthz') return json(req, res, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) {
      if (rateLimited(req)) return json(req, res, 429, { error: 'For mange forespørsler, prøv igjen om litt' }, { 'Retry-After': '30' });
      return await api(req, res, url);
    }
    return await serveStatic(req, res, url);
  } catch (e) {
    log.warn(`Feil: ${e.message}`);
    if (!res.headersSent) json(req, res, 500, { error: 'Intern feil' });
  }
});

server.listen(PORT, () => log.info(`Seilkart kjører på http://localhost:${PORT} (${demo ? 'demo' : 'live'})`));

function shutdown() {
  source.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

