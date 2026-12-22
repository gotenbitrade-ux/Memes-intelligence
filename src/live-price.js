// HARGA LANGSUNG dari pool PumpSwap di blockchain, untuk panel koin yang terbuka dan tombol Beli/Jual.
// Alasannya: DexScreener baru mengganti angkanya sekitar tiap 30 detik.
//
// Harga = isi vault SOL / isi vault token. DexScreener tetap dipakai untuk yang bergerak lambat:
// alamat pool, harga SOL dalam dolar, dan suplai (dari MC). Kalau blockchain gagal terbaca,
// hasilnya otomatis harga DexScreener (src: 'dex').
// Tidak menyentuh detektor, sinyal, atau hitungan ATH.
import { fetchSnapshots, RUG_LIQUIDITY_USD } from './dexscreener.js';
import { makeRpc } from './holders.js';
import { parsePool, PUMPSWAP_PROGRAM } from './pool.js';

const timedFetch = (url, opt) => fetch(url, { ...opt, signal: AbortSignal.timeout(2500) });

function within(promise, ms) {
  let t;
  return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error('RPC terlalu lama')), ms); })]).finally(() => clearTimeout(t));
}

export function createLivePrice({ fetchSnaps = fetchSnapshots, rpc = makeRpc(undefined, { gapMs: 0, fetchImpl: timedFetch }), ttlMs = 4000, dexTtlMs = 15000, chainTimeoutMs = 4000, clock = Date.now } = {}) {
  const dexCache = new Map(); // mint -> { at, p }
  const results = new Map(); // mint -> { at, p }
  const pools = new Map(); // alamat pool -> vault (tidak pernah berubah)

  function cached(map, mint, ttl, make) {
    const now = clock();
    const hit = map.get(mint);
    if (hit && now - hit.at < ttl) return hit.p;
    for (const [k, v] of map) if (now - v.at >= ttl) map.delete(k);
    const p = make();
    map.set(mint, { at: now, p });
    return p;
  }

  const dexSnap = (mint, ttl) => cached(dexCache, mint, ttl, () =>
    fetchSnaps([mint], { gapMs: 0 }).then(({ snapshots }) => snapshots.get(mint) || null).catch(() => null));

  async function vaults(mint, address) {
    if (pools.has(address)) return pools.get(address);
    const acc = (await rpc('getAccountInfo', [address, { encoding: 'base64' }]))?.value;
    const pool = acc?.owner === PUMPSWAP_PROGRAM && acc.data?.[0] ? parsePool(acc.data[0]) : null;
    if (!pool || pool.baseMint !== mint) throw new Error('bukan pool PumpSwap koin ini');
    if (pools.size > 500) pools.clear();
    pools.set(address, pool);
    return pool;
  }

  async function chainPrice(mint, s) {
    const pool = await vaults(mint, s.pairAddress);
    const accs = (await rpc('getMultipleAccounts', [[pool.poolBaseTokenAccount, pool.poolQuoteTokenAccount], { encoding: 'jsonParsed', commitment: 'confirmed' }]))?.value || [];
    const [base, quote] = accs.map((a) => Number(a?.data?.parsed?.info?.tokenAmount?.uiAmountString));
    if (!(base > 0) || !(quote > 0)) throw new Error('isi vault tidak terbaca');
    return { priceUsd: (quote / base) * s.quoteUsd, liquidityUsd: 2 * quote * s.quoteUsd };
  }

  async function read(mint, dexTtl) {
    const s = await dexSnap(mint, dexTtl);
    if (!s) return null;
    const dex = { src: 'dex', price: s.priceUsd, mcap: s.marketCapUsd, pc5m: s.priceChange5m, at: clock() };
    if (s.rugged || s.dexId !== 'pumpswap' || !s.pairAddress || !(s.quoteUsd > 0) || !(s.priceUsd > 0) || !(s.marketCapUsd > 0)) return dex;
    try {
      const c = await within(chainPrice(mint, s), chainTimeoutMs);
      const move = c.priceUsd / s.priceUsd;
      let mcap = s.marketCapUsd * move;
      let price = c.priceUsd;
      // Likuiditas baru saja dicabut: token tidak bisa dijual, nilainya dianggap nol (sama seperti dexscreener.js)
      if (c.liquidityUsd < RUG_LIQUIDITY_USD) {
        const worth = Math.min(1, 1 / Math.max(mcap, 1));
        mcap *= worth;
        price *= worth;
      }
      const pc5m = s.priceChange5m == null ? null : ((1 + s.priceChange5m / 100) * (price / s.priceUsd) - 1) * 100;
      return { src: 'chain', price, mcap, pc5m, dexMcap: s.marketCapUsd, at: clock() };
    } catch {
      return dex;
    }
  }

  // fresh: dipakai tombol Beli/Jual, selalu baca blockchain lagi dan DexScreener paling lama 5 detik lalu
  return (mint, { fresh = false } = {}) => (fresh ? read(mint, 5000) : cached(results, mint, ttlMs, () => read(mint, dexTtlMs)));
}
