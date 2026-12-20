import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTracker } from '../src/tracker.js';
import { fetchSnapshots, toSnapshot } from '../src/dexscreener.js';
import { config } from '../src/config.js';

const base = { buys5m: 0, sells5m: 0, volume5mUsd: 0, liquidityUsd: 30000, priceChange5m: 5, marketCapUsd: 80000 };
function grad(snap, now = 1000) {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  t.onMigration({ mint: 'Gpump', txType: 'migrate', pool: 'pump-amm' }, 0);
  if (snap) t.onSnapshot('Gpump', { ...base, ...snap }, now);
  return t;
}
const status = (t) => t.coins.get('Gpump').status;

test('koin lulus mulai dipantau tanpa sinyal', () => {
  assert.equal(status(grad(null)), 'watching');
});

test('ramai + transaksi wajar = kandidat kuat', () => {
  const t = grad({ buys5m: 120, sells5m: 40, volume5mUsd: 15000 });
  assert.equal(status(t), 'strong');
  assert.equal(t.coins.get('Gpump').signalMcap, 80000);
});

test('cukup ramai = kandidat', () => {
  assert.equal(status(grad({ buys5m: 40, sells5m: 10, volume5mUsd: 4000 })), 'candidate');
});

test('ribuan transaksi receh = bot, tidak bersinyal', () => {
  // 3000 trx, volume $4.6K -> rata-rata ~$1.5
  const t = grad({ buys5m: 2500, sells5m: 500, volume5mUsd: 4600 });
  assert.equal(status(t), 'watching');
  assert.ok(t.coins.get('Gpump').flags.includes('bot'));
});

test('jual menang = tidak bersinyal + tanda waspada', () => {
  const t = grad({ buys5m: 90, sells5m: 120, volume5mUsd: 20000 });
  assert.equal(status(t), 'watching');
  assert.ok(t.coins.get('Gpump').flags.includes('sell'));
});

test('harga turun = tidak bersinyal', () => {
  const t = grad({ buys5m: 120, sells5m: 40, volume5mUsd: 15000, priceChange5m: -25 });
  assert.equal(status(t), 'watching');
  assert.ok(t.coins.get('Gpump').flags.includes('dump'));
});

test('likuiditas tipis = tidak bersinyal', () => {
  assert.equal(status(grad({ buys5m: 120, sells5m: 40, volume5mUsd: 15000, liquidityUsd: 3000 })), 'watching');
});

test('sinyal pertama tetap tercatat walau status turun', () => {
  const t = grad({ buys5m: 120, sells5m: 40, volume5mUsd: 15000 }, 1000);
  t.onSnapshot('Gpump', { ...base, buys5m: 5, sells5m: 30, volume5mUsd: 2000, marketCapUsd: 50000 }, 2000);
  const m = t.metrics(t.coins.get('Gpump'));
  assert.equal(m.status, 'watching');
  assert.equal(m.signalLevel, 'strong');
  assert.equal(m.signalAt, 1000);
  assert.equal(m.peakMarketCapUsd, 80000);
});

test('kandidat naik jadi kuat dicatat sebagai kuat', () => {
  const t = grad({ buys5m: 40, sells5m: 10, volume5mUsd: 4000 }, 1000);
  t.onSnapshot('Gpump', { ...base, buys5m: 120, sells5m: 30, volume5mUsd: 15000 }, 2000);
  assert.equal(t.metrics(t.coins.get('Gpump')).signalLevel, 'strong');
  assert.equal(t.metrics(t.coins.get('Gpump')).signalAt, 1000);
});

test('dilepas setelah 24 jam sepi', () => {
  const t = grad({ buys5m: 5, sells5m: 1, volume5mUsd: 400 });
  assert.equal(t.expire(23 * 3600e3).length, 0);
  assert.equal(t.expire(24 * 3600e3)[0].status, 'expired');
  assert.equal(t.coins.size, 0);
});

test('pulih dari database setelah restart', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  t.restore({ mint: 'Rpump', name: 'Re', symbol: 'RE', created_at: 5, signal_at: 9, signal_level: 'strong', signal_market_cap_usd: 1000, peak_market_cap_usd: 3000, peak_market_cap_at: 10 });
  const m = t.metrics(t.coins.get('Rpump'));
  assert.equal(m.signalLevel, 'strong');
  assert.equal(m.peakMarketCapUsd, 3000);
  assert.equal(m.graduatedAt, 5);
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
});

test('toSnapshot tahan data kosong', () => {
  const s = toSnapshot({ baseToken: {} });
  assert.equal(s.buys5m, 0);
  assert.equal(s.priceChange5m, null);
});

test('saham xStock & koin non-pump.fun tidak dipantau', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  assert.equal(t.onMigration({ mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh' }, 0), null);
  t.onMigration({ mint: 'SAHAMpump' }, 0);
  t.onSnapshot('SAHAMpump', { ...base, name: 'NVIDIA xStock', symbol: 'NVDAx' }, 1);
  assert.equal(t.coins.size, 0);
});

test('koin yang ditandai bot dikeluarkan & tidak bisa masuk lagi', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  t.onMigration({ mint: 'BOTpump' }, 0);
  t.block('BOTpump');
  assert.equal(t.coins.size, 0);
  assert.equal(t.onMigration({ mint: 'BOTpump' }, 1), null);
  assert.equal(t.onDiscover({ mint: 'BOTpump' }, 2), null);
});

test('koin baru lulus < 15 menit & harga sudah terbang tidak bersinyal', () => {
  const t = createTracker({ ...config, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  const M = 60000;
  t.onMigration({ mint: 'FRpump' }, 0);
  t.onSnapshot('FRpump', { ...base, buys5m: 500, sells5m: 300, volume5mUsd: 30000, priceChange5m: 20 }, 6 * M);
  assert.equal(t.coins.get('FRpump').status, 'watching');
  assert.ok(t.coins.get('FRpump').flags.includes('fresh'));
  t.onSnapshot('FRpump', { ...base, buys5m: 500, sells5m: 300, volume5mUsd: 30000, priceChange5m: 52 }, 30 * M);
  assert.ok(t.coins.get('FRpump').flags.includes('late'));
  assert.equal(t.coins.get('FRpump').status, 'watching');
  t.onSnapshot('FRpump', { ...base, buys5m: 500, sells5m: 300, volume5mUsd: 30000, priceChange5m: 15 }, 31 * M);
  assert.equal(t.coins.get('FRpump').status, 'strong');
});

test('koin MC/likuiditas kecil (baru lulus dipompa) tidak bersinyal', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, holders: { enabled: false } });
  t.onMigration({ mint: 'SMpump' }, 0);
  t.onSnapshot('SMpump', { ...base, buys5m: 300, sells5m: 100, volume5mUsd: 14000, liquidityUsd: 9000, marketCapUsd: 28000, priceChange5m: 5 }, 1);
  assert.equal(t.coins.get('SMpump').status, 'watching');
  assert.ok(t.coins.get('SMpump').flags.includes('small'));
  t.onSnapshot('SMpump', { ...base, buys5m: 300, sells5m: 100, volume5mUsd: 14000, liquidityUsd: 30000, marketCapUsd: 90000, priceChange5m: 5 }, 2);
  assert.equal(t.coins.get('SMpump').status, 'strong');
});

test('honeypot: banyak beli, nyaris tidak ada jual = ditandai & tidak bersinyal', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  t.onMigration({ mint: 'HPpump' }, 0);
  const c = t.onSnapshot('HPpump', { ...base, buys5m: 300, sells5m: 2, volume5mUsd: 14000, buys24h: 2035, txns24h: 2048, priceChange5m: 5 }, 1);
  assert.ok(c.honeypot);
  assert.equal(c.status, 'watching');
  assert.ok(c.flags.includes('honeypot'));
});
