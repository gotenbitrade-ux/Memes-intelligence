// MESIN: nyala terus di server. Dengerin PumpPortal, hitung, simpan ke database.
// Jalankan: npm run detector
import { config } from './config.js';
import { createTracker } from './tracker.js';
import { openDb } from './db.js';

const store = openDb(config.dbPath);
const tracker = createTracker(config);

let ws = null;
let reconnectDelay = 1000;
let counters = { newTokens: 0, trades: 0 };
const debugSeen = {};
let totalMessages = 0; // untuk perkiraan biaya PumpPortal (0.01 SOL / 10.000 pesan)
const startedAt = Date.now();

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

// Kirim langganan/lepas dalam satu paket, bukan satu-satu.
function subscribe(mints) {
  if (mints.length) send({ method: 'subscribeTokenTrade', keys: mints });
}
function unsubscribe(mints) {
  for (let i = 0; i < mints.length; i += 200) {
    send({ method: 'unsubscribeTokenTrade', keys: mints.slice(i, i + 200) });
  }
}

function connect() {
  const url = config.apiKey
    ? `${config.wsUrl}${config.wsUrl.includes('?') ? '&' : '?'}api-key=${encodeURIComponent(config.apiKey)}`
    : config.wsUrl;
  log('connecting', config.wsUrl, config.apiKey ? '(with API key)' : '(NO API key: trade data will not arrive)');
  // Cukup SATU koneksi untuk semuanya. Banyak koneksi bisa diblokir.
  ws = new WebSocket(url);

  ws.addEventListener('open', () => {
    log('connected');
    reconnectDelay = 1000;
    send({ method: 'subscribeNewToken' });
    // Setelah reconnect, langganan ulang koin yang masih dipantau
    const mints = [...tracker.coins.keys()];
    for (let i = 0; i < mints.length; i += 200) subscribe(mints.slice(i, i + 200));
  });

  ws.addEventListener('message', (msg) => {
    let ev;
    try {
      ev = JSON.parse(typeof msg.data === 'string' ? msg.data : msg.data.toString());
    } catch {
      return;
    }
    // Diagnosa: catat beberapa contoh pesan per jenis, supaya kelihatan bentuk data aslinya
    totalMessages++;
    const kind = ev?.txType || (ev?.mint ? 'mint-no-txType' : 'other');
    debugSeen[kind] = (debugSeen[kind] || 0) + 1;
    if (debugSeen[kind] <= 3) log('sample', kind, JSON.stringify(ev).slice(0, 400));

    if (!ev || !ev.mint) return; // pesan konfirmasi langganan, dll.

    if (ev.txType === 'create') {
      const c = tracker.onNewToken(ev);
      if (c) {
        counters.newTokens++;
        subscribe([c.mint]);
      }
    } else if (ev.txType === 'buy' || ev.txType === 'sell') {
      if (tracker.onTrade(ev)) counters.trades++;
    }
  });

  // Kalau koneksi gagal di awal, Node kadang cuma kirim 'error' tanpa 'close',
  // jadi dua-duanya memicu sambung ulang (dijaga supaya tidak dobel).
  const current = ws;
  let retrying = false;
  const retry = (why) => {
    if (retrying || ws !== current) return;
    retrying = true;
    log(`${why}, retry in ${reconnectDelay / 1000}s`);
    try { current.close(); } catch {}
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 60000);
  };
  ws.addEventListener('close', () => retry('disconnected'));
  ws.addEventListener('error', (e) => retry('ws error ' + (e?.message || '')));
}

setInterval(() => {
  const { changed, release } = tracker.tick();
  for (const m of changed) {
    const first = m.status === 'strong' || m.status === 'candidate' || m.status === 'dropped';
    // Koin sepi tidak perlu disimpan semua; cukup yang lolos + sebagian kecil untuk pembanding.
    if (m.status !== 'dropped' || Math.random() < 0.05) store.saveCoin(m, { first });
    if (m.status === 'strong' || m.status === 'candidate') {
      log(`[${m.status.toUpperCase()}] ${m.symbol} ${m.mint} buyers=${m.uniqueBuyers} trades=${m.trades} net=${m.netSol} SOL`);
    }
  }
  // Update terus koin yang masih dipantau
  for (const m of tracker.active()) store.saveCoin(m);

  const trimmed = tracker.trimToLimit(config.maxActive);
  unsubscribe([...release, ...trimmed]);

  store.saveStat(counters.newTokens, counters.trades, tracker.coins.size);
  log(`tick: new=${counters.newTokens} trades=${counters.trades} watching=${tracker.coins.size} seen=${JSON.stringify(debugSeen)}`);
  const hours = (Date.now() - startedAt) / 3.6e6;
  if (hours > 0.05) {
    const perDay = (totalMessages / hours) * 24;
    log(`cost: msgs=${totalMessages} ~${Math.round(perDay)}/day ~${(perDay / 10000 * 0.01).toFixed(3)} SOL/day`);
  }
  counters = { newTokens: 0, trades: 0 };
}, config.tickMs);

connect();
