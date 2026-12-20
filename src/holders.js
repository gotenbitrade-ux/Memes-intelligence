// CEK HOLDER (gratis, lewat RPC Solana): saringan anti rug / anti bundle / anti dev.
// Dijalankan hanya untuk koin yang hampir bersinyal, supaya hemat panggilan RPC.
//
// Yang dicek:
// - Top 10 holder: % supply dipegang 10 wallet terbesar (pool PumpSwap tidak dihitung).
// - Holder terbesar: % satu wallet terbesar.
// - Dev: % yang masih dipegang pembuat koin (coin_creator dari akun pool PumpSwap).
// - Bundle: berapa holder teratas yang pertama kali beli di slot (blok) yang sama.
// - Cluster (versi gratis bubble map): berapa holder teratas yang diisi SOL dari wallet sumber yang sama.
// - Wallet baru: berapa holder teratas yang wallet-nya baru dibuat < 24 jam.

// RPC gratis: kalau satu sibuk/menolak, pindah ke yang lain. SOLANA_RPC (mis. Helius gratis) dipakai duluan.
import { rpcFromEnv } from './rpc-url.js';
const DEFAULT_RPCS = [
  rpcFromEnv(process.env.HOLDER_RPC),
  rpcFromEnv(process.env.SOLANA_RPC),
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
].filter(Boolean);
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

// Akun pool PumpSwap: base_mint di offset 43, pool_base_token_account di 139, coin_creator di 211.
export function parsePool(base64) {
  const buf = Buffer.from(base64, 'base64');
  if (buf.length < 243) return null;
  const key = (o) => b58encode(buf.subarray(o, o + 32));
  return { baseMint: key(43), poolBaseTokenAccount: key(139), coinCreator: key(211) };
}

export function makeRpc(urls = DEFAULT_RPCS, { gapMs = 200, fetchImpl = fetch } = {}) {
  urls = [...new Set(Array.isArray(urls) ? urls : [urls])];
  let last = 0;
  let cur = 0; // RPC yang terakhir berhasil dipakai duluan
  return async function rpc(method, params) {
    const wait = last + gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    let lastErr = '';
    for (let k = 0; k < urls.length * 2; k++) {
      const i = (cur + k) % urls.length;
      try {
        const res = await fetchImpl(urls[i], {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        if (res.status === 429 || res.status >= 500 || res.status === 403) {
          lastErr = `HTTP ${res.status} ${new URL(urls[i]).host}`;
          if (k >= urls.length - 1) await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        const j = await res.json();
        if (j.error) {
          // metode diblokir di RPC ini (mis. -32601/-32005): coba RPC lain
          lastErr = `${new URL(urls[i]).host}: ${j.error.message || 'error'}`;
          continue;
        }
        cur = i;
        return j.result;
      } catch (e) {
        lastErr = String(e?.message || e);
      }
    }
    throw new Error(`${method}: semua RPC gagal (${lastErr})`);
  };
}

// Sumber SOL pertama sebuah wallet (siapa yang mengisinya). null kalau wallet terlalu ramai / tidak ketemu.
async function firstFunder(rpc, owner) {
  const sigs = await rpc('getSignaturesForAddress', [owner, { limit: 1000 }]);
  if (!sigs?.length || sigs.length >= 1000) return { funder: null, createdAt: null };
  const oldest = sigs[sigs.length - 1];
  const createdAt = oldest.blockTime ? oldest.blockTime * 1000 : null;
  const tx = await rpc('getTransaction', [oldest.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
  const ins = [...(tx?.transaction?.message?.instructions || []), ...(tx?.meta?.innerInstructions || []).flatMap((x) => x.instructions || [])];
  for (const i of ins) {
    const info = i?.parsed?.info;
    if (i?.program === 'system' && info?.destination === owner && info?.source && info.source !== owner) return { funder: info.source, createdAt };
  }
  // Tidak ada transfer masuk: anggap pembayar biaya transaksi sebagai sumber
  const payer = tx?.transaction?.message?.accountKeys?.[0];
  const payerKey = typeof payer === 'string' ? payer : payer?.pubkey;
  return { funder: payerKey && payerKey !== owner ? payerKey : null, createdAt };
}

function maxGroup(values) {
  const m = new Map();
  for (const v of values) if (v != null) m.set(v, (m.get(v) || 0) + 1);
  let best = 0;
  for (const n of m.values()) best = Math.max(best, n);
  return best;
}

export async function checkHolders(mint, pairAddress, { rpc = makeRpc(), now = Date.now() } = {}) {
  const supplyRes = await rpc('getTokenSupply', [mint]);
  const supply = Number(supplyRes?.value?.uiAmount) || 0;
  if (!supply) throw new Error('supply tidak terbaca');

  // Pool PumpSwap: alamat rekening token pool (dikeluarkan dari hitungan) + dev
  let pool = null;
  if (pairAddress) {
    const acc = await rpc('getAccountInfo', [pairAddress, { encoding: 'base64' }]);
    const p = acc?.value?.data?.[0] ? parsePool(acc.value.data[0]) : null;
    if (p && p.baseMint === mint) pool = p;
  }

  const largest = (await rpc('getTokenLargestAccounts', [mint]))?.value || [];
  const accs = largest.filter((a) => a.address !== pool?.poolBaseTokenAccount);
  // Pemilik tiap rekening token
  const infos = accs.length ? (await rpc('getMultipleAccounts', [accs.map((a) => a.address), { encoding: 'jsonParsed' }]))?.value || [] : [];
  const holders = accs.map((a, i) => ({
    tokenAccount: a.address,
    owner: infos[i]?.data?.parsed?.info?.owner || null,
    pct: ((Number(a.uiAmount) || 0) / supply) * 100,
  })).filter((h) => h.owner && h.owner !== pairAddress);
  const top = holders.slice(0, 10);
  const top10Pct = top.reduce((s, h) => s + h.pct, 0);
  const maxHolderPct = top.length ? Math.max(...top.map((h) => h.pct)) : 0;

  // Dev: saldo coin_creator di koin ini
  let devPct = null;
  if (pool?.coinCreator) {
    const r = await rpc('getTokenAccountsByOwner', [pool.coinCreator, { mint }, { encoding: 'jsonParsed' }]);
    devPct = ((r?.value || []).reduce((s, a) => s + (Number(a.account?.data?.parsed?.info?.tokenAmount?.uiAmount) || 0), 0) / supply) * 100;
  }

  // Bundle: slot pembelian pertama tiap holder teratas (transaksi tertua di rekening tokennya)
  const firstSlots = [];
  for (const h of top) {
    try {
      const s = await rpc('getSignaturesForAddress', [h.tokenAccount, { limit: 1000 }]);
      firstSlots.push(s?.length && s.length < 1000 ? s[s.length - 1].slot : null);
    } catch {
      firstSlots.push(null);
    }
  }

  // Cluster & wallet baru: siapa yang mengisi SOL tiap holder teratas
  const funders = [];
  let freshWallets = 0;
  for (const h of top) {
    try {
      const f = await firstFunder(rpc, h.owner);
      funders.push(f.funder);
      if (f.createdAt && now - f.createdAt < 24 * 3600e3) freshWallets++;
    } catch {
      funders.push(null);
    }
  }
  const devFunded = pool?.coinCreator ? funders.filter((f) => f === pool.coinCreator).length : 0;

  return {
    at: now,
    holdersChecked: top.length,
    top10Pct: round(top10Pct),
    maxHolderPct: round(maxHolderPct),
    devPct: devPct == null ? null : round(devPct),
    dev: pool?.coinCreator || null,
    bundleSize: maxGroup(firstSlots),
    clusterSize: maxGroup(funders),
    devFunded,
    freshWallets,
  };
}

// Nilai hasil cek: daftar alasan gagal (kosong = lolos)
export function judgeHolders(h, cfg) {
  const bad = [];
  if (!h) return ['belum dicek'];
  if (h.unchecked) return [];
  if (h.top10Pct > cfg.maxTop10Pct) bad.push(`top 10 pegang ${h.top10Pct}%`);
  if (cfg.minTop10Pct != null && h.holdersChecked >= 5 && h.top10Pct < cfg.minTop10Pct) bad.push(`sebaran holder tidak wajar (top 10 cuma ${h.top10Pct}%)`);
  if (h.maxHolderPct > cfg.maxSingleHolderPct) bad.push(`1 wallet pegang ${h.maxHolderPct}%`);
  if (h.devPct != null && h.devPct > cfg.maxDevPct) bad.push(`dev pegang ${h.devPct}%`);
  if (h.bundleSize >= cfg.maxBundle) bad.push(`${h.bundleSize} holder beli di blok yang sama (bundle)`);
  if (h.clusterSize >= cfg.maxCluster) bad.push(`${h.clusterSize} holder diisi dari wallet yang sama`);
  if (h.devFunded >= 2) bad.push(`${h.devFunded} holder diisi oleh dev`);
  if (h.freshWallets >= cfg.maxFreshWallets) bad.push(`${h.freshWallets} holder wallet baru`);
  return bad;
}

function round(n) {
  return Math.round(n * 10) / 10;
}
