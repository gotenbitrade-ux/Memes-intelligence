import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeData } from '../src/office-data.js';

const now = 1e12, min = 60000;
const base = {
  now, engineAt: now - min,
  signals: [{ mint: 'A', symbol: 'AAA', signal_at: now - 2 * min, best_tier: 'sedang' }, { mint: 'B', symbol: 'BBB', signal_at: now - 30 * min, best_tier: 'lemah' }],
  screened: [{ mint: 'C', symbol: 'CCC', at: now - min }],
  journal: [{ mint: 'A', symbol: 'AAA', decided_at: now - 20 * min, verdict: 'sedang', reason: 'masih awal' }],
  preds: [{ mint: 'A', symbol: 'AAA', at: now - min, p_lgbm: 0.71, p_rf: 0.62, p_lr: 0.31, ragu: 1, buy: 0 }],
  buys: [{ mint: 'A', firstSeen: now - min, wallets: [{ wallet: 'W1', username: 'budi' }, { wallet: 'W2abcdefg' }] }],
};

test('kantor: tiap ruangan melaporkan catatan terbarunya', () => {
  const { rooms, running } = officeData(base);
  assert.equal(running, true);
  assert.deepEqual(rooms.detector.log.map((x) => [x.coin, x.ok]), [['CCC', false], ['AAA', true], ['BBB', false]]);
  assert.equal(rooms.detector.status, 'bekerja');
  assert.equal(rooms.haiku.status, 'santai'); // catatan terakhir 20 menit lalu
  assert.equal(rooms.haiku.message, 'AAA: Sedang');
  assert.equal(rooms.juri.message, 'AAA: Ragu');
  assert.equal(rooms.smart.message, '2 wallet masuk AAA');
});

test('kantor: angka peluang juri tidak ikut dikirim', () => {
  assert.doesNotMatch(JSON.stringify(officeData(base).rooms.juri), /0\.71|0\.62|0\.31|71%/);
});

test('kantor: mesin mati atau data kosong tetap aman', () => {
  assert.equal(officeData({ ...base, engineAt: now - 60 * min }).rooms.haiku.status, 'berhenti');
  const kosong = officeData({ now });
  assert.equal(kosong.running, false);
  assert.equal(kosong.rooms.smart.message, 'Belum ada catatan');
});
