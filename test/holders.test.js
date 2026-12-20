import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b58encode, parsePool, checkHolders, judgeHolders } from '../src/holders.js';
import { createTracker } from '../src/tracker.js';
import { config } from '../src/config.js';

test('base58 & baca akun pool PumpSwap', () => {
  assert.equal(b58encode(new Uint8Array(32)), '1'.repeat(32));
  const buf = Buffer.alloc(300);
  buf.fill(1, 43, 75); buf.fill(2, 139, 171); buf.fill(3, 211, 243);
  const p = parsePool(buf.toString('base64'));
  assert.equal(p.baseMint, b58encode(Buffer.alloc(32, 1)));
  assert.equal(p.coinCreator, b58encode(Buffer.alloc(32, 3)));
});

function fakeRpc({ holders, devAmount = 0, funders = {}, slots = {} }) {
  const pool = Buffer.alloc(300);
  const mintBytes = Buffer.alloc(32, 9); const poolTa = Buffer.alloc(32, 8); const dev = Buffer.alloc(32, 7);
  mintBytes.copy(pool, 43); poolTa.copy(pool, 139); dev.copy(pool, 211);
  const MINT = b58encode(mintBytes), POOLTA = b58encode(poolTa), DEV = b58encode(dev);
  const rpc = async (method, params) => {
    switch (method) {
      case 'getTokenSupply': return { value: { uiAmount: 1000 } };
      case 'getAccountInfo': return { value: { data: [pool.toString('base64')] } };
      case 'getTokenLargestAccounts': return { value: [{ address: POOLTA, uiAmount: 500 }, ...holders.map((h) => ({ address: 'ta_' + h.owner, uiAmount: h.amt }))] };
      case 'getMultipleAccounts': return { value: params[0].map((a) => ({ data: { parsed: { info: { owner: a.slice(3) } } } })) };
      case 'getTokenAccountsByOwner': return { value: [{ account: { data: { parsed: { info: { tokenAmount: { uiAmount: devAmount } } } } } }] };
      case 'getSignaturesForAddress': {
        const a = params[0];
        if (a.startsWith('ta_')) return [{ slot: slots[a.slice(3)] ?? Math.random() }];
        return [{ signature: 'sig_' + a, blockTime: 1 }];
      }
      case 'getTransaction': {
        const owner = params[0].slice(4);
        return { transaction: { message: { instructions: [{ program: 'system', parsed: { info: { source: funders[owner] || 'f_' + owner, destination: owner } } }], accountKeys: [] } }, meta: {} };
      }
    }
  };
  return { rpc, MINT, DEV };
}

test('cek holder: pool tidak dihitung, bundle & cluster terdeteksi', async () => {
  const holders = Array.from({ length: 10 }, (_, i) => ({ owner: 'w' + i, amt: 20 }));
  const { rpc, MINT, DEV } = fakeRpc({ holders, devAmount: 150, funders: { w0: 'X', w1: 'X', w2: 'X' }, slots: { w3: 5, w4: 5, w5: 5, w6: 5 } });
  const h = await checkHolders(MINT, 'POOL', { rpc, now: 1 });
  assert.equal(h.top10Pct, 20); // 10 x 2%, pool 50% tidak dihitung
  assert.equal(h.devPct, 15);
  assert.equal(h.dev, DEV);
  assert.equal(h.clusterSize, 3);
  assert.equal(h.bundleSize, 4);
  const bad = judgeHolders(h, config.holders);
  assert.ok(bad.some((b) => b.includes('dev')));
  assert.ok(bad.some((b) => b.includes('bundle')));
  assert.ok(bad.some((b) => b.includes('sama')));
});

test('sinyal ditahan sampai holder dicek, lalu dibatalkan kalau holder jelek', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0 });
  const snap = { buys5m: 120, sells5m: 30, volume5mUsd: 15000, liquidityUsd: 30000, priceChange5m: 5, marketCapUsd: 80000 };
  t.onMigration({ mint: 'Hpump' }, 0);
  t.onSnapshot('Hpump', snap, 1);
  const c = t.coins.get('Hpump');
  assert.equal(c.status, 'watching');
  assert.ok(c.needHolderCheck);
  assert.ok(c.flags.includes('checking'));
  c.holders = { at: 2, top10Pct: 15, maxHolderPct: 3, devPct: 0, bundleSize: 1, clusterSize: 1, devFunded: 0, freshWallets: 1 };
  t.onSnapshot('Hpump', snap, 3);
  assert.equal(c.status, 'strong');
  c.holders = { ...c.holders, top10Pct: 60 };
  t.onSnapshot('Hpump', snap, 4);
  assert.equal(c.status, 'watching');
  assert.ok(c.flags.includes('holders'));
});

test('holder gagal dicek (mode longgar) = sinyal jalan dengan tanda peringatan', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0 });
  const snap = { buys5m: 120, sells5m: 30, volume5mUsd: 15000, liquidityUsd: 30000, priceChange5m: 5, marketCapUsd: 80000 };
  t.onMigration({ mint: 'Upump' }, 0);
  const c = t.coins.get('Upump');
  c.holders = { at: 1, unchecked: true };
  t.onSnapshot('Upump', snap, 2);
  assert.equal(c.status, 'strong');
  assert.ok(c.flags.includes('nocheck'));
});

test('skor -> label: holder sehat + ramai = KUAT, tanpa cek holder maksimal SEDANG', async () => {
  const { scoreCoin } = await import('../src/score.js');
  const s = { buys5m: 150, sells5m: 30, volume5mUsd: 15000, liquidityUsd: 60000, priceChange5m: 8 };
  const good = { top10Pct: 12, bundleSize: 1, clusterSize: 1, devPct: 0, freshWallets: 1 };
  assert.equal(scoreCoin(s, { level: 'strong', holders: good }).tier, 'kuat');
  assert.equal(scoreCoin(s, { level: 'strong', holders: { unchecked: true } }).tier, 'sedang');
  const weak = { buys5m: 35, sells5m: 25, volume5mUsd: 1600, liquidityUsd: 12000, priceChange5m: 30 };
  assert.equal(scoreCoin(weak, { level: 'candidate', holders: { top10Pct: 28, bundleSize: 2, clusterSize: 2, devPct: 4, freshWallets: 5 } }).tier, 'lemah');
});

test('skor v2: FROGBOY (tag LEMAH lalu naik 5x) sekarang KUAT, SI (harga 5m turun, gagal) jadi LEMAH', async () => {
  const { scoreCoin } = await import('../src/score.js');
  const frog = { buys5m: 435, sells5m: 304, volume5mUsd: 30230, volume1hUsd: 202715, liquidityUsd: 20896, priceChange5m: 29.49 };
  const r = scoreCoin(frog, { level: 'strong', holders: { top10Pct: 23.3, devPct: 0.4, bundleSize: 1, clusterSize: 1, freshWallets: 0 } });
  assert.equal(r.tier, 'kuat');
  const si = { buys5m: 613, sells5m: 338, volume5mUsd: 23897, volume1hUsd: 415492, liquidityUsd: 23959, priceChange5m: -1.06 };
  assert.equal(scoreCoin(si, { level: 'strong', holders: { top10Pct: 19.6, devPct: 0, bundleSize: 1, clusterSize: 1, freshWallets: 1 } }).tier, 'lemah');
});
