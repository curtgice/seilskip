import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VesselStore } from '../server/store.js';
import { TokenProvider } from '../server/barentswatch.js';

test('store gir bare endringer siden sist', () => {
  const s = new VesselStore();
  s.upsert({ mmsi: 1, shipType: 36, lat: 60, lon: 5, msgtime: Date.now(), name: 'Alfa' });
  const first = s.changedSince(0);
  assert.equal(first.vessels.length, 1);
  s.upsert({ mmsi: 2, shipType: 70, lat: 61, lon: 5, msgtime: Date.now(), name: 'Alfabet' });
  const next = s.changedSince(first.seq);
  assert.deepEqual(next.vessels.map((v) => v.m), [2]);
});

test('søk viser seilskip først', () => {
  const s = new VesselStore();
  s.upsert({ mmsi: 2, shipType: 70, lat: 61, lon: 5, msgtime: Date.now(), name: 'ALFA LAST' });
  s.upsert({ mmsi: 1, shipType: 36, lat: 60, lon: 5, msgtime: Date.now(), name: 'ALFA SEIL' });
  assert.deepEqual(s.search('alfa').map((v) => v.m), [1, 2]);
  assert.deepEqual(s.search('a'), [], 'minst 2 tegn');
});

test('gamle fartøy fjernes og meldes', () => {
  const s = new VesselStore();
  s.upsert({ mmsi: 1, shipType: 36, lat: 60, lon: 5, msgtime: Date.now() - 30 * 3600e3 });
  const seq = s.seq;
  s.prune();
  assert.equal(s.vessels.size, 0);
  assert.deepEqual(s.changedSince(seq).removed, [1]);
});

test('token mellomlagres og fornyes før utløp', async () => {
  let calls = 0;
  let t = 0;
  const fetchImpl = async (url, init) => {
    calls++;
    assert.match(String(init.body), /grant_type=client_credentials/);
    assert.match(String(init.body), /scope=ais/);
    return { ok: true, json: async () => ({ access_token: `tok${calls}`, expires_in: 3600 }) };
  };
  const tp = new TokenProvider({ clientId: 'a', clientSecret: 'b', fetchImpl, now: () => t });
  assert.equal(await tp.get(), 'tok1');
  t = 50 * 60 * 1000;
  assert.equal(await tp.get(), 'tok1', 'gyldig etter 50 min');
  t = 56 * 60 * 1000;
  assert.equal(await tp.get(), 'tok2', 'fornyes 5 min før utløp');
  assert.equal(calls, 2);
});

test('token-feil lekker ikke svaret', async () => {
  const tp = new TokenProvider({ clientId: 'a', clientSecret: 'hemmelig', fetchImpl: async () => ({ ok: false, status: 401 }) });
  await assert.rejects(tp.get(), (e) => !e.message.includes('hemmelig') && /401/.test(e.message));
});
