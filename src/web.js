// ETALASE: baca database dan menampilkan, plus tombol paper trade manual.
// Jalankan: npm run web
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { config } from './config.js';
import { openDb } from './db.js';
import { createPaper } from './paper.js';
import { createSmart, resolveWallet } from './smart.js';
import { outcome, summarize, maxMult } from './evaluate.js';
import { rulesHtml, CHANGELOG } from './rules-page.js';
import { createSmartCoins, judgeSmartCoin } from './smartcoins.js';
import { createHaikuStore } from './haiku-store.js';
import { learningHtml } from './learning-page.js';
import { setLessonStatus } from './haiku.js';
import { attachInfo } from './project-info.js';
import { createHaikuPaper } from './haiku-paper.js';
import { createLivePrice, MAX_MANY } from './live-price.js';
import { createMlData, marketExcluded, TP_MULT, SL_MULT, RUG_MCAP, LABEL_WINDOW_MS } from './ml-data.js';
import { createMlJury, TARGET_ROWS } from './ml-jury.js';
import { briefText, briefHtml, ALL_PARTS } from './brief.js';
import { juriHtml } from './ml-page.js';
import { officeData } from './office-data.js';
import { FEATURE_NAMES, FEATURE_VERSION, toFeatures } from './ml-features.js';

const store = openDb(config.dbPath);
const paper = createPaper(store.db, config.paper);
const smart = createSmart(store.db);
const haiku = createHaikuStore(store.db, config.haiku);
const haikuPaper = createHaikuPaper(store.db, config.haiku.paper, config.paper.costPct);
const livePrice = createLivePrice();
const mlData = createMlData(store.db);
const mlMarket = createMlData(store.db, { kind: 'lulus' });
const mlJury = createMlJury(store.db);
// Kunci pengirim model (layanan pelatih ml/train.py). Tanpa kunci, model baru tidak bisa dikirim.
const ML_TOKEN = process.env.ML_TOKEN || '';
const html = readFileSync(new URL('../public/index.html', import.meta.url));
const officePage = readFileSync(new URL('../public/kantor.html', import.meta.url));
// Gambar kantor: ruangan, karyawan duduk, dan karyawan berjalan (dibaca sekali saat mulai)
const officeImages = new Map(['kantor', ...['haiku', 'smart', 'detector'].flatMap((k) => [`kantor-duduk-${k}`, `kantor-jalan-${k}`])]
  .map((f) => [`/${f}.webp`, readFileSync(new URL(`../public/${f}.webp`, import.meta.url))]));
// Versi halaman: berubah tiap deploy, supaya tab lama di HP otomatis muat ulang
const VERSION = String(process.env.RAILWAY_DEPLOYMENT_ID || Date.now());
// Opsional: kalau PAPER_PIN diisi, beli/jual/reset wajib pakai PIN ini
const PIN = process.env.PAPER_PIN || '';

// Ambil harga terbaru dari pool saat tombol diklik (cadangan: DexScreener), supaya tidak pakai harga 1 menit lalu
async function refreshPrice(mint) {
  try {
    const p = await livePrice(mint, { fresh: true });
    if (p) paper.setPrice(mint, p.price, p.mcap);
  } catch {}
}

// Kartu paper trade: nilai posisi terbuka mengikuti harga pool, bukan cek 1 menit sekali
async function refreshOpenPositions() {
  try {
    const mints = paper.openMints();
    if (mints.length) for (const [mint, p] of await livePrice.many(mints)) if (p) paper.setPrice(mint, p.price, p.mcap, p.at);
  } catch {}
}

// TP/SL otomatis paper trade manual: jalan di server, jadi tetap bekerja walau halaman ditutup
let exiting = false;
setInterval(async () => {
  if (exiting) return;
  exiting = true;
  try {
    if (!paper.openMints().length) return;
    await refreshOpenPositions();
    for (const p of paper.autoExit()) console.log(new Date().toISOString(), `[PAPER MANUAL] ${p.exit_reason === 'tp' ? 'TP' : 'SL'} ${p.symbol} ${p.pnl_pct.toFixed(1)}%`);
  } catch (e) {
    console.log(new Date().toISOString(), 'paper autoExit error', e?.message || e);
  } finally {
    exiting = false;
  }
}, config.paper.exitCheckMs);

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET') {
      if (url.pathname === '/api/coins') {
        const view = url.searchParams.get('view') || 'signals';
        const limit = Math.min(Number(url.searchParams.get('limit') || 100), 500);
        const list = smart.attach(store.listCoins({ view, limit, maxAgeMs: config.keepWatchingMs }));
        return json(res, view === 'live' ? attachInfo(store.db, list) : list);
      }
      if (url.pathname === '/api/signals') {
        // Riwayat sinyal tidak berlaku dikirim sebagian (default 50 terbaru), supaya data tiap 10 detik tetap kecil
        const n = Math.max(1, Math.min(Number(url.searchParams.get('invalid')) || 50, 1000));
        const v = signalsView();
        return json(res, { ...v, invalid: v.invalid.slice(0, n), invalidTotal: v.invalid.length });
      }
      if (url.pathname === '/api/coin') {
        // Satu koin (tautan dari Telegram membuka panel beli koin ini)
        const row = store.getCoin(String(url.searchParams.get('mint') || ''));
        return json(res, row ? smart.attach([row])[0] : null);
      }
      if (url.pathname === '/api/price') {
        // Harga langsung untuk panel yang sedang dibuka (hanya koin yang ada di web)
        const mint = String(url.searchParams.get('mint') || '');
        return json(res, store.getCoin(mint) ? await livePrice(mint) : null);
      }
      if (url.pathname === '/api/prices') {
        // Harga langsung untuk koin yang terlihat di daftar (hanya koin yang ada di web)
        const mints = String(url.searchParams.get('mints') || '').split(',').slice(0, MAX_MANY).filter((m) => m && store.getCoin(m));
        return json(res, mints.length ? Object.fromEntries([...await livePrice.many(mints)].filter(([, p]) => p)) : {});
      }
      if (url.pathname === '/api/smartcoins') return json(res, smartCoinsView());
      if (url.pathname === '/api/summary') return json(res, { ...store.summary(), version: VERSION });
      if (url.pathname === '/api/smart') return json(res, smart.list());
      if (url.pathname === '/api/paper') await refreshOpenPositions();
      if (url.pathname === '/api/paper') return json(res, { summary: paper.summary(), positions: paper.list(), cashLog: paper.cashLog(), rechargeUsd: config.paper.rechargeUsd, pin: !!PIN, resetUsd: config.paper.resetBalanceUsd, tpPct: config.paper.takeProfitPct, slPct: config.paper.stopLossPct });
      if (url.pathname === '/api/ml/samples') {
        // Data latih juri ML (untuk layanan pelatih nanti): paket data saat sinyal + hasil 24 jam
        return json(res, mlExport());
      }
      if (url.pathname === '/api/belajar/export') {
        // Unduh semua data belajar (tanpa API key) untuk cadangan atau untuk model AI berikutnya
        const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': `attachment; filename="meme-intelligence-belajar-${day}.json"`,
          'cache-control': 'no-store',
        });
        return res.end(JSON.stringify(exportData(), null, 1));
      }
      if (url.pathname === '/api/ringkas-evaluasi') {
        // Teks polos untuk dibacakan asisten suara. Isinya sama dengan yang sudah tampil di /juri, /belajar, dan tab Paper trade.
        await refreshOpenPositions();
        const text = briefText(briefData(), url.searchParams.get('bagian') || 'semua');
        res.writeHead(text ? 200 : 400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(text || `Bagian tidak dikenal. Pilihan: semua, ngobrol, ${ALL_PARTS.join(', ')}.\n`);
      }
      if (url.pathname === '/ringkasan' || url.pathname === '/ringkasan/') {
        // Isi yang sama dalam HTML tanpa JavaScript, plus koin yang sedang bersinyal (untuk AI pembaca web di HP)
        await refreshOpenPositions();
        const page = briefHtml({ ...briefData(), live: store.listCoins({ view: 'live', limit: 50, maxAgeMs: config.keepWatchingMs }) });
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(page);
      }
      if (url.pathname === '/juri') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(juriHtml({ data: mlData.stats(), market: mlMarket.stats(), model: mlJury.current(), score: mlJury.score(), scoreMarket: mlJury.score(Date.now(), 'lulus'), scoreMarketAll: mlJury.score(Date.now(), 'lulus', { all: true }), preds: mlJury.predictions({ limit: 100 }), predsMarket: mlJury.predictions({ limit: 100, kind: 'lulus' }) }));
      }
      if (url.pathname === '/api/kantor') return json(res, officeView());
      if (url.pathname === '/kantor') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(officePage);
      }
      if (officeImages.has(url.pathname)) {
        res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'public, max-age=3600' });
        return res.end(officeImages.get(url.pathname));
      }
      if (url.pathname === '/belajar') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(learningView());
      }
      if (url.pathname === '/aturan') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(rulesHtml());
      }
      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(html);
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/ml/models') {
      // Model baru dari layanan pelatih. Hanya dengan kunci ML_TOKEN, dan wajib lolos pemeriksaan hitungan.
      if (!ML_TOKEN || req.headers['x-ml-token'] !== ML_TOKEN) return json(res, { error: 'kunci salah' }, 403);
      const body = await readJson(req, 20e6);
      const r = mlJury.saveModel(body);
      if (r.error) console.log(new Date().toISOString(), '[ML JURI] model ditolak:', r.error);
      else console.log(new Date().toISOString(), `[ML JURI] model baru #${r.id} dari ${body.rows} koin`);
      return json(res, r, r.error ? 400 : 200);
    }
    if (req.method === 'POST' && url.pathname === '/api/block') {
      const body = await readJson(req);
      if (PIN && body.pin !== PIN) return json(res, { error: 'PIN salah.' }, 403);
      const coin = store.getCoin(String(body.mint || ''));
      if (!coin) return json(res, { error: 'Koin tidak ditemukan.' }, 400);
      store.block(coin.mint, coin.symbol, 'ditandai bot dari web');
      return json(res, { ok: true, symbol: coin.symbol });
    }
    if (req.method === 'POST' && url.pathname === '/api/lessons') {
      const body = await readJson(req);
      if (PIN && body.pin !== PIN) return json(res, { error: 'PIN salah.' }, 403);
      return json(res, setLessonStatus(store.db, config.haiku, body.id, String(body.action || '')));
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/smart/')) {
      const body = await readJson(req);
      if (PIN && body.pin !== PIN) return json(res, { error: 'PIN salah.' }, 403);
      if (url.pathname === '/api/smart/add') {
        const w = await resolveWallet(body.input);
        smart.add(w.address, body.label || w.username);
        return json(res, { ...w, username: body.label || w.username });
      }
      if (url.pathname === '/api/smart/notify') {
        if (!smart.setNotify(String(body.address || ''), !!body.on)) return json(res, { error: 'Wallet tidak ditemukan.' }, 400);
        return json(res, { ok: true });
      }
      if (url.pathname === '/api/smart/remove') {
        smart.remove(String(body.address || ''));
        return json(res, { ok: true });
      }
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/paper/')) {
      const body = await readJson(req);
      if (PIN && body.pin !== PIN) return json(res, { error: 'PIN salah.' }, 403);
      if (url.pathname === '/api/paper/buy') {
        const coin = store.getCoin(String(body.mint || ''));
        if (!coin) return json(res, { error: 'Koin tidak ada di daftar pantau.' }, 400);
        await refreshPrice(coin.mint);
        return json(res, paper.buy({ mint: coin.mint, symbol: coin.symbol, name: coin.name, signalLevel: coin.best_tier || coin.tier || coin.signal_level || coin.status, pairUrl: coin.pair_url }, body.usd));
      }
      // Jual manual ditiadakan (keputusan pemilik): hanya TP/SL yang menutup posisi, supaya uji sinyal tidak tercampur emosi
      if (url.pathname === '/api/paper/sell') return json(res, { error: 'Jual manual sudah ditiadakan. Posisi ditutup otomatis oleh TP/SL.' }, 403);
      if (url.pathname === '/api/paper/recharge') return json(res, paper.recharge(body.usd));
      if (url.pathname === '/api/paper/reset') {
        paper.reset();
        return json(res, { ok: true });
      }
    }
    res.writeHead(404).end('not found');
  } catch (e) {
    json(res, { error: String(e?.message || e) }, 400);
  }
}).listen(config.port, () => console.log(`web on http://localhost:${config.port}`));

// Riwayat sinyal: yang masih berlaku di atas, yang sudah tidak berlaku (gagal / kedaluwarsa / bot)
// dipisah di bawah dan tetap disimpan sebagai bahan evaluasi.
function signalsView() {
  const now = Date.now();
  const paperByMint = new Map();
  for (const p of paper.list()) {
    const g = paperByMint.get(p.mint) || { size_usd: 0, pnl_usd: 0, open: false };
    g.size_usd += p.size_usd;
    g.pnl_usd += p.pnl_usd;
    g.open = g.open || p.status === 'open';
    paperByMint.set(p.mint, g);
  }
  const rows = store.signalLog().map((r) => {
    const o = outcome(r);
    const tracked = r.created_at && now - r.created_at < config.keepWatchingMs && r.coin_status !== 'expired';
    let reason = '';
    if (r.is_blocked) reason = r.block_reason && r.block_reason.startsWith('honeypot') ? '🍯 honeypot (tidak bisa jual)' : 'ditandai bot';
    else if (r.rugged_at) reason = '🪤 rug: likuiditas dicabut';
    else if (r.best_tier === 'lemah') reason = 'label LEMAH (bukan sinyal)';
    else if (o === 'loss') reason = "anjlok ≥ 30% dari MC sinyal";
    else if (!tracked) reason = 'lewat 24 jam';
    return { ...r, outcome: o, mult: maxMult(r), invalid: !!reason, reason, paper: paperByMint.get(r.mint) || null };
  });
  const validMints = new Set(rows.filter((r) => !r.invalid).map((r) => r.mint));
  const valid = smart.attach(store.listCoins({ view: 'signals', limit: 300, maxAgeMs: config.keepWatchingMs }))
    .filter((c) => validMints.has(c.mint) || !rows.some((r) => r.mint === c.mint));
  // Belajar dari paper trade: ciri rata-rata sinyal di koin yang kamu beli, untung vs rugi
  const avg = (list, f) => { const v = list.map(f).filter((x) => x != null && !Number.isNaN(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const traded = rows.filter((r) => r.paper && !r.backfilled);
  const feat = (list) => ({
    n: list.length,
    age: avg(list, (r) => r.age_min),
    mcap: avg(list, (r) => r.signal_mcap),
    liq: avg(list, (r) => r.liquidity),
    avgTrade: avg(list, (r) => r.avg_trade),
    buyPct: avg(list, (r) => ((r.buys5m || 0) + (r.sells5m || 0) ? (r.buys5m / (r.buys5m + r.sells5m)) * 100 : null)),
    pc5m: avg(list, (r) => r.pc5m),
  });
  const paperEval = {
    total: rows.filter((r) => r.paper).length,
    withData: traded.length,
    profit: feat(traded.filter((r) => r.paper.pnl_usd > 0)),
    loss: feat(traded.filter((r) => r.paper.pnl_usd <= 0)),
  };
  return {
    valid,
    paperEval,
    invalid: rows.filter((r) => r.invalid),
    eval: summarize(rows.filter((r) => !r.is_blocked)),
  };
}

// Semua data belajar dalam satu file. Format ini bisa dibaca model AI lain (mis. Opus) sebagai
// pengalaman awal: jurnal keputusan, pelajaran, evaluasi harian, paper trade Haiku & manual, catatan sinyal.
function exportData() {
  const all = (sql) => store.db.prepare(sql).all();
  return {
    format: 'meme-intelligence-belajar/1',
    exported_at: new Date().toISOString(),
    model: config.haiku.model,
    catatan: 'Data belajar juri AI MEME INTELLIGENCE. Pelajaran berstatus "aktif" sudah disetujui pemilik. Jurnal berisi penilaian, alasan, dan hasil harga setelahnya (peak/low/last MC).',
    aturan: { haiku: config.haiku, detektor_changelog: CHANGELOG },
    pelajaran: haiku.lessons(),
    evaluasi_harian: haiku.reports(1000),
    jurnal: haiku.journal({ limit: 100000 }),
    paper_trade_haiku: { ringkasan: haikuPaper.summary(), posisi: all('SELECT * FROM haiku_paper_positions ORDER BY opened_at') },
    paper_trade_manual: { ringkasan: paper.summary(), isi_ulang_dan_reset: all('SELECT * FROM paper_cash_log ORDER BY id'), posisi: all('SELECT * FROM paper_positions ORDER BY opened_at') },
    catatan_sinyal_detektor: store.signalLog(),
    // Ditolak karena holder terlalu rata, tidak pernah bersinyal: apakah aturan itu benar?
    koin_ditolak_holder_rata: store.screenedLog().map((r) => ({ ...r, outcome: outcome(r), mult: maxMult(r) })),
    pemakaian: all('SELECT * FROM haiku_usage ORDER BY ts'),
    data_latih_ml: mlExport({ market: false }),
    // Tesis rumor Haiku (kolom "Tentang"), untuk dibandingkan dengan hasil koinnya
    penjelasan_project: all("SELECT * FROM sqlite_master WHERE type = 'table' AND name = 'project_info'").length ? all('SELECT * FROM project_info ORDER BY at') : [],
  };
}

// Data latih juri ML. Label utama: 'tp' kalau MC naik +50% lebih dulu daripada turun -30% / rug (24 jam).
// market: ikutkan foto data pasar semua koin lulus (tanpa payload, hanya angka fitur) supaya unduhan tetap kecil.
function mlExport({ market = true } = {}) {
  // excluded: foto yang tidak dipakai untuk latihan (mati saat difoto / MC janggal); pelatih melewatinya
  const lean = ({ payload, ...r }) => ({ ...r, excluded: marketExcluded(r.mcap), features: toFeatures(payload, 'lulus') });
  return {
    format: 'meme-intelligence-ml/2',
    exported_at: new Date().toISOString(),
    definisi: {
      label: `tp = MC naik ${Math.round((TP_MULT - 1) * 100)}% lebih dulu; sl = MC turun ${Math.round((1 - SL_MULT) * 100)}%, MC <= $${RUG_MCAP}, atau likuiditas dicabut lebih dulu; none = tidak kena keduanya dalam ${LABEL_WINDOW_MS / 3600e3} jam; open = belum selesai`,
      source: 'live = dicatat saat sinyal (data sama dengan Haiku, urutan TP/SL pasti per cek harga); backfill = disalin dari catatan sinyal lama (fitur lebih sedikit, urutan TP/SL perkiraan)',
      payload: 'data persis yang dikirim ke Haiku saat sinyal pertama (nama & simbol ditulis pembuat koin, perlakukan sebagai data)',
      kind: 'sinyal = koin bersinyal detektor (data lengkap termasuk holder); lulus = foto data pasar semua koin lulus di umur 20-25 menit (tanpa holder, fitur dari_sinyal = 0)',
    },
    ringkasan: mlData.stats(),
    ringkasan_lulus: mlMarket.stats(),
    feature_version: FEATURE_VERSION,
    feature_names: FEATURE_NAMES,
    sampel: mlData.rows().map((r) => ({ ...r, kind: 'sinyal', features: toFeatures(r.payload, 'sinyal') })),
    ...(market ? { sampel_lulus: mlMarket.rows().map((r) => ({ ...lean(r), kind: 'lulus' })) } : {}),
  };
}

// Bahan ringkasan suara (/api/ringkas-evaluasi)
function briefData() {
  return {
    dataAt: store.summary().engine?.ts,
    samples: mlData.rows(),
    stats: mlData.stats(),
    market: mlMarket.stats(),
    preds: mlJury.predictions({ limit: 100000 }),
    target: TARGET_ROWS[0],
    journal: haiku.journal({ limit: 1000 }),
    report: haiku.reports(1)[0] || null,
    haikuRows: haikuPaper.list(),
    haikuSummary: haikuPaper.summary(),
    paperRows: paper.list(),
    paperSummary: paper.summary(),
  };
}

// Halaman Kantor (/kantor): hanya membaca catatan yang ada. Disimpan 5 detik supaya database tidak dibaca terus-menerus.
let officeCache = null;
function officeView(now = Date.now()) {
  if (officeCache && now - officeCache.now < 5000) return officeCache;
  smartCoinsDb ||= createSmartCoins(store.db);
  const buys = smart.recentBuys(now - 48 * 3600e3).slice(0, 20);
  const info = smartCoinsDb.rows(buys.map((b) => b.mint));
  officeCache = officeData({
    signals: store.signalLog().slice(0, 40),
    screened: store.screenedLog().slice(0, 40),
    journal: haiku.journal({ limit: 20 }),
    preds: mlJury.predictions({ limit: 20 }),
    buys: buys.map((b) => ({ ...b, symbol: info.get(b.mint)?.snap?.symbol || '' })),
    coins: store.listCoins({ view: 'all', limit: 200, maxAgeMs: config.keepWatchingMs }),
    live: store.listCoins({ view: 'live', limit: 50, maxAgeMs: config.keepWatchingMs }),
    engineAt: store.summary().engine?.ts || null,
    now,
  });
  return officeCache;
}

// Learning Center: status, rapor, pelajaran, evaluasi harian, jurnal keputusan Haiku
function learningView() {
  const signals = store.signalLog().map((r) => ({ ...r, outcome: outcome(r) }));
  return learningHtml({
    cfg: config.haiku,
    usage: haiku.usage(),
    overBudget: haiku.overBudget(),
    metrics: haiku.metrics(signals),
    lessons: haiku.lessons(),
    reports: haiku.reports(),
    journal: haiku.journal({ limit: 300 }),
    pin: !!PIN,
    hp: { summary: haikuPaper.summary(), list: haikuPaper.list(), manual: paper.summary() },
    ml: { ...mlData.stats(), lulus: mlMarket.stats() },
  });
}

// Halaman koin yang baru dibeli smart money + hasil pindaian
let smartCoinsDb = null;
function smartCoinsView() {
  smartCoinsDb ||= createSmartCoins(store.db);
  const buys = smart.recentBuys(Date.now() - 48 * 3600e3).slice(0, 150);
  const rows = smartCoinsDb.rows(buys.map((b) => b.mint));
  const blocked = new Set(store.blockedMints());
  return buys.map((b) => {
    const r = rows.get(b.mint) || {};
    const s = r.snap;
    const j = judgeSmartCoin(s, r.holders, config);
    if (blocked.has(b.mint) && j.verdict !== 'bahaya') {
      j.verdict = 'bahaya';
      j.bad.push('🚫 sudah dikeluarkan detektor (bot/honeypot)');
    }
    return {
      mint: b.mint, firstSeen: b.firstSeen, wallets: b.wallets,
      name: s?.name || '', symbol: s?.symbol || '', image_url: s?.imageUrl || '',
      dexId: s?.dexId || '', pairUrl: s?.pairUrl || '', pairCreatedAt: s?.pairCreatedAt || null,
      mcap: s?.marketCapUsd || 0, liquidity: s?.liquidityUsd || 0, pc1h: s?.priceChange1h ?? null, pc5m: s?.priceChange5m ?? null,
      buys5m: s?.buys5m || 0, sells5m: s?.sells5m || 0, vol24h: s?.volume24hUsd || 0,
      holders: r.holders || null, scannedAt: r.scannedAt || null, ...j,
    };
  });
}

function json(res, data, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readJson(req, max = 1e4) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => {
      d += c;
      if (d.length > max) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(d || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}
