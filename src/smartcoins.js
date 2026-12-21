// KOIN DIBELI SMART MONEY: semua koin pump.fun yang baru dibeli wallet smart money pilihan pemilik,
// lalu dipindai dengan saringan yang sama seperti detektor (honeypot, holder, dev, bundle, MC, likuiditas).
import { judgeHolders } from './holders.js';
import { scoreCoin } from './score.js';

export function createSmartCoins(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS smart_coins (
      mint TEXT PRIMARY KEY, snap_json TEXT, holders_json TEXT, scanned_at INTEGER, holders_at INTEGER
    );
  `);
  const q = {
    get: db.prepare('SELECT * FROM smart_coins WHERE mint = ?'),
    saveSnap: db.prepare(`INSERT INTO smart_coins (mint, snap_json, scanned_at) VALUES (?, ?, ?)
      ON CONFLICT(mint) DO UPDATE SET snap_json = excluded.snap_json, scanned_at = excluded.scanned_at`),
    saveHolders: db.prepare(`INSERT INTO smart_coins (mint, holders_json, holders_at) VALUES (?, ?, ?)
      ON CONFLICT(mint) DO UPDATE SET holders_json = excluded.holders_json, holders_at = excluded.holders_at`),
    all: db.prepare('SELECT * FROM smart_coins WHERE mint IN (SELECT value FROM json_each(?))'),
  };
  const parse = (s) => {
    try {
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  };
  return {
    saveSnap: (mint, snap) => q.saveSnap.run(mint, JSON.stringify(snap), Date.now()),
    saveHolders: (mint, h) => q.saveHolders.run(mint, JSON.stringify(h), Date.now()),
    holdersAt: (mint) => q.get.get(mint)?.holders_at || 0,
    rows(mints) {
      const m = new Map();
      for (const r of q.all.all(JSON.stringify(mints))) m.set(r.mint, { snap: parse(r.snap_json), holders: parse(r.holders_json), scannedAt: r.scanned_at });
      return m;
    },
  };
}

// Putusan untuk satu koin: 'bahaya' | 'waspada' | 'lolos' | 'menunggu'
export function judgeSmartCoin(snap, holders, cfg) {
  // Hasil cek versi lama belum memeriksa pool resmi: anggap belum dicek
  if (holders && holders.poolOk === undefined) holders = null;
  const bad = [];
  const warn = [];
  if (!snap) return { verdict: 'menunggu', bad, warn: ['belum ada data harga (mungkin masih sangat baru)'], tier: null };
  const graduated = snap.dexId === 'pumpswap';
  const hp = cfg.honeypot;
  if (hp) {
    const sells24 = Math.max(0, (snap.txns24h || 0) - (snap.buys24h || 0));
    if (((snap.buys1h || 0) >= hp.minBuys && (snap.sells1h || 0) / snap.buys1h < hp.maxSellRatio) ||
      ((snap.buys24h || 0) >= hp.minBuys && sells24 / snap.buys24h < hp.maxSellRatio)) bad.push('🍯 honeypot: banyak beli, nyaris tidak ada yang bisa jual');
  }
  if (snap.rugged) bad.push('🪤 likuiditas sudah dicabut');
  if (graduated && holders && !holders.unchecked) for (const b of judgeHolders(holders, cfg.holders)) bad.push('🛑 ' + b);
  if (!graduated) warn.push('masih di bonding curve pump.fun (belum lulus)');
  if ((snap.marketCapUsd || 0) < cfg.minMcapForSignal) warn.push(`MC masih kecil (< $${Math.round(cfg.minMcapForSignal / 1000)}K)`);
  if ((snap.liquidityUsd || 0) < cfg.minLiquidityForSignal && graduated) warn.push(`likuiditas tipis (< $${Math.round(cfg.minLiquidityForSignal / 1000)}K)`);
  if ((snap.sells5m || 0) > (snap.buys5m || 0) && (snap.sells5m || 0) >= 10) warn.push('5 menit terakhir lebih banyak jual');
  if (snap.priceChange1h != null && snap.priceChange1h <= -30) warn.push(`harga 1 jam turun ${Math.round(snap.priceChange1h)}%`);
  if (graduated && (!holders || holders.unchecked)) warn.push('holder belum dicek');
  const sc = scoreCoin(snap, { level: 'candidate', holders: graduated ? holders : null });
  const verdict = bad.length ? 'bahaya' : warn.length ? 'waspada' : 'lolos';
  return { verdict, bad, warn, tier: verdict === 'lolos' ? sc.tier : null, score: sc.score };
}
