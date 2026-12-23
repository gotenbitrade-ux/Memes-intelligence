// Halaman LEARNING CENTER (/belajar): pusat pembelajaran dan jurnal juri AI (Claude Haiku 5.5).
// Isinya: status & biaya, rapor (apakah Haiku membaik), buku catatan pelajaran, evaluasi harian,
// dan jurnal semua keputusan Haiku beserta alasan dan hasilnya.
// Semua teks dari koin dan dari Haiku di-escape: teks koin ditulis pembuat koin (bisa penipu).
import { PASSED } from './haiku-store.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const usd = (n) => {
  n = Number(n) || 0;
  if (n >= 1e6) return '$' + (n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' jt';
  if (n >= 1e3) return '$' + (n / 1e3).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + 'K';
  return '$' + n.toLocaleString('id-ID', { maximumFractionDigits: 0 });
};
const cents = (n) => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const pct = (x) => (x == null ? '–' : Math.round(x * 100) + '%');
const when = (ts) => {
  const d = new Date((ts || 0) + 7 * 3600e3);
  return d.toISOString().slice(5, 10).split('-').reverse().join('/') + ' ' + d.toISOString().slice(11, 16);
};
const LABEL = { kuat: ['🟢 KUAT', 'g'], sedang: ['🟡 SEDANG', 'y'], lemah: ['⚪ LEMAH', 'd'], tolak: ['🔴 DITOLAK', 'r'] };
const OUT = { win: ['berhasil', 'g'], loss: ['anjlok', 'r'], open: ['belum jelas', 'd'] };

function tile(title, big, sub, cls = '') {
  return `<div class="tile ${cls}"><span>${title}</span><b>${big}</b><small>${sub}</small></div>`;
}

function rapor(m, cfg) {
  const few = (r) => (r.done < cfg.minSamplesForLesson ? ` · sampel ${r.done}, belum bisa dipercaya` : '');
  const target = m.passed.rate == null ? '' : m.passed.rate >= 0.7 ? 'g' : m.passed.rate >= 0.5 ? 'y' : 'r';
  const diff = m.passed.rate != null && m.detector.rate != null ? m.passed.rate - m.detector.rate : null;
  return `<div class="tiles">
    ${tile('Lolos Haiku, tidak anjlok', pct(m.passed.rate), `target 50–70% · ${m.passed.notDump}/${m.passed.done} selesai${few(m.passed)}`, target)}
    ${tile('KUAT vs SEDANG', `${pct(m.kuat.rate)} <i>vs</i> ${pct(m.sedang.rate)}`, 'KUAT harus lebih sering berhasil, kalau tidak, penilaian dirinya belum bisa dipercaya')}
    ${tile(`Ditolak tapi naik ≥ ${cfg.missedMult}x`, String(m.missed), 'peluang terlewat · idealnya makin sedikit', m.missed ? 'y' : '')}
    ${tile('Haiku vs detektor saja', diff == null ? '–' : (diff >= 0 ? '+' : '') + Math.round(diff * 100) + ' poin', `detektor tanpa Haiku: ${pct(m.detector.rate)} (${m.detector.done} sinyal)`, diff == null ? '' : diff > 0 ? 'g' : 'r')}
  </div>
  <p class="note">Dihitung dari ${m.judged} koin yang dinilai Haiku dalam ${m.days} hari terakhir. "Tidak anjlok" = tidak turun 30% dari MC saat dinilai sebelum sempat naik 30% (sama dengan evaluasi detektor).</p>`;
}

function lessonList(lessons, cfg) {
  if (!lessons.length) return '<div class="empty">Belum ada pelajaran. Pelajaran pertama muncul dari evaluasi harian, setelah satu jenis setup punya minimal ' + cfg.minSamplesForLesson + ' koin.</div>';
  const group = (st) => lessons.filter((l) => l.status === st);
  const item = (l) => `<li class="lesson ${esc(l.status)}"><div>${esc(l.text)}</div>
    <small>${l.setup ? '🏷️ ' + esc(l.setup) + ' · ' : ''}${l.evidence ? '📊 ' + esc(l.evidence) + ' · ' : ''}${l.samples ? l.samples + ' koin · ' : ''}${when(l.updated_at || l.created_at)}${l.note ? ' · 📝 ' + esc(l.note) : ''}</small>${l.status === 'usulan' ? `<div class="acts"><button data-id="${l.id}" data-a="setujui">✅ Setujui</button><button data-id="${l.id}" data-a="buang">🗑️ Buang</button></div>` : l.status === 'aktif' ? `<div class="acts"><button data-id="${l.id}" data-a="buang">🗑️ Buang</button></div>` : ''}</li>`;
  const active = group('aktif');
  const prop = group('usulan');
  const gone = group('dibuang');
  return `<h3>✅ Aktif <small>${active.length}/${cfg.maxLessons}</small></h3>
    ${active.length ? `<ul>${active.map(item).join('')}</ul>` : '<p class="note">Belum ada pelajaran aktif.</p>'}
    ${prop.length ? `<h3>⏳ Usulan menunggu persetujuanmu <small>${prop.length}</small></h3><ul>${prop.map(item).join('')}</ul>` : ''}
    ${gone.length ? `<details><summary>🗑️ Dibuang karena terbukti salah (${gone.length})</summary><ul>${gone.map(item).join('')}</ul></details>` : ''}`;
}

function reportList(reports) {
  if (!reports.length) return '<div class="empty">Belum ada evaluasi harian. Evaluasi pertama dibuat sehari setelah Haiku aktif.</div>';
  return reports.map((r) => `<details class="report"${r === reports[0] ? ' open' : ''}><summary>📅 ${esc(r.day)}</summary>
    <p>${esc(r.summary).replace(/\n/g, '<br>')}</p>
    ${r.proposals.length ? `<b class="sub">Usulan perubahan aturan detektor</b><ul>${r.proposals.map((p) => `<li>${esc(typeof p === 'string' ? p : p.text || JSON.stringify(p))}</li>`).join('')}</ul><p class="note">Usulan tidak otomatis dipakai. Kamu yang memutuskan.</p>` : ''}
  </details>`).join('');
}

function journalCard(j, cfg) {
  const [lab, lc] = LABEL[j.verdict] || LABEL.tolak;
  const [out, oc] = OUT[j.outcome] || OUT.open;
  const passed = PASSED.has(j.verdict);
  const missed = !passed && j.mult >= cfg.missedMult;
  const kind = [passed ? 'lolos' : 'tolak', missed ? 'terlewat' : ''].join(' ');
  const img = j.image_url ? `<img src="${esc(j.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : esc((j.symbol || '?').slice(0, 2));
  const flags = j.red_flags.length ? `<div class="flags">${j.red_flags.map((f) => `<span>${esc(f)}</span>`).join('')}</div>` : '';
  return `<article class="j ${kind}" data-k="${kind}">
    <div class="jh"><div class="im">${img}</div>
      <div class="who"><b>${esc(j.symbol || '?')}</b><small>${esc(j.name || '')} · ${when(j.decided_at)}${j.again ? ' · 🔁 penilaian ulang' : ''}</small></div>
      <span class="pill ${lc}">${lab}</span></div>
    <div class="kv">
      <div><span>MC saat dinilai</span><b>${usd(j.mcap)}</b></div>
      <div><span>Naik maks</span><b class="${j.mult >= 2 ? 'g' : ''}">${j.mult.toFixed(2)}x</b></div>
      <div><span>Hasil</span><b class="${oc}">${missed ? '😬 terlewat' : out}</b></div>
      <div><span>Detektor</span><b>${esc((j.detector_tier || '–').toUpperCase())}</b></div>
    </div>
    ${j.setup ? `<div class="setup">🏷️ ${esc(j.setup)}</div>` : ''}
    <p class="why">${esc(j.reason) || '<i>tanpa alasan</i>'}</p>
    ${flags}
    ${j.invalidation ? `<p class="inv">❌ Salah kalau: ${esc(j.invalidation)}</p>` : ''}
    <div class="lnks"><a href="https://pump.fun/coin/${esc(j.mint)}" target="_blank" rel="noopener">💊 pump.fun</a>${j.pair_url ? ` · <a href="${esc(j.pair_url)}" target="_blank" rel="noopener">📊 chart</a>` : ''}</div>
  </article>`;
}

function haikuPaperSection(hp, cfg) {
  if (!hp) return '';
  const s = hp.summary;
  const m = hp.manual || {};
  const money = (n) => (n >= 0 ? '+' : '−') + '$' + Math.abs(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
  const pc = (n) => (n >= 0 ? '+' : '') + Math.round(n || 0) + '%';
  const row = (p) => `<div class="hp ${p.status}"><div class="jh"><div class="im">${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : esc((p.symbol || '?').slice(0, 2))}</div>
      <div class="who"><b>${esc(p.symbol)}</b><small>${when(p.opened_at)} · ${esc((p.verdict || '').toUpperCase())} · modal $${p.size_usd}</small></div>
      <b class="${p.pnl_usd >= 0 ? 'g' : 'r'}">${pc(p.pnl_pct)}</b></div>
    <p class="why">💬 ${esc(p.reason) || '<i>tanpa alasan</i>'}</p>
    <small class="d">${p.status === 'open' ? `terbuka · puncak ${pc(p.peak_pct)}` : `${esc(p.exit_reason)} · ${when(p.closed_at)} · puncak ${pc(p.peak_pct)}`}</small></div>`;
  const pc2 = cfg.paper;
  return `<section>
  <h2>🤖 Paper trade Haiku <small>dompet virtual sendiri, terpisah dari punyamu</small></h2>
  <div class="tiles">
    ${tile('Haiku', money(s.pnlUsd), `ekuitas $${Math.round(s.equityUsd).toLocaleString('id-ID')} · ${s.open} terbuka · ${s.closed} selesai · menang ${pct(s.winRate)}`, s.pnlUsd >= 0 ? 'g' : 'r')}
    ${tile('Kamu (manual)', money(m.totalPnlUsd), `ekuitas $${Math.round(m.equityUsd || 0).toLocaleString('id-ID')} · ${m.open || 0} terbuka · ${m.closed || 0} selesai · menang ${pct(m.winRate)}`, (m.totalPnlUsd || 0) >= 0 ? 'g' : 'r')}
  </div>
  <p class="note">Haiku masuk otomatis saat memberi label KUAT ($${pc2.sizeKuatUsd}) atau SEDANG ($${pc2.sizeSedangUsd}). Keluar dengan aturan tetap: untung ≥ +${pc2.takeProfitPct}%, rugi ≤ ${pc2.stopLossPct}%, atau ${pc2.maxHoldMs / 3600e3} jam. Biaya + slippage sama denganmu, jadi hasilnya bisa dibandingkan adil. Keputusan beli tetap di tanganmu.</p>
  ${hp.list.length ? `<div class="jl">${hp.list.slice(0, 60).map(row).join('')}</div>` : '<div class="empty">Belum ada posisi. Haiku masuk saat memberi label KUAT atau SEDANG.</div>'}
</section>`;
}

// Data latih juri ML: hanya pencatatan, belum ada model yang menilai
function mlSection(ml) {
  if (!ml) return '';
  return `<section>
  <h2>🧪 Data latih juri ML <small>pencatatan saja, belum menilai</small></h2>
  <div class="mini">
    <div><span>Dicatat saat sinyal</span><b>${ml.live}</b> <small class="d">${ml.liveLabeled} sudah ada hasil</small></div>
    <div><span>Salinan sinyal lama</span><b>${ml.backfill}</b></div>
    <div><span>TP +50% dulu</span><b class="g">${ml.tp}</b></div>
    <div><span>SL -30% / rug dulu</span><b class="r">${ml.sl}</b></div>
    <div><span>Tidak kena keduanya</span><b>${ml.none}</b> <small class="d">${ml.open} masih berjalan</small></div>
    ${ml.lulus ? `<div><span>Foto pasar semua koin lulus</span><b>${ml.lulus.total}</b> <small class="d">${ml.lulus.liveLabeled} sudah ada hasil</small></div>` : ''}
  </div>
  <p class="note">Tiap koin bersinyal dicatat sekali dengan data yang sama dengan Haiku, lalu diikuti 24 jam. Tiga juri ML (LightGBM, Random Forest, regresi logistik) dilatih ulang tiap malam dan menilai dalam mode bayangan; paper trade mereka baru dipertimbangkan di sekitar 400–500 sampel. Penilaian bayangan ketiga juri ada di halaman <a href="/juri">🎓 3 Juri</a>.</p>
</section>`;
}

export function learningHtml({ cfg, usage, metrics, lessons, reports, journal, overBudget, pin = false, hp = null, ml = null }) {
  const t = usage.today;
  const status = !cfg.enabled
    ? `<span class="pill d">⏸️ Belum aktif</span><p class="note">Haiku menyala setelah <b>ANTHROPIC_API_KEY</b> diisi di Variables server (Railway). Jangan tempel key di chat atau di kode.</p>`
    : overBudget
      ? `<span class="pill y">🛑 Berhenti otomatis</span><p class="note">Batas harian tercapai. Haiku istirahat sampai 00.00 WIB; detektor tetap jalan tanpa juri. Kalau ini sering terjadi, cek apakah ada bug di detektor.</p>`
      : `<span class="pill g">🟢 Aktif</span><p class="note">Menilai koin yang lolos syarat angka detektor. Satu koin dinilai satu kali, plus maksimal satu penilaian ulang kalau detektor naik ke KUAT dengan data lebih lengkap.</p>`;
  const passedN = journal.filter((j) => PASSED.has(j.verdict)).length;
  const missedN = journal.filter((j) => !PASSED.has(j.verdict) && j.mult >= cfg.missedMult).length;
  const costRows = usage.days.length
    ? `<table><tr><th>Tanggal</th><th>Panggilan</th><th>Biaya</th></tr>${usage.days.map((d) => `<tr><td>${d.day}</td><td>${d.calls}</td><td>${cents(d.cost)}</td></tr>`).join('')}</table>`
    : '<p class="note">Belum ada pemakaian.</p>';

  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e0f11"><title>Learning Center · MEME INTELLIGENCE</title>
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
  h2 { font-size:16px; margin:0 0 8px; } h3 { font-size:14px; margin:12px 0 6px; } h3 small, h2 small { color:var(--dim); font-weight:600; }
  .note { color:var(--dim); font-size:12px; margin:6px 0 0; }
  .note b { color:var(--text); }
  .pill { display:inline-block; font-size:11px; font-weight:800; letter-spacing:.03em; padding:3px 9px; border-radius:999px; white-space:nowrap; }
  .pill.g { background:var(--green-d); color:var(--green); } .pill.y { background:var(--yellow-d); color:var(--yellow); }
  .pill.r { background:var(--red-d); color:var(--red); } .pill.d { background:var(--card2); color:var(--dim); }
  .g { color:var(--green); } .r { color:var(--red); } .y { color:var(--yellow); } .d { color:var(--dim); }
  .tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(190px, 1fr)); gap:8px; margin-top:8px; }
  .tile { background:var(--card2); border-radius:11px; padding:10px 12px; border:1px solid transparent; }
  .tile span { display:block; color:var(--dim); font-size:11px; } .tile b { display:block; font-size:20px; margin:2px 0; } .tile b i { font-style:normal; color:var(--dim); font-size:13px; }
  .tile small { color:var(--dim2); font-size:11px; }
  .tile.g { border-color:rgba(92,242,154,.35); } .tile.g b { color:var(--green); } .tile.y b { color:var(--yellow); } .tile.r b { color:var(--red); }
  .steps { margin:0; padding-left:20px; } .steps li { margin:5px 0; }
  ul { margin:0; padding-left:18px; } .lesson { margin:8px 0; } .lesson small { display:block; color:var(--dim); font-size:11px; }
  .lesson.usulan div { color:var(--yellow); } .lesson.dibuang div { color:var(--dim); text-decoration:line-through; }
  details { margin-top:8px; } summary { cursor:pointer; color:var(--dim); font-weight:700; }
  .report { background:var(--card2); border-radius:10px; padding:8px 12px; } .report summary { color:var(--text); } .sub { font-size:12px; }
  .empty { text-align:center; color:var(--dim); padding:22px 12px; border:1px dashed var(--line); border-radius:12px; font-size:13px; }
  .row { display:flex; gap:10px; flex-wrap:wrap; align-items:center; }
  .mini { display:flex; gap:14px; flex-wrap:wrap; margin-top:10px; } .mini div span { display:block; color:var(--dim); font-size:11px; } .mini div b { font-size:16px; }
  table { width:100%; border-collapse:collapse; margin-top:8px; font-size:13px; } th, td { text-align:left; padding:6px 4px; border-bottom:1px solid var(--line); } th { color:var(--dim); font-weight:600; font-size:11px; }
  .filters { display:flex; gap:6px; overflow-x:auto; margin:8px 0 10px; scrollbar-width:none; }
  .filters button { flex:0 0 auto; border:1px solid var(--line); background:transparent; color:var(--dim); padding:6px 12px; border-radius:999px; font:inherit; font-weight:600; font-size:12px; cursor:pointer; }
  .filters button.on { background:var(--green); color:#06130c; border-color:var(--green); }
  .jl { display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:10px; }
  .j { background:var(--card2); border:1px solid var(--line); border-radius:12px; padding:11px; display:flex; flex-direction:column; gap:8px; }
  .j.terlewat { border-color:rgba(255,210,92,.45); }
  .jh { display:flex; gap:10px; align-items:center; } .who { flex:1; min-width:0; } .who b { display:block; } .who small { color:var(--dim); font-size:11px; display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .im { width:42px; height:42px; flex:0 0 42px; border-radius:10px; background:var(--card); display:grid; place-items:center; font-weight:800; color:var(--dim); overflow:hidden; } .im img { width:100%; height:100%; object-fit:cover; }
  .kv { display:grid; grid-template-columns:repeat(4, 1fr); gap:5px; } .kv div { background:var(--card); border-radius:8px; padding:5px 7px; min-width:0; }
  .kv span { display:block; color:var(--dim2); font-size:10px; } .kv b { font-size:12px; white-space:nowrap; }
  .setup { font-size:12px; color:var(--dim); } .why { margin:0; font-size:13px; } .inv { margin:0; font-size:12px; color:var(--dim); }
  .flags { display:flex; flex-wrap:wrap; gap:5px; } .flags span { font-size:11px; padding:2px 8px; border-radius:999px; background:var(--red-d); color:var(--red); }
  .acts { display:flex; gap:6px; margin-top:6px; } .acts button { border:1px solid var(--line); background:var(--card2); color:var(--text); border-radius:8px; padding:4px 10px; font:inherit; font-size:12px; cursor:pointer; }
  .hp { background:var(--card2); border:1px solid var(--line); border-radius:12px; padding:11px; display:flex; flex-direction:column; gap:6px; } .hp.closed { opacity:.85; }
  .dl { display:inline-block; margin-top:10px; background:var(--green); color:#06130c; font-weight:800; text-decoration:none; padding:9px 16px; border-radius:10px; }
  .lnks { font-size:11px; color:var(--dim2); } .lnks a { color:var(--dim); text-decoration:none; }
</style></head><body>
<div class="top"><a href="/" aria-label="kembali">‹</a><div><b>📚 Learning Center</b><small>Pusat belajar & jurnal juri AI · Claude Haiku 5.5</small></div><a class="rl" href="/api/belajar/export" title="Unduh data belajar">⬇️</a><a class="rl" style="margin-left:0" href="/aturan" title="Aturan detektor">📖</a></div>
<main>

<section>
  <h2>🤖 Status juri AI</h2>
  <div class="row">${status}</div>
  <div class="mini">
    <div><span>Biaya hari ini</span><b>${cents(t.cost)}</b> <small class="d">/ batas $${cfg.dailyBudgetUsd.toFixed(2)}</small></div>
    <div><span>Panggilan hari ini</span><b>${t.calls}</b> <small class="d">/ ${cfg.maxCallsPerDay}</small></div>
    <div><span>Biaya 7 hari</span><b>${cents(usage.week.cost)}</b></div>
    <div><span>Gagal 7 hari</span><b class="${usage.week.errors ? 'r' : ''}">${usage.week.errors}</b></div>
    <div><span>Model</span><b style="font-size:13px">${esc(cfg.model)}</b></div>
  </div>
</section>

<section>
  <h2>📈 Rapor 7 hari <small>apakah Haiku membaik?</small></h2>
  ${rapor(metrics, cfg)}
</section>

${haikuPaperSection(hp, cfg)}

${mlSection(ml)}

<section>
  <h2>🧭 Cara Haiku belajar</h2>
  <ol class="steps">
    <li><b>Menilai.</b> Koin yang lolos syarat angka detektor dikirim ke Haiku. Ia memberi label KUAT / SEDANG / LEMAH / DITOLAK, plus jenis setup, alasan, tanda bahaya, dan kapan penilaiannya dianggap salah.</li>
    <li><b>Bertindak.</b> Koin yang ia beri KUAT/SEDANG langsung ia beli di paper trade miliknya sendiri. Label SEDANG dan KUAT darinya (atau dari detektor) juga dikirim ke Telegram-mu; keputusan beli tetap di tanganmu.</li>
    <li><b>Mencatat.</b> Semua keputusan masuk jurnal di bawah, termasuk koin yang ia tolak. Harganya diikuti 48 jam untuk tahu ia benar atau salah.</li>
    <li><b>Mengevaluasi.</b> Tiap hari pukul ${cfg.evalAt} WIB Haiku otomatis membaca jurnal, paper trade-mu, dan paper trade miliknya sendiri, lalu menulis laporan, mengirimnya ke Telegram-mu, dan mengusulkan pelajaran baru. Pelajaran hanya dibuat dari setup yang punya minimal ${cfg.minSamplesForLesson} koin, supaya tidak belajar dari kebetulan.</li>
    <li><b>Memakai lagi.</b> Pelajaran yang kamu setujui di sini atau lewat Telegram (maksimal ${cfg.maxLessons}) dibaca Haiku sebelum menilai koin berikutnya. Pelajaran yang terbukti salah dibuang, tidak ditumpuk.</li>
  </ol>
  <p class="note">Otak Haiku tidak berubah. Yang berkembang adalah buku catatannya. Teks dari koin (nama, deskripsi) diperlakukan sebagai data yang dicurigai, bukan perintah, dan label KUAT tetap wajib lolos syarat angka detektor.</p>
</section>

<section>
  <h2>📒 Buku catatan Haiku</h2>
  ${lessonList(lessons, cfg)}
</section>

<section>
  <h2>🗓️ Evaluasi harian</h2>
  ${reportList(reports)}
</section>

<section>
  <h2>📝 Jurnal keputusan <small>${journal.length} penilaian</small></h2>
  <div class="filters">
    <button class="on" data-f="">Semua <small>${journal.length}</small></button>
    <button data-f="lolos">Diloloskan <small>${passedN}</small></button>
    <button data-f="tolak">Ditolak <small>${journal.length - passedN}</small></button>
    <button data-f="terlewat">😬 Terlewat (≥ ${cfg.missedMult}x) <small>${missedN}</small></button>
  </div>
  ${journal.length ? `<div class="jl" id="jl">${journal.map((j) => journalCard(j, cfg)).join('')}</div>` : '<div class="empty">Jurnal masih kosong. Setelah Haiku aktif, setiap koin yang ia nilai muncul di sini beserta alasannya.</div>'}
</section>

<section>
  <h2>⬇️ Unduh data belajar</h2>
  <p class="note">Satu file berisi semua jurnal, pelajaran, evaluasi harian, paper trade Haiku & milikmu, dan catatan sinyal. Simpan sebagai cadangan. Kalau nanti juri diganti model lain (mis. Opus), datanya tetap di database dan langsung dilanjutkan; file ini juga bisa diberikan ke model lain sebagai pengalaman awal. API key tidak ikut di file.</p>
  <a class="dl" href="/api/belajar/export">⬇️ Unduh data (JSON)</a>
</section>

<section>
  <h2>💰 Biaya per hari <small>7 hari terakhir</small></h2>
  ${costRows}
  <p class="note">Harga ${esc(cfg.model)}: $${cfg.priceInPerM.toFixed(2)} per 1 juta token input, $${cfg.priceOutPerM.toFixed(2)} per 1 juta token output. Stop otomatis di $${cfg.dailyBudgetUsd.toFixed(2)} atau ${cfg.maxCallsPerDay} panggilan per hari.</p>
</section>

</main>
<script>
  const NEED_PIN = ${pin ? 'true' : 'false'};
  document.querySelectorAll('.acts button').forEach((b) => b.onclick = async () => {
    const pin = NEED_PIN ? prompt('Masukkan PIN') : '';
    if (NEED_PIN && pin === null) return;
    b.disabled = true;
    const r = await fetch('/api/lessons', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: b.dataset.id, action: b.dataset.a, pin }) }).then((x) => x.json()).catch(() => ({ error: 'Gagal terhubung.' }));
    if (r.error) { alert(r.error); b.disabled = false; } else location.reload();
  });
  document.querySelectorAll('.filters button').forEach((b) => b.onclick = () => {
    document.querySelectorAll('.filters button').forEach((x) => x.classList.toggle('on', x === b));
    const f = b.dataset.f;
    document.querySelectorAll('#jl .j').forEach((el) => { el.style.display = !f || el.dataset.k.split(' ').includes(f) ? '' : 'none'; });
  });
</script>
</body></html>`;
}
