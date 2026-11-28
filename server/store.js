// Siste kjente tilstand per fartøy, med et løpenummer (seq) slik at
// nettleserne bare trenger å hente det som er endret siden sist.

import { mergeVessel } from './normalize.js';

const MAX_AGE_MS = 26 * 3600 * 1000; // litt over 24 t, så klienten selv kan skjule etter 24 t

export class VesselStore {
  constructor() {
    this.vessels = new Map(); // mmsi -> vessel
    this.seq = 0;
    this.removed = []; // { mmsi, seq }
    this.lastMessageAt = null;
  }

  upsert(v) {
    if (!v || !v.mmsi) return;
    const prev = this.vessels.get(v.mmsi);
    const merged = mergeVessel(prev, v);
    merged.seq = ++this.seq;
    this.vessels.set(v.mmsi, merged);
    this.lastMessageAt = Date.now();
  }

  get(mmsi) {
    return this.vessels.get(Number(mmsi)) || null;
  }

  /** Alle fartøy endret etter `since`. */
  changedSince(since = 0) {
    const out = [];
    for (const v of this.vessels.values()) {
      if (v.seq > since && v.lat !== null && v.lon !== null) out.push(compact(v));
    }
    const removed = since > 0 ? this.removed.filter((r) => r.seq > since).map((r) => r.mmsi) : [];
    return { seq: this.seq, vessels: out, removed };
  }

  prune(now = Date.now()) {
    for (const [mmsi, v] of this.vessels) {
      if (v.msgtime && now - v.msgtime > MAX_AGE_MS) {
        this.vessels.delete(mmsi);
        this.removed.push({ mmsi, seq: ++this.seq });
      }
    }
    // Hold listen over fjernede kort.
    if (this.removed.length > 5000) this.removed = this.removed.slice(-2000);
  }

  search(q, limit = 12) {
    const s = String(q || '').trim().toLowerCase();
    if (s.length < 2) return [];
    const digits = /^\d+$/.test(s);
    const hits = [];
    for (const v of this.vessels.values()) {
      let score = 0;
      const name = (v.name || '').toLowerCase();
      if (digits) {
        if (String(v.mmsi).startsWith(s)) score = 3;
        else if (v.imo && String(v.imo).startsWith(s)) score = 2;
      } else {
        if (name.startsWith(s)) score = 3;
        else if (name.includes(s)) score = 2;
        else if ((v.callSign || '').toLowerCase() === s) score = 2;
      }
      if (!score) continue;
      if (v.shipType === 36) score += 10; // seilskip først
      hits.push({ score, v });
    }
    hits.sort((a, b) => b.score - a.score || (a.v.name || '').localeCompare(b.v.name || '', 'nb'));
    return hits.slice(0, limit).map((h) => compact(h.v));
  }

  stats() {
    let sailing = 0;
    for (const v of this.vessels.values()) if (v.shipType === 36) sailing++;
    return { total: this.vessels.size, sailing };
  }
}

/** Kort format til nettleseren. Store mengder "andre fartøy" gjør at hver byte teller. */
export function compact(v) {
  const o = { m: v.mmsi, t: v.shipType, a: round(v.lat, 5), o: round(v.lon, 5), ts: v.msgtime };
  if (v.name) o.n = v.name;
  if (v.sog !== null && v.sog !== undefined) o.s = round(v.sog, 1);
  if (v.cog !== null && v.cog !== undefined) o.c = round(v.cog, 0);
  if (v.hdg !== null && v.hdg !== undefined) o.h = v.hdg;
  if (v.navStatus !== null && v.navStatus !== undefined) o.ns = v.navStatus;
  if (v.len) o.l = v.len;
  return o;
}

function round(n, d) {
  if (n === null || n === undefined) return null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
