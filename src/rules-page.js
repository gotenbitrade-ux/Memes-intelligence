// Halaman ATURAN DETEKTOR: acuan semua syarat yang dipakai mesin.
// Angka diambil langsung dari config.js, jadi halaman ini selalu sama dengan yang benar-benar dipakai.
// Setiap kali aturan diubah, tambahkan satu baris di CHANGELOG supaya evaluasi bisa dilacak.
import { config as c } from './config.js';
import { LP_WALLET_LIMIT } from './holders.js';

export const CHANGELOG = [
  ['2026-12-25', 'Haiku: koin tanpa situs, X, atau media sosial sama sekali paling tinggi LEMAH (permintaan pemilik: pembuatnya terlihat tidak serius, rawan pump and dump). Dicek di DexScreener lalu di data asli koin pump.fun; kalau tidak terbaca, tidak dihukum. Tautan alat peluncur seperti j7tracker tidak dihitung. Data 84 koin sejak 22 Des: tanpa tautan 7 dari 17 berhasil (41%), punya tautan 37 dari 67 (55%). Sampelnya masih kecil. Skor dan label detektor tidak berubah.'],
  ['2026-12-23', 'Paper trade manual: tombol Recharge untuk isi ulang saldo virtual (bawaan $100) dan saldo Reset menjadi $100, sebelumnya $500 (permintaan pemilik). Isi ulang dicatat terpisah dan tidak dihitung sebagai untung. Paper trade Haiku, sinyal, skor, dan label tidak berubah.'],
  ['2026-12-22', 'Kolom "Tentang" (tanda plus) di halaman Sedang bersinyal: penjelasan project dan tesis rumor dari Haiku (permintaan pemilik). Sumbernya deskripsi koin di blockchain, postingan X yang ditautkan pembuat koin, dan situsnya; Haiku tidak bisa mencari bebas di X. Sekali per koin, ikut batas biaya harian. Hanya bacaan: tidak dikirim ke juri dan tidak mengubah skor atau label.'],
  ['2026-12-22', 'Haiku kini menerima data pembakaran koin (total dibakar, dibakar dev, berapa kali) sebagai bahan penilaian (permintaan pemilik). Alasan: BUNK diturunkan ke LEMAH karena dev 0% dianggap sudah menjual semua, padahal wallet dev terbukti membeli lalu membakar. Tidak ada tambahan poin: pembakaran saja tidak boleh menaikkan label, dan skor serta saringan detektor tidak berubah.'],
  ['2026-12-22', 'Tanda 🔥 pembakaran koin di daftar dan panel koin (permintaan pemilik). Hijau "DEV" = wallet dev sendiri terbukti membakar koinnya; abu-abu = suplai berkurang tapi belum terbukti dev. Dicatat juga di tiap sinyal supaya nanti bisa diuji. Hanya tanda: skor, label, saringan, dan penilaian Haiku tidak berubah.'],
  ['2026-12-22', 'Paper trade manual: tombol jual dihapus (permintaan pemilik). Posisi hanya ditutup oleh TP +50% atau SL −30%, supaya hasilnya murni dari aturan. Beli tetap manual. Reset saldo tetap mengarsipkan posisi terbuka.'],
  ['2026-12-22', 'Paper trade manual: tiap pembelian otomatis dijual semua saat untung bersih ≥ +50% atau rugi bersih ≤ −30% dari modal (permintaan pemilik, untuk menguji sinyal Haiku dengan aturan keluar yang sama). Harga dicek tiap 10 detik di server; jual manual tetap bisa. Trade sebelum ini tidak memakai TP/SL. Sinyal, skor, dan label tidak berubah.'],
  ['2026-12-22', 'Jurnal Haiku kini menyimpan data koin persis seperti yang dilihat Haiku saat menilai (permintaan pemilik), dan ikut di file unduhan data belajar. Gunanya: menguji model lain, misalnya Sonnet, dengan data yang sama. Penilaian lama tidak punya data ini. Syarat sinyal, skor, dan label tidak berubah.'],
  ['2026-12-22', 'Evaluasi harian Haiku pindah dari 09.00 ke 05.50 WIB dan laporannya langsung dikirim ke Telegram pemilik (permintaan pemilik). Berjalan sendiri di server dengan kredit API. Pelajaran baru tetap butuh minimal 20 koin dan persetujuan pemilik, sekarang bisa lewat tombol atau balasan Telegram. Kalau evaluasi gagal 3x, pemilik diberi tahu. Syarat sinyal, skor, dan label tidak berubah.'],
  ['2026-12-22', 'Harga di panel koin dan harga tombol Beli/Jual paper trade kini dibaca langsung dari pool PumpSwap di blockchain (tanda ⛓️), karena DexScreener baru berganti sekitar tiap 30 detik. Kalau blockchain tidak terbaca, kembali ke DexScreener. Paper trade Haiku, sinyal, skor, dan label tidak berubah.'],
  ['2026-12-22', 'Tanda 🔁 di tab ⚡ Sedang bersinyal: berapa kali koin masuk ke kolom itu (permintaan pemilik). Masuk pertama tanpa tanda, kedua kali 🔁 2, dan seterusnya. Hanya penanda: label, skor, dan syarat sinyal tidak berubah.'],
  ['2026-12-22', 'Holder terlalu rata sekarang DITOLAK, bukan hanya diturunkan skornya: 10 holder teratas pegang < 10% supply = tidak ada sinyal, dan koin tidak dikirim ke Haiku (dulu batasnya 3%). Alasan (43 sinyal 20–22 Des yang data holdernya terbaca): 9 dari 10 koin di bawah 10% jatuh ≥ 95% (brrrrrr, PUMPC 2x, GOOSE, CTOLY, SCLAUDE, Patience, DEDZO, Nietzsche), sedangkan di atas 10% hanya 5 dari 33. Biayanya: GOOSE, SCLAUDE, CTOLY, dan MYSANTA sempat naik 1,4–2,3x sebelum jatuh dan akan ikut tersaring. Batas 10% dipilih setelah melihat data yang sama, jadi harus dibuktikan di koin baru: koin yang ditolak karena aturan ini tetap diikuti harganya dan ada di file unduhan data belajar (koin_ditolak_holder_rata).'],
  ['2026-12-22', 'Telegram tidak lagi hanya untuk KUAT: tiap koin yang diberi SEDANG atau KUAT oleh detektor atau Haiku dikirim sekali, dengan label dari keduanya, MC saat sinyal, alamat mint, dan tautan langsung ke panel beli di web (permintaan pemilik, supaya bisa langsung beli di paper trade). Pesan baru hanya kalau naik ke KUAT; pesan susulan kalau Haiku menurunkan penilaian. Label dan syarat sinyal tidak berubah.'],
  ['2026-12-22', `Cek likuiditas (token LP): web kini membaca sendiri dari blockchain siapa yang memegang token LP pool, bukan hanya menganggap pool resmi pasti aman. Token LP dibakar atau dipegang program pump.fun = aman. Wallet memegang ≥ ${LP_WALLET_LIMIT}% token LP = likuiditas bisa ditarik, koin tidak diberi sinyal. Status LP belum terbaca = paling tinggi SEDANG. Hasilnya juga dikirim ke Haiku. Catatan: cek ini hanya mencegah likuiditas dicabut; koin dengan LP aman tetap bisa jatuh karena holder menjual besar-besaran.`],
  ['2026-12-22', 'Penilaian ulang Haiku hanya boleh menurunkan atau mempertahankan label, tidak pernah menaikkan, dan tidak pernah membuka posisi paper trade Haiku. Alasan (evaluasi 24 jam): dua kali penilaian ulang menaikkan label dan dua-duanya membeli di puncak lalu kena SL, yaitu MIRIN (LEMAH ke SEDANG di MC ±$152K) dan Cheesemas (TOLAK ke SEDANG di MC $663K, tepat di puncaknya). Saat dinilai ulang, angka koin terlihat lebih bagus justru karena harganya sudah naik. Sampel baru 2 kasus, dipantau di evaluasi harian.'],
  ['2026-12-22', 'Skor versi 4 (bedah Pump Classic: KUAT skor 79 di umur 21 menit, Haiku SEDANG, lalu jatuh 99% dalam 8 menit). Untuk koin yang lulus kurang dari 1 jam: (1) holder terlalu rata (top 10 < 10% dan holder terbesar < 1,5%) tidak lagi dapat +15 sebaran, tetapi −10 dan paling tinggi SEDANG; (2) dev 0% tidak lagi dapat +5, karena artinya pembuat sudah menjual semua. Kedua tanda ini juga dikirim ke Haiku sebagai peringatan holder. Pola yang sama ada di brrrrrr dan GOOSE (keduanya jatuh ±99%). Sampel baru 3 koin, dipantau di evaluasi harian.'],
  ['2026-12-21', 'Notifikasi smart money memeriksa transaksinya dulu: hanya dikirim kalau wallet itu membayar (SOL/stablecoin/token lain). Token kiriman orang, airdrop, dan spam tidak dikirim.'],
  ['2026-12-21', 'Telegram saat smart money yang dinyalakan pemilik (🔔) membeli koin pump.fun baru, lengkap dengan detail koin dan putusan saringan. Bawaannya mati untuk semua wallet. Label dan syarat sinyal tidak berubah.'],
  ['2026-12-21', 'Pelonggaran sedikit (permintaan pemilik, sinyal terlalu jarang): umur minimal sejak lulus 30 → 20 menit, MC minimal $60K → $45K, likuiditas minimal $20K → $15K. Batas baru masih di atas koin gagal 20 Des (MC $28–40K, likuiditas ±$10K). Gerbang keamanan tidak diubah: pool resmi pump.fun, honeypot, cek holder (bundle, dev, komplotan), juri Haiku untuk KUAT. Dievaluasi lagi 24 Des.'],
  ['2026-12-21', 'Haiku boleh menilai ulang satu kali per koin, hanya kalau detektor memberi KUAT dan keadaannya berubah sejak penilaian pertama (dulu belum KUAT, atau data holder sekarang lebih lengkap), minimal 5 menit setelahnya. Alasan: Cheese tertahan di SEDANG karena dinilai saat sumber dana baru terbaca 1/10. Penilaian pertama tetap tersimpan di jurnal.'],
  ['2026-12-21', 'Sumber dana holder dibaca dari transaksi TERTUA wallet (Helius, hasil disimpan). Alasan: cara lama hanya melihat 1.000 transaksi terakhir, sehingga di dua koin pertama hanya 0 dan 1 dari 10 holder yang terbaca. Sumber berupa bursa/layanan ramai tidak dihitung sebagai komplotan, dan kiriman debu (< 0,001 SOL) diabaikan.'],
  ['2026-12-21', 'Gerbang pool resmi + skor versi 3 (bedah brrrrrr: KUAT di MC $65K, 13 menit kemudian pembuat pool mencabut seluruh likuiditas ±491 SOL dalam satu transaksi). (1) Pool wajib dibuat otoritas pump.fun; pool buatan sendiri atau yang tidak terbaca tidak pernah dapat sinyal. (2) Data holder yang tidak terbaca tidak lagi dapat poin, dan maksimal SEDANG. (3) KUAT hanya kalau detektor dan Haiku sama-sama KUAT; Haiku bisa menurunkan label. (4) Likuiditas < $100 dicatat sebagai rug dan selalu dihitung gagal. (5) Tanda 👥 untuk wallet yang muncul di dua koin rug. Catatan: SATOSHI yang dulu dipakai menguji skor versi 2 ternyata rug dengan pola yang sama.'],
  ['2026-12-21', 'Paper trade milik Haiku (dompet virtual $1.000 terpisah dari punya pemilik): masuk otomatis saat Haiku memberi KUAT ($100) atau SEDANG ($50); keluar saat untung ≥ +50%, rugi ≤ −30%, atau 24 jam. Penilaian KUAT dari Haiku dikirim ke Telegram (pesan terpisah dari sinyal KUAT detektor). Hasilnya ikut dibaca di evaluasi harian Haiku.'],
  ['2026-12-21', 'Juri AI Claude Haiku 5.5 (halaman 📚 Learning Center): tiap koin bersinyal dinilai sekali (KUAT/SEDANG/LEMAH/DITOLAK + alasan). Label detektor & Telegram TIDAK berubah; penilaian Haiku dicatat terpisah untuk dibandingkan. Haiku tidak bisa menaikkan koin LEMAH versi detektor jadi KUAT. Evaluasi harian Haiku mulai 09.00 WIB; pelajaran baru hanya dipakai setelah disetujui pemilik.'],
  ['2026-12-21', 'Skor versi 2 (bedah FROGBOY: tag LEMAH di MC $97K, skor 26, lalu naik 5x ke $490K). Harga 5 menit naik tidak lagi dihukum: harga naik + volume 5 menit lebih kencang dari rata-rata 1 jam = +20; harga 5 menit turun = −20 dan tidak boleh KUAT. Top 10 holder dinilai bertahap (< 15% = 15, < 20% = 12, < 25% = 8, < 30% = 3), tidak patah di 22%. Porsi beli dinilai 52–65% (dulu 55–75%). Likuiditas cukup 5 poin (≥ $20K). Alasan: label SEDANG lama hanya 1 dari 5 berhasil (maks 1,38x), sedangkan 9 dari 10 label LEMAH sempat naik ≥ 1,39x. Diuji ulang ke 10 sinyal tercatat: FROGBOY & SATOSHI jadi KUAT, SI & NISEAI (gagal) jadi LEMAH. Sampel masih kecil, dievaluasi lagi tiap hari.'],
  ['2026-12-20', 'Halaman "💎 Dibeli smart money": semua koin pump.fun yang BARU dibeli wallet smart money (48 jam) dipindai dengan saringan detektor dan diberi putusan LOLOS (KUAT/SEDANG/LEMAH) / WASPADA / BAHAYA. Koin lulus < 24 jam yang dibeli smart money ikut dipantau detektor.'],
  ['2026-12-20', 'Saringan honeypot: ≥ 100 beli tapi jual < 5% dari beli (1 jam atau 24 jam) = koin dikeluarkan permanen. Top 10 holder < 3% = sebaran tidak wajar, gagal cek holder. Alasan: ABF (MC naik vertikal ke $4,7 juta, ±2.000 beli, nyaris 0 jual) lolos sebagai SEDANG.'],
  ['2026-12-20', 'Saringan "baru lulus lalu dibuang": sinyal hanya kalau MC ≥ $60K dan likuiditas ≥ $20K, dan koin sudah lulus ≥ 30 menit (dari 15). Label LEMAH tidak lagi tampil sebagai sinyal. Alasan: ZENITH, WORK, Z3R0, SOU, Vivarium bersinyal di MC ±$28–40K & likuiditas ±$10K lalu anjlok, padahal holdernya terlihat sehat; paper trade yang untung rata-rata MC > $800K & likuiditas > $70K.'],
  ['2026-12-20', 'Batas dev holdings dinaikkan dari 5% ke 8%. Alasan (pemilik): di meme coin orang membeli dalam jumlah supply, 1–2% per wallet itu lumrah; dev ≤ 5% masih wajar untuk distribusi/airdrop. Skor: dev ≤ 5% tetap dapat poin.'],
  ['2026-12-20', 'Label KUAT / SEDANG / LEMAH dari skor di belakang layar (porsi beli, rata-rata transaksi, likuiditas, volume, holder). Hanya KUAT yang dikirim ke Telegram. Alasan: sinyal sedikit tapi konsisten (target ±2 per hari).'],
  ['2026-12-20', 'Cek holder gratis (RPC Solana) sebelum sinyal: top 10 holder, holder terbesar, dev holdings, bundle (beli di blok sama), wallet diisi dari sumber yang sama (versi gratis bubble map), dan wallet baru. Alasan: banyak sinyal di-rug (MC jatuh ke ±$1K).'],
  ['2026-12-20', 'Saringan pump & dump: koin harus sudah lulus ≥ 15 menit, dan harga 5 menit belum naik > 40% saat sinyal. Alasan: Z3R0C00L dapat sinyal KUAT di umur 6 menit (+52% dalam 5 menit) lalu anjlok.'],
  ['2026-12-20', 'Catatan & evaluasi sinyal: tiap sinyal dicatat cirinya dan diikuti hasilnya. Sinyal gagal/kedaluwarsa tidak dihapus, dipindah ke blok "tidak berlaku lagi". Evaluasi harian otomatis tiap 08.47 WIB (hanya usulan).'],
  ['2026-12-20', 'Koin lama (lulus > 24 jam) tidak dipantau dan tidak ditampilkan, walau trending. Umur dicek dari jam pool PumpSwap dibuat.'],
  ['2026-12-20', 'Hanya koin pump.fun (alamat berakhiran "pump"). Saham tokenisasi (xStock, mis. NVDAx) dan launchpad lain dibuang.'],
  ['2026-12-20', 'Penemu koin trending lewat GeckoTerminal (koin PumpSwap teramai yang lulus < 24 jam).'],
  ['2026-12-20', 'Jalur 🔥 Tren 1 jam ditambahkan. Syarat harga 5 menit dilonggarkan: boleh turun sampai 3% (dulu wajib naik).'],
  ['2026-12-20', 'Tombol "Ini bot": koin yang ditandai pemilik dikeluarkan permanen dari pantauan.'],
];

const usd = (n) => '$' + (n >= 1000 ? (n / 1000).toLocaleString('id-ID') + 'K' : n);
const pct = (x) => Math.round(x * 100) + '%';

export function rulesHtml() {
  const sections = [
    ['1. Koin yang dipantau', [
      'Hanya koin <b>pump.fun yang sudah lulus</b> dari bonding curve ke PumpSwap. Koin yang baru lahir di pump.fun tidak dipantau (terlalu banyak yang palsu).',
      'Alamat koin harus berakhiran <b>"pump"</b>. Saham tokenisasi (xStock) dan koin dari launchpad lain dibuang.',
      `Koin dipantau selama <b>${c.keepWatchingMs / 3600e3} jam sejak lulus</b>. Lebih dari itu dianggap koin lama: tidak dipantau dan tidak ditampilkan.`,
      'Koin yang ditandai <b>"Ini bot"</b> oleh pemilik web dikeluarkan permanen.',
      `🍯 <b>Honeypot</b>: ≥ ${c.honeypot.minBuys} transaksi beli tapi transaksi jual < ${Math.round(c.honeypot.maxSellRatio * 100)}% dari beli (1 jam atau 24 jam) = orang bisa beli tapi tidak bisa jual. Dikeluarkan permanen otomatis.`,
    ]],
    ['2. Sumber data (semua gratis)', [
      '<b>PumpPortal</b> (websocket): kabar koin yang baru lulus.',
      `<b>GeckoTerminal</b>: tiap ${c.discover.everyMs / 60000} menit, daftar koin PumpSwap teramai/trending untuk menangkap koin lulus yang terlewat.`,
      `<b>DexScreener</b>: tiap ${c.pollMs / 1000} detik, aktivitas tiap koin (transaksi, volume, harga, likuiditas, market cap). Data 5 menit dan 1 jam terakhir.`,
      `<b>RPC Solana</b>: tiap ${c.smartScanMs / 60000} menit, isi wallet smart money pilihan pemilik.`,
      'Batasan: DexScreener memberi jumlah transaksi, bukan wallet unik; data telat ±1–2 menit.',
    ]],
    ['3. Syarat wajib sebelum ada sinyal (saringan anti-palsu)', [
      `Transaksi beli ≥ <b>${pct(c.minBuyRatio)}</b> dari total transaksi 5 menit.`,
      `Rata-rata per transaksi ≥ <b>$${c.minAvgTradeUsd}</b>. Di bawah itu, dengan ≥ 20 transaksi, dianggap bot (transaksi receh).`,
      `Likuiditas pool ≥ <b>${usd(c.minLiquidityUsd)}</b>.`,
      `Harga 5 menit tidak turun lebih dari <b>${Math.abs(c.minPriceChange5m)}%</b>.`,
      `Koin sudah lulus ≥ <b>${c.minAgeMinForSignal} menit</b> (koin yang baru lulus sering dipompa bot lalu dibuang).`,
      `Harga 5 menit belum naik lebih dari <b>${c.maxPc5mForSignal}%</b> (sudah terbang = masuk telat).`,
      `Market cap ≥ <b>${usd(c.minMcapForSignal)}</b> dan likuiditas ≥ <b>${usd(c.minLiquidityForSignal)}</b> (koin yang baru lulus di ±$30K dan langsung dipompa sering langsung dibuang).`,
    ]],
    ['3a. Gerbang pool resmi (wajib, tidak bisa ditutup skor)', [
      'Pool harus <b>dibuat oleh pump.fun</b> saat koin lulus. LP pool resmi dibakar, jadi likuiditasnya tidak bisa dicabut.',
      'Alamat berakhiran "pump" <b>bukan bukti</b> koin asli: siapa pun bisa membuat alamat dan pool seperti itu.',
      'Pool buatan sendiri, pool terbalik, atau pool yang tidak terbaca: <b>tidak pernah dapat sinyal</b>.',
      'Gerbang ini hanya mencegah likuiditas dicabut. Koin resmi tetap bisa anjlok karena holder besar menjual.',
      `<b>Cek token LP</b>: dibaca langsung dari blockchain. Dibakar atau dipegang program pump.fun = aman. Wallet memegang ≥ ${LP_WALLET_LIMIT}% token LP (dihitung dari lp_supply pool) = <b>tidak diberi sinyal</b>. Belum terbaca = paling tinggi SEDANG.`,
    ]],
    ['3b. Cek holder sebelum sinyal (gratis, RPC Solana)', [
      'Dicek hanya untuk koin yang sudah lolos syarat di atas. Selama belum dicek, koin ditandai 🔎 dan <b>belum diberi sinyal</b>. Hasil cek berlaku ' + (c.holders.recheckMs / 60000) + ' menit.',
      `10 holder teratas (tanpa pool PumpSwap) pegang ≤ <b>${c.holders.maxTop10Pct}%</b> supply, tapi tidak kurang dari <b>${c.holders.minTop10Pct}%</b> (terlalu rata = suplai kemungkinan dipecah ke banyak wallet milik satu pihak, lalu dijual bersamaan). Koin yang ditolak karena ini tetap dicatat hasilnya.`,
      `Satu holder terbesar pegang ≤ <b>${c.holders.maxSingleHolderPct}%</b>.`,
      `Dev (pembuat koin) masih pegang ≤ <b>${c.holders.maxDevPct}%</b>, dan tidak ada ≥ 2 holder teratas yang diisi SOL oleh dev.`,
      `<b>Bundle</b>: kurang dari ${c.holders.maxBundle} holder teratas yang pertama kali beli di blok yang sama.`,
      `<b>Sumber SOL sama</b> (versi gratis bubble map): kurang dari ${c.holders.maxCluster} holder teratas yang diisi dari wallet yang sama.`,
      `<b>Wallet baru</b>: kurang dari ${c.holders.maxFreshWallets} dari 10 holder teratas yang wallet-nya baru (< 24 jam).`,
      c.holders.strict ? 'Mode <b>ketat</b>: koin yang gagal dicek tidak diberi sinyal.' : 'Mode <b>longgar</b> (belum ada RPC sendiri): kalau cek gagal 2x karena RPC publik menolak, sinyal tetap muncul (asal pool-nya sudah terbukti resmi) dengan tanda ⚠️ holder belum dicek.',
      'Sumber dana diambil dari transfer SOL masuk pertama wallet. Bursa atau layanan yang sangat ramai tidak dihitung sebagai sumber yang sama.',
      'Batasan: komplotan yang mengisi tiap wallet lewat bursa atau sumber berbeda tetap tidak terdeteksi; RPC publik kadang sibuk sehingga cek tertunda.',
    ]],
    ['4. Tingkat sinyal', [
      'Tahap ini adalah syarat lolos. Label akhir yang ditampilkan ada di bagian 4b.',
      `🟡 <b>KANDIDAT</b>: lolos saringan, ≥ <b>${c.candidate.buys5m} beli</b> dan volume ≥ <b>${usd(c.candidate.volume5mUsd)}</b> dalam 5 menit.`,
      `🟢 <b>KUAT</b>: lolos saringan, ≥ <b>${c.strong.buys5m} beli</b> dan volume ≥ <b>${usd(c.strong.volume5mUsd)}</b> dalam 5 menit.`,
      `🔥 <b>Tren 1 jam</b> (minimal KANDIDAT): ≥ <b>${c.momentum1h.buys1h} beli</b> dan volume ≥ <b>${usd(c.momentum1h.volume1hUsd)}</b> dalam 1 jam, beli ≥ ${pct(c.momentum1h.minBuyRatio)}, rata-rata ≥ $${c.minAvgTradeUsd}/trx, harga 1 jam naik, 5 menit terakhir tidak sedang dibuang, dan lolos saringan umur & "sudah terbang".`,
      'Sinyal dinilai ulang tiap menit. Sinyal <b>pertama</b> dicatat (jam dan market cap) dan tidak hilang walau statusnya turun.',
    ]],
    ['4b. Label KUAT / SEDANG / LEMAH', [
      'Koin yang lolos semua syarat di atas diberi skor di belakang layar (angka skornya tidak ditampilkan, supaya tidak memancing judi). Yang tampil hanya labelnya.',
      'Poin (versi 4): porsi beli 5 menit 52–65% (maks 15), rata-rata per transaksi $25–75 (maks 10), likuiditas ≥ $20K (+5), volume level KUAT (+10), tren 1 jam (+5). <b>Momentum</b>: harga 5 menit naik ≥ 5% dan volume 5 menit ≥ 1,2× rata-rata per 5 menit dalam 1 jam = +20; harga naik saja = +10; datar = +3; harga 5 menit turun = −20 dan tidak boleh KUAT. Holder: top 10 < 15% = 15, < 20% = 12, < 25% = 8, < 30% = 3; tanpa bundle/sumber SOL sama (maks 10); dev sudah lepas (0% = 5, ≤ 5% = 3); holder bukan wallet baru (+5). <b>Koin lulus &lt; 1 jam</b>: holder terlalu rata (top 10 &lt; 10% dan holder terbesar &lt; 1,5%) = −10 dan paling tinggi SEDANG; dev 0% tidak dapat poin.',
      '🟢 <b>KUAT</b> = skor ≥ 70. 🟡 <b>SEDANG</b> = 45–69. ⚪ <b>LEMAH</b> = di bawah 45. Koin yang holdernya belum bisa dicek paling tinggi SEDANG. Begitu juga koin yang sumber dana holdernya kurang dari separuh terbaca.',
      '🔗 Haiku memberi paling tinggi <b>LEMAH</b> untuk koin tanpa situs, X, atau media sosial sama sekali. Kalau tautannya tidak terbaca, koin tidak dihukum.',
      '🤖 <b>KUAT wajib disetujui Haiku</b>. Label akhir = yang lebih rendah antara detektor dan Haiku. Selama Haiku belum menilai (atau sedang gagal/kehabisan batas harian), label maksimal SEDANG. Haiku menilai tiap koin sekali, plus maksimal satu penilaian ulang kalau detektor naik ke KUAT dengan data lebih lengkap. Penilaian ulang hanya boleh menurunkan atau mempertahankan label, dan tidak membuka posisi paper trade Haiku.',
      '📲 Telegram dikirim saat <b>detektor atau Haiku</b> memberi <b>SEDANG</b> atau <b>KUAT</b> (label masing-masing, bukan label akhir). Satu pesan per koin berisi label keduanya; kalau detektor duluan, pesan menunggu Haiku sampai ±90 detik. Pesan baru hanya kalau label naik dari SEDANG ke KUAT, plus pesan susulan singkat kalau Haiku kemudian menilai lebih rendah. Tautan "beli di web" membuka panel beli koin itu. Label <b>LEMAH</b> tidak ditampilkan sebagai sinyal (masuk blok "tidak berlaku lagi" untuk evaluasi).',
    ]],
    ['4c. Halaman 💎 Dibeli smart money', [
      'Tiap 2 menit isi wallet smart money dipindai. Koin pump.fun yang muncul setelah wallet pertama kali dipindai = <b>pembelian baru</b> (isi lama wallet tidak dihitung).',
      '🔴 <b>BAHAYA</b>: honeypot, gagal cek holder (top 10, holder terbesar, dev, bundle, sumber SOL sama, wallet baru), atau sudah dikeluarkan detektor.',
      `🟡 <b>WASPADA</b>: masih di bonding curve, MC < ${usd(c.minMcapForSignal)}, likuiditas < ${usd(c.minLiquidityForSignal)}, 5 menit terakhir lebih banyak jual, harga 1 jam turun ≥ 30%, atau holder belum dicek.`,
      '🟢 <b>LOLOS</b>: tidak ada tanda bahaya/waspada; diberi label KUAT/SEDANG/LEMAH dengan skor yang sama seperti detektor.',
      `📲 Pembelian baru oleh wallet yang 🔔-nya dinyalakan dikirim ke Telegram, sekali per wallet per koin, termasuk yang WASPADA/BAHAYA (putusannya tertulis di pesan). Nilai di bawah $${c.smartNotify.minUsd} dilewati karena sering berupa token kiriman spam. Token yang dikirim orang lain (wallet tidak membayar apa pun) juga tidak dikirim, berapa pun nilainya.`,
    ]],
    ['5. Tanda waspada di daftar koin', [
      '🔁 <b>angka</b> (tab Sedang bersinyal): sudah berapa kali koin masuk ke kolom itu. Masuk pertama tidak diberi tanda.',
      '🤖 <b>bot</b>: transaksi banyak tapi receh. Koin ini disembunyikan.',
      `💧 <b>likuiditas tipis</b>: likuiditas < ${usd(c.minLiquidityUsd)}. Koin ini disembunyikan.`,
      '📉 <b>jual menang</b>: transaksi jual lebih banyak dari beli dalam 5 menit.',
      `⚠️ <b>harga turun</b>: harga 5 menit turun ≥ ${Math.abs(c.dumpPct)}%.`,
      '🔎 <b>cek holder…</b>: sedang/menunggu cek holder. 🛑 <b>holder bahaya</b>: gagal cek holder (alasannya terlihat di panel koin).',
      `⏳ <b>baru lulus, tunggu</b>: umur < ${c.minAgeMinForSignal} menit. 🚀 <b>sudah terbang</b>: harga 5 menit > +${c.maxPc5mForSignal}%.`,
    ]],
    ['6. Evaluasi sinyal', [
      'Tiap sinyal dicatat cirinya saat muncul (umur koin, MC, likuiditas, rata-rata transaksi, porsi beli, kenaikan 5 menit & 1 jam), lalu hasilnya diikuti: naik tertinggi, turun terdalam, terakhir.',
      '🟢 <b>Berhasil</b> = naik ≥ 30% dari MC sinyal sebelum turun 30%. 🔴 <b>Gagal</b> = turun 30% duluan. ⚪ Belum jelas = belum menyentuh keduanya. 🪤 <b>Rug</b> (likuiditas dicabut) selalu dihitung gagal.',
      'Sinyal yang gagal, lewat 24 jam, atau ditandai bot <b>tidak dihapus</b>: pindah ke blok "Sinyal tidak berlaku lagi" untuk bahan evaluasi.',
      'Hasil paper trade pemilik ikut dibandingkan: ciri koin yang untung vs rugi.',
      'Evaluasi harian otomatis tiap 08.47 WIB mengirim laporan + usulan angka patokan. Perubahan aturan tetap diputuskan pemilik.',
    ]],
    ['7. Paper trade', [
      `Modal virtual awal $${c.paper.startBalanceUsd.toLocaleString('id-ID')}. Biaya + slippage ${c.paper.costPct}% tiap beli dan tiap jual. Harga dibaca langsung dari pool PumpSwap saat tombol ditekan (cadangan: DexScreener).`,
      'Beli koin yang sama berkali-kali digabung jadi satu posisi dengan harga rata-rata.',
      `Tiap pembelian otomatis dijual semua di +${c.paper.takeProfitPct}% atau ${c.paper.stopLossPct}% dari modal (sudah termasuk biaya), dicek tiap ${c.paper.exitCheckMs / 1000} detik. Kalau harga melompat, hasilnya bisa lewat dari batas itu. Tidak ada jual manual.`,
      `Reset saldo mengembalikan saldo ke $${c.paper.resetBalanceUsd} dan tidak menghapus riwayat: posisi terbuka diarsipkan.`,
      'Recharge menambah saldo virtual. Tiap isi ulang tercatat di tab Ditutup dan tidak dihitung sebagai untung/rugi.',
    ]],
  ];
  const log = CHANGELOG.map(([d, t]) => `<li><span>${d}</span>${t}</li>`).join('');
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e0f11"><title>Aturan detektor · MEME INTELLIGENCE</title>
<style>
  body { margin:0; background:#0e0f11; color:#f1f3f5; font:15px/1.6 Inter, ui-sans-serif, system-ui, -apple-system, sans-serif; }
  .top { position:sticky; top:0; background:rgba(14,15,17,.95); border-bottom:1px solid #262a31; padding:12px 16px; display:flex; align-items:center; gap:12px; }
  .top a { color:#f1f3f5; text-decoration:none; font-size:26px; line-height:1; }
  .top b { font-size:16px; }
  main { max-width:760px; margin:0 auto; padding:16px 16px 60px; }
  .intro { color:#8b93a1; font-size:13px; }
  section { background:#16181c; border:1px solid #262a31; border-radius:14px; padding:14px 16px; margin:12px 0; }
  h2 { font-size:16px; margin:0 0 6px; }
  ul { margin:0; padding-left:18px; } li { margin:6px 0; }
  b { color:#5cf29a; font-weight:700; }
  .log li { list-style:none; margin-left:-18px; padding:8px 0; border-bottom:1px solid #262a31; }
  .log li span { display:block; color:#8b93a1; font-size:12px; }
</style></head><body>
<div class="top"><a href="/" aria-label="kembali">‹</a><b>📖 Aturan detektor</b></div>
<main>
  <p class="intro">Acuan semua syarat yang dipakai mesin detektor MEME INTELLIGENCE. Angka di halaman ini diambil langsung dari pengaturan mesin, jadi selalu sama dengan yang sedang dipakai. Pakai halaman ini saat mengevaluasi sinyal yang gagal.</p>
  ${sections.map(([h, items]) => `<section><h2>${h}</h2><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul></section>`).join('')}
  <section class="log"><h2>📝 Riwayat perubahan aturan</h2><ul>${log}</ul></section>
</main></body></html>`;
}
