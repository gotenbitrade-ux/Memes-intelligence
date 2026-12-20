import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTracker } from '../src/tracker.js';

const cfg = {
  windowMs: 5 * 60_000, keepWatchingMs: 60 * 60_000,
  minWalletsDrop: 20, candidateWallets: 50, strongWallets: 100,
  minTrades: 100, minBuyRatio: 0.55,
};

function simulate(buyers, { sellsPerBuyer = 0, creatorSells = false } = {}) {
  const t = createTracker(cfg);
  const t0 = 0;
  t.onNewToken({ mint: 'M', name: 'Test', symbol: 'TST', traderPublicKey: 'DEV', txType: 'create', solAmount: 1 }, t0);
  for (let i = 0; i < buyers; i++) {
    t.onTrade({ mint: 'M', txType: 'buy', traderPublicKey: 'w' + i, solAmount: 0.5 }, t0 + 1000);
    t.onTrade({ mint: 'M', txType: 'buy', traderPublicKey: 'w' + i, solAmount: 0.2 }, t0 + 2000);
    for (let s = 0; s < sellsPerBuyer; s++) {
      t.onTrade({ mint: 'M', txType: 'sell', traderPublicKey: 'w' + i, solAmount: 0.1 }, t0 + 3000);
    }
  }
  if (creatorSells) t.onTrade({ mint: 'M', txType: 'sell', traderPublicKey: 'DEV', solAmount: 1 }, t0 + 4000);
  return t;
}

test('masih watching sebelum 5 menit', () => {
  const t = simulate(120);
  const { changed } = t.tick(4 * 60_000);
  assert.equal(changed.length, 0);
});

test('120 wallet = kandidat kuat', () => {
  const t = simulate(120);
  const { changed, release } = t.tick(5 * 60_000);
  assert.equal(changed[0].status, 'strong');
  assert.equal(changed[0].uniqueBuyers, 120);
  assert.equal(release.length, 0);
});

test('60 wallet = kandidat', () => {
  const { changed } = simulate(60).tick(5 * 60_000);
  assert.equal(changed[0].status, 'candidate');
});

test('10 wallet = sepi, dilepas', () => {
  const t = simulate(10);
  const { changed, release } = t.tick(5 * 60_000);
  assert.equal(changed[0].status, 'dropped');
  assert.deepEqual(release, ['M']);
  assert.equal(t.coins.size, 0);
});

test('banyak jual = tidak lolos walau wallet banyak', () => {
  const { changed } = simulate(120, { sellsPerBuyer: 3 }).tick(5 * 60_000);
  assert.equal(changed[0].status, 'dropped');
});

test('dev jual tercatat, dev tidak dihitung pembeli', () => {
  const t = simulate(60, { creatorSells: true });
  t.onTrade({ mint: 'M', txType: 'buy', traderPublicKey: 'DEV', solAmount: 1 }, 5000);
  const m = t.metrics(t.coins.get('M'));
  assert.equal(m.creatorSold, true);
  assert.equal(m.uniqueBuyers, 60);
});

test('kandidat dilepas setelah 1 jam', () => {
  const t = simulate(120);
  t.tick(5 * 60_000);
  const { changed, release } = t.tick(61 * 60_000);
  assert.equal(changed[0].status, 'expired');
  assert.deepEqual(release, ['M']);
});
