// MESIN: nyala terus di server. Versi GRATIS, fokus koin yang SUDAH LULUS ke PumpSwap.
// 1. Dengerin PumpPortal (gratis): koin yang lulus dari bonding curve.
// 2. Tiap menit, cek aktivitas semua koin lulus lewat DexScreener (gratis), selama 24 jam.
// 3. Tiap cek, nilai ulang: kandidat kuat / kandidat / dipantau, plus tanda waspada.
// Jalankan: npm run detector
import { config } from './config.js';
import { createTracker } from './tracker.js';
import { openDb } from './db.js';
import { batch } from './tx.js';
import { fetchSnapshots } from './dexscreener.js';
import { createPaper } from './paper.js';
import { createSmart } from './smart.js';
import { discoverTrending } from './discover.js';
import { checkHolders, makeRpc, onlyFlat } from './holders.js';
import { createOrigins } from './origins.js';
import { createBurns } from './burns.js';
import { createTelegram } from './telegram.js';
import { createLabelNotifier } from './label-notify.js';
import { createSmartCoins } from './smartcoins.js';
import { checkBuy } from './buy-check.js';
import { createSmartNotifier } from './smart-notify.js';
import { createHaikuStore } from './haiku-store.js';
import { createJudge, rejudgeInfo } from './haiku.js';
import { createEvalNotifier } from './eval-notify.js';
import { createLinkCheck } from './links.js';
import { createProjectInfo } from './project-info.js';
import { createHaikuPaper } from './haiku-paper.js';
import { createMlData } from './ml-data.js';
import { createMlJury } from './ml-jury.js';
import { coinPayload } from './haiku.js';
import { marketPayload } from './ml-features.js';

const store = openDb(config.dbPath);
const tracker = createTracker(config);
const paper = createPaper(store.db, config.paper);
const smart = createSmart(store.db);
const smartCoins = createSmartCoins(store.db);
const haiku = createHaikuStore(store.db, config.haiku);
const haikuPaper = createHaikuPaper(store.db, config.haiku.paper, config.paper.costPct);
const judge = createJudge({
  store: haiku, cfg: config.haiku, log: (...a) => console.log(new Date().toISOString(), ...a),
  hasLinks: createLinkCheck({ rpc: makeRpc() }),
  // Setelah Haiku menilai: masuk paper trade milik Haiku (KUAT/SEDANG), lalu label dikirim ke Telegram
  onDecision: async (m, d) => {
    // Label akhir di web = yang lebih rendah antara detektor dan Haiku
    const c = tracker.setAiVerdict(m.mint, d.verdict);
    if (c) store.setFinalTier(m.mint, c.bestTier);
    // Penilaian ulang tidak pernah membuka posisi baru (hanya boleh menurunkan label)
    const opened = d.again ? null : haikuPaper.open({ ...m, ...d });
    const paper = opened ? (d.verdict === 'kuat' ? config.haiku.paper.sizeKuatUsd : config.haiku.paper.sizeSedangUsd) : 0;
    // Telegram: label SEDANG/KUAT dari detektor ATAU Haiku, satu pesan per koin
    const fresh = c ? tracker.metrics(c) : { ...m, aiVerdict: d.verdict };
    await labelNotify.check(fresh, { reason: d.reason, setup: d.setup, redFlags: d.redFlags, paper }).catch((e) => log('telegram error', e?.message || e));
  },
});
// Data latih juri ML: hanya mencatat (paket data sama dengan Haiku + hasil 24 jam), tidak mengubah keputusan apa pun
const mlData = createMlData(store.db);
const mlMarket = createMlData(store.db, { kind: 'lulus' }); // foto data pasar SEMUA koin lulus, khusus 3 juri (tanpa RPC)
const mlJury = createMlJury(store.db); // 3 juri mode bayangan: hanya menilai dan mencatat
try {
  const n = mlData.backfill();
  if (n) console.log(new Date().toISOString(), `[ML DATA] ${n} sinyal lama disalin sebagai backfill`);
} catch (e) {
  console.log(new Date().toISOString(), '[ML DATA] backfill gagal', e?.message || e);
}
const smartHolderQueue = new Map(); // mint -> pairAddress (koin dibeli smart money, perlu cek holder)
const telegram = createTelegram(store.db, { log: (...a) => console.log(new Date().toISOString(), ...a) });
const SITE_URL = process.env.SITE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : '');
const labelNotify = createLabelNotifier({
  db: store.db, telegram, haiku, haikuEnabled: judge.enabled, siteUrl: SITE_URL, log: (...a) => console.log(new Date().toISOString(), ...a),
});
// Evaluasi harian Haiku (config.haiku.evalAt WIB): jalan sendiri, laporan ke Telegram pemilik
const evalNotify = createEvalNotifier({
  db: store.db, haiku, judge, telegram, cfg: config.haiku, siteUrl: SITE_URL,
  paperRows: () => paper.list(), haikuPaperRows: () => haikuPaper.list(), log: (...a) => console.log(new Date().toISOString(), ...a),
});
telegram.setOwnerHandlers({ onButton: evalNotify.onButton, onText: evalNotify.onText });
if (judge.enabled) setInterval(() => evalNotify.tick(), 60 * 1000);
if (telegram.enabled) {
  setInterval(() => telegram.pollUpdates(), 20000);
  setTimeout(() => telegram.pollUpdates(), 5000);
}

// Pulihkan koin yang masih dalam masa pantau (supaya restart tidak menghapus pantauan)
// Buang koin yang bukan pump.fun (saham xStock, launchpad lain) yang sempat masuk
store.db.exec("UPDATE coins SET status = 'expired' WHERE mint NOT LIKE '%pump' OR name LIKE '%xStock%'");
// Koin lama (lulus lebih dari 24 jam) keluar dari pantauan
store.db.prepare("UPDATE coins SET status = 'expired' WHERE created_at < ?").run(Date.now() - config.keepWatchingMs);
// Koin yang ditandai bot
for (const b of config.blockedSeed || []) store.block(b.mint, b.symbol, 'ditandai bot oleh pemilik');
for (const m of store.blockedMints()) tracker.block(m);
const restored = store.loadActive(Date.now() - config.keepWatchingMs);
for (const row of restored) tracker.restore(row);

let ws = null;
let reconnectDelay = 1000;
let counters = { graduated: 0, apiCalls: 0, discovered: 0 };
const debugSeen = {};

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}
log(`restored ${restored.length} coins from database`);

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function connect() {
  log('connecting', config.wsUrl);
  // Cukup SATU koneksi. Banyak koneksi bisa diblokir.
  ws = new WebSocket(config.wsUrl);

  ws.addEventListener('open', () => {
    log('connected');
    reconnectDelay = 1000;
    send({ method: 'subscribeMigration' }); // gratis
  });

  ws.addEventListener('message', (msg) => {
    let ev;
    try {
      ev = JSON.parse(typeof msg.data === 'string' ? msg.data : msg.data.toString());
    } catch {
      return;
    }
    const kind = ev?.txType || (ev?.mint ? 'mint-no-txType' : 'other');
    debugSeen[kind] = (debugSeen[kind] || 0) + 1;
    if (debugSeen[kind] <= 2) log('sample', kind, JSON.stringify(ev).slice(0, 300));
    if (!ev?.mint) return;
    if (ev.txType === 'migrate' || kind === 'mint-no-txType') {
      if (tracker.onMigration(ev)) counters.graduated++;
    }
  });

  const current = ws;
  let retrying = false;
  const retry = (why) => {
    if (retrying || ws !== current) return;
    retrying = true;
    log(`${why}, retry in ${reconnectDelay / 1000}s`);
    try {
      current.close();
    } catch {}
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 60000);
  };
  ws.addEventListener('close', () => retry('disconnected'));
  ws.addEventListener('error', (e) => retry('ws error ' + (e?.message || '')));
}

// Cek DexScreener tiap menit; satu putaran selesai dulu baru putaran berikutnya.
let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    // Ambil daftar bot terbaru (bisa ditambah dari web kapan saja)
    for (const m of store.blockedMints()) if (!tracker.blocked.has(m)) tracker.block(m);
    // Koin yang dipantau + koin yang masih dipegang di paper trade (walau masa pantau habis)
    const mints = [...new Set([...tracker.coins.keys(), ...paper.openMints(), ...haikuPaper.openMints()])];
    if (mints.length) {
      const { snapshots, requests, errors } = await fetchSnapshots(mints);
      counters.apiCalls += requests;
      // Semua tulisan satu putaran digabung jadi satu commit, supaya web tidak tertahan
      batch(store.db, () => { for (const [mint, snap] of snapshots) {
        paper.setPrice(mint, snap.priceUsd, snap.marketCapUsd);
        haiku.track(mint, snap.marketCapUsd); // ikuti hasil koin yang sudah dinilai Haiku
        const exit = haikuPaper.onPrice(mint, snap.priceUsd, snap.marketCapUsd); // aturan keluar paper trade Haiku
        if (exit) log(`[HAIKU PAPER] keluar ${snap.symbol || mint.slice(0, 6)} · ${exit}`);
        const before = tracker.coins.get(mint)?.status;
        // Setelah restart: pakai lagi penilaian Haiku yang sudah ada di jurnal
        const known = tracker.coins.get(mint);
        if (known && !known.aiVerdict && known.signalAt) known.aiVerdict = haiku.verdictOf(mint);
        if (snap.rugged && store.markRug(mint)) log(`[RUG] ${snap.symbol} ${mint} likuiditas dicabut`);
        store.trackScreened(mint, snap.marketCapUsd, snap.rugged);
        mlData.track(mint, snap.marketCapUsd, snap.rugged);
        mlMarket.track(mint, snap.marketCapUsd, snap.rugged);
        const c = tracker.onSnapshot(mint, snap);
        if (c) {
          // 3 juri juga menilai semua koin lulus di umur ~20 menit, dari data pasar DexScreener yang sudah ada (0 panggilan RPC)
          const m = tracker.metrics(c);
          if (mlMarket.wants(m)) {
            try {
              const payload = marketPayload(m);
              if (mlMarket.record(m, payload)) mlJury.judge(mint, m.symbol, payload, Date.now(), 'lulus');
            } catch (e) {
              log('[ML PASAR] gagal mencatat', e?.message || e);
            }
          }
        }
        if (c && !c.signalAt && onlyFlat(c.holderBad)) store.logScreened(tracker.metrics(c));
        if (c?.honeypot) {
          // Honeypot dikeluarkan permanen, sinyal lamanya tercatat sebagai tidak berlaku
          store.block(mint, c.symbol || snap.symbol || '', 'honeypot: banyak beli, hampir tidak ada yang bisa jual');
          tracker.block(mint);
          log(`[HONEYPOT] ${c.symbol || snap.symbol} ${mint} dikeluarkan`);
          continue;
        }
        if (c && c.signalAt) {
          const m = tracker.metrics(c);
          store.logSignal(m);
          store.trackSignal(m);
          if (mlData.wants(m)) {
            try {
              const payload = coinPayload(m, smart.attach([{ mint }])[0]?.smart || []);
              if (mlData.record(m, payload)) {
                const p = mlJury.judge(mint, m.symbol, payload);
                log(`[ML DATA] dicatat ${m.symbol} ${mint}` + (p ? ` · juri bayangan ${Math.round(p.combo * 100)}%${p.ragu ? ' ragu' : ''}` : ''));
              }
            } catch (e) {
              log('[ML DATA] gagal mencatat', e?.message || e);
            }
          }
          // Juri AI: tiap koin bersinyal dinilai Haiku satu kali (tidak menunggu, tidak menghambat detektor)
          if (judge.enabled && c.status !== 'watching' && !haiku.hasJudged(mint)) judge.judge(m, smart.attach([{ mint }])[0]?.smart || []);
          // Penilaian ulang (maks satu kali): detektor KUAT dengan data lebih lengkap, tapi label tertahan penilaian lama
          else if (judge.enabled && c.status !== 'watching' && c.aiVerdict && c.aiVerdict !== 'kuat' && haiku.canRejudge(mint, rejudgeInfo(m))) {
            judge.judge(m, smart.attach([{ mint }])[0]?.smart || [], { again: true });
          }
          // Telegram: label SEDANG/KUAT dari detektor (atau Haiku), satu pesan per koin
          if (c.status !== 'watching') labelNotify.check(m).catch((e) => log('telegram error', e?.message || e));
        } else if (!c) {
          // Koin sudah tidak dipantau tapi pernah bersinyal: hasilnya tetap diikuti 24 jam lagi
          store.trackSignal({ mint, marketCapUsd: snap.marketCapUsd, status: '', imageUrl: snap.imageUrl, pairAddress: snap.pairAddress });
        }
        if (c && c.status !== before && c.status !== 'watching') {
          const m = tracker.metrics(c);
          log(`[${m.status.toUpperCase()}] ${m.symbol} ${m.mint} buys5m=${m.buys5m} vol5m=$${m.volume5mUsd} avg=$${m.avgTrade5mUsd} mcap=$${m.marketCapUsd} flags=${m.flags.join('|')}`);
        }
      } });
      log(`poll: coins=${mints.length} found=${snapshots.size} requests=${requests} errors=${errors}`);
    }
  } catch (e) {
    log('poll error', e?.message || e);
  } finally {
    polling = false;
  }
}
setInterval(poll, config.pollMs);
setTimeout(poll, 5000);

// Cek holder (gratis, RPC Solana) untuk koin yang hampir bersinyal. Satu koin per giliran.
const holderRpc = makeRpc();
const burns = createBurns(store.db); // pembakaran koin oleh dev (hanya tanda)
const origins = createOrigins(store.db); // sumber dana wallet, disimpan supaya tidak dicek berulang
let checkingHolders = false;
async function holderWorker() {
  if (checkingHolders || !config.holders?.enabled) return;
  const now = Date.now();
  const c = [...tracker.coins.values()].find((x) => x.needHolderCheck && !(x.holderRetryAt > now));
  if (!c) {
    // Tidak ada koin detektor yang antre: cek holder koin yang dibeli smart money
    const next = smartHolderQueue.entries().next().value;
    if (!next) return;
    const [mint, pair] = next;
    smartHolderQueue.delete(mint);
    checkingHolders = true;
    try {
      const h = await checkHolders(mint, pair, { rpc: holderRpc, suspects: config.suspectWallets, origins, burns });
      smartCoins.saveHolders(mint, h);
      log(`holders(smart) ${mint.slice(0, 6)} top10=${h.top10Pct}% dev=${h.devPct}% bundle=${h.bundleSize} cluster=${h.clusterSize}`);
    } catch (e) {
      log('holders(smart) error', mint.slice(0, 6), e?.message || e);
    } finally {
      checkingHolders = false;
    }
    return;
  }
  checkingHolders = true;
  c.needHolderCheck = false;
  try {
    const pair = c.snap?.pairAddress || '';
    const h = await checkHolders(c.mint, pair, { rpc: holderRpc, suspects: config.suspectWallets, origins, burns });
    c.holders = h;
    c.holderFails = 0;
    if (h.poolOk === false) log(`[POOL PALSU] ${c.symbol} ${c.mint} ditolak: ${h.poolWhy}`);
    else log(`holders ${c.symbol} pool=resmi sumber=${h.fundersKnown}/${h.holdersChecked} umur=${h.agesKnown} slot=${h.slotsKnown} bursa=${h.serviceFunded} komplotan=${h.suspects} top10=${h.top10Pct}% max=${h.maxHolderPct}% dev=${h.devPct}% bundle=${h.bundleSize} cluster=${h.clusterSize} devFunded=${h.devFunded} fresh=${h.freshWallets}/${h.holdersChecked}${h.burnedPct >= 0.1 ? ` dibakar=${h.burnedPct}% dev=${h.devBurnError || (h.devBurnedPct ?? '-') + '%'}` : ''}`);
    if (c.snap) tracker.onSnapshot(c.mint, c.snap);
  } catch (e) {
    log('holders error', c.symbol, e?.message || e);
    c.holderFails = (c.holderFails || 0) + 1;
    c.holderRetryAt = Date.now() + 60000;
    // Mode longgar: setelah 2x gagal, sinyal boleh jalan dengan tanda "holder belum dicek"
    if (!config.holders.strict && c.holderFails >= 2 && e?.poolOk && c.holders?.poolOk === undefined) {
      c.holders = { at: Date.now(), unchecked: true, poolOk: true, error: String(e?.message || e).slice(0, 120) };
      c.holderFails = 0;
      if (c.snap) tracker.onSnapshot(c.mint, c.snap);
    }
  } finally {
    checkingHolders = false;
  }
}
setInterval(holderWorker, 3000);

// Penjelasan project + tesis rumor untuk koin di halaman "Sedang bersinyal" (sekali per koin, hanya bacaan)
const projectInfo = createProjectInfo({ db: store.db, judge, haiku, cfg: config.haiku, rpc: makeRpc(), log });
setInterval(() => projectInfo.tick(store.listCoins({ view: 'live', limit: 50, maxAgeMs: config.keepWatchingMs })), 15000);

// Cari koin trending di PumpSwap (GeckoTerminal, gratis), termasuk yang lulus sebelum mesin menyala.
let discovering = false;
async function discover() {
  if (discovering) return;
  discovering = true;
  try {
    const r = await discoverTrending({ pages: config.discover.pages });
    let added = 0;
    for (const info of r.coins) if (tracker.onDiscover(info)) added++;
    counters.discovered += added;
    log(`discover: trending=${r.coins.length} baru=${added} requests=${r.requests} errors=${r.errors}${r.lastError ? ' last=' + r.lastError : ''}`);
  } catch (e) {
    log('discover error', e?.message || e);
  } finally {
    discovering = false;
  }
}
if (config.discover.enabled) {
  setInterval(discover, config.discover.everyMs);
  setTimeout(discover, 3000);
}

// Pindai koin yang baru dibeli smart money (48 jam terakhir): harga, honeypot, holder
async function refreshSmartCoins() {
  const buys = smart.recentBuys(Date.now() - 48 * 3600e3).slice(0, 150);
  if (!buys.length) return;
  const { snapshots } = await fetchSnapshots(buys.map((b) => b.mint));
  const now = Date.now();
  for (const [mint, snap] of snapshots) {
    smartCoins.saveSnap(mint, snap);
    if (snap.dexId === 'pumpswap' && snap.pairAddress && now - smartCoins.holdersAt(mint) > 2 * 3600e3) smartHolderQueue.set(mint, snap.pairAddress);
    // Koin lulus < 24 jam ikut dipantau detektor biasa
    if (snap.dexId === 'pumpswap' && snap.pairCreatedAt) tracker.onDiscover({ mint, graduatedAt: snap.pairCreatedAt, pool: snap.pairAddress, name: snap.name, source: 'smart' }, now);
  }
  log(`smartcoins: ${buys.length} koin dibeli smart money, ${snapshots.size} punya data, antre cek holder ${smartHolderQueue.size}`);
}

// Cek isi wallet smart money, satu putaran selesai dulu baru putaran berikutnya
let scanning = false;
async function smartScan() {
  if (scanning) return;
  scanning = true;
  try {
    const watched = [...new Set([...tracker.coins.keys(), ...paper.openMints()])];
    const r = await smart.scan(watched, { log });
    if (r.wallets) log(`smart: selesai, wallets=${r.wallets} cocok=${r.hits}`);
    await refreshSmartCoins();
  } catch (e) {
    log('smart error', e?.message || e);
  } finally {
    scanning = false;
  }
}
// Telegram: smart money membeli koin baru
const smartNotifier = createSmartNotifier({
  smart, smartCoins, telegram, cfg: config, siteUrl: SITE_URL, log,
  verifyBuy: (wallet, mint) => checkBuy(holderRpc, wallet, mint),
  isBlocked: (mint) => store.blockedMints().includes(mint),
});
setInterval(() => smartNotifier.run(), config.smartNotify.everyMs);
setInterval(smartScan, config.smartScanMs);
setTimeout(smartScan, 15000);

let lastOrigins = 0;
setInterval(() => {
  // ~500 koin disimpan dalam satu commit (dulu satu per satu = ratusan kali tulis ke disk tiap 15 detik)
  batch(store.db, () => {
    for (const m of tracker.expire()) store.saveCoin(m);
    tracker.trimToLimit(config.maxActive);
    for (const m of tracker.all()) store.saveCoin(m);
  });
  const o = origins.stats();
  if (o.deep + o.shallow !== lastOrigins) log(`origins: dalam=${o.deep} dangkal=${o.shallow} cache=${o.cache} kredit=${o.credits}${o.lastError ? ' last=' + o.lastError : ''}`);
  lastOrigins = o.deep + o.shallow;
  store.saveStat(counters.graduated, counters.apiCalls, tracker.coins.size);
  log(`tick: graduated=${counters.graduated} discovered=${counters.discovered} apiCalls=${counters.apiCalls} watching=${tracker.coins.size} seen=${JSON.stringify(debugSeen)}`);
  counters = { graduated: 0, apiCalls: 0, discovered: 0 };
}, config.tickMs);

connect();
