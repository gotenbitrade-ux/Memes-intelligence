import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outcome, summarize, maxMult } from '../src/evaluate.js';

test('hasil sinyal: naik dulu = berhasil, anjlok dulu = gagal', () => {
  assert.equal(outcome({ signal_mcap: 100, peak_mcap: 140, peak_at: 1, low_mcap: 50, low_at: 2 }), 'win');
  assert.equal(outcome({ signal_mcap: 100, peak_mcap: 140, peak_at: 3, low_mcap: 50, low_at: 2 }), 'loss');
  assert.equal(outcome({ signal_mcap: 73000, peak_mcap: 75000, low_mcap: 1200 }), 'loss');
  assert.equal(outcome({ signal_mcap: 100, peak_mcap: 110, low_mcap: 90 }), 'open');
  assert.equal(maxMult({ signal_mcap: 100, peak_mcap: 600 }), 6);
});

test('rekap: tingkat berhasil, kelipatan, per hari, per ciri', () => {
  const rows = [
    { signal_at: 0, signal_mcap: 100, peak_mcap: 1100, level: 'strong', age_min: 10 },
    { signal_at: 0, signal_mcap: 100, peak_mcap: 100, low_mcap: 10, level: 'strong', age_min: 5 },
    { signal_at: 0, signal_mcap: 100, peak_mcap: 105, level: 'candidate', age_min: 200 },
  ].map((r) => ({ ...r, outcome: outcome(r) }));
  const s = summarize(rows);
  assert.equal(s.win, 1);
  assert.equal(s.loss, 1);
  assert.equal(s.open, 1);
  assert.equal(s.x10, 1);
  assert.equal(s.days[0].n, 3);
  assert.ok(s.groups.find((g) => g.title === 'Jenis sinyal').items.find((i) => i.key === 'KUAT').n === 2);
});
