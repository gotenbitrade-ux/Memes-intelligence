// SKOR SINYAL: dihitung di belakang layar, yang ditampilkan hanya label KUAT / SEDANG / LEMAH.
// Hanya untuk koin yang sudah lolos semua syarat wajib (termasuk cek holder).
// Bobot ini titik awal; disetel ulang dari evaluasi harian.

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

  // Tekanan beli (maks 20)
  add(Math.round(Math.min(1, Math.max(0, (ratio - 0.55) / 0.2)) * 20), 'porsi beli');
  // Ukuran transaksi wajar = pembeli asli, bukan bot receh (maks 10)
  add(Math.round(Math.min(1, Math.max(0, (avg - 25) / 75)) * 10), 'rata-rata transaksi');
  // Likuiditas dalam (maks 10)
  add(s.liquidityUsd >= 50000 ? 10 : s.liquidityUsd >= 25000 ? 6 : 2, 'likuiditas');
  // Kekuatan volume
  if (level === 'strong') add(10, 'volume KUAT');
  if (trend1h) add(5, 'tren 1 jam');
  // Mengejar harga yang sudah lari = risiko
  if (s.priceChange5m != null && s.priceChange5m > 25) add(-10, 'harga 5m sudah lari');

  // Holder (maks 35): bagian paling penting melawan rug
  if (holders && !holders.unchecked) {
    add(holders.top10Pct < 15 ? 15 : holders.top10Pct < 22 ? 8 : 0, 'sebaran holder');
    add(holders.bundleSize <= 1 && holders.clusterSize <= 1 ? 10 : holders.bundleSize <= 2 && holders.clusterSize <= 2 ? 4 : 0, 'tanpa bundle/cluster');
    add(holders.devPct === 0 ? 5 : holders.devPct != null && holders.devPct <= 5 ? 3 : 0, 'dev sudah lepas');
    add(holders.freshWallets <= 2 ? 5 : 0, 'holder bukan wallet baru');
  }

  score = Math.max(0, Math.min(100, score));
  let tier = score >= TIER_KUAT ? 'kuat' : score >= TIER_SEDANG ? 'sedang' : 'lemah';
  // Holder belum dicek: paling tinggi SEDANG (tidak dikirim ke Telegram)
  if ((!holders || holders.unchecked) && tier === 'kuat') tier = 'sedang';
  return { score, tier, why };
}
