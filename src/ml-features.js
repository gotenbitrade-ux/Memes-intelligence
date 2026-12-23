// Ubah paket data koin (yang sama dengan untuk Haiku) jadi daftar angka untuk juri ML.
// Urutan FEATURES tidak boleh diubah diam-diam: model yang sudah dilatih membaca angka sesuai urutan ini.
// Kalau daftar ini berubah, naikkan FEATURE_VERSION; model lama otomatis tidak dipakai sampai dilatih ulang.
export const FEATURE_VERSION = 1;

const num = (x) => (x == null || x === '' || Number.isNaN(Number(x)) ? null : Number(x));
const ratio = (a, b) => (num(a) == null || !num(b) ? null : num(a) / num(b));
const LP = { aman: 1, bahaya: -1 };
const TIER = { lemah: 1, sedang: 2, kuat: 3 };

export const FEATURES = [
  ['umur_menit', (p) => num(p.umur_sejak_lulus_menit)],
  ['mc_usd', (p) => num(p.mc_usd)],
  ['likuiditas_usd', (p) => num(p.likuiditas_usd)],
  ['likuiditas_per_mc', (p) => ratio(p.likuiditas_usd, p.mc_usd)],
  ['beli_5m', (p) => num(p.beli_5m)],
  ['jual_5m', (p) => num(p.jual_5m)],
  ['porsi_beli_5m', (p) => {
    const b = num(p.beli_5m);
    const s = num(p.jual_5m);
    return b == null || s == null || b + s === 0 ? null : b / (b + s);
  }],
  ['rata2_transaksi_usd', (p) => num(p.rata2_per_transaksi_usd)],
  ['volume_5m_usd', (p) => num(p.volume_5m_usd)],
  ['volume_1h_usd', (p) => num(p.volume_1h_usd)],
  ['volume_1h_per_likuiditas', (p) => ratio(p.volume_1h_usd, p.likuiditas_usd)],
  ['porsi_beli_1h', (p) => {
    const b = num(p.beli_1h);
    const s = num(p.jual_1h);
    return b == null || s == null || b + s === 0 ? null : b / (b + s);
  }],
  ['harga_5m_pct', (p) => num(p.harga_5m_pct)],
  ['harga_1h_pct', (p) => num(p.harga_1h_pct)],
  ['mc_per_puncak', (p) => ratio(p.mc_usd, p.mc_tertinggi_sejak_lulus_usd)],
  ['top10_pct', (p) => num(p.holder?.top10_pct)],
  ['holder_terbesar_pct', (p) => num(p.holder?.holder_terbesar_pct)],
  ['dev_pct', (p) => num(p.holder?.dev_pct)],
  ['suplai_dibakar_pct', (p) => num(p.holder?.suplai_dibakar_pct)],
  ['dev_membakar_pct', (p) => num(p.holder?.dev_membakar_pct)],
  ['bundle_wallet', (p) => num(p.holder?.bundle_wallet)],
  ['sumber_sol_sama', (p) => num(p.holder?.sumber_sol_sama)],
  ['wallet_baru', (p) => num(p.holder?.wallet_baru)],
  ['wallet_komplotan', (p) => num(p.holder?.wallet_komplotan)],
  ['lp_status', (p) => (p.holder && typeof p.holder === 'object' && p.holder.likuiditas_lp in LP ? LP[p.holder.likuiditas_lp] : null)],
  ['smart_money_masuk', (p) => num(p.smart_money_masuk)],
  ['jumlah_sosial', (p) => (p.sosial ? ['twitter', 'telegram', 'website'].filter((k) => p.sosial[k]).length : null)],
  ['tren_1jam', (p) => (Array.isArray(p.tanda_detektor) ? (p.tanda_detektor.includes('trend1h') ? 1 : 0) : num(p.tren_1jam))],
  ['label_detektor', (p) => TIER[p.label_detektor] ?? null],
];

export const FEATURE_NAMES = FEATURES.map(([n]) => n);

// Angka yang tidak ada (null) dibiarkan null: model menanganinya sendiri (LightGBM/RF) atau diisi median (regresi logistik)
export function toFeatures(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  return FEATURES.map(([, f]) => {
    try {
      const v = f(p);
      return v == null || !Number.isFinite(v) ? null : v;
    } catch {
      return null;
    }
  });
}
