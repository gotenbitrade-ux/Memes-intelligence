// Semua angka patokan ada di sini, biar gampang disetel nanti.
// Angka ini titik awal (tebakan), bukan rumus pasti. Setel ulang setelah data numpuk.
//
// Versi GRATIS, fokus koin yang SUDAH LULUS ke PumpSwap:
// - Koin lulus: PumpPortal websocket subscribeMigration (gratis).
// - Aktivitas: DexScreener API (gratis), dicek tiap menit.

export const config = {
  wsUrl: process.env.PUMPPORTAL_WS || 'wss://pumpportal.fun/api/data',
  dbPath: process.env.DB_PATH || './data/meme.db',
  port: Number(process.env.PORT || 3000),

  // Patokan sinyal (semua dalam jendela 5 menit terakhir DexScreener)
  candidate: { buys5m: 30, volume5mUsd: 3000 },
  strong: { buys5m: 80, volume5mUsd: 10000 },

  // Saringan anti-palsu
  minBuyRatio: 0.55, // transaksi beli minimal 55% dari total
  minAvgTradeUsd: 25, // rata-rata per transaksi di bawah ini = kemungkinan bot
  minLiquidityUsd: 10000, // likuiditas pool minimal
  dumpPct: -20, // harga 5 menit turun segini atau lebih = tanda waspada
  minPriceChange5m: -3, // harga 5 menit boleh datar/koreksi tipis (dulu wajib naik, terlalu ketat)

  // Jalur kedua: tren 1 jam yang kuat dan stabil (koin trending yang ramai terus,
  // walau 5 menit terakhir sedang jeda). Minimal jadi "kandidat".
  momentum1h: { buys1h: 400, volume1hUsd: 40000, minBuyRatio: 0.55 },

  // Koin dianggap masih hidup kalau 5 menit terakhir ada sekian transaksi beli.
  // Masa pantau 24 jam dihitung dari terakhir kali hidup, bukan dari jam lulus.
  activeBuys5m: 15,

  // Penemu koin trending lewat GeckoTerminal (gratis): koin PumpSwap teramai,
  // termasuk yang lulus sebelum mesin menyala. Matikan dengan DISCOVER=0.
  discover: { enabled: process.env.DISCOVER !== '0', everyMs: 2 * 60 * 1000, pages: 2 },

  // Koin lulus dipantau selama sekian lama setelah lulus
  keepWatchingMs: 24 * 60 * 60 * 1000, // 24 jam

  // Paper trade manual
  paper: {
    startBalanceUsd: Number(process.env.PAPER_START_USD || 1000), // saldo virtual awal
    costPct: 1.5, // biaya + slippage per beli dan per jual (%)
  },

  // Cek isi wallet smart money tiap sekian waktu (RPC publik Solana, gratis)
  smartScanMs: 2 * 60 * 1000,

  // Koin yang ditandai bot oleh pemilik web: tidak dipantau & tidak ditampilkan.
  // Tambah lewat tombol "Ini bot" di web; daftar ini hanya isian awal.
  blockedSeed: [
    { mint: '6FtgofvgAMYyAJvNn6M5R5rVqnnffHBhcsfCX2Sopump', symbol: 'DOGEMAS' },
  ],

  maxActive: 3000,
  pollMs: 60 * 1000, // cek DexScreener tiap menit
  tickMs: 15 * 1000, // simpan ringkasan
};
