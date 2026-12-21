import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { tx, batch } from '../src/tx.js';
import { createPaper } from '../src/paper.js';

const mk = () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (v INTEGER)');
  return db;
};
const count = (db) => db.prepare('SELECT COUNT(*) n FROM t').get().n;

test('batch: banyak tulisan jadi satu commit', () => {
  const db = mk();
  batch(db, () => { for (let i = 0; i < 500; i++) db.prepare('INSERT INTO t VALUES (?)').run(i); });
  assert.equal(count(db), 500);
});

test('batch: gagal di tengah, yang sudah ditulis tetap tersimpan (seperti tanpa batch)', () => {
  const db = mk();
  assert.throws(() => batch(db, () => { db.prepare('INSERT INTO t VALUES (1)').run(); throw new Error('x'); }));
  assert.equal(count(db), 1);
  batch(db, () => db.prepare('INSERT INTO t VALUES (2)').run()); // transaksi berikutnya tetap bisa
  assert.equal(count(db), 2);
});

test('tx di dalam batch: pakai savepoint, gagalnya hanya membatalkan bagian itu', () => {
  const db = mk();
  batch(db, () => {
    db.prepare('INSERT INTO t VALUES (1)').run();
    assert.throws(() => tx(db, () => { db.prepare('INSERT INTO t VALUES (2)').run(); throw new Error('x'); }));
    tx(db, () => db.prepare('INSERT INTO t VALUES (3)').run());
  });
  assert.deepEqual(db.prepare('SELECT v FROM t ORDER BY v').all().map((r) => r.v), [1, 3]);
});

test('tx sendiri: gagal = batal semua', () => {
  const db = mk();
  assert.throws(() => tx(db, () => { db.prepare('INSERT INTO t VALUES (1)').run(); throw new Error('x'); }));
  assert.equal(count(db), 0);
});

test('paper trade tetap jalan di dalam batch mesin', () => {
  const db = new DatabaseSync(':memory:');
  const p = createPaper(db, { startBalanceUsd: 1000, costPct: 0 });
  batch(db, () => {
    p.setPrice('MINTpump', 1, 1000);
    p.buy({ mint: 'MINTpump', symbol: 'M', name: 'M' }, 100);
  });
  assert.equal(p.list().length, 1);
  assert.equal(Math.round(p.summary().cashUsd), 900);
});
