import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VesselStore } from '../server/store.js';
import { TokenProvider, BarentsWatchSource } from '../server/barentswatch.js';

// Falsk BarentsWatch: token, øyeblikksbilde og en strøm med NDJSON i biter.
function fakeFetch(log) {
  return async (url, init = {}) => {
    log.push(`${init.method || 'GET'} ${url}`);
    if (url.includes('/connect/token')) return { ok: true, json: async () => ({ access_token: 'T', expires_in: 3600 }) };
    assert.equal(init.headers.Authorization, 'Bearer T');
    if (url.includes('/v1/latest/combined')) {
      return { ok: true, json: async () => [{ mmsi: 257000001, shipType: 70, latitude: 60, longitude: 5, msgtime: new Date().toISOString() }] };
    }
    if (url.includes('/v1/combined')) {
      const body = JSON.parse(init.body);
      assert.deepEqual(body.shipTypes, [36, 37]);
      const lines = [
        JSON.stringify({ mmsi: 257000002, shipType: 36, name: 'SEIL', latitude: 59, longitude: 10, msgtime: new Date().toISOString() }) + '\n',
        '{"mmsi": 257000003, "shipType": 36, "lat',
        'itude": 58, "longitude": 8}\nikke json\n',
      ];
      const enc = new TextEncoder();
      return {
        ok: true,
        body: (async function* () { for (const l of lines) yield enc.encode(l); await new Promise((r) => setTimeout(r, 20)); })(),
      };
    }
    if (url.includes('/historic/')) {
      return { ok: true, json: async () => [{ latitude: 59, longitude: 10, msgtime: new Date(Date.now() - 3600e3).toISOString(), speedOverGround: 5 }] };
    }
    return { ok: false, status: 404 };
  };
}

test('kilden laster øyeblikksbilde, leser strømmen og henter spor', async () => {
  const calls = [];
  const fetchImpl = fakeFetch(calls);
  const store = new VesselStore();
  const src = new BarentsWatchSource({
    store, fetchImpl, log: { info() {}, warn() {} },
    tokens: new TokenProvider({ clientId: 'id', clientSecret: 's', fetchImpl }),
  });
  await src.start();
  await new Promise((r) => setTimeout(r, 60));
  src.stop();
  assert.ok(store.get(257000001), 'fra øyeblikksbilde');
  assert.equal(store.get(257000002).name, 'SEIL', 'fra strømmen');
  assert.equal(store.get(257000003).lat, 58, 'linje delt over to biter');
  assert.equal(calls.filter((c) => c.includes('/connect/token')).length, 1, 'ett token-kall');

  const pts = await src.track(257000002, Date.now() - 24 * 3600e3, Date.now());
  assert.equal(pts.length, 1);
  assert.ok(calls.some((c) => c.includes('trackslast24hours/257000002')));
  const long = await src.track(257000002, Date.now() - 7 * 24 * 3600e3, Date.now());
  assert.equal(long.length, 1);
  assert.ok(calls.some((c) => c.includes('/v1/historic/tracks/257000002/')));
});
