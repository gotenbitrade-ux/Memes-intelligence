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

  function add(mint, info = {}, now = Date.now()) {
    if (!mint || coins.has(mint)) return null;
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
      flags: [],
    };
    coins.set(mint, c);
    return c;
  }

  // Koin lulus ke PumpSwap (dari PumpPortal subscribeMigration)
  function onMigration(ev, now = Date.now()) {
    return add(ev?.mint, { pool: ev?.pool }, now);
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
    });
  }

  function onSnapshot(mint, snap, now = Date.now()) {
    const c = coins.get(mint);
    if (!c || !snap) return null;
    c.snap = snap;
    if (snap.name) c.name = snap.name;
    if (snap.symbol) c.symbol = snap.symbol;
    if (snap.imageUrl) c.imageUrl = snap.imageUrl;
    if ((snap.marketCapUsd || 0) > c.peakMcap) {
      c.peakMcap = snap.marketCapUsd;
      c.peakMcapAt = now;
    }
    evaluate(c, now);
    return c;
  }

  // Nilai satu koin dari foto terakhirnya.
  function evaluate(c, now = Date.now()) {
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

    const clean = !bot && buyRatio >= cfg.minBuyRatio && s.liquidityUsd >= cfg.minLiquidityUsd &&
      (s.priceChange5m == null || s.priceChange5m > 0);

    let level = 'watching';
    if (clean && s.buys5m >= cfg.strong.buys5m && s.volume5mUsd >= cfg.strong.volume5mUsd) level = 'strong';
    else if (clean && s.buys5m >= cfg.candidate.buys5m && s.volume5mUsd >= cfg.candidate.volume5mUsd) level = 'candidate';

    c.status = level;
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
      dexId: s.dexId || '',
      pairUrl: s.pairUrl || '',
      signalAt: c.signalAt,
      signalLevel: c.signalLevel,
      signalMcap: c.signalMcap,
      peakMarketCapUsd: round(c.peakMcap),
      peakMarketCapAt: c.peakMcapAt,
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

  // Kalau terlalu banyak, buang yang paling lama lulus dan belum pernah bersinyal.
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

  return { coins, onMigration, restore, onSnapshot, evaluate, metrics, expire, trimToLimit, all };
}

function round(n) {
  return Math.round(n * 100) / 100;
}
