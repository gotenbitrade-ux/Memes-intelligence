import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createSmart } from '../src/smart.js';
import { createSmartCoins } from '../src/smartcoins.js';
import { createSmartNotifier } from '../src/smart-notify.js';
import { formatSmartBuy } from '../src/telegram.js';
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
  const notifier = createSmartNotifier({ smart, smartCoins, telegram, cfg: config });
  const scan = () => smart.scan([], { gapMs: 0 });
  await scan(); // isi lama wallet
  return { smart, smartCoins, wallets, msgs, telegram, notifier, scan };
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
  console.log(t);
});
