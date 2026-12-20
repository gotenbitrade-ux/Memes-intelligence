import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createPaper } from '../src/paper.js';

const mk = () => createPaper(new DatabaseSync(':memory:'), { startBalanceUsd: 1000, costPct: 1.5 });
const coin = { mint: 'M', symbol: 'MM', name: 'Meme' };

test('beli mengurangi saldo dan memakai harga + biaya', () => {
  const p = mk();
  p.setPrice('M', 0.001, 100000, 0);
  const pos = p.buy(coin, 100, 1000);
  assert.ok(Math.abs(pos.entry_price - 0.001015) < 1e-12);
  assert.equal(p.summary().cashUsd, 900);
});

test('tidak bisa beli tanpa harga, harga basi, atau saldo kurang', () => {
  const p = mk();
  assert.throws(() => p.buy(coin, 100, 0), /belum ada/);
  p.setPrice('M', 0.001, 1, 0);
  assert.throws(() => p.buy(coin, 100, 10 * 60000), /basi/);
  assert.throws(() => p.buy(coin, 5000, 1000), /Saldo tidak cukup/);
});

test('harga dobel lalu jual separuh, lalu semua', () => {
  const p = mk();
  p.setPrice('M', 1, 1, 0);
  const pos = p.buy(coin, 100, 0);
  p.setPrice('M', 2, 2, 1000);
  const half = p.sell(pos.id, 0.5, 2000);
  assert.equal(half.status, 'open');
  assert.ok(Math.abs(half.realized_usd - (50 / 1.015) * 2 * 0.985) < 1e-9);
  const done = p.sell(pos.id, 1, 3000);
  assert.equal(done.status, 'closed');
  assert.ok(done.pnl_pct > 90 && done.pnl_pct < 95); // ~+94% setelah biaya
  const s = p.summary();
  assert.equal(s.open, 0);
  assert.equal(s.wins, 1);
  assert.ok(Math.abs(s.equityUsd - s.cashUsd) < 1e-9);
});

test('puncak harga tercatat & koin dipegang tetap dipantau', () => {
  const p = mk();
  p.setPrice('M', 1, 1, 0);
  p.buy(coin, 100, 0);
  p.setPrice('M', 3, 3, 100);
  p.setPrice('M', 1.5, 1.5, 200);
  const [pos] = p.list();
  assert.ok(pos.peak_pct > 190);
  assert.deepEqual(p.openMints(), ['M']);
});

test('reset mengembalikan saldo awal', () => {
  const p = mk();
  p.setPrice('M', 1, 1, 0);
  p.buy(coin, 300, 0);
  p.reset();
  assert.equal(p.summary().cashUsd, 1000);
  assert.equal(p.list().length, 0);
});
