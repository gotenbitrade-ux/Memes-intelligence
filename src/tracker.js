// Otak penghitung. Tidak tahu apa-apa soal websocket atau database,
// jadi gampang dites pakai data palsu.

export function createTracker(cfg) {
  const coins = new Map(); // mint -> state

  function onNewToken(ev, now = Date.now()) {
    if (!ev?.mint || coins.has(ev.mint)) return null;
    const c = {
      mint: ev.mint,
      name: ev.name || '',
      symbol: ev.symbol || '',
      creator: ev.traderPublicKey || '',
      createdAt: now,
      buys: 0,
      sells: 0,
      solIn: 0,
      solOut: 0,
      buyers: new Set(),
      sellers: new Set(),
      solByBuyer: new Map(),
      marketCapSol: Number(ev.marketCapSol) || 0,
      creatorSold: false,
      status: 'watching', // watching | candidate | strong | dropped | expired
      decidedAt: null,
      lastTradeAt: now,
    };
    // Pembelian awal dari pembuat koin dihitung sebagai beli,
    // tapi pembuatnya tidak dihitung sebagai pembeli "organik".
    const initSol = Number(ev.solAmount) || 0;
    if (initSol > 0) c.solIn += initSol;
    coins.set(c.mint, c);
    return c;
  }

  function onTrade(ev, now = Date.now()) {
    const c = coins.get(ev?.mint);
    if (!c) return null;
    const sol = Number(ev.solAmount) || 0;
    const who = ev.traderPublicKey || '';
    if (ev.txType === 'buy') {
      c.buys++;
      c.solIn += sol;
      if (who && who !== c.creator) {
        c.buyers.add(who);
        c.solByBuyer.set(who, (c.solByBuyer.get(who) || 0) + sol);
      }
    } else if (ev.txType === 'sell') {
      c.sells++;
      c.solOut += sol;
      if (who) c.sellers.add(who);
      if (who && who === c.creator) c.creatorSold = true;
    } else {
      return null;
    }
    if (ev.marketCapSol != null) c.marketCapSol = Number(ev.marketCapSol) || c.marketCapSol;
    c.lastTradeAt = now;
    return c;
  }

  function metrics(c) {
    const trades = c.buys + c.sells;
    const topBuyerSol = Math.max(0, ...c.solByBuyer.values());
    const buyerSolTotal = [...c.solByBuyer.values()].reduce((a, b) => a + b, 0);
    return {
      mint: c.mint,
      name: c.name,
      symbol: c.symbol,
      creator: c.creator,
      createdAt: c.createdAt,
      trades,
      buys: c.buys,
      sells: c.sells,
      uniqueBuyers: c.buyers.size,
      uniqueSellers: c.sellers.size,
      solIn: round(c.solIn),
      solOut: round(c.solOut),
      netSol: round(c.solIn - c.solOut),
      buyRatio: trades ? round(c.buys / trades) : 0,
      // Porsi SOL dari 1 pembeli terbesar. Tinggi = 1 whale/bot mendominasi.
      topBuyerShare: buyerSolTotal ? round(topBuyerSol / buyerSolTotal) : 0,
      marketCapSol: round(c.marketCapSol),
      creatorSold: c.creatorSold,
      status: c.status,
      decidedAt: c.decidedAt,
      lastTradeAt: c.lastTradeAt,
    };
  }

  // Nilai koin yang sudah lewat jendela 5 menit.
  function classify(c) {
    const m = metrics(c);
    if (m.uniqueBuyers < cfg.minWalletsDrop) return 'dropped';
    const healthy = m.trades >= cfg.minTrades && m.buyRatio >= cfg.minBuyRatio;
    if (healthy && m.uniqueBuyers >= cfg.strongWallets) return 'strong';
    if (healthy && m.uniqueBuyers >= cfg.candidateWallets) return 'candidate';
    return 'dropped';
  }

  // Dipanggil berkala. Mengembalikan koin yang statusnya berubah
  // dan daftar mint yang harus berhenti dilanggan.
  function tick(now = Date.now()) {
    const changed = [];
    const release = [];
    for (const c of coins.values()) {
      const age = now - c.createdAt;
      if (c.status === 'watching' && age >= cfg.windowMs) {
        c.status = classify(c);
        c.decidedAt = now;
        changed.push(metrics(c));
        if (c.status === 'dropped') release.push(c.mint);
      } else if ((c.status === 'candidate' || c.status === 'strong') && age >= cfg.keepWatchingMs) {
        c.status = 'expired';
        changed.push(metrics(c));
        release.push(c.mint);
      }
    }
    for (const mint of release) coins.delete(mint);
    return { changed, release };
  }

  // Kalau terlalu banyak yang dipantau, buang yang paling sepi dan masih 'watching'.
  function trimToLimit(max) {
    if (coins.size <= max) return [];
    const watching = [...coins.values()]
      .filter((c) => c.status === 'watching')
      .sort((a, b) => a.buyers.size - b.buyers.size || a.createdAt - b.createdAt);
    const out = [];
    while (coins.size > max && watching.length) {
      const c = watching.shift();
      coins.delete(c.mint);
      out.push(c.mint);
    }
    return out;
  }

  function active() {
    return [...coins.values()].filter((c) => c.status !== 'watching').map(metrics);
  }

  return { coins, onNewToken, onTrade, tick, trimToLimit, metrics, active };
}

function round(n) {
  return Math.round(n * 1e4) / 1e4;
}
