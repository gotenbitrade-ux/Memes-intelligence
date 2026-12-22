// PENYIMPANAN JURI AI (Claude Haiku 5.5): jurnal keputusan, pelajaran, laporan harian, dan biaya.
// Semua catatan TIDAK PERNAH dihapus: ini bahan belajar Haiku dan bahan evaluasi pemilik.
// Satu koin dinilai satu kali, plus maksimal satu penilaian ulang (anti-duplikat), supaya bug detektor
// tidak memboroskan biaya.
import { outcome, maxMult } from './evaluate.js';

const DAY = 24 * 3600e3;
// Tanggal WIB (UTC+7), dipakai untuk batas biaya harian dan rekap per hari
export const wibDay = (ts = Date.now()) => new Date(ts + 7 * 3600e3).toISOString().slice(0, 10);
export const wibDayStart = (ts = Date.now()) => Date.parse(wibDay(ts) + 'T00:00:00Z') - 7 * 3600e3;

export const VERDICTS = ['kuat', 'sedang', 'lemah', 'tolak'];
export const PASSED = new Set(['kuat', 'sedang']);

export function createHaikuStore(db, cfg) {
  db.exec(`
    -- Jurnal: satu baris per koin yang dinilai Haiku, beserta alasan dan hasilnya setelah itu
    CREATE TABLE IF NOT EXISTS haiku_journal (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mint TEXT UNIQUE,
      symbol TEXT, name TEXT, image_url TEXT, pair_url TEXT,
      decided_at INTEGER,
      verdict TEXT,          -- kuat | sedang | lemah | tolak
      setup TEXT,            -- jenis setup, mis. "baru lulus + smart money masuk"
      reason TEXT,           -- alasan Haiku
      red_flags TEXT,        -- JSON array tanda bahaya
      invalidation TEXT,     -- kapan penilaian ini dianggap salah
      detector_tier TEXT,    -- label detektor saat itu (pembanding)
      mcap REAL,             -- MC saat dinilai
      peak_mcap REAL, peak_at INTEGER, low_mcap REAL, low_at INTEGER, last_mcap REAL, last_at INTEGER,
      lessons_used TEXT      -- id pelajaran yang aktif saat keputusan dibuat
    );
    -- Penilaian ULANG (maks satu per koin), dicatat terpisah supaya penilaian pertama & hasilnya tidak tertimpa
    CREATE TABLE IF NOT EXISTS haiku_rejudge (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mint TEXT UNIQUE,
      symbol TEXT, name TEXT, image_url TEXT, pair_url TEXT,
      decided_at INTEGER,
      verdict TEXT,          -- kuat | sedang | lemah | tolak
      setup TEXT,            -- jenis setup, mis. "baru lulus + smart money masuk"
      reason TEXT,           -- alasan Haiku
      red_flags TEXT,        -- JSON array tanda bahaya
      invalidation TEXT,     -- kapan penilaian ini dianggap salah
      detector_tier TEXT,    -- label detektor saat itu (pembanding)
      mcap REAL,             -- MC saat dinilai
      peak_mcap REAL, peak_at INTEGER, low_mcap REAL, low_at INTEGER, last_mcap REAL, last_at INTEGER,
      lessons_used TEXT      -- id pelajaran yang aktif saat keputusan dibuat
    );
    CREATE INDEX IF NOT EXISTS idx_hj_decided ON haiku_journal(decided_at);
    -- Pelajaran: buku catatan Haiku. Usulan baru menunggu persetujuan pemilik.
    CREATE TABLE IF NOT EXISTS haiku_lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at INTEGER, updated_at INTEGER,
      status TEXT,           -- usulan | aktif | dibuang
      text TEXT,             -- isi pelajaran
      setup TEXT,            -- setup yang dibahas
      evidence TEXT,         -- bukti singkat, mis. "17 dari 22 koin anjlok"
      samples INTEGER,       -- jumlah koin yang jadi dasar
      note TEXT              -- alasan dibuang / catatan pemilik
    );
    -- Laporan evaluasi harian Haiku
    CREATE TABLE IF NOT EXISTS haiku_reports (
      day TEXT PRIMARY KEY,  -- tanggal WIB
      created_at INTEGER,
      summary TEXT,
      proposals TEXT         -- JSON array usulan perubahan aturan detektor
    );
    -- Setiap panggilan ke Haiku (berhasil atau gagal) dicatat biayanya
    CREATE TABLE IF NOT EXISTS haiku_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER, kind TEXT, -- juri | evaluasi
      input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, ok INTEGER, error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hu_ts ON haiku_usage(ts);
  `);

  for (const t of ['haiku_journal', 'haiku_rejudge']) {
    const cols = db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((r) => r.name);
    if (!cols.includes('funders_known')) db.exec(`ALTER TABLE ${t} ADD COLUMN funders_known INTEGER`); // sumber dana holder yang terbaca saat dinilai
    if (!cols.includes('input_json')) db.exec(`ALTER TABLE ${t} ADD COLUMN input_json TEXT`); // data persis yang dilihat Haiku saat menilai (bahan uji model lain)
  }

  // Koreksi data lama (sekali, aman diulang): sebelum 20 Des 22:46 UTC batas jawaban juri masih 400 token,
  // dan jawaban yang terpotong tepat di 400 token tercatat "berhasil". Tandai sebagai gagal supaya
  // hitungan panggilan gagal di /belajar dan data evaluasi bersih. Biaya & jumlah panggilan tidak berubah.
  db.prepare(`UPDATE haiku_usage SET ok = 0, error = 'jawaban terpotong di batas 400 token (koreksi data lama)'
    WHERE kind = 'juri' AND ok = 1 AND output_tokens >= 400 AND ts < ?`).run(Date.UTC(2026, 11, 20, 22, 46));

  const insertInto = (table) => db.prepare(`INSERT OR IGNORE INTO ${table}
    (mint, symbol, name, image_url, pair_url, decided_at, verdict, setup, reason, red_flags, invalidation,
     detector_tier, mcap, peak_mcap, peak_at, low_mcap, low_at, last_mcap, last_at, lessons_used, funders_known, input_json)
    VALUES (:mint, :symbol, :name, :image_url, :pair_url, :now, :verdict, :setup, :reason, :red_flags, :invalidation,
     :detector_tier, :mcap, :mcap, :now, :mcap, :now, :mcap, :now, :lessons_used, :funders_known, :input_json)`);
  const insertJournal = insertInto('haiku_journal');
  const insertRejudge = insertInto('haiku_rejudge');
  const trackStmts = ['haiku_journal', 'haiku_rejudge'].map((t) => db.prepare(`UPDATE ${t} SET
    peak_at = CASE WHEN :mcap > peak_mcap THEN :now ELSE peak_at END,
    peak_mcap = MAX(peak_mcap, :mcap),
    low_at = CASE WHEN :mcap < low_mcap THEN :now ELSE low_at END,
    low_mcap = MIN(low_mcap, :mcap),
    last_mcap = :mcap, last_at = :now
    WHERE mint = :mint AND decided_at > :since`));
  const usageStmt = db.prepare('INSERT INTO haiku_usage (ts, kind, input_tokens, output_tokens, cost_usd, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?)');

  const cost = (inTok, outTok) => (inTok * cfg.priceInPerM + outTok * cfg.priceOutPerM) / 1e6;

  // Ubah baris jurnal ke bentuk yang dipahami evaluate.js (signal_mcap = MC saat dinilai)
  const withOutcome = (r) => {
    const row = { ...r, signal_mcap: r.mcap };
    let flags = [];
    try { flags = JSON.parse(r.red_flags || '[]'); } catch {}
    return { ...r, red_flags: flags, outcome: outcome(row), mult: maxMult(row) };
  };

  return {
    db,
    // Sudah pernah dinilai? (anti-duplikat)
    hasJudged(mint) {
      return !!db.prepare('SELECT 1 FROM haiku_journal WHERE mint = ?').get(mint);
    },
    verdictOf(mint) {
      return this.lastDecision(mint)?.verdict || null;
    },
    // Penilaian yang berlaku: penilaian ulang kalau ada, kalau tidak yang pertama
    lastDecision(mint) {
      return db.prepare('SELECT * FROM haiku_rejudge WHERE mint = ?').get(mint) || db.prepare('SELECT * FROM haiku_journal WHERE mint = ?').get(mint) || null;
    },
    // Boleh dinilai ulang? Sekali saja, dan hanya kalau keadaannya memang berubah sejak penilaian pertama:
    // detektor baru sekarang KUAT, atau data holder sekarang lebih lengkap.
    canRejudge(mint, { detectorTier, fundersKnown = 0 } = {}, now = Date.now()) {
      if (detectorTier !== 'kuat') return false;
      if (db.prepare('SELECT 1 FROM haiku_rejudge WHERE mint = ?').get(mint)) return false;
      const first = db.prepare('SELECT * FROM haiku_journal WHERE mint = ?').get(mint);
      if (!first || first.verdict === 'kuat' || now - first.decided_at < 5 * 60000) return false;
      return first.detector_tier !== 'kuat' || fundersKnown > (first.funders_known || 0);
    },
    // Catat keputusan Haiku
    record(d, now = Date.now()) {
      const verdict = VERDICTS.includes(d.verdict) ? d.verdict : 'tolak';
      return (d.again ? insertRejudge : insertJournal).run({
        mint: d.mint, symbol: d.symbol || '', name: d.name || '', image_url: d.imageUrl || '', pair_url: d.pairUrl || '',
        now, verdict, setup: String(d.setup || '').slice(0, 120), reason: String(d.reason || '').slice(0, 1000),
        red_flags: JSON.stringify((d.redFlags || []).map((x) => String(x).slice(0, 120)).slice(0, 8)),
        invalidation: String(d.invalidation || '').slice(0, 300),
        detector_tier: d.detectorTier || null, mcap: Number(d.mcap) || 0,
        lessons_used: (d.lessonIds || []).join(','),
        funders_known: d.fundersKnown ?? null,
        input_json: d.input ? JSON.stringify(d.input) : null,
      }).changes > 0;
    },
    // Ikuti harga koin yang sudah dinilai (48 jam), untuk tahu penilaiannya benar atau salah
    track(mint, mcap, now = Date.now()) {
      if (!(mcap > 0)) return;
      for (const t of trackStmts) t.run({ mint, mcap, now, since: now - 2 * DAY });
    },
    logUsage(kind, inTok = 0, outTok = 0, ok = true, error = '', now = Date.now()) {
      const c = cost(inTok, outTok);
      usageStmt.run(now, kind, inTok, outTok, c, ok ? 1 : 0, error ? String(error).slice(0, 300) : null);
      return c;
    },
    // Biaya & panggilan hari ini (WIB) dan 7 hari terakhir
    usage(now = Date.now()) {
      const q = (since) => db.prepare('SELECT COUNT(*) calls, COALESCE(SUM(cost_usd),0) cost, COALESCE(SUM(input_tokens),0) tin, COALESCE(SUM(output_tokens),0) tout, COALESCE(SUM(ok = 0),0) errors FROM haiku_usage WHERE ts >= ?').get(since);
      const days = db.prepare(`SELECT ts, cost_usd, kind FROM haiku_usage WHERE ts >= ? ORDER BY ts`).all(now - 7 * DAY);
      const byDay = new Map();
      for (const r of days) {
        const k = wibDay(r.ts);
        const g = byDay.get(k) || { day: k, calls: 0, cost: 0 };
        g.calls++;
        g.cost += r.cost_usd || 0;
        byDay.set(k, g);
      }
      return { today: q(wibDayStart(now)), week: q(now - 7 * DAY), days: [...byDay.values()].reverse() };
    },
    // Stop otomatis: true kalau batas harian sudah tercapai
    overBudget(now = Date.now()) {
      const t = this.usage(now).today;
      return t.cost >= cfg.dailyBudgetUsd || t.calls >= cfg.maxCallsPerDay;
    },
    journal({ limit = 200 } = {}) {
      return db.prepare(`SELECT * FROM (SELECT *, 0 AS again FROM haiku_journal UNION ALL SELECT *, 1 AS again FROM haiku_rejudge)
        ORDER BY decided_at DESC LIMIT ?`).all(limit).map(withOutcome);
    },
    lessons() {
      return db.prepare("SELECT * FROM haiku_lessons ORDER BY CASE status WHEN 'aktif' THEN 0 WHEN 'usulan' THEN 1 ELSE 2 END, updated_at DESC").all();
    },
    activeLessons() {
      return db.prepare("SELECT * FROM haiku_lessons WHERE status = 'aktif' ORDER BY updated_at DESC LIMIT ?").all(cfg.maxLessons);
    },
    reports(limit = 14) {
      return db.prepare('SELECT * FROM haiku_reports ORDER BY day DESC LIMIT ?').all(limit).map((r) => {
        let proposals = [];
        try { proposals = JSON.parse(r.proposals || '[]'); } catch {}
        return { ...r, proposals };
      });
    },
    // Rapor: apakah Haiku benar-benar membaik? Dibandingkan dengan detektor tanpa Haiku.
    metrics(signalRows = [], { now = Date.now(), days = 7 } = {}) {
      const since = now - days * DAY;
      const j = this.journal({ limit: 2000 }).filter((r) => r.decided_at >= since);
      const rate = (list) => {
        const done = list.filter((r) => r.outcome !== 'open');
        const notDump = done.filter((r) => r.outcome !== 'loss').length;
        return { n: list.length, done: done.length, notDump, rate: done.length ? notDump / done.length : null };
      };
      const passed = j.filter((r) => PASSED.has(r.verdict));
      const rejected = j.filter((r) => !PASSED.has(r.verdict));
      const missed = rejected.filter((r) => r.mult >= cfg.missedMult);
      const det = signalRows.filter((r) => !r.is_blocked && r.signal_at >= since && ['kuat', 'sedang'].includes(r.best_tier));
      return {
        days,
        judged: j.length,
        passed: rate(passed),
        kuat: rate(j.filter((r) => r.verdict === 'kuat')),
        sedang: rate(j.filter((r) => r.verdict === 'sedang')),
        rejected: rate(rejected),
        missed: missed.length,
        missedList: missed.slice(0, 10),
        detector: rate(det.map((r) => ({ outcome: r.outcome || outcome(r) }))),
      };
    },
  };
}
