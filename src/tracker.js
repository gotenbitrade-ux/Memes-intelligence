// Otak penghitung. Tidak tahu apa-apa soal websocket, API, atau database,
// jadi gampang dites pakai data palsu.
//
// Versi gratis: koin baru datang dari PumpPortal (gratis), lalu tiap menit
// kita ambil "foto" aktivitasnya dari DexScreener (gratis): jumlah beli/jual
// 5 menit & 1 jam, volume, perubahan harga, market cap.

export function createTracker(cfg) {
  const coins = new Map(); // mint -> state

  function add(mint, info = {}, now = Date.now()) {
    if (!mint || coins.has(mint)) return null;
    const c = {
      mint,
      name: info.name || '',
      symbol: info.symbol || '',
      creator: info.creator || '',
      createdAt: now,
      devBuySol: Number(info.devBuySol) || 0,
      source: info.source || 'new', // new | migration
      snap: null, // foto terakhir dari DexScreener
      peakBuys5m: 0,
      peakMcap: 0, // market cap tertinggi selama dipantau (ATH sejak terdeteksi)
      peakMcapAt: null,
      snapshots: 0,
      status: 'watching', // watching | candidate | strong | dropped | expired
      decidedAt: null,
      first: null, // angka saat dinilai di menit ke-5
    };
    coins.set(mint, c);
    return c;
  }

  function onNewToken(ev, now = Date.now()) {
    return add(
      ev?.mint,
      {
        name: ev?.name,
        symbol: ev?.symbol,
        creator: ev?.traderPublicKey,
        devBuySol: ev?.solAmount,
        source: 'new',
      },
      now
    );
  }

  // Koin lulus dari bonding curve ke PumpSwap/Raydium. Kalau belum dipantau, ikut dipantau.
  function onMigration(ev, now = Date.now()) {
    const c = coins.get(ev?.mint);
    if (c) {
      c.graduated = true;
      return c;
    }
    const n = add(ev?.mint, { source: 'migration' }, now);
    if (n) n.graduated = true;
    return n;
  }

  function onSnapshot(mint, snap, now = Date.now()) {
    const c = coins.get(mint);
    if (!c || !snap) return null;
    c.snap = snap;
    c.snapshots++;
    if (snap.name && !c.name) c.name = snap.name;
    if (snap.symbol && !c.symbol) c.symbol = snap.symbol;
    c.peakBuys5m = Math.max(c.peakBuys5m, snap.buys5m || 0);
    if ((snap.marketCapUsd || 0) > c.peakMcap) {
      c.peakMcap = snap.marketCapUsd;
      c.peakMcapAt = now;
    }
    return c;
  }

  function metrics(c) {
    const s = c.snap || {};
    const t5 = (s.buys5m || 0) + (s.sells5m || 0);
    return {
      mint: c.mint,
      name: c.name,
      symbol: c.symbol,
      creator: c.creator,
      createdAt: c.createdAt,
      source: c.source,
      graduated: !!c.graduated,
      devBuySol: round(c.devBuySol),
      buys5m: s.buys5m || 0,
      sells5m: s.sells5m || 0,
      buys1h: s.buys1h || 0,
      sells1h: s.sells1h || 0,
      buyRatio5m: t5 ? round((s.buys5m || 0) / t5) : 0,
      peakBuys5m: c.peakBuys5m,
      volume5mUsd: round(s.volume5mUsd || 0),
      volume1hUsd: round(s.volume1hUsd || 0),
      priceChange5m: s.priceChange5m ?? null,
      priceChange1h: s.priceChange1h ?? null,
      marketCapUsd: round(s.marketCapUsd || 0),
      liquidityUsd: round(s.liquidityUsd || 0),
      peakMarketCapUsd: round(c.peakMcap),
      peakMarketCapAt: c.peakMcapAt,
      dexId: s.dexId || '',
      pairUrl: s.pairUrl || '',
      status: c.status,
      decidedAt: c.decidedAt,
      first: c.first,
    };
  }

  // Nilai koin setelah lewat jendela 5 menit.
  // Catatan: DexScreener memberi jumlah TRANSAKSI beli, bukan jumlah wallet unik.
  function classify(c) {
    const m = metrics(c);
    const buys = Math.max(m.buys5m, m.peakBuys5m);
    if (!c.snap || buys < cfg.minBuysDrop) return 'dropped';
    const healthy = m.buyRatio5m >= cfg.minBuyRatio && m.volume5mUsd >= cfg.minVolume5mUsd;
    if (healthy && buys >= cfg.strongBuys) return 'strong';
    if (healthy && buys >= cfg.candidateBuys) return 'candidate';
    return 'dropped';
  }

  // Dipanggil berkala. Mengembalikan koin yang statusnya berubah.
  function tick(now = Date.now()) {
    const changed = [];
    for (const c of [...coins.values()]) {
      const age = now - c.createdAt;
      if (c.status === 'watching' && age >= cfg.windowMs) {
        c.status = classify(c);
        c.decidedAt = now;
        const m = metrics(c);
        c.first = { buys5m: Math.max(m.buys5m, m.peakBuys5m), volume5mUsd: m.volume5mUsd, marketCapUsd: m.marketCapUsd };
        changed.push(metrics(c));
        if (c.status === 'dropped') coins.delete(c.mint);
      } else if ((c.status === 'candidate' || c.status === 'strong') && age >= cfg.keepWatchingMs) {
        c.status = 'expired';
        changed.push(metrics(c));
        coins.delete(c.mint);
      }
    }
    return { changed };
  }

  // Kalau terlalu banyak yang dipantau, buang yang paling lama dan masih 'watching'.
  function trimToLimit(max) {
    if (coins.size <= max) return [];
    const watching = [...coins.values()]
      .filter((c) => c.status === 'watching')
      .sort((a, b) => a.peakBuys5m - b.peakBuys5m || a.createdAt - b.createdAt);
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

  return { coins, onNewToken, onMigration, onSnapshot, tick, trimToLimit, metrics, active };
}

function round(n) {
  return Math.round(n * 100) / 100;
}
