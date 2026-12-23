// DATA HALAMAN KANTOR (/api/kantor): merangkum catatan yang SUDAH ADA menjadi laporan tiap ruangan.
// Hanya membaca. Tidak memanggil AI, tidak menulis database, tidak menampilkan angka peluang/skor.
export const BUSY_MS = 10 * 60000; // ada kegiatan dalam 10 menit terakhir = "bekerja"
export const STALE_MS = 5 * 60000; // mesin detektor tidak mencatat apa pun selama ini = "berhenti"
const LOG_MAX = 20;
const TIER = { kuat: 'Kuat', sedang: 'Sedang', lemah: 'Lemah', tolak: 'Tolak' };
const short = (mint) => String(mint || '').slice(0, 6);
const vote = (p) => (p == null ? 'tidak menilai' : p >= 0.5 ? 'beli' : 'tolak');

// signals: store.signalLog() · screened: store.screenedLog() · journal: haiku.journal()
// coins: store.listCoins({ view: 'all' }), daftar yang sama dengan tab "Semua koin lulus" (urut volume 5 menit)
// live: store.listCoins({ view: 'live' }), daftar yang sama dengan tab "Sedang bersinyal"
// preds: mlJury.predictions() · buys: [{ mint, firstSeen, wallets, symbol }] · engineAt: jam denyut mesin
export function officeData({ signals = [], screened = [], journal = [], preds = [], buys = [], coins = [], live = [], engineAt = null, now = Date.now() }) {
  const running = !!engineAt && now - engineAt < STALE_MS;
  const names = new Map();
  for (const r of [...screened, ...preds, ...journal, ...signals]) if (r.symbol) names.set(r.mint, r.symbol);
  const coin = (r) => r.symbol || names.get(r.mint) || short(r.mint);

  const detector = [
    ...signals.map((r) => {
      const ok = !r.is_blocked && r.best_tier !== 'lemah';
      return { mint: r.mint, coin: coin(r), at: r.signal_at, ok, text: r.is_blocked ? 'Ditolak: ditandai bot atau honeypot' : ok ? 'Lolos saringan, dikirim ke semua ruangan' : 'Label akhir Lemah, bukan sinyal' };
    }),
    ...screened.map((r) => ({ mint: r.mint, coin: coin(r), at: r.at, ok: false, text: 'Ditolak: pembagian holder tidak wajar' })),
  ];
  const haiku = journal.map((r) => ({
    mint: r.mint, coin: coin(r), at: r.decided_at, ok: r.verdict === 'kuat' || r.verdict === 'sedang',
    label: TIER[r.verdict] || 'Tolak', text: `${r.again ? 'Penilaian ulang. ' : ''}${r.reason || 'Tanpa alasan tercatat'}`,
  }));
  const juri = preds.map((r) => ({
    mint: r.mint, coin: coin(r), at: r.at, ok: !!r.buy, label: r.ragu ? 'Ragu' : r.buy ? 'Beli' : 'Tolak',
    text: `LightGBM: ${vote(r.p_lgbm)} · Random Forest: ${vote(r.p_rf)} · Regresi logistik: ${vote(r.p_lr)}`,
  }));
  const smart = buys.map((b) => {
    const who = b.wallets.map((w) => w.username || short(w.wallet));
    return { mint: b.mint, coin: coin(b), at: b.firstSeen, ok: true, wallets: who.length, text: `Masuk ke ${who.length} wallet: ${who.slice(0, 4).join(', ')}${who.length > 4 ? ', dan lainnya' : ''}` };
  });

  // Tabel Pantauan: koin yang masih dicek mesin tiap menit
  const watch = coins.map((c) => ({
    mint: c.mint, coin: c.symbol || short(c.mint), born: c.created_at || null, mcap: c.market_cap_usd || null,
    pc5m: c.price_change_5m ?? null, pc1h: c.price_change_1h ?? null,
  }));
  // Monitor: koin yang sedang bersinyal saat ini, dengan label yang sama seperti di halaman utama
  const signal = live.map((c) => ({
    mint: c.mint, coin: c.symbol || short(c.mint), label: TIER[c.tier] || '', ok: c.tier === 'kuat' || c.tier === 'sedang',
    born: c.created_at || null, times: c.live_count || 0,
    mcap: c.market_cap_usd || null, pc5m: c.price_change_5m ?? null, pc1h: c.price_change_1h ?? null,
  }));

  const say = {
    detector: (x) => (x.ok ? `${x.coin} lolos saringan` : `${x.coin} ditolak`),
    haiku: (x) => `${x.coin}: ${x.label}`,
    juri: (x) => `${x.coin}: ${x.label}`,
    smart: (x) => `${x.wallets} wallet masuk ${x.coin}`,
  };
  const room = (key, rows) => {
    const log = rows.filter((r) => r.at && r.at <= now).sort((a, b) => b.at - a.at).slice(0, LOG_MAX);
    const last = log[0] || null;
    const status = !running ? 'berhenti' : last && now - last.at < BUSY_MS ? 'bekerja' : 'santai';
    return { status, message: last ? say[key](last) : 'Belum ada catatan', at: last?.at || null, log };
  };
  return { now, engineAt, running, watch, signal, rooms: { detector: room('detector', detector), haiku: room('haiku', haiku), juri: room('juri', juri), smart: room('smart', smart) } };
}
