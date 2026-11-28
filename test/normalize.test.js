import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMessage, mergeVessel, normalizeTrackPoint } from '../server/normalize.js';

test('vanlig JSON-melding', () => {
  const v = normalizeMessage({
    mmsi: 257123456, name: 'TEST@@', shipType: 36, latitude: 59.9, longitude: 10.7,
    speedOverGround: 6.4, courseOverGround: 45, trueHeading: 511, msgtime: '2026-11-28T18:30:00',
    dimensionA: 40, dimensionB: 12,
  });
  assert.equal(v.mmsi, 257123456);
  assert.equal(v.name, 'TEST');
  assert.equal(v.hdg, null, 'heading 511 er ikke tilgjengelig');
  assert.equal(v.len, 52, 'lengde fra dimensjoner');
  assert.equal(v.msgtime, Date.UTC(2026, 10, 28, 18, 30), 'tid uten sone tolkes som UTC');
});

test('GeoJSON-feature', () => {
  const v = normalizeMessage({ type: 'Feature', geometry: { type: 'Point', coordinates: [5.3, 60.4] }, properties: { mmsi: 1, courseOverGround: 360 } });
  assert.equal(v.lat, 60.4);
  assert.equal(v.lon, 5.3);
  assert.equal(v.cog, null, 'kurs 360 er ikke tilgjengelig');
});

test('mangler MMSI gir null', () => {
  assert.equal(normalizeMessage({ name: 'x' }), null);
});

test('sammenslåing beholder kjente verdier og avviser eldre posisjon', () => {
  const a = normalizeMessage({ mmsi: 1, name: 'A', latitude: 60, longitude: 5, msgtime: '2026-11-28T10:00:00Z' });
  const b = normalizeMessage({ mmsi: 1, latitude: 61, longitude: 6, msgtime: '2026-11-28T09:00:00Z' });
  const m = mergeVessel(a, b);
  assert.equal(m.name, 'A');
  assert.equal(m.lat, 60);
});

test('sporpunkt', () => {
  const p = normalizeTrackPoint({ latitude: 60, longitude: 5, msgtime: '2026-11-28T10:00:00Z', speedOverGround: 3 });
  assert.deepEqual(p, { t: Date.UTC(2026, 10, 28, 10), lat: 60, lon: 5, sog: 3, cog: null });
  const g = normalizeTrackPoint({ type: 'Feature', geometry: { coordinates: [5, 60] }, properties: { msgtime: '2026-11-28T10:00:00Z' } });
  assert.equal(g.lat, 60);
});
