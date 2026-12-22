// NOTIFIKASI LABEL: kirim Telegram saat detektor ATAU Haiku memberi label SEDANG / KUAT.
// - Satu pesan per koin. Kalau detektor & Haiku sama-sama memberi label, tetap satu pesan berisi keduanya.
// - Pesan baru (balasan ke pesan pertama) hanya kalau label naik dari SEDANG ke KUAT.
// - Pesan susulan singkat kalau Haiku menurunkan penilaiannya setelah pesan terkirim.
// - Kalau detektor duluan, tunggu Haiku sebentar (biasanya < 10 detik) supaya isi pesan lengkap.
import { formatLabel, formatLabelUp, formatLabelDown } from './telegram.js';

export const RANK = { tolak: 0, lemah: 1, sedang: 2, kuat: 3 };
const LEVELS = ['', '', 'sedang', 'kuat'];
const rank = (t) => (t && RANK[t] != null ? RANK[t] : -1);

export function createLabelNotifier({ db, telegram, haiku = null, haikuEnabled = false, siteUrl = '', waitHaikuMs = 90000, log = () => {}, bootAt = Date.now() }) {
  const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tg_label'").get();
  db.exec(`CREATE TABLE IF NOT EXISTS tg_label (
    mint TEXT PRIMARY KEY,
    level INTEGER,         -- 2 = SEDANG, 3 = KUAT (label tertinggi yang sudah dikirim)
    det_tier TEXT,         -- label detektor yang tertulis di pesan terakhir
    ai_verdict TEXT,       -- penilaian Haiku yang tertulis di pesan terakhir (null = belum menilai)
    sent_at INTEGER,
    msg_ids TEXT,          -- JSON {chat_id: message_id} pesan pertama, untuk balasan
    silent INTEGER DEFAULT 0 -- 1 = dicatat tanpa kirim (koin yang sudah bersinyal sebelum fitur ini / sebelum restart)
  )`);
  const q = {
    get: db.prepare('SELECT * FROM tg_label WHERE mint = ?'),
    insert: db.prepare('INSERT OR IGNORE INTO tg_label (mint, level, det_tier, ai_verdict, sent_at, msg_ids, silent) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE tg_label SET level = ?, det_tier = ?, ai_verdict = ? WHERE mint = ?'),
    setIds: db.prepare('UPDATE tg_label SET msg_ids = ? WHERE mint = ?'),
    del: db.prepare('DELETE FROM tg_label WHERE mint = ?'),
  };
  const waiting = new Map(); // mint -> kapan pertama memenuhi syarat (menunggu Haiku)
  const seenSinceBoot = new Set();
  const fails = new Map();

  const decisionOf = (mint) => {
    try { return haiku?.lastDecision?.(mint) || null; } catch { return null; }
  };

  function labels(m) {
    const det = m.status && m.status !== 'watching' ? m.detectorTier || null : null;
    const ai = m.aiVerdict || null;
    return { det, ai, level: Math.max(rank(det), rank(ai)) };
  }

  // Dipanggil tiap cek harga untuk koin bersinyal, dan langsung setelah Haiku menilai.
  // extra = { reason, setup, redFlags, paper } dari penilaian Haiku yang baru saja masuk.
  async function check(m, extra = null, now = Date.now()) {
    if (!telegram?.enabled || !m?.mint) return null;
    const { det, ai, level } = labels(m);
    const row = q.get.get(m.mint);
    const firstLook = !seenSinceBoot.has(m.mint);
    seenSinceBoot.add(m.mint);

    if (!row) {
      if (level < 2) { waiting.delete(m.mint); return null; }
      // Setelah restart / saat fitur ini baru dipasang: koin yang sudah lama bersinyal dicatat diam-diam,
      // supaya tidak ada banjir pesan untuk sinyal lama.
      if (firstLook && m.signalAt && m.signalAt < bootAt && (fresh || now - m.signalAt > 10 * 60000)) {
        q.insert.run(m.mint, level, det, ai, now, '{}', 1);
        return 'silent';
      }
      if (!telegram.chatCount()) return null;
      // Detektor duluan, Haiku belum menilai: tunggu sebentar supaya satu pesan berisi keduanya
      if (haikuEnabled && !ai) {
        const since = waiting.get(m.mint) ?? now;
        waiting.set(m.mint, since);
        if (now - since < waitHaikuMs) return 'waiting';
      }
      waiting.delete(m.mint);
      q.insert.run(m.mint, level, det, ai, now, '{}', 0);
      const d = { ...(decisionOf(m.mint) || {}), ...(extra || {}) };
      const res = await telegram.sendLabel(formatLabel(m, { det, ai, level: LEVELS[level], d }, siteUrl));
      if (!res.sent) {
        // Telegram tidak menerima: coba lagi di cek berikutnya (maks 3 kali)
        const n = (fails.get(m.mint) || 0) + 1;
        fails.set(m.mint, n);
        if (n < 3) q.del.run(m.mint);
        return 'failed';
      }
      fails.delete(m.mint);
      q.setIds.run(JSON.stringify(res.ids), m.mint);
      log(`telegram: label ${LEVELS[level].toUpperCase()} ${m.symbol} (detektor ${det || '-'}, Haiku ${ai || '-'}) terkirim ke ${res.sent} chat`);
      return 'sent';
    }

    let ids = {};
    try { ids = JSON.parse(row.msg_ids || '{}'); } catch {}
    // Naik dari SEDANG ke KUAT: satu pesan baru, membalas pesan pertama
    if (level === 3 && row.level < 3) {
      q.update.run(3, det, ai, m.mint);
      const d = { ...(decisionOf(m.mint) || {}), ...(extra || {}) };
      const res = await telegram.sendLabel(formatLabelUp(m, { det, ai, d }, siteUrl), ids);
      log(`telegram: ${m.symbol} naik ke KUAT (detektor ${det || '-'}, Haiku ${ai || '-'}) terkirim ke ${res.sent} chat`);
      return 'up';
    }
    // Haiku menilai lebih rendah dari yang tertulis di pesan: pesan susulan singkat
    if (ai && ai !== row.ai_verdict) {
      const shown = row.ai_verdict ? rank(row.ai_verdict) : row.level;
      q.update.run(row.level, row.det_tier, ai, m.mint);
      if (rank(ai) < shown && !row.silent) {
        const d = { ...(decisionOf(m.mint) || {}), ...(extra || {}) };
        const res = await telegram.sendLabel(formatLabelDown(m, { det, ai, d }, siteUrl), ids);
        log(`telegram: Haiku turunkan ${m.symbol} ke ${ai.toUpperCase()} terkirim ke ${res.sent} chat`);
        return 'down';
      }
      return 'noted';
    }
    return null;
  }

  return { check, waitingCount: () => waiting.size };
}
