// DATA LATIH JURI ML (LightGBM / Random Forest / regresi logistik, nanti).
// Tiap koin yang bersinyal dicatat SEKALI: paket data yang sama persis dengan yang dikirim ke Haiku,
// diambil saat sinyal pertama. Lalu harganya diikuti 24 jam dan jam pertama tiap batas dicatat
// (+30%, +50%, -30%, MC <= $5K, likuiditas dicabut), supaya urutan "TP +50% dulu atau SL -30% dulu"
// diketahui pasti (resolusi 1 cek harga), bukan ditebak dari puncak dan titik terendah.
// Hanya mencatat: tidak mengubah detektor, label, Haiku, atau paper trade.
// Catatan tidak pernah dihapus.

const HOUR = 3600e3;
export const LABEL_WINDOW_MS = 24 * HOUR;
export const TP_MULT = 1.5; // TP +50% (aturan paper trade)
export const WIN30_MULT = 1.3; // "berhasil" versi evaluasi harian
export const SL_MULT = 0.7; // SL -30%
export const RUG_MCAP = 5000; // MC <= $5K dihitung rug
export const FRESH_MS = 3 * 60e3; // sinyal dianggap baru selama 3 menit
// Foto data pasar SEMUA koin lulus (khusus 3 juri): sekali, di umur 20-25 menit sejak lulus (mendekati umur kebanyakan sinyal)
export const MARKET_AGE_MIN = 20;
export const MARKET_AGE_MAX = 25;
export const KINDS = { sinyal: 'ml_samples', lulus: 'ml_market' };
// Foto koin lulus yang tidak dipakai untuk latihan dan skor 3 juri (tetap dicatat):
// MC < $3K saat difoto = sudah mati/rug sebelum dinilai (tebakan "gagal" yang terlalu gampang),
// MC > $10 juta di umur 20 menit = data janggal (kemungkinan bukan koin pump biasa atau harga salah baca).
export const MARKET_MIN_MCAP = 3000;
export const MARKET_MAX_MCAP = 10e6;
export function marketExcluded(mcap) {
  if (!(mcap >= MARKET_MIN_MCAP)) return 'mati saat difoto';
  if (mcap > MARKET_MAX_MCAP) return 'MC janggal';
  return null;
}

// Hasil satu sampel dari jam-jam batas yang tercatat.
// label: 'tp' (TP +50% lebih dulu), 'sl' (SL -30% atau rug lebih dulu), 'none' (24 jam tanpa keduanya),
// 'open' (24 jam belum lewat dan belum kena keduanya).
export function mlLabel(r, now = Date.now()) {
  const slAt = [r.sl30_at, r.rugged_at, r.rug5k_at].filter((x) => x).reduce((a, b) => Math.min(a, b), Infinity);
  const tpAt = r.tp50_at || Infinity;
  if (tpAt === Infinity && slAt === Infinity) return now - r.sampled_at >= LABEL_WINDOW_MS ? 'none' : 'open';
  return tpAt < slAt ? 'tp' : 'sl';
}

// kind 'sinyal' = koin yang bersinyal (data sama dengan Haiku, termasuk holder) -> tabel ml_samples
// kind 'lulus'  = semua koin lulus, data pasar saja (tanpa RPC)                  -> tabel ml_market
export function createMlData(db, { kind = 'sinyal' } = {}) {
  const T = KINDS[kind];
  if (!T) throw new Error('jenis data latih tidak dikenal: ' + kind);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${T} (
      mint TEXT PRIMARY KEY,
      symbol TEXT,
      sampled_at INTEGER,        -- jam sinyal pertama (saat data diambil)
      source TEXT,               -- live = dicatat saat sinyal | backfill = disalin dari catatan sinyal lama (fitur & urutan hasil tidak lengkap)
      detector_level TEXT,       -- strong | candidate
      detector_tier TEXT,        -- kuat | sedang | lemah (label detektor saat itu)
      mcap REAL,                 -- MC saat sinyal (dasar semua persen)
      payload_json TEXT,         -- data persis seperti yang diterima Haiku
      peak_mcap REAL, peak_at INTEGER, low_mcap REAL, low_at INTEGER, last_mcap REAL, last_at INTEGER,
      tp30_at INTEGER,           -- pertama kali MC >= +30%
      tp50_at INTEGER,           -- pertama kali MC >= +50% (TP)
      sl30_at INTEGER,           -- pertama kali MC <= -30% (SL)
      rug5k_at INTEGER,          -- pertama kali MC <= $5K
      rugged_at INTEGER          -- likuiditas dicabut
    );
    CREATE INDEX IF NOT EXISTS idx_${T}_sampled ON ${T}(sampled_at);
  `);

  const insert = db.prepare(`INSERT OR IGNORE INTO ${T} (mint, symbol, sampled_at, source, detector_level, detector_tier, mcap, payload_json,
      peak_mcap, peak_at, low_mcap, low_at, last_mcap, last_at)
    VALUES (:mint, :symbol, :now, 'live', :level, :tier, :mcap, :payload, :mcap, :now, :mcap, :now, :mcap, :now)`);
  // Hanya dalam 24 jam sejak sinyal; jam batas hanya diisi sekali (yang pertama)
  const track = db.prepare(`UPDATE ${T} SET
      peak_at = CASE WHEN :mcap > peak_mcap THEN :now ELSE peak_at END, peak_mcap = MAX(peak_mcap, :mcap),
      low_at = CASE WHEN :mcap < low_mcap THEN :now ELSE low_at END, low_mcap = MIN(low_mcap, :mcap),
      last_mcap = :mcap, last_at = :now,
      tp30_at = COALESCE(tp30_at, CASE WHEN :mcap >= mcap * ${WIN30_MULT} THEN :now END),
      tp50_at = COALESCE(tp50_at, CASE WHEN :mcap >= mcap * ${TP_MULT} THEN :now END),
      sl30_at = COALESCE(sl30_at, CASE WHEN :mcap <= mcap * ${SL_MULT} THEN :now END),
      rug5k_at = COALESCE(rug5k_at, CASE WHEN :mcap <= ${RUG_MCAP} THEN :now END),
      rugged_at = COALESCE(rugged_at, CASE WHEN :rugged = 1 THEN :now END)
    WHERE mint = :mint AND source = 'live' AND :now - sampled_at <= ${LABEL_WINDOW_MS}`);
  const has = db.prepare(`SELECT 1 FROM ${T} WHERE mint = ?`);
  const known = new Set(); // cache supaya cek "sudah dicatat?" tidak ke database tiap menit
  // Setelah restart: sampel live yang masih dalam 24 jam tetap diikuti harganya
  for (const r of db.prepare(`SELECT mint FROM ${T} WHERE source = 'live' AND sampled_at >= ?`).all(Date.now() - LABEL_WINDOW_MS)) known.add(r.mint);

  // Sinyal lama (sebelum tabel ini ada) disalin sekali dari signal_log yang punya ciri koin.
  // Urutan TP/SL di sini hanya perkiraan (dari jam puncak vs jam terendah), jadi ditandai source = backfill.
  const backfill = () => {
    const hasSig = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'signal_log'").get();
    if (!hasSig || kind !== 'sinyal') return 0;
    return db.prepare(`INSERT OR IGNORE INTO ml_samples (mint, symbol, sampled_at, source, detector_level, detector_tier, mcap, payload_json,
        peak_mcap, peak_at, low_mcap, low_at, last_mcap, last_at, tp30_at, tp50_at, sl30_at, rug5k_at, rugged_at)
      SELECT mint, symbol, signal_at, 'backfill', level, tier, signal_mcap,
        json_object('umur_sejak_lulus_menit', age_min, 'mc_usd', signal_mcap, 'likuiditas_usd', liquidity,
          'beli_5m', buys5m, 'jual_5m', sells5m, 'rata2_per_transaksi_usd', avg_trade, 'volume_5m_usd', vol5m, 'volume_1h_usd', vol1h,
          'harga_5m_pct', pc5m, 'harga_1h_pct', pc1h, 'tren_1jam', trend1h, 'sumber', source,
          'holder', json_object('top10_pct', top10_pct, 'holder_terbesar_pct', max_holder_pct, 'dev_pct', dev_pct,
            'bundle_wallet', bundle_size, 'sumber_sol_sama', cluster_size, 'wallet_baru', fresh_wallets,
            'suplai_dibakar_pct', burned_pct, 'dev_membakar_pct', dev_burned_pct),
          'label_detektor', tier, 'skor_detektor', score),
        peak_mcap, peak_at, low_mcap, low_at, last_mcap, last_at,
        CASE WHEN peak_mcap >= signal_mcap * ${WIN30_MULT} THEN peak_at END,
        CASE WHEN peak_mcap >= signal_mcap * ${TP_MULT} THEN peak_at END,
        CASE WHEN low_mcap <= signal_mcap * ${SL_MULT} THEN low_at END,
        CASE WHEN low_mcap <= ${RUG_MCAP} THEN low_at END,
        rugged_at
      FROM signal_log WHERE backfilled = 0 AND signal_mcap > 0 AND age_min IS NOT NULL`).run().changes;
  };

  return {
    db,
    kind,
    backfill,
    has(mint) {
      if (known.has(mint)) return true;
      if (has.get(mint)) { known.add(mint); return true; }
      return false;
    },
    // Catat satu kali, saat sinyal pertama. payload = coinPayload(...) yang sama dengan untuk Haiku.
    // Perlu dicatat sekarang? Sinyal lama (sebelum restart/deploy) ditandai sudah ditangani supaya tidak dicek tiap menit.
    wants(m, now = Date.now()) {
      if (this.has(m.mint)) return false;
      if (kind === 'lulus') {
        // Umur 20-25 menit sejak lulus. Lewat dari itu (mis. setelah restart) tidak dicatat, supaya fotonya seragam.
        const age = m.graduatedAt ? (now - m.graduatedAt) / 60000 : null;
        if (age == null || age > MARKET_AGE_MAX) { known.add(m.mint); return false; }
        return age >= MARKET_AGE_MIN;
      }
      if (!m.signalAt || now - m.signalAt > FRESH_MS) { known.add(m.mint); return false; }
      return true;
    },
    // Hanya sinyal yang BARU muncul (<= 3 menit): koin yang bersinyal sebelum restart/deploy tidak dicatat
    // dengan data yang sudah basi.
    record(m, payload, now = Date.now()) {
      if (!(m.marketCapUsd > 0) || this.has(m.mint)) return false;
      if (kind === 'sinyal' && (!m.signalAt || now - m.signalAt > FRESH_MS)) return false;
      const ok = insert.run({
        mint: m.mint, symbol: String(m.symbol || '').slice(0, 20), now,
        level: m.signalLevel || m.status || null, tier: m.detectorTier || m.tier || null,
        mcap: m.marketCapUsd, payload: JSON.stringify(payload),
      }).changes > 0;
      known.add(m.mint);
      return ok;
    },
    // Tiap cek harga: ikuti hasil (hanya sampel live, hanya 24 jam pertama)
    track(mint, mcap, rugged = false, now = Date.now()) {
      if (!(mcap > 0) || !known.has(mint)) return;
      track.run({ mint, mcap, now, rugged: rugged ? 1 : 0 });
    },
    // Untuk diunduh oleh layanan pelatih (Python) atau model lain
    rows(now = Date.now()) {
      // Label Haiku ikut sebagai pembanding (kalau tabel Haiku ada)
      const withHaiku = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table' AND name IN ('haiku_journal', 'haiku_rejudge')").get().n === 2;
      const sql = withHaiku
        ? `SELECT s.*, j.verdict AS haiku_verdict, r.verdict AS haiku_rejudge FROM ${T} s
            LEFT JOIN haiku_journal j ON j.mint = s.mint LEFT JOIN haiku_rejudge r ON r.mint = s.mint ORDER BY s.sampled_at`
        : `SELECT s.*, NULL AS haiku_verdict, NULL AS haiku_rejudge FROM ${T} s ORDER BY s.sampled_at`;
      return db.prepare(sql).all().map((r) => {
        let payload = null;
        try { payload = JSON.parse(r.payload_json || 'null'); } catch {}
        const { payload_json, ...rest } = r;
        return {
          ...rest,
          payload,
          label: mlLabel(r, now),
          max_mult: r.mcap ? r.peak_mcap / r.mcap : null,
          min_mult: r.mcap ? r.low_mcap / r.mcap : null,
          hit30: r.tp30_at ? 1 : 0,
          rug: r.rugged_at || r.rug5k_at ? 1 : 0,
          minutes_to_tp: r.tp50_at ? (r.tp50_at - r.sampled_at) / 60000 : null,
        };
      });
    },
    // Ringkas: berapa sampel, berapa sudah berlabel, berapa TP vs SL
    stats(now = Date.now()) {
      const s = { total: 0, live: 0, backfill: 0, tp: 0, sl: 0, none: 0, open: 0, liveLabeled: 0 };
      for (const r of db.prepare(`SELECT source, sampled_at, tp50_at, sl30_at, rugged_at, rug5k_at FROM ${T}`).all()) {
        s.total++;
        s[r.source === 'live' ? 'live' : 'backfill']++;
        const l = mlLabel(r, now);
        s[l]++;
        if (r.source === 'live' && l !== 'open') s.liveLabeled++;
      }
      return s;
    },
  };
}
