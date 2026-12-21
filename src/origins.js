// ASAL-USUL WALLET: siapa yang pertama kali mengisi SOL ke sebuah wallet, dan sejak kapan wallet itu ada.
//
// Cara lama (getSignaturesForAddress) hanya melihat 1.000 transaksi TERAKHIR, jadi wallet yang aktif
// (kebanyakan holder teratas) tidak pernah terbaca. Helius punya getTransactionsForAddress yang bisa
// mengurutkan dari yang TERTUA: satu panggilan (10 kredit) per wallet, tersedia di paket gratis.
// Hasil disimpan selamanya karena transaksi pertama sebuah wallet tidak berubah.
const DUST_LAMPORTS = 1_000_000; // < 0,001 SOL = debu/iklan, bukan modal
const DAY = 24 * 3600e3;

export function createOrigins(db = null, { dailyCredits = 15000 } = {}) {
  db?.exec(`
    CREATE TABLE IF NOT EXISTS wallet_origin (wallet TEXT PRIMARY KEY, funder TEXT, created_at INTEGER, at INTEGER);
    CREATE TABLE IF NOT EXISTS wallet_service (wallet TEXT PRIMARY KEY, is_service INTEGER, at INTEGER);
  `);
  const mem = new Map();
  const memService = new Map();
  let day = '';
  let used = 0;
  let pausedUntil = 0;
  let fails = 0;
  const stats = { cache: 0, deep: 0, shallow: 0, lastError: '' };

  const budgetOk = (now) => {
    const d = new Date(now).toISOString().slice(0, 10);
    if (d !== day) { day = d; used = 0; }
    return used + 10 <= dailyCredits && now >= pausedUntil;
  };

  // { funder, createdAt }. createdAt = umur wallet (kalau hanya batas atas yang diketahui, dipakai batas itu).
  async function get(rpc, owner, now = Date.now()) {
    const hit = mem.get(owner) || row(db?.prepare('SELECT * FROM wallet_origin WHERE wallet = ?').get(owner));
    // Tanpa sumber: boleh dicoba lagi setelah sehari
    if (hit && (hit.funder || now - hit.at < DAY)) { stats.cache++; return hit; }
    let r = null;
    let final = true;
    if (budgetOk(now)) {
      try {
        const res = await rpc('getTransactionsForAddress', [owner, {
          transactionDetails: 'full', sortOrder: 'asc', limit: 20, encoding: 'jsonParsed', maxSupportedTransactionVersion: 1,
        }], { heliusOnly: true });
        used += 10;
        fails = 0;
        r = fromHistory(owner, res?.data || []);
        if (r) stats.deep++;
      } catch (e) {
        stats.lastError = String(e?.message || e).slice(0, 160);
        // Satu wallet gagal tidak menghentikan yang lain. Gagal 5x beruntun = metodenya bermasalah: istirahat 10 menit.
        if (++fails >= 5) { pausedUntil = now + 10 * 60000; fails = 0; }
      }
    }
    if (!r) {
      r = await shallow(rpc, owner);
      final = !!r.funder; // cara lama yang mentok tidak disimpan, supaya nanti dicoba cara dalam lagi
      stats.shallow++;
    }
    const out = { funder: r.funder, createdAt: r.createdAt, at: now };
    if (final) {
      mem.set(owner, out);
      db?.prepare('INSERT OR REPLACE INTO wallet_origin (wallet, funder, created_at, at) VALUES (?, ?, ?, ?)').run(owner, out.funder, out.createdAt, now);
    }
    return out;
  }

  // Bursa / layanan otomatis: transaksinya sangat padat dan masih jalan terus. Dua orang yang sama-sama
  // tarik SOL dari Binance bukan satu komplotan, jadi sumber seperti ini tidak dihitung sebagai cluster.
  async function isService(rpc, wallet, now = Date.now()) {
    const hit = memService.get(wallet) || db?.prepare('SELECT is_service v, at FROM wallet_service WHERE wallet = ?').get(wallet);
    if (hit && now - hit.at < 7 * DAY) return !!hit.v;
    const sigs = (await rpc('getSignaturesForAddress', [wallet, { limit: 1000 }])) || [];
    const newest = (sigs[0]?.blockTime || 0) * 1000;
    const oldest = (sigs[sigs.length - 1]?.blockTime || 0) * 1000;
    const v = sigs.length >= 1000 && newest > 0 && oldest > 0 && now - newest < 10 * 60000 && newest - oldest < 6 * 3600e3;
    memService.set(wallet, { v, at: now });
    db?.prepare('INSERT OR REPLACE INTO wallet_service (wallet, is_service, at) VALUES (?, ?, ?)').run(wallet, v ? 1 : 0, now);
    return v;
  }

  return { get, isService, stats: () => ({ ...stats, credits: used }) };
}

const row = (r) => (r ? { funder: r.funder, createdAt: r.created_at, at: r.at } : null);

function incoming(tx, owner) {
  const ins = [...(tx?.transaction?.message?.instructions || []), ...(tx?.meta?.innerInstructions || []).flatMap((x) => x.instructions || [])];
  return ins.map((i) => (i?.program === 'system' ? i?.parsed?.info : null))
    .filter((x) => x && (x.destination === owner || x.newAccount === owner) && x.source && x.source !== owner);
}
function payerOf(tx) {
  const p = tx?.transaction?.message?.accountKeys?.[0];
  return typeof p === 'string' ? p : p?.pubkey;
}

// Dari transaksi tertua ke terbaru: transfer SOL masuk pertama yang bukan debu
export function fromHistory(owner, txs) {
  if (!txs.length) return null;
  const createdAt = txs[0].blockTime ? txs[0].blockTime * 1000 : null;
  for (const tx of txs) {
    if (tx?.meta?.err) continue;
    const t = incoming(tx, owner).find((x) => Number(x.lamports) >= DUST_LAMPORTS);
    if (t) return { funder: t.source, createdAt };
  }
  const payer = payerOf(txs[0]);
  return { funder: payer && payer !== owner ? payer : null, createdAt };
}

// Cara lama: cukup untuk wallet dengan < 1.000 transaksi
async function shallow(rpc, owner) {
  const sigs = await rpc('getSignaturesForAddress', [owner, { limit: 1000 }]);
  if (!sigs?.length) return { funder: null, createdAt: null };
  const oldest = sigs[sigs.length - 1];
  const createdAt = oldest.blockTime ? oldest.blockTime * 1000 : null;
  // 1.000 transaksi: awalnya tidak kelihatan. Umur hanya pasti kalau transaksi ke-1.000 sudah > 24 jam.
  if (sigs.length >= 1000) return { funder: null, createdAt: createdAt && Date.now() - createdAt > DAY ? createdAt : null };
  const tx = await rpc('getTransaction', [oldest.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
  const t = incoming(tx, owner)[0];
  const payer = payerOf(tx);
  return { funder: t?.source || (payer && payer !== owner ? payer : null), createdAt };
}
