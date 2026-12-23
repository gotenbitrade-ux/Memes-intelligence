import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createMlData, mlLabel } from '../src/ml-data.js';
import { openDb } from '../src/db.js';
import { createHaikuStore } from '../src/haiku-store.js';
import { learningHtml } from '../src/learning-page.js';
import { config } from '../src/config.js';

const H = 3600e3;
const coin = (over = {}) => ({ mint: 'Apump', symbol: 'A', marketCapUsd: 100000, signalAt: 1000, signalLevel: 'strong', detectorTier: 'sedang', ...over });

test('dicatat sekali saat sinyal baru, sinyal lama tidak', () => {
  const ml = createMlData(new DatabaseSync(':memory:'));
  assert.equal(ml.wants(coin(), 1000 + 60e3), true);
  assert.equal(ml.record(coin(), { mc_usd: 100000 }, 1000 + 60e3), true);
  assert.equal(ml.wants(coin(), 1000 + 120e3), false);
  assert.equal(ml.record(coin(), { mc_usd: 1 }, 1000 + 120e3), false);
  // bersinyal 10 menit lalu (mis. sebelum deploy): tidak dicatat
  assert.equal(ml.wants(coin({ mint: 'Bpump', signalAt: 0 }), 10 * 60e3), false);
  assert.equal(ml.record(coin({ mint: 'Bpump', signalAt: 0 }), {}, 10 * 60e3), false);
  const [r] = ml.rows(1000 + 120e3);
  assert.equal(r.payload.mc_usd, 100000);
  assert.equal(r.label, 'open');
  assert.equal(r.detector_tier, 'sedang');
});

test('TP +50% lebih dulu daripada SL -30%', () => {
  const ml = createMlData(new DatabaseSync(':memory:'));
  ml.record(coin(), {}, 1000);
  ml.track('Apump', 135000, false, 2000);
  ml.track('Apump', 155000, false, 3000);
  ml.track('Apump', 60000, false, 4000);
  const [r] = ml.rows(5000);
  assert.equal(r.tp30_at, 2000);
  assert.equal(r.tp50_at, 3000);
  assert.equal(r.sl30_at, 4000);
  assert.equal(r.label, 'tp');
  assert.equal(r.hit30, 1);
  assert.equal(r.max_mult, 1.55);
  assert.equal(r.min_mult, 0.6);
});

test('SL atau rug lebih dulu = sl; 24 jam tanpa keduanya = none; tidak diikuti lewat 24 jam', () => {
  const ml = createMlData(new DatabaseSync(':memory:'));
  ml.record(coin(), {}, 1000);
  ml.track('Apump', 4000, false, 2000); // MC <= $5K (rug), sekaligus -30%
  ml.track('Apump', 200000, false, 3000);
  assert.equal(ml.rows(4000)[0].label, 'sl');
  assert.equal(ml.rows(4000)[0].rug, 1);

  ml.record(coin({ mint: 'Cpump' }), {}, 1000);
  ml.track('Cpump', 110000, false, 2000);
  ml.track('Cpump', 300000, false, 1000 + 25 * H); // lewat 24 jam: diabaikan
  const c = ml.rows(1000 + 25 * H).find((x) => x.mint === 'Cpump');
  assert.equal(c.label, 'none');
  assert.equal(c.peak_mcap, 110000);

  ml.record(coin({ mint: 'Dpump' }), {}, 1000);
  ml.track('Dpump', 120000, true, 2000); // likuiditas dicabut
  ml.track('Dpump', 200000, false, 3000);
  assert.equal(ml.rows(4000).find((x) => x.mint === 'Dpump').label, 'sl');
  const s = ml.stats(4000);
  assert.equal(s.live, 3);
  assert.equal(s.sl, 2);
});

test('mlLabel: tanpa batas sebelum 24 jam = open', () => {
  assert.equal(mlLabel({ sampled_at: 0 }, H), 'open');
  assert.equal(mlLabel({ sampled_at: 0 }, 25 * H), 'none');
  assert.equal(mlLabel({ sampled_at: 0, tp50_at: 5, sl30_at: 5 }, H), 'sl');
});

test('backfill dari catatan sinyal lama, ikut penilaian Haiku, dan tampil di Learning Center', () => {
  const store = openDb(':memory:');
  const haiku = createHaikuStore(store.db, config.haiku);
  store.logSignal({ mint: 'Epump', symbol: 'E', status: 'candidate', signalAt: 1000, signalMcap: 100000, graduatedAt: 1000 - 20 * 60e3, buys5m: 100, sells5m: 50,
    volume5mUsd: 5000, liquidityUsd: 20000, holders: { top10Pct: 20, devPct: 0 }, tier: 'sedang', score: 60 }, 1000);
  store.trackSignal({ mint: 'Epump', marketCapUsd: 160000, status: '', tier: null }, 2000);
  store.trackSignal({ mint: 'Epump', marketCapUsd: 50000, status: '', tier: null }, 3000);
  haiku.record({ mint: 'Epump', verdict: 'tolak', mcap: 100000 }, 1500);
  const ml = createMlData(store.db);
  assert.equal(ml.backfill(), 1);
  assert.equal(ml.backfill(), 0);
  const [r] = ml.rows(4000);
  assert.equal(r.source, 'backfill');
  assert.equal(r.label, 'tp');
  assert.equal(r.haiku_verdict, 'tolak');
  assert.equal(r.payload.holder.top10_pct, 20);
  assert.equal(r.payload.umur_sejak_lulus_menit, 20);
  // backfill tidak ikut diperbarui harga
  ml.track('Epump', 10, false, 5000);
  assert.equal(ml.rows(6000)[0].low_mcap, 50000);
  const html = learningHtml({ cfg: config.haiku, usage: haiku.usage(), metrics: haiku.metrics([]), lessons: [], reports: [], journal: [], overBudget: false, ml: ml.stats(6000) });
  assert.match(html, /Data latih juri ML/);
});
