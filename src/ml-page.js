// Halaman 3 JURI (/juri): LightGBM, Random Forest, regresi logistik dalam MODE BAYANGAN.
// Mereka menilai tiap koin baru, tapi belum dipakai: tidak membeli dan tidak mengubah label.
// Teks dari koin (simbol) ditulis pembuat koin, jadi selalu di-escape.
import { WEIGHTS, BUY_PROB, RAGU_SPREAD, RAGU_ZONE, TARGET_ROWS } from './ml-jury.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const pct = (x) => (x == null ? '–' : Math.round(x * 100) + '%');
const usd = (n) => {
  n = Number(n) || 0;
  if (n >= 1e6) return '$' + (n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' jt';
  if (n >= 1e3) return '$' + (n / 1e3).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + 'K';
  return '$' + n.toLocaleString('id-ID', { maximumFractionDigits: 0 });
};
const when = (ts) => {
  if (!ts) return '–';
  const d = new Date(ts + 7 * 3600e3).toISOString();
  return d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + d.slice(11, 16);
};
const OUT = { tp: ['TP +50%', 'g'], sl: ['SL / rug', 'r'], none: ['tidak kena', 'd'], open: ['berjalan', 'd'] };
const NAMES = { lgbm: 'LightGBM', rf: 'Random Forest', lr: 'Regresi logistik', combo: 'Gabungan' };

function scoreTiles(s) {
  if (!s.graded) return '<div class="empty">Belum ada penilaian yang hasilnya sudah jelas. Skor muncul 24 jam setelah penilaian pertama (atau lebih cepat kalau koin kena TP/SL).</div>';
  const tile = (k) => {
    const x = s[k];
    const cls = x.acc == null ? '' : x.acc >= 0.6 ? 'g' : x.acc < 0.5 ? 'r' : 'y';
    return `<div class="tile ${cls}"><span>${NAMES[k]}</span><b>${pct(x.acc)}</b><small>${x.right}/${x.n} tebakan benar${x.brier != null ? ` · Brier ${x.brier.toFixed(3)}` : ''}</small></div>`;
  };
  return `<div class="tiles">${['combo', 'lgbm', 'rf', 'lr'].map(tile).join('')}</div>
  <p class="note">"Benar" = peluang ≥ 50% dan koin kena TP +50% lebih dulu, atau peluang &lt; 50% dan tidak. Pembanding: tebak "selalu gagal" benar ${pct(s.base == null ? null : 1 - s.base)}. Brier makin kecil makin baik (0 = sempurna, 0,25 = setara menebak 50%).
  Koin yang akan dibeli (gabungan ≥ ${pct(BUY_PROB)}, tidak ragu): <b>${s.buys.n}</b>, kena TP <b>${s.buys.tp}</b>. Ragu: ${s.ragu}.</p>`;
}

function predRows(preds) {
  if (!preds.length) return '<div class="empty">Belum ada koin yang dinilai. Penilaian bayangan dimulai setelah model pertama dilatih (tiap malam 03.00 WIB).</div>';
  const cell = (p) => (p == null ? '<td class="d">–</td>' : `<td class="${p >= 0.5 ? 'g' : 'd'}">${pct(p)}</td>`);
  return `<div class="scroll"><table><tr><th>Koin</th><th>Dinilai</th><th>MC</th><th>LGBM</th><th>RF</th><th>LogReg</th><th>Gabungan</th><th>Hasil</th></tr>
  ${preds.map((r) => {
    const [t, c] = OUT[r.label] || OUT.open;
    const tag = (r.ragu ? ' <span class="pill y">ragu</span>' : r.buy ? ' <span class="pill g">akan beli</span>' : '') + (r.excluded ? ` <span class="pill d" title="tidak dipakai untuk latihan dan skor">disaring: ${esc(r.excluded)}</span>` : '');
    return `<tr><td><a href="https://pump.fun/coin/${esc(r.mint)}" target="_blank" rel="noopener">${esc(r.symbol || r.mint.slice(0, 6))}</a></td><td>${when(r.at)}</td><td>${r.mcap ? usd(r.mcap) : '–'}</td>${cell(r.p_lgbm)}${cell(r.p_rf)}${cell(r.p_lr)}<td><b>${pct(r.p_combo)}</b>${tag}</td><td class="${c}">${t}${r.max_mult ? ` <small class="d">${r.max_mult.toFixed(2)}x</small>` : ''}</td></tr>`;
  }).join('')}</table></div>`;
}

export function juriHtml({ data, market = null, model, score, scoreMarket = null, scoreMarketAll = null, preds, predsMarket = [] }) {
  const labeledSig = data.tp + data.sl + data.none;
  const labeledMkt = market ? market.tp + market.sl + market.none : 0;
  const labeled = labeledSig + labeledMkt;
  const goal = TARGET_ROWS[0];
  const progress = Math.min(100, Math.round((labeled / goal) * 100));
  const h = model?.holdout || null;
  const ho = h && h.n
    ? `<p class="note">Uji model terakhir di ${h.n} koin terbaru yang disisihkan (tidak ikut dilatih): ${['lgbm', 'rf', 'lr', 'combo'].filter((k) => h[k]).map((k) => `${NAMES[k]} ${pct(h[k].acc)}`).join(' · ')}. Angka ini kecil sampelnya, jadi masih goyang.${model.signal_weight ? ` Saat latihan, satu catatan koin bersinyal dihitung ${String(Math.round(model.signal_weight * 10) / 10).replace('.', ',')} kali, supaya tidak tenggelam oleh foto semua koin lulus.` : ''}</p>${model.holdout_sinyal?.n ? `<p class="note">Khusus ${model.holdout_sinyal.n} koin bersinyal di bagian uji: ${['lgbm', 'rf', 'lr', 'combo'].filter((k) => model.holdout_sinyal[k]).map((k) => `${NAMES[k]} ${pct(model.holdout_sinyal[k].acc)}`).join(' · ')}.</p>` : ''}`
    : '';
  const modelLine = model
    ? `<div class="mini"><div><span>Versi model</span><b>#${model.id}</b></div><div><span>Dilatih</span><b>${when(model.created_at)} WIB</b></div><div><span>Dari data</span><b>${model.trained_rows}</b> <small class="d">${model.positives} kena TP</small></div></div>${ho}`
    : '<p class="note">Belum ada model. Pelatih berjalan tiap malam pukul 03.00 WIB dan butuh minimal 30 koin yang hasilnya sudah jelas.</p>';
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e0f11"><title>3 Juri · MEME INTELLIGENCE</title>
<style>
  :root { --bg:#0e0f11; --card:#16181c; --card2:#1c1f25; --line:#262a31; --text:#f1f3f5; --dim:#8b93a1; --dim2:#5d6470;
    --green:#5cf29a; --green-d:#1f3b2b; --red:#ff5c6c; --red-d:#3b1f24; --yellow:#ffd25c; --yellow-d:#3a321c; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.55 Inter, ui-sans-serif, system-ui, -apple-system, sans-serif; }
  a { color:inherit; }
  .top { position:sticky; top:0; z-index:5; background:rgba(14,15,17,.95); border-bottom:1px solid var(--line); padding:12px 16px; display:flex; align-items:center; gap:12px; }
  .top a { text-decoration:none; font-size:26px; line-height:1; } .top b { font-size:16px; } .top small { display:block; color:var(--dim); font-size:11px; font-weight:500; }
  .top .rl { margin-left:auto; font-size:18px; border:1px solid var(--line); border-radius:9px; padding:4px 6px; }
  main { max-width:900px; margin:0 auto; padding:14px 16px 60px; }
  section { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:14px 16px; margin:12px 0; }
  h2 { font-size:16px; margin:0 0 8px; } h2 small { color:var(--dim); font-weight:600; }
  .note { color:var(--dim); font-size:12px; margin:6px 0 0; } .note b { color:var(--text); }
  .pill { display:inline-block; font-size:10px; font-weight:800; padding:2px 7px; border-radius:999px; white-space:nowrap; }
  .pill.g { background:var(--green-d); color:var(--green); } .pill.y { background:var(--yellow-d); color:var(--yellow); } .pill.d { background:var(--card2); color:var(--dim); }
  .g { color:var(--green); } .r { color:var(--red); } .y { color:var(--yellow); } .d { color:var(--dim); }
  .banner { background:var(--yellow-d); color:var(--yellow); border-radius:12px; padding:10px 14px; font-weight:700; font-size:13px; margin:12px 0 0; }
  .tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:8px; margin-top:8px; }
  .tile { background:var(--card2); border-radius:11px; padding:10px 12px; border:1px solid transparent; }
  .tile span { display:block; color:var(--dim); font-size:11px; } .tile b { display:block; font-size:20px; margin:2px 0; } .tile small { color:var(--dim2); font-size:11px; }
  .tile.g b { color:var(--green); } .tile.y b { color:var(--yellow); } .tile.r b { color:var(--red); }
  .bar { height:10px; background:var(--card2); border-radius:999px; overflow:hidden; margin:8px 0 4px; } .bar i { display:block; height:100%; background:var(--green); }
  .mini { display:flex; gap:14px; flex-wrap:wrap; margin-top:10px; } .mini div span { display:block; color:var(--dim); font-size:11px; } .mini div b { font-size:16px; }
  .scroll { overflow-x:auto; } table { width:100%; border-collapse:collapse; margin-top:8px; font-size:13px; white-space:nowrap; }
  th, td { text-align:left; padding:6px 5px; border-bottom:1px solid var(--line); } th { color:var(--dim); font-weight:600; font-size:11px; }
  .empty { text-align:center; color:var(--dim); padding:22px 12px; border:1px dashed var(--line); border-radius:12px; font-size:13px; }
  .steps { margin:0; padding-left:20px; } .steps li { margin:5px 0; }
</style></head><body>
<div class="top"><a href="/" aria-label="kembali">‹</a><div><b>🎓 3 Juri</b><small>LightGBM · Random Forest · Regresi logistik · mode bayangan</small></div><a class="rl" href="/belajar" title="Learning Center (Haiku)">📚</a></div>
<main>
<div class="banner">⏸️ BELUM DIPAKAI. Ketiga juri hanya menilai dan dicatat. Tidak membeli, tidak mengubah label detektor atau Haiku, tidak mengirim Telegram.</div>

<section>
  <h2>📦 Status belajar</h2>
  <div class="bar"><i style="width:${progress}%"></i></div>
  <p class="note"><b>${labeled}</b> catatan sudah punya hasil dari target ${TARGET_ROWS[0]}–${TARGET_ROWS[1]}.</p>
  <p class="note"><b>Sinyal detektor</b> (data lengkap): ${labeledSig} berhasil dinilai hasilnya (${data.live} dicatat langsung, ${data.backfill} salinan sinyal lama). TP +50% dulu <b class="g">${data.tp}</b> · SL -30% / rug dulu <b class="r">${data.sl}</b> · tidak kena ${data.none} · berjalan ${data.open}.</p>
  ${market ? `<p class="note"><b>Semua koin lulus</b> (data pasar saja, difoto di umur 20–25 menit): ${labeledMkt} sudah ada hasil dari ${market.total}. TP +50% dulu <b class="g">${market.tp}</b> · SL -30% / rug dulu <b class="r">${market.sl}</b> · tidak kena ${market.none} · berjalan ${market.open}.</p>` : ''}
  ${modelLine}
</section>

<section>
  <h2>📊 Skor sementara: koin bersinyal detektor <small>penilaian dibuat sebelum hasilnya diketahui</small></h2>
  ${scoreTiles(score)}
</section>
${scoreMarket ? `<section>
  <h2>📊 Skor sementara: koin lulus yang masih hidup <small>data pasar saja</small></h2>
  ${scoreTiles(scoreMarket)}
  <p class="note">Hanya koin lulus yang MC-nya $3K sampai $10 juta saat difoto. ${scoreMarket.excluded ? `<b>${scoreMarket.excluded}</b> foto lain disaring: sudah mati saat difoto (MC di bawah $3K, hampir pasti gagal sehingga terlalu gampang ditebak) atau MC janggal di atas $10 juta. Foto itu tetap dicatat, tapi tidak dipakai untuk latihan dan skor.` : ''}${scoreMarketAll?.combo?.n ? ` Kalau semua foto ikut dihitung, gabungan benar ${pct(scoreMarketAll.combo.acc)} dan tebak "selalu gagal" ${pct(scoreMarketAll.base == null ? null : 1 - scoreMarketAll.base)}.` : ''} Yang paling penting tetap skor koin bersinyal di atas.</p>
</section>` : ''}

<section>
  <h2>🪙 Nilai bayangan koin bersinyal <small>peluang kena TP +50% sebelum SL -30% dalam 24 jam</small></h2>
  ${predRows(preds)}
  <p class="note">Gabungan = LightGBM ${pct(WEIGHTS.lgbm)} + Random Forest ${pct(WEIGHTS.rf)} + regresi logistik ${pct(WEIGHTS.lr)}. <span class="pill y">ragu</span> = gabungan sudah ${pct(RAGU_ZONE)} atau lebih (dekat ambang beli ${pct(BUY_PROB)}), tapi juri tidak sepakat (ada yang di atas dan di bawah 50%, atau selisihnya ≥ ${pct(RAGU_SPREAD)}). Di bawah ${pct(RAGU_ZONE)} juri dianggap sepakat menolak.</p>
</section>

<section>
  <h2>🌊 Nilai bayangan semua koin lulus <small>umur 20–25 menit, data pasar saja</small></h2>
  ${predRows(predsMarket)}
</section>

<section>
  <h2>🧭 Cara kerjanya</h2>
  <ol class="steps">
    <li><b>Mencatat.</b> Tiap koin yang bersinyal dicatat sekali dengan data yang sama persis dengan yang dikirim ke Haiku. Selain itu, semua koin lulus difoto sekali di umur 20–25 menit memakai data pasar saja (tanpa cek holder, jadi tidak memakai kuota RPC). Semuanya diikuti 24 jam: kena TP +50% dulu, SL -30% / rug dulu, atau tidak kena keduanya.</li>
    <li><b>Belajar tiap malam.</b> Pukul 03.00 WIB layanan pelatih terpisah membaca semua catatan, melatih ulang ketiga juri dari nol, menguji mereka di koin terbaru yang disisihkan, lalu mengirim model baru ke web.</li>
    <li><b>Menilai.</b> Koin bersinyal dinilai ketiganya saat sinyal pertama, dan semua koin lulus dinilai saat difoto. Nilai itu dikunci, lalu dicocokkan dengan hasilnya. Inilah skor yang jujur, karena juri belum pernah melihat koin itu.</li>
    <li><b>Dipakai nanti.</b> Paper trade juri baru dinyalakan setelah datanya sekitar ${TARGET_ROWS[0]}–${TARGET_ROWS[1]} koin dan skornya terbukti lebih baik dari menebak. Keputusan itu tetap di tanganmu.</li>
  </ol>
  <p class="note">Data: <a href="/api/ml/samples">/api/ml/samples</a></p>
</section>
</main></body></html>`;
}
