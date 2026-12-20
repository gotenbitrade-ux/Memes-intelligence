import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePools, discoverTrending } from '../src/discover.js';
import { createTracker } from '../src/tracker.js';
import { config } from '../src/config.js';

const pool = (mint, dex = 'pumpswap', created = '2026-12-18T10:00:00Z') => ({
  attributes: { address: 'P' + mint, name: `${mint} / SOL`, pool_created_at: created },
  relationships: { base_token: { data: { id: 'solana_' + mint } }, dex: { data: { id: dex } } },
});

test('GeckoTerminal: ambil mint PumpSwap saja, buang DEX lain & SOL', () => {
  const out = parsePools({ data: [pool('AAApump'), pool('BBB', 'raydium'), pool('CCCnotpumpfun'), pool('So11111111111111111111111111111111111111112')] });
  assert.deepEqual(out.map((c) => c.mint), ['AAApump']);
  assert.equal(out[0].name, 'AAApump');
  assert.equal(out[0].graduatedAt, Date.parse('2026-12-18T10:00:00Z'));
});

test('GeckoTerminal: gabung tanpa dobel, tahan error', async () => {
  let n = 0;
  const fetchImpl = async () => {
    n++;
    if (n === 2) return { ok: false, status: 429 };
    return { ok: true, json: async () => ({ data: [pool('Xpump'), pool('Ypump')] }) };
  };
  const r = await discoverTrending({ fetchImpl, pages: 1, gapMs: 0 });
  assert.equal(r.coins.length, 2);
  assert.equal(r.errors, 1);
});

test('koin lama (lulus > 24 jam) tidak dipantau walau trending', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  const H = 3600e3;
  assert.equal(t.onDiscover({ mint: 'OLDpump', graduatedAt: 0 }, 48 * H), null);
  assert.equal(t.onDiscover({ mint: 'NOAGEpump' }, 48 * H), null);
  assert.ok(t.onDiscover({ mint: 'NEWpump', graduatedAt: 40 * H }, 48 * H));
  assert.equal(t.coins.get('NEWpump').source, 'trending');
  // tetap dilepas 24 jam setelah lulus walau masih ramai
  t.onSnapshot('NEWpump', { buys5m: 50, sells5m: 10, volume5mUsd: 4000, liquidityUsd: 30000, priceChange5m: 2 }, 60 * H);
  assert.equal(t.expire(64 * H).length, 1);
});

test('kabar lulus palsu: DexScreener bilang pool sudah tua = dilepas', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  const H = 3600e3;
  t.onMigration({ mint: 'TUApump' }, 100 * H);
  assert.equal(t.onSnapshot('TUApump', { buys5m: 50, sells5m: 1, volume5mUsd: 9000, liquidityUsd: 30000, dexId: 'pumpswap', pairCreatedAt: 10 * H }, 100 * H), null);
  assert.equal(t.coins.size, 0);
});

test('harga 5 menit datar tetap boleh bersinyal', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  t.onMigration({ mint: 'Fpump' }, 0);
  t.onSnapshot('Fpump', { buys5m: 50, sells5m: 10, volume5mUsd: 4000, liquidityUsd: 30000, priceChange5m: -1 }, 1);
  assert.equal(t.coins.get('Fpump').status, 'candidate');
});

test('tren 1 jam kuat = kandidat walau 5 menit sepi', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  t.onMigration({ mint: 'Mpump' }, 0);
  t.onSnapshot('Mpump', { buys5m: 12, sells5m: 8, volume5mUsd: 900, buys1h: 600, sells1h: 300, volume1hUsd: 60000, liquidityUsd: 40000, priceChange5m: 1, priceChange1h: 35 }, 1);
  const c = t.coins.get('Mpump');
  assert.equal(c.status, 'candidate');
  assert.ok(c.flags.includes('trend1h'));
});

test('tren 1 jam tapi harga sejam turun = tidak bersinyal', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0, holders: { enabled: false } });
  t.onMigration({ mint: 'Dpump' }, 0);
  t.onSnapshot('Dpump', { buys5m: 12, sells5m: 8, volume5mUsd: 900, buys1h: 600, sells1h: 300, volume1hUsd: 60000, liquidityUsd: 40000, priceChange5m: 1, priceChange1h: -10 }, 1);
  assert.equal(t.coins.get('Dpump').status, 'watching');
});
