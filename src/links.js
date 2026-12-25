// TAUTAN PROJECT: apakah koin punya situs, X, atau media sosial lain? Dipakai Haiku (permintaan pemilik 25 Des 2026):
// koin tanpa satu pun tautan paling tinggi LEMAH, karena pembuatnya terlihat tidak serius.
//
// DexScreener kadang belum memuat tautan koin yang baru lulus, jadi kalau kosong dicek lagi ke data asli koin
// (metadata pump.fun). ada = true | false | null (belum terbaca: TIDAK dihukum).
import { safeGet } from './project-info.js';

// Alat peluncur dan tempat gambar/metadata: bukan tautan milik project
const TOOLS = /(^|\.)(pump\.fun|j7tracker\.(io|com)|rapidlaunch\.io|ipfs\.io|pinata\.cloud|irys\.xyz|arweave\.net|dexscreener\.com|solscan\.io)$/i;
const URL_RE = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|io|fun|xyz|org|net|app|ai|me|gg|dev|site|co|tv|lol|wtf|world|live|online|shop|info|art|club|finance|network|tech|page|link|space)\b(?:\/[^\s"'<>)]*)?/gi;

export function projectLinks(text) {
  return (String(text || '').match(URL_RE) || []).filter((u) => {
    try { return !TOOLS.test(new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname); } catch { return false; }
  });
}

export function createLinkCheck({ rpc, get = safeGet } = {}) {
  return async function check(m) {
    if (m.twitter || m.telegram || m.website) return true;
    try {
      const a = await rpc('getAsset', { id: m.mint }, { heliusOnly: true });
      if (!a?.content) return null;
      if (projectLinks(a.content.metadata?.description).length || projectLinks(a.content.links?.external_url).length) return true;
      if (!a.content.json_uri) return null;
      const j = JSON.parse(await get(a.content.json_uri));
      if (!j || typeof j !== 'object') return null;
      // Isi kolom tautan apa pun (termasuk "@nama") dianggap ada; deskripsi hanya dihitung kalau memuat alamat
      const own = ['twitter', 'x', 'telegram', 'website', 'discord', 'tiktok', 'instagram', 'youtube', 'external_url'].some((k) => {
        const v = typeof j[k] === 'string' ? j[k].trim() : '';
        return v && (projectLinks(v).length > 0 || !/[./]/.test(v));
      });
      return own || projectLinks(j.description).length > 0;
    } catch {
      return null;
    }
  };
}
