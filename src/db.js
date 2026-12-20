// Penyimpanan pakai SQLite bawaan Node (node:sqlite), tanpa paket tambahan.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const COLUMNS = [
  'mint TEXT PRIMARY KEY',
  'name TEXT',
  'symbol TEXT',
  'creator TEXT',
  'created_at INTEGER',
  'source TEXT',
  'graduated INTEGER',
  'dev_buy_sol REAL',
  'status TEXT',
  'decided_at INTEGER',
  'buys_5m INTEGER',
  'sells_5m INTEGER',
  'buys_1h INTEGER',
  'sells_1h INTEGER',
  'buy_ratio_5m REAL',
  'peak_buys_5m INTEGER',
  'volume_5m_usd REAL',
  'volume_1h_usd REAL',
  'price_change_5m REAL',
  'price_change_1h REAL',
  'market_cap_usd REAL',
  'liquidity_usd REAL',
  'dex_id TEXT',
  'pair_url TEXT',
  'first_buys_5m INTEGER',
  'first_volume_5m_usd REAL',
  'first_market_cap_usd REAL',
  'peak_market_cap_usd REAL',
  'peak_market_cap_at INTEGER',
  'updated_at INTEGER',
];

export function openDb(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');

  // Tabel versi lama (berbasis langganan transaksi berbayar) diganti otomatis.
  const cols = db.prepare("SELECT name FROM pragma_table_info('coins')").all().map((r) => r.name);
  if (cols.length && !cols.includes('buys_5m')) db.exec('DROP TABLE coins;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS coins (${COLUMNS.join(', ')});
    CREATE INDEX IF NOT EXISTS idx_coins_status ON coins(status, decided_at);
    CREATE TABLE IF NOT EXISTS stats (
      ts INTEGER PRIMARY KEY,
      new_tokens INTEGER,
      trades INTEGER,
      active INTEGER
    );
  `);

  // Tambah kolom baru ke tabel lama tanpa menghapus data
  const have = new Set(db.prepare("SELECT name FROM pragma_table_info('coins')").all().map((r) => r.name));
  for (const def of COLUMNS) {
    const [name] = def.split(' ');
    if (!have.has(name)) db.exec(`ALTER TABLE coins ADD COLUMN ${def}`);
  }

  const upsert = db.prepare(`
    INSERT INTO coins (mint, name, symbol, creator, created_at, source, graduated, dev_buy_sol, status, decided_at,
      buys_5m, sells_5m, buys_1h, sells_1h, buy_ratio_5m, peak_buys_5m, volume_5m_usd, volume_1h_usd,
      price_change_5m, price_change_1h, market_cap_usd, liquidity_usd, dex_id, pair_url,
      first_buys_5m, first_volume_5m_usd, first_market_cap_usd, peak_market_cap_usd, peak_market_cap_at, updated_at)
    VALUES (:mint, :name, :symbol, :creator, :createdAt, :source, :graduated, :devBuySol, :status, :decidedAt,
      :buys5m, :sells5m, :buys1h, :sells1h, :buyRatio5m, :peakBuys5m, :volume5mUsd, :volume1hUsd,
      :priceChange5m, :priceChange1h, :marketCapUsd, :liquidityUsd, :dexId, :pairUrl,
      :firstBuys, :firstVolume, :firstMcap, :peakMcap, :peakMcapAt, :updatedAt)
    ON CONFLICT(mint) DO UPDATE SET
      name = excluded.name, symbol = excluded.symbol,
      status = excluded.status, graduated = excluded.graduated,
      buys_5m = excluded.buys_5m, sells_5m = excluded.sells_5m,
      buys_1h = excluded.buys_1h, sells_1h = excluded.sells_1h,
      buy_ratio_5m = excluded.buy_ratio_5m, peak_buys_5m = excluded.peak_buys_5m,
      volume_5m_usd = excluded.volume_5m_usd, volume_1h_usd = excluded.volume_1h_usd,
      price_change_5m = excluded.price_change_5m, price_change_1h = excluded.price_change_1h,
      market_cap_usd = excluded.market_cap_usd, liquidity_usd = excluded.liquidity_usd,
      dex_id = excluded.dex_id, pair_url = excluded.pair_url,
      peak_market_cap_usd = MAX(COALESCE(peak_market_cap_usd, 0), excluded.peak_market_cap_usd),
      peak_market_cap_at = CASE WHEN excluded.peak_market_cap_usd > COALESCE(peak_market_cap_usd, 0) THEN excluded.peak_market_cap_at ELSE peak_market_cap_at END,
      updated_at = excluded.updated_at
  `);

  const insertStat = db.prepare(
    'INSERT OR REPLACE INTO stats (ts, new_tokens, trades, active) VALUES (?, ?, ?, ?)'
  );

  return {
    db,
    saveCoin(m) {
      upsert.run({
        mint: m.mint,
        name: m.name,
        symbol: m.symbol,
        creator: m.creator,
        createdAt: m.createdAt,
        source: m.source,
        graduated: m.graduated ? 1 : 0,
        devBuySol: m.devBuySol,
        status: m.status,
        decidedAt: m.decidedAt ?? null,
        buys5m: m.buys5m,
        sells5m: m.sells5m,
        buys1h: m.buys1h,
        sells1h: m.sells1h,
        buyRatio5m: m.buyRatio5m,
        peakBuys5m: m.peakBuys5m,
        volume5mUsd: m.volume5mUsd,
        volume1hUsd: m.volume1hUsd,
        priceChange5m: m.priceChange5m,
        priceChange1h: m.priceChange1h,
        marketCapUsd: m.marketCapUsd,
        liquidityUsd: m.liquidityUsd,
        dexId: m.dexId,
        pairUrl: m.pairUrl,
        // Angka saat dinilai di menit ke-5, disimpan sekali untuk bahan setel patokan
        firstBuys: m.first?.buys5m ?? null,
        firstVolume: m.first?.volume5mUsd ?? null,
        firstMcap: m.first?.marketCapUsd ?? null,
        peakMcap: m.peakMarketCapUsd || 0,
        peakMcapAt: m.peakMarketCapAt ?? null,
        updatedAt: Date.now(),
      });
    },
    // kolom "trades" di tabel stats sekarang berisi jumlah panggilan DexScreener
    saveStat(newTokens, apiCalls, active) {
      insertStat.run(Date.now(), newTokens, apiCalls, active);
    },
    listCoins({ status, limit = 100 } = {}) {
      const where = status ? 'WHERE status = ?' : "WHERE status IN ('strong','candidate','expired')";
      const args = status ? [status, limit] : [limit];
      return db
        .prepare(`SELECT * FROM coins ${where} ORDER BY decided_at DESC LIMIT ?`)
        .all(...args);
    },
    summary() {
      const since = Date.now() - 24 * 60 * 60 * 1000;
      const rows = db
        .prepare('SELECT status, COUNT(*) n FROM coins WHERE created_at >= ? GROUP BY status')
        .all(since);
      const last = db.prepare('SELECT * FROM stats ORDER BY ts DESC LIMIT 1').get();
      return { last24h: Object.fromEntries(rows.map((r) => [r.status, r.n])), engine: last || null };
    },
  };
}
