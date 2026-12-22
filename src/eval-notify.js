// EVALUASI HARIAN HAIKU -> TELEGRAM. Jalan sendiri di server, tanpa bantuan siapa pun dari luar.
// - Tiap hari mulai config.haiku.evalAt (WIB): Haiku mengevaluasi diri, hasilnya tersimpan di Learning Center,
//   lalu laporannya dikirim ke Telegram PEMILIK saja (bot bisa di-/start siapa pun, jadi yang lain tidak boleh ikut memutuskan).
// - Angka di laporan dihitung oleh kode dari data paper trade, bukan ditulis oleh Haiku.
// - Pelajaran baru dipakai hanya setelah pemilik menekan tombol atau membalas "ya lakukan".
// - Kalau evaluasi gagal 3x (mis. kredit API habis), pemilik diberi tahu dan percobaan berhenti sampai besok.
import { wibDay } from './haiku-store.js';
import { setLessonStatus } from './haiku.js';

const DAY = 24 * 3600e3;
const MAX_FAILS = 3;
const RETRY_MS = 10 * 60000;
const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const cut = (s, n) => (String(s ?? '').length > n ? String(s).slice(0, n - 1) + '…' : String(s ?? ''));
const money = (n) => (n >= 0 ? '+' : '−') + '$' + Math.abs(n).toFixed(2);

// Rekap trade yang ditutup dalam 24 jam terakhir
export function recap(rows, now = Date.now()) {
  const closed = rows.filter((p) => p.status === 'closed' && p.closed_at >= now - DAY && p.closed_at <= now);
  return {
    n: closed.length,
    win: closed.filter((p) => p.pnl_usd > 0).length,
    pnl: closed.reduce((a, p) => a + (p.pnl_usd || 0), 0),
    open: rows.filter((p) => p.status === 'open').length,
  };
}

const recapLine = (name, r) => `${name}: ${r.n ? `${r.n} trade selesai, ${r.win} untung, ${r.n - r.win} rugi, <b>${money(r.pnl)}</b>` : 'tidak ada trade selesai'}${r.open ? ` · ${r.open} masih terbuka` : ''}`;

export function formatEval({ day, summary, proposals = [], lessons = [], own, manual, siteUrl = '' }) {
  return [
    `📋 <b>EVALUASI HARIAN HAIKU</b> · ${esc(day)}`,
    ``,
    `<b>24 jam terakhir (paper trade)</b>`,
    recapLine('🤖 Haiku', own),
    recapLine('🙋 Kamu', manual),
    ``,
    `💬 ${esc(cut(summary, 1200))}`,
    ...(proposals.length ? [``, `<b>Usulan aturan detektor</b> (belum dipakai, perlu ubah kode)`, ...proposals.slice(0, 5).map((p) => `• ${esc(cut(p, 180))}`)] : []),
    ``,
    ...(lessons.length
      ? [`<b>Pelajaran menunggu jawabanmu</b>`, ...lessons.map((l) => `#${l.id} ${esc(cut(l.text, 180))}${l.evidence ? ` (${esc(cut(l.evidence, 80))})` : ''}`), ``, `Tekan tombol, atau balas <b>ya lakukan</b> untuk memakai semua, <b>tidak</b> untuk membuang semua.`]
      : [`Belum ada pelajaran baru dengan bukti yang cukup, jadi tidak ada yang perlu dijawab.`]),
    ...(siteUrl ? [``, `<a href="${esc(siteUrl)}/belajar">Buka Learning Center</a>`] : []),
  ].join('\n');
}

export function createEvalNotifier({ db, haiku, judge, telegram, cfg, paperRows, haikuPaperRows, siteUrl = '', log = () => {} }) {
  const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'haiku_eval_sent'").get();
  db.exec(`CREATE TABLE IF NOT EXISTS haiku_eval_sent (
    day TEXT PRIMARY KEY, sent_at INTEGER, fails INTEGER DEFAULT 0, last_try INTEGER DEFAULT 0, alerted INTEGER DEFAULT 0,
    lesson_ids TEXT DEFAULT '' -- pelajaran yang tertulis di laporan hari itu
  )`);
  // Laporan yang sudah ada sebelum fitur ini tidak dikirim ulang
  if (fresh) for (const r of haiku.reports(1000)) db.prepare('INSERT OR IGNORE INTO haiku_eval_sent (day, sent_at) VALUES (?, ?)').run(r.day, Date.now());

  const pending = () => haiku.lessons().filter((l) => l.status === 'usulan').slice(0, 10);
  const [hh, mm] = cfg.evalAt.split(':').map(Number);
  const due = (now) => {
    const d = new Date(now + 7 * 3600e3);
    return d.getUTCHours() * 60 + d.getUTCMinutes() >= hh * 60 + mm;
  };
  let busy = false;

  async function sendReport(rep, now) {
    const lessons = pending();
    const text = formatEval({
      day: rep.day, summary: rep.summary, proposals: rep.proposals.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))),
      lessons, own: recap(haikuPaperRows(), now), manual: recap(paperRows(), now), siteUrl,
    });
    const buttons = lessons.map((l) => [{ text: `✅ Pakai #${l.id}`, callback_data: `ls:setujui:${l.id}` }, { text: `🗑️ Buang #${l.id}`, callback_data: `ls:buang:${l.id}` }]);
    if (!(await telegram.sendOwner(text, buttons))) return false;
    db.prepare('UPDATE haiku_eval_sent SET sent_at = ?, lesson_ids = ? WHERE day = ?').run(now, lessons.map((l) => l.id).join(','), rep.day);
    log(`[HAIKU] laporan evaluasi ${rep.day} terkirim ke Telegram`);
    return true;
  }

  // Dipanggil tiap menit. Aman diulang dan aman saat server restart.
  async function tick(now = Date.now()) {
    if (busy || !judge.enabled || !due(now)) return;
    busy = true;
    try {
      const day = wibDay(now);
      db.prepare('INSERT OR IGNORE INTO haiku_eval_sent (day) VALUES (?)').run(day);
      const st = db.prepare('SELECT * FROM haiku_eval_sent WHERE day = ?').get(day);
      if (st.sent_at) return;
      const find = () => haiku.reports(1).find((r) => r.day === day);
      let rep = find();
      if (!rep) {
        if (st.fails >= MAX_FAILS) {
          if (!st.alerted && await telegram.sendOwner(`⚠️ <b>Evaluasi harian Haiku gagal</b> · ${esc(day)}\nSudah dicoba ${MAX_FAILS}x. Sebab: ${esc(cut(judge.evalError() || 'tidak diketahui', 200))}\nKalau tertulis soal "credit", isi ulang kredit API di Claude Console. Dicoba lagi besok.`)) {
            db.prepare('UPDATE haiku_eval_sent SET alerted = 1 WHERE day = ?').run(day);
          }
          return;
        }
        if (now - st.last_try < RETRY_MS) return;
        db.prepare('UPDATE haiku_eval_sent SET last_try = ? WHERE day = ?').run(now, day);
        await judge.dailyEval({ paperRows: paperRows(), haikuPaperRows: haikuPaperRows(), now });
        rep = find();
        if (!rep) {
          if (judge.evalError()) db.prepare('UPDATE haiku_eval_sent SET fails = fails + 1 WHERE day = ?').run(day);
          return;
        }
      }
      if (telegram.enabled) await sendReport(rep, now);
    } catch (e) {
      log('eval telegram error', e?.message || e);
    } finally {
      busy = false;
    }
  }

  // Tombol di laporan. Mengembalikan teks jawaban singkat, atau null kalau bukan tombol evaluasi.
  function onButton(data) {
    const m = /^ls:(setujui|buang):(\d+)$/.exec(String(data || ''));
    if (!m) return null;
    const l = haiku.lessons().find((x) => x.id === Number(m[2]));
    if (!l) return 'Pelajaran tidak ditemukan.';
    if (l.status !== 'usulan') return `#${l.id} sudah dijawab (${l.status}). Ubah di Learning Center.`;
    try {
      setLessonStatus(db, cfg, l.id, m[1]);
    } catch (e) {
      return e.message;
    }
    log(`[HAIKU] pelajaran #${l.id} ${m[1]} lewat Telegram`);
    return m[1] === 'setujui' ? `✅ #${l.id} dipakai Haiku mulai penilaian berikutnya.` : `🗑️ #${l.id} dibuang.`;
  }

  // Balasan teks: hanya kalimat persis ini, dan hanya untuk pelajaran di laporan terakhir
  function onText(text) {
    const t = String(text || '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const action = /^(ya|iya|ya lakukan|iya lakukan|lakukan|setuju|ya setuju)$/.test(t) ? 'setujui' : /^(tidak|jangan|tidak setuju|tidak usah)$/.test(t) ? 'buang' : null;
    if (!action) return null;
    const last = db.prepare('SELECT lesson_ids FROM haiku_eval_sent WHERE sent_at IS NOT NULL ORDER BY day DESC LIMIT 1').get();
    const ids = (last?.lesson_ids || '').split(',').filter(Boolean).map(Number);
    const list = pending().filter((l) => ids.includes(l.id));
    if (!list.length) return 'Tidak ada pelajaran yang menunggu jawaban.';
    return list.map((l) => onButton(`ls:${action}:${l.id}`)).join('\n');
  }

  return { tick, onButton, onText };
}
