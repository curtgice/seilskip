// Kobling mot BarentsWatch sitt åpne AIS-API.
// Hemmeligheten (client_secret) leses bare fra miljøvariabler og forlater aldri serveren.

import { normalizeMessage, normalizeTrackPoint } from './normalize.js';

const TOKEN_URL = 'https://id.barentswatch.no/connect/token';
const LIVE = 'https://live.ais.barentswatch.no';
const HISTORIC = 'https://historic.ais.barentswatch.no';

export class TokenProvider {
  constructor({ clientId, clientSecret, fetchImpl = fetch, now = () => Date.now() }) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.fetch = fetchImpl;
    this.now = now;
    this.token = null;
    this.expiresAt = 0;
    this.pending = null;
  }

  async get() {
    // Forny 5 minutter før utløp.
    if (this.token && this.now() < this.expiresAt - 5 * 60 * 1000) return this.token;
    if (!this.pending) {
      this.pending = this.#fetchToken().finally(() => { this.pending = null; });
    }
    return this.pending;
  }

  invalidate() {
    this.token = null;
    this.expiresAt = 0;
  }

  async #fetchToken() {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
      scope: 'ais',
    });
    const res = await this.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) {
      // Ikke logg svaret i sin helhet; det kan inneholde detaljer om klienten.
      throw new Error(`Token-kall feilet med status ${res.status}`);
    }
    const json = await res.json();
    if (!json.access_token) throw new Error('Token-svaret mangler access_token');
    this.token = json.access_token;
    // Antakelse: expires_in er i sekunder (eksempelet viser 3600).
    this.expiresAt = this.now() + (Number(json.expires_in) || 3600) * 1000;
    return this.token;
  }
}

export class BarentsWatchSource {
  constructor({ store, tokens, log = console, fetchImpl = fetch, shipTypes = [36, 37] }) {
    this.store = store;
    this.tokens = tokens;
    this.log = log;
    this.fetch = fetchImpl;
    this.shipTypes = shipTypes;
    this.connected = false;
    this.lastError = null;
    this.stopped = false;
    this.backoff = 1000;
    this.abort = null;
    this.trackCache = new Map();
  }

  async start() {
    await this.loadSnapshot().catch((e) => this.#fail('Øyeblikksbilde', e));
    this.#streamLoop();
    // Andre fartøy (grå bakgrunn) oppdateres med et nytt øyeblikksbilde hvert 5. minutt,
    // i stedet for en ufiltrert strøm med flere tusen fartøy (antakelse: godt nok for bakgrunn).
    this.snapshotTimer = setInterval(() => {
      this.loadSnapshot().catch((e) => this.#fail('Øyeblikksbilde', e));
    }, 5 * 60 * 1000);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.snapshotTimer);
    if (this.abort) this.abort.abort();
  }

  async #authed(url, init = {}) {
    const token = await this.tokens.get();
    const res = await this.fetch(url, {
      ...init,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) this.tokens.invalidate();
    return res;
  }

  async loadSnapshot() {
    const res = await this.#authed(`${LIVE}/v1/latest/combined?modelType=Full`);
    if (!res.ok) throw new Error(`latest/combined svarte ${res.status}`);
    const json = await res.json();
    const list = Array.isArray(json) ? json : json.features || json.data || [];
    let n = 0;
    for (const raw of list) {
      const v = normalizeMessage(raw);
      if (v) { this.store.upsert(v); n++; }
    }
    this.log.info?.(`Øyeblikksbilde lastet: ${n} fartøy`);
  }

  async #streamLoop() {
    while (!this.stopped) {
      try {
        await this.#streamOnce();
        this.backoff = 1000;
      } catch (e) {
        if (this.stopped) return;
        this.#fail('Strøm', e);
      }
      this.connected = false;
      if (this.stopped) return;
      await new Promise((r) => setTimeout(r, this.backoff));
      this.backoff = Math.min(this.backoff * 2, 60_000);
    }
  }

  async #streamOnce() {
    this.abort = new AbortController();
    const res = await this.#authed(`${LIVE}/v1/combined?modelType=Full`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shipTypes: this.shipTypes, modelType: 'Full', downsample: false }),
      signal: this.abort.signal,
    });
    if (!res.ok || !res.body) throw new Error(`Strømmen svarte ${res.status}`);
    this.connected = true;
    this.lastError = null;
    this.log.info?.('Koblet til AIS-strømmen');

    // Vaktbikkje: ingen meldinger på 3 minutter = koble til på nytt.
    let lastChunk = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastChunk > 180_000) this.abort.abort();
    }, 15_000);

    const decoder = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of res.body) {
        lastChunk = Date.now();
        buf += decoder.decode(chunk, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            const v = normalizeMessage(JSON.parse(line));
            if (v) this.store.upsert(v);
          } catch {
            // Hopp over linjer som ikke er gyldig JSON.
          }
        }
      }
    } finally {
      clearInterval(watchdog);
    }
    throw new Error('Strømmen ble avsluttet');
  }

  #fail(what, e) {
    this.lastError = `${what}: ${e.message}`;
    this.log.warn?.(this.lastError);
  }

  /** Spor for ett fartøy i et tidsrom (maks 14 døgn tilbake). */
  async track(mmsi, fromMs, toMs) {
    const key = `${mmsi}:${Math.floor(fromMs / 60000)}:${Math.floor(toMs / 60000)}`;
    const hit = this.trackCache.get(key);
    if (hit && Date.now() - hit.at < 120_000) return hit.points;

    let url;
    if (toMs - fromMs <= 24 * 3600 * 1000 && Date.now() - toMs < 5 * 60 * 1000) {
      url = `${HISTORIC}/v1/historic/trackslast24hours/${mmsi}`;
    } else {
      // Antakelse: datoene tas imot som ISO 8601 i UTC. Må bekreftes i OpenAPI.
      const f = new Date(fromMs).toISOString();
      const t = new Date(toMs).toISOString();
      url = `${HISTORIC}/v1/historic/tracks/${mmsi}/${encodeURIComponent(f)}/${encodeURIComponent(t)}`;
    }
    const res = await this.#authed(url);
    if (!res.ok) throw new Error(`Historikk svarte ${res.status}`);
    const json = await res.json();
    const list = Array.isArray(json) ? json : json.features || json.data || [];
    const points = list.map(normalizeTrackPoint).filter(Boolean)
      .filter((p) => p.t >= fromMs && p.t <= toMs)
      .sort((a, b) => a.t - b.t);

    this.trackCache.set(key, { at: Date.now(), points });
    if (this.trackCache.size > 500) this.trackCache.delete(this.trackCache.keys().next().value);
    return points;
  }

  status() {
    return { connected: this.connected, error: this.lastError };
  }
}
