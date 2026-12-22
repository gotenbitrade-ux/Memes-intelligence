import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLivePrice } from '../src/live-price.js';

test('harga langsung: panggilan berdekatan memakai satu permintaan, lalu diperbarui', async () => {
  let n = 0;
  const live = createLivePrice({ ttlMs: 4000, fetchSnaps: async () => ({ snapshots: new Map([['M', { marketCapUsd: 1000 * ++n, priceChange5m: 5 }]]) }) });
  assert.equal((await live('M', 0)).mcap, 1000);
  assert.equal((await live('M', 3000)).mcap, 1000);
  assert.equal((await live('M', 5000)).mcap, 2000);
  assert.equal(n, 2);
});

test('harga langsung: DexScreener gagal atau koin kosong = null, bukan error', async () => {
  assert.equal(await createLivePrice({ fetchSnaps: async () => { throw new Error('x'); } })('M'), null);
  assert.equal(await createLivePrice({ fetchSnaps: async () => ({ snapshots: new Map() }) })('M'), null);
});
