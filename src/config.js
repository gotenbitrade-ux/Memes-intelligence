// Semua angka patokan ada di sini, biar gampang disetel nanti.
// Halaman /aturan di web dibuat otomatis dari angka-angka ini. Kalau mengubah aturan,
// tambahkan juga satu baris di CHANGELOG (src/rules-page.js).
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

  // Saringan pump & dump (dari sinyal yang gagal, mis. Z3R0C00L: sinyal di umur 6 menit, harga 5m sudah +52%)
  minAgeMinForSignal: 20, // koin yang baru lulus sering dipompa bot lalu dibuang: tunggu dulu (21 Des: dilonggarkan dari 30)
  maxPc5mForSignal: 40,

  // Honeypot: banyak yang beli tapi hampir tidak ada yang bisa jual (mis. ABF: ±2.000 beli, ±0 jual,
  // MC naik vertikal ke $4,7 juta). Koin seperti ini dikeluarkan permanen.
  honeypot: { minBuys: 100, maxSellRatio: 0.05 },

  // Saringan "baru lulus lalu dibuang" (data 20 Des: ZENITH, WORK, Z3R0, SOU, Vivarium semua bersinyal di
  // MC ±$28–40K & likuiditas ±$10K lalu anjlok; yang untung rata-rata MC > $800K & likuiditas > $70K).
  // Koin harus sudah membuktikan ada permintaan sungguhan setelah lulus.
  minMcapForSignal: 45000, // MC minimal saat sinyal (lulus di ±$30K; koin gagal 20 Des di $28–40K). 21 Des: dari $60K
  minLiquidityForSignal: 15000, // likuiditas minimal saat sinyal (koin gagal 20 Des di ±$10K). 21 Des: dari $20K

  // Cek holder (gratis, RPC Solana) sebelum sinyal dinyalakan: anti rug / bundle / dev.
  // Koin yang belum dicek atau gagal cek tidak diberi sinyal. Matikan dengan HOLDER_CHECK=0.
  holders: {
    enabled: process.env.HOLDER_CHECK !== '0',
    fakeTop10Pct: 3, // < 3% = data supply/holder tidak wajar (mis. ABF)
    // < 10% = holder terlalu rata, suplai kemungkinan dipecah ke banyak wallet satu pihak lalu dijual bersamaan.
    // Data 20-22 Des (43 sinyal): 9 dari 10 koin di bawah 10% jatuh >= 95%, sedangkan di atasnya 5 dari 33.
    minTop10Pct: 10,
    maxTop10Pct: 30, // 10 wallet terbesar (tanpa pool) pegang > 30% supply = bahaya
    maxSingleHolderPct: 10, // satu wallet pegang > 10%
    maxDevPct: 8, // dev masih pegang > 8% = bahaya (≤ 5% masih wajar untuk distribusi/airdrop, kata pemilik)
    maxBundle: 3, // >= 3 holder teratas beli pertama kali di blok yang sama = bundle
    maxCluster: 3, // >= 3 holder teratas diisi SOL dari wallet yang sama = satu orang
    maxFreshWallets: 6, // >= 6 dari 10 holder teratas wallet baru (< 24 jam)
    recheckMs: 10 * 60 * 1000, // hasil cek berlaku 10 menit
    // Ketat = koin yang gagal dicek (RPC sibuk) tidak diberi sinyal. Otomatis ketat kalau ada RPC sendiri
    // (HOLDER_RPC / SOLANA_RPC, mis. Helius gratis). Tanpa itu, RPC publik sering menolak, jadi sinyal tetap
    // muncul dengan tanda "⚠️ holder belum dicek".
    strict: !!(process.env.HOLDER_RPC || process.env.SOLANA_RPC),
  },

  // Wallet yang jadi holder teratas di dua koin rug sekaligus (brrrrrr & SATOSHI). Bisa saja bot umum,
  // jadi hanya tanda waspada (>= 2 di 10 holder teratas), bukan blokir.
  suspectWallets: [
    'ARPo4R2jZUyv2eRa4GfJry9qkekG1KUn5w9d267HUcJG',
    'CPvnkLSNymnyHKcap8vVRgfDTsNBe2ywqtT3EGFZJF44',
    '8CxNFhgAXZUH8UFf841JHE3kJmL8NUEB6RQQUPbi7cgj',
    '6Tvy6G1sbUJgprWwj36D5MHkjsUBXHSqnZ3xZqq94Agf',
  ],

  // KUAT hanya kalau detektor DAN Haiku sama-sama menilai KUAT. Selama Haiku belum menilai (atau tidak
  // bisa menilai), paling tinggi SEDANG.
  requireAiForKuat: !!process.env.ANTHROPIC_API_KEY,

  // Jalur kedua: tren 1 jam yang kuat dan stabil (koin trending yang ramai terus,
  // walau 5 menit terakhir sedang jeda). Minimal jadi "kandidat".
  momentum1h: { buys1h: 400, volume1hUsd: 40000, minBuyRatio: 0.55 },

  // Penemu koin trending lewat GeckoTerminal (gratis): koin PumpSwap teramai yang lulus
  // kurang dari 24 jam lalu tapi terlewat kabar lulusnya. Matikan dengan DISCOVER=0.
  discover: { enabled: process.env.DISCOVER !== '0', everyMs: 2 * 60 * 1000, pages: 2 },

  // Koin lulus dipantau selama sekian lama setelah lulus. Koin yang lulus lebih lama dari ini
  // dianggap KOIN LAMA: tidak dipantau dan tidak ditampilkan, walau sedang trending.
  keepWatchingMs: 24 * 60 * 60 * 1000, // 24 jam

  // Paper trade manual
  paper: {
    startBalanceUsd: Number(process.env.PAPER_START_USD || 1000), // saldo virtual awal
    resetBalanceUsd: Number(process.env.PAPER_RESET_USD || 100), // saldo baru tiap kali tombol Reset saldo ditekan (evaluasi harian)
    rechargeUsd: 100, // isi ulang bawaan di tombol Recharge
    costPct: 1.5, // biaya + slippage per beli dan per jual (%)
    // Jual semua otomatis untuk tiap pembelian manual (sama dengan aturan keluar Haiku, supaya hasilnya sebanding)
    takeProfitPct: 50,
    stopLossPct: -30,
    exitCheckMs: 10 * 1000, // cek harga posisi terbuka tiap sekian waktu
  },

  // Cek isi wallet smart money tiap sekian waktu (RPC publik Solana, gratis)
  smartScanMs: 2 * 60 * 1000,

  // Notifikasi Telegram saat smart money membeli koin baru
  smartNotify: {
    everyMs: 10 * 1000, // cek antrean notifikasi
    minUsd: Number(process.env.SMART_NOTIFY_MIN_USD || 25), // di bawah ini dianggap receh / token kiriman spam
    waitHoldersMs: 60 * 1000, // tunggu hasil cek holder paling lama sekian, lalu kirim apa adanya
    maxAgeMs: 30 * 60 * 1000, // pembelian yang terlihat lebih lama dari ini tidak dikirim lagi (sudah basi)
  },

  // Koin yang ditandai bot oleh pemilik web: tidak dipantau & tidak ditampilkan.
  // Tambah lewat tombol "Ini bot" di web; daftar ini hanya isian awal.
  blockedSeed: [
    { mint: '6FtgofvgAMYyAJvNn6M5R5rVqnnffHBhcsfCX2Sopump', symbol: 'DOGEMAS' },
  ],

  // Juri AI (Claude Haiku 5.5) + Learning Center (/belajar).
  // Aktif hanya kalau ANTHROPIC_API_KEY diisi di Variables server (jangan taruh di kode).
  haiku: {
    enabled: !!process.env.ANTHROPIC_API_KEY,
    model: process.env.HAIKU_MODEL || 'claude-haiku-5-5',
    priceInPerM: 0.10, // $ per 1 juta token input (API Anthropic langsung)
    priceOutPerM: 0.50, // $ per 1 juta token output
    dailyBudgetUsd: Number(process.env.HAIKU_DAILY_USD || 0.2), // stop otomatis kalau biaya hari ini lewat batas
    maxCallsPerDay: Number(process.env.HAIKU_MAX_CALLS || 150), // stop otomatis kalau panggilan hari ini lewat batas (termasuk yang gagal)
    maxSignalAgeMs: 60 * 60 * 1000, // hanya nilai koin yang sinyalnya < 1 jam (data masih segar)
    evalAt: '05:50', // jam evaluasi harian Haiku (WIB), laporannya dikirim ke Telegram pemilik
    maxLessons: 15, // maksimal pelajaran aktif
    minSamplesForLesson: 20, // pelajaran baru butuh minimal sekian koin dengan setup yang sama
    missedMult: 5, // koin yang DITOLAK Haiku tapi sempat naik >= 5x = peluang terlewat
    // Paper trade milik Haiku (terpisah dari paper trade manual pemilik)
    paper: {
      startUsd: 1000, // saldo virtual awal
      sizeKuatUsd: 100, // modal per koin berlabel KUAT
      sizeSedangUsd: 50, // modal per koin berlabel SEDANG
      takeProfitPct: 50, // keluar semua saat untung >= +50% (gaya pemilik)
      stopLossPct: -30, // keluar semua saat rugi <= -30% (sama dengan definisi "anjlok")
      maxHoldMs: 24 * 3600e3, // keluar setelah 24 jam
      maxOpen: 10, // maksimal posisi terbuka sekaligus
    },
  },

  maxActive: 3000,
  pollMs: 60 * 1000, // cek DexScreener tiap menit
  tickMs: 15 * 1000, // simpan ringkasan
};
