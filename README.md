# MEME INTELLIGENCE
Detect before trend.

Mendeteksi koin pump.fun yang **sedang diborong** di menit-menit awal, pakai data real-time dari [PumpPortal](https://pumpportal.fun) (websocket gratis).

## Cara kerja

Dua bagian:

1. **Mesin** (`src/detector.js`), nyala terus 24 jam di server:
   - Buka **satu** koneksi websocket ke PumpPortal, langganan `subscribeNewToken`.
   - Tiap ada koin baru → langsung `subscribeTokenTrade` untuk koin itu.
   - Hitung beli/jual, SOL masuk/keluar, jumlah wallet berbeda yang beli.
   - Setelah **5 menit**, koin dinilai:
     | Wallet beli (5 menit) | Status |
     |---|---|
     | < 20 | sepi → dilepas (`unsubscribeTokenTrade`) |
     | ≥ 50 | **kandidat** |
     | ≥ 100 | **kandidat kuat** |
     Syarat tambahan: minimal 100 transaksi dan beli ≥ 55% dari total transaksi.
   - Koin yang lolos tetap dipantau 1 jam, lalu dilepas.
   - Semua hasil disimpan ke SQLite (`data/meme.db`).
2. **Etalase** (`src/web.js` + `public/index.html`): cuma baca database dan menampilkan tabel. Refresh otomatis tiap 10 detik.

Tanda waspada di tabel:
- **dev sudah jual**: pembuat koin sudah menjual.
- **1 wallet dominan**: satu pembeli menyumbang > 30% SOL beli.

Semua angka patokan ada di `src/config.js`. Itu titik awal, bukan rumus pasti. Kolom `first_window_buyers` menyimpan angka 5 menit pertama, untuk bahan menyetel ulang patokan nanti setelah data numpuk.

## Menjalankan

Butuh Node.js 22.13 atau lebih baru. Tidak ada paket tambahan (pakai WebSocket dan SQLite bawaan Node).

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

- Cek umur wallet pembeli (banyak wallet baru = curiga dev pakai wallet sendiri).
- Notifikasi Telegram untuk kandidat kuat.
- Lacak harga setelahnya, untuk mengukur patokan mana yang benar-benar menangkap koin yang pump.
