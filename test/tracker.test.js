import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTracker } from '../src/tracker.js';
import { fetchSnapshots, toSnapshot } from '../src/dexscreener.js';

const cfg = {
  windowMs: 5 * 60_000, keepWatchingMs: 60 * 60_000,
  minBuysDrop: 20, candidateBuys: 50, strongBuys: 100,
  minBuyRatio: 0.55, minVolume5mUsd: 1000,
};

function withSnap(snap) {
  const t = createTracker(cfg);
  t.onNewToken({ mint: 'M', name: 'Test', symbol: 'TST', traderPublicKey: 'DEV', txType: 'create', solAmount: 1 }, 0);
  if (snap) t.onSnapshot('M', { buys5m: 0, sells5m: 0, volume5mUsd: 0, ...snap });
  return t;
}

test('masih watching sebelum 5 menit', () => {
  assert.equal(withSnap({ buys5m: 150, sells5m: 20, volume5mUsd: 9000 }).tick(4 * 60_000).changed.length, 0);
});

test('150 beli = kandidat kuat', () => {
  const { changed } = withSnap({ buys5m: 150, sells5m: 20, volume5mUsd: 9000 }).tick(5 * 60_000);
  assert.equal(changed[0].status, 'strong');
  assert.equal(changed[0].first.buys5m, 150);
});

test('60 beli = kandidat', () => {
  assert.equal(withSnap({ buys5m: 60, sells5m: 10, volume5mUsd: 3000 }).tick(5 * 60_000).changed[0].status, 'candidate');
});

test('sepi dibuang', () => {
  const t = withSnap({ buys5m: 5, sells5m: 1, volume5mUsd: 50 });
  assert.equal(t.tick(5 * 60_000).changed[0].status, 'dropped');
  assert.equal(t.coins.size, 0);
});

test('belum terindeks DexScreener = dibuang', () => {
  assert.equal(withSnap(null).tick(5 * 60_000).changed[0].status, 'dropped');
});

test('banyak jual = tidak lolos', () => {
  assert.equal(withSnap({ buys5m: 120, sells5m: 200, volume5mUsd: 9000 }).tick(5 * 60_000).changed[0].status, 'dropped');
});

test('volume kecil = tidak lolos (transaksi debu)', () => {
  assert.equal(withSnap({ buys5m: 120, sells5m: 10, volume5mUsd: 200 }).tick(5 * 60_000).changed[0].status, 'dropped');
});

test('puncak beli sebelumnya dihitung', () => {
  const t = withSnap({ buys5m: 110, sells5m: 10, volume5mUsd: 5000 });
  t.onSnapshot('M', { buys5m: 90, sells5m: 10, volume5mUsd: 4000 });
  assert.equal(t.tick(5 * 60_000).changed[0].status, 'strong');
});

test('kandidat dilepas setelah 1 jam', () => {
  const t = withSnap({ buys5m: 150, sells5m: 20, volume5mUsd: 9000 });
  t.tick(5 * 60_000);
  assert.equal(t.tick(61 * 60_000).changed[0].status, 'expired');
  assert.equal(t.coins.size, 0);
});

test('koin lulus ikut dipantau', () => {
  const t = createTracker(cfg);
  t.onMigration({ mint: 'G' });
  assert.equal(t.metrics(t.coins.get('G')).graduated, true);
});

test('DexScreener: dipecah 30 per panggilan & pilih pair teramai', async () => {
  const mints = Array.from({ length: 65 }, (_, i) => 'm' + i);
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const list = url.split('/').pop().split(',');
    const pairs = list.flatMap((m) => [
      { baseToken: { address: m, symbol: 'X' }, dexId: 'pumpfun', txns: { m5: { buys: 1, sells: 0 }, h1: { buys: 1, sells: 0 } } },
      { baseToken: { address: m, symbol: 'X' }, dexId: 'pumpswap', txns: { m5: { buys: 70, sells: 5 }, h1: { buys: 300, sells: 50 } }, volume: { m5: 4000 } },
    ]);
    return { ok: true, status: 200, json: async () => pairs };
  };
  const { snapshots, requests } = await fetchSnapshots(mints, { fetchImpl, gapMs: 0 });
  assert.equal(requests, 3);
  assert.equal(urls[0].split('/').pop().split(',').length, 30);
  assert.equal(snapshots.size, 65);
  assert.equal(snapshots.get('m0').dexId, 'pumpswap');
  assert.equal(snapshots.get('m0').buys5m, 70);
});

test('toSnapshot tahan data kosong', () => {
  const s = toSnapshot({ baseToken: {} });
  assert.equal(s.buys5m, 0);
  assert.equal(s.priceChange5m, null);
});

test('ATH market cap selama dipantau', () => {
  const t = withSnap({ buys5m: 150, sells5m: 20, volume5mUsd: 9000, marketCapUsd: 20000 });
  t.onSnapshot('M', { buys5m: 150, sells5m: 20, volume5mUsd: 9000, marketCapUsd: 55000 }, 1000);
  t.onSnapshot('M', { buys5m: 150, sells5m: 20, volume5mUsd: 9000, marketCapUsd: 30000 }, 2000);
  const m = t.metrics(t.coins.get('M'));
  assert.equal(m.peakMarketCapUsd, 55000);
  assert.equal(m.peakMarketCapAt, 1000);
  assert.equal(m.marketCapUsd, 30000);
});
