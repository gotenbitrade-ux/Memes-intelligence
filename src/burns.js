// PEMBAKARAN KOIN: berapa % suplai yang sudah hilang selamanya, dan apakah dev yang membakarnya.
// Tanda di web, catatan sinyal, dan bahan penilaian Haiku. TIDAK mempengaruhi skor, label, atau saringan detektor.
//
// - Total dibakar: koin pump.fun lahir dengan suplai 1 miliar, jadi suplai < 1 miliar = ada yang dibakar.
//   Ditambah koin yang dikirim ke alamat pembakaran (incinerator).
// - Oleh dev: dibaca dari transaksi wallet dev (coin_creator di akun pool). Hanya dihitung kalau dev sendiri
//   yang menandatangani pembakarannya. Kalau pakai wallet lain, tidak bisa dibuktikan, jadi tidak ditulis "dev".
export const INITIAL_SUPPLY = 1e9;
export const INCINERATOR = '1nc1nerator11111111111111111111111111111111';
export const MIN_BURN_PCT = 0.1;
const PAGE = 50;
const MAX_PAGES = 3;
const r2 = (n) => Math.round(n * 100) / 100;

export function burnedPct(supply, incineratorPct = 0) {
  // Di atas 1 miliar = bukan suplai standar, tidak bisa disimpulkan
  if (!(supply > 0) || supply > INITIAL_SUPPLY * 1.0001) return null;
  return r2(Math.max(0, (1 - supply / INITIAL_SUPPLY) * 100) + (incineratorPct * supply) / INITIAL_SUPPLY);
}

// Berapa koin (satuan terkecil) yang dibakar dev di satu transaksi
export function devBurnInTx(tx, mint, dev) {
  if (!tx || tx.meta?.err) return 0;
  const ins = [...(tx.transaction?.message?.instructions || []), ...(tx.meta?.innerInstructions || []).flatMap((x) => x.instructions || [])];
  let raw = 0;
  for (const i of ins) {
    const p = i?.parsed;
    if (!p || !['burn', 'burnChecked'].includes(p.type) || p.info?.mint !== mint || p.info?.authority !== dev) continue;
    raw += Number(p.info.amount ?? p.info.tokenAmount?.amount) || 0;
  }
  // Kirim ke alamat pembakaran, ditandatangani dev
  const signed = (tx.transaction?.message?.accountKeys || []).some((k) => k?.pubkey === dev && k.signer);
  if (signed) {
    const at = (list) => (list || []).filter((b) => b.mint === mint && b.owner === INCINERATOR).reduce((a, b) => a + Number(b.uiTokenAmount?.amount || 0), 0);
    raw += Math.max(0, at(tx.meta?.postTokenBalances) - at(tx.meta?.preTokenBalances));
  }
  return raw;
}

export function createBurns(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS dev_burns (sig TEXT, mint TEXT, amount REAL, at INTEGER, PRIMARY KEY (sig, mint))`);
  const ins = db.prepare('INSERT OR IGNORE INTO dev_burns (sig, mint, amount, at) VALUES (?, ?, ?, ?)');
  const sum = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(amount), 0) total, MAX(at) last FROM dev_burns WHERE mint = ?');
  const seen = new Map(); // mint -> transaksi dev terbaru yang sudah dibaca

  // Melempar error kalau RPC gagal; pemanggil yang memutuskan
  async function read(rpc, mint, dev, decimals = 6) {
    let token;
    let newest = null;
    const stop = seen.get(mint);
    for (let i = 0; i < MAX_PAGES; i++) {
      const res = await rpc('getTransactionsForAddress', [dev, {
        transactionDetails: 'full', sortOrder: 'desc', limit: PAGE, encoding: 'jsonParsed', maxSupportedTransactionVersion: 1,
        ...(token ? { paginationToken: token } : {}),
      }], { heliusOnly: true });
      const list = res?.data || [];
      let known = false;
      for (const tx of list) {
        const sig = tx.transaction?.signatures?.[0];
        newest ||= sig;
        if (sig && sig === stop) { known = true; break; }
        const raw = devBurnInTx(tx, mint, dev);
        if (sig && raw > 0) ins.run(sig, mint, raw / 10 ** decimals, (tx.blockTime || 0) * 1000);
      }
      token = res?.paginationToken;
      if (known || !token || list.length < PAGE) break;
    }
    if (newest) seen.set(mint, newest);
    const s = sum.get(mint);
    return { devBurnedPct: r2((s.total / INITIAL_SUPPLY) * 100), devBurns: s.n, devBurnAt: s.last || null };
  }
  return { read };
}
