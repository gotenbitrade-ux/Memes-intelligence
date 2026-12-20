// PAPER TRADE HAIKU: dompet virtual milik juri AI, terpisah dari paper trade manual pemilik.
// - Masuk otomatis saat Haiku memberi label KUAT (modal lebih besar) atau SEDANG (modal lebih kecil).
// - Alasan masuk = alasan Haiku di jurnal. Keluar dengan aturan tetap (tanpa panggilan AI tambahan,
//   jadi tidak menambah biaya): ambil untung, potong rugi, atau habis waktu.
// - Biaya + slippage sama dengan paper trade manual, supaya hasil keduanya bisa dibandingkan adil.
// - Harga dibaca dari tabel prices yang diperbarui mesin tiap menit.

const MAX_PRICE_AGE_MS = 5 * 60 * 1000;

export function createHaikuPaper(db, cfg, costPct) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS prices (mint TEXT PRIMARY KEY, price REAL, mcap REAL, at INTEGER);
    CREATE TABLE IF NOT EXISTS haiku_paper_account (id INTEGER PRIMARY KEY CHECK (id = 1), cash REAL, start REAL);
    CREATE TABLE IF NOT EXISTS haiku_paper_positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mint TEXT UNIQUE, symbol TEXT, name TEXT, image_url TEXT, pair_url TEXT,
      verdict TEXT, setup TEXT, reason TEXT,
      opened_at INTEGER, entry_price REAL, entry_mcap REAL, size_usd REAL, tokens REAL,
      peak_price REAL, low_price REAL,
      status TEXT, closed_at INTEGER, exit_price REAL, exit_mcap REAL, proceeds_usd REAL, exit_reason TEXT
    );
  `);
  db.prepare('INSERT OR IGNORE INTO haiku_paper_account (id, cash, start) VALUES (1, ?, ?)').run(cfg.startUsd, cfg.startUsd);
  const q = {
    price: db.prepare('SELECT * FROM prices WHERE mint = ?'),
    account: db.prepare('SELECT * FROM haiku_paper_account WHERE id = 1'),
    setCash: db.prepare('UPDATE haiku_paper_account SET cash = ? WHERE id = 1'),
    has: db.prepare('SELECT 1 FROM haiku_paper_positions WHERE mint = ?'),
    insert: db.prepare(`INSERT INTO haiku_paper_positions (mint, symbol, name, image_url, pair_url, verdict, setup, reason,
      opened_at, entry_price, entry_mcap, size_usd, tokens, peak_price, low_price, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`),
    openByMint: db.prepare("SELECT * FROM haiku_paper_positions WHERE mint = ? AND status = 'open'"),
    track: db.prepare("UPDATE haiku_paper_positions SET peak_price = MAX(peak_price, ?), low_price = MIN(low_price, ?) WHERE id = ?"),
    close: db.prepare("UPDATE haiku_paper_positions SET status = 'closed', closed_at = ?, exit_price = ?, exit_mcap = ?, proceeds_usd = ?, exit_reason = ? WHERE id = ?"),
    all: db.prepare(`SELECT h.*, pr.price AS last_price FROM haiku_paper_positions h LEFT JOIN prices pr ON pr.mint = h.mint
      ORDER BY (h.status = 'open') DESC, h.opened_at DESC LIMIT 300`),
    open: db.prepare("SELECT * FROM haiku_paper_positions WHERE status = 'open'"),
  };

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  // Masuk posisi setelah Haiku meloloskan koin. Satu koin = satu posisi, sekali seumur hidup.
  function open(d, now = Date.now()) {
    const size = d.verdict === 'kuat' ? cfg.sizeKuatUsd : d.verdict === 'sedang' ? cfg.sizeSedangUsd : 0;
    if (!size || !d.mint || q.has.get(d.mint)) return null;
    const p = q.price.get(d.mint);
    if (!p || !(p.price > 0) || now - p.at > MAX_PRICE_AGE_MS) return null;
    if (q.open.all().length >= cfg.maxOpen) return null;
    return tx(() => {
      const cash = q.account.get().cash;
      if (cash < size) return null; // saldo habis: tidak masuk
      const entry = p.price * (1 + costPct / 100);
      q.setCash.run(cash - size);
      q.insert.run(d.mint, d.symbol || '', d.name || '', d.imageUrl || '', d.pairUrl || '', d.verdict,
        String(d.setup || '').slice(0, 120), String(d.reason || '').slice(0, 600),
        now, entry, p.mcap || 0, size, size / entry, p.price, p.price);
      return d.mint;
    });
  }

  // Dipanggil tiap cek harga: cek aturan keluar
  function onPrice(mint, price, mcap, now = Date.now()) {
    if (!(price > 0)) return null;
    const pos = q.openByMint.get(mint);
    if (!pos) return null;
    q.track.run(price, price, pos.id);
    const pnl = ((price * (1 - costPct / 100)) / pos.entry_price - 1) * 100;
    let reason = '';
    if (pnl >= cfg.takeProfitPct) reason = `🎯 ambil untung (≥ +${cfg.takeProfitPct}%)`;
    else if (pnl <= cfg.stopLossPct) reason = `🛑 potong rugi (≤ ${cfg.stopLossPct}%)`;
    else if (now - pos.opened_at >= cfg.maxHoldMs) reason = `⏰ habis waktu (${cfg.maxHoldMs / 3600e3} jam)`;
    if (!reason) return null;
    return tx(() => {
      const proceeds = pos.tokens * price * (1 - costPct / 100);
      q.close.run(now, price, mcap || 0, proceeds, reason, pos.id);
      q.setCash.run(q.account.get().cash + proceeds);
      return reason;
    });
  }

  function view(r) {
    const last = r.status === 'open' ? (r.last_price ?? r.entry_price) : r.exit_price;
    const value = r.status === 'open' ? r.tokens * last * (1 - costPct / 100) : r.proceeds_usd;
    return {
      ...r,
      value_usd: value,
      pnl_usd: value - r.size_usd,
      pnl_pct: (value / r.size_usd - 1) * 100,
      peak_pct: ((r.peak_price * (1 - costPct / 100)) / r.entry_price - 1) * 100,
    };
  }

  function list() {
    return q.all.all().map(view);
  }

  function summary() {
    const acc = q.account.get();
    const all = list();
    const openPos = all.filter((p) => p.status === 'open');
    const closed = all.filter((p) => p.status === 'closed');
    const holdings = openPos.reduce((a, p) => a + p.value_usd, 0);
    const wins = closed.filter((p) => p.pnl_usd > 0).length;
    return {
      startUsd: acc.start, cashUsd: acc.cash, equityUsd: acc.cash + holdings, pnlUsd: acc.cash + holdings - acc.start,
      open: openPos.length, closed: closed.length, wins, winRate: closed.length ? wins / closed.length : null,
    };
  }

  const openMints = () => q.open.all().map((r) => r.mint);

  return { open, onPrice, list, summary, openMints };
}
