// SKOR SINYAL: dihitung di belakang layar, yang ditampilkan hanya label KUAT / SEDANG / LEMAH.
// Hanya untuk koin yang sudah lolos semua syarat wajib (termasuk cek holder).
// Bobot ini titik awal; disetel ulang dari evaluasi harian.
//
// Versi 2 (21 Des 2026), dari bedah FROGBOY: tag LEMAH di MC $97K (skor 26) lalu naik 5x ke $490K.
// Skor versi 1 justru menghukum tanda paling bagusnya:
//   - harga 5m +29% dihukum −10, padahal di data, sinyal yang harga 5 menitnya NAIK cenderung jalan
//     dan yang harga 5 menitnya TURUN (SI, NISEAI, WAVE, ZENITH) semuanya gagal;
//   - top 10 holder 23,3% dapat 0 poin karena batasnya patah di 22% (holder lainnya sempurna);
//   - likuiditas dinilai dari besar dolarnya, jadi koin kecil yang baru mulai selalu kalah poin
//     dari koin besar yang sudah selesai naik (label SEDANG lama: 1 dari 5 yang berhasil).
// Yang dinilai sekarang: apakah koin SEDANG MULAI JALAN (harga naik + volume 5 menit lebih kencang
// dari rata-rata 1 jam), bukan apakah koin SUDAH BESAR.

// Versi 3 (21 Des 2026), dari bedah brrrrrr (KUAT lalu rug): data holder yang tidak terbaca tidak dapat
// poin, dan koin yang sumber dana holdernya kebanyakan tidak terbaca paling tinggi SEDANG.
export const SCORE_VERSION = 3;
export const TIER_KUAT = 70;
export const TIER_SEDANG = 45;

export function scoreCoin(s, { level, trend1h, holders } = {}) {
  let score = 0;
  const why = [];
  const add = (n, text) => {
    score += n;
    if (text) why.push(`${n > 0 ? '+' : ''}${n} ${text}`);
  };
  const t5 = (s.buys5m || 0) + (s.sells5m || 0);
  const ratio = t5 ? s.buys5m / t5 : 0;
  const avg = t5 ? (s.volume5mUsd || 0) / t5 : 0;
  const pc5 = s.priceChange5m;
  const accel = volumeAccel(s);

  // Tekanan beli (maks 15). Saat koin benar-benar jalan, penjual ambil untung juga, jadi
  // 58–65% beli sudah tekanan yang sehat (FROGBOY 59%).
  add(Math.round(clamp01((ratio - 0.52) / 0.13) * 15), 'porsi beli');
  // Ukuran transaksi wajar = pembeli asli, bukan bot receh (maks 10)
  add(Math.round(clamp01((avg - 25) / 50) * 10), 'rata-rata transaksi');
  // Likuiditas: syarat minimal sudah dicek di saringan, di sini cuma poin kecil
  add(s.liquidityUsd >= 20000 ? 5 : 0, 'likuiditas');
  // Kekuatan volume
  if (level === 'strong') add(10, 'volume KUAT');
  if (trend1h) add(5, 'tren 1 jam');

  // Momentum (maks 20): harga 5 menit naik DAN volume 5 menit lebih kencang dari rata-rata 1 jam
  // = koin sedang mulai jalan. Harga 5 menit turun = tenaga habis / sedang dibuang.
  if (pc5 != null) {
    if (pc5 >= 5 && accel != null && accel >= 1.2) add(20, 'harga naik + volume makin kencang');
    else if (pc5 >= 5) add(10, 'harga 5m naik');
    else if (pc5 >= 0) add(3, 'harga 5m datar');
    else add(-20, 'harga 5m turun');
  }

  // Holder (maks 35): bagian paling penting melawan rug. Top 10 dinilai bertahap, tidak patah.
  if (holders && !holders.unchecked) {
    const t = holders.top10Pct;
    add(t == null ? 0 : t < 15 ? 15 : t < 20 ? 12 : t < 25 ? 8 : t < 30 ? 3 : 0, 'sebaran holder');
    const known = holderDataKnown(holders);
    add(!known.links ? 0 : holders.bundleSize <= 1 && holders.clusterSize <= 1 ? 10 : holders.bundleSize <= 2 && holders.clusterSize <= 2 ? 4 : 0, 'tanpa bundle/cluster');
    add(holders.devPct === 0 ? 5 : holders.devPct != null && holders.devPct <= 5 ? 3 : 0, 'dev sudah lepas');
    add(known.ages && holders.freshWallets <= 2 ? 5 : 0, 'holder bukan wallet baru');
  }

  score = Math.max(0, Math.min(100, score));
  let tier = score >= TIER_KUAT ? 'kuat' : score >= TIER_SEDANG ? 'sedang' : 'lemah';
  // Holder belum dicek: paling tinggi SEDANG (tidak dikirim ke Telegram)
  if ((!holders || holders.unchecked) && tier === 'kuat') tier = 'sedang';
  // Sumber dana holder tidak terbaca = belum terbukti bersih: paling tinggi SEDANG
  if (tier === 'kuat' && !holderDataKnown(holders).links) tier = 'sedang';
  // Harga 5 menit sedang turun: tidak boleh KUAT
  if (pc5 != null && pc5 < 0 && tier === 'kuat') tier = 'sedang';
  return { score, tier, why };
}

// Cukup terbaca = minimal separuh holder teratas punya data
export function holderDataKnown(h) {
  const need = Math.max(1, Math.ceil((h?.holdersChecked || 10) / 2));
  return { links: (h?.fundersKnown || 0) >= need && (h?.slotsKnown || 0) >= need, ages: (h?.agesKnown || 0) >= need };
}

// Volume 5 menit dibanding rata-rata per 5 menit dalam 1 jam terakhir. > 1 = makin ramai.
export function volumeAccel(s) {
  const v1 = s.volume1hUsd || 0;
  if (!v1) return null;
  return ((s.volume5mUsd || 0) * 12) / v1;
}

function clamp01(x) {
  return Math.min(1, Math.max(0, x));
}
