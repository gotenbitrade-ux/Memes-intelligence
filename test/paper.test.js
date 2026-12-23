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

test('reset mengembalikan saldo awal tanpa menghapus riwayat', () => {
  const p = mk();
  p.setPrice('M', 1, 1, 0);
  p.buy(coin, 300, 0);
  p.reset();
  assert.equal(p.summary().cashUsd, 1000);
  assert.equal(p.summary().open, 0);
  assert.equal(p.list().length, 1);
  assert.equal(p.list()[0].status, 'archived');
  assert.deepEqual(p.openMints(), []);
});

test('beli lagi koin yang sama = satu posisi dengan harga rata-rata', () => {
  const p = mk();
  p.setPrice('M', 1, 100, 0);
  p.buy(coin, 100, 0);
  p.setPrice('M', 2, 200, 1000);
  const pos = p.buy(coin, 100, 1000);
  const open = p.list().filter((x) => x.status === 'open');
  assert.equal(open.length, 1);
  assert.equal(pos.buy_count, 2);
  assert.equal(pos.size_usd, 200);
  const tokens = 100 / 1.015 + 100 / 2.03;
  assert.ok(Math.abs(pos.tokens_left - tokens) < 1e-9);
  assert.ok(Math.abs(pos.entry_price - 200 / tokens) < 1e-12);
  assert.equal(pos.entry_mcap, 150);
  assert.equal(p.summary().cashUsd, 800);
});

test('posisi dobel lama otomatis digabung', () => {
  const db = new DatabaseSync(':memory:');
  const p = createPaper(db, { startBalanceUsd: 1000, costPct: 0 });
  p.setPrice('M', 1, 1, 0);
  p.buy(coin, 100, 0);
  db.exec("INSERT INTO paper_positions (mint, symbol, opened_at, entry_price, entry_mcap, size_usd, tokens, tokens_left, realized_usd, peak_price, status) VALUES ('M','MM',5,2,2,50,25,25,0,2,'open')");
  assert.equal(p.mergeDuplicates(), 1);
  const [pos] = p.list();
  assert.equal(p.list().length, 1);
  assert.equal(pos.size_usd, 150);
  assert.equal(pos.tokens_left, 125);
});

test('reset: saldo jadi resetBalanceUsd, riwayat tetap', () => {
  const db = new DatabaseSync(':memory:');
  const p = createPaper(db, { startBalanceUsd: 1000, resetBalanceUsd: 500, costPct: 0 });
  p.setPrice('Apump', 1, 1000);
  const pos = p.buy({ mint: 'Apump', symbol: 'A', name: 'A' }, 100);
  p.sell(pos.id, 1);
  p.reset();
  const s = p.summary();
  assert.equal(s.cashUsd, 500);
  assert.equal(s.startBalanceUsd, 500);
  assert.equal(s.totalPnlUsd, 0);
  assert.equal(p.list().length, 1);
});

const mkx = (db = new DatabaseSync(':memory:')) => createPaper(db, { startBalanceUsd: 1000, costPct: 1.5, takeProfitPct: 50, stopLossPct: -30 });

test('TP/SL: jual semua otomatis di +50% / -30% bersih, tidak sebelum itu', () => {
  for (const [price, reason] of [[1.5, null], [1.54, null], [1.55, 'tp'], [0.73, null], [0.72, 'sl'], [0.1, 'sl']]) {
    const p = mkx();
    p.setPrice('M', 1, 1, 0);
    p.buy(coin, 100, 0);
    p.setPrice('M', price, 1, 1000);
    const out = p.autoExit(1000);
    assert.equal(out[0]?.exit_reason ?? null, reason, String(price));
    if (!reason) continue;
    assert.ok(reason === 'tp' ? out[0].pnl_pct >= 50 : out[0].pnl_pct <= -30);
    assert.ok(Math.abs(p.summary().cashUsd - (1000 + out[0].pnl_usd)) < 1e-9);
    assert.equal(p.autoExit(1000).length, 0); // tidak dijual dua kali
  }
});

test('TP/SL: harga basi ditunda, beli lagi memakai harga rata-rata, jual manual tercatat', () => {
  const p = mkx();
  p.setPrice('M', 1, 1, 0);
  p.buy(coin, 100, 0);
  p.setPrice('M', 0.8, 1, 0);
  const pos = p.buy(coin, 100, 0);
  p.setPrice('M', 0.7, 1, 0);
  assert.equal(p.autoExit(0).length, 0); // -22% dari rata-rata, padahal -32% dari beli pertama
  p.setPrice('M', 0.1, 1, 0);
  assert.equal(p.autoExit(10 * 60000).length, 0);
  assert.equal(p.sell(pos.id, 1, 0).exit_reason, 'manual');
});

test('TP/SL: posisi lama tanpa TP/SL tidak dijual otomatis', () => {
  const db = new DatabaseSync(':memory:');
  createPaper(db, { startBalanceUsd: 1000, costPct: 1.5 }).setPrice('M', 1, 1, 0);
  createPaper(db, { startBalanceUsd: 1000, costPct: 1.5 }).buy(coin, 100, 0);
  const p = mkx(db);
  p.setPrice('M', 5, 1, 0);
  assert.equal(p.autoExit(0).length, 0);
});

test('recharge: saldo naik, untung/rugi tidak berubah, tercatat terpisah', () => {
  const p = createPaper(new DatabaseSync(':memory:'), { startBalanceUsd: 100, resetBalanceUsd: 100, costPct: 0 });
  p.setPrice('M', 1, 1, 0);
  const pos = p.buy(coin, 100, 0);
  p.setPrice('M', 0.7, 1, 0);
  p.sell(pos.id, 1, 0);
  p.recharge(100);
  const s = p.summary();
  assert.ok(Math.abs(s.cashUsd - 170) < 1e-9);
  assert.ok(Math.abs(s.totalPnlUsd + 30) < 1e-9);
  assert.equal(s.rechargedUsd, 100);
  assert.equal(p.list().length, 1);
  for (const bad of [0, -5, NaN, 'abc', 1e9]) assert.throws(() => p.recharge(bad), /isi ulang/);
  p.reset();
  assert.equal(p.summary().cashUsd, 100);
  assert.equal(p.summary().rechargedUsd, 0); // hitungan mulai lagi, catatan lama tetap ada
  assert.deepEqual(p.cashLog().map((c) => c.kind), ['reset', 'recharge']);
});
