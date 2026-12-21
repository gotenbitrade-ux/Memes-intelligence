// NOTIFIKASI SMART MONEY: kirim Telegram saat wallet pilihan pemilik membeli koin baru.
// Dipanggil tiap beberapa detik. Pesan menunggu data harga dan cek holder sebentar supaya detailnya lengkap,
// tapi tidak menunggu selamanya. Ditandai terkirim hanya kalau Telegram benar-benar menerima.
import { judgeSmartCoin } from './smartcoins.js';

export function createSmartNotifier({ smart, smartCoins, telegram, cfg, verifyBuy, isBlocked = () => false, siteUrl = '', log = () => {} }) {
  const n = cfg.smartNotify;
  let busy = false;
  const checked = new Map(); // 'wallet:mint' -> { at, result } supaya transaksi tidak dibaca berulang
  // Hanya pembelian sungguhan. Kiriman dicatat dan dilewati; yang belum bisa dipastikan dicoba lagi 30 detik kemudian.
  async function bought(b, now) {
    const key = `${b.wallet}:${b.mint}`;
    const hit = checked.get(key);
    if (hit && (hit.result?.buy || now - hit.at < 30000)) return hit.result;
    let result = null;
    try {
      result = await verifyBuy(b.wallet, b.mint);
    } catch (e) {
      log('smart cek beli gagal', b.mint.slice(0, 6), e?.message || e);
    }
    if (checked.size > 500) checked.clear();
    checked.set(key, { at: now, result });
    const who = b.username || b.wallet.slice(0, 6);
    if (result) log(`smart cek: ${who} ${b.mint.slice(0, 6)} ${result.buy ? 'BELI ' + result.paid : 'kiriman, tidak dikirim'}`);
    if (result && !result.buy) smart.markTransfer(b.mint, b.wallet, b.amount);
    return result;
  }
  async function run(now = Date.now()) {
    if (busy || !telegram.enabled || !telegram.chatCount()) return 0;
    busy = true;
    let sent = 0;
    try {
      const by = new Map();
      for (const r of smart.pendingNotify(now - n.maxAgeMs)) {
        if (!by.has(r.mint)) by.set(r.mint, []);
        by.get(r.mint).push(r);
      }
      const data = by.size ? smartCoins.rows([...by.keys()]) : new Map();
      for (const [mint, buyers] of by) {
        const waited = now - Math.min(...buyers.map((b) => b.first_seen));
        const { snap = null, holders = null } = data.get(mint) || {};
        // Tanpa harga, nilai belinya tidak bisa dihitung (bisa jadi token kiriman): tunggu sampai ada
        if (!snap?.priceUsd) continue;
        // Token receh / kiriman spam ke wallet terkenal bukan pembelian yang berarti
        const worth = buyers.map((b) => ({ ...b, usd: b.amount * snap.priceUsd })).filter((b) => b.usd >= n.minUsd);
        const real = [];
        for (const b of worth) {
          const r = await bought(b, now);
          if (r?.buy) real.push({ ...b, paid: r.paid });
        }
        if (!real.length) continue;
        const needHolders = snap.dexId === 'pumpswap' && holders?.poolOk === undefined;
        if (needHolders && waited < n.waitHoldersMs) continue;
        const judged = judgeSmartCoin(snap, holders, cfg);
        if (isBlocked(mint)) {
          judged.verdict = 'bahaya';
          judged.bad.push('🚫 sudah dikeluarkan detektor (bot/honeypot)');
        }
        const ok = await telegram.notifySmartBuy({ mint, snap, holders, buyers: real, holdersNow: smart.holdersOf(mint), ...judged }, siteUrl);
        if (!ok) continue;
        smart.markNotified(mint, real.map((b) => b.wallet), now);
        sent++;
      }
    } catch (e) {
      log('smart notif error', e?.message || e);
    } finally {
      busy = false;
    }
    return sent;
  }
  return { run };
}
