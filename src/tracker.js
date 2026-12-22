import { judgeHolders } from './holders.js';
import { scoreCoin } from './score.js';
const TIER_RANK = { lemah: 1, sedang: 2, kuat: 3 };

// Otak penilai. Tidak tahu apa-apa soal websocket, API, atau database,
// jadi gampang dites pakai data palsu.
//
// Fokus: koin yang SUDAH LULUS dari bonding curve pump.fun ke PumpSwap.
// Koin yang baru lahir tidak dipantau (terlalu banyak yang palsu).
//
// Tiap menit koin dapat "foto" aktivitas dari DexScreener, lalu dinilai ulang:
//   strong    = kandidat kuat
//   candidate = kandidat
//   watching  = dipantau, belum ada sinyal
// Sinyal pertama dicatat (jam & market cap) supaya bisa dilihat hasilnya belakangan.

export function createTracker(cfg) {
  const coins = new Map(); // mint -> state
  const blocked = new Set(); // mint yang ditandai bot oleh pemilik

  function add(mint, info = {}, now = Date.now()) {
    if (!mint || coins.has(mint) || blocked.has(mint) || !isPumpFun(mint)) return null;
    const c = {
      mint,
      name: info.name || '',
      symbol: info.symbol || '',
      graduatedAt: info.graduatedAt || now,
      pool: info.pool || '',
      imageUrl: info.imageUrl || '',
      snap: null,
      status: 'watching',
      signalAt: info.signalAt ?? null,
      signalLevel: info.signalLevel ?? null,
      signalMcap: info.signalMcap ?? null,
      peakMcap: info.peakMcap || 0,
      peakMcapAt: info.peakMcapAt ?? null,
      lastActiveAt: info.lastActiveAt || now,
      source: info.source || 'migration',
      flags: [],
      holders: info.holders || null,
      aiVerdict: info.aiVerdict || null, // penilaian Haiku: kuat | sedang | lemah | tolak
      bestTier: info.bestTier || null,
      // Berapa kali koin masuk kolom "Sedang bersinyal" (tidak bersinyal -> bersinyal = 1 kali masuk)
      liveCount: info.liveCount || 0,
      wasLive: !!info.wasLive,
    };
    coins.set(mint, c);
    return c;
  }

  // Koin lulus ke PumpSwap (dari PumpPortal subscribeMigration)
  function onMigration(ev, now = Date.now()) {
    return add(ev?.mint, { pool: ev?.pool }, now);
  }

  // Koin ditemukan di daftar trending GeckoTerminal. Kalau sudah dipantau, perpanjang masa pantaunya.
  function onDiscover(info, now = Date.now()) {
    // Koin lama (lulus > 24 jam) atau umur tidak diketahui: abaikan
    if (!info?.graduatedAt || now - info.graduatedAt >= cfg.keepWatchingMs) return null;
    if (coins.has(info.mint)) return null;
    return add(info?.mint, { pool: info.pool, name: info.name, graduatedAt: info.graduatedAt, source: info.source || 'trending', lastActiveAt: now }, now);
  }

  // Pulihkan dari database setelah server restart
  function restore(row) {
    return add(row.mint, {
      name: row.name,
      symbol: row.symbol,
      graduatedAt: row.created_at,
      pool: row.pool,
      imageUrl: row.image_url,
      signalAt: row.signal_at,
      signalLevel: row.signal_level,
      signalMcap: row.signal_market_cap_usd,
      peakMcap: row.peak_market_cap_usd,
      peakMcapAt: row.peak_market_cap_at,
      lastActiveAt: row.last_active_at || row.created_at,
      holders: row.holders_json ? safeJson(row.holders_json) : null,
      bestTier: row.best_tier || null,
      source: row.source || 'migration',
      // Koin bersinyal dari sebelum penghitung ini ada: minimal pernah masuk 1 kali
      liveCount: row.live_count || (row.signal_at ? 1 : 0),
      // Restart server bukan "keluar lalu masuk lagi"
      wasLive: row.status === 'strong' || row.status === 'candidate',
    });
  }

  function onSnapshot(mint, snap, now = Date.now()) {
    const c = coins.get(mint);
    if (!c || !snap) return null;
    // Saham tokenisasi (xStock, mis. NVDAx) bukan meme coin: lepas.
    if (isStock(snap)) {
      coins.delete(mint);
      return null;
    }
    // Jam lulus sebenarnya = jam pool PumpSwap dibuat. Kalau ternyata koin lama, lepas.
    if (snap.pairCreatedAt && snap.dexId === 'pumpswap' && snap.pairCreatedAt < c.graduatedAt) c.graduatedAt = snap.pairCreatedAt;
    if (now - c.graduatedAt >= cfg.keepWatchingMs) {
      coins.delete(mint);
      return null;
    }
    c.snap = snap;
    if (snap.name) c.name = snap.name;
    if (snap.symbol) c.symbol = snap.symbol;
    if (snap.imageUrl) c.imageUrl = snap.imageUrl;
    if ((snap.marketCapUsd || 0) > c.peakMcap) {
      c.peakMcap = snap.marketCapUsd;
      c.peakMcapAt = now;
    }
    c.lastActiveAt = now;
    evaluate(c, now);
    return c;
  }

  // Nilai koin, lalu hitung kalau ia baru masuk kolom "Sedang bersinyal".
  function evaluate(c, now = Date.now()) {
    const level = judgeCoin(c, now);
    const live = level !== 'watching';
    if (live && !c.wasLive) c.liveCount++;
    c.wasLive = live;
    return level;
  }

  // Nilai satu koin dari foto terakhirnya.
  function judgeCoin(c, now) {
    const s = c.snap;
    c.flags = [];
    if (!s) {
      c.status = 'watching';
      return c.status;
    }
    const t5 = s.buys5m + s.sells5m;
    const buyRatio = t5 ? s.buys5m / t5 : 0;
    const avgTrade = t5 ? s.volume5mUsd / t5 : 0;

    // Tanda waspada
    const bot = t5 >= 20 && avgTrade < cfg.minAvgTradeUsd;
    if (bot) c.flags.push('bot'); // transaksi banyak tapi receh
    if (s.sells5m > s.buys5m) c.flags.push('sell'); // jual menang
    if (s.priceChange5m != null && s.priceChange5m <= cfg.dumpPct) c.flags.push('dump');
    if (s.liquidityUsd < cfg.minLiquidityUsd) c.flags.push('lowliq');

    // Saringan pump & dump
    const ageMin = (now - c.graduatedAt) / 60000;
    const tooFresh = cfg.minAgeMinForSignal != null && ageMin < cfg.minAgeMinForSignal;
    const tooLate = cfg.maxPc5mForSignal != null && s.priceChange5m != null && s.priceChange5m > cfg.maxPc5mForSignal;
    // Honeypot: banyak beli, nyaris tidak ada jual (1 jam atau 24 jam)
    const hp = cfg.honeypot;
    if (hp) {
      const sells24 = Math.max(0, (s.txns24h || 0) - (s.buys24h || 0));
      const h1 = (s.buys1h || 0) >= hp.minBuys && (s.sells1h || 0) / s.buys1h < hp.maxSellRatio;
      const h24 = (s.buys24h || 0) >= hp.minBuys && sells24 / s.buys24h < hp.maxSellRatio;
      if (h1 || h24) c.honeypot = true;
    }
    if (c.honeypot) {
      c.flags.push('honeypot');
      c.status = 'watching';
      return 'watching';
    }
    const tooSmall = (cfg.minMcapForSignal && (s.marketCapUsd || 0) < cfg.minMcapForSignal) ||
      (cfg.minLiquidityForSignal && (s.liquidityUsd || 0) < cfg.minLiquidityForSignal);
    if (tooSmall) c.flags.push('small');
    if (tooFresh) c.flags.push('fresh');
    if (tooLate) c.flags.push('late');
    if (s.rugged) {
      c.flags.push('rug');
      c.tier = null;
      c.status = 'watching';
      return 'watching';
    }
    const minPc = cfg.minPriceChange5m ?? 0;
    const clean = !bot && !tooFresh && !tooLate && !tooSmall && buyRatio >= cfg.minBuyRatio && s.liquidityUsd >= cfg.minLiquidityUsd &&
      (s.priceChange5m == null || s.priceChange5m >= minPc);

    let level = 'watching';
    if (clean && s.buys5m >= cfg.strong.buys5m && s.volume5mUsd >= cfg.strong.volume5mUsd) level = 'strong';
    else if (clean && s.buys5m >= cfg.candidate.buys5m && s.volume5mUsd >= cfg.candidate.volume5mUsd) level = 'candidate';

    // Jalur tren 1 jam: ramai terus selama sejam, mayoritas beli, transaksi wajar, harga 1 jam naik,
    // dan 5 menit terakhir tidak sedang dibuang.
    const m1 = cfg.momentum1h;
    if (m1 && level === 'watching') {
      const t1 = (s.buys1h || 0) + (s.sells1h || 0);
      const ratio1 = t1 ? s.buys1h / t1 : 0;
      const avg1 = t1 ? (s.volume1hUsd || 0) / t1 : 0;
      const trend = !bot && !tooFresh && !tooLate && !tooSmall && s.buys1h >= m1.buys1h && s.volume1hUsd >= m1.volume1hUsd && ratio1 >= m1.minBuyRatio &&
        avg1 >= cfg.minAvgTradeUsd && s.liquidityUsd >= cfg.minLiquidityUsd &&
        s.priceChange1h != null && s.priceChange1h > 0 &&
        !(s.priceChange5m != null && s.priceChange5m <= cfg.dumpPct) && s.sells5m <= s.buys5m;
      if (trend) {
        level = 'candidate';
        c.flags.push('trend1h');
      }
    }

    // Cek holder: sinyal hanya kalau holder sudah dicek dan lolos
    const hc = cfg.holders;
    c.holderBad = null;
    if (hc?.enabled && level !== 'watching') {
      // poolOk belum ada = belum diperiksa gerbang pool resmi (hasil cek versi lama / RPC gagal): tahan dulu
      const gated = c.holders && c.holders.poolOk !== undefined;
      if (!gated || now - c.holders.at > hc.recheckMs) c.needHolderCheck = true;
      if (!gated) {
        c.flags.push('checking');
        level = 'watching';
      } else if (c.holders.unchecked) {
        c.flags.push('nocheck'); // RPC gagal: sinyal tetap jalan, dengan tanda peringatan
      } else {
        const bad = judgeHolders(c.holders, hc);
        if (bad.length) {
          c.flags.push('holders');
          c.holderBad = bad;
          level = 'watching';
        }
      }
    }

    c.status = level;
    // Skor di belakang layar -> label KUAT / SEDANG / LEMAH
    if (level !== 'watching') {
      const ageMin = c.graduatedAt ? (now - c.graduatedAt) / 60000 : null;
      const sc = scoreCoin(s, { level, trend1h: c.flags.includes('trend1h'), holders: c.holders, ageMin });
      c.score = sc.score;
      c.detectorTier = sc.tier;
      c.tier = finalTier(sc.tier, c.aiVerdict, cfg.requireAiForKuat);
      c.scoreWhy = sc.why;
      if (!c.bestTier || TIER_RANK[c.tier] > TIER_RANK[c.bestTier]) c.bestTier = c.tier;
      if ((c.holders?.suspects || 0) >= 2) c.flags.push('komplotan');
    } else {
      c.tier = null;
    }
    if (level !== 'watching') {
      const upgrade = c.signalLevel !== 'strong' && level === 'strong';
      if (!c.signalAt) {
        c.signalAt = now;
        c.signalMcap = s.marketCapUsd;
      }
      if (!c.signalLevel || upgrade) c.signalLevel = level;
    }
    return level;
  }

  // Penilaian Haiku masuk: label akhir = yang lebih rendah antara detektor dan Haiku
  function setAiVerdict(mint, verdict, now = Date.now()) {
    const c = coins.get(mint);
    if (!c || !verdict || c.aiVerdict === verdict) return c || null;
    c.aiVerdict = verdict;
    if (c.bestTier) c.bestTier = finalTier(c.bestTier, verdict, false);
    evaluate(c, now);
    return c;
  }

  function metrics(c) {
    const s = c.snap || {};
    const t5 = (s.buys5m || 0) + (s.sells5m || 0);
    return {
      mint: c.mint,
      name: c.name,
      symbol: c.symbol,
      graduatedAt: c.graduatedAt,
      pool: c.pool,
      imageUrl: c.imageUrl || '',
      status: c.status,
      flags: c.flags.slice(),
      buys5m: s.buys5m || 0,
      sells5m: s.sells5m || 0,
      buys1h: s.buys1h || 0,
      sells1h: s.sells1h || 0,
      buyRatio5m: t5 ? round((s.buys5m || 0) / t5) : 0,
      avgTrade5mUsd: t5 ? round((s.volume5mUsd || 0) / t5) : 0,
      volume5mUsd: round(s.volume5mUsd || 0),
      volume1hUsd: round(s.volume1hUsd || 0),
      priceChange5m: s.priceChange5m ?? null,
      priceChange1h: s.priceChange1h ?? null,
      marketCapUsd: round(s.marketCapUsd || 0),
      liquidityUsd: round(s.liquidityUsd || 0),
      volume24hUsd: round(s.volume24hUsd || 0),
      txns24h: s.txns24h || 0,
      buys24h: s.buys24h || 0,
      priceChange24h: s.priceChange24h ?? null,
      twitter: s.twitter || '',
      telegram: s.telegram || '',
      website: s.website || '',
      dexId: s.dexId || '',
      pairUrl: s.pairUrl || '',
      pairAddress: s.pairAddress || '',
      signalAt: c.signalAt,
      signalLevel: c.signalLevel,
      signalMcap: c.signalMcap,
      peakMarketCapUsd: round(c.peakMcap),
      peakMarketCapAt: c.peakMcapAt,
      lastActiveAt: c.lastActiveAt,
      source: c.source,
      holders: c.holders || null,
      holderBad: c.holderBad || null,
      score: c.score ?? null,
      tier: c.tier || null,
      detectorTier: c.tier ? c.detectorTier : null, // label detektor sebelum digabung dengan Haiku
      aiVerdict: c.aiVerdict || null,
      rugged: !!s.rugged,
      bestTier: c.bestTier || null,
      liveCount: c.liveCount,
      scoreWhy: c.scoreWhy || [],
    };
  }

  // Lepas koin yang sudah terlalu lama dipantau.
  function expire(now = Date.now()) {
    const out = [];
    for (const c of [...coins.values()]) {
      if (now - c.graduatedAt >= cfg.keepWatchingMs) {
        c.status = 'expired';
        out.push(metrics(c));
        coins.delete(c.mint);
      }
    }
    return out;
  }

  // Kalau terlalu banyak, buang yang paling lama sepi dan belum pernah bersinyal.
  function trimToLimit(max) {
    if (coins.size <= max) return [];
    const quiet = [...coins.values()]
      .filter((c) => !c.signalAt)
      .sort((a, b) => a.graduatedAt - b.graduatedAt);
    const out = [];
    while (coins.size > max && quiet.length) {
      const c = quiet.shift();
      coins.delete(c.mint);
      out.push(c.mint);
    }
    return out;
  }

  function all() {
    return [...coins.values()].map(metrics);
  }

  // Keluarkan koin bot dan jangan pernah dipantau lagi
  function block(mint) {
    blocked.add(mint);
    coins.delete(mint);
  }

  return { coins, blocked, block, onMigration, onDiscover, restore, onSnapshot, evaluate, setAiVerdict, metrics, expire, trimToLimit, all };
}

// Label akhir: Haiku bisa menurunkan label, tidak bisa menaikkan. requireAi = KUAT wajib disetujui Haiku.
export function finalTier(tier, ai, requireAi = false) {
  if (!ai) return requireAi && tier === 'kuat' ? 'sedang' : tier;
  const cap = ai === 'tolak' ? 'lemah' : ai;
  return TIER_RANK[cap] < TIER_RANK[tier] ? cap : tier;
}

// Akhiran "pump" hanya saringan awal dan BISA DIPALSUKAN; keasliannya dipastikan di pool.js.
// Yang lain (saham xStock, launchpad lain) tidak dipantau.
export function isPumpFun(mint) {
  return typeof mint === 'string' && mint.endsWith('pump');
}

export function isStock(snap) {
  const n = `${snap?.name || ''} ${snap?.symbol || ''}`;
  return /xstock|tokenized stock/i.test(n);
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function round(n) {
  return Math.round(n * 100) / 100;
}
