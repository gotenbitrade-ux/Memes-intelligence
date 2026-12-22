import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTracker } from '../src/tracker.js';
import { openDb } from '../src/db.js';
import { config } from '../src/config.js';

const cfg = { ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } };
const base = { volume5mUsd: 15000, liquidityUsd: 30000, priceChange5m: 5, marketCapUsd: 80000 };
const LIVE = { ...base, buys5m: 120, sells5m: 40 };
const CAND = { ...base, buys5m: 40, sells5m: 10, volume5mUsd: 4000 };
const OFF = { ...base, buys5m: 90, sells5m: 120 };
const make = () => {
  const t = createTracker(cfg);
  t.onMigration({ mint: 'Gpump' }, Date.now());
  return t;
};
const n = (t) => t.metrics(t.coins.get('Gpump')).liveCount;

test('dihitung hanya saat masuk kolom, bukan tiap cek', () => {
  const t = make();
  t.onSnapshot('Gpump', OFF); assert.equal(n(t), 0);
  t.onSnapshot('Gpump', LIVE); assert.equal(n(t), 1);
  t.onSnapshot('Gpump', LIVE); t.onSnapshot('Gpump', CAND); assert.equal(n(t), 1); // ganti level = masih di kolom
  t.setAiVerdict('Gpump', 'tolak'); assert.equal(n(t), 1);
  t.onSnapshot('Gpump', OFF); assert.equal(n(t), 1);
  t.onSnapshot('Gpump', LIVE); assert.equal(n(t), 2);
  t.onSnapshot('Gpump', OFF); t.onSnapshot('Gpump', CAND); assert.equal(n(t), 3);
});

test('hitungan bertahan setelah restart, dan restart tidak dihitung masuk lagi', () => {
  const store = openDb(join(mkdtempSync(join(tmpdir(), 'live-')), 'm.db'));
  const t = make();
  t.onSnapshot('Gpump', LIVE); t.onSnapshot('Gpump', OFF); t.onSnapshot('Gpump', LIVE);
  store.saveCoin(t.metrics(t.coins.get('Gpump')));
  const row = store.loadActive(0)[0];
  assert.equal(row.live_count, 2);
  const t2 = createTracker(cfg);
  t2.restore(row);
  t2.onSnapshot('Gpump', LIVE); assert.equal(n(t2), 2);
  t2.onSnapshot('Gpump', OFF); t2.onSnapshot('Gpump', LIVE); assert.equal(n(t2), 3);
});

test('koin lama tanpa hitungan dianggap pernah masuk 1 kali', () => {
  const t = createTracker(cfg);
  t.restore({ mint: 'Gpump', created_at: Date.now(), signal_at: Date.now(), status: 'watching', live_count: null });
  assert.equal(n(t), 1);
  t.onSnapshot('Gpump', LIVE); assert.equal(n(t), 2);
});
