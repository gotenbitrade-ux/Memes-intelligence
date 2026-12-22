import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b58encode, parsePool, checkHolders, judgeHolders, onlyFlat } from '../src/holders.js';
import { createTracker } from '../src/tracker.js';
import { config } from '../src/config.js';
import { createOrigins, fromHistory } from '../src/origins.js';
import { PUMPSWAP_PROGRAM, b58decode32, judgePool, officialPool, poolAuthority } from '../src/pool.js';
import { scoreCoin } from '../src/score.js';
import { toSnapshot } from '../src/dexscreener.js';
import { openDb } from '../src/db.js';
import { outcome } from '../src/evaluate.js';

const READ = { poolOk: true, holdersChecked: 10, fundersKnown: 10, slotsKnown: 10, agesKnown: 10, lpStatus: 'aman' };

test('base58 & baca akun pool PumpSwap', () => {
  assert.equal(b58encode(new Uint8Array(32)), '1'.repeat(32));
  const buf = Buffer.alloc(300);
  buf.fill(1, 43, 75); buf.fill(2, 139, 171); buf.fill(3, 211, 243);
  const p = parsePool(buf.toString('base64'));
  assert.equal(p.baseMint, b58encode(Buffer.alloc(32, 1)));
  assert.equal(p.coinCreator, b58encode(Buffer.alloc(32, 3)));
});

function fakeRpc({ holders, devAmount = 0, funders = {}, slots = {} }) {
  const pool = Buffer.alloc(300);
  const mintBytes = Buffer.alloc(32, 9); const poolTa = Buffer.alloc(32, 8); const dev = Buffer.alloc(32, 7);
  mintBytes.copy(pool, 43); poolTa.copy(pool, 139); dev.copy(pool, 211);
  b58decode32(poolAuthority(b58encode(mintBytes))).copy(pool, 11);
  const MINT = b58encode(mintBytes), POOLTA = b58encode(poolTa), DEV = b58encode(dev);
  const rpc = async (method, params) => {
    switch (method) {
      case 'getTokenSupply': return { value: { uiAmount: 1000 } };
      case 'getAccountInfo': return { value: { owner: PUMPSWAP_PROGRAM, data: [pool.toString('base64'), 'base64'] } };
      case 'getTokenLargestAccounts': return { value: [{ address: POOLTA, uiAmount: 500 }, ...holders.map((h) => ({ address: 'ta_' + h.owner, uiAmount: h.amt }))] };
      case 'getMultipleAccounts': return { value: params[0].map((a) => ({ data: { parsed: { info: { owner: a.slice(3) } } } })) };
      case 'getTokenAccountsByOwner': return { value: [{ account: { data: { parsed: { info: { tokenAmount: { uiAmount: devAmount } } } } } }] };
      case 'getSignaturesForAddress': {
        const a = params[0];
        if (a.startsWith('ta_')) return [{ slot: slots[a.slice(3)] ?? Math.random() }];
        return [{ signature: 'sig_' + a, blockTime: 1 }];
      }
      case 'getTransaction': {
        const owner = params[0].slice(4);
        return { transaction: { message: { instructions: [{ program: 'system', parsed: { info: { source: funders[owner] || 'f_' + owner, destination: owner } } }], accountKeys: [] } }, meta: {} };
      }
    }
  };
  return { rpc, MINT, DEV };
}

test('cek holder: pool tidak dihitung, bundle & cluster terdeteksi', async () => {
  const holders = Array.from({ length: 10 }, (_, i) => ({ owner: 'w' + i, amt: 20 }));
  const { rpc, MINT, DEV } = fakeRpc({ holders, devAmount: 150, funders: { w0: 'X', w1: 'X', w2: 'X' }, slots: { w3: 5, w4: 5, w5: 5, w6: 5 } });
  const h = await checkHolders(MINT, 'POOL', { rpc, now: 1 });
  assert.equal(h.top10Pct, 20); // 10 x 2%, pool 50% tidak dihitung
  assert.equal(h.devPct, 15);
  assert.equal(h.dev, DEV);
  assert.equal(h.clusterSize, 3);
  assert.equal(h.bundleSize, 4);
  const bad = judgeHolders(h, config.holders);
  assert.ok(bad.some((b) => b.includes('dev')));
  assert.ok(bad.some((b) => b.includes('bundle')));
  assert.ok(bad.some((b) => b.includes('sama')));
});

test('sinyal ditahan sampai holder dicek, lalu dibatalkan kalau holder jelek', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0 });
  const snap = { buys5m: 120, sells5m: 30, volume5mUsd: 15000, liquidityUsd: 30000, priceChange5m: 5, marketCapUsd: 80000 };
  t.onMigration({ mint: 'Hpump' }, 0);
  t.onSnapshot('Hpump', snap, 1);
  const c = t.coins.get('Hpump');
  assert.equal(c.status, 'watching');
  assert.ok(c.needHolderCheck);
  assert.ok(c.flags.includes('checking'));
  c.holders = { ...READ, at: 2, top10Pct: 15, maxHolderPct: 3, devPct: 0, bundleSize: 1, clusterSize: 1, devFunded: 0, freshWallets: 1 };
  t.onSnapshot('Hpump', snap, 3);
  assert.equal(c.status, 'strong');
  c.holders = { ...c.holders, top10Pct: 60 };
  t.onSnapshot('Hpump', snap, 4);
  assert.equal(c.status, 'watching');
  assert.ok(c.flags.includes('holders'));
});

test('holder gagal dicek (mode longgar) = sinyal jalan dengan tanda peringatan', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0 });
  const snap = { buys5m: 120, sells5m: 30, volume5mUsd: 15000, liquidityUsd: 30000, priceChange5m: 5, marketCapUsd: 80000 };
  t.onMigration({ mint: 'Upump' }, 0);
  const c = t.coins.get('Upump');
  c.holders = { at: 1, unchecked: true, poolOk: true };
  t.onSnapshot('Upump', snap, 2);
  assert.equal(c.status, 'strong');
  assert.ok(c.flags.includes('nocheck'));
});

test('skor -> label: holder sehat + ramai = KUAT, tanpa cek holder maksimal SEDANG', async () => {
  const { scoreCoin } = await import('../src/score.js');
  const s = { buys5m: 150, sells5m: 30, volume5mUsd: 15000, liquidityUsd: 60000, priceChange5m: 8 };
  const good = { ...READ, top10Pct: 12, bundleSize: 1, clusterSize: 1, devPct: 0, freshWallets: 1 };
  assert.equal(scoreCoin(s, { level: 'strong', holders: good }).tier, 'kuat');
  assert.equal(scoreCoin(s, { level: 'strong', holders: { unchecked: true } }).tier, 'sedang');
  const weak = { buys5m: 35, sells5m: 25, volume5mUsd: 1600, liquidityUsd: 12000, priceChange5m: 30 };
  assert.equal(scoreCoin(weak, { level: 'candidate', holders: { top10Pct: 28, bundleSize: 2, clusterSize: 2, devPct: 4, freshWallets: 5 } }).tier, 'lemah');
});

test('skor v2: FROGBOY (tag LEMAH lalu naik 5x) sekarang KUAT, SI (harga 5m turun, gagal) jadi LEMAH', async () => {
  const { scoreCoin } = await import('../src/score.js');
  const frog = { buys5m: 435, sells5m: 304, volume5mUsd: 30230, volume1hUsd: 202715, liquidityUsd: 20896, priceChange5m: 29.49 };
  const r = scoreCoin(frog, { level: 'strong', holders: { ...READ, top10Pct: 23.3, devPct: 0.4, bundleSize: 1, clusterSize: 1, freshWallets: 0 } });
  assert.equal(r.tier, 'kuat');
  const si = { buys5m: 613, sells5m: 338, volume5mUsd: 23897, volume1hUsd: 415492, liquidityUsd: 23959, priceChange5m: -1.06 };
  assert.equal(scoreCoin(si, { level: 'strong', holders: { top10Pct: 19.6, devPct: 0, bundleSize: 1, clusterSize: 1, freshWallets: 1 } }).tier, 'lemah');
});

// ---- Gerbang pool resmi (kasus brrrrrr, 21 Des 2026) ----
const WSOL = 'So11111111111111111111111111111111111111112';
const BRR = 'BKwee8ofYqyQPwWPpKZ8AQQf9TiQRRVaF8tUeDxrpump';
const account = (creator, baseMint) => {
  const b = Buffer.alloc(301);
  b58decode32(creator).copy(b, 11); b58decode32(baseMint).copy(b, 43);
  return { owner: PUMPSWAP_PROGRAM, data: [b.toString('base64'), 'base64'] };
};

test('alamat pool resmi cocok dengan pool asli di DexScreener', () => {
  assert.equal(officialPool('BE5Sq27SJ7pAH1624ydqraBgNBRSmvnER8Z34TVspump'), '9cvZA5aYGDzRtAnsoMyJZCvJa8BFJyw43wAA1NZnadRJ');
  assert.equal(officialPool('6mfa9HkjJAKo3nBWhyffauGRXw5G1ayAVfyerL96pump'), 'F7pZFpTwLZRiH98sUHoS1BDLQduDJboNob5WFhpF2r6n'); // FROGBOY
  assert.equal(officialPool('3VzLxCsjAaq6Vr2fgR4uWdzd29th28vaNWRXxJu3pump', '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'), '126cE25U2yJJtWCmnNMdthzBuAvj2keVw45kGsB7UqwF'); // pasangan WETH
});

test('gerbang pool: resmi lolos; pool terbalik, milik pribadi, atau DEX lain ditolak', () => {
  const RUGGER = '2v61FpHSHZybqKhPrx2MbCPfCXnXJ3GmJ4WRUPrqNhLF';
  assert.equal(judgePool(BRR, account(poolAuthority(BRR), BRR)).ok, true);
  assert.equal(judgePool(BRR, account(RUGGER, WSOL)).ok, false); // persis brrrrrr: SOL jadi koin dasar
  assert.equal(judgePool(BRR, account(RUGGER, BRR)).ok, false);
  assert.equal(judgePool(BRR, { ...account(poolAuthority(BRR), BRR), owner: WSOL }).ok, false);
});

test('brrrrrr diputar ulang: tidak ada sinyal, walau angkanya ramai', async () => {
  const rpc = async (m) => (m === 'getTokenSupply' ? { value: { uiAmount: 1e9 } } : { value: account('2v61FpHSHZybqKhPrx2MbCPfCXnXJ3GmJ4WRUPrqNhLF', WSOL) });
  const h = await checkHolders(BRR, 'POOL', { rpc, now: 1 });
  assert.equal(h.poolOk, false);
  const t = createTracker({ ...config, minAgeMinForSignal: 0, requireAiForKuat: false });
  t.onMigration({ mint: BRR }, 0);
  const c = t.coins.get(BRR);
  const snap = { buys5m: 265, sells5m: 170, volume5mUsd: 83699, volume1hUsd: 500000, liquidityUsd: 50000, priceChange5m: 9, marketCapUsd: 65324 };
  c.holders = { at: 1, top10Pct: 8.6, maxHolderPct: 1, devPct: null, bundleSize: 1, clusterSize: 0, freshWallets: 0, holdersChecked: 10 }; // hasil versi lama
  t.onSnapshot(BRR, snap, 2);
  assert.equal(c.signalAt, null);
  assert.ok(c.needHolderCheck);
  c.holders = h;
  t.onSnapshot(BRR, snap, 3);
  assert.equal(c.signalAt, null);
  assert.match(c.holderBad[0], /bukan pool resmi/);
});

test('akun pool tidak terbaca = error (dicoba lagi), bukan lolos', async () => {
  const rpc = async (m) => (m === 'getTokenSupply' ? { value: { uiAmount: 1e9 } } : { value: null });
  await assert.rejects(checkHolders(BRR, 'POOL', { rpc }));
});

test('data holder kosong tidak dapat poin dan maksimal SEDANG', () => {
  const s = { buys5m: 300, sells5m: 100, volume5mUsd: 83699, volume1hUsd: 300000, liquidityUsd: 50000, priceChange5m: 9 };
  const h = { ...READ, top10Pct: 8.6, devPct: 0, bundleSize: 1, clusterSize: 1, freshWallets: 0 };
  const full = scoreCoin(s, { level: 'strong', holders: h });
  const blind = scoreCoin(s, { level: 'strong', holders: { ...h, clusterSize: 0, fundersKnown: 0, agesKnown: 0 } });
  assert.equal(full.tier, 'kuat');
  assert.equal(blind.tier, 'sedang');
  assert.equal(full.score - blind.score, 15);
});

test('KUAT menunggu Haiku; Haiku bisa menurunkan, tidak bisa menaikkan', () => {
  const snap = { buys5m: 300, sells5m: 100, volume5mUsd: 83699, volume1hUsd: 300000, liquidityUsd: 50000, priceChange5m: 9, marketCapUsd: 80000 };
  const run = (verdict, s = snap) => {
    const t = createTracker({ ...config, minAgeMinForSignal: 0, requireAiForKuat: true });
    t.onMigration({ mint: 'Apump' }, 0);
    const c = t.coins.get('Apump');
    c.holders = { ...READ, at: 1, top10Pct: 10, maxHolderPct: 2, devPct: 0, bundleSize: 1, clusterSize: 1, devFunded: 0, freshWallets: 0 };
    t.onSnapshot('Apump', s, 2);
    if (verdict) t.setAiVerdict('Apump', verdict, 3);
    return c;
  };
  assert.equal(run(null).tier, 'sedang');
  assert.equal(run(null).detectorTier, 'kuat');
  assert.equal(run('kuat').tier, 'kuat');
  assert.equal(run('sedang').tier, 'sedang');
  assert.equal(run('tolak').tier, 'lemah');
  assert.equal(run('tolak').bestTier, 'lemah');
  const mid = { ...snap, priceChange5m: 1, volume5mUsd: 12000 };
  assert.equal(run('kuat', mid).tier, run('kuat', mid).detectorTier);
});

test('likuiditas dicabut: nilai dianggap nol & sinyal gagal; data likuiditas kosong bukan rug', () => {
  const pair = { dexId: 'pumpswap', marketCap: 159403, priceUsd: '0.000159', liquidity: { usd: 0 } };
  const s = toSnapshot(pair);
  assert.equal(s.rugged, true);
  assert.ok(s.marketCapUsd <= 1 && s.priceUsd > 0 && s.priceUsd < 1e-8);
  const missing = toSnapshot({ ...pair, liquidity: undefined });
  assert.equal(missing.rugged, false);
  assert.equal(missing.marketCapUsd, 159403);
  assert.equal(outcome({ signal_mcap: 72686, peak_mcap: 159403, peak_at: 1, low_mcap: 1, low_at: 2, rugged_at: 2 }), 'loss');
});

// ---- Asal-usul wallet ----
const xfer = (from, to, lamports, blockTime = 1000) => ({ blockTime, meta: {}, transaction: { message: { accountKeys: [{ pubkey: from }], instructions: [{ program: 'system', parsed: { info: { source: from, destination: to, lamports } } }] } } });

test('sumber dana: transfer masuk pertama yang bukan debu', () => {
  const r = fromHistory('W', [xfer('spam', 'W', 10, 500), xfer('BOS', 'W', 2e9, 600), xfer('lain', 'W', 5e9, 700)]);
  assert.deepEqual(r, { funder: 'BOS', createdAt: 500000 });
});

test('wallet aktif terbaca lewat Helius, hasil disimpan, dan gagal = kembali ke cara lama', async () => {
  let calls = 0;
  const o = createOrigins();
  const rpc = async (m, p, opt) => { calls++; assert.equal(m, 'getTransactionsForAddress'); assert.ok(opt.heliusOnly); return { data: [xfer('BOS', p[0], 1e9)] }; };
  assert.equal((await o.get(rpc, 'A')).funder, 'BOS');
  await o.get(rpc, 'A');
  assert.equal(calls, 1);
  const methods = [];
  const broken = async (m) => {
    methods.push(m);
    if (m === 'getTransactionsForAddress') throw new Error('not available');
    if (m === 'getSignaturesForAddress') return Array.from({ length: 1000 }, () => ({ signature: 's', blockTime: 1 }));
  };
  const r = await o.get(broken, 'B');
  assert.equal(r.funder, null);
  assert.equal(r.createdAt, 1000); // wallet lama: pasti bukan wallet baru
  assert.equal((await o.get(rpc, 'D')).funder, 'BOS'); // satu kegagalan tidak menghentikan wallet lain
  methods.length = 0;
  for (let i = 0; i < 8; i++) await o.get(broken, 'X' + i);
  assert.equal(methods.filter((m) => m === 'getTransactionsForAddress').length, 5); // gagal beruntun: berhenti dulu
});

test('bursa ramai bukan komplotan, wallet pengisi biasa tetap komplotan', async () => {
  const now = Date.now();
  const holders = Array.from({ length: 10 }, (_, i) => ({ owner: 'w' + i, amt: 20 }));
  for (const busy of [true, false]) {
    const { rpc: base, MINT } = fakeRpc({ holders, funders: { w0: 'SRC', w1: 'SRC', w2: 'SRC' } });
    const rpc = async (m, p) => {
      if (m === 'getTransactionsForAddress') return { data: [xfer(Number(p[0].slice(1)) < 3 ? 'SRC' : 'f_' + p[0], p[0], 1e9)] };
      if (m === 'getSignaturesForAddress' && p[0] === 'SRC') return Array.from({ length: busy ? 1000 : 12 }, (_, i) => ({ signature: 's', blockTime: Math.floor(now / 1000) - i }));
      return base(m, p);
    };
    const h = await checkHolders(MINT, 'POOL', { rpc, now });
    assert.equal(h.fundersKnown, 10);
    assert.equal(h.clusterSize, busy ? 1 : 3);
    assert.equal(judgeHolders(h, config.holders).some((b) => b.includes('diisi dari wallet yang sama')), !busy);
  }
});

test('penilaian ulang KUAT mengangkat label yang tadinya tertahan', () => {
  const t = createTracker({ ...config, minAgeMinForSignal: 0, requireAiForKuat: true });
  t.onMigration({ mint: 'Rpump' }, 0);
  const c = t.coins.get('Rpump');
  c.holders = { ...READ, at: 1, top10Pct: 10, maxHolderPct: 2, devPct: 0, bundleSize: 1, clusterSize: 1, devFunded: 0, freshWallets: 0 };
  t.onSnapshot('Rpump', { buys5m: 300, sells5m: 100, volume5mUsd: 83699, volume1hUsd: 300000, liquidityUsd: 50000, priceChange5m: 9, marketCapUsd: 80000 }, 2);
  t.setAiVerdict('Rpump', 'sedang', 3);
  assert.equal(c.tier, 'sedang');
  t.setAiVerdict('Rpump', 'kuat', 4);
  assert.equal(c.tier, 'kuat');
  assert.equal(c.bestTier, 'kuat');
});

test('skor v4: Pump Classic (KUAT di umur 21 menit, lalu jatuh 99%) tidak lagi KUAT; koin lama tidak berubah', async () => {
  const { scoreCoin } = await import('../src/score.js');
  // Angka saat sinyal: MC $125,8K, likuiditas $41,5K, beli:jual 5m 130:39, rata-rata $112, harga 5m +10,9%
  const pumpc = { buys5m: 130, sells5m: 39, volume5mUsd: 18928, volume1hUsd: 209000, liquidityUsd: 41494, priceChange5m: 10.9 };
  const h = { ...READ, top10Pct: 7.6, maxHolderPct: 0.8, devPct: 0, bundleSize: 1, clusterSize: 2, freshWallets: 0 };
  const lama = scoreCoin(pumpc, { level: 'strong', holders: h });
  const muda = scoreCoin(pumpc, { level: 'strong', holders: h, ageMin: 21 });
  assert.equal(muda.score, lama.score - 30); // -15 sebaran, -10 holder terlalu rata, -5 dev
  assert.notEqual(muda.tier, 'kuat');
  assert.ok(muda.why.some((w) => w.includes('holder terlalu rata')));
  assert.ok(muda.why.some((w) => w.includes('dev 0%')));
  // Koin yang sudah lulus > 1 jam dinilai seperti biasa
  assert.equal(scoreCoin(pumpc, { level: 'strong', holders: h, ageMin: 90 }).score, lama.score);
  // Holder sehat tapi tidak terlalu rata (top 10 12%) di koin muda: tidak kena hukuman sebaran, hanya dev 0% tidak dapat poin
  const sehat = { ...h, top10Pct: 12, maxHolderPct: 2.4 };
  assert.equal(scoreCoin(pumpc, { level: 'strong', holders: sehat, ageMin: 21 }).score, scoreCoin(pumpc, { level: 'strong', holders: sehat }).score - 5);
});

test('skor v4: koin muda dengan holder terlalu rata paling tinggi SEDANG walau skornya tinggi', async () => {
  const { scoreCoin } = await import('../src/score.js');
  const s = { buys5m: 300, sells5m: 100, volume5mUsd: 40000, volume1hUsd: 200000, liquidityUsd: 60000, priceChange5m: 12 };
  const h = { ...READ, top10Pct: 8, maxHolderPct: 1, devPct: 2, bundleSize: 1, clusterSize: 1, freshWallets: 0 };
  const r = scoreCoin(s, { level: 'strong', trend1h: true, holders: h, ageMin: 30 });
  assert.equal(r.tier, 'sedang');
  assert.ok(r.score >= 70); // skornya sendiri cukup untuk KUAT, tapi ditahan di SEDANG
});

// ---- Cek likuiditas: siapa yang memegang token LP (22 Des 2026) ----
test('cek likuiditas: LP dibakar / dipegang program = aman, dipegang wallet = bahaya, gagal baca = tidak terbaca', async () => {
  const { checkLp, poolAuthority: auth, INCINERATOR } = await import('../src/pool.js');
  const { LP_WALLET_LIMIT } = await import('../src/holders.js');
  const MINT = 'Ciy5Y1DWDg5Xh8wEUkzzd6fzKih37Eye5LHvLGAepump';
  const pool = { lpMint: 'LPMINT', lpSupplyRaw: '1000000' };
  const lpRpc = (supply, accounts) => async (method, params) => {
    if (method === 'getTokenSupply') return { value: { amount: String(supply), decimals: 9 } };
    if (method === 'getTokenLargestAccounts') return { value: accounts.map((a, i) => ({ address: 'lp' + i, amount: String(a.amt) })) };
    if (method === 'getMultipleAccounts') return { value: params[0].map((x) => ({ data: { parsed: { info: { owner: accounts[Number(x.slice(2))].owner } } } })) };
  };
  // Semua token LP dibakar
  assert.equal((await checkLp(MINT, 'POOL', pool, lpRpc(0, []))).lpStatus, 'aman');
  // Dipegang otoritas pool pump.fun dan alamat pembakaran: tidak ada wallet yang bisa menarik
  const prog = await checkLp(MINT, 'POOL', pool, lpRpc(1000000, [{ owner: auth(MINT), amt: 900000 }, { owner: INCINERATOR, amt: 100000 }]));
  assert.equal(prog.lpStatus, 'diperiksa');
  assert.equal(prog.lpWalletPct, 0);
  // Satu wallet pegang 60% token LP
  const w = await checkLp(MINT, 'POOL', pool, lpRpc(1000000, [{ owner: 'WalletJahat', amt: 600000 }, { owner: auth(MINT), amt: 400000 }]));
  assert.equal(w.lpWalletPct, 60);
  assert.equal(w.lpTopWallet, 'WalletJahat');
  assert.ok(w.lpWalletPct >= LP_WALLET_LIMIT);
  // Sisa kecil di wallet setelah sebagian besar dibakar: dihitung terhadap lp_supply pool, jadi kecil
  const sisa = await checkLp(MINT, 'POOL', pool, lpRpc(20000, [{ owner: 'W', amt: 20000 }]));
  assert.equal(sisa.lpWalletPct, 2);
  assert.equal(sisa.lpBurnedPct, 98);
  // RPC gagal: tidak terbaca (bukan dianggap aman)
  const fail = await checkLp(MINT, 'POOL', pool, async () => { throw new Error('rpc mati'); });
  assert.equal(fail.lpStatus, 'tidak terbaca');
});

test('cek likuiditas: LP bahaya = tidak bersinyal; LP belum terbaca = paling tinggi SEDANG', async () => {
  const { scoreCoin } = await import('../src/score.js');
  const s = { buys5m: 150, sells5m: 30, volume5mUsd: 15000, liquidityUsd: 60000, priceChange5m: 8 };
  const good = { ...READ, top10Pct: 12, maxHolderPct: 2, bundleSize: 1, clusterSize: 1, devPct: 0, freshWallets: 1, devFunded: 0 };
  assert.equal(scoreCoin(s, { level: 'strong', holders: good }).tier, 'kuat');
  assert.equal(scoreCoin(s, { level: 'strong', holders: { ...good, lpStatus: 'tidak terbaca' } }).tier, 'sedang');
  assert.deepEqual(judgeHolders(good, config.holders), []);
  const bad = judgeHolders({ ...good, lpStatus: 'bahaya', lpWalletPct: 60 }, config.holders);
  assert.ok(bad.some((b) => b.includes('token LP dipegang wallet')));
  // Di tracker: koin dengan LP bahaya ditahan (tidak bersinyal)
  const t = createTracker({ ...config, minAgeMinForSignal: 0, minMcapForSignal: 0, minLiquidityForSignal: 0 });
  const snap = { buys5m: 120, sells5m: 30, volume5mUsd: 15000, liquidityUsd: 30000, priceChange5m: 5, marketCapUsd: 80000 };
  t.onMigration({ mint: 'Lpump' }, 0);
  const c = t.coins.get('Lpump');
  c.holders = { ...good, at: 1, lpStatus: 'bahaya', lpWalletPct: 60 };
  t.onSnapshot('Lpump', snap, 2);
  assert.equal(c.status, 'watching');
});

test('cek holder lengkap ikut membaca status token LP', async () => {
  const holders = Array.from({ length: 10 }, (_, i) => ({ owner: 'w' + i, amt: 20 }));
  const { rpc, MINT } = fakeRpc({ holders });
  const h = await checkHolders(MINT, 'POOL', { rpc, now: 1 });
  assert.ok(['aman', 'bahaya', 'tidak terbaca'].includes(h.lpStatus));
});

test('holder terlalu rata (top 10 < 10%) ditolak, batas 10% lolos', () => {
  const h = (top10Pct) => ({ ...READ, top10Pct, maxHolderPct: 1, devPct: 0, bundleSize: 1, clusterSize: 1, devFunded: 0, freshWallets: 0 });
  for (const t of [7.6, 9.9]) {
    const bad = judgeHolders(h(t), config.holders);
    assert.equal(bad.length, 1);
    assert.ok(onlyFlat(bad));
  }
  assert.deepEqual(judgeHolders(h(10), config.holders), []);
  assert.equal(onlyFlat(judgeHolders(h(0.5), config.holders)), false); // data tidak wajar, bukan "rata"
  assert.equal(onlyFlat(judgeHolders({ ...h(7.6), bundleSize: 4 }, config.holders)), false);
  assert.equal(onlyFlat(null), false);
});

test('koin yang ditolak karena holder rata tetap diikuti hasilnya', () => {
  const s = openDb(':memory:');
  s.logScreened({ mint: 'A', symbol: 'A', marketCapUsd: 100, graduatedAt: 1, holders: { top10Pct: 7 } }, 10);
  s.logScreened({ mint: 'A', symbol: 'A', marketCapUsd: 999, holders: {} }, 11); // dicatat sekali saja
  s.trackScreened('A', 160, false, 20);
  s.trackScreened('A', 2, true, 30);
  s.trackScreened('LAIN', 5, false, 30);
  const [r, ...rest] = s.screenedLog();
  assert.equal(rest.length, 0);
  assert.deepEqual([r.signal_mcap, r.peak_mcap, r.low_mcap, r.rugged_at], [100, 160, 2, 30]);
  assert.equal(outcome(r), 'loss');
});
