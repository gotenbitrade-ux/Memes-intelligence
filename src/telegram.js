// NOTIFIKASI TELEGRAM: kirim pesan saat ada sinyal KUAT.
// Setel TELEGRAM_BOT_TOKEN (dari @BotFather). Lalu kirim /start ke bot itu dari Telegram:
// chat otomatis terdaftar. Opsional: TELEGRAM_CHAT_ID untuk langsung isi chat tujuan.

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const API = (m) => `https://api.telegram.org/bot${TOKEN}/${m}`;

export function createTelegram(db, { log = () => {}, fetchImpl = fetch } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tg_chats (chat_id TEXT PRIMARY KEY, name TEXT, added_at INTEGER);
    CREATE TABLE IF NOT EXISTS tg_sent (mint TEXT PRIMARY KEY, at INTEGER);
    CREATE TABLE IF NOT EXISTS tg_state (k TEXT PRIMARY KEY, v TEXT);
  `);
  if (process.env.TELEGRAM_CHAT_ID) {
    for (const id of process.env.TELEGRAM_CHAT_ID.split(',').map((x) => x.trim()).filter(Boolean)) {
      db.prepare('INSERT OR IGNORE INTO tg_chats (chat_id, name, added_at) VALUES (?, ?, ?)').run(id, 'env', Date.now());
    }
  }
  const enabled = !!TOKEN;
  const chats = () => db.prepare('SELECT chat_id FROM tg_chats').all().map((r) => r.chat_id);

  async function call(method, body) {
    const res = await fetchImpl(API(method), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(`telegram ${method}: ${j.description || res.status}`);
    return j.result;
  }

  async function sendAll(text) {
    let sent = 0;
    for (const chat_id of chats()) {
      try {
        await call('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true });
        sent++;
      } catch (e) {
        log('telegram kirim gagal', chat_id, e.message);
      }
    }
    return sent;
  }

  // Ambil pesan masuk: siapa pun yang kirim /start ke bot didaftarkan
  async function pollUpdates() {
    if (!enabled) return;
    const offset = Number(db.prepare("SELECT v FROM tg_state WHERE k = 'offset'").get()?.v || 0);
    let updates = [];
    try {
      updates = await call('getUpdates', { offset, timeout: 0, allowed_updates: ['message'] });
    } catch (e) {
      log(e.message);
      return;
    }
    for (const u of updates) {
      db.prepare("INSERT INTO tg_state (k, v) VALUES ('offset', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(String(u.update_id + 1));
      const m = u.message;
      if (!m?.chat?.id) continue;
      const text = (m.text || '').trim();
      if (text.startsWith('/start')) {
        db.prepare('INSERT OR IGNORE INTO tg_chats (chat_id, name, added_at) VALUES (?, ?, ?)').run(String(m.chat.id), m.chat.username || m.chat.first_name || '', Date.now());
        await call('sendMessage', { chat_id: m.chat.id, text: '✅ Notifikasi MEME INTELLIGENCE aktif.\nKamu akan menerima pesan saat ada sinyal KUAT atau smart money pilihanmu membeli koin.\nKetik /tes untuk contoh notifikasi, /stop untuk berhenti.' }).catch(() => {});
        log('telegram: chat terdaftar', m.chat.id);
      } else if (text.startsWith('/tes') || text.startsWith('/test')) {
        // Contoh notifikasi KUAT (data contoh, bukan sinyal asli) untuk mengecek tampilan
        const sample = {
          mint: 'CONTOH', symbol: 'TES', name: 'Contoh notifikasi (bukan sinyal asli)', graduatedAt: Date.now() - 85 * 60000,
          marketCapUsd: 97344, liquidityUsd: 20896, buys5m: 435, sells5m: 304, avgTrade5mUsd: 41,
          holders: { top10Pct: 23.3, devPct: 0.4, bundleSize: 1, clusterSize: 1 }, pairUrl: 'https://dexscreener.com/solana',
        };
        await call('sendMessage', { chat_id: m.chat.id, text: '🧪 TES\n\n' + formatSignal(sample, siteUrlOf()), parse_mode: 'HTML', disable_web_page_preview: true }).catch((e) => log(e.message));
        await call('sendMessage', { chat_id: m.chat.id, text: '🧪 TES\n\n' + formatSmartBuy(SMART_SAMPLE(), siteUrlOf()), parse_mode: 'HTML', disable_web_page_preview: true }).catch((e) => log(e.message));
        log('telegram: pesan tes terkirim', m.chat.id);
      } else if (text.startsWith('/stop')) {
        db.prepare('DELETE FROM tg_chats WHERE chat_id = ?').run(String(m.chat.id));
        await call('sendMessage', { chat_id: m.chat.id, text: 'Notifikasi dihentikan. Kirim /start untuk mengaktifkan lagi.' }).catch(() => {});
      }
    }
  }

  // Kirim sinyal KUAT, sekali per koin
  async function notifySignal(m, siteUrl = '') {
    if (!enabled) return false;
    if (db.prepare('SELECT 1 FROM tg_sent WHERE mint = ?').get(m.mint)) return false;
    db.prepare('INSERT OR IGNORE INTO tg_sent (mint, at) VALUES (?, ?)').run(m.mint, Date.now());
    const text = formatSignal(m, siteUrl);
    const sent = await sendAll(text);
    log(`telegram: sinyal KUAT ${m.symbol} terkirim ke ${sent} chat`);
    return true;
  }

  // Kirim penilaian KUAT dari juri AI Haiku, sekali per koin (terpisah dari sinyal KUAT detektor)
  async function notifyHaiku(m, d, siteUrl = '') {
    if (!enabled) return false;
    const key = 'haiku:' + m.mint;
    if (db.prepare('SELECT 1 FROM tg_sent WHERE mint = ?').get(key)) return false;
    db.prepare('INSERT OR IGNORE INTO tg_sent (mint, at) VALUES (?, ?)').run(key, Date.now());
    const sent = await sendAll(formatHaiku(m, d, siteUrl));
    log(`telegram: Haiku KUAT ${m.symbol} terkirim ke ${sent} chat`);
    return true;
  }

  // Smart money membeli koin baru. true hanya kalau ada chat yang menerima
  async function notifySmartBuy(d, siteUrl = '') {
    if (!enabled) return false;
    const sent = await sendAll(formatSmartBuy(d, siteUrl));
    log(`telegram: smart money beli ${d.snap?.symbol || d.mint} terkirim ke ${sent} chat`);
    return sent > 0;
  }

  return { enabled, pollUpdates, notifySignal, notifyHaiku, notifySmartBuy, chatCount: () => chats().length };
}

const siteUrlOf = () => process.env.SITE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : '');

// Isi pesan sinyal KUAT
export function formatSignal(m, siteUrl = '') {
  const h = m.holders || {};
  const usd = (n) => '$' + (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : Math.round(n || 0));
  const esc = (s) => String(s || '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const ageMin = Math.round((Date.now() - m.graduatedAt) / 60000);
  return [
    `🟢 <b>SINYAL KUAT</b> · ${esc(m.symbol)}`,
    `${esc(m.name)}`,
    ``,
    `MC ${usd(m.marketCapUsd)} · likuiditas ${usd(m.liquidityUsd)}`,
    `Beli/jual 5m: ${m.buys5m}/${m.sells5m} · rata-rata $${Math.round(m.avgTrade5mUsd || 0)}/trx`,
    `Umur sejak lulus: ${ageMin < 60 ? ageMin + ' menit' : Math.round(ageMin / 60) + ' jam'}`,
    m.aiVerdict === 'kuat' ? `✅ Pool resmi pump.fun · disetujui Haiku` : null,
    h.top10Pct != null ? `Holder: top 10 ${h.top10Pct}% · dev ${h.devPct ?? '-'}% · bundle ${h.bundleSize} · sumber sama ${h.clusterSize}` : null,
    ``,
    `<a href="https://pump.fun/coin/${m.mint}">pump.fun</a> · <a href="${m.pairUrl || 'https://dexscreener.com/solana/' + m.mint}">chart</a>${siteUrl ? ` · <a href="${siteUrl}">web</a>` : ''}`,
    `Paper trade dulu. Ambil untung +50%, cut loss -30%.`,
  ].filter((x) => x !== null).join('\n');
}

// Isi pesan penilaian KUAT dari Haiku
export function formatHaiku(m, d, siteUrl = '') {
  const usd = (n) => '$' + (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : Math.round(n || 0));
  const esc = (s) => String(s || '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const flags = (d.redFlags || []).filter(Boolean);
  return [
    `🤖 <b>HAIKU: KUAT</b> · ${esc(m.symbol)}`,
    `${esc(m.name)}`,
    ``,
    d.setup ? `🏷️ ${esc(d.setup)}` : null,
    `💬 ${esc(d.reason)}`,
    flags.length ? `⚠️ ${flags.map(esc).join(' · ')}` : null,
    d.invalidation ? `❌ Salah kalau: ${esc(d.invalidation)}` : null,
    ``,
    `MC ${usd(m.marketCapUsd)} · likuiditas ${usd(m.liquidityUsd)} · label detektor ${esc((m.detectorTier || m.tier || '-').toUpperCase())}`,
    d.paper ? `📒 Haiku masuk paper trade $${d.paper}` : null,
    ``,
    `<a href="https://pump.fun/coin/${m.mint}">pump.fun</a> · <a href="${m.pairUrl || 'https://dexscreener.com/solana/' + m.mint}">chart</a>${siteUrl ? ` · <a href="${siteUrl}/belajar">jurnal Haiku</a>` : ''}`,
  ].filter((x) => x !== null).join('\n');
}

// Contoh untuk /tes (bukan pembelian asli)
const SMART_SAMPLE = () => ({
  mint: 'CONTOH', verdict: 'lolos', tier: 'sedang', bad: [], warn: [],
  buyers: [{ wallet: 'CONTOH', username: 'Contoh wallet', usd: 850, paid: '6.2 SOL', first_seen: Date.now() - 60000 }], holdersNow: [],
  snap: { symbol: 'TES', name: 'Contoh notifikasi (bukan pembelian asli)', dexId: 'pumpswap', pairCreatedAt: Date.now() - 95 * 60000, marketCapUsd: 97344, liquidityUsd: 20896, volume1hUsd: 54000, buys5m: 120, sells5m: 85, priceChange5m: 4, priceChange1h: 22, priceUsd: 0.0000973, pairUrl: 'https://dexscreener.com/solana' },
  holders: { poolOk: true, top10Pct: 18.2, devPct: 0, bundleSize: 1, clusterSize: 1 },
});

// Isi pesan: smart money membeli koin
export function formatSmartBuy({ mint, snap: s, holders: h, buyers, holdersNow = [], verdict, tier, bad = [], warn = [] }, siteUrl = '') {
  const usd = (n) => '$' + (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : Math.round(n || 0));
  const esc = (x) => String(x || '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const pct = (n) => (n == null ? '-' : (n > 0 ? '+' : '') + Math.round(n) + '%');
  const who = (w) => esc(w.username || w.wallet.slice(0, 4) + '…' + w.wallet.slice(-4));
  const graduated = s.dexId === 'pumpswap';
  const ageMin = s.pairCreatedAt ? Math.max(0, Math.round((Date.now() - s.pairCreatedAt) / 60000)) : null;
  const age = ageMin == null ? '' : ' · ' + (ageMin < 60 ? ageMin + ' menit' : ageMin < 2880 ? Math.round(ageMin / 60) + ' jam' : Math.round(ageMin / 1440) + ' hari');
  const verdictText = { lolos: `🟢 LOLOS saringan${tier ? ' · ' + tier.toUpperCase() : ''}`, waspada: '🟡 WASPADA', bahaya: '🔴 BAHAYA' }[verdict] || '⚪ Belum dinilai';
  const others = holdersNow.filter((x) => !buyers.some((b) => b.wallet === x.wallet));
  return [
    `🧠 <b>SMART MONEY BELI</b> · ${esc(s.symbol)}`,
    esc(s.name),
    ``,
    ...buyers.map((b) => `👤 <a href="https://pump.fun/profile/${b.wallet}">${who(b)}</a>${b.paid ? ` beli ${esc(b.paid)} ·` : ''} pegang ±${usd(b.usd)}`),
    others.length ? `👥 Sudah pegang juga: ${others.map(who).join(', ')}` : null,
    ``,
    `<b>${verdictText}</b>`,
    ...[...bad, ...warn].slice(0, 4).map((x) => `• ${esc(x)}`),
    ``,
    `MC ${usd(s.marketCapUsd)} · likuiditas ${usd(s.liquidityUsd)} · volume 1j ${usd(s.volume1hUsd)}`,
    `Harga 5m ${pct(s.priceChange5m)} · 1j ${pct(s.priceChange1h)} · beli/jual 5m ${s.buys5m}/${s.sells5m}`,
    graduated ? `🎓 Sudah lulus${age}` : `⏳ Masih di bonding curve${age}`,
    h && !h.unchecked && h.top10Pct != null ? `Holder: top 10 ${h.top10Pct}% · dev ${h.devPct ?? '-'}% · bundle ${h.bundleSize} · sumber sama ${h.clusterSize}` : null,
    ``,
    `<code>${esc(mint)}</code>`,
    `<a href="https://pump.fun/coin/${mint}">pump.fun</a> · <a href="${esc(s.pairUrl || 'https://dexscreener.com/solana/' + mint)}">chart</a>${siteUrl ? ` · <a href="${siteUrl}">web</a>` : ''}`,
  ].filter((x) => x !== null).join('\n');
}
