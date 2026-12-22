// HARGA LANGSUNG dari pool PumpSwap di blockchain, untuk panel koin, daftar koin, kartu paper trade, dan tombol Beli/Jual.
// Alasannya: DexScreener baru mengganti angkanya sekitar tiap 30 detik.
//
// Harga = (isi vault SOL + virtual_quote_reserves) / isi vault token. virtual_quote_reserves (i128, bisa negatif)
// wajib ikut dihitung: tanpa itu harga 13-24% terlalu rendah di koin nyata (22 Des 2026).
// Lihat pump-public-docs, docs/NEGATIVE_VIRTUAL_QUOTE_RESERVES.md. DexScreener tetap dipakai untuk yang bergerak lambat:
// alamat pool, harga SOL dalam dolar, dan suplai (dari MC). Kalau blockchain gagal terbaca,
// hasilnya otomatis harga DexScreener (src: 'dex').
// Tidak menyentuh detektor, sinyal, atau hitungan ATH.
import { fetchSnapshots, RUG_LIQUIDITY_USD } from './dexscreener.js';
import { makeRpc } from './holders.js';
import { parsePool, PUMPSWAP_PROGRAM, virtualQuoteReserves } from './pool.js';

export const MAX_MANY = 30;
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
    const accs = (await rpc('getMultipleAccounts', [[pool.poolBaseTokenAccount, pool.poolQuoteTokenAccount, s.pairAddress], { encoding: 'jsonParsed', commitment: 'confirmed' }]))?.value || [];
    return poolPrice(accs, s);
  }

  // accs: [vault token, vault SOL, akun pool]
  function poolPrice(accs, s) {
    const [base, quote] = accs.slice(0, 2).map((a) => Number(a?.data?.parsed?.info?.tokenAmount?.uiAmountString));
    const decimals = accs[1]?.data?.parsed?.info?.tokenAmount?.decimals;
    const virtualRaw = Array.isArray(accs[2]?.data) ? virtualQuoteReserves(accs[2].data[0]) : null;
    if (!(base > 0) || !(quote > 0) || decimals == null || virtualRaw == null) throw new Error('isi pool tidak terbaca');
    const effective = quote + Number(virtualRaw) / 10 ** decimals;
    if (!(effective > 0)) throw new Error('cadangan pool tidak wajar');
    return { priceUsd: (effective / base) * s.quoteUsd, liquidityUsd: 2 * quote * s.quoteUsd };
  }

  async function read(mint, dexTtl) {
    const s = await dexSnap(mint, dexTtl);
    if (!s) return null;
    if (!onChain(s)) return fromDex(s);
    try {
      return fromChain(s, await within(chainPrice(mint, s), chainTimeoutMs));
    } catch {
      return fromDex(s);
    }
  }

  const onChain = (s) => !s.rugged && s.dexId === 'pumpswap' && !!s.pairAddress && s.quoteUsd > 0 && s.priceUsd > 0 && s.marketCapUsd > 0;
  const fromDex = (s) => ({ src: 'dex', price: s.priceUsd, mcap: s.marketCapUsd, pc5m: s.priceChange5m, at: clock() });

  function fromChain(s, c) {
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
  }

  // Banyak koin sekaligus (daftar di layar): 1 panggilan DexScreener dan 1-2 panggilan RPC untuk semuanya.
  async function readMany(mints) {
    const now = clock();
    const need = mints.filter((m) => !(dexCache.has(m) && now - dexCache.get(m).at < dexTtlMs));
    if (need.length) {
      const batch = fetchSnaps(need, { gapMs: 0 }).then((r) => r.snapshots).catch(() => new Map());
      for (const m of need) dexCache.set(m, { at: now, p: batch.then((x) => x.get(m) || null) });
    }
    const snaps = new Map(await Promise.all(mints.map(async (m) => [m, await dexSnap(m, dexTtlMs)])));
    const out = new Map();
    for (const [m, s] of snaps) if (s) out.set(m, fromDex(s));
    const chain = [...snaps].filter(([, s]) => s && onChain(s));
    try {
      await within((async () => {
        const fresh = chain.filter(([, s]) => !pools.has(s.pairAddress));
        if (fresh.length) {
          const accs = (await rpc('getMultipleAccounts', [fresh.map(([, s]) => s.pairAddress), { encoding: 'base64' }]))?.value || [];
          if (pools.size > 500) pools.clear();
          fresh.forEach(([m, s], i) => {
            const a = accs[i];
            const pool = a?.owner === PUMPSWAP_PROGRAM && a.data?.[0] ? parsePool(a.data[0]) : null;
            if (pool && pool.baseMint === m) pools.set(s.pairAddress, pool);
          });
        }
        const ready = chain.filter(([, s]) => pools.has(s.pairAddress));
        if (!ready.length) return;
        const keys = ready.flatMap(([, s]) => { const p = pools.get(s.pairAddress); return [p.poolBaseTokenAccount, p.poolQuoteTokenAccount, s.pairAddress]; });
        const accs = (await rpc('getMultipleAccounts', [keys, { encoding: 'jsonParsed', commitment: 'confirmed' }]))?.value || [];
        ready.forEach(([m, s], i) => {
          try { out.set(m, fromChain(s, poolPrice(accs.slice(i * 3, i * 3 + 3), s))); } catch {}
        });
      })(), chainTimeoutMs);
    } catch {} // blockchain tidak terbaca: tetap pakai DexScreener
    return out;
  }

  // RPC menerima maksimal 100 akun per panggilan, 3 akun per koin
  async function many(list) {
    const mints = [...new Set(list)].slice(0, MAX_MANY);
    const now = clock();
    const need = mints.filter((m) => !(results.has(m) && now - results.get(m).at < ttlMs));
    if (need.length) {
      const batch = readMany(need);
      for (const m of need) results.set(m, { at: now, p: batch.then((x) => x.get(m) || null) });
    }
    return new Map(await Promise.all(mints.map(async (m) => [m, await cached(results, m, ttlMs, () => read(m, dexTtlMs))])));
  }

  // fresh: dipakai tombol Beli/Jual, selalu baca blockchain lagi dan DexScreener paling lama 5 detik lalu
  const one = (mint, { fresh = false } = {}) => (fresh ? read(mint, 5000) : cached(results, mint, ttlMs, () => read(mint, dexTtlMs)));
  return Object.assign(one, { many });
}
