import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { predict, checkModel, createMlJury, decide } from '../src/ml-jury.js';
import { createMlData, marketExcluded } from '../src/ml-data.js';
import { FEATURE_NAMES, FEATURE_VERSION, toFeatures, marketPayload } from '../src/ml-features.js';
import { juriHtml } from '../src/ml-page.js';

const n = FEATURE_NAMES.length;
const zeros = Array(n).fill(0);
// Model kecil buatan tangan: fitur 0 = umur_menit
const tree = (extra) => ({ feature: [0, 0, 0], threshold: [10, 0, 0], left: [1, -1, -1], right: [2, -1, -1], value: [0, 0, 0], ...extra });
function model(extra = {}) {
  const m = {
    feature_version: FEATURE_VERSION, feature_names: FEATURE_NAMES,
    lgbm: { trees: [tree({ default_left: [1, 0, 0], missing: [2, 0, 0], value: [0, -1, 1] })] },
    rf: { trees: [tree({ missing_left: [0, 0, 0], value: [0, 0.2, 0.9] })] },
    lr: { medians: zeros, mean: zeros, scale: Array(n).fill(1), coef: zeros, intercept: 1.5 },
    ...extra,
  };
  if (!m.checks) {
    const x = [20, ...zeros.slice(1)];
    const p = predict(m, x);
    m.checks = [{ x, lgbm: p.lgbm, rf: p.rf, lr: p.lr }];
  }
  return m;
}

test('hitung peluang: pohon, nilai kosong, gabungan berbobot, ragu', () => {
  const m = model();
  const hi = predict(m, [20, ...zeros.slice(1)]);
  assert.ok(Math.abs(hi.lgbm - 1 / (1 + Math.exp(-1))) < 1e-12);
  assert.equal(hi.rf, 0.9);
  assert.ok(Math.abs(hi.lr - 1 / (1 + Math.exp(-1.5))) < 1e-12);
  assert.ok(Math.abs(hi.combo - (0.5 * hi.lgbm + 0.3 * 0.9 + 0.2 * hi.lr)) < 1e-12);
  assert.equal(hi.ragu, false);
  // umur kosong: LightGBM ikut default_left (kiri), RF ikut missing_left (kanan) -> juri tidak sepakat
  const miss = predict(m, [null, ...zeros.slice(1)]);
  assert.ok(miss.lgbm < 0.5 && miss.rf > 0.5);
  assert.equal(miss.ragu, true);
  assert.equal(miss.buy, false);
});

test('ragu hanya di dekat ambang beli; semua juri menolak = tolak, bukan ragu', () => {
  // seperti JESUS: 40/42/11 -> gabungan 35%, selisih 31 poin, tapi semua < 50%
  assert.deepEqual([decide({ lgbm: 0.4, rf: 0.42, lr: 0.11 }).ragu, decide({ lgbm: 0.4, rf: 0.42, lr: 0.11 }).buy], [false, false]);
  // seperti KEKIUS: 60/39/66 -> gabungan 55%, juri beda sisi: ragu
  assert.equal(decide({ lgbm: 0.6, rf: 0.39, lr: 0.66 }).ragu, true);
  // seperti REFUTE: 73/56/54 -> gabungan 64%, sepakat: akan beli
  const r = decide({ lgbm: 0.73, rf: 0.56, lr: 0.54 });
  assert.deepEqual([r.ragu, r.buy], [false, true]);
  // ragu tetap memblokir beli
  assert.equal(decide({ lgbm: 0.9, rf: 0.45, lr: 0.3 }).buy, false);
  assert.equal(decide({}), null);
});

test('penilaian lama dibaca ulang dengan aturan ragu terbaru', () => {
  const db = new DatabaseSync(':memory:');
  const jury = createMlJury(db);
  db.prepare(`INSERT INTO ml_predictions (mint, symbol, at, model_id, p_lgbm, p_rf, p_lr, p_combo, spread, ragu, buy)
    VALUES ('J', 'JESUS', 1, 1, 0.4, 0.42, 0.11, 0.35, 0.31, 1, 0)`).run();
  const [p] = jury.predictions({ now: 2 });
  assert.equal(p.ragu, 0);
  assert.equal(p.buy, 0);
});

test('model ditolak kalau fitur atau hitungan berbeda', () => {
  assert.equal(checkModel(model()), null);
  assert.match(checkModel(model({ feature_version: 99 })), /versi fitur/);
  assert.match(checkModel(model({ feature_names: ['x'] })), /daftar fitur/);
  assert.match(checkModel(model({ checks: [{ x: [20, ...zeros.slice(1)], lgbm: 0.1 }] })), /berbeda/);
  assert.match(checkModel(model({ checks: [] })), /pemeriksaan/);
});

test('juri bayangan: menilai sekali saat sinyal, dinilai setelah hasil jelas, tampil di halaman', () => {
  const db = new DatabaseSync(':memory:');
  const ml = createMlData(db);
  const jury = createMlJury(db);
  const payload = { umur_sejak_lulus_menit: 20, mc_usd: 100000 };
  assert.equal(jury.judge('Apump', 'A', payload, 1000), null); // belum ada model
  assert.equal(jury.saveModel(model({ feature_version: FEATURE_VERSION + 1 })).error !== undefined, true);
  assert.equal(jury.saveModel(model()).ok, true);
  ml.record({ mint: 'Apump', symbol: 'A', marketCapUsd: 100000, signalAt: 1000 }, payload, 1000);
  const p = jury.judge('Apump', 'A', payload, 1000);
  assert.ok(p.combo > 0.5);
  assert.equal(jury.judge('Apump', 'A', payload, 2000), null);
  assert.equal(jury.score(2000).graded, 0);
  ml.track('Apump', 160000, false, 3000);
  const s = jury.score(4000);
  assert.equal(s.graded, 1);
  assert.equal(s.combo.right, 1);
  const html = juriHtml({ data: ml.stats(4000), model: jury.current(), score: s, preds: jury.predictions({ now: 4000 }) });
  assert.match(html, /BELUM DIPAKAI/);
  assert.match(html, /TP \+50%/);
});

test('semua koin lulus: foto data pasar umur 20-25 menit, dinilai dan diskor terpisah dari sinyal', () => {
  const db = new DatabaseSync(':memory:');
  const sig = createMlData(db);
  const mkt = createMlData(db, { kind: 'lulus' });
  const jury = createMlJury(db);
  jury.saveModel(model());
  const now = Date.now();
  const coin = (mins) => ({ mint: 'Bpump', symbol: 'B', marketCapUsd: 50000, graduatedAt: now - mins * 60000, liquidityUsd: 15000,
    holders: { top10Pct: 30, devPct: 5 }, holderBad: ['x'], detectorTier: 'kuat', signalAt: now });
  assert.equal(mkt.wants(coin(10), now), false); // terlalu muda: belum dicatat, tetap ditunggu
  assert.equal(mkt.wants(coin(22), now), true);
  const payload = marketPayload(coin(22));
  assert.equal(payload.holder, 'tidak dicek');
  assert.equal(payload.label_detektor, null);
  assert.equal(payload.dari_sinyal, 0);
  const f = Object.fromEntries(FEATURE_NAMES.map((k, i) => [k, toFeatures(payload, 'lulus')[i]]));
  assert.equal(f.top10_pct, null);
  assert.equal(f.dari_sinyal, 0);
  assert.equal(f.umur_menit, 22);
  assert.equal(toFeatures({}, 'sinyal')[FEATURE_NAMES.indexOf('dari_sinyal')], 1);
  assert.equal(mkt.record(coin(22), payload, now), true);
  assert.equal(mkt.wants(coin(23), now), false); // sekali saja
  assert.ok(jury.judge('Bpump', 'B', payload, now, 'lulus'));
  assert.equal(sig.has('Bpump'), false); // tidak tercampur dengan data sinyal
  mkt.track('Bpump', 30000, false, now + 60000); // SL -30%
  assert.equal(jury.score(now + 120000, 'lulus').graded, 1);
  assert.equal(jury.score(now + 120000).graded, 0);
  // koin yang sudah lewat 25 menit (mis. setelah restart) tidak difoto
  const old = { ...coin(40), mint: 'Cpump' };
  assert.equal(mkt.wants(old, now), false);
  const html = juriHtml({ data: sig.stats(now), market: mkt.stats(now + 120000), model: jury.current(), score: jury.score(now),
    scoreMarket: jury.score(now + 120000, 'lulus'), preds: [], predsMarket: jury.predictions({ kind: 'lulus', now: now + 120000 }) });
  assert.match(html, /semua koin lulus/i);
  assert.match(html, /SL \/ rug/);
});

test('koin lulus yang mati saat difoto atau MC janggal disaring dari skor, tetap dicatat', () => {
  assert.equal(marketExcluded(1200), 'mati saat difoto');
  assert.equal(marketExcluded(1), 'mati saat difoto');
  assert.equal(marketExcluded(29000), null);
  assert.equal(marketExcluded(775e6), 'MC janggal');
  const db = new DatabaseSync(':memory:');
  const mkt = createMlData(db, { kind: 'lulus' });
  const jury = createMlJury(db);
  jury.saveModel(model());
  const now = Date.now();
  const coin = (mint, mc) => ({ mint, symbol: mint, marketCapUsd: mc, graduatedAt: now - 22 * 60000, liquidityUsd: 15000, signalAt: now });
  for (const [m, mc] of [['Dead', 1200], ['Live', 40000], ['Odd', 500e6]]) {
    const c = coin(m, mc);
    const payload = marketPayload(c);
    assert.equal(mkt.record(c, payload, now), true);
    assert.ok(jury.judge(m, m, payload, now, 'lulus'));
    mkt.track(m, mc * 0.6, false, now + 60000); // SL -30%
  }
  const s = jury.score(now + 120000, 'lulus');
  assert.equal(s.graded, 1);
  assert.equal(s.excluded, 2);
  assert.equal(jury.score(now + 120000, 'lulus', { all: true }).graded, 3);
  const preds = jury.predictions({ kind: 'lulus', now: now + 120000 });
  assert.equal(preds.find((r) => r.mint === 'Dead').excluded, 'mati saat difoto');
  assert.equal(preds.find((r) => r.mint === 'Live').excluded, null);
  const html = juriHtml({ data: createMlData(db).stats(now), market: mkt.stats(now + 120000), model: jury.current(), score: jury.score(now),
    scoreMarket: s, scoreMarketAll: jury.score(now + 120000, 'lulus', { all: true }), preds: [], predsMarket: preds });
  assert.match(html, /koin lulus yang masih hidup/);
  assert.match(html, /disaring: mati saat difoto/);
});

test('fitur: nilai kosong tetap kosong, rasio dihitung', () => {
  const x = toFeatures({ mc_usd: 100000, likuiditas_usd: 20000, beli_5m: 30, jual_5m: 10, holder: 'belum bisa dicek', tanda_detektor: ['trend1h'], label_detektor: 'kuat' });
  const f = Object.fromEntries(FEATURE_NAMES.map((k, i) => [k, x[i]]));
  assert.equal(f.likuiditas_per_mc, 0.2);
  assert.equal(f.porsi_beli_5m, 0.75);
  assert.equal(f.top10_pct, null);
  assert.equal(f.lp_status, null);
  assert.equal(f.tren_1jam, 1);
  assert.equal(f.label_detektor, 3);
  assert.equal(toFeatures(null).every((v) => v === null), true);
});
