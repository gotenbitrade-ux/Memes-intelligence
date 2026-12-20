// Semua angka patokan ada di sini, biar gampang disetel nanti.
// Angka ini titik awal (tebakan), bukan rumus pasti. Setel ulang setelah data numpuk.
//
// Versi GRATIS:
// - Koin baru & koin lulus: PumpPortal websocket (subscribeNewToken, subscribeMigration), gratis.
// - Aktivitas (beli/jual, volume, harga): DexScreener API, gratis, dicek tiap menit.

export const config = {
  wsUrl: process.env.PUMPPORTAL_WS || 'wss://pumpportal.fun/api/data',

  // Lokasi database SQLite
  dbPath: process.env.DB_PATH || './data/meme.db',

  // Port web (etalase)
  port: Number(process.env.PORT || 3000),

  // Jendela penilaian pertama sejak koin dibuat
  windowMs: 5 * 60 * 1000, // 5 menit

  // Patokan jumlah TRANSAKSI BELI dalam 5 menit (DexScreener tidak memberi jumlah wallet unik)
  minBuysDrop: 20, // di bawah ini: sepi, buang
  candidateBuys: 50, // kandidat trending
  strongBuys: 100, // kandidat kuat

  // Syarat tambahan
  minBuyRatio: 0.55, // porsi beli dari total transaksi 5 menit
  minVolume5mUsd: 1000, // volume 5 menit minimal (USD), supaya bukan cuma transaksi debu

  // Koin yang lolos tetap dipantau sampai sekian lama, lalu dilepas
  keepWatchingMs: 60 * 60 * 1000, // 1 jam

  // Batas aman jumlah koin yang dipantau bersamaan
  maxActive: 3000,

  // Seberapa sering mengecek DexScreener
  pollMs: 60 * 1000,

  // Seberapa sering menilai & menyimpan ringkasan
  tickMs: 15 * 1000,
};
