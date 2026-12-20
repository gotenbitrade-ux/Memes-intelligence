// PENEMU KOIN TRENDING (gratis): GeckoTerminal API, tanpa API key.
// Tujuannya menangkap koin pump.fun yang sudah lulus ke PumpSwap dan sedang ramai,
// termasuk yang lulus SEBELUM mesin menyala atau lebih dari 24 jam lalu.
// Batas gratis GeckoTerminal sekitar 30 panggilan/menit; kita cuma pakai beberapa tiap 2 menit.

const BASE = 'https://api.geckoterminal.com/api/v2/networks/solana';
const SKIP = new Set([
  'So11111111111111111111111111111111111111112', // wSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

export function discoverUrls(pages = 2) {
  const urls = [];
  for (let p = 1; p <= pages; p++) {
    urls.push(`${BASE}/dexes/pumpswap/pools?page=${p}&sort=h24_tx_count_desc`);
    urls.push(`${BASE}/dexes/pumpswap/pools?page=${p}&sort=h24_volume_usd_desc`);
  }
  urls.push(`${BASE}/trending_pools?page=1&duration=1h`);
  urls.push(`${BASE}/trending_pools?page=1&duration=5m`);
  return urls;
}

// Ubah balasan GeckoTerminal jadi daftar { mint, pool, name, graduatedAt }.
// Untuk trending_pools (semua DEX), ambil yang DEX-nya pumpswap saja.
export function parsePools(body) {
  const out = [];
  for (const p of Array.isArray(body?.data) ? body.data : []) {
    const dex = p?.relationships?.dex?.data?.id;
    if (dex && dex !== 'pumpswap') continue;
    const baseId = p?.relationships?.base_token?.data?.id || '';
    const mint = baseId.startsWith('solana_') ? baseId.slice(7) : '';
    if (!mint || SKIP.has(mint)) continue;
    // Siapa pun bisa bikin pool di PumpSwap. Koin asli pump.fun alamatnya berakhiran "pump".
    if (!mint.endsWith('pump')) continue;
    const created = Date.parse(p?.attributes?.pool_created_at || '');
    out.push({
      mint,
      pool: p?.attributes?.address || '',
      name: String(p?.attributes?.name || '').split(' / ')[0],
      graduatedAt: Number.isFinite(created) ? created : null,
    });
  }
  return out;
}

export async function discoverTrending({ fetchImpl = fetch, pages = 2, gapMs = 4000 } = {}) {
  const found = new Map();
  let requests = 0;
  let errors = 0;
  let lastError = '';
  for (const url of discoverUrls(pages)) {
    try {
      requests++;
      const res = await fetchImpl(url, { headers: { accept: 'application/json;version=20230302' } });
      if (!res.ok) {
        errors++;
        lastError = `HTTP ${res.status}`;
      } else {
        for (const c of parsePools(await res.json())) if (!found.has(c.mint)) found.set(c.mint, c);
      }
    } catch (e) {
      errors++;
      lastError = String(e?.message || e);
    }
    if (gapMs) await new Promise((r) => setTimeout(r, gapMs));
  }
  return { coins: [...found.values()], requests, errors, lastError };
}
