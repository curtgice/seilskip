// Seilkart – nettleserdelen. Snakker bare med vår egen server, aldri direkte med BarentsWatch.
/* global L */
import * as fmt from './format.js';

const DEFAULT_FILTERS = {
  types: { seil: true, fritid: false, andre: false },
  status: { underveis: true, fortoyd: true },
  age: 1440,
  lenMin: 0,
};
const POLL_MS = 5000;
const START_BOUNDS = [[57.7, 4.0], [71.4, 31.3]]; // Svenskegrensen til Finnmark

const state = {
  vessels: new Map(), // mmsi -> kompakt fartøy {m,t,a,o,ts,n,s,c,h,ns,l}
  seq: 0,
  clockOffset: 0,
  mode: 'live',
  conn: 'ukjent',
  selected: null,
  detail: null,
  track: null,
  trackHours: 24,
  filters: loadJSON('seilkart.filters', DEFAULT_FILTERS),
  colors: {},
};

const now = () => Date.now() + state.clockOffset;
const $ = (s, el = document) => el.querySelector(s);

function loadJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    if (v && typeof v === 'object') return { ...structuredClone(fallback), ...v };
  } catch { /* privat modus o.l. */ }
  return structuredClone(fallback);
}
function save(key, v) {
  try { localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v)); } catch { /* ignorer */ }
}
function load(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------- tema

const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const chosen = load('seilkart.theme');
  const dark = chosen ? chosen === 'dark' : darkQuery.matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const btn = $('#btn-theme');
  btn.setAttribute('aria-pressed', String(dark));
  $('.tool-label', btn).textContent = dark ? 'Lys' : 'Mørk';
  readColors();
  if (map) { scheduleRender(); drawTrack(); }
}
function readColors() {
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['seil', 'fritid', 'annet', 'flate', 'tekst-dempet', 's1', 's2', 's3', 's4', 's5', 'hav']) {
    state.colors[k] = cs.getPropertyValue(`--${k}`).trim();
  }
}

// ---------------------------------------------------------------- kart

let map, baseLayer, seaLayer, othersLayer, sailLayer, clusterLayer, vectorLayer, trackLayer, othersRenderer;
const markers = new Map(); // mmsi -> L.marker (seil og fritid)

async function initMap() {
  let cfg = { mode: 'live', map: {} };
  try { cfg = await (await fetch('/api/config')).json(); } catch { /* bruker standard */ }
  state.mode = cfg.mode;
  if (cfg.mode === 'demo') {
    $('#demo-banner').hidden = false;
    $('#about-demo').hidden = false;
  }

  map = L.map('map', { zoomControl: false, minZoom: 4, maxZoom: 16, worldCopyJump: false, attributionControl: true });
  L.control.zoom({ position: 'topright', zoomInTitle: 'Zoom inn', zoomOutTitle: 'Zoom ut' }).addTo(map);
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution(
    'AIS-data: Kystverket, levert av <a href="https://www.barentswatch.no/" rel="noopener" target="_blank">BarentsWatch</a>'
  );

  baseLayer = L.tileLayer(cfg.map.baseUrl, {
    attribution: `Kart: ${cfg.map.baseAttribution || '© Kartverket'}`,
    className: 'base-tiles', maxZoom: 18, crossOrigin: true,
  }).addTo(map);
  seaLayer = L.tileLayer(cfg.map.seaUrl, { className: 'sea-tiles', maxZoom: 18, opacity: 0.85, crossOrigin: true });
  if (load('seilkart.sea') === '1') toggleSea(true);

  othersRenderer = L.canvas({ padding: 0.3 });
  othersLayer = L.layerGroup().addTo(map);
  trackLayer = L.layerGroup().addTo(map);
  vectorLayer = L.layerGroup().addTo(map);
  sailLayer = L.layerGroup().addTo(map);
  clusterLayer = L.layerGroup().addTo(map);

  const fromUrl = readUrl();
  if (fromUrl.view) map.setView([fromUrl.view.lat, fromUrl.view.lon], fromUrl.view.z);
  else map.fitBounds(START_BOUNDS);
  if (fromUrl.hours) state.trackHours = fromUrl.hours;

  map.on('zoomend moveend', () => { scheduleRender(); writeUrl(); });
  map.on('click', () => { if (isMobile() && state.selected) setSheet('peek'); });

  return fromUrl;
}

const isMobile = () => matchMedia('(max-width: 1024px)').matches;

function toggleSea(on) {
  const want = on ?? !map.hasLayer(seaLayer);
  if (want) seaLayer.addTo(map); else seaLayer.remove();
  $('#btn-sea').setAttribute('aria-pressed', String(want));
  save('seilkart.sea', want ? '1' : '0');
}

// ---------------------------------------------------------------- ikoner

const SHAPES = {
  // Smal, spiss dråpe med et lite seil inni – peker i fartsretningen.
  drop: '<path class="body" d="M12 1.5C14.6 7 16.6 11.6 16.6 16.2a4.6 4.6 0 0 1-9.2 0C7.4 11.6 9.4 7 12 1.5Z"/><path class="sail" d="M11.4 7.2v9.6l3.2-1.1Z"/>',
  moored: '<circle class="body" cx="12" cy="12" r="7.5"/><path class="sail" d="M11 7.5v8.5l3.6-1.2Z"/>',
  nodir: '<circle class="body" cx="12" cy="12" r="6.5"/>',
  arrow: '<path class="body" d="M12 3 18 20l-6-3.6L6 20Z"/>',
  ring: '<circle class="body" cx="12" cy="12" r="5.5"/>',
};

function vesselKind(v) {
  if (v.t === 36) return 'seil';
  if (v.t === 37) return 'fritid';
  return 'annet';
}

function isMoored(v) {
  return v.ns === 1 || v.ns === 5 || (v.s !== undefined && v.s < 0.5);
}

function direction(v) {
  // Under 2 kn er kursen ustødig, så vi bruker heading (designmanualen).
  if (v.s !== undefined && v.s < 2 && v.h !== undefined) return v.h;
  if (v.c !== undefined) return v.c;
  if (v.h !== undefined) return v.h;
  return null;
}

function iconSize(v, z) {
  if (z >= 13 && v.l) {
    const mpp = (40075016.686 * Math.cos((v.a * Math.PI) / 180)) / 2 ** (z + 8);
    return Math.max(18, Math.min(56, Math.round(v.l / mpp)));
  }
  return z >= 10 ? 18 : 14;
}

function iconSpec(v, z, selected) {
  const kind = vesselKind(v);
  const stage = fmt.ageStage(v.ts, now());
  let shape;
  let rot = 0;
  if (kind === 'seil') {
    if (isMoored(v)) shape = 'moored';
    else {
      const d = direction(v);
      if (d === null) shape = 'nodir'; else { shape = 'drop'; rot = d; }
    }
  } else {
    const d = direction(v);
    shape = d === null || isMoored(v) ? 'ring' : 'arrow';
    rot = d || 0;
  }
  let size = iconSize(v, z);
  if (kind !== 'seil') size = Math.round(size * 0.85);
  if (selected) size = Math.round(size * 1.25);
  const cls = `v-icon ${kind} ${stage}${selected ? ' selected' : ''}`;
  return { cls, shape, rot: Math.round(rot), size, key: `${cls}|${shape}|${size}` };
}

function iconHtml(spec) {
  return `<span class="rot" style="transform:rotate(${spec.rot}deg)"><svg viewBox="0 0 24 24" aria-hidden="true">${SHAPES[spec.shape]}</svg></span>`;
}

function makeIcon(spec) {
  return L.divIcon({ className: spec.cls, html: iconHtml(spec), iconSize: [spec.size, spec.size], iconAnchor: [spec.size / 2, spec.size / 2] });
}

// ---------------------------------------------------------------- filtre

function passesFilter(v, t = now()) {
  const f = state.filters;
  const kind = vesselKind(v);
  if (kind === 'seil' && !f.types.seil) return false;
  if (kind === 'fritid' && !f.types.fritid) return false;
  if (kind === 'annet' && !f.types.andre) return false;
  const moored = isMoored(v);
  if (moored && !f.status.fortoyd) return false;
  if (!moored && !f.status.underveis) return false;
  if (!v.ts || t - v.ts > f.age * 60000) return false;
  if (f.lenMin > 0 && !(v.l >= f.lenMin)) return false;
  return true;
}

function activeFilterCount() {
  const f = state.filters, d = DEFAULT_FILTERS;
  let n = 0;
  for (const k of Object.keys(d.types)) if (f.types[k] !== d.types[k]) n++;
  for (const k of Object.keys(d.status)) if (f.status[k] !== d.status[k]) n++;
  if (f.age !== d.age) n++;
  if (f.lenMin !== d.lenMin) n++;
  return n;
}

function initFilters() {
  const el = $('#filters');
  const sync = () => {
    for (const cb of el.querySelectorAll('input[name="type"]')) cb.checked = !!state.filters.types[cb.value];
    for (const cb of el.querySelectorAll('input[name="status"]')) cb.checked = !!state.filters.status[cb.value];
    for (const r of el.querySelectorAll('input[name="age"]')) r.checked = Number(r.value) === state.filters.age;
    $('#len-min').value = state.filters.lenMin;
    $('#len-out').textContent = state.filters.lenMin ? fmt.meters(state.filters.lenMin) : 'alle';
    const n = activeFilterCount();
    const badge = $('#filter-badge');
    badge.hidden = n === 0;
    badge.textContent = n;
    $('#btn-filters').setAttribute('aria-label', n ? `Filtre, ${n} aktive` : 'Filtre');
  };
  el.addEventListener('input', (e) => {
    const t = e.target;
    if (t.name === 'type') state.filters.types[t.value] = t.checked;
    if (t.name === 'status') state.filters.status[t.value] = t.checked;
    if (t.name === 'age') state.filters.age = Number(t.value);
    if (t.id === 'len-min') state.filters.lenMin = Number(t.value);
    save('seilkart.filters', state.filters);
    sync();
    scheduleRender();
  });
  $('#filters-reset').addEventListener('click', () => {
    state.filters = structuredClone(DEFAULT_FILTERS);
    save('seilkart.filters', state.filters);
    sync();
    scheduleRender();
  });
  sync();
}

// ---------------------------------------------------------------- tegning

let renderQueued = false;
function scheduleRender() {
  if (renderQueued || !map) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

function render() {
  const z = map.getZoom();
  const t = now();
  const bounds = map.getBounds().pad(0.2);
  const visibleSail = [];
  const want = new Set();
  const clusterCandidates = [];

  vectorLayer.clearLayers();
  for (const v of state.vessels.values()) {
    const selected = v.m === state.selected;
    const stage = fmt.ageStage(v.ts, t);
    const kind = vesselKind(v);
    if (kind === 'annet' && !selected) continue; // tegnes på canvas lenger ned
    if (!selected && (stage === 'skjult' || !passesFilter(v, t))) continue;
    const inView = bounds.contains([v.a, v.o]);
    if (kind === 'seil' && inView && map.getBounds().contains([v.a, v.o])) visibleSail.push(v);
    if (!inView && !selected) continue;
    if (z <= 6 && !selected) {
      if (kind === 'seil') clusterCandidates.push(v);
      continue; // fritid skjules på lav zoom
    }
    want.add(v.m);
    upsertMarker(v, z, selected);
    // Fartsvektor: hvor skipet er om 10 minutter (fra zoom 10).
    if (z >= 10 && kind === 'seil' && !isMoored(v) && v.s >= 0.5 && v.c !== undefined && stage === 'fersk') {
      const end = fmt.project(v.a, v.o, v.c, (v.s * 10) / 60);
      L.polyline([[v.a, v.o], end], { color: state.colors.seil, weight: 1.5, opacity: 0.9, interactive: false }).addTo(vectorLayer);
    }
  }
  for (const [mmsi, mk] of markers) {
    if (!want.has(mmsi)) { sailLayer.removeLayer(mk); markers.delete(mmsi); }
  }
  renderClusters(z <= 6 ? clusterCandidates : []);
  renderOthers(z, t, bounds);
  updateStatusCount(visibleSail.length);
  if (!$('#list-panel').hidden) renderList(visibleSail);
}

function upsertMarker(v, z, selected) {
  const spec = iconSpec(v, z, selected);
  let mk = markers.get(v.m);
  if (!mk) {
    mk = L.marker([v.a, v.o], { icon: makeIcon(spec), keyboard: true, riseOnHover: true, title: '' });
    mk._spec = spec;
    mk.on('click', () => selectVessel(mk._mmsi, { fly: false }));
    mk._mmsi = v.m;
    mk.addTo(sailLayer);
    markers.set(v.m, mk);
  } else {
    mk.setLatLng([v.a, v.o]);
    if (mk._spec.key !== spec.key) {
      mk.setIcon(makeIcon(spec));
    } else if (mk._spec.rot !== spec.rot) {
      const r = mk.getElement()?.querySelector('.rot');
      if (r) r.style.transform = `rotate(${spec.rot}deg)`;
    }
    mk._spec = spec;
  }
  if (selected) mk.setZIndexOffset(1000); else mk.setZIndexOffset(v.t === 36 ? 100 : 0);
  const el = mk.getElement();
  if (el) el.setAttribute('aria-label', `${v.n || 'Ukjent navn'}, ${fmt.shipTypeLabel(v.t)}. Enter for detaljer.`);

  // Etiketter og skipskort etter zoomnivå.
  const labelMode = z >= 10 && (v.t === 36 || z >= 13) ? 'label' : z >= 7 ? 'card' : 'none';
  if (labelMode === 'label') {
    const txt = esc(v.n || String(v.m));
    if (mk._labelMode !== 'label' || mk._labelTxt !== txt) {
      mk.unbindTooltip();
      mk.bindTooltip(txt, { permanent: true, direction: 'right', offset: [spec.size / 2, 0], className: 'v-label', interactive: false });
      mk._labelTxt = txt;
    }
  } else if (labelMode === 'card') {
    const html = cardHtml(v);
    if (mk._labelMode !== 'card') {
      mk.unbindTooltip();
      mk.bindTooltip(html, { direction: 'top', offset: [0, -spec.size / 2], className: 'v-card', opacity: 1 });
    } else {
      mk.setTooltipContent(html);
    }
  } else if (mk._labelMode !== 'none') {
    mk.unbindTooltip();
  }
  mk._labelMode = labelMode;
}

function cardHtml(v) {
  const parts = [fmt.knots(v.s), fmt.degrees(v.c)].filter(Boolean).map((x) => `<span>${x}</span>`).join('');
  return `<strong>${esc(v.n || 'Ukjent navn')}</strong><div class="row">${parts}</div>` +
    `<div class="age">${esc(fmt.age(v.ts, now()) || '')} · klikk for detaljer</div>`;
}

function renderClusters(list) {
  clusterLayer.clearLayers();
  if (!list.length) return;
  const cell = 40;
  const cells = new Map();
  for (const v of list) {
    const p = map.latLngToLayerPoint([v.a, v.o]);
    const k = `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(v);
  }
  for (const group of cells.values()) {
    if (group.length === 1) {
      const v = group[0];
      const stage = fmt.ageStage(v.ts, now());
      const m = L.circleMarker([v.a, v.o], {
        radius: 4, color: state.colors.flate, weight: 1, fillColor: state.colors.seil,
        fillOpacity: stage === 'fersk' ? 1 : stage === 'halv' ? 0.5 : 0.15,
      });
      m.bindTooltip(cardHtml(v), { direction: 'top', className: 'v-card', opacity: 1 });
      m.on('click', () => selectVessel(v.m, { fly: false }));
      m.addTo(clusterLayer);
    } else {
      const lat = group.reduce((s, v) => s + v.a, 0) / group.length;
      const lon = group.reduce((s, v) => s + v.o, 0) / group.length;
      const size = group.length < 10 ? 26 : group.length < 50 ? 32 : 38;
      const m = L.marker([lat, lon], {
        icon: L.divIcon({ className: 'v-cluster', html: String(group.length), iconSize: [size, size] }),
        keyboard: true, title: `${group.length} seilskip – zoom inn`,
      });
      m.on('click', () => map.fitBounds(L.latLngBounds(group.map((v) => [v.a, v.o])).pad(0.4), { maxZoom: 9 }));
      m.addTo(clusterLayer);
    }
  }
}

let othersKey = '';
function renderOthers(z, t, bounds) {
  if (!state.filters.types.andre || z < 7) { othersLayer.clearLayers(); othersKey = ''; return; }
  // Andre fartøy: dempede prikker på canvas, bare i utsnittet.
  othersLayer.clearLayers();
  const r = z >= 10 ? 4 : 2;
  let n = 0;
  for (const v of state.vessels.values()) {
    if (vesselKind(v) !== 'annet' || v.m === state.selected) continue;
    if (fmt.ageStage(v.ts, t) === 'skjult' || !passesFilter(v, t)) continue;
    if (!bounds.contains([v.a, v.o])) continue;
    const m = L.circleMarker([v.a, v.o], {
      renderer: othersRenderer, radius: r, stroke: z >= 10, color: state.colors.flate, weight: 1,
      fillColor: state.colors.annet, fillOpacity: fmt.ageStage(v.ts, t) === 'fersk' ? 0.9 : 0.4,
    });
    m.bindTooltip(cardHtml(v), { direction: 'top', className: 'v-card', opacity: 1 });
    m.on('click', () => selectVessel(v.m, { fly: false }));
    m.addTo(othersLayer);
    if (++n > 3000) break;
  }
  othersKey = `${z}`;
}

// ---------------------------------------------------------------- data

let pollTimer = null;
let failures = 0;
async function poll() {
  clearTimeout(pollTimer);
  try {
    const res = await fetch(`/api/vessels?since=${state.seq}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    state.clockOffset = data.serverTime - Date.now();
    if (data.seq < state.seq) {
      // Serveren har startet på nytt: hent alt på nytt.
      state.vessels.clear();
      state.seq = 0;
      return poll();
    }
    for (const v of data.vessels) {
      if (v.a === null || v.o === null) continue;
      for (const k of Object.keys(v)) if (v[k] === null) delete v[k];
      state.vessels.set(v.m, v);
    }
    for (const m of data.removed || []) state.vessels.delete(m);
    state.seq = data.seq;
    failures = 0;
    setConn(state.mode === 'demo' && data.state === 'ok' ? 'demo' : data.state);
    if (state.selected && state.vessels.has(state.selected)) refreshPanelLive();
    scheduleRender();
  } catch {
    failures++;
    if (failures >= 2) setConn('offline');
  }
  pollTimer = setTimeout(poll, document.hidden ? POLL_MS * 4 : POLL_MS);
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

const CONN_TEXT = {
  ok: ['ok', 'Direkte data'],
  demo: ['ok', 'Demodata (simulert)'],
  varsel: ['varsel', 'Forsinket – ingen nye meldinger'],
  feil: ['feil', 'Brudd i datakilden'],
  offline: ['feil', 'Ingen kontakt med serveren'],
  ukjent: ['', 'Kobler til …'],
};
function setConn(s) {
  state.conn = s;
  const [dot, txt] = CONN_TEXT[s] || CONN_TEXT.ukjent;
  const el = $('#status-conn');
  el.dataset.state = dot;
  $('.txt', el).textContent = txt;
}

function updateStatusCount(n) {
  const el = $('#status-count');
  el.innerHTML = `<strong>${n.toLocaleString('nb-NO')}</strong> seilskip<span class="long"> i utsnittet</span>`;
}

// ---------------------------------------------------------------- detaljpanel

async function selectVessel(mmsi, { fly = true } = {}) {
  mmsi = Number(mmsi);
  const prev = state.selected;
  state.selected = mmsi;
  state.detail = null;
  state.track = null;
  trackLayer.clearLayers();
  openPanel();
  const v = state.vessels.get(mmsi);
  if (v) fillPanel(v, null);
  if (fly && v) flyToVessel(v.a, v.o);
  if (prev !== mmsi) scheduleRender();
  writeUrl();
  try {
    const res = await fetch(`/api/vessel/${mmsi}`);
    if (res.ok && state.selected === mmsi) {
      state.detail = await res.json();
      fillPanel(state.vessels.get(mmsi) || toCompact(state.detail), state.detail);
      if (!v && fly) flyToVessel(state.detail.lat, state.detail.lon);
    }
  } catch { /* viser det vi har */ }
  loadTrack();
}

// Flyr til fartøyet. På mobil havner det i øvre del, over bunnarket.
function flyToVessel(lat, lon) {
  const z = Math.max(map.getZoom(), 10);
  let target = L.latLng(lat, lon);
  if (isMobile() && !matchMedia('(orientation: landscape) and (min-width: 600px)').matches) {
    const pt = map.project(target, z).add([0, innerHeight * 0.22]);
    target = map.unproject(pt, z);
  }
  map.flyTo(target, z, { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.8 });
}

function toCompact(d) {
  return { m: d.mmsi, t: d.shipType, a: d.lat, o: d.lon, ts: d.msgtime, n: d.name, s: d.sog ?? undefined, c: d.cog ?? undefined, h: d.hdg ?? undefined, ns: d.navStatus ?? undefined, l: d.len ?? undefined };
}

function openPanel() {
  const p = $('#panel');
  p.hidden = false;
  document.body.classList.add('panel-open');
  if (isMobile()) setSheet('half');
}

function closePanel() {
  $('#panel').hidden = true;
  document.body.classList.remove('panel-open');
  state.selected = null;
  state.track = null;
  trackLayer.clearLayers();
  scheduleRender();
  writeUrl();
}

function refreshPanelLive() {
  const v = state.vessels.get(state.selected);
  if (v) fillPanel(v, state.detail);
}

function fact(label, value) {
  return value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : '';
}

function formatEta(eta) {
  if (!eta) return null;
  // Antakelse: AIS-format MMddHHmm i UTC. 00 eller 24/60 betyr «ikke oppgitt».
  const m = String(eta).match(/^(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (m) {
    const [mo, d, h, mi] = m.slice(1).map(Number);
    if (!mo || !d || h > 23 || mi > 59) return null;
    const y = new Date(now()).getUTCFullYear();
    let t = Date.UTC(y, mo - 1, d, h, mi);
    if (t < now() - 180 * 86400000) t = Date.UTC(y + 1, mo - 1, d, h, mi);
    return `${fmt.date(t)} kl. ${fmt.clock(t)}`;
  }
  const t = Date.parse(eta);
  return Number.isNaN(t) ? null : `${fmt.date(t)} kl. ${fmt.clock(t)}`;
}

function fillPanel(v, d) {
  const kind = vesselKind(v);
  $('#panel-title').textContent = v.n || d?.name || 'Ukjent navn';
  const fl = fmt.flag(v.m, d?.country);
  $('#panel-sub').innerHTML =
    `<span class="type-chip ${kind}">${esc(fmt.shipTypeLabel(v.t))}</span>` +
    (fl ? `<span title="${esc(fl.name)}">${fl.emoji} ${esc(fl.name)}</span>` : '');

  const big = [
    ['Fart', fmt.knots(v.s)], ['Kurs', fmt.degrees(v.c)], ['Heading', fmt.degrees(v.h)],
    ['Alder', fmt.age(v.ts, now())],
  ];
  $('#panel-big').innerHTML = big.map(([k, val], i) =>
    `<div><div class="k">${k}</div><div class="v${i === 3 ? ' age-v' : ''}" ${i === 3 ? `title="${esc(fmt.clock(v.ts))}"` : ''}>${esc(val ?? '–')}</div></div>`).join('');

  const nav = v.ns !== undefined ? fmt.NAV_STATUS[v.ns] : null;
  $('#panel-voyage').innerHTML =
    fact('Status', nav) + fact('Destinasjon', d?.dest) + fact('ETA', formatEta(d?.eta)) + fact('Posisjon', fmt.position(v.a, v.o));
  $('#panel-dims').innerHTML =
    fact('Lengde', fmt.meters(d?.len ?? v.l)) + fact('Bredde', fmt.meters(d?.wid)) + fact('Dypgang', fmt.meters1(d?.draught));
  $('#panel-ids').innerHTML =
    fact('MMSI', String(v.m)) + fact('IMO', d?.imo ? String(d.imo) : null) + fact('Kallesignal', d?.callSign);
  $('#panel-source').textContent =
    `AIS-data: Kystverket, levert av BarentsWatch. Siste melding ${fmt.date(v.ts)} kl. ${fmt.clock(v.ts)}.` +
    (state.mode === 'demo' ? ' Demodata – fartøyet er simulert.' : '');
  for (const b of document.querySelectorAll('.timeseg button')) {
    b.setAttribute('aria-checked', String(Number(b.dataset.hours) === state.trackHours));
  }
}

// ---------------------------------------------------------------- spor

async function loadTrack() {
  const mmsi = state.selected;
  if (!mmsi) return;
  const info = $('#track-info');
  info.textContent = 'Henter spor …';
  try {
    const res = await fetch(`/api/track/${mmsi}?hours=${state.trackHours}`);
    if (state.selected !== mmsi) return;
    if (!res.ok) throw new Error();
    const data = await res.json();
    state.track = data.points;
    drawTrack();
    if (!data.points.length) info.textContent = 'Ingen posisjoner i dette tidsrommet.';
    else {
      const first = data.points[0].t;
      const dist = trackDistance(data.points);
      info.textContent = `${data.points.length.toLocaleString('nb-NO')} posisjoner fra ${fmt.date(first)} kl. ${fmt.clock(first)} · ${fmt.nm(dist)} seilt`;
    }
  } catch {
    if (state.selected === mmsi) info.textContent = 'Kunne ikke hente sporet akkurat nå. Prøv igjen om litt.';
  }
}

function trackDistance(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].t - pts[i - 1].t > 30 * 60000) continue;
    d += map.distance([pts[i - 1].lat, pts[i - 1].lon], [pts[i].lat, pts[i].lon]) / 1852;
  }
  return d;
}

const GAP_MS = 30 * 60000; // hull over 30 min tegnes stiplet (antakelse)

function drawTrack() {
  if (!trackLayer) return;
  trackLayer.clearLayers();
  const pts = state.track;
  if (!pts || pts.length < 2) return;
  const c = state.colors;
  const stepColor = (s) => c[`s${fmt.speedStep(s)}`];

  // Kant under linjen så den synes over både vann og land.
  const runs = [];
  let cur = [[pts[0].lat, pts[0].lon]];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].t - pts[i - 1].t > GAP_MS) {
      runs.push(cur);
      L.polyline([[pts[i - 1].lat, pts[i - 1].lon], [pts[i].lat, pts[i].lon]], {
        color: c['tekst-dempet'], weight: 2, dashArray: '4 6', opacity: 0.9, interactive: false,
      }).addTo(trackLayer);
      cur = [];
    }
    cur.push([pts[i].lat, pts[i].lon]);
  }
  runs.push(cur);
  for (const r of runs) if (r.length > 1) L.polyline(r, { color: c.flate, weight: 5, opacity: 1, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(trackLayer);

  // Farget etter fart, samlet i biter med samme trinn.
  let seg = [[pts[0].lat, pts[0].lon]];
  let step = fmt.speedStep(pts[0].sog);
  const lines = [];
  for (let i = 1; i < pts.length; i++) {
    const gap = pts[i].t - pts[i - 1].t > GAP_MS;
    const s = fmt.speedStep(pts[i].sog);
    if (gap) {
      if (seg.length > 1) lines.push({ seg, step });
      seg = [[pts[i].lat, pts[i].lon]];
      step = s;
      continue;
    }
    seg.push([pts[i].lat, pts[i].lon]);
    if (s !== step) {
      lines.push({ seg, step });
      seg = [[pts[i].lat, pts[i].lon]];
      step = s;
    }
  }
  if (seg.length > 1) lines.push({ seg, step });
  for (const l of lines) {
    const pl = L.polyline(l.seg, { color: c[`s${l.step}`], weight: 3, opacity: 1, lineCap: 'round', lineJoin: 'round' });
    pl.on('mousemove', onTrackHover);
    pl.on('mouseout', () => hoverTip.remove());
    pl.addTo(trackLayer);
  }

  // Timemerker.
  let lastHour = Math.floor(pts[0].t / 3600000);
  const longTrack = pts[pts.length - 1].t - pts[0].t > 3 * 86400000;
  for (const p of pts) {
    const h = Math.floor(p.t / 3600000);
    if (h !== lastHour) {
      lastHour = h;
      if (longTrack && h % 6 !== 0) continue; // færre merker på lange spor
      L.circleMarker([p.lat, p.lon], { radius: 2.5, color: c.flate, weight: 1, fillColor: stepColor(p.sog), fillOpacity: 1 })
        .bindTooltip(`${fmt.date(p.t)} kl. ${fmt.clock(p.t)}`, { direction: 'top', className: 'v-card track-tip' })
        .addTo(trackLayer);
    }
  }
  // Hul sirkel ved start.
  L.circleMarker([pts[0].lat, pts[0].lon], { radius: 5, color: c.seil, weight: 2, fillColor: c.flate, fillOpacity: 1 })
    .bindTooltip(`Start: ${fmt.date(pts[0].t)} kl. ${fmt.clock(pts[0].t)}`, { direction: 'top', className: 'v-card' })
    .addTo(trackLayer);
}

const hoverTip = L.tooltip({ direction: 'top', className: 'v-card track-tip', offset: [0, -6] });
function onTrackHover(e) {
  const pts = state.track;
  if (!pts) return;
  let best = null, bd = Infinity;
  for (const p of pts) {
    const d = (p.lat - e.latlng.lat) ** 2 + ((p.lon - e.latlng.lng) * Math.cos(p.lat * Math.PI / 180)) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  if (!best) return;
  const txt = [`kl. ${fmt.clock(best.t)}`, fmt.knots(best.sog), fmt.degrees(best.cog)].filter(Boolean).join(' · ');
  hoverTip.setLatLng([best.lat, best.lon]).setContent(`${fmt.date(best.t)} ${txt}`);
  if (!map.hasLayer(hoverTip)) hoverTip.addTo(map);
}

// ---------------------------------------------------------------- bunnark på mobil

function setSheet(h) {
  $('#panel').dataset.height = h;
}

function initSheet() {
  const panel = $('#panel');
  const handle = $('.sheet-handle', panel);
  const order = ['peek', 'half', 'full'];
  let startY = 0, startH = 0, moved = false;
  handle.addEventListener('click', () => {
    if (moved) return;
    const i = order.indexOf(panel.dataset.height);
    setSheet(order[(i + 1) % order.length]);
  });
  handle.addEventListener('pointerdown', (e) => {
    startY = e.clientY; startH = panel.getBoundingClientRect().height; moved = false;
    handle.setPointerCapture(e.pointerId);
    panel.classList.add('dragging');
  });
  handle.addEventListener('pointermove', (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    const dy = startY - e.clientY;
    if (Math.abs(dy) > 4) moved = true;
    if (moved) panel.style.height = `${Math.max(80, Math.min(innerHeight - 12, startH + dy))}px`;
  });
  handle.addEventListener('pointerup', (e) => {
    panel.classList.remove('dragging');
    if (!moved) return;
    const h = panel.getBoundingClientRect().height / innerHeight;
    panel.style.height = '';
    setSheet(h < 0.3 ? 'peek' : h < 0.75 ? 'half' : 'full');
    setTimeout(() => { moved = false; }, 0);
    handle.releasePointerCapture(e.pointerId);
  });
}

// ---------------------------------------------------------------- søk

function initSearch() {
  const wrap = $('.search');
  const input = $('#search-input');
  const list = $('#search-results');
  const empty = $('#search-empty');
  let results = [], active = -1, timer = null, lastQ = '';

  $('.search-toggle').addEventListener('click', () => {
    wrap.classList.add('open');
    $('.search-toggle').setAttribute('aria-expanded', 'true');
    input.focus();
  });

  const close = () => {
    list.hidden = true; empty.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1;
  };
  const show = () => {
    list.innerHTML = results.map((r, i) => {
      const kind = vesselKind(r);
      return `<li role="option" id="sr-${i}" data-i="${i}" aria-selected="${i === active}">` +
        `<span><span class="r-type ${kind}" aria-hidden="true"></span><span class="r-name">${esc(r.n || 'Ukjent navn')}</span></span>` +
        `<span class="r-meta">${esc(fmt.shipTypeLabel(r.t))} · ${r.m}</span></li>`;
    }).join('');
    list.hidden = !results.length;
    input.setAttribute('aria-expanded', String(!!results.length));
    input.setAttribute('aria-activedescendant', active >= 0 ? `sr-${active}` : '');
  };
  const pick = (i) => {
    const r = results[i];
    if (!r) return;
    input.value = r.n || String(r.m);
    close();
    if (!state.vessels.has(r.m)) state.vessels.set(r.m, r);
    selectVessel(r.m, { fly: true });
    if (isMobile()) { wrap.classList.remove('open'); $('.search-toggle').setAttribute('aria-expanded', 'false'); }
  };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { results = []; close(); return; }
    timer = setTimeout(async () => {
      lastQ = q;
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (lastQ !== q) return;
        results = data.results || [];
        active = results.length ? 0 : -1;
        show();
        empty.hidden = results.length > 0;
        empty.textContent = results.length ? '' :
          `Ingen treff på «${q}». Kartet har bare fartøy som sender AIS nå, og seil- og fritidsbåter under 45 meter er ikke med i de åpne dataene.`;
      } catch {
        results = []; show();
        empty.hidden = false; empty.textContent = 'Søket virker ikke akkurat nå.';
      }
    }, 180);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(results.length - 1, active + 1); show(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); show(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(active >= 0 ? active : 0); }
    else if (e.key === 'Escape') {
      close();
      if (isMobile()) { wrap.classList.remove('open'); $('.search-toggle').focus(); }
    }
  });
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li');
    if (li) { e.preventDefault(); pick(Number(li.dataset.i)); }
  });
  input.addEventListener('blur', () => setTimeout(() => {
    close();
    if (isMobile() && !input.value) wrap.classList.remove('open');
  }, 150));
}

// ---------------------------------------------------------------- liste, tegnforklaring, om

function renderList(visible) {
  const body = $('#list-body');
  const rows = [...visible].sort((a, b) => (a.n || '').localeCompare(b.n || '', 'nb'));
  body.innerHTML = rows.map((v) =>
    `<tr><td><button type="button" data-mmsi="${v.m}">${esc(v.n || v.m)}</button></td>` +
    `<td>${esc(fmt.knots(v.s) || '–')}</td><td>${esc(fmt.degrees(v.c) || '–')}</td><td>${esc(fmt.age(v.ts, now()) || '–')}</td></tr>`).join('');
  $('#list-empty').hidden = rows.length > 0;
}

function initPopovers() {
  const pops = { '#btn-filters': '#filters', '#list-open': '#list-panel' };
  for (const [btnSel, popSel] of Object.entries(pops)) {
    const btn = $(btnSel), pop = $(popSel);
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const open = pop.hidden;
      for (const p of Object.values(pops)) $(p).hidden = true;
      for (const b of Object.keys(pops)) $(b).setAttribute('aria-expanded', 'false');
      pop.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      if (open) {
        if (popSel === '#list-panel') render();
        pop.querySelector('input, button:not([data-close]), [data-close]')?.focus();
      }
    });
    pop.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
    });
  }
  $('#list-body').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mmsi]');
    if (!b) return;
    if (isMobile()) $('#list-panel').hidden = true;
    selectVessel(Number(b.dataset.mmsi), { fly: true });
  });

  // Tegnforklaring
  const legend = $('#legend');
  const legBtn = $('#btn-legend');
  const setLegend = (on) => {
    legend.hidden = !on; legBtn.setAttribute('aria-pressed', String(on)); save('seilkart.legend', on ? '1' : '0');
  };
  setLegend(load('seilkart.legend') !== '0' && !matchMedia('(max-width: 600px)').matches);
  legBtn.addEventListener('click', () => setLegend(legend.hidden));
  legend.querySelector('[data-close]').addEventListener('click', () => setLegend(false));
  const sample = {
    seil: { cls: 'v-icon seil fersk', shape: 'drop', rot: 45 },
    'seil-moored': { cls: 'v-icon seil fersk', shape: 'moored', rot: 0 },
    'seil-old': { cls: 'v-icon seil omriss', shape: 'drop', rot: 45 },
    fritid: { cls: 'v-icon fritid fersk', shape: 'arrow', rot: 45 },
    annet: { cls: 'v-icon annet fersk', shape: 'arrow', rot: 45 },
  };
  for (const el of legend.querySelectorAll('.lg-icon')) {
    const s = sample[el.dataset.icon];
    el.className = `lg-icon ${s.cls}`;
    el.innerHTML = iconHtml(s);
  }

  // Om dataene (F-14): vises første gang.
  const about = $('#about');
  $('#btn-about').addEventListener('click', () => about.showModal());
  about.addEventListener('close', () => save('seilkart.aboutSeen', '1'));
  if (load('seilkart.aboutSeen') !== '1' && !new URLSearchParams(location.search).has('mmsi')) {
    about.showModal();
  }

  $('#btn-sea').addEventListener('click', () => toggleSea());
  $('#btn-theme').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    save('seilkart.theme', dark ? 'light' : 'dark');
    applyTheme();
  });
  $('#track-dark').addEventListener('click', () => { save('seilkart.theme', 'dark'); applyTheme(); });
  darkQuery.addEventListener('change', applyTheme);

  $('#panel-close').addEventListener('click', closePanel);
  for (const b of document.querySelectorAll('.timeseg button')) {
    b.addEventListener('click', () => {
      state.trackHours = Number(b.dataset.hours);
      for (const x of document.querySelectorAll('.timeseg button')) x.setAttribute('aria-checked', String(x === b));
      writeUrl();
      loadTrack();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || about.open) return;
    for (const [btnSel, p] of Object.entries(pops)) {
      if (!$(p).hidden) { $(p).hidden = true; $(btnSel).focus(); return; }
    }
    if (!$('#panel').hidden) closePanel();
  });
}

// ---------------------------------------------------------------- URL (lenke til fartøy og utsnitt)

function readUrl() {
  const q = new URLSearchParams(location.search);
  const out = {};
  const mmsi = Number(q.get('mmsi'));
  if (mmsi > 99999) out.mmsi = mmsi;
  const h = Number(q.get('t'));
  if ([6, 24, 72, 168, 336].includes(h)) out.hours = h;
  const v = (q.get('kart') || '').split(',').map(Number);
  if (v.length === 3 && v.every(Number.isFinite)) out.view = { lat: v[0], lon: v[1], z: v[2] };
  return out;
}

let urlTimer = null;
function writeUrl() {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => {
    if (!map) return;
    const c = map.getCenter();
    const q = new URLSearchParams();
    q.set('kart', `${c.lat.toFixed(4)},${c.lng.toFixed(4)},${map.getZoom()}`);
    if (state.selected) { q.set('mmsi', state.selected); q.set('t', state.trackHours); }
    history.replaceState(null, '', `?${q}`);
  }, 300);
}

// ---------------------------------------------------------------- oppstart

async function main() {
  applyTheme();
  const fromUrl = await initMap();
  readColors();
  initFilters();
  initSearch();
  initSheet();
  initPopovers();
  await poll();
  if (fromUrl.mmsi) selectVessel(fromUrl.mmsi, { fly: !fromUrl.view });
  // Alder og bleking oppdateres selv om det ikke kommer nye meldinger.
  setInterval(() => { scheduleRender(); if (state.selected) refreshPanelLive(); }, 30000);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

main();
