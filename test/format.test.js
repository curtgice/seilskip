import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as f from '../public/js/format.js';

test('norsk tallformat', () => {
  assert.equal(f.knots(6.42), '6,4 kn');
  assert.equal(f.degrees(45), '045°');
  assert.equal(f.nm(12.34), '12,3 nm');
  assert.equal(f.position(59.91, 10.7367), '59° 54,6′ N 10° 44,2′ Ø');
});

test('alder og bleking', () => {
  const now = Date.UTC(2026, 10, 28, 18, 30);
  assert.equal(f.age(now - 4 * 60000, now), 'for 4 min siden');
  assert.equal(f.ageStage(now - 10 * 60000, now), 'fersk');
  assert.equal(f.ageStage(now - 45 * 60000, now), 'halv');
  assert.equal(f.ageStage(now - 3 * 3600000, now), 'omriss');
  assert.equal(f.ageStage(now - 25 * 3600000, now), 'skjult');
});

test('fartstrinn', () => {
  assert.deepEqual([1, 3, 5, 8, 12].map(f.speedStep), [1, 2, 3, 4, 5]);
});

test('tid i norsk tid', () => {
  assert.equal(f.clock(Date.UTC(2026, 10, 28, 17, 30)), '18:30');
});
