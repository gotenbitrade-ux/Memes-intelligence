// PAPER TRADE MANUAL: kamu sendiri yang klik Beli dan Jual, pakai saldo virtual.
// Beli selalu manual. Jual hanya otomatis: semua dijual saat untung/rugi bersih kena TP/SL (config.paper).
//
// - Harga: dibaca dari pool saat tombol ditekan (web.js); di antaranya cek DexScreener tiap menit oleh mesin.
// - Beli: harga terakhir + biaya/slippage. Jual: harga terakhir - biaya/slippage.
// - Koin yang masih dipegang tetap dicek harganya walau masa pantau 24 jam sudah lewat.
// Semua tersimpan di database, jadi mesin dan web melihat data yang sama dan tahan restart.
import { tx as runTx } from './tx.js';

const MAX_PRICE_AGE_MS = 5 * 60 * 1000;
const MAX_RECHARGE_USD = 10000;

export function createPaper(db, { startBalanceUsd, resetBalanceUsd, costPct, takeProfitPct = null, stopLossPct = null }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS prices (
      mint TEXT PRIMARY KEY, price REAL, mcap REAL, at INTEGER
    );
    CREATE TABLE IF NOT EXISTS paper_account (
      id INTEGER PRIMARY KEY CHECK (id = 1), cash REAL, start REAL
    );
    CREATE TABLE IF NOT EXISTS paper_positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mint TEXT, symbol TEXT, name TEXT, signal_level TEXT, pair_url TEXT,
      opened_at INTEGER, entry_price REAL, entry_mcap REAL, size_usd REAL,
      tokens REAL, tokens_left REAL, realized_usd REAL,
      peak_price REAL, status TEXT, closed_at INTEGER
    );
    -- Buku kas: isi ulang dan reset saldo, terpisah dari untung/rugi trade
    CREATE TABLE IF NOT EXISTS paper_cash_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, usd REAL, cash_before REAL, cash_after REAL
    );
    CREATE INDEX IF NOT EXISTS idx_paper_status ON paper_positions(status);
  `);
  // Kolom tambahan: berapa kali beli di posisi yang sama
  const cols = new Set(db.prepare("SELECT name FROM pragma_table_info('paper_positions')").all().map((r) => r.name));
  if (!cols.has('buy_count')) db.exec('ALTER TABLE paper_positions ADD COLUMN buy_count INTEGER DEFAULT 1');
  if (!cols.has('last_buy_at')) db.exec('ALTER TABLE paper_positions ADD COLUMN last_buy_at INTEGER');
  // TP/SL disimpan per posisi: posisi lama tanpa TP/SL tidak pernah dijual otomatis
  if (!cols.has('tp_pct')) db.exec('ALTER TABLE paper_positions ADD COLUMN tp_pct REAL');
  if (!cols.has('sl_pct')) db.exec('ALTER TABLE paper_positions ADD COLUMN sl_pct REAL');
  if (!cols.has('exit_reason')) db.exec('ALTER TABLE paper_positions ADD COLUMN exit_reason TEXT'); // tp | sl | manual
  db.prepare('INSERT OR IGNORE INTO paper_account (id, cash, start) VALUES (1, ?, ?)').run(startBalanceUsd, startBalanceUsd);

  const q = {
    setPrice: db.prepare(`INSERT INTO prices (mint, price, mcap, at) VALUES (?, ?, ?, ?)
      ON CONFLICT(mint) DO UPDATE SET price = excluded.price, mcap = excluded.mcap, at = excluded.at`),
    bumpPeak: db.prepare("UPDATE paper_positions SET peak_price = MAX(peak_price, ?) WHERE mint = ? AND status = 'open'"),
    price: db.prepare('SELECT * FROM prices WHERE mint = ?'),
    account: db.prepare('SELECT * FROM paper_account WHERE id = 1'),
    setCash: db.prepare('UPDATE paper_account SET cash = ? WHERE id = 1'),
    reset: db.prepare('UPDATE paper_account SET cash = ?, start = ? WHERE id = 1'),
    logCash: db.prepare('INSERT INTO paper_cash_log (at, kind, usd, cash_before, cash_after) VALUES (?, ?, ?, ?, ?)'),
    cashLog: db.prepare('SELECT * FROM paper_cash_log ORDER BY id DESC LIMIT 300'),
    recharged: db.prepare(`SELECT COALESCE(SUM(usd), 0) AS usd, COUNT(*) AS n FROM paper_cash_log WHERE kind = 'recharge'
      AND id > COALESCE((SELECT MAX(id) FROM paper_cash_log WHERE kind = 'reset'), 0)`),
    insert: db.prepare(`INSERT INTO paper_positions (mint, symbol, name, signal_level, pair_url, opened_at,
      entry_price, entry_mcap, size_usd, tokens, tokens_left, realized_usd, peak_price, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'open')`),
    setExits: db.prepare('UPDATE paper_positions SET tp_pct = ?, sl_pct = ? WHERE id = ?'),
    setReason: db.prepare('UPDATE paper_positions SET exit_reason = ? WHERE id = ?'),
    guarded: db.prepare("SELECT * FROM paper_positions WHERE status = 'open' AND (tp_pct IS NOT NULL OR sl_pct IS NOT NULL)"),
    get: db.prepare('SELECT * FROM paper_positions WHERE id = ?'),
    openByMint: db.prepare("SELECT * FROM paper_positions WHERE mint = ? AND status = 'open' ORDER BY opened_at"),
    addTo: db.prepare(`UPDATE paper_positions SET size_usd = ?, tokens = ?, tokens_left = ?, realized_usd = ?,
      entry_price = ?, entry_mcap = ?, peak_price = ?, buy_count = ?, last_buy_at = ? WHERE id = ?`),
    del: db.prepare('DELETE FROM paper_positions WHERE id = ?'),
    dupMints: db.prepare("SELECT mint FROM paper_positions WHERE status = 'open' GROUP BY mint HAVING COUNT(*) > 1"),
    update: db.prepare('UPDATE paper_positions SET tokens_left = ?, realized_usd = ?, status = ?, closed_at = ? WHERE id = ?'),
    all: db.prepare(`SELECT p.*, pr.price AS last_price, pr.mcap AS last_mcap, pr.at AS price_at
      FROM paper_positions p LEFT JOIN prices pr ON pr.mint = p.mint
      ORDER BY (p.status = 'open') DESC, p.opened_at DESC LIMIT 300`),
    openMints: db.prepare("SELECT DISTINCT mint FROM paper_positions WHERE status = 'open'"),
    // Reset tidak menghapus riwayat (bahan evaluasi): posisi terbuka diarsipkan
    archiveOpen: db.prepare("UPDATE paper_positions SET status = 'archived', closed_at = ? WHERE status = 'open'"),
  };

  // Gabungkan beberapa posisi terbuka di koin yang sama jadi satu (seperti di pump.fun):
  // modal dan token dijumlah, harga beli jadi rata-rata.
  function mergeInto(base, extra) {
    const size = base.size_usd + extra.size_usd;
    const tokens = base.tokens + extra.tokens;
    q.addTo.run(
      size,
      tokens,
      base.tokens_left + extra.tokens_left,
      base.realized_usd + extra.realized_usd,
      size / tokens,
      (base.entry_mcap * base.size_usd + extra.entry_mcap * extra.size_usd) / size,
      Math.max(base.peak_price || 0, extra.peak_price || 0),
      (base.buy_count || 1) + (extra.buy_count || 1),
      Math.max(base.last_buy_at || base.opened_at, extra.last_buy_at || extra.opened_at),
      base.id
    );
    return q.get.get(base.id);
  }

  const tx = (fn) => runTx(db, fn);

  // Dipanggil mesin tiap cek DexScreener
  function setPrice(mint, price, mcap, now = Date.now()) {
    if (!(price > 0)) return;
    q.setPrice.run(mint, price, mcap || 0, now);
    q.bumpPeak.run(price, mint);
  }

  function freshPrice(mint, now) {
    const p = q.price.get(mint);
    if (!p) throw new Error('Harga koin ini belum ada. Tunggu cek DexScreener berikutnya (maks. 1 menit).');
    if (now - p.at > MAX_PRICE_AGE_MS) throw new Error('Harga terakhir sudah lebih dari 5 menit, terlalu basi.');
    return p;
  }

  function buy({ mint, symbol, name, signalLevel, pairUrl }, usd, now = Date.now()) {
    usd = Number(usd);
    if (!mint) throw new Error('Koin tidak valid.');
    if (!(usd > 0)) throw new Error('Jumlah beli harus lebih dari 0.');
    return tx(() => {
      const p = freshPrice(mint, now);
      const cash = q.account.get().cash;
      if (usd > cash + 1e-9) throw new Error(`Saldo tidak cukup. Sisa saldo $${cash.toFixed(2)}.`);
      const entry = p.price * (1 + costPct / 100);
      const tokens = usd / entry;
      q.setCash.run(cash - usd);
      // Sudah pegang koin ini? Tambahkan ke posisi yang sama, jangan bikin baris baru.
      const existing = q.openByMint.get(mint);
      if (existing) {
        const merged = mergeInto(existing, {
          size_usd: usd, tokens, tokens_left: tokens, realized_usd: 0, entry_mcap: p.mcap,
          peak_price: p.price, buy_count: 1, opened_at: now, last_buy_at: now,
        });
        q.setExits.run(takeProfitPct, stopLossPct, merged.id);
        return view(q.get.get(merged.id));
      }
      const r = q.insert.run(mint, symbol || '', name || '', signalLevel || null, pairUrl || '', now,
        entry, p.mcap, usd, tokens, tokens, p.price);
      q.setExits.run(takeProfitPct, stopLossPct, Number(r.lastInsertRowid));
      return view(q.get.get(Number(r.lastInsertRowid)));
    });
  }

  // fraction: 0.25 / 0.5 / 1 dari sisa yang dipegang
  function sell(id, fraction, now = Date.now(), reason = 'manual') {
    fraction = Math.min(1, Math.max(0, Number(fraction)));
    if (!(fraction > 0)) throw new Error('Porsi jual tidak valid.');
    return tx(() => {
      const pos = q.get.get(Number(id));
      if (!pos || pos.status !== 'open') throw new Error('Posisi tidak ditemukan atau sudah ditutup.');
      const p = freshPrice(pos.mint, now);
      const amount = fraction >= 1 ? pos.tokens_left : pos.tokens_left * fraction;
      const proceeds = amount * p.price * (1 - costPct / 100);
      let left = pos.tokens_left - amount;
      let status = 'open';
      let closedAt = null;
      if (left <= pos.tokens * 1e-9) {
        left = 0;
        status = 'closed';
        closedAt = now;
      }
      q.update.run(left, pos.realized_usd + proceeds, status, closedAt, pos.id);
      if (status === 'closed') q.setReason.run(reason, pos.id);
      q.setCash.run(q.account.get().cash + proceeds);
      return view({ ...q.get.get(pos.id), last_price: p.price, last_mcap: p.mcap, price_at: p.at });
    });
  }

  // Jual semua posisi yang kena TP/SL. Dihitung dari harga beli rata-rata, sudah termasuk biaya beli dan jual.
  // Dijual di harga saat dicek, jadi kalau harga melompat hasilnya bisa lewat dari batas (seperti pasar asli).
  function autoExit(now = Date.now()) {
    const done = [];
    for (const pos of q.guarded.all()) {
      const p = q.price.get(pos.mint);
      if (!p || !(p.price > 0) || now - p.at > MAX_PRICE_AGE_MS) continue; // harga basi: tunggu harga baru
      const pct = ((p.price * (1 - costPct / 100)) / pos.entry_price - 1) * 100;
      const reason = pos.tp_pct != null && pct >= pos.tp_pct ? 'tp' : pos.sl_pct != null && pct <= pos.sl_pct ? 'sl' : null;
      if (reason) done.push(sell(pos.id, 1, now, reason));
    }
    return done;
  }

  // Satukan posisi dobel yang sudah terlanjur ada (data lama)
  function mergeDuplicates() {
    return tx(() => {
      let n = 0;
      for (const { mint } of q.dupMints.all()) {
        const [base, ...rest] = q.openByMint.all(mint);
        let cur = base;
        for (const r of rest) {
          cur = mergeInto(cur, r);
          q.del.run(r.id);
          n++;
        }
      }
      return n;
    });
  }
  mergeDuplicates();

  // Mulai periode baru: posisi terbuka diarsipkan, saldo jadi resetBalanceUsd (kalau diisi) atau saldo awal lama.
  // Riwayat trade tidak dihapus, supaya bisa dievaluasi per hari / per bulan.
  function reset() {
    tx(() => {
      const usd = resetBalanceUsd > 0 ? resetBalanceUsd : q.account.get().start;
      const now = Date.now();
      q.logCash.run(now, 'reset', usd, q.account.get().cash, usd);
      q.archiveOpen.run(now);
      q.reset.run(usd, usd);
    });
  }

  // Isi ulang saldo virtual. Modal (start) ikut naik sebesar isi ulang, jadi untung/rugi tidak berubah.
  function recharge(usd, now = Date.now()) {
    usd = Math.round(Number(usd) * 100) / 100;
    if (!(usd >= 1 && usd <= MAX_RECHARGE_USD)) throw new Error(`Jumlah isi ulang harus $1 sampai $${MAX_RECHARGE_USD}.`);
    return tx(() => {
      const acc = q.account.get();
      q.reset.run(acc.cash + usd, acc.start + usd);
      q.logCash.run(now, 'recharge', usd, acc.cash, acc.cash + usd);
      return { usd, cashUsd: acc.cash + usd };
    });
  }

  const cashLog = () => q.cashLog.all();

  function view(r) {
    const last = r.last_price ?? r.peak_price ?? r.entry_price;
    const holdUsd = r.tokens_left * last * (1 - costPct / 100);
    const value = r.realized_usd + holdUsd;
    return {
      ...r,
      last_price: last,
      hold_usd: holdUsd,
      value_usd: value,
      pnl_usd: value - r.size_usd,
      pnl_pct: (value / r.size_usd - 1) * 100,
      peak_pct: (r.peak_price / r.entry_price - 1) * 100,
    };
  }

  function list() {
    return q.all.all().map(view);
  }

  function summary() {
    const acc = q.account.get();
    const all = list();
    const open = all.filter((p) => p.status === 'open');
    const closed = all.filter((p) => p.status === 'closed');
    const holdings = open.reduce((a, p) => a + p.hold_usd, 0);
    const rc = q.recharged.get(); // isi ulang sejak reset terakhir
    const wins = closed.filter((p) => p.pnl_usd > 0).length;
    return {
      startBalanceUsd: acc.start, // saldo awal + isi ulang
      rechargedUsd: rc.usd,
      recharges: rc.n,
      cashUsd: acc.cash,
      holdingsUsd: holdings,
      equityUsd: acc.cash + holdings,
      totalPnlUsd: acc.cash + holdings - acc.start,
      open: open.length,
      closed: closed.length,
      wins,
      winRate: closed.length ? wins / closed.length : null,
      costPct,
    };
  }

  function openMints() {
    return q.openMints.all().map((r) => r.mint);
  }

  return { setPrice, buy, sell, autoExit, mergeDuplicates, reset, recharge, cashLog, list, summary, openMints };
}
