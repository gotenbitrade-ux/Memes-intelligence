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

  // Koin lulus dipantau selama sekian lama setelah lulus
  keepWatchingMs: 24 * 60 * 60 * 1000, // 24 jam

  // Paper trade manual
  paper: {
    startBalanceUsd: Number(process.env.PAPER_START_USD || 1000), // saldo virtual awal
    costPct: 1.5, // biaya + slippage per beli dan per jual (%)
  },

  // Cek isi wallet smart money tiap sekian waktu (RPC publik Solana, gratis)
  smartScanMs: 2 * 60 * 1000,

  maxActive: 3000,
  pollMs: 60 * 1000, // cek DexScreener tiap menit
  tickMs: 15 * 1000, // simpan ringkasan
};
