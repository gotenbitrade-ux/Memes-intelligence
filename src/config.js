// Semua angka patokan ada di sini, biar gampang disetel nanti.
// Angka ini titik awal (tebakan), bukan rumus pasti. Setel ulang setelah data numpuk.

export const config = {
  // Alamat websocket PumpPortal (data gratis)
  wsUrl: process.env.PUMPPORTAL_WS || 'wss://pumpportal.fun/api/data',

  // Wajib untuk subscribeTokenTrade: API key PumpPortal dengan wallet berisi minimal 0.02 SOL.
  // Biaya: 0.01 SOL per 10.000 pesan yang diterima.
  apiKey: process.env.PUMPPORTAL_API_KEY || '',

  // Lokasi database SQLite
  dbPath: process.env.DB_PATH || './data/meme.db',

  // Port web (etalase)
  port: Number(process.env.PORT || 3000),

  // Jendela penilaian pertama sejak koin dibuat
  windowMs: 5 * 60 * 1000, // 5 menit

  // Patokan jumlah wallet berbeda yang BELI dalam 5 menit pertama
  minWalletsDrop: 20, // di bawah ini: sepi, buang
  candidateWallets: 50, // kandidat trending
  strongWallets: 100, // kandidat kuat

  // Syarat tambahan
  minTrades: 100, // jumlah transaksi minimal untuk status kandidat
  minBuyRatio: 0.55, // porsi beli dari total transaksi (lebih banyak beli dari jual)

  // Koin yang lolos tetap dipantau sampai sekian lama, lalu dilepas
  keepWatchingMs: 60 * 60 * 1000, // 1 jam

  // Batas aman jumlah koin yang dipantau bersamaan
  maxActive: 2000,

  // Seberapa sering mesin mengecek & menyimpan ringkasan
  tickMs: 15 * 1000,
};
