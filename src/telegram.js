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
        await call('sendMessage', { chat_id: m.chat.id, text: '✅ Notifikasi MEME INTELLIGENCE aktif.\nKamu akan menerima pesan saat ada sinyal KUAT.\nKetik /stop untuk berhenti.' }).catch(() => {});
        log('telegram: chat terdaftar', m.chat.id);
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
    const h = m.holders || {};
    const usd = (n) => '$' + (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : Math.round(n || 0));
    const esc = (s) => String(s || '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
    const ageMin = Math.round((Date.now() - m.graduatedAt) / 60000);
    const text = [
      `🟢 <b>SINYAL KUAT</b> · ${esc(m.symbol)}`,
      `${esc(m.name)}`,
      ``,
      `MC ${usd(m.marketCapUsd)} · likuiditas ${usd(m.liquidityUsd)}`,
      `Beli/jual 5m: ${m.buys5m}/${m.sells5m} · rata-rata $${Math.round(m.avgTrade5mUsd || 0)}/trx`,
      `Umur sejak lulus: ${ageMin < 60 ? ageMin + ' menit' : Math.round(ageMin / 60) + ' jam'}`,
      h.top10Pct != null ? `Holder: top 10 ${h.top10Pct}% · dev ${h.devPct ?? '-'}% · bundle ${h.bundleSize} · sumber sama ${h.clusterSize}` : null,
      ``,
      `<a href="https://pump.fun/coin/${m.mint}">pump.fun</a> · <a href="${m.pairUrl || 'https://dexscreener.com/solana/' + m.mint}">chart</a>${siteUrl ? ` · <a href="${siteUrl}">web</a>` : ''}`,
      `Paper trade dulu. Ambil untung +50%, cut loss -30%.`,
    ].filter((x) => x !== null).join('\n');
    const sent = await sendAll(text);
    log(`telegram: sinyal KUAT ${m.symbol} terkirim ke ${sent} chat`);
    return true;
  }

  return { enabled, pollUpdates, notifySignal, chatCount: () => chats().length };
}
