import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { burnedPct, createBurns, devBurnInTx, INCINERATOR } from '../src/burns.js';
import { judgeHolders } from '../src/holders.js';
import { coinPayload } from '../src/haiku.js';
import { scoreCoin } from '../src/score.js';
import { config } from '../src/config.js';

const burnTx = (sig, amount, { authority = 'DEV', mint = 'M', err = null, inner = false } = {}) => {
  const i = { program: 'spl-token', parsed: { type: 'burnChecked', info: { mint, authority, tokenAmount: { amount: String(amount * 1e6) } } } };
  return { blockTime: 100, transaction: { signatures: [sig], message: { instructions: inner ? [] : [i], accountKeys: [{ pubkey: 'DEV', signer: true }] } }, meta: { err, innerInstructions: inner ? [{ instructions: [i] }] : [] } };
};

test('persen dibakar dari suplai', () => {
  assert.equal(burnedPct(980.8e6), 1.92);
  assert.equal(burnedPct(1e9), 0);
  assert.equal(burnedPct(1e9, 5), 5);
  assert.equal(burnedPct(2e9), null);
  assert.equal(burnedPct(0), null);
});

test('hanya bakaran dev di koin ini yang dihitung', () => {
  assert.equal(devBurnInTx(burnTx('a', 5), 'M', 'DEV'), 5e6);
  assert.equal(devBurnInTx(burnTx('a', 5, { inner: true }), 'M', 'DEV'), 5e6);
  assert.equal(devBurnInTx(burnTx('a', 5, { authority: 'LAIN' }), 'M', 'DEV'), 0);
  assert.equal(devBurnInTx(burnTx('a', 5, { mint: 'X' }), 'M', 'DEV'), 0);
  assert.equal(devBurnInTx(burnTx('a', 5, { err: {} }), 'M', 'DEV'), 0);
  const bal = (n) => [{ mint: 'M', owner: INCINERATOR, uiTokenAmount: { amount: String(n) } }];
  const send = (signer) => ({ transaction: { message: { instructions: [], accountKeys: [{ pubkey: 'DEV', signer }] } }, meta: { preTokenBalances: bal(1), postTokenBalances: bal(8) } });
  assert.equal(devBurnInTx(send(true), 'M', 'DEV'), 7);
  assert.equal(devBurnInTx(send(false), 'M', 'DEV'), 0);
});

test('dibaca ulang tidak dihitung dobel, bakaran baru ditambahkan', async () => {
  const b = createBurns(new DatabaseSync(':memory:'));
  const txs = [burnTx('s1', 10e6)];
  const rpc = async () => ({ data: [...txs] });
  assert.deepEqual(await b.read(rpc, 'M', 'DEV'), { devBurnedPct: 1, devBurns: 1, devBurnAt: 100000 });
  assert.equal((await b.read(rpc, 'M', 'DEV')).devBurns, 1);
  txs.unshift(burnTx('s2', 5e6));
  assert.equal((await b.read(rpc, 'M', 'DEV')).devBurnedPct, 1.5);
});

test('pembakaran tidak mengubah saringan dan skor detektor', () => {
  const h = { poolOk: true, holdersChecked: 10, fundersKnown: 10, slotsKnown: 10, agesKnown: 10, top10Pct: 20, maxHolderPct: 3, devPct: 0, bundleSize: 1, clusterSize: 1, devFunded: 0, freshWallets: 0, lpStatus: 'aman' };
  const b = { ...h, burnedPct: 5, devBurnedPct: 3, devBurns: 18 };
  assert.deepEqual(judgeHolders(h, config.holders), judgeHolders(b, config.holders));
  const s = { buys5m: 100, sells5m: 50, volume5mUsd: 9000, volume1hUsd: 50000, liquidityUsd: 30000, priceChange5m: 8 };
  assert.deepEqual(scoreCoin(s, { level: 'strong', holders: h, ageMin: 20 }), scoreCoin(s, { level: 'strong', holders: b, ageMin: 20 }));
});

test('Haiku menerima fakta pembakaran, dan tuduhan "dev jual semua" hanya hilang kalau dev terbukti membakar', () => {
  const base = { mint: 'M', graduatedAt: Date.now() - 20 * 60000, scoreWhy: ['+5 likuiditas', '0 dev 0% di koin < 1 jam (pembuat sudah jual semua)'] };
  const h = { devPct: 0, top10Pct: 20, maxHolderPct: 3, burnedPct: 5.57 };
  const yes = coinPayload({ ...base, holders: { ...h, devBurnedPct: 3.07, devBurns: 18 } });
  assert.equal(yes.holder.suplai_dibakar_pct, 5.57);
  assert.equal(yes.holder.dev_membakar_pct, 3.07);
  assert.equal(yes.holder.dev_kali_membakar, 18);
  assert.ok(!/sudah (menjual|jual) semua/.test(JSON.stringify(yes)));
  assert.ok(yes.peringatan_holder[0].includes('membakar 3.07%'));
  assert.equal(yes.alasan_skor_detektor[0], '+5 likuiditas');
  const no = JSON.stringify(coinPayload({ ...base, holders: { ...h, devBurnedPct: 0, devBurns: 0 } }));
  assert.ok(/sudah menjual semua/.test(no) && /sudah jual semua/.test(no));
});
