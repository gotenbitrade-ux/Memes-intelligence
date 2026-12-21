// NOTIFIKASI SMART MONEY: kirim Telegram saat wallet pilihan pemilik membeli koin baru.
// Dipanggil tiap beberapa detik. Pesan menunggu data harga dan cek holder sebentar supaya detailnya lengkap,
// tapi tidak menunggu selamanya. Ditandai terkirim hanya kalau Telegram benar-benar menerima.
import { judgeSmartCoin } from './smartcoins.js';

export function createSmartNotifier({ smart, smartCoins, telegram, cfg, isBlocked = () => false, siteUrl = '', log = () => {} }) {
  const n = cfg.smartNotify;
  let busy = false;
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
        const real = buyers.map((b) => ({ ...b, usd: b.amount * snap.priceUsd })).filter((b) => b.usd >= n.minUsd);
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
