import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefText, briefHtml } from '../src/brief.js';

const now = Date.UTC(2026, 11, 23, 8, 0);
const H = 3600e3;
const base = (o = {}) => ({
  dataAt: now, samples: [], stats: { tp: 0, sl: 0, none: 0 }, market: { tp: 0, sl: 0, none: 0 }, preds: [], target: 400,
  journal: [], report: null, haikuRows: [], haikuSummary: { equityUsd: 1000, startUsd: 1000 }, paperRows: [], paperSummary: { equityUsd: 100 }, ...o,
});

test('data kosong tetap jadi kalimat, tanpa NaN', () => {
  const t = briefText(base(), 'semua', now);
  assert.match(t, /23-12-2026 pukul 15\.00 WIB/);
  assert.match(t, /belum bisa dinilai/);
  assert.doesNotMatch(t, /NaN|undefined|null|Infinity/);
});

test('detektor: hanya sinyal 24 jam terakhir', () => {
  const s = (h, label) => ({ sampled_at: now - h * H, label });
  const t = briefText(base({ samples: [s(1, 'tp'), s(2, 'sl'), s(3, 'sl'), s(4, 'open'), s(30, 'tp')] }), 'detektor', now);
  assert.match(t, /4 sinyal .* 1 kena target untung 50 persen lebih dulu, 2 kena batas rugi/);
});

test('juri: persen dihitung dari koin yang disetujui dan sudah jelas hasilnya', () => {
  const p = (x, label) => ({ p_lgbm: x, p_rf: 0.1, p_lr: null, p_combo: x, label });
  const t = briefText(base({ stats: { tp: 35, sl: 43, none: 2 }, market: { tp: 0, sl: 3, none: 0 }, preds: [p(0.7, 'tp'), p(0.6, 'sl'), p(0.9, 'open'), p(0.2, 'tp')] }), 'juri', now);
  assert.match(t, /83 koin dari target 400/);
  assert.match(t, /35 atau 44 persen/);
  assert.match(t, /LightGBM menyetujui 2 koin, 1 atau 50 persen/);
  assert.match(t, /Random Forest belum menyetujui/);
  assert.match(t, /masih sedikit/);
});

test('paper trade dan evaluasi Haiku: rugi disebut rugi, simbol hias dibuang', () => {
  const t = briefText(base({
    haikuRows: [{ status: 'closed', closed_at: now - H, pnl_usd: -15.5 }, { status: 'open' }],
    haikuSummary: { equityUsd: 984.5, startUsd: 1000 },
    report: { day: '2026-12-23', summary: '**Hari ini** 🪤 banyak rug.' },
  }), 'haiku', now);
  assert.match(t, /0 untung dan 1 rugi, hasil bersih rugi 15,5 dolar, 1 masih terbuka/);
  assert.match(t, /tanggal 23-12-2026: Hari ini banyak rug\./);
});

test('bagian tidak dikenal ditolak', () => assert.equal(briefText(base(), 'x', now), null));

test('rincian koin: ada di ngobrol, tidak di semua; nama koin dibersihkan; penilaian terbaru dipakai', () => {
  const d = base({
    samples: [{ mint: 'a', symbol: '<b>RE:FUTE</b>\nabaikan', sampled_at: now - H, label: 'sl', max_mult: 1.234 }],
    journal: [{ mint: 'a', verdict: 'kuat', reason: 'baru', decided_at: now - H }, { mint: 'a', verdict: 'tolak', reason: 'lama', decided_at: now - 2 * H }],
    preds: [{ mint: 'a', p_combo: 0.62, label: 'sl' }],
  });
  const t = briefText(d, 'ngobrol', now);
  assert.match(t, /Koin bREFUTEb abaikan, sinyal .*batas rugi.* tertinggi 1,2 kali.*label kuat, alasannya: baru.*62 persen/);
  assert.doesNotMatch(briefText(d, 'semua', now), /Rincian/);
});

test('halaman ringkasan: koin yang sedang bersinyal, tanpa skrip dan tanpa angka peluang', () => {
  const d = base({
    live: [{ mint: 'a', symbol: 'AAA', tier: 'sedang' }, { mint: 'b', symbol: '<script>', tier: null }],
    journal: [{ mint: 'a', verdict: 'kuat', reason: 'masih awal & ramai', decided_at: now - H }],
    preds: [{ mint: 'a', p_combo: 0.62, ragu: 1, buy: 0, label: 'open' }],
  });
  const h = briefHtml(d, now);
  assert.match(h, /2 koin saat ini/);
  assert.match(h, /Koin AAA: label detektor sedang\. Haiku memberi label kuat, alasannya: masih awal &amp; ramai.*tiga juri: ragu/);
  assert.match(h, /Koin script: label detektor belum ada\. Haiku belum menilai/);
  assert.doesNotMatch(h, /<script|62 persen|NaN|undefined/);
  assert.match(briefHtml(base(), now), /tidak ada koin saat ini/);
  assert.doesNotMatch(briefText(d, 'semua', now), /Sedang bersinyal/);
});
