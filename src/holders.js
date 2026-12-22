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
import { createOrigins } from './origins.js';
import { burnedPct, INCINERATOR, MIN_BURN_PCT } from './burns.js';
import { b58encode, checkLp, judgePool, parsePool } from './pool.js';
const DEFAULT_RPCS = [
  rpcFromEnv(process.env.HOLDER_RPC),
  rpcFromEnv(process.env.SOLANA_RPC),
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
].filter(Boolean);
export { b58encode, parsePool };

export function makeRpc(urls = DEFAULT_RPCS, { gapMs = 200, fetchImpl = fetch } = {}) {
  urls = [...new Set(Array.isArray(urls) ? urls : [urls])];
  let last = 0;
  let cur = 0; // RPC yang terakhir berhasil dipakai duluan
  return async function rpc(method, params, { heliusOnly = false } = {}) {
    const list = heliusOnly ? urls.filter((u) => /helius/i.test(u)) : urls;
    if (!list.length) throw new Error(`${method}: butuh RPC Helius`);
    const wait = last + gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    let lastErr = '';
    for (let k = 0; k < list.length * 2; k++) {
      const i = heliusOnly ? k % list.length : (cur + k) % list.length;
      try {
        const res = await fetchImpl(list[i], {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        if (res.status === 429 || res.status >= 500 || res.status === 403) {
          lastErr = `HTTP ${res.status} ${new URL(list[i]).host}`;
          if (k >= list.length - 1) await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        const j = await res.json();
        if (j.error) {
          // metode diblokir di RPC ini (mis. -32601/-32005): coba RPC lain
          lastErr = `${new URL(list[i]).host}: ${j.error.message || 'error'}`;
          continue;
        }
        if (!heliusOnly) cur = i;
        return j.result;
      } catch (e) {
        lastErr = String(e?.message || e);
      }
    }
    throw new Error(`${method}: semua RPC gagal (${lastErr})`);
  };
}

function maxGroup(values) {
  const m = new Map();
  for (const v of values) if (v != null) m.set(v, (m.get(v) || 0) + 1);
  let best = 0;
  for (const n of m.values()) best = Math.max(best, n);
  return best;
}

export async function checkHolders(mint, pairAddress, { rpc = makeRpc(), now = Date.now(), suspects = [], origins = createOrigins(), burns = null } = {}) {
  const supplyRes = await rpc('getTokenSupply', [mint]);
  const supply = Number(supplyRes?.value?.uiAmount) || 0;
  if (!supply) throw new Error('supply tidak terbaca');

  // Pool PumpSwap: alamat rekening token pool (dikeluarkan dari hitungan) + dev
  // Gerbang pool resmi: kalau gagal, langsung berhenti (hemat panggilan RPC). Kalau akun tidak terbaca,
  // lempar error supaya dicoba lagi; selama belum terbaca koin tidak diberi sinyal.
  if (!pairAddress) throw new Error('alamat pool belum ada');
  const acc = await rpc('getAccountInfo', [pairAddress, { encoding: 'base64' }]);
  if (!acc?.value) throw new Error('akun pool tidak terbaca');
  const gate = judgePool(mint, acc.value);
  if (!gate.ok) return { at: now, poolOk: false, poolWhy: gate.why, poolCreator: gate.pool?.creator || null, holdersChecked: 0 };
  // Cek likuiditas: siapa yang memegang token LP (dibakar / program pump.fun / wallet)
  const lp = await checkLp(mint, pairAddress, gate.pool, rpc);
  if (lp.lpStatus === 'diperiksa') lp.lpStatus = lp.lpWalletPct >= LP_WALLET_LIMIT ? 'bahaya' : 'aman';
  try {
    return { ...(await readHolders(mint, pairAddress, gate.pool, { rpc, now, suspects, supply, origins, burns, decimals: supplyRes?.value?.decimals })), ...lp };
  } catch (e) {
    e.poolOk = true; // pool sudah terbukti resmi, hanya data holder yang gagal terbaca
    throw e;
  }
}

// Wallet (bukan program/pembakaran) yang memegang >= 10% token LP bisa mencabut likuiditas berarti
export const LP_WALLET_LIMIT = 10;

async function readHolders(mint, pairAddress, pool, { rpc, now, suspects, supply, origins, burns, decimals }) {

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
  let agesKnown = 0;
  let freshWallets = 0;
  for (const h of top) {
    try {
      const f = await origins.get(rpc, h.owner, now);
      funders.push(f.funder);
      if (f.createdAt) agesKnown++;
      if (f.createdAt && now - f.createdAt < 24 * 3600e3) freshWallets++;
    } catch {
      funders.push(null);
    }
  }
  // Sumber yang mengisi >= 2 holder: bursa/layanan ramai tidak dihitung sebagai satu komplotan
  const services = new Set();
  for (const f of new Set(funders.filter((x, i) => x && funders.indexOf(x) !== i))) {
    try {
      if (await origins.isService(rpc, f, now)) services.add(f);
    } catch {}
  }
  const devFunded = pool?.coinCreator ? funders.filter((f) => f === pool.coinCreator).length : 0;

  // Pembakaran (hanya tanda, tidak ikut dinilai). Gagal terbaca = tidak menggagalkan cek holder.
  const burned = burnedPct(supply, holders.filter((h) => h.owner === INCINERATOR).reduce((s, h) => s + h.pct, 0));
  let devBurn = {};
  if (burns && burned >= MIN_BURN_PCT && pool?.coinCreator) {
    try {
      devBurn = await burns.read(rpc, mint, pool.coinCreator, decimals);
    } catch (e) {
      devBurn = { devBurnError: String(e?.message || e).slice(0, 120) };
    }
  }

  return {
    burnedPct: burned,
    ...devBurn,
    at: now,
    poolOk: true,
    holdersChecked: top.length,
    // Berapa holder yang datanya benar-benar terbaca. Data kosong tidak boleh dianggap bersih.
    fundersKnown: funders.filter(Boolean).length,
    slotsKnown: firstSlots.filter((x) => x != null).length,
    agesKnown,
    suspects: top.filter((h) => suspects.includes(h.owner)).length,
    top10Pct: round(top10Pct),
    maxHolderPct: round(maxHolderPct),
    devPct: devPct == null ? null : round(devPct),
    dev: pool?.coinCreator || null,
    bundleSize: maxGroup(firstSlots),
    clusterSize: maxGroup(funders.filter((f) => !services.has(f))),
    serviceFunded: funders.filter((f) => services.has(f)).length,
    devFunded,
    freshWallets,
  };
}

export const FLAT_REASON = 'holder terlalu rata, suplai kemungkinan dipecah ke banyak wallet';
// Koin ditolak HANYA karena holder terlalu rata? Koin seperti ini dicatat hasilnya untuk menguji aturannya.
export const onlyFlat = (bad) => bad?.length === 1 && bad[0].startsWith(FLAT_REASON);

// Nilai hasil cek: daftar alasan gagal (kosong = lolos)
export function judgeHolders(h, cfg) {
  const bad = [];
  if (!h) return ['belum dicek'];
  if (h.poolOk === false) return [`bukan pool resmi pump.fun: ${h.poolWhy || 'tidak cocok'}`];
  if (h.unchecked) return [];
  // Likuiditas bisa ditarik wallet = sama bahayanya dengan pool palsu
  if (h.lpStatus === 'bahaya') bad.push(`${h.lpWalletPct}% token LP dipegang wallet, likuiditas bisa ditarik`);
  if (h.top10Pct > cfg.maxTop10Pct) bad.push(`top 10 pegang ${h.top10Pct}%`);
  if (h.holdersChecked >= 5) {
    if (cfg.fakeTop10Pct != null && h.top10Pct < cfg.fakeTop10Pct) bad.push(`sebaran holder tidak wajar (top 10 cuma ${h.top10Pct}%)`);
    else if (cfg.minTop10Pct != null && h.top10Pct < cfg.minTop10Pct) bad.push(`${FLAT_REASON} (top 10 cuma ${h.top10Pct}%)`);
  }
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
