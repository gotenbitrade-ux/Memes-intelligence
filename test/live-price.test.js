import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLivePrice } from '../src/live-price.js';
import { toSnapshot } from '../src/dexscreener.js';
import { b58encode, PUMPSWAP_PROGRAM, virtualQuoteReserves } from '../src/pool.js';

const mintB = Buffer.alloc(32, 9); const MINT = b58encode(mintB);
const acc = Buffer.alloc(300); mintB.copy(acc, 43); acc.fill(4, 139, 171); acc.fill(5, 171, 203);
const dexSnap = (o = {}) => ({ dexId: 'pumpswap', pairAddress: 'POOL', quoteUsd: 100, priceUsd: 0.0001, marketCapUsd: 100000, priceChange5m: 0, rugged: false, ...o });

function withVirtual(v) {
  const b = Buffer.from(acc);
  const u = BigInt.asUintN(128, v);
  b.writeBigUInt64LE(u & (2n ** 64n - 1n), 245); b.writeBigUInt64LE(u >> 64n, 253);
  return b.toString('base64');
}

// 1.000.000 token & 100 SOL @ $100 = $0,01 per token
function setup({ snap = dexSnap({ priceUsd: 0.01, marketCapUsd: 100000 }), base = '1000000', quote = '100', owner = PUMPSWAP_PROGRAM, fail = false, virtual = 0n } = {}) {
  const pool = withVirtual(virtual);
  const st = { now: 0, dex: 0, rpc: 0, base, quote, fail };
  const live = createLivePrice({
    clock: () => st.now,
    chainTimeoutMs: 50,
    fetchSnaps: async () => { st.dex++; return { snapshots: new Map(snap ? [[MINT, snap]] : []) }; },
    rpc: async (m) => {
      st.rpc++;
      if (st.fail === 'hang') return new Promise(() => {});
      if (st.fail) throw new Error('x');
      if (m === 'getAccountInfo') return { value: { owner, data: [pool, 'base64'] } };
      return { value: [...[st.base, st.quote].map((v, i) => ({ data: { parsed: { info: { tokenAmount: { uiAmountString: v, decimals: i ? 9 : 6 } } } } })), { data: [pool, 'base64'] }] };
    },
  });
  return { live, st };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < Math.abs(b) * 1e-9 + 1e-9, `${a} != ${b}`);

test('harga langsung: dihitung dari isi vault, MC dan persen 5m ikut bergeser', async () => {
  const { live, st } = setup();
  const a = await live(MINT);
  assert.equal(a.src, 'chain'); near(a.price, 0.01); near(a.mcap, 100000);
  st.now = 5000; st.quote = '80'; // harga turun 20%, DexScreener belum tahu
  const b = await live(MINT);
  near(b.price, 0.008); near(b.mcap, 80000); near(b.pc5m, -20);
  assert.equal(st.dex, 1);
});

test('harga langsung: panel hemat panggilan, tombol Beli/Jual selalu baca ulang', async () => {
  const { live, st } = setup();
  await live(MINT); const n = st.rpc;
  st.now = 1000; await live(MINT);
  assert.equal(st.rpc, n);
  st.quote = '120';
  near((await live(MINT, { fresh: true })).price, 0.012);
});

test('harga langsung: virtual_quote_reserves ikut dihitung, termasuk yang negatif', async () => {
  for (const v of [0n, 1n, -1n, 17580000000n, -2500000000n, 2n ** 70n]) assert.equal(virtualQuoteReserves(withVirtual(v)), v);
  assert.equal(virtualQuoteReserves(Buffer.alloc(243).toString('base64')), 0n);
  near((await setup({ virtual: 20n * 10n ** 9n }).live(MINT)).price, 0.012); // 100 + 20 SOL
  near((await setup({ virtual: -10n * 10n ** 9n }).live(MINT)).price, 0.009); // 100 - 10 SOL
});

test('harga langsung: RPC gagal, macet, atau pool lain = pakai DexScreener', async () => {
  for (const o of [{ fail: true }, { fail: 'hang' }, { owner: 'lain' }, { base: '0' }, { snap: dexSnap({ dexId: 'raydium' }) }, { snap: dexSnap({ quoteUsd: 0 }) }]) {
    const { live } = setup(o);
    assert.equal((await live(MINT)).src, 'dex');
  }
  assert.equal(await setup({ snap: null }).live(MINT), null);
});

test('harga langsung: likuiditas dicabut = nilai nol walau rasio vault masih sama', async () => {
  const { live } = setup({ base: '1000', quote: '0.1' });
  const p = await live(MINT);
  assert.ok(p.mcap <= 1.0001 && p.price < 1e-6);
});

test('daftar: banyak koin dalam satu panggilan, koin yang gagal tetap dapat harga DexScreener', async () => {
  const ms = [11, 12, 13].map((n) => b58encode(Buffer.alloc(32, n)));
  const pool = (n) => { const b = Buffer.alloc(300); Buffer.alloc(32, n).copy(b, 43); b.fill(n + 40, 139, 171); b.fill(n + 80, 171, 203); return b.toString('base64'); };
  let now = 0, dex = 0; const calls = []; let quote = '100';
  const live = createLivePrice({
    clock: () => now, chainTimeoutMs: 50,
    fetchSnaps: async (l) => { dex++; return { snapshots: new Map(l.filter((m) => ms.includes(m)).map((m) => [m, dexSnap({ pairAddress: 'P' + ms.indexOf(m), priceUsd: 0.01 })])) }; },
    rpc: async (m, [keys, o]) => {
      calls.push(m);
      if (o.encoding === 'base64') return { value: keys.map((k) => ({ owner: k === 'P2' ? 'lain' : PUMPSWAP_PROGRAM, data: [pool(11 + Number(k[1])), 'base64'] })) };
      return { value: keys.map((k, i) => (i % 3 === 2 ? { data: [pool(11), 'base64'] } : { data: { parsed: { info: { tokenAmount: { uiAmountString: i % 3 ? quote : '1000000', decimals: i % 3 ? 9 : 6 } } } } })) };
    },
  });
  let r = await live.many([...ms, 'tidakada']);
  assert.equal(dex, 1); assert.deepEqual(calls, ['getMultipleAccounts', 'getMultipleAccounts']);
  assert.equal(r.get(ms[0]).src, 'chain'); assert.equal(r.get(ms[2]).src, 'dex'); assert.equal(r.get('tidakada'), null);
  await live.many(ms); assert.equal(calls.length, 2); // masih segar
  now = 5000; quote = '141.4';
  r = await live.many(ms);
  near(r.get(ms[1]).mcap, 141400); assert.equal(dex, 1);
  near((await live(ms[1])).mcap, 141400); // panel dan daftar memakai angka yang sama
});

test('snapshot DexScreener menghitung harga SOL dari priceUsd / priceNative', () => {
  near(toSnapshot({ priceUsd: '0.02', priceNative: '0.0001' }).quoteUsd, 200);
  assert.equal(toSnapshot({ priceUsd: '0.02' }).quoteUsd, 0);
});
