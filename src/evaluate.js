// EVALUASI SINYAL: tiap sinyal dicatat ciri-cirinya saat muncul, lalu diikuti hasilnya
// (naik tertinggi, turun terdalam, sekarang). Dari sini kelihatan ciri sinyal yang sering gagal,
// supaya patokan detektor bisa diperketat berdasarkan data, bukan tebakan.

export const WIN_PCT = 30; // naik >= 30% dari MC sinyal sebelum turun 30% = berhasil
export const LOSS_PCT = -30; // turun >= 30% dari MC sinyal (sebelum sempat naik 30%) = gagal

// Hasil satu sinyal: 'win' | 'loss' | 'open' (belum jelas)
export function outcome(r) {
  // Likuiditas dicabut = gagal, walau MC-nya sempat terlihat naik
  if (r.rugged_at) return 'loss';
  const sig = Number(r.signal_mcap) || 0;
  if (!sig) return 'open';
  const up = ((Number(r.peak_mcap) || sig) / sig - 1) * 100;
  const down = ((Number(r.low_mcap) || sig) / sig - 1) * 100;
  const hitUp = up >= WIN_PCT;
  const hitDown = down <= LOSS_PCT;
  if (hitUp && (!hitDown || (r.peak_at || 0) <= (r.low_at || 0))) return 'win';
  if (hitDown) return 'loss';
  return 'open';
}

export function pctFrom(sig, v) {
  sig = Number(sig) || 0;
  return sig && v ? (Number(v) / sig - 1) * 100 : null;
}

// Kelompok ciri sinyal, untuk melihat mana yang sering gagal
const BUCKETS = [
  ['Label sinyal', (r) => (r.best_tier ? { kuat: 'KUAT', sedang: 'SEDANG', lemah: 'LEMAH' }[r.best_tier] : null)],
  ['Jenis sinyal', (r) => (r.trend1h ? '🔥 Tren 1 jam' : r.level === 'strong' ? 'KUAT' : 'KANDIDAT')],
  ['Umur koin saat sinyal', (r) => (r.age_min == null ? null : r.age_min < 30 ? '< 30 menit' : r.age_min < 120 ? '30 menit – 2 jam' : '> 2 jam')],
  ['MC saat sinyal', (r) => (!r.signal_mcap ? null : r.signal_mcap < 50e3 ? '< $50K' : r.signal_mcap < 200e3 ? '$50K – $200K' : '> $200K')],
  ['Likuiditas', (r) => (r.liquidity == null ? null : r.liquidity < 20e3 ? '< $20K' : r.liquidity < 50e3 ? '$20K – $50K' : '> $50K')],
  ['Rata-rata per transaksi', (r) => (r.avg_trade == null ? null : r.avg_trade < 40 ? '< $40' : r.avg_trade < 100 ? '$40 – $100' : '> $100')],
  ['Porsi beli 5 menit', (r) => {
    const t = (r.buys5m || 0) + (r.sells5m || 0);
    if (!t || r.buys5m == null) return null;
    const p = r.buys5m / t;
    return p < 0.6 ? '55 – 60%' : p < 0.7 ? '60 – 70%' : '> 70%';
  }],
  ['10 holder teratas', (r) => (r.top10_pct == null ? null : r.top10_pct < 15 ? '< 15%' : r.top10_pct < 25 ? '15 – 25%' : '> 25%')],
  ['Harga 5 menit saat sinyal', (r) => (r.pc5m == null ? null : r.pc5m < 10 ? 'naik < 10%' : r.pc5m < 30 ? 'naik 10 – 30%' : 'naik > 30% (sudah terbang)')],
];

// Kelipatan tertinggi yang dicapai setelah sinyal (peak / MC sinyal)
export function maxMult(r) {
  const sig = Number(r.signal_mcap) || 0;
  return sig ? (Number(r.peak_mcap) || sig) / sig : 1;
}

// Rekap per hari (WIB), untuk evaluasi harian
function byDay(rows) {
  const m = new Map();
  for (const r of rows) {
    const d = new Date((r.signal_at || 0) + 7 * 3600e3).toISOString().slice(0, 10);
    const g = m.get(d) || { day: d, n: 0, win: 0, loss: 0, open: 0, x2: 0, x5: 0, x10: 0 };
    g.n++;
    g[r.outcome]++;
    const x = maxMult(r);
    if (x >= 2) g.x2++;
    if (x >= 5) g.x5++;
    if (x >= 10) g.x10++;
    m.set(d, g);
  }
  return [...m.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

export function summarize(rows) {
  const done = rows.filter((r) => r.outcome !== 'open');
  const wins = done.filter((r) => r.outcome === 'win').length;
  const mult = (k) => rows.filter((r) => maxMult(r) >= k).length;
  const groups = BUCKETS.map(([title, fn]) => {
    const m = new Map();
    for (const r of done) {
      const k = fn(r);
      if (k == null) continue;
      const g = m.get(k) || { key: k, win: 0, loss: 0 };
      g[r.outcome]++;
      m.set(k, g);
    }
    const items = [...m.values()].map((g) => ({ ...g, n: g.win + g.loss, winRate: g.win / (g.win + g.loss) }));
    return { title, items };
  }).filter((g) => g.items.length);
  return {
    total: rows.length,
    done: done.length,
    open: rows.length - done.length,
    win: wins,
    loss: done.length - wins,
    winRate: done.length ? wins / done.length : null,
    groups,
    x2: mult(2),
    x5: mult(5),
    x10: mult(10),
    days: byDay(rows),
    winPct: WIN_PCT,
    lossPct: LOSS_PCT,
  };
}
