// Demomodus: simulerte, tydelig merkede fartøy slik at appen kan prøves
// uten BarentsWatch-nøkler. Ingen av fartøyene finnes i virkeligheten.

const NM_IN_DEG_LAT = 1 / 60;

// Grove sjøruter langs kysten (lat, lon). Bare for demo; de kan streife land.
const ROUTES = [
  [[59.88, 10.68], [59.70, 10.58], [59.42, 10.56], [59.12, 10.58], [58.95, 10.30]],
  [[58.95, 10.30], [58.72, 9.55], [58.32, 8.85], [58.06, 8.00], [57.96, 7.20], [58.06, 6.50]],
  [[58.90, 5.45], [59.30, 5.05], [59.90, 4.95], [60.40, 4.90], [60.80, 4.70], [61.30, 4.75], [61.90, 4.90]],
  [[62.40, 5.70], [62.90, 6.55], [63.30, 7.75], [63.70, 8.55], [64.30, 9.80], [65.00, 11.20]],
  [[66.30, 12.40], [67.20, 13.40], [67.85, 12.90], [68.30, 13.80], [68.80, 14.70], [69.30, 16.00]],
  [[69.85, 18.30], [70.30, 19.80], [70.75, 22.40], [71.10, 25.20], [70.90, 28.00]],
];

const PORTS = [
  { name: 'Oslo', lat: 59.904, lon: 10.738 },
  { name: 'Bergen', lat: 60.398, lon: 5.318 },
  { name: 'Kristiansand', lat: 58.143, lon: 7.996 },
  { name: 'Stavanger', lat: 58.973, lon: 5.731 },
  { name: 'Trondheim', lat: 63.437, lon: 10.399 },
  { name: 'Tromsø', lat: 69.649, lon: 18.962 },
];

const SAIL_NAMES = [
  'Havbris', 'Nordlys', 'Skumsprøyt', 'Fjordvind', 'Måkeskrik', 'Kystlys', 'Bølgedans',
  'Stormsvale', 'Havørn', 'Skjærgard', 'Lofotdrøm', 'Polarstjerne', 'Vestavind', 'Sølvmåke',
  'Tidevann', 'Ærfugl', 'Brisling', 'Saltvind',
];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function distNm(a, b) {
  const dLat = (b[0] - a[0]) * 60;
  const dLon = (b[1] - a[1]) * 60 * Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180);
  return Math.hypot(dLat, dLon);
}

function bearing(a, b) {
  const dLat = b[0] - a[0];
  const dLon = (b[1] - a[1]) * Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180);
  return (Math.atan2(dLon, dLat) * 180 / Math.PI + 360) % 360;
}

class Route {
  constructor(points) {
    this.points = points;
    this.legs = [];
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const d = distNm(points[i], points[i + 1]);
      this.legs.push({ a: points[i], b: points[i + 1], start: total, len: d });
      total += d;
    }
    this.length = total;
  }

  /** Posisjon etter `d` nautiske mil, fram og tilbake langs ruten. */
  at(d) {
    const L = this.length;
    let x = ((d % (2 * L)) + 2 * L) % (2 * L);
    let reverse = false;
    if (x > L) { x = 2 * L - x; reverse = true; }
    const leg = this.legs.find((l) => x <= l.start + l.len) || this.legs[this.legs.length - 1];
    const f = leg.len ? (x - leg.start) / leg.len : 0;
    const lat = leg.a[0] + (leg.b[0] - leg.a[0]) * f;
    const lon = leg.a[1] + (leg.b[1] - leg.a[1]) * f;
    let brg = bearing(leg.a, leg.b);
    if (reverse) brg = (brg + 180) % 360;
    return { lat, lon, brg };
  }
}

const routes = ROUTES.map((r) => new Route(r));

function makeFleet() {
  const r = rng(42);
  const fleet = [];
  SAIL_NAMES.forEach((name, i) => {
    const moored = i % 6 === 5;
    const port = PORTS[i % PORTS.length];
    fleet.push({
      mmsi: 999100000 + i,
      name: `${name.toUpperCase()} (DEMO)`,
      shipType: 36,
      route: routes[i % routes.length],
      base: 4 + r() * 5, // knop
      amp: 1 + r() * 2.5,
      period: 3600 * (1.5 + r() * 3), // sekunder
      phase: r() * Math.PI * 2,
      offset: r() * 400,
      wobble: 10 + r() * 25,
      moored,
      port: { lat: port.lat + (r() - 0.5) * 0.01, lon: port.lon + (r() - 0.5) * 0.02, name: port.name },
      len: Math.round(46 + r() * 70),
      wid: Math.round(8 + r() * 6),
      draught: Math.round((3 + r() * 3) * 10) / 10,
      imo: 9900000 + i,
      callSign: `LDM${(100 + i).toString()}`,
      dest: moored ? port.name.toUpperCase() : PORTS[(i + 2) % PORTS.length].name.toUpperCase(),
      reportEvery: 20 + Math.floor(r() * 60),
      stale: i === 3 ? 50 * 60 * 1000 : i === 7 ? 3 * 3600 * 1000 : 0, // vis bleking
    });
  });
  // Noen få store fritidsfartøy (type 37) og mange "andre" i grått.
  for (let i = 0; i < 6; i++) {
    fleet.push({
      mmsi: 999200000 + i, name: `FRITID ${i + 1} (DEMO)`, shipType: 37,
      route: routes[(i + 2) % routes.length], base: 9 + r() * 5, amp: 1, period: 4000, phase: r() * 6,
      offset: r() * 300, wobble: 5, len: Math.round(46 + r() * 20), reportEvery: 30,
    });
  }
  const otherTypes = [30, 52, 60, 70, 80, 90, 31, 50];
  for (let i = 0; i < 260; i++) {
    fleet.push({
      mmsi: 999300000 + i, name: `FARTØY ${i + 1} (DEMO)`, shipType: otherTypes[i % otherTypes.length],
      route: routes[i % routes.length], base: 8 + r() * 8, amp: 0.5, period: 5000, phase: r() * 6,
      offset: r() * 500, wobble: 2 + r() * 8, len: Math.round(15 + r() * 150), reportEvery: 60,
      lateral: (r() - 0.5) * 0.25,
    });
  }
  return fleet;
}

function distanceAt(s, tSec) {
  // Integral av fart: base*t + amp*periode/2π * (cos(φ) - cos(2πt/P + φ))
  const w = (2 * Math.PI) / s.period;
  const nm = s.base * (tSec / 3600) + (s.amp / 3600) * ((Math.cos(s.phase) - Math.cos(w * tSec + s.phase)) / w);
  return nm + s.offset;
}

function stateAt(s, tMs) {
  const tSec = tMs / 1000;
  if (s.moored) {
    return { lat: s.port.lat, lon: s.port.lon, sog: 0, cog: null, hdg: 135, navStatus: 5 };
  }
  const d = distanceAt(s, tSec);
  const p = s.route.at(d);
  const w = (2 * Math.PI) / s.period;
  const sog = Math.max(0, s.base + s.amp * Math.sin(w * tSec + s.phase));
  // Seilskip krysser: kursen svinger rundt rutens retning.
  const tack = s.shipType === 36 ? Math.sin(tSec / 1800 + s.phase) * s.wobble : 0;
  const cog = (p.brg + tack + 360) % 360;
  let lat = p.lat;
  let lon = p.lon;
  if (s.lateral) { lat += s.lateral * 0.3; lon += s.lateral; }
  // Liten sidelengs forskyvning for krysseslag.
  if (s.shipType === 36) {
    const off = Math.sin(tSec / 1800 + s.phase) * 0.6 * NM_IN_DEG_LAT;
    lat += off * Math.sin(p.brg * Math.PI / 180);
    lon -= (off * Math.cos(p.brg * Math.PI / 180)) / Math.cos(lat * Math.PI / 180);
  }
  return {
    lat, lon,
    sog: Math.round(sog * 10) / 10,
    cog: Math.round(cog * 10) / 10,
    hdg: Math.round((cog + (s.shipType === 36 ? 6 : 0)) % 360),
    navStatus: s.shipType === 36 ? 8 : 0, // 8 = under seil
  };
}

export class DemoSource {
  constructor({ store, log = console }) {
    this.store = store;
    this.log = log;
    this.fleet = makeFleet();
    this.connected = false;
  }

  start() {
    this.tick(true);
    this.timer = setInterval(() => this.tick(false), 5000);
    this.connected = true;
    this.log.info?.(`Demomodus: ${this.fleet.length} simulerte fartøy`);
  }

  stop() {
    clearInterval(this.timer);
  }

  tick(all) {
    const now = Date.now();
    for (const s of this.fleet) {
      const t = now - (s.stale || 0);
      // Hver melding kommer med fartøyets eget intervall.
      if (!all && (s.stale || Math.floor(now / 1000) % s.reportEvery >= 5)) continue;
      const st = stateAt(s, t);
      this.store.upsert({
        mmsi: s.mmsi, name: s.name, shipType: s.shipType, ...st,
        dest: s.dest || null, eta: null, len: s.len || null, wid: s.wid || null,
        draught: s.draught || null, imo: s.imo || null, callSign: s.callSign || null,
        country: 'NO', msgtime: t,
      });
    }
  }

  async track(mmsi, fromMs, toMs) {
    const s = this.fleet.find((f) => f.mmsi === Number(mmsi));
    if (!s) return [];
    const pts = [];
    const step = 3 * 60 * 1000;
    const end = Math.min(toMs, Date.now() - (s.stale || 0));
    for (let t = fromMs; t <= end; t += step) {
      // Lag noen hull i dekningen (som til havs), for å vise stiplet linje.
      const hour = Math.floor(t / 3600000);
      if ((hour + (s.mmsi % 7)) % 23 === 0) continue;
      const st = stateAt(s, t);
      pts.push({ t, lat: st.lat, lon: st.lon, sog: st.sog, cog: st.cog });
    }
    return pts;
  }

  status() {
    return { connected: this.connected, error: null };
  }
}
