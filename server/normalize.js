// Gjør om meldinger fra BarentsWatch til ett internt, kompakt format.
// API-et kan levere vanlig JSON eller GeoJSON (Feature med properties),
// så vi godtar begge. Ukjente eller ugyldige verdier blir null.

const NUM = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function pick(obj, ...keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  }
  return null;
}

function parseTime(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v > 1e12 ? v : v * 1000;
  // Antakelse: msgtime er UTC. Mangler tidssone i strengen, legger vi til Z.
  let s = String(v);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s += 'Z';
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

/** Normaliserer én AIS-melding. Returnerer null hvis MMSI mangler. */
export function normalizeMessage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let p = raw;
  let coords = null;
  if (raw.type === 'Feature' && raw.properties) {
    p = raw.properties;
    if (raw.geometry && Array.isArray(raw.geometry.coordinates)) coords = raw.geometry.coordinates;
  }
  const mmsi = NUM(pick(p, 'mmsi', 'MMSI'));
  if (!mmsi) return null;

  let lat = NUM(pick(p, 'latitude', 'lat'));
  let lon = NUM(pick(p, 'longitude', 'lon'));
  if ((lat === null || lon === null) && coords) {
    lon = NUM(coords[0]);
    lat = NUM(coords[1]);
  }
  if (lat !== null && (lat < -90 || lat > 90 || lat === 91)) lat = null;
  if (lon !== null && (lon < -180 || lon > 180 || lon === 181)) lon = null;

  let sog = NUM(pick(p, 'speedOverGround', 'sog'));
  if (sog !== null && (sog < 0 || sog >= 102.3)) sog = null; // 102,3 = ikke tilgjengelig
  let cog = NUM(pick(p, 'courseOverGround', 'cog'));
  if (cog !== null && (cog < 0 || cog >= 360)) cog = null; // 360 = ikke tilgjengelig
  let hdg = NUM(pick(p, 'trueHeading', 'heading'));
  if (hdg !== null && (hdg < 0 || hdg >= 360)) hdg = null; // 511 = ikke tilgjengelig

  const out = {
    mmsi,
    name: cleanText(pick(p, 'name', 'shipName')),
    shipType: NUM(pick(p, 'shipType')),
    lat,
    lon,
    sog,
    cog,
    hdg,
    navStatus: NUM(pick(p, 'navigationalStatus', 'navStatus')),
    dest: cleanText(pick(p, 'destination')),
    eta: cleanText(pick(p, 'eta')),
    len: positive(NUM(pick(p, 'shipLength', 'length'))),
    wid: positive(NUM(pick(p, 'shipWidth', 'width'))),
    draught: positive(NUM(pick(p, 'draught'))),
    imo: positive(NUM(pick(p, 'imoNumber', 'imo'))),
    callSign: cleanText(pick(p, 'callSign')),
    country: cleanText(pick(p, 'countryCode', 'flag')),
    msgtime: parseTime(pick(p, 'msgtime', 'msgTime', 'timestamp')),
  };
  // Lengde fra dimensjoner hvis shipLength mangler.
  if (out.len === null) {
    const a = NUM(p.dimensionA), b = NUM(p.dimensionB);
    if (a !== null && b !== null && a + b > 0) out.len = a + b;
  }
  if (out.wid === null) {
    const c = NUM(p.dimensionC), d = NUM(p.dimensionD);
    if (c !== null && d !== null && c + d > 0) out.wid = c + d;
  }
  return out;
}

function positive(n) {
  return n !== null && n > 0 ? n : null;
}

function cleanText(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/@+/g, ' ').trim().replace(/\s+/g, ' ');
  return s.length ? s : null;
}

/** Slår sammen en ny melding med kjent tilstand. Null-verdier overskriver ikke. */
export function mergeVessel(prev, next) {
  if (!prev) return { ...next };
  const merged = { ...prev };
  for (const [k, v] of Object.entries(next)) {
    if (v === null || v === undefined) continue;
    if (k === 'msgtime' && prev.msgtime && v < prev.msgtime) continue;
    merged[k] = v;
  }
  // Posisjon og bevegelse hører sammen: eldre posisjon skal ikke vinne.
  if (next.msgtime && prev.msgtime && next.msgtime < prev.msgtime) {
    for (const k of ['lat', 'lon', 'sog', 'cog', 'hdg']) merged[k] = prev[k];
  }
  return merged;
}

/** Normaliserer et punkt i et spor fra historikk-API-et. */
export function normalizeTrackPoint(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw.type === 'Feature'
    ? { type: 'Feature', properties: { mmsi: 1, ...(raw.properties || {}) }, geometry: raw.geometry }
    : { mmsi: 1, ...raw };
  const v = normalizeMessage(src);
  if (!v || v.lat === null || v.lon === null || !v.msgtime) return null;
  return { t: v.msgtime, lat: v.lat, lon: v.lon, sog: v.sog, cog: v.cog };
}
