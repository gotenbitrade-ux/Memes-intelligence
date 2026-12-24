// JURI ML MODE BAYANGAN: LightGBM, Random Forest, dan regresi logistik.
// - Dilatih tiap malam oleh layanan terpisah (ml/train.py, Python) dari tabel ml_samples, lalu modelnya
//   dikirim ke web. Web hanya MENGHITUNG peluang dari model itu (cepat, tanpa paket tambahan).
// - Tiap koin yang baru bersinyal dinilai ketiganya saat sinyal pertama (data sama dengan Haiku), dicatat,
//   lalu dicocokkan dengan hasil 24 jam. Penilaian dibuat SEBELUM hasilnya diketahui, jadi skornya jujur.
// - BELUM DIPAKAI: tidak membeli, tidak mengubah label detektor/Haiku, tidak mengirim Telegram.
import { FEATURE_NAMES, FEATURE_VERSION, toFeatures } from './ml-features.js';
import { KINDS, createMlData, mlLabel, marketExcluded } from './ml-data.js';

export const WEIGHTS = { lgbm: 0.5, rf: 0.3, lr: 0.2 };
export const BUY_PROB = 0.6; // gabungan >= 60% dan tidak ragu = "akan beli" (kalau nanti diaktifkan)
export const RAGU_SPREAD = 0.3; // selisih peluang antar juri >= 30 poin = ragu
// Ragu hanya dihitung di dekat ambang beli (gabungan >= 45%). Di bawah itu juri sepakat menolak,
// walau angkanya berselisih jauh (mis. regresi logistik 0% dan Random Forest 35%): itu "tolak", bukan ragu.
export const RAGU_ZONE = BUY_PROB - 0.15;
export const TARGET_ROWS = [400, 500];

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

// LightGBM (bentuk dari dump_model, disederhanakan oleh train.py)
function lgbmTree(t, x) {
  let i = 0;
  while (t.left[i] !== -1) {
    let v = x[t.feature[i]];
    const miss = t.missing[i]; // 0 = None, 1 = Zero, 2 = NaN
    let goLeft;
    if (miss === 2 && !isNum(v)) goLeft = !!t.default_left[i];
    else if (miss === 1 && (!isNum(v) || v === 0)) goLeft = !!t.default_left[i];
    else {
      if (!isNum(v)) v = 0; // LightGBM: tanpa penanganan kosong, nilai kosong dianggap 0
      goLeft = v <= t.threshold[i];
    }
    i = goLeft ? t.left[i] : t.right[i];
  }
  return t.value[i];
}

// Random Forest (sklearn tree_, peluang kelas "tp" di tiap daun)
function rfTree(t, x) {
  let i = 0;
  while (t.left[i] !== -1) {
    const v = x[t.feature[i]];
    const goLeft = !isNum(v) ? !!t.missing_left[i] : v <= t.threshold[i];
    i = goLeft ? t.left[i] : t.right[i];
  }
  return t.value[i];
}

export function predict(model, x) {
  const out = {};
  if (model.lgbm?.trees?.length) out.lgbm = sigmoid(model.lgbm.trees.reduce((s, t) => s + lgbmTree(t, x), 0));
  if (model.rf?.trees?.length) out.rf = model.rf.trees.reduce((s, t) => s + rfTree(t, x), 0) / model.rf.trees.length;
  if (model.lr?.coef?.length) {
    const z = model.lr.coef.reduce((s, c, j) => {
      const v = isNum(x[j]) ? x[j] : model.lr.medians[j];
      return s + c * ((v - model.lr.mean[j]) / (model.lr.scale[j] || 1));
    }, model.lr.intercept);
    out.lr = sigmoid(z);
  }
  const d = decide(out);
  return d ? { ...out, ...d } : null;
}

// Keputusan dari peluang tiap juri: gabungan berbobot, ragu, akan beli.
// Dipakai saat menilai dan saat membaca penilaian lama, supaya semua baris memakai aturan yang sama.
export function decide(p) {
  const keys = Object.keys(WEIGHTS).filter((k) => isNum(p[k]));
  if (!keys.length) return null;
  const w = keys.reduce((s, k) => s + WEIGHTS[k], 0);
  const combo = keys.reduce((s, k) => s + WEIGHTS[k] * p[k], 0) / w;
  const ps = keys.map((k) => p[k]);
  const spread = Math.max(...ps) - Math.min(...ps);
  const sides = new Set(ps.map((x) => x >= 0.5));
  const ragu = keys.length > 1 && combo >= RAGU_ZONE && (spread >= RAGU_SPREAD || sides.size > 1);
  return { combo, spread, ragu, buy: combo >= BUY_PROB && !ragu };
}

// Model baru wajib lolos pemeriksaan: fitur sama, dan hitungan web sama dengan hitungan Python
export function checkModel(model) {
  if (!model || typeof model !== 'object') return 'model kosong';
  if (model.feature_version !== FEATURE_VERSION) return `versi fitur ${model.feature_version}, web memakai ${FEATURE_VERSION}`;
  if (JSON.stringify(model.feature_names) !== JSON.stringify(FEATURE_NAMES)) return 'daftar fitur berbeda';
  if (!model.lgbm && !model.rf && !model.lr) return 'tidak ada juri di model';
  const checks = Array.isArray(model.checks) ? model.checks : [];
  if (!checks.length) return 'tidak ada contoh pemeriksaan';
  for (const c of checks) {
    const p = predict(model, c.x.map((v) => (v == null ? null : v)));
    for (const k of ['lgbm', 'rf', 'lr']) {
      if (c[k] == null) continue;
      if (!p || !isNum(p[k]) || Math.abs(p[k] - c[k]) > 1e-6) return `hitungan ${k} di web berbeda dengan Python (${p?.[k]} vs ${c[k]})`;
    }
  }
  return null;
}

const PRED = { sinyal: 'ml_predictions', lulus: 'ml_predictions_lulus' };

export function createMlJury(db) {
  // tabel hasil (ml_samples / ml_market) harus ada sebelum di-join
  createMlData(db); createMlData(db, { kind: 'lulus' });
  db.exec(`
    CREATE TABLE IF NOT EXISTS ml_models (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at INTEGER,
      trained_rows INTEGER, positives INTEGER,
      meta_json TEXT,        -- hasil uji di data terakhir yang disisihkan, versi paket, dsb.
      model_json TEXT
    );
    -- Penilaian bayangan: satu per koin, dibuat saat sinyal pertama, sebelum hasilnya diketahui
    CREATE TABLE IF NOT EXISTS ml_predictions (
      mint TEXT PRIMARY KEY,
      symbol TEXT,
      at INTEGER,
      model_id INTEGER,
      p_lgbm REAL, p_rf REAL, p_lr REAL, p_combo REAL, spread REAL,
      ragu INTEGER, buy INTEGER
    );
    -- Penilaian bayangan untuk SEMUA koin lulus (data pasar saja, umur ~20 menit)
    CREATE TABLE IF NOT EXISTS ml_predictions_lulus (
      mint TEXT PRIMARY KEY,
      symbol TEXT,
      at INTEGER,
      model_id INTEGER,
      p_lgbm REAL, p_rf REAL, p_lr REAL, p_combo REAL, spread REAL,
      ragu INTEGER, buy INTEGER
    );
  `);
  let cached = null;
  const latestId = () => db.prepare('SELECT MAX(id) id FROM ml_models').get()?.id || null;
  const loadLatest = () => {
    const id = latestId();
    if (!id) return null;
    if (cached?.id === id) return cached;
    const r = db.prepare('SELECT * FROM ml_models WHERE id = ?').get(id);
    try {
      const model = JSON.parse(r.model_json);
      if (checkModel(model)) return null;
      cached = { id, model, row: r };
      return cached;
    } catch {
      return null;
    }
  };

  return {
    db,
    // Simpan model kiriman pelatih. Ditolak kalau tidak lolos pemeriksaan.
    saveModel(model, now = Date.now()) {
      const err = checkModel(model);
      if (err) return { error: err };
      const meta = { holdout: model.holdout || null, holdout_sinyal: model.holdout_sinyal || null, rows_sinyal: model.rows_sinyal ?? null, signal_weight: model.signal_weight ?? null, versions: model.versions || null, trained_at: model.trained_at || null, label: model.label || null };
      const id = Number(db.prepare('INSERT INTO ml_models (created_at, trained_rows, positives, meta_json, model_json) VALUES (?, ?, ?, ?, ?)')
        .run(now, model.rows || 0, model.positives || 0, JSON.stringify(meta), JSON.stringify(model)).lastInsertRowid);
      // Simpan 30 versi terakhir saja (penilaian lama tetap tercatat dengan nomor versinya)
      db.prepare('DELETE FROM ml_models WHERE id <= ?').run(id - 30);
      return { ok: true, id };
    },
    current() {
      const c = loadLatest();
      if (!c) return null;
      let meta = {};
      try { meta = JSON.parse(c.row.meta_json || '{}'); } catch {}
      return { id: c.id, created_at: c.row.created_at, trained_rows: c.row.trained_rows, positives: c.row.positives, ...meta };
    },
    // Nilai satu koin saat sinyal pertama. Tidak melakukan apa-apa kalau belum ada model.
    // kind 'sinyal' = koin bersinyal detektor, 'lulus' = foto data pasar semua koin lulus (dinilai dan diskor terpisah)
    judge(mint, symbol, payload, now = Date.now(), kind = 'sinyal') {
      const c = loadLatest();
      if (!c) return null;
      const P = PRED[kind];
      if (db.prepare(`SELECT 1 FROM ${P} WHERE mint = ?`).get(mint)) return null;
      const p = predict(c.model, toFeatures(payload, kind));
      if (!p) return null;
      db.prepare(`INSERT OR IGNORE INTO ${P} (mint, symbol, at, model_id, p_lgbm, p_rf, p_lr, p_combo, spread, ragu, buy)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(mint, String(symbol || '').slice(0, 20), now, c.id,
        p.lgbm ?? null, p.rf ?? null, p.lr ?? null, p.combo, p.spread, p.ragu ? 1 : 0, p.buy ? 1 : 0);
      return p;
    },
    // Penilaian bayangan + hasil 24 jam (dari ml_samples)
    predictions({ limit = 200, now = Date.now(), kind = 'sinyal' } = {}) {
      return db.prepare(`SELECT p.*, s.mcap, s.sampled_at, s.tp50_at, s.sl30_at, s.rug5k_at, s.rugged_at, s.peak_mcap, s.low_mcap
          FROM ${PRED[kind]} p LEFT JOIN ${KINDS[kind]} s ON s.mint = p.mint ORDER BY p.at DESC LIMIT ?`).all(limit)
        .map((r) => {
          // Aturan ragu/beli dihitung ulang dari peluang yang tersimpan (penilaian lama ikut aturan terbaru; peluangnya tidak berubah)
          const d = decide({ lgbm: r.p_lgbm, rf: r.p_rf, lr: r.p_lr });
          const excluded = kind === 'lulus' && r.mcap != null ? marketExcluded(r.mcap) : null;
          return { ...r, excluded, ragu: d?.ragu ? 1 : 0, buy: d?.buy ? 1 : 0, label: r.sampled_at ? mlLabel(r, now) : 'open', max_mult: r.mcap ? r.peak_mcap / r.mcap : null };
        });
    },
    // Skor sementara: hanya penilaian yang hasilnya sudah jelas
    // Untuk koin lulus, foto yang tersaring (mati saat difoto / MC janggal) tidak dihitung kecuali all = true.
    score(now = Date.now(), kind = 'sinyal', { all = false } = {}) {
      const graded = this.predictions({ limit: 100000, now, kind }).filter((r) => r.label !== 'open');
      const rows = all ? graded : graded.filter((r) => !r.excluded);
      const one = (k) => {
        const list = rows.filter((r) => isNum(r[k]));
        const right = list.filter((r) => (r[k] >= 0.5) === (r.label === 'tp')).length;
        const brier = list.length ? list.reduce((s, r) => s + (r[k] - (r.label === 'tp' ? 1 : 0)) ** 2, 0) / list.length : null;
        return { n: list.length, right, acc: list.length ? right / list.length : null, brier };
      };
      const buys = rows.filter((r) => r.buy);
      return {
        graded: rows.length,
        base: rows.length ? rows.filter((r) => r.label === 'tp').length / rows.length : null,
        lgbm: one('p_lgbm'), rf: one('p_rf'), lr: one('p_lr'), combo: one('p_combo'),
        buys: { n: buys.length, tp: buys.filter((r) => r.label === 'tp').length },
        ragu: rows.filter((r) => r.ragu).length,
        excluded: graded.length - rows.length,
      };
    },
  };
}
