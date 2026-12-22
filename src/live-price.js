// Harga langsung untuk panel koin yang sedang dibuka. Hanya untuk tampilan: tidak menyentuh
// detektor, sinyal, atau hitungan ATH. Hasil disimpan sebentar supaya hemat jatah DexScreener.
import { fetchSnapshots } from './dexscreener.js';

export function createLivePrice({ fetchSnaps = fetchSnapshots, ttlMs = 4000 } = {}) {
  const cache = new Map(); // mint -> { at, p }
  return function get(mint, now = Date.now()) {
    const hit = cache.get(mint);
    if (hit && now - hit.at < ttlMs) return hit.p;
    for (const [k, v] of cache) if (now - v.at >= ttlMs) cache.delete(k);
    const p = fetchSnaps([mint], { gapMs: 0 })
      .then(({ snapshots }) => {
        const s = snapshots.get(mint);
        return s ? { mcap: s.marketCapUsd, pc5m: s.priceChange5m, at: now } : null;
      })
      .catch(() => null);
    cache.set(mint, { at: now, p });
    return p;
  };
}
