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
  'last_active_at INTEGER', // terakhir kali ramai (dasar masa pantau 24 jam)
  'source TEXT', // migration (kabar lulus PumpPortal) | trending (GeckoTerminal)
  'updated_at INTEGER',
];

export function openDb(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');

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

  return {
    db,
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
