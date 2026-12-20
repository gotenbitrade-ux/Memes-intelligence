// Penyimpanan pakai SQLite bawaan Node (node:sqlite), tanpa paket tambahan.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS coins (
      mint TEXT PRIMARY KEY,
      name TEXT,
      symbol TEXT,
      creator TEXT,
      created_at INTEGER,
      status TEXT,
      decided_at INTEGER,
      trades INTEGER,
      buys INTEGER,
      sells INTEGER,
      unique_buyers INTEGER,
      unique_sellers INTEGER,
      sol_in REAL,
      sol_out REAL,
      net_sol REAL,
      buy_ratio REAL,
      top_buyer_share REAL,
      market_cap_sol REAL,
      creator_sold INTEGER,
      first_window_buyers INTEGER,
      first_window_trades INTEGER,
      updated_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_coins_status ON coins(status, decided_at);
    CREATE TABLE IF NOT EXISTS stats (
      ts INTEGER PRIMARY KEY,
      new_tokens INTEGER,
      trades INTEGER,
      active INTEGER
    );
  `);

  const upsert = db.prepare(`
    INSERT INTO coins (mint, name, symbol, creator, created_at, status, decided_at, trades, buys, sells,
      unique_buyers, unique_sellers, sol_in, sol_out, net_sol, buy_ratio, top_buyer_share, market_cap_sol,
      creator_sold, first_window_buyers, first_window_trades, updated_at)
    VALUES (:mint, :name, :symbol, :creator, :createdAt, :status, :decidedAt, :trades, :buys, :sells,
      :uniqueBuyers, :uniqueSellers, :solIn, :solOut, :netSol, :buyRatio, :topBuyerShare, :marketCapSol,
      :creatorSold, :firstBuyers, :firstTrades, :updatedAt)
    ON CONFLICT(mint) DO UPDATE SET
      status = excluded.status,
      trades = excluded.trades, buys = excluded.buys, sells = excluded.sells,
      unique_buyers = excluded.unique_buyers, unique_sellers = excluded.unique_sellers,
      sol_in = excluded.sol_in, sol_out = excluded.sol_out, net_sol = excluded.net_sol,
      buy_ratio = excluded.buy_ratio, top_buyer_share = excluded.top_buyer_share,
      market_cap_sol = excluded.market_cap_sol, creator_sold = excluded.creator_sold,
      updated_at = excluded.updated_at
  `);

  const insertStat = db.prepare(
    'INSERT OR REPLACE INTO stats (ts, new_tokens, trades, active) VALUES (?, ?, ?, ?)'
  );

  return {
    db,
    saveCoin(m, { first = false } = {}) {
      upsert.run({
        mint: m.mint, name: m.name, symbol: m.symbol, creator: m.creator,
        createdAt: m.createdAt, status: m.status,
        trades: m.trades, buys: m.buys, sells: m.sells,
        uniqueBuyers: m.uniqueBuyers, uniqueSellers: m.uniqueSellers,
        solIn: m.solIn, solOut: m.solOut, netSol: m.netSol, buyRatio: m.buyRatio,
        topBuyerShare: m.topBuyerShare, marketCapSol: m.marketCapSol,
        creatorSold: m.creatorSold ? 1 : 0,
        decidedAt: m.decidedAt ?? null,
        // Angka 5 menit pertama disimpan sekali, untuk bahan setel patokan nanti
        firstBuyers: first ? m.uniqueBuyers : null,
        firstTrades: first ? m.trades : null,
        updatedAt: Date.now(),
      });
    },
    saveStat(newTokens, trades, active) {
      insertStat.run(Date.now(), newTokens, trades, active);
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
