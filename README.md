# MEME INTELLIGENCE
Detect before trend.

Mendeteksi koin pump.fun yang **sedang diborong** di menit-menit awal, pakai data real-time dari [PumpPortal](https://pumpportal.fun) (websocket gratis).

## Cara kerja (versi gratis)

Semua sumber data gratis, tanpa API key:
- **PumpPortal** websocket: `subscribeNewToken` (koin baru) dan `subscribeMigration` (koin lulus ke DEX).
- **DexScreener** API: tiap menit cek aktivitas koin yang dipantau (30 koin per panggilan).

Dua bagian:

1. **Mesin** (`src/detector.js`), nyala terus 24 jam di server:
   - Tiap koin baru masuk daftar pantau.
   - Tiap menit, ambil dari DexScreener: jumlah beli/jual 5 menit & 1 jam, volume, perubahan harga, market cap.
   - Setelah **5 menit**, koin dinilai:
     | Transaksi beli (5 menit) | Status |
     |---|---|
     | < 20 | sepi → dibuang |
     | ≥ 50 | **kandidat** |
     | ≥ 100 | **kandidat kuat** |
     Syarat tambahan: beli ≥ 55% dari transaksi 5 menit, dan volume 5 menit ≥ $1.000.
   - Koin yang lolos tetap dipantau 1 jam, lalu dilepas.
   - Hasil disimpan ke SQLite.
2. **Etalase** (`src/web.js` + `public/index.html`): baca database, tampilkan tabel, refresh tiap 10 detik.

Batasan versi gratis:
- DexScreener memberi jumlah **transaksi**, bukan jumlah **wallet unik**. Bot bisa menggelembungkan angka ini.
- Data telat kira-kira 1–2 menit, dan koin yang belum diindeks DexScreener dianggap sepi.
- Langganan transaksi real-time PumpPortal (`subscribeTokenTrade`) butuh API key berbayar (0.01 SOL / 10.000 pesan), jadi tidak dipakai.

Semua angka patokan ada di `src/config.js`. Kolom `first_buys_5m` menyimpan angka di menit ke-5, untuk bahan setel ulang patokan.

## Menjalankan

Butuh Node.js 22.13 atau lebih baru. Tidak ada paket tambahan (pakai WebSocket, fetch, dan SQLite bawaan Node).

```bash
npm start          # mesin + web sekaligus, buka http://localhost:3000
npm run detector   # mesin saja
npm run web        # web saja
npm test           # tes logika penilaian
```

Variabel lingkungan (opsional): `PORT`, `DB_PATH`, `PUMPPORTAL_WS`.

## Deploy

Mesin butuh proses yang nyala terus (bukan serverless). Cocok di Railway, VPS, atau server lain yang bisa menjalankan `npm start` terus-menerus dengan disk/volume untuk folder `data/`.

## Rencana berikutnya

- Hitung wallet unik (butuh sumber data lain, mis. RPC Solana gratis).
- Notifikasi Telegram untuk kandidat kuat.
- Lacak harga setelahnya, untuk mengukur patokan mana yang benar-benar menangkap koin yang pump.
