// Penyimpanan pakai SQLite bawaan Node (node:sqlite), tanpa paket tambahan.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const COLUMNS = [
  'mint TEXT PRIMARY KEY',
  'name TEXT',
  'symbol TEXT',
  'created_at INTEGER', // waktu lulus ke PumpSwap
  'pool TEXT',
  'status TEXT',
  'flags TEXT',
  'buys_5m INTEGER',
  'sells_5m INTEGER',
  'buys_1h INTEGER',
  'sells_1h INTEGER',
  'buy_ratio_5m REAL',
  'avg_trade_5m_usd REAL',
  'volume_5m_usd REAL',
  'volume_1h_usd REAL',
  'price_change_5m REAL',
  'price_change_1h REAL',
  'market_cap_usd REAL',
  'liquidity_usd REAL',
  'dex_id TEXT',
  'pair_url TEXT',
  'image_url TEXT',
  'pair_address TEXT', // alamat pool asli (huruf besar-kecil benar) untuk chart
  'signal_at INTEGER',
  'signal_level TEXT',
  'signal_market_cap_usd REAL',
  'peak_market_cap_usd REAL',
  'peak_market_cap_at INTEGER',
  'volume_24h_usd REAL',
  'txns_24h INTEGER',
  'buys_24h INTEGER',
  'price_change_24h REAL',
  'twitter TEXT',
  'telegram TEXT',
  'website TEXT',
  'score REAL', 'tier TEXT', 'best_tier TEXT', 'score_why TEXT', // label KUAT/SEDANG/LEMAH
  'holders_json TEXT', // hasil cek holder (top 10, dev, bundle, cluster)
  'live_count INTEGER', // berapa kali masuk kolom "Sedang bersinyal"
  'last_active_at INTEGER', // terakhir kali ramai (dasar masa pantau 24 jam)
  'source TEXT', // migration (kabar lulus PumpPortal) | trending (GeckoTerminal)
  'updated_at INTEGER',
];

export function openDb(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  // WAL + NORMAL: tetap aman, tapi tidak menunggu disk di setiap commit
  db.exec('PRAGMA synchronous = NORMAL;');
  // Kalau koneksi lain sedang menulis, tunggu sebentar daripada langsung gagal
  db.exec('PRAGMA busy_timeout = 5000;');

  // Tabel versi lama (koin baru lahir) diganti otomatis.
  const cols = db.prepare("SELECT name FROM pragma_table_info('coins')").all().map((r) => r.name);
  if (cols.length && !cols.includes('signal_at')) db.exec('DROP TABLE coins;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS coins (${COLUMNS.join(', ')});
    CREATE INDEX IF NOT EXISTS idx_coins_signal ON coins(signal_at);
    CREATE INDEX IF NOT EXISTS idx_coins_status ON coins(status);
    CREATE TABLE IF NOT EXISTS blocked (
      mint TEXT PRIMARY KEY,
      symbol TEXT,
      reason TEXT,
      at INTEGER
    );
    -- Catatan sinyal untuk evaluasi: tidak pernah dihapus
    CREATE TABLE IF NOT EXISTS signal_log (
      mint TEXT PRIMARY KEY,
      symbol TEXT, name TEXT, image_url TEXT, pair_url TEXT, pair_address TEXT,
      level TEXT, best_level TEXT, trend1h INTEGER, source TEXT,
      signal_at INTEGER, signal_mcap REAL, age_min REAL,
      buys5m INTEGER, sells5m INTEGER, avg_trade REAL, liquidity REAL,
      vol5m REAL, vol1h REAL, pc5m REAL, pc1h REAL,
      peak_mcap REAL, peak_at INTEGER, low_mcap REAL, low_at INTEGER,
      last_mcap REAL, last_at INTEGER, backfilled INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS stats (
      ts INTEGER PRIMARY KEY,
      new_tokens INTEGER,
      trades INTEGER,
      active INTEGER
    );
  `);
  const have = new Set(db.prepare("SELECT name FROM pragma_table_info('coins')").all().map((r) => r.name));
  for (const def of COLUMNS) {
    const [name] = def.split(' ');
    if (!have.has(name)) db.exec(`ALTER TABLE coins ADD COLUMN ${def}`);
  }

  const names = COLUMNS.map((d) => d.split(' ')[0]);
  const upsert = db.prepare(`
    INSERT INTO coins (${names.join(', ')}) VALUES (${names.map((n) => ':' + n).join(', ')})
    ON CONFLICT(mint) DO UPDATE SET
      ${names.filter((n) => n !== 'mint' && n !== 'created_at').map((n) => `${n} = excluded.${n}`).join(',\n      ')}
  `);

  const insertStat = db.prepare(
    'INSERT OR REPLACE INTO stats (ts, new_tokens, trades, active) VALUES (?, ?, ?, ?)'
  );

  const blockStmt = db.prepare('INSERT OR IGNORE INTO blocked (mint, symbol, reason, at) VALUES (?, ?, ?, ?)');
  const expireStmt = db.prepare("UPDATE coins SET status = 'expired' WHERE mint = ?");

  const sigCols = new Set(db.prepare("SELECT name FROM pragma_table_info('signal_log')").all().map((r) => r.name));
  for (const [n, t] of [['top10_pct', 'REAL'], ['max_holder_pct', 'REAL'], ['dev_pct', 'REAL'], ['bundle_size', 'INTEGER'], ['cluster_size', 'INTEGER'], ['fresh_wallets', 'INTEGER'], ['tier', 'TEXT'], ['best_tier', 'TEXT'], ['score', 'REAL'], ['rugged_at', 'INTEGER'], ['burned_pct', 'REAL'], ['dev_burned_pct', 'REAL']]) {
    if (!sigCols.has(n)) db.exec(`ALTER TABLE signal_log ADD COLUMN ${n} ${t}`);
  }
  const sigInsert = db.prepare(`INSERT OR IGNORE INTO signal_log (mint, symbol, name, image_url, pair_url, pair_address,
    level, best_level, trend1h, source, signal_at, signal_mcap, age_min, buys5m, sells5m, avg_trade, liquidity,
    vol5m, vol1h, pc5m, pc1h, peak_mcap, peak_at, low_mcap, low_at, last_mcap, last_at,
    top10_pct, max_holder_pct, dev_pct, bundle_size, cluster_size, fresh_wallets, tier, best_tier, score, burned_pct, dev_burned_pct)
    VALUES (:mint, :symbol, :name, :image_url, :pair_url, :pair_address, :level, :level, :trend1h, :source, :signal_at,
    :signal_mcap, :age_min, :buys5m, :sells5m, :avg_trade, :liquidity, :vol5m, :vol1h, :pc5m, :pc1h,
    :signal_mcap, :signal_at, :signal_mcap, :signal_at, :signal_mcap, :signal_at,
    :top10_pct, :max_holder_pct, :dev_pct, :bundle_size, :cluster_size, :fresh_wallets, :tier, :tier, :score, :burned_pct, :dev_burned_pct)`);
  const sigTrack = db.prepare(`UPDATE signal_log SET
    peak_at = CASE WHEN :mcap > peak_mcap THEN :now ELSE peak_at END,
    peak_mcap = MAX(peak_mcap, :mcap),
    low_at = CASE WHEN :mcap < low_mcap THEN :now ELSE low_at END,
    low_mcap = MIN(low_mcap, :mcap),
    last_mcap = :mcap, last_at = :now,
    best_level = CASE WHEN :level = 'strong' THEN 'strong' ELSE best_level END,
    best_tier = CASE WHEN :tier = 'kuat' OR (:tier = 'sedang' AND COALESCE(best_tier, '') IN ('', 'lemah')) OR (:tier = 'lemah' AND best_tier IS NULL) THEN :tier ELSE best_tier END,
    image_url = COALESCE(NULLIF(:image_url, ''), image_url),
    pair_address = COALESCE(NULLIF(:pair_address, ''), pair_address)
    WHERE mint = :mint`);

  // Koin yang ditolak hanya karena holder terlalu rata: hasilnya diikuti untuk menguji aturan itu
  db.exec(`CREATE TABLE IF NOT EXISTS screened_log (
    mint TEXT PRIMARY KEY, symbol TEXT, at INTEGER, age_min REAL, signal_mcap REAL, liquidity REAL,
    top10_pct REAL, max_holder_pct REAL, dev_pct REAL,
    peak_mcap REAL, peak_at INTEGER, low_mcap REAL, low_at INTEGER, last_mcap REAL, last_at INTEGER, rugged_at INTEGER
  )`);
  const scrInsert = db.prepare(`INSERT OR IGNORE INTO screened_log VALUES (:mint, :symbol, :now, :age_min, :mcap, :liquidity,
    :top10_pct, :max_holder_pct, :dev_pct, :mcap, :now, :mcap, :now, :mcap, :now, NULL)`);
  const scrTrack = db.prepare(`UPDATE screened_log SET
    peak_at = CASE WHEN :mcap > peak_mcap THEN :now ELSE peak_at END, peak_mcap = MAX(peak_mcap, :mcap),
    low_at = CASE WHEN :mcap < low_mcap THEN :now ELSE low_at END, low_mcap = MIN(low_mcap, :mcap),
    last_mcap = :mcap, last_at = :now, rugged_at = CASE WHEN :rugged = 1 THEN COALESCE(rugged_at, :now) ELSE rugged_at END
    WHERE mint = :mint`);

  // Sinyal lama (sebelum ada catatan ini) disalin sekali dari tabel koin, ciri-cirinya tidak diketahui
  db.exec(`INSERT OR IGNORE INTO signal_log (mint, symbol, name, image_url, pair_url, pair_address, level, best_level,
      signal_at, signal_mcap, peak_mcap, peak_at, low_mcap, low_at, last_mcap, last_at, backfilled)
    SELECT mint, symbol, name, image_url, pair_url, pair_address, signal_level, signal_level, signal_at, signal_market_cap_usd,
      MAX(signal_market_cap_usd, market_cap_usd), updated_at, MIN(signal_market_cap_usd, market_cap_usd), updated_at,
      market_cap_usd, updated_at, 1
    FROM coins WHERE signal_at IS NOT NULL AND signal_market_cap_usd > 0`);

  return {
    db,
    // Catat sinyal baru beserta ciri-cirinya saat itu
    logSignal(m, now = Date.now()) {
      if (!m.signalAt || !(m.signalMcap > 0)) return;
      const t = (m.buys5m || 0) + (m.sells5m || 0);
      sigInsert.run({
        mint: m.mint, symbol: m.symbol || '', name: m.name || '', image_url: m.imageUrl || '',
        pair_url: m.pairUrl || '', pair_address: m.pairAddress || '',
        level: m.signalLevel || m.status, trend1h: (m.flags || []).includes('trend1h') ? 1 : 0,
        source: m.source || 'migration', signal_at: m.signalAt, signal_mcap: m.signalMcap,
        age_min: m.graduatedAt ? (m.signalAt - m.graduatedAt) / 60000 : null,
        buys5m: m.buys5m || 0, sells5m: m.sells5m || 0, avg_trade: t ? (m.volume5mUsd || 0) / t : 0,
        liquidity: m.liquidityUsd || 0, vol5m: m.volume5mUsd || 0, vol1h: m.volume1hUsd || 0,
        pc5m: m.priceChange5m ?? null, pc1h: m.priceChange1h ?? null,
        top10_pct: m.holders?.top10Pct ?? null, max_holder_pct: m.holders?.maxHolderPct ?? null,
        dev_pct: m.holders?.devPct ?? null, bundle_size: m.holders?.bundleSize ?? null,
        cluster_size: m.holders?.clusterSize ?? null, fresh_wallets: m.holders?.freshWallets ?? null,
        burned_pct: m.holders?.burnedPct ?? null, dev_burned_pct: m.holders?.devBurnedPct ?? null,
        tier: m.tier || null, score: m.score ?? null,
      });
    },
    // Ikuti hasil sinyal tiap cek harga
    trackSignal(m, now = Date.now()) {
      if (!(m.marketCapUsd > 0)) return;
      sigTrack.run({ mint: m.mint, mcap: m.marketCapUsd, now, level: m.status, tier: m.tier || null, image_url: m.imageUrl || '', pair_address: m.pairAddress || '' });
    },
    logScreened(m, now = Date.now()) {
      if (!(m.marketCapUsd > 0)) return;
      scrInsert.run({
        mint: m.mint, symbol: m.symbol || '', now, age_min: m.graduatedAt ? (now - m.graduatedAt) / 60000 : null,
        mcap: m.marketCapUsd, liquidity: m.liquidityUsd || 0, top10_pct: m.holders?.top10Pct ?? null,
        max_holder_pct: m.holders?.maxHolderPct ?? null, dev_pct: m.holders?.devPct ?? null,
      });
    },
    trackScreened(mint, mcap, rugged = false, now = Date.now()) {
      if (mcap > 0) scrTrack.run({ mint, mcap, now, rugged: rugged ? 1 : 0 });
    },
    screenedLog() {
      return db.prepare('SELECT * FROM screened_log ORDER BY at DESC LIMIT 1000').all();
    },
    // Likuiditas dicabut: dicatat sekali, sinyalnya selalu dihitung gagal
    markRug(mint, now = Date.now()) {
      return db.prepare('UPDATE signal_log SET rugged_at = ? WHERE mint = ? AND rugged_at IS NULL').run(now, mint).changes > 0;
    },
    // Label akhir turun setelah Haiku menilai
    setFinalTier(mint, tier) {
      if (tier) db.prepare('UPDATE signal_log SET best_tier = ? WHERE mint = ?').run(tier, mint);
    },
    signalLog() {
      return db.prepare(`SELECT s.*, c.status AS coin_status, c.created_at, c.market_cap_usd AS coin_mcap,
          (s.mint IN (SELECT mint FROM blocked)) AS is_blocked,
          (SELECT reason FROM blocked b WHERE b.mint = s.mint) AS block_reason
        FROM signal_log s LEFT JOIN coins c ON c.mint = s.mint ORDER BY s.signal_at DESC LIMIT 1000`).all();
    },
    // Tandai koin sebagai bot: tidak dipantau lagi dan disembunyikan dari web.
    block(mint, symbol = '', reason = 'ditandai bot') {
      blockStmt.run(mint, symbol, reason, Date.now());
      expireStmt.run(mint);
    },
    blockedMints() {
      return db.prepare('SELECT mint FROM blocked').all().map((r) => r.mint);
    },
    saveCoin(m) {
      upsert.run({
        mint: m.mint,
        name: m.name,
        symbol: m.symbol,
        created_at: m.graduatedAt,
        pool: m.pool || '',
        status: m.status,
        flags: (m.flags || []).join(','),
        buys_5m: m.buys5m,
        sells_5m: m.sells5m,
        buys_1h: m.buys1h,
        sells_1h: m.sells1h,
        buy_ratio_5m: m.buyRatio5m,
        avg_trade_5m_usd: m.avgTrade5mUsd,
        volume_5m_usd: m.volume5mUsd,
        volume_1h_usd: m.volume1hUsd,
        price_change_5m: m.priceChange5m,
        price_change_1h: m.priceChange1h,
        market_cap_usd: m.marketCapUsd,
        liquidity_usd: m.liquidityUsd,
        dex_id: m.dexId,
        pair_url: m.pairUrl,
        image_url: m.imageUrl || '',
        pair_address: m.pairAddress || '',
        signal_at: m.signalAt ?? null,
        signal_level: m.signalLevel ?? null,
        signal_market_cap_usd: m.signalMcap ?? null,
        peak_market_cap_usd: m.peakMarketCapUsd || 0,
        peak_market_cap_at: m.peakMarketCapAt ?? null,
        volume_24h_usd: m.volume24hUsd || 0,
        txns_24h: m.txns24h || 0,
        buys_24h: m.buys24h || 0,
        price_change_24h: m.priceChange24h ?? null,
        twitter: m.twitter || '',
        telegram: m.telegram || '',
        website: m.website || '',
        score: m.score ?? null, tier: m.tier || null, best_tier: m.bestTier || null,
        score_why: (m.scoreWhy || []).join(', '),
        holders_json: m.holders ? JSON.stringify({ ...m.holders, bad: m.holderBad || [] }) : null,
        live_count: m.liveCount || 0,
        last_active_at: m.lastActiveAt ?? null,
        source: m.source || 'migration',
        updated_at: Date.now(),
      });
    },
    // Koin yang masih dalam masa pantau, untuk dipulihkan setelah restart
    loadActive(sinceMs) {
      return db
        .prepare("SELECT * FROM coins WHERE status != 'expired' AND created_at >= ?")
        .all(sinceMs);
    },
    // kolom stats: new_tokens = koin lulus baru, trades = panggilan DexScreener
    saveStat(graduated, apiCalls, active) {
      insertStat.run(Date.now(), graduated, apiCalls, active);
    },
    getCoin(mint) {
      return db.prepare('SELECT * FROM coins WHERE mint = ?').get(mint);
    },
    // view: signals (default) | live (sedang bersinyal) | all (semua yang dipantau)
    listCoins({ view = 'signals', limit = 100, maxAgeMs = 24 * 60 * 60 * 1000 } = {}) {
      // Koin lama (lulus > 24 jam), bot, atau likuiditas tipis tidak ditampilkan sama sekali
      const since = Date.now() - maxAgeMs;
      const clean = "created_at >= " + Number(since) + " AND mint LIKE '%pump' AND mint NOT IN (SELECT mint FROM blocked) AND (',' || COALESCE(flags, '') || ',') NOT LIKE '%,bot,%' AND (',' || COALESCE(flags, '') || ',') NOT LIKE '%,lowliq,%'";
      const q = {
        signals: `SELECT * FROM coins WHERE signal_at IS NOT NULL AND ${clean} ORDER BY signal_at DESC LIMIT ?`,
        live: `SELECT * FROM coins WHERE status IN ('strong','candidate') AND ${clean} ORDER BY volume_5m_usd DESC LIMIT ?`,
        all: `SELECT * FROM coins WHERE status != 'expired' AND ${clean} ORDER BY volume_5m_usd DESC LIMIT ?`,
        any: "SELECT * FROM coins ORDER BY updated_at DESC LIMIT ?",
      };
      return db.prepare(q[view] || q.signals).all(limit);
    },
    hiddenCount() {
      return db.prepare(`SELECT COUNT(*) n FROM coins WHERE status != 'expired' AND ((',' || COALESCE(flags, '') || ',') LIKE '%,bot,%' OR (',' || COALESCE(flags, '') || ',') LIKE '%,lowliq,%')`).get().n;
    },
    summary() {
      const since = Date.now() - 24 * 60 * 60 * 1000;
      const one = (sql, ...a) => db.prepare(sql).get(...a).n;
      return {
        strong24h: one("SELECT COUNT(*) n FROM coins WHERE signal_level = 'strong' AND signal_at >= ?", since),
        candidate24h: one("SELECT COUNT(*) n FROM coins WHERE signal_level = 'candidate' AND signal_at >= ?", since),
        liveNow: one("SELECT COUNT(*) n FROM coins WHERE status IN ('strong','candidate')"),
        hidden: this.hiddenCount(),
        graduated24h: one('SELECT COUNT(*) n FROM coins WHERE created_at >= ?', since),
        engine: db.prepare('SELECT * FROM stats ORDER BY ts DESC LIMIT 1').get() || null,
      };
    },
  };
}
