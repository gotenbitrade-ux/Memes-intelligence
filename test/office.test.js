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

test('kantor: tabel pantauan berisi koin lulus dengan urutan yang sama', () => {
  const { watch } = officeData({ ...base, coins: [
    { mint: 'Z', symbol: 'ZZZ', created_at: now - 5 * min, market_cap_usd: 51403, price_change_5m: -13.1, price_change_1h: 129, holders_json: '{}' },
    { mint: 'Ypanjang123', symbol: '', created_at: now - 90 * min },
  ] });
  assert.deepEqual(watch, [
    { mint: 'Z', coin: 'ZZZ', born: now - 5 * min, mcap: 51403, pc5m: -13.1, pc1h: 129 },
    { mint: 'Ypanjang123', coin: 'Ypanja', born: now - 90 * min, mcap: null, pc5m: null, pc1h: null },
  ]);
  assert.deepEqual(officeData({ now }).watch, []);
});

test('kantor: monitor menampilkan koin yang sedang bersinyal', () => {
  const { signal } = officeData({ ...base, live: [
    { mint: 'Q', symbol: 'Qavvi', tier: 'lemah', created_at: now - 60 * min, live_count: 48, market_cap_usd: 388000, price_change_5m: 1, price_change_1h: 36, score: 49 },
    { mint: 'K', symbol: 'K', tier: 'kuat' },
  ] });
  assert.deepEqual(signal[0], { mint: 'Q', coin: 'Qavvi', label: 'Lemah', ok: false, born: now - 60 * min, times: 48, mcap: 388000, pc5m: 1, pc1h: 36 });
  assert.deepEqual([signal[1].label, signal[1].ok], ['Kuat', true]);
  assert.deepEqual(officeData({ now }).signal, []);
});
