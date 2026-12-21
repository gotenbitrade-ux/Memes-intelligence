// SMART MONEY: daftar wallet pilihanmu sendiri.
// Mesin mengecek isi wallet mereka (gratis, lewat RPC publik Solana) dan mencocokkan
// dengan koin yang sedang dipantau. Kalau ada smart wallet yang pegang koin itu,
// kelihatan di kartu koin, lengkap dengan kapan pertama kali terlihat masuk.
//
// Cara tambah wallet: tempel link bagikan profil pump.fun (join.pump.fun/...),
// link profil (pump.fun/profile/...), atau alamat wallet langsung.

import { rpcFromEnv } from './rpc-url.js';
const RPC = rpcFromEnv(process.env.SOLANA_RPC) || 'https://api.mainnet-beta.solana.com';
const TOKEN_PROGRAMS = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', // SPL Token
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', // Token-2022 (koin pump.fun baru)
];
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createSmart(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS smart_wallets (
      address TEXT PRIMARY KEY, username TEXT, added_at INTEGER, last_checked INTEGER, last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS smart_holdings (
      wallet TEXT, mint TEXT, first_seen INTEGER, last_seen INTEGER, amount REAL, holding INTEGER,
      PRIMARY KEY (wallet, mint)
    );
    CREATE INDEX IF NOT EXISTS idx_smart_mint ON smart_holdings(mint);
  `);
  const cols = new Set(db.prepare("SELECT name FROM pragma_table_info('smart_wallets')").all().map((r) => r.name));
  if (!cols.has('token_count')) db.exec('ALTER TABLE smart_wallets ADD COLUMN token_count INTEGER');
  if (!cols.has('full_scanned')) db.exec('ALTER TABLE smart_wallets ADD COLUMN full_scanned INTEGER DEFAULT 0');
  const hcols = new Set(db.prepare("SELECT name FROM pragma_table_info('smart_holdings')").all().map((r) => r.name));
  // baseline = koin yang sudah dipegang saat wallet pertama kali dipindai penuh (bukan pembelian baru)
  if (!hcols.has('baseline')) db.exec('ALTER TABLE smart_holdings ADD COLUMN baseline INTEGER DEFAULT 0');
  // notified_at = kapan pembelian ini dikirim ke Telegram; notify = kapan notifikasi wallet dinyalakan pemilik (0 = mati, bawaan)
  if (!hcols.has('notified_at')) db.exec('ALTER TABLE smart_holdings ADD COLUMN notified_at INTEGER');
  // transfer_amount = jumlah token yang terbukti kiriman (bukan beli); diperiksa lagi hanya kalau jumlahnya bertambah
  if (!hcols.has('transfer_amount')) db.exec('ALTER TABLE smart_holdings ADD COLUMN transfer_amount REAL');
  if (!cols.has('notify')) db.exec('ALTER TABLE smart_wallets ADD COLUMN notify INTEGER DEFAULT 0');
  const q = {
    pending: db.prepare(`SELECT h.mint, h.wallet, h.first_seen, h.amount, w.username FROM smart_holdings h
      JOIN smart_wallets w ON w.address = h.wallet
      WHERE h.baseline = 0 AND h.holding = 1 AND h.notified_at IS NULL AND h.amount > COALESCE(h.transfer_amount, 0) AND h.first_seen >= ? AND w.notify > 0 AND h.first_seen >= w.notify AND h.mint LIKE '%pump'
      ORDER BY h.first_seen`),
    notified: db.prepare('UPDATE smart_holdings SET notified_at = ? WHERE wallet = ? AND mint = ?'),
    transfer: db.prepare('UPDATE smart_holdings SET transfer_amount = ? WHERE wallet = ? AND mint = ?'),
    setNotify: db.prepare('UPDATE smart_wallets SET notify = ? WHERE address = ?'),
    add: db.prepare('INSERT INTO smart_wallets (address, username, added_at) VALUES (?, ?, ?) ON CONFLICT(address) DO UPDATE SET username = excluded.username'),
    remove: db.prepare('DELETE FROM smart_wallets WHERE address = ?'),
    removeH: db.prepare('DELETE FROM smart_holdings WHERE wallet = ?'),
    list: db.prepare(`SELECT w.*, (SELECT COUNT(*) FROM smart_holdings h WHERE h.wallet = w.address AND h.holding = 1) AS holding_count
      FROM smart_wallets w ORDER BY w.added_at DESC`),
    wallets: db.prepare('SELECT address, username FROM smart_wallets ORDER BY COALESCE(last_checked, 0) ASC'),
    checked: db.prepare('UPDATE smart_wallets SET last_checked = ?, last_error = ?, token_count = COALESCE(?, token_count) WHERE address = ?'),
    upsertH: db.prepare(`INSERT INTO smart_holdings (wallet, mint, first_seen, last_seen, amount, holding, baseline) VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(wallet, mint) DO UPDATE SET last_seen = excluded.last_seen, amount = excluded.amount, holding = 1`),
    setFull: db.prepare('UPDATE smart_wallets SET full_scanned = 1 WHERE address = ?'),
    isFull: db.prepare('SELECT full_scanned FROM smart_wallets WHERE address = ?'),
    recent: db.prepare(`SELECT h.mint, h.wallet, h.first_seen, h.last_seen, h.holding, w.username FROM smart_holdings h
      JOIN smart_wallets w ON w.address = h.wallet WHERE h.baseline = 0 AND h.first_seen >= ? ORDER BY h.first_seen DESC`),
    heldBy: db.prepare('SELECT mint FROM smart_holdings WHERE wallet = ? AND holding = 1'),
    exit: db.prepare('UPDATE smart_holdings SET holding = 0, last_seen = ? WHERE wallet = ? AND mint = ?'),
    forMints: db.prepare(`SELECT h.mint, h.wallet, h.first_seen, h.holding, w.username FROM smart_holdings h
      JOIN smart_wallets w ON w.address = h.wallet WHERE h.mint IN (SELECT value FROM json_each(?))`),
  };

  function add(address, username) {
    q.add.run(address, username || '', Date.now());
  }
  function remove(address) {
    q.removeH.run(address);
    q.remove.run(address);
  }
  function list() {
    return q.list.all();
  }

  // Lampirkan info smart money ke daftar koin (untuk tampilan)
  function attach(coins) {
    if (!coins.length) return coins;
    const rows = q.forMints.all(JSON.stringify(coins.map((c) => c.mint)));
    const by = new Map();
    for (const r of rows) {
      if (!by.has(r.mint)) by.set(r.mint, []);
      by.get(r.mint).push({ wallet: r.wallet, username: r.username, firstSeen: r.first_seen, holding: !!r.holding });
    }
    return coins.map((c) => ({ ...c, smart: by.get(c.mint) || [] }));
  }

  // Koin pump.fun yang BARU dibeli smart money (bukan isi lama wallet), sejak waktu tertentu
  function recentBuys(sinceMs) {
    const by = new Map();
    for (const r of q.recent.all(sinceMs)) {
      if (!by.has(r.mint)) by.set(r.mint, { mint: r.mint, firstSeen: r.first_seen, wallets: [] });
      const g = by.get(r.mint);
      g.firstSeen = Math.min(g.firstSeen, r.first_seen);
      g.wallets.push({ wallet: r.wallet, username: r.username, firstSeen: r.first_seen, holding: !!r.holding, lastSeen: r.last_seen });
    }
    return [...by.values()].sort((a, b) => b.firstSeen - a.firstSeen);
  }

  // Pembelian baru yang belum dikirim ke Telegram
  const pendingNotify = (sinceMs) => q.pending.all(sinceMs);
  function markNotified(mint, wallets, at = Date.now()) {
    for (const w of wallets) q.notified.run(at, w, mint);
  }
  const markTransfer = (mint, wallet, amount) => q.transfer.run(amount, wallet, mint);
  const setNotify = (address, on) => q.setNotify.run(on ? Date.now() : 0, address).changes > 0;
  // Semua smart money yang sekarang memegang satu koin
  const holdersOf = (mint) => q.forMints.all(JSON.stringify([mint])).filter((r) => r.holding);

  // Satu putaran cek: tiap wallet, ambil semua token yang dipegang, cocokkan dengan koin dipantau.
  async function scan(watchedMints, { gapMs = 1500, log = () => {} } = {}) {
    const watched = new Set(watchedMints);
    const wallets = q.wallets.all();
    let hits = 0;
    if (wallets.length) log(`smart: mulai cek ${wallets.length} wallet, ${watched.size} koin dipantau`);
    for (const w of wallets) {
      try {
        const held = await holdings(w.address);
        const before = hits;
        const now = Date.now();
        // Pindaian penuh pertama = isi lama wallet (baseline), bukan pembelian baru
        const baseline = q.isFull.get(w.address)?.full_scanned ? 0 : 1;
        for (const [mint, amount] of held) {
          if (!(amount > 0)) continue;
          // Semua koin pump.fun dicatat (untuk halaman koin smart money); yang dipantau dihitung "cocok"
          if (!watched.has(mint) && !mint.endsWith('pump')) continue;
          q.upsertH.run(w.address, mint, now, now, amount, baseline);
          if (watched.has(mint)) hits++;
        }
        if (baseline) q.setFull.run(w.address);
        // Yang tadinya dipegang tapi sekarang tidak = sudah keluar (jual)
        for (const { mint } of q.heldBy.all(w.address)) {
          if (!(held.get(mint) > 0)) q.exit.run(now, w.address, mint);
        }
        q.checked.run(now, null, held.size, w.address);
        log(`smart: ${w.username || w.address.slice(0, 6)} pegang ${held.size} token, ${hits - before} cocok`);
      } catch (e) {
        q.checked.run(Date.now(), String(e?.message || e).slice(0, 200), null, w.address);
        log(`smart: ${w.username || w.address} error ${e?.message || e}`);
      }
      if (gapMs) await new Promise((r) => setTimeout(r, gapMs));
    }
    return { wallets: wallets.length, hits };
  }

  return { add, remove, list, attach, scan, recentBuys, pendingNotify, markNotified, markTransfer, setNotify, holdersOf };
}

// Semua token yang dipegang satu wallet: Map mint -> jumlah
export async function holdings(owner, fetchImpl = fetch) {
  const out = new Map();
  for (const programId of TOKEN_PROGRAMS) {
    const res = await fetchImpl(RPC, {
      method: 'POST',
      // Jangan menunggu selamanya: kalau RPC macet, lanjut ke putaran berikutnya
      signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner',
        params: [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
      }),
    });
    if (res.status === 429) throw new Error('RPC sibuk (429), dicoba lagi putaran berikutnya');
    if (!res.ok) throw new Error(`RPC menolak (${res.status})`);
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || 'RPC error');
    for (const acc of data.result?.value || []) {
      const info = acc.account?.data?.parsed?.info;
      if (!info?.mint) continue;
      const amt = Number(info.tokenAmount?.uiAmount || 0);
      out.set(info.mint, (out.get(info.mint) || 0) + amt);
    }
  }
  return out;
}

// Ubah input (link bagikan, link profil, atau alamat) jadi { address, username }
export async function resolveWallet(input, fetchImpl = fetch, depth = 0) {
  const s = String(input || '').trim();
  if (!s) throw new Error('Tempel link profil pump.fun atau alamat wallet.');
  if (BASE58.test(s)) return { address: s, username: await usernameOf(s, fetchImpl) };
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    // bukan link, anggap username
    return fromUser(s, fetchImpl);
  }
  if (depth > 3) throw new Error('Link terlalu banyak dialihkan.');
  const m = url.pathname.match(/\/profile\/([^/?#]+)/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (BASE58.test(id)) return { address: id, username: await usernameOf(id, fetchImpl) };
    return fromUser(id, fetchImpl);
  }
  // link pendek (join.pump.fun/...): ikuti pengalihannya
  const res = await fetchImpl(url.href, { redirect: 'manual' });
  const loc = res.headers.get('location');
  if (loc) return resolveWallet(new URL(loc, url).href, fetchImpl, depth + 1);
  throw new Error('Tidak bisa menemukan profil dari link itu. Coba link bagikan profil pump.fun atau alamat wallet.');
}

// Header seperti browser biasa; tanpa ini pump.fun sering menolak permintaan dari server
const HEADERS = {
  accept: 'application/json, text/plain, */*',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  origin: 'https://pump.fun',
  referer: 'https://pump.fun/',
};
const API_HOSTS = ['https://frontend-api-v3.pump.fun', 'https://frontend-api-v2.pump.fun', 'https://frontend-api.pump.fun'];

async function fromUser(idOrName, fetchImpl) {
  if (!UUID.test(idOrName) && !/^[A-Za-z0-9_.]{2,32}$/.test(idOrName)) throw new Error('Format tidak dikenali.');
  const tried = [];
  // 1. API profil pump.fun (beberapa alamat cadangan)
  for (const host of API_HOSTS) {
    try {
      const res = await fetchImpl(`${host}/users/${encodeURIComponent(idOrName)}`, { headers: HEADERS });
      tried.push(`${host.replace('https://', '')}=${res.status}`);
      if (!res.ok) continue;
      const u = await res.json();
      const address = u.address || u.canonical_svm_wallet;
      if (address && BASE58.test(address)) return { address, username: u.username || '' };
    } catch (e) {
      tried.push(`${host.replace('https://', '')}=gagal`);
    }
  }
  // 2. Halaman profil: alamat wallet ada di teks gambar profil
  try {
    const res = await fetchImpl(`https://pump.fun/profile/${encodeURIComponent(idOrName)}`, {
      headers: { ...HEADERS, accept: 'text/html' },
    });
    tried.push(`halaman=${res.status}`);
    if (res.ok && res.text) {
      const html = await res.text();
      const B = '([1-9A-HJ-NP-Za-km-z]{32,44})';
      const m =
        html.match(new RegExp(B + "(?:'|&#x27;|&#39;|&apos;|\u2019)s profile picture")) ||
        html.match(new RegExp('\\\\?"(?:address|canonical_svm_wallet)\\\\?"\\s*:\\s*\\\\?"' + B)) ||
        html.match(new RegExp('alt="' + B));
      const name = html.match(/\\?"username\\?"\s*:\s*\\?"([A-Za-z0-9_.]{1,40})/);
      if (m) return { address: m[1], username: name ? name[1] : '' };
    }
  } catch {
    tried.push('halaman=gagal');
  }
  console.log('smart resolve failed', idOrName, tried.join(' '));
  throw new Error(`pump.fun menolak permintaan dari server (${tried.join(', ')}). Tempel alamat wallet langsung saja.`);
}

async function usernameOf(address, fetchImpl) {
  try {
    const res = await fetchImpl(`https://frontend-api-v3.pump.fun/users/${address}`, { headers: HEADERS });
    if (!res.ok) return '';
    const u = await res.json();
    return u.username || '';
  } catch {
    return '';
  }
}
