// NOTIFIKASI TELEGRAM: kirim pesan saat detektor atau Haiku memberi label SEDANG/KUAT, dan saat smart money membeli.
// Setel TELEGRAM_BOT_TOKEN (dari @BotFather). Lalu kirim /start ke bot itu dari Telegram:
// chat otomatis terdaftar. Opsional: TELEGRAM_CHAT_ID untuk langsung isi chat tujuan.

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';

export function createTelegram(db, { log = () => {}, fetchImpl = fetch, token = TOKEN } = {}) {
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
  const enabled = !!token;
  const chats = () => db.prepare('SELECT chat_id FROM tg_chats').all().map((r) => r.chat_id);

  async function call(method, body) {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(`telegram ${method}: ${j.description || res.status}`);
    return j.result;
  }

  // PEMILIK = TELEGRAM_CHAT_ID pertama, atau chat pertama yang terdaftar. Disimpan supaya tidak berpindah ke orang lain.
  function ownerId() {
    const env = (process.env.TELEGRAM_CHAT_ID || '').split(',').map((x) => x.trim()).filter(Boolean)[0];
    if (env) return env;
    const saved = db.prepare("SELECT v FROM tg_state WHERE k = 'owner'").get()?.v;
    if (saved) return saved;
    const first = db.prepare('SELECT chat_id FROM tg_chats ORDER BY added_at, rowid LIMIT 1').get()?.chat_id;
    if (first) db.prepare("INSERT OR IGNORE INTO tg_state (k, v) VALUES ('owner', ?)").run(first);
    return first || null;
  }
  let handlers = {};
  const setOwnerHandlers = (h) => { handlers = h || {}; };

  // Kirim hanya ke pemilik (opsional dengan tombol). true kalau diterima
  async function sendOwner(text, buttons = []) {
    const id = enabled ? ownerId() : null;
    if (!id || !chats().includes(id)) return false;
    try {
      await call('sendMessage', { chat_id: id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}) });
      return true;
    } catch (e) {
      log('telegram kirim ke pemilik gagal', e.message);
      return false;
    }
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
      updates = await call('getUpdates', { offset, timeout: 0, allowed_updates: ['message', 'callback_query'] });
    } catch (e) {
      log(e.message);
      return;
    }
    for (const u of updates) {
      db.prepare("INSERT INTO tg_state (k, v) VALUES ('offset', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(String(u.update_id + 1));
      const cb = u.callback_query;
      if (cb) {
        // Tombol hanya berlaku dari pemilik
        const isOwner = String(cb.from?.id) === ownerId() && String(cb.message?.chat?.id) === ownerId();
        const reply = isOwner ? handlers.onButton?.(cb.data) : null;
        await call('answerCallbackQuery', { callback_query_id: cb.id, text: reply ? undefined : 'Tombol ini hanya untuk pemilik.' }).catch(() => {});
        if (reply) await call('sendMessage', { chat_id: cb.message.chat.id, text: reply }).catch((e) => log(e.message));
        continue;
      }
      const m = u.message;
      if (!m?.chat?.id) continue;
      const text = (m.text || '').trim();
      if (text.startsWith('/start')) {
        db.prepare('INSERT OR IGNORE INTO tg_chats (chat_id, name, added_at) VALUES (?, ?, ?)').run(String(m.chat.id), m.chat.username || m.chat.first_name || '', Date.now());
        await call('sendMessage', { chat_id: m.chat.id, text: '✅ Notifikasi MEME INTELLIGENCE aktif.\nKamu akan menerima pesan saat detektor atau Haiku memberi label SEDANG/KUAT, atau smart money pilihanmu membeli koin.\nKetik /tes untuk contoh notifikasi, /stop untuk berhenti.' }).catch(() => {});
        log('telegram: chat terdaftar', m.chat.id);
      } else if (text.startsWith('/tes') || text.startsWith('/test')) {
        // Contoh notifikasi KUAT (data contoh, bukan sinyal asli) untuk mengecek tampilan
        const sample = {
          mint: 'CONTOH', symbol: 'TES', name: 'Contoh notifikasi (bukan sinyal asli)', graduatedAt: Date.now() - 85 * 60000,
          marketCapUsd: 97344, liquidityUsd: 20896, buys5m: 435, sells5m: 304, avgTrade5mUsd: 41,
          holders: { top10Pct: 23.3, devPct: 0.4, bundleSize: 1, clusterSize: 1 }, pairUrl: 'https://dexscreener.com/solana',
        };
        const sampleD = { reason: 'Contoh alasan Haiku: beli merata, holder bersih, momentum masih naik.', setup: 'momentum pasca-lulus', redFlags: ['contoh tanda bahaya'], paper: 50 };
        await call('sendMessage', { chat_id: m.chat.id, text: '🧪 TES\n\n' + formatLabel({ ...sample, status: 'candidate', detectorTier: 'kuat', aiVerdict: 'sedang' }, { det: 'kuat', ai: 'sedang', level: 'kuat', d: sampleD }, siteUrlOf()), parse_mode: 'HTML', disable_web_page_preview: true }).catch((e) => log(e.message));
        await call('sendMessage', { chat_id: m.chat.id, text: '🧪 TES\n\n' + formatSmartBuy(SMART_SAMPLE(), siteUrlOf()), parse_mode: 'HTML', disable_web_page_preview: true }).catch((e) => log(e.message));
        log('telegram: pesan tes terkirim', m.chat.id);
      } else if (text.startsWith('/stop')) {
        db.prepare('DELETE FROM tg_chats WHERE chat_id = ?').run(String(m.chat.id));
        await call('sendMessage', { chat_id: m.chat.id, text: 'Notifikasi dihentikan. Kirim /start untuk mengaktifkan lagi.' }).catch(() => {});
      } else if (String(m.chat.id) === ownerId() && String(m.from?.id) === ownerId()) {
        const reply = handlers.onText?.(text);
        if (reply) await call('sendMessage', { chat_id: m.chat.id, text: reply }).catch((e) => log(e.message));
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

  // Pesan label (SEDANG/KUAT). replyIds = {chat_id: message_id} pesan pertama, untuk balasan.
  // Hasil: berapa chat yang menerima + id pesan per chat.
  async function sendLabel(text, replyIds = null) {
    if (!enabled) return { sent: 0, ids: {} };
    let sent = 0;
    const ids = {};
    for (const chat_id of chats()) {
      const body = { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true };
      if (replyIds && replyIds[chat_id]) body.reply_parameters = { message_id: replyIds[chat_id], allow_sending_without_reply: true };
      try {
        const r = await call('sendMessage', body);
        ids[chat_id] = r?.message_id;
        sent++;
      } catch (e) {
        log('telegram kirim gagal', chat_id, e.message);
      }
    }
    return { sent, ids };
  }

  // Smart money membeli koin baru. true hanya kalau ada chat yang menerima
  async function notifySmartBuy(d, siteUrl = '') {
    if (!enabled) return false;
    const sent = await sendAll(formatSmartBuy(d, siteUrl));
    log(`telegram: smart money beli ${d.snap?.symbol || d.mint} terkirim ke ${sent} chat`);
    return sent > 0;
  }

  return { enabled, sendOwner, setOwnerHandlers, ownerId, pollUpdates, notifySignal, notifyHaiku, notifySmartBuy, sendLabel, chatCount: () => chats().length };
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

// ---------- Pesan label SEDANG / KUAT (detektor atau Haiku) ----------
const usdS = (n) => '$' + (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : Math.round(n || 0));
const escS = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const TAG = { kuat: 'KUAT', sedang: 'SEDANG', lemah: 'LEMAH', tolak: 'DITOLAK' };
const tagOf = (t) => (t ? TAG[t] || t.toUpperCase() : 'belum menilai');
const isUp = (t) => t === 'sedang' || t === 'kuat';
const coinLink = (siteUrl, mint) => (siteUrl ? `${siteUrl}/?koin=${encodeURIComponent(mint)}` : '');
const flagsOf = (d) => {
  let f = d?.redFlags ?? d?.red_flags ?? [];
  if (typeof f === 'string') { try { f = JSON.parse(f); } catch { f = []; } }
  return (Array.isArray(f) ? f : []).filter(Boolean).slice(0, 2);
};
function who(det, ai) {
  if (isUp(det) && isUp(ai)) return 'detektor &amp; Haiku';
  return isUp(ai) ? 'Haiku' : 'detektor';
}
function links(m, siteUrl) {
  const web = coinLink(siteUrl, m.mint);
  return `${web ? `🛒 <a href="${escS(web)}">beli di web</a> · ` : ''}<a href="https://pump.fun/coin/${escS(m.mint)}">pump.fun</a> · <a href="${escS(m.pairUrl || 'https://dexscreener.com/solana/' + m.mint)}">chart</a>`;
}

// Pesan pertama untuk satu koin
export function formatLabel(m, { det, ai, level, d = {} }, siteUrl = '') {
  const h = m.holders || {};
  const ageMin = m.graduatedAt ? Math.max(0, Math.round((Date.now() - m.graduatedAt) / 60000)) : null;
  const age = ageMin == null ? null : ageMin < 60 ? ageMin + ' menit' : Math.round(ageMin / 60) + ' jam';
  const flags = flagsOf(d);
  return [
    `${level === 'kuat' ? '🟢' : '🟡'} <b>${tagOf(level)}</b> dari ${who(det, ai)} · ${escS(m.symbol)}`,
    escS(m.name),
    ``,
    `Detektor: <b>${tagOf(det)}</b> · Haiku: <b>${tagOf(ai)}</b>`,
    ai && d.reason ? `💬 ${escS(String(d.reason).slice(0, 220))}` : null,
    ai && flags.length ? `⚠️ ${flags.map(escS).join(' · ')}` : null,
    ``,
    `MC saat sinyal <b>${usdS(m.marketCapUsd)}</b> · likuiditas ${usdS(m.liquidityUsd)}`,
    `Beli/jual 5m ${m.buys5m ?? 0}/${m.sells5m ?? 0}${age ? ` · lulus ${age} lalu` : ''}`,
    h.unchecked ? `⚠️ Holder belum terbaca` : h.top10Pct != null ? `Holder: top 10 ${h.top10Pct}% · dev ${h.devPct ?? '-'}% · bundle ${h.bundleSize ?? '-'}` : null,
    d.paper ? `📒 Haiku masuk paper trade-nya $${d.paper}` : null,
    ``,
    `<code>${escS(m.mint)}</code>`,
    links(m, siteUrl),
  ].filter((x) => x !== null).join('\n');
}

// Label naik dari SEDANG ke KUAT
export function formatLabelUp(m, { det, ai, d = {} }, siteUrl = '') {
  return [
    `⬆️ <b>NAIK KE KUAT</b> · ${escS(m.symbol)}`,
    `Detektor: <b>${tagOf(det)}</b> · Haiku: <b>${tagOf(ai)}</b>`,
    ai === 'kuat' && d.reason ? `💬 ${escS(String(d.reason).slice(0, 200))}` : null,
    `MC sekarang <b>${usdS(m.marketCapUsd)}</b>`,
    d.paper ? `📒 Haiku masuk paper trade-nya $${d.paper}` : null,
    `<code>${escS(m.mint)}</code>`,
    links(m, siteUrl),
  ].filter((x) => x !== null).join('\n');
}

// Haiku menurunkan penilaian setelah pesan terkirim
export function formatLabelDown(m, { det, ai, d = {} }, siteUrl = '') {
  return [
    `⬇️ <b>Haiku: ${tagOf(ai)}</b> · ${escS(m.symbol)}`,
    d.reason ? `💬 ${escS(String(d.reason).slice(0, 200))}` : null,
    `Label sekarang: detektor ${tagOf(det)} · Haiku ${tagOf(ai)} · MC ${usdS(m.marketCapUsd)}`,
    links(m, siteUrl),
  ].filter((x) => x !== null).join('\n');
}
