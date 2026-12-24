# MEME INTELLIGENCE
Detect before trend.

Mendeteksi koin pump.fun yang **sudah lulus ke PumpSwap** dan **sedang diborong**, pakai data gratis dari [PumpPortal](https://pumpportal.fun) dan [DexScreener](https://dexscreener.com).

## Cara kerja (versi gratis, fokus koin yang sudah lulus)

Koin yang baru lahir di pump.fun **tidak** dipantau: terlalu banyak yang palsu (bot bikin ramai, lalu dibuang).
Yang dipantau hanya koin pump.fun (alamat berakhiran `pump`) yang sudah **lulus dari bonding curve ke PumpSwap**. Saham tokenisasi (xStock seperti NVDAx) dan koin launchpad lain tidak ikut.

Sumber data gratis, tanpa API key:
- **PumpPortal** websocket `subscribeMigration`: kabar koin yang lulus.
- **GeckoTerminal** API: tiap 2 menit ambil koin PumpSwap teramai & trending yang lulus **kurang dari 24 jam** lalu (menangkap yang terlewat kabar lulusnya).
- **DexScreener** API: tiap menit cek aktivitas semua koin yang dipantau (30 koin per panggilan).
- **Koin lama tidak masuk**: koin yang lulus lebih dari 24 jam lalu tidak dipantau dan tidak ditampilkan, walau sedang trending. Umur dicek ulang dari jam pool PumpSwap dibuat (DexScreener).

Tiap cek, koin dinilai ulang (jendela 5 menit terakhir):

| Status | Syarat |
|---|---|
| **Kandidat** | ≥ 30 transaksi beli dan volume ≥ $3K |
| **Kandidat kuat** | ≥ 80 transaksi beli dan volume ≥ $10K |

Syarat wajib untuk keduanya (saringan anti-palsu):
- transaksi beli ≥ 55% dari total,
- rata-rata per transaksi ≥ $25 (ribuan transaksi receh = bot),
- likuiditas pool ≥ $10K,
- harga 5 menit tidak turun lebih dari 3%.

Jalur kedua, **🔥 tren 1 jam** (minimal kandidat): ≥ 400 beli & volume ≥ $40K dalam sejam, beli ≥ 55%, rata-rata ≥ $25/trx, harga 1 jam naik, dan 5 menit terakhir tidak sedang dibuang.

Tanda waspada: kemungkinan bot, jual menang, harga turun ≥ 20% dalam 5 menit, likuiditas tipis.

Sinyal pertama dicatat (jam dan market cap). Klik baris koin untuk melihat ATH market cap sejak lulus, hasil sejak sinyal, dan kenaikan maksimal setelah sinyal.

Pantauan disimpan di SQLite dan dipulihkan otomatis setelah server restart.

Batasan versi gratis:
- DexScreener memberi jumlah **transaksi**, bukan wallet unik, dan tidak memisah volume beli/jual.
- Data telat kira-kira 1–2 menit.

Semua angka patokan ada di `src/config.js`.

## Paper trade manual

Tab **Paper trade**: uji sinyal pakai uang virtual (modal awal $1.000, bisa diubah lewat `PAPER_START_USD`).
- Klik baris koin → isi jumlah → **Beli (virtual)**. Harga diambil langsung dari DexScreener saat diklik.
- Di tab Paper trade, jual **25% / 50% / Semua** kapan saja, atau **Beli lagi**.
- Beli koin yang sama berkali-kali digabung jadi satu posisi dengan harga beli rata-rata (seperti pump.fun).
- Biaya + slippage 1,5% dipotong tiap beli dan tiap jual.
- Koin yang masih dipegang tetap dicek harganya walau masa pantau 24 jam sudah habis.
- Tidak ada bot: semua keputusan beli/jual manual.
- Opsional: isi `PAPER_PIN` supaya orang lain yang punya link tidak bisa beli/jual/reset.

## Smart money

Tab **Smart money**: daftar wallet pilihanmu sendiri.
- Tambah dengan menempel link bagikan profil pump.fun (`join.pump.fun/...`), link profil, atau alamat wallet. Alamat wallet diambil otomatis.
- Tiap 2 menit mesin mengecek isi wallet mereka lewat RPC publik Solana (gratis), lalu mencocokkan dengan koin lulus yang dipantau.
- Koin yang dipegang smart wallet dapat tanda 🧠 di kartunya, plus jam pertama kali terlihat masuk. Kalau sudah dijual, tandanya dicoret.
- Opsional: isi `SOLANA_RPC` dengan RPC lain (mis. Helius gratis) kalau RPC publik sering sibuk.

## Menjalankan

Butuh Node.js 22.13 atau lebih baru. Tidak ada paket tambahan (pakai WebSocket, fetch, dan SQLite bawaan Node).

```bash
npm start          # mesin + web sekaligus, buka http://localhost:3000
npm run detector   # mesin saja
npm run web        # web saja
npm test           # tes logika penilaian
```

Variabel lingkungan (opsional): `PORT`, `DB_PATH`, `PUMPPORTAL_WS`, `PAPER_START_USD`, `PAPER_PIN`, `SOLANA_RPC`, `DISCOVER` (isi `0` untuk mematikan penemu trending).

## Deploy

Mesin butuh proses yang nyala terus (bukan serverless). Cocok di Railway, VPS, atau server lain yang bisa menjalankan `npm start` terus-menerus dengan disk/volume untuk folder `data/`.

## Rencana berikutnya

- Hitung wallet unik (butuh sumber data lain, mis. RPC Solana gratis).
- Notifikasi Telegram untuk kandidat kuat.
- Lacak harga setelahnya, untuk mengukur patokan mana yang benar-benar menangkap koin yang pump.

## Notifikasi Telegram (sinyal KUAT)

1. Buat bot lewat @BotFather di Telegram, salin token-nya.
2. Di Railway (layanan meme-detector → Variables) isi `TELEGRAM_BOT_TOKEN` dengan token itu.
3. Buka bot di Telegram, kirim `/start`. Chat langsung terdaftar. `/stop` untuk berhenti.

Yang dikirim:
- Sinyal berlabel KUAT, sekali per koin.
- Pembelian koin pump.fun baru oleh wallet yang 🔔-nya dinyalakan di tab Smart money (bawaan mati), sekali per wallet per koin. Nilai minimal $25, ubah lewat `SMART_NOTIFY_MIN_USD`.

## Cek holder (gratis)

Pakai RPC Solana. RPC publik sering menolak; isi `SOLANA_RPC` dengan RPC gratis sendiri (mis. Helius: `https://mainnet.helius-rpc.com/?api-key=...`) supaya cek holder jalan dan mode ketat aktif.

## 📚 Learning Center (juri AI Claude Haiku 5.5)

Halaman `/belajar` (tombol 📚 di pojok kanan atas): pusat belajar dan jurnal juri AI.
- **Status & biaya**: aktif/belum, biaya dan jumlah panggilan hari ini, biaya 7 hari.
- **Rapor 7 hari**: sinyal lolos Haiku yang tidak anjlok (target 50–70%), KUAT vs SEDANG, koin ditolak tapi naik ≥ 5x (peluang terlewat), dan perbandingan dengan detektor tanpa Haiku.
- **Buku catatan**: pelajaran aktif (maks 15), usulan yang menunggu persetujuan, dan pelajaran yang dibuang.
- **Evaluasi harian** dan **jurnal keputusan**: tiap koin yang dinilai, dengan label, setup, alasan, tanda bahaya, dan hasilnya (diikuti 48 jam).

Haiku aktif hanya kalau `ANTHROPIC_API_KEY` diisi di Variables Railway. Pengaman: satu koin dinilai sekali, stop otomatis di `HAIKU_DAILY_USD` (default $0,20) atau `HAIKU_MAX_CALLS` (default 100) per hari. Pakai saldo kecil tanpa isi ulang otomatis di akun Anthropic.

## 🧪 Data latih juri ML (pencatatan saja)

Tiap koin yang bersinyal dicatat sekali di tabel `ml_samples`: paket data yang sama persis dengan yang dikirim ke Haiku, diambil saat sinyal pertama. Harganya diikuti 24 jam, dan jam pertama kali MC kena +30%, +50% (TP), -30% (SL), MC ≤ $5K, atau likuiditas dicabut ikut dicatat. Label: `tp` (TP +50% lebih dulu), `sl` (SL -30% / rug lebih dulu), `none` (24 jam tanpa keduanya). Sinyal lama yang punya ciri koin disalin sekali sebagai `backfill` (fitur lebih sedikit, urutan TP/SL perkiraan).

Khusus 3 juri, **semua koin lulus** juga difoto sekali di tabel `ml_market` saat umurnya 20–25 menit sejak lulus, memakai data pasar DexScreener yang sudah diambil tiap menit saja (tanpa cek holder, jadi 0 panggilan RPC tambahan). Bagian holder, smart money, dan label detektor dikosongkan, dan fitur `dari_sinyal` = 0 membedakannya dari koin bersinyal. Hasilnya diikuti 24 jam dengan aturan label yang sama. Koin yang lewat 25 menit (mis. setelah restart) tidak difoto. Foto dengan MC di bawah $3K (sudah mati/rug saat difoto) atau di atas $10 juta (data janggal) tetap dicatat dan dinilai, tapi tidak dipakai untuk latihan dan skor (`marketExcluded` di `src/ml-data.js`, `excluded` di `ml/train.py`).

Tidak ada keputusan yang berubah. Data: `/api/ml/samples` (juga ikut di unduhan Learning Center), jumlahnya terlihat di `/belajar`.

## 🎓 3 Juri ML (mode bayangan)

Halaman `/juri`. LightGBM (bobot 50%), Random Forest (30%), dan regresi logistik (20%) menilai tiap koin baru saat sinyal pertama, dari paket data yang sama dengan Haiku. Hasilnya: peluang kena TP +50% sebelum SL -30% / rug dalam 24 jam, per juri dan gabungan. Juri yang tidak sepakat ditandai **ragu**. Foto data pasar semua koin lulus juga dinilai, dicatat di tabel terpisah (`ml_predictions_lulus`), dan skornya ditampilkan terpisah dari skor koin bersinyal.

**Belum dipakai**: tidak membeli, tidak mengubah label detektor/Haiku, tidak mengirim Telegram. Penilaian dikunci saat dibuat lalu dicocokkan dengan hasil 24 jam, jadi skornya jujur.

Pelatihan: layanan Railway terpisah `ml-trainer` (folder `ml/`, Python, Dockerfile) jalan sebagai cron tiap malam 03.00 WIB (`0 20 * * *` UTC), lalu mati sendiri. Ia membaca `/api/ml/samples`, menguji model di 25% koin terbaru yang disisihkan, melatih ulang dari semua data, lalu mengirim model ke `POST /api/ml/models` dengan kunci `ML_TOKEN` (variabel yang sama di kedua layanan). Web menghitung ulang contoh pemeriksaan dan menolak model yang hitungannya berbeda. Butuh minimal 30 koin yang hasilnya sudah jelas (`ML_MIN_ROWS`).

## 🔊 Ringkasan suara

`GET /api/ringkas-evaluasi?bagian=semua` (atau `detektor`, `haiku`, `juri`, `papertrade`, `koin`; `ngobrol` = semua + rincian koin untuk tanya jawab): teks polos bahasa Indonesia untuk dibacakan asisten suara di iPhone lewat Pintasan. Hanya membaca data, semua angka dihitung server, dan isinya sama dengan yang sudah tampil di `/juri`, `/belajar`, dan tab Paper trade.

`GET /ringkasan`: isi `semua` ditambah koin yang sedang bersinyal, dalam HTML jadi tanpa JavaScript, supaya AI pembaca web di HP (mis. Qwen di Off Grid AI) bisa langsung membacanya.

## Halaman Kantor

Halaman `/kantor` (tombol 🏢). Kantor pixel art: Detector, Haiku, 3 Juri, dan Smart Money melaporkan catatan terbarunya. Koin yang bergerak mewakili catatan Detector asli; saat dibuka, koin terakhir diputar ulang sekali. Data dari `GET /api/kantor` (`src/office-data.js`): hanya membaca, tanpa panggilan AI, tanpa angka skor. Detector berjalan mengantar koin yang lolos, Haiku berjalan setelah menilai, dan saat sepi sesekali ada yang jalan santai. Ruangan, titik pijak, dan lorong diatur di `ROOMS`, `SPOT`, dan `PATHS` dalam `public/kantor.html`; dua ruang depan disiapkan untuk agent berikutnya. Tombol **Pantauan** menampilkan tabel koin dari tab "Semua koin lulus" (umur, MC, perubahan 5 menit dan 1 jam), kueri yang sama dan urut volume 5 menit. Layar kecil di dinding ruang kosong kiri dan tombol **Bersinyal** menampilkan koin dari tab "Sedang bersinyal" (bergantian tiap 5 detik kalau lebih dari satu).
