// MESIN: nyala terus di server. Versi GRATIS.
// 1. Dengerin PumpPortal (gratis): koin baru + koin yang lulus.
// 2. Tiap menit, cek aktivitas semua koin yang dipantau lewat DexScreener (gratis).
// 3. Di menit ke-5, nilai: sepi / kandidat / kandidat kuat. Simpan ke database.
// Jalankan: npm run detector
import { config } from './config.js';
import { createTracker } from './tracker.js';
import { openDb } from './db.js';
import { fetchSnapshots } from './dexscreener.js';

const store = openDb(config.dbPath);
const tracker = createTracker(config);

let ws = null;
let reconnectDelay = 1000;
let counters = { newTokens: 0, apiCalls: 0 };
const debugSeen = {};

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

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
    // Dua langganan ini gratis (tanpa API key)
    send({ method: 'subscribeNewToken' });
    send({ method: 'subscribeMigration' });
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

    if (ev.txType === 'create') {
      if (tracker.onNewToken(ev)) counters.newTokens++;
    } else if (ev.txType === 'migrate' || ev.txType === 'migration' || kind === 'mint-no-txType') {
      tracker.onMigration(ev);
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

// Cek DexScreener tiap menit, satu putaran selesai dulu baru putaran berikutnya.
let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    const mints = [...tracker.coins.keys()];
    if (mints.length) {
      const { snapshots, requests, errors } = await fetchSnapshots(mints);
      counters.apiCalls += requests;
      for (const [mint, snap] of snapshots) tracker.onSnapshot(mint, snap);
      log(`poll: coins=${mints.length} found=${snapshots.size} requests=${requests} errors=${errors}`);
    }
  } catch (e) {
    log('poll error', e?.message || e);
  } finally {
    polling = false;
  }
}
setInterval(poll, config.pollMs);

setInterval(() => {
  const { changed } = tracker.tick();
  for (const m of changed) {
    // Koin sepi tidak perlu disimpan semua; cukup sebagian kecil untuk pembanding.
    if (m.status !== 'dropped' || Math.random() < 0.05) store.saveCoin(m);
    if (m.status === 'strong' || m.status === 'candidate') {
      log(`[${m.status.toUpperCase()}] ${m.symbol} ${m.mint} buys5m=${m.buys5m} vol5m=$${m.volume5mUsd} mcap=$${m.marketCapUsd}`);
    }
  }
  for (const m of tracker.active()) store.saveCoin(m);
  tracker.trimToLimit(config.maxActive);

  store.saveStat(counters.newTokens, counters.apiCalls, tracker.coins.size);
  log(`tick: new=${counters.newTokens} apiCalls=${counters.apiCalls} watching=${tracker.coins.size} seen=${JSON.stringify(debugSeen)}`);
  counters = { newTokens: 0, apiCalls: 0 };
}, config.tickMs);

connect();
