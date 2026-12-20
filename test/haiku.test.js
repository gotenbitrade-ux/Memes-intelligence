import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHaikuStore } from '../src/haiku-store.js';
import { learningHtml } from '../src/learning-page.js';
import { config } from '../src/config.js';

const cfg = { ...config.haiku, dailyBudgetUsd: 0.2, maxCallsPerDay: 3 };

test('jurnal: satu koin hanya dinilai sekali, hasil diikuti', () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const now = Date.now();
  assert.equal(h.record({ mint: 'Apump', symbol: 'A', verdict: 'kuat', mcap: 100000, reason: 'ok' }, now), true);
  assert.equal(h.record({ mint: 'Apump', symbol: 'A', verdict: 'tolak', mcap: 1 }, now), false);
  assert.equal(h.hasJudged('Apump'), true);
  h.track('Apump', 150000, now + 1000);
  h.track('Apump', 60000, now + 2000);
  const [j] = h.journal();
  assert.equal(j.verdict, 'kuat');
  assert.equal(j.outcome, 'win');
  assert.equal(j.mult, 1.5);
});

test('rapor: lolos vs ditolak, peluang terlewat, pembanding detektor', () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const now = Date.now();
  h.record({ mint: 'A', verdict: 'kuat', mcap: 100 }, now);
  h.record({ mint: 'B', verdict: 'sedang', mcap: 100 }, now);
  h.record({ mint: 'C', verdict: 'tolak', mcap: 100 }, now);
  h.track('A', 200, now + 1);
  h.track('B', 50, now + 1);
  h.track('C', 700, now + 1);
  const m = h.metrics([{ signal_at: now, best_tier: 'kuat', outcome: 'loss' }], { now: now + 10 });
  assert.equal(m.judged, 3);
  assert.equal(m.passed.rate, 0.5);
  assert.equal(m.kuat.rate, 1);
  assert.equal(m.missed, 1);
  assert.equal(m.detector.rate, 0);
});

test('stop otomatis: batas panggilan & biaya harian', () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  assert.equal(h.overBudget(), false);
  const c = h.logUsage('juri', 3500, 350);
  assert.ok(Math.abs(c - 0.000525) < 1e-9);
  h.logUsage('juri', 10, 10);
  h.logUsage('juri', 10, 10, false, 'timeout');
  assert.equal(h.overBudget(), true);
  assert.equal(h.usage().today.errors, 1);
});

test('halaman /belajar: teks koin di-escape (anti jebakan dari pembuat koin)', () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  h.record({ mint: 'X', symbol: '<script>alert(1)</script>', verdict: 'lemah', mcap: 1, redFlags: ['<b>x</b>'] });
  const html = learningHtml({ cfg, usage: h.usage(), overBudget: false, metrics: h.metrics([]), lessons: h.lessons(), reports: h.reports(), journal: h.journal() });
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('Learning Center'));
});
