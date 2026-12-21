import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createSmart } from '../src/smart.js';
import { createSmartCoins } from '../src/smartcoins.js';
import { createSmartNotifier } from '../src/smart-notify.js';
import { formatSmartBuy } from '../src/telegram.js';
import { checkBuy, readBuy } from '../src/buy-check.js';
import { config } from '../src/config.js';

const A = 'GooabfPAN3qF6RTiz72xfCxDLJ3xPfcu1MwTzg4gViC4';
const B = 'BooabfPAN3qF6RTiz72xfCxDLJ3xPfcu1MwTzg4gViC4';
const snap = (o = {}) => ({ name: 'Koin <b>', symbol: 'KOIN', dexId: 'pumpfun', priceUsd: 0.001, marketCapUsd: 50000, liquidityUsd: 16000, volume1hUsd: 9000, buys5m: 10, sells5m: 5, priceChange5m: 3, priceChange1h: 10, pairUrl: 'https://dexscreener.com/solana/x', ...o });

async function setup() {
  const db = new DatabaseSync(':memory:');
  const smart = createSmart(db);
  const smartCoins = createSmartCoins(db);
  const wallets = { [A]: [['LAMApump', 1e6]], [B]: [] };
  globalThis.fetch = async (_u, o) => {
    const [owner, { programId }] = JSON.parse(o.body).params;
    const list = programId.startsWith('Tokenz') ? wallets[owner] : [];
    return { ok: true, status: 200, json: async () => ({ result: { value: list.map(([mint, a]) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmount: a } } } } } })) } }) };
  };
  smart.add(A, 'rodotfun');
  smart.add(B, 'dior');
  smart.setNotify(A, true);
  smart.setNotify(B, true);
  const msgs = [];
  const telegram = { enabled: true, up: true, chatCount: () => 1, async notifySmartBuy(d) { if (!this.up) return false; msgs.push(d); return true; } };
  const verify = { fn: () => ({ buy: true, paid: '1 SOL' }) };
  const notifier = createSmartNotifier({ smart, smartCoins, telegram, cfg: config, verifyBuy: async (w, m) => verify.fn(w, m) });
  const scan = () => smart.scan([], { gapMs: 0 });
  await scan(); // isi lama wallet
  return { smart, smartCoins, wallets, msgs, telegram, notifier, scan, verify };
}

test('isi lama wallet tidak dikirim; pembelian baru dikirim sekali', async () => {
  const x = await setup();
  x.smartCoins.saveSnap('LAMApump', snap());
  await x.notifier.run();
  assert.equal(x.msgs.length, 0);
  x.wallets[A].push(['BARUpump', 1e5]);
  await x.scan();
  await x.notifier.run();
  assert.equal(x.msgs.length, 0, 'tunggu data harga dulu');
  x.smartCoins.saveSnap('BARUpump', snap());
  await x.notifier.run();
  await x.scan();
  await x.notifier.run();
  assert.equal(x.msgs.length, 1);
  assert.equal(Math.round(x.msgs[0].buyers[0].usd), 100);
});

test('dua wallet digabung; wallet yang dimatikan dan token receh dilewati', async () => {
  const x = await setup();
  x.wallets[A].push(['BARUpump', 1e5], ['SPAMpump', 10]);
  x.wallets[B].push(['BARUpump', 2e5]);
  x.smartCoins.saveSnap('BARUpump', snap());
  x.smartCoins.saveSnap('SPAMpump', snap());
  await x.scan();
  await x.notifier.run();
  assert.equal(x.msgs.length, 1);
  assert.equal(x.msgs[0].buyers.length, 2);
  assert.equal(x.smart.setNotify(A, false), true);
  x.wallets[A].push(['LAINpump', 1e6]);
  x.smartCoins.saveSnap('LAINpump', snap());
  await x.scan();
  await x.notifier.run();
  assert.equal(x.msgs.length, 1);
});

test('koin lulus menunggu cek holder sebentar; Telegram gagal = dicoba lagi', async () => {
  const x = await setup();
  x.wallets[A].push(['BARUpump', 1e5]);
  x.smartCoins.saveSnap('BARUpump', snap({ dexId: 'pumpswap' }));
  await x.scan();
  await x.notifier.run();
  assert.equal(x.msgs.length, 0);
  const later = Date.now() + config.smartNotify.waitHoldersMs + 1000;
  x.telegram.up = false;
  await x.notifier.run(later);
  x.telegram.up = true;
  await x.notifier.run(later);
  assert.equal(x.msgs.length, 1);
  assert.ok(x.msgs[0].warn.includes('holder belum dicek'));
});

test('bawaan mati: wallet yang tidak dipilih tidak mengirim apa pun', async () => {
  const x = await setup();
  x.smart.remove(B);
  x.smart.add(B, 'dior'); // ditambahkan ulang = belum dipilih
  await x.scan();
  x.wallets[B].push(['BARUpump', 1e5]);
  x.smartCoins.saveSnap('BARUpump', snap());
  await x.scan();
  await x.notifier.run();
  assert.equal(x.msgs.length, 0);
  // Dinyalakan belakangan: pembelian sebelum dinyalakan tidak ikut terkirim
  await new Promise((r) => setTimeout(r, 5));
  x.smart.setNotify(B, true);
  await x.notifier.run();
  assert.equal(x.msgs.length, 0);
});

test('pembelian basi tidak dikirim', async () => {
  const x = await setup();
  x.wallets[A].push(['BARUpump', 1e5]);
  x.smartCoins.saveSnap('BARUpump', snap());
  await x.scan();
  await x.notifier.run(Date.now() + config.smartNotify.maxAgeMs + 1000);
  assert.equal(x.msgs.length, 0);
});

test('isi pesan lengkap dan teks koin di-escape', () => {
  const t = formatSmartBuy({ mint: 'BARUpump', snap: snap(), holders: null, buyers: [{ wallet: A, username: 'rodotfun', usd: 850 }], holdersNow: [{ wallet: B, username: 'dior' }], verdict: 'waspada', warn: ['MC masih kecil (< $45K)'], bad: [] }, 'https://web');
  for (const s of ['rodotfun', '±$850', 'dior', 'WASPADA', 'MC $50.0K', 'bonding curve', '&lt; $45K', 'Koin &lt;b&gt;', '<code>BARUpump</code>']) assert.ok(t.includes(s), s);
});

const WS = 'So11111111111111111111111111111111111111112';
const tb = (mint, owner, n) => ({ mint, owner, uiTokenAmount: { uiAmountString: String(n) } });
const tx = ({ sol = 0, pre = [], post = [], err = null }) => ({
  transaction: { message: { accountKeys: [{ pubkey: B }, { pubkey: A }] } },
  meta: { err, preBalances: [9e9, 5e9], postBalances: [9e9, 5e9 + sol * 1e9], preTokenBalances: pre, postTokenBalances: post },
});

test('readBuy: beli vs kiriman', () => {
  const got = [tb('Xpump', A, 100)];
  assert.deepEqual(readBuy(tx({ sol: -1.5, post: got }), A, 'Xpump'), { buy: true, paid: '1.5 SOL' });
  assert.equal(readBuy(tx({ post: got }), A, 'Xpump').buy, false, 'dikirim orang');
  assert.equal(readBuy(tx({ sol: -0.0021, post: got }), A, 'Xpump').buy, false, 'klaim airdrop: hanya biaya + sewa akun');
  assert.equal(readBuy(tx({ pre: [tb(WS, A, 2)], post: [...got, tb(WS, A, 0)] }), A, 'Xpump').paid, '2 SOL');
  assert.equal(readBuy(tx({ sol: -2, post: [...got, tb(WS, A, 2)] }), A, 'Xpump').buy, false, 'membungkus SOL bukan bayar');
  assert.equal(readBuy(tx({ pre: [tb('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', A, 300)], post: [...got, tb('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', A, 50)] }), A, 'Xpump').paid, '250 USDC');
  assert.equal(readBuy(tx({ sol: 1, pre: [tb('Xpump', A, 100)] }), A, 'Xpump'), null, 'jual');
  assert.equal(readBuy(tx({ sol: -1, post: got, err: {} }), A, 'Xpump'), null, 'transaksi gagal');
});

test('checkBuy: beli di antara beberapa transaksi; kiriman saja; belum terbaca', async () => {
  const mk = (txs) => async (m, p) => m === 'getTokenAccountsByOwner' ? { value: [{ pubkey: 'ATA' }] }
    : m === 'getSignaturesForAddress' ? txs.map((_, i) => ({ signature: String(i), err: null })) : txs[p[0]];
  const kirim = tx({ post: [tb('Xpump', A, 100)] });
  const beli = tx({ sol: -1, pre: [tb('Xpump', A, 100)], post: [tb('Xpump', A, 200)] });
  assert.equal((await checkBuy(mk([kirim, beli]), A, 'Xpump')).buy, true);
  assert.equal((await checkBuy(mk([kirim]), A, 'Xpump')).buy, false);
  assert.equal(await checkBuy(mk([kirim, null]), A, 'Xpump'), null);
});

test('kiriman tidak dikirim ke Telegram; beli sungguhan setelahnya tetap dikirim; gagal cek = dicoba lagi', async () => {
  const x = await setup();
  let calls = 0;
  x.verify.fn = () => { calls++; return { buy: false }; };
  x.wallets[A].push(['BARUpump', 1e5]);
  x.smartCoins.saveSnap('BARUpump', snap());
  await x.scan();
  const t = Date.now();
  await x.notifier.run(t);
  await x.notifier.run(t + 60000);
  assert.equal(x.msgs.length, 0);
  assert.equal(calls, 1, 'kiriman yang sama tidak dibaca ulang');
  x.wallets[A][1][1] = 2e5; // jumlahnya bertambah
  await x.scan();
  x.verify.fn = () => { throw new Error('RPC sibuk'); };
  await x.notifier.run(t + 120000);
  assert.equal(x.msgs.length, 0);
  x.verify.fn = () => ({ buy: true, paid: '2 SOL' });
  await x.notifier.run(t + 180000);
  assert.equal(x.msgs.length, 1);
  assert.equal(x.msgs[0].buyers[0].paid, '2 SOL');
});
