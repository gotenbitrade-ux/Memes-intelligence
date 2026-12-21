// CEK PEMBELIAN: token masuk ke wallet karena DIBELI, atau dikirim orang lain?
// Dibaca dari transaksi on-chain: disebut beli hanya kalau di transaksi yang sama wallet itu juga
// mengeluarkan SOL / stablecoin / token lain. Kiriman, airdrop, dan spam tidak mengeluarkan apa-apa.
const WSOL = 'So11111111111111111111111111111111111111112';
const STABLES = { EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC', Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT' };
// Klaim airdrop pun membayar biaya + sewa akun (±0,002 SOL per akun), jadi pengeluaran sekecil itu tidak dihitung
const MIN_SOL_OUT = 0.01;

const amountOf = (b) => Number(b?.uiTokenAmount?.uiAmountString ?? b?.uiTokenAmount?.uiAmount ?? 0) || 0;

// null = token tidak bertambah di transaksi ini; selain itu { buy, paid }
export function readBuy(tx, owner, mint) {
  if (!tx?.meta || tx.meta.err) return null;
  const delta = new Map();
  for (const [list, sign] of [[tx.meta.preTokenBalances, -1], [tx.meta.postTokenBalances, 1]]) {
    for (const b of list || []) if (b.owner === owner) delta.set(b.mint, (delta.get(b.mint) || 0) + sign * amountOf(b));
  }
  if (!((delta.get(mint) || 0) > 0)) return null;
  const keys = (tx.transaction?.message?.accountKeys || []).map((k) => (typeof k === 'string' ? k : k?.pubkey));
  const i = keys.indexOf(owner);
  // SOL biasa + WSOL dihitung bersama (membungkus SOL jadi WSOL bukan pengeluaran)
  const sol = (i >= 0 ? ((tx.meta.postBalances?.[i] || 0) - (tx.meta.preBalances?.[i] || 0)) / 1e9 : 0) + (delta.get(WSOL) || 0);
  if (sol <= -MIN_SOL_OUT) return { buy: true, paid: `${Number((-sol).toPrecision(3))} SOL` };
  for (const [m, d] of delta) {
    if (m === mint || m === WSOL || !(d < 0)) continue;
    if (!STABLES[m]) return { buy: true, paid: 'tukar token lain' };
    if (d <= -1) return { buy: true, paid: `${Math.round(-d)} ${STABLES[m]}` };
  }
  return { buy: false, paid: '' };
}

// { buy: true, paid } | { buy: false } | null (belum bisa dipastikan, coba lagi nanti)
export async function checkBuy(rpc, owner, mint, { limit = 10 } = {}) {
  const accs = await rpc('getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  let sawTransfer = false;
  let unread = false;
  for (const a of accs?.value || []) {
    const sigs = (await rpc('getSignaturesForAddress', [a.pubkey, { limit, commitment: 'confirmed' }])) || [];
    for (const s of sigs) {
      if (s.err) continue;
      const tx = await rpc('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]);
      if (!tx) { unread = true; continue; }
      const r = readBuy(tx, owner, mint);
      if (r?.buy) return r;
      if (r) sawTransfer = true;
    }
  }
  return sawTransfer && !unread ? { buy: false } : null;
}
