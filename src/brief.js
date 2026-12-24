// RINGKASAN EVALUASI UNTUK DIBACAKAN (asisten suara di iPhone pemilik): /api/ringkas-evaluasi
// Teks polos, tanpa simbol, dalam kalimat utuh. Hanya membaca data: tidak mengubah apa pun.
// Semua angka dihitung di sini, supaya AI kecil di HP tinggal menyampaikan dan tidak perlu berhitung.
import { recap } from './eval-notify.js';

const DAY = 24 * 3600e3;
export const PARTS = ['detektor', 'haiku', 'juri', 'papertrade'];
export const ALL_PARTS = [...PARTS, 'koin']; // koin: rincian per koin, bahan mengobrol (terlalu panjang untuk dibacakan utuh)
const MAX_COINS = 15;
const NAMES = { p_lgbm: 'LightGBM', p_rf: 'Random Forest', p_lr: 'Regresi Logistik', p_combo: 'Gabungan ketiganya' };

const num = (n, d = 0) => Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: d });
const usd = (n) => `${num(Math.abs(n), 2)} dolar`;
const pct = (a, b) => `${num((a / b) * 100)} persen`;
// Hasil Haiku ditulis untuk dibaca mata: buang tanda baca hias dan emoji supaya enak didengar
const plain = (s) => String(s ?? '').replace(/[*_#`<>|•\p{Extended_Pictographic}\uFE0F]/gu, ' ').replace(/\s+/g, ' ').trim();
const cut = (s, n) => {
  if (s.length <= n) return s;
  const head = s.slice(0, n);
  const end = head.lastIndexOf('. ');
  return end > n / 2 ? head.slice(0, end + 1) : head.replace(/\s+\S*$/, '') + ', dan seterusnya.';
};
const clock = (ts) => {
  const d = new Date(ts + 7 * 3600e3).toISOString();
  return `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)} pukul ${d.slice(11, 16).replace(':', '.')} WIB`;
};

function trades(who, r) {
  if (!r.n) return `${who}: tidak ada trade yang selesai dalam 24 jam terakhir${r.open ? `, ${r.open} masih terbuka` : ''}.`;
  return `${who}: ${r.n} trade selesai dalam 24 jam terakhir, ${r.win} untung dan ${r.n - r.win} rugi, hasil bersih ${r.pnl >= 0 ? 'untung' : 'rugi'} ${usd(r.pnl)}${r.open ? `, ${r.open} masih terbuka` : ''}.`;
}

function detektor({ samples }, now) {
  const day = samples.filter((r) => r.sampled_at >= now - DAY && r.sampled_at <= now);
  if (!day.length) return ['Detektor: belum ada sinyal yang tercatat dalam 24 jam terakhir.'];
  const n = (l) => day.filter((r) => r.label === l).length;
  return [`Detektor: ${day.length} sinyal dalam 24 jam terakhir. ${n('tp')} kena target untung 50 persen lebih dulu, ${n('sl')} kena batas rugi 30 persen atau rug lebih dulu, ${n('none')} tidak kena keduanya, dan ${n('open')} masih berjalan.`];
}

function haiku({ haikuRows, haikuSummary, journal, report }, now) {
  const day = journal.filter((r) => r.decided_at >= now - DAY && r.decided_at <= now);
  const v = (x) => day.filter((r) => r.verdict === x).length;
  return [
    day.length ? `Haiku menilai ${day.length} kali dalam 24 jam terakhir: ${v('kuat')} kuat, ${v('sedang')} sedang, ${v('lemah')} lemah, dan ${v('tolak')} ditolak.` : 'Haiku: belum ada penilaian dalam 24 jam terakhir.',
    trades('Paper trade Haiku', recap(haikuRows, now)),
    `Nilai akun Haiku sekarang ${usd(haikuSummary.equityUsd)} dari modal ${usd(haikuSummary.startUsd)}.`,
    report ? `Evaluasi diri Haiku tanggal ${report.day.split('-').reverse().join('-')}: ${cut(plain(report.summary), 500)}` : 'Evaluasi diri Haiku belum ada.',
  ];
}

function juri({ stats, market, preds, target }) {
  const sig = stats.tp + stats.sl + stats.none;
  const mkt = market.tp + market.sl + market.none;
  const out = [`Tiga juri masih mode bayangan. Data belajar yang sudah ada hasilnya ${sig + mkt} koin dari target ${target}.`];
  if (sig) out.push(`Patokan: dari ${sig} koin bersinyal, ${stats.tp} atau ${pct(stats.tp, sig)} kena target untung lebih dulu.`);
  // Hanya penilaian yang dikunci sebelum hasilnya diketahui
  const done = preds.filter((r) => r.label !== 'open');
  if (!done.length) return [...out, 'Belum ada penilaian juri yang hasilnya sudah jelas, jadi juri belum bisa dinilai.'];
  out.push(`Penilaian juri yang hasilnya sudah jelas: ${done.length} koin.`);
  for (const [k, name] of Object.entries(NAMES)) {
    const yes = done.filter((r) => r[k] != null && r[k] >= 0.5);
    const tp = yes.filter((r) => r.label === 'tp').length;
    out.push(yes.length ? `${name} menyetujui ${yes.length} koin, ${tp} atau ${pct(tp, yes.length)} kena target untung.` : `${name} belum menyetujui koin mana pun.`);
  }
  if (done.length < 100) out.push('Jumlahnya masih sedikit, jadi angka juri belum bisa dijadikan pegangan.');
  return out;
}

function papertrade({ paperRows, paperSummary }, now) {
  return [trades('Paper trade kamu', recap(paperRows, now)), `Nilai akunmu sekarang ${usd(paperSummary.equityUsd)}.`];
}

// Nama koin ditulis pembuat koin: hanya huruf dan angka yang diteruskan ke AI
const sym = (s) => String(s ?? '').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20) || 'tanpa nama';
const RESULT = { tp: 'kena target untung 50 persen lebih dulu', sl: 'kena batas rugi 30 persen atau rug lebih dulu', none: 'tidak kena target maupun batas rugi', open: 'masih berjalan' };

function koin({ samples, journal, preds }, now) {
  const day = samples.filter((r) => r.sampled_at >= now - DAY && r.sampled_at <= now).sort((a, b) => b.sampled_at - a.sampled_at);
  if (!day.length) return ['Rincian koin: belum ada koin bersinyal dalam 24 jam terakhir.'];
  const note = new Map();
  for (const r of journal) if (!note.has(r.mint)) note.set(r.mint, r); // terbaru dulu: penilaian ulang menang
  const pred = new Map(preds.map((r) => [r.mint, r]));
  const out = [`Rincian ${Math.min(day.length, MAX_COINS)} koin bersinyal terbaru dari ${day.length} dalam 24 jam terakhir:`];
  for (const r of day.slice(0, MAX_COINS)) {
    const h = note.get(r.mint), p = pred.get(r.mint);
    out.push([
      `Koin ${sym(r.symbol)}, sinyal ${clock(r.sampled_at)}: ${RESULT[r.label] || RESULT.open}`,
      r.max_mult ? `, tertinggi ${num(r.max_mult, 1)} kali harga sinyal.` : '.',
      h ? ` Haiku memberi label ${h.verdict}, alasannya: ${cut(plain(h.reason), 220)}` : ' Haiku tidak menilai koin ini.',
      p?.p_combo != null ? ` Tiga juri memberi peluang gabungan ${pct(p.p_combo, 1)}.` : '',
    ].join(''));
  }
  return out;
}

// Koin yang ada di kolom "Sedang bersinyal" saat ini. Juri ditulis beli/tolak/ragu, bukan angka peluang.
const MAX_LIVE = 8;
function sinyal({ live = [], journal, preds }) {
  if (!live.length) return ['Sedang bersinyal: tidak ada koin saat ini.'];
  const note = new Map();
  for (const r of journal) if (!note.has(r.mint)) note.set(r.mint, r);
  const pred = new Map(preds.map((r) => [r.mint, r]));
  const out = [`Sedang bersinyal: ${live.length} koin saat ini${live.length > MAX_LIVE ? `, ini ${MAX_LIVE} yang pertama` : ''}.`];
  for (const c of live.slice(0, MAX_LIVE)) {
    const h = note.get(c.mint), p = pred.get(c.mint);
    out.push([
      `Koin ${sym(c.symbol)}: label detektor ${c.tier || 'belum ada'}.`,
      h ? ` Haiku memberi label ${h.verdict}, alasannya: ${cut(plain(h.reason), 160)}` : ' Haiku belum menilai koin ini.',
      p ? ` Keputusan tiga juri: ${p.ragu ? 'ragu' : p.buy ? 'beli' : 'tolak'}.` : ' Tiga juri belum menilai koin ini.',
    ].join(''));
  }
  return out;
}

const BUILD = { detektor, haiku, juri, papertrade, koin, sinyal };

// part: 'ringkasan' (halaman /ringkasan: koin yang sedang bersinyal + semua), salah satu ALL_PARTS, 'semua' (untuk dibacakan), atau 'ngobrol' (semua + rincian koin, bahan tanya jawab). Mengembalikan null kalau bagiannya tidak dikenal.
export function briefText(data, part = 'semua', now = Date.now()) {
  const list = part === 'ringkasan' ? ['sinyal', ...PARTS] : part === 'semua' ? PARTS : part === 'ngobrol' ? ALL_PARTS : ALL_PARTS.includes(part) ? [part] : null;
  if (!list) return null;
  return [`Evaluasi MEME INTELLIGENCE, data ${clock(data.dataAt || now)}.`, ...list.flatMap((p) => BUILD[p](data, now))].join('\n') + '\n';
}

// Halaman /ringkasan: HTML jadi tanpa JavaScript, supaya pembaca web AI di HP (mis. Qwen) langsung mendapat isinya
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function briefHtml(data, now = Date.now()) {
  const lines = briefText(data, 'ringkasan', now).trim().split('\n');
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ringkasan MEME INTELLIGENCE</title>
<style>body{max-width:680px;margin:0 auto;padding:20px;font:17px/1.6 system-ui,sans-serif;background:#0b0f0d;color:#e8efe9}h1{font-size:22px}</style>
</head><body><h1>Ringkasan MEME INTELLIGENCE</h1>
${lines.map((l) => `<p>${esc(l)}</p>`).join('\n')}
</body></html>
`;
}
