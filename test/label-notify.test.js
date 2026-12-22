import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createLabelNotifier } from '../src/label-notify.js';
import { formatLabel, formatLabelUp, formatLabelDown } from '../src/telegram.js';

const MINT = 'AxB3wkY8JXUThQYvyT94sAjXY7e7LiTfkXmoZrTZpump';
const coin = (o = {}) => ({
  mint: MINT, symbol: 'PIPE', name: 'Pipe <b>', status: 'candidate', detectorTier: 'sedang', aiVerdict: null,
  signalAt: Date.now(), graduatedAt: Date.now() - 30 * 60000, marketCapUsd: 71313, liquidityUsd: 21000, buys5m: 265, sells5m: 120,
  holders: { top10Pct: 18.2, devPct: 1, bundleSize: 1 }, pairUrl: 'https://dexscreener.com/solana/x', ...o,
});

function setup(opts = {}) {
  const db = new DatabaseSync(':memory:');
  const sent = [];
  const telegram = {
    enabled: true, up: true, chatCount: () => 1,
    async sendLabel(text, replyIds = null) {
      if (!this.up) return { sent: 0, ids: {} };
      sent.push({ text, replyIds });
      return { sent: 1, ids: { 111: sent.length } };
    },
  };
  const decisions = {};
  const haiku = { lastDecision: (m) => decisions[m] || null };
  const n = createLabelNotifier({ db, telegram, haiku, haikuEnabled: true, siteUrl: 'https://memesdetection.shop', bootAt: Date.now() - 3600e3, ...opts });
  return { db, sent, telegram, decisions, n };
}

test('detektor SEDANG menunggu Haiku, lalu satu pesan berisi keduanya', async () => {
  const x = setup();
  const t0 = Date.now();
  assert.equal(await x.n.check(coin(), null, t0), 'waiting');
  assert.equal(x.sent.length, 0);
  // Haiku menilai SEDANG beberapa detik kemudian
  assert.equal(await x.n.check(coin({ aiVerdict: 'sedang' }), { reason: 'momentum bersih', paper: 50 }, t0 + 5000), 'sent');
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0].text, /SEDANG<\/b> dari detektor &amp; Haiku/);
  assert.match(x.sent[0].text, /Detektor: <b>SEDANG<\/b> · Haiku: <b>SEDANG<\/b>/);
  assert.match(x.sent[0].text, /momentum bersih/);
  assert.match(x.sent[0].text, /paper trade-nya \$50/);
  assert.match(x.sent[0].text, new RegExp(MINT));
  assert.match(x.sent[0].text, /\?koin=AxB3/);
  assert.match(x.sent[0].text, /Pipe &lt;b&gt;/);
  // cek berikutnya: tidak dobel
  assert.equal(await x.n.check(coin({ aiVerdict: 'sedang' }), null, t0 + 60000), null);
  assert.equal(x.sent.length, 1);
});

test('Haiku tidak menjawab: pesan detektor tetap terkirim setelah batas tunggu', async () => {
  const x = setup();
  const t0 = Date.now();
  await x.n.check(coin(), null, t0);
  assert.equal(await x.n.check(coin(), null, t0 + 60000), 'waiting');
  assert.equal(await x.n.check(coin(), null, t0 + 91000), 'sent');
  assert.match(x.sent[0].text, /SEDANG<\/b> dari detektor/);
  assert.match(x.sent[0].text, /Haiku: <b>belum menilai<\/b>/);
});

test('Haiku SEDANG pada koin LEMAH versi detektor tetap dikirim (detektor ATAU Haiku)', async () => {
  const x = setup();
  assert.equal(await x.n.check(coin({ detectorTier: 'lemah' })), null);
  assert.equal(await x.n.check(coin({ detectorTier: 'lemah', aiVerdict: 'sedang' }), { reason: 'ok' }), 'sent');
  assert.match(x.sent[0].text, /dari Haiku/);
  assert.match(x.sent[0].text, /Detektor: <b>LEMAH<\/b>/);
});

test('LEMAH / TOLAK dari keduanya tidak dikirim', async () => {
  const x = setup();
  assert.equal(await x.n.check(coin({ detectorTier: 'lemah', aiVerdict: 'tolak' })), null);
  assert.equal(await x.n.check(coin({ status: 'watching', detectorTier: null, aiVerdict: 'lemah' })), null);
  assert.equal(x.sent.length, 0);
});

test('naik SEDANG -> KUAT: satu pesan baru membalas pesan pertama, sekali saja', async () => {
  const x = setup();
  await x.n.check(coin({ aiVerdict: 'sedang' }), { reason: 'a' });
  assert.equal(await x.n.check(coin({ aiVerdict: 'sedang', detectorTier: 'kuat', marketCapUsd: 99000 })), 'up');
  assert.equal(x.sent.length, 2);
  assert.match(x.sent[1].text, /NAIK KE KUAT/);
  assert.match(x.sent[1].text, /\$99\.0K/);
  assert.deepEqual(x.sent[1].replyIds, { 111: 1 });
  // detektor turun lalu naik lagi: tidak dikirim ulang
  await x.n.check(coin({ aiVerdict: 'sedang', detectorTier: 'sedang' }));
  assert.equal(await x.n.check(coin({ aiVerdict: 'sedang', detectorTier: 'kuat' })), null);
  assert.equal(x.sent.length, 2);
});

test('Haiku menurunkan setelah pesan terkirim: pesan susulan singkat', async () => {
  const x = setup();
  const t0 = Date.now();
  await x.n.check(coin(), null, t0);
  await x.n.check(coin(), null, t0 + 91000); // terkirim dari detektor saja
  x.decisions[MINT] = { verdict: 'tolak', reason: 'pola bot' };
  assert.equal(await x.n.check(coin({ aiVerdict: 'tolak' }), { reason: 'pola bot' }, t0 + 100000), 'down');
  assert.match(x.sent[1].text, /Haiku: DITOLAK/);
  assert.match(x.sent[1].text, /pola bot/);
  assert.deepEqual(x.sent[1].replyIds, { 111: 1 });
  // penilaian ulang Haiku SEDANG -> LEMAH juga dapat susulan
  const y = setup();
  await y.n.check(coin({ aiVerdict: 'sedang' }));
  assert.equal(await y.n.check(coin({ aiVerdict: 'lemah' }), { reason: 'ditahan' }), 'down');
  // Haiku setuju (naik dari belum menilai ke SEDANG): dicatat, tanpa pesan
  const z = setup();
  await z.n.check(coin(), null, t0);
  await z.n.check(coin(), null, t0 + 91000);
  assert.equal(await z.n.check(coin({ aiVerdict: 'sedang' }), null, t0 + 95000), 'noted');
  assert.equal(z.sent.length, 1);
});

test('restart / pemasangan pertama: sinyal lama dicatat diam-diam, tidak banjir pesan', async () => {
  const bootAt = Date.now();
  const x = setup({ bootAt });
  assert.equal(await x.n.check(coin({ signalAt: bootAt - 3 * 3600e3, aiVerdict: 'sedang' })), 'silent');
  assert.equal(x.sent.length, 0);
  // koin lain yang sinyalnya baru setelah nyala: dikirim
  const other = 'BRCgfoHZxkqcayiL9BBCmPZp7sGCYRWJMBg5xKehpump';
  assert.equal(await x.n.check(coin({ mint: other, signalAt: bootAt + 1000, aiVerdict: 'kuat', detectorTier: 'kuat' })), 'sent');
  assert.match(x.sent[0].text, /🟢 <b>KUAT<\/b> dari detektor &amp; Haiku/);
  // koin lama yang tercatat diam-diam lalu naik ke KUAT: dikirim sebagai naik
  assert.equal(await x.n.check(coin({ signalAt: bootAt - 3 * 3600e3, aiVerdict: 'kuat', detectorTier: 'kuat' })), 'up');
});

test('restart biasa: koin yang baru bersinyal sebelum restart (< 10 menit) tetap dikirim', async () => {
  const db = new DatabaseSync(':memory:');
  const tg = { enabled: true, chatCount: () => 1, sent: [], async sendLabel(t) { this.sent.push(t); return { sent: 1, ids: { 1: 1 } }; } };
  createLabelNotifier({ db, telegram: tg }); // tabel sudah ada (bukan pemasangan pertama)
  const bootAt = Date.now();
  const n = createLabelNotifier({ db, telegram: tg, haikuEnabled: true, bootAt });
  assert.equal(await n.check(coin({ signalAt: bootAt - 2 * 60000, aiVerdict: 'sedang' })), 'sent');
  assert.equal(await n.check(coin({ mint: 'Gav85iNzhYZgdsxMWBrk4ttYSwVwwfJHob7unGE6pump', signalAt: bootAt - 30 * 60000, aiVerdict: 'sedang' })), 'silent');
});

test('Telegram gagal: dicoba lagi di cek berikutnya', async () => {
  const x = setup();
  x.telegram.up = false;
  assert.equal(await x.n.check(coin({ aiVerdict: 'sedang' })), 'failed');
  x.telegram.up = true;
  assert.equal(await x.n.check(coin({ aiVerdict: 'sedang' })), 'sent');
});

test('format pesan: holder belum terbaca, tautan tanpa SITE_URL', () => {
  const t = formatLabel(coin({ holders: { unchecked: true } }), { det: 'sedang', ai: null, level: 'sedang' }, '');
  assert.match(t, /Holder belum terbaca/);
  assert.doesNotMatch(t, /beli di web/);
  assert.match(formatLabelUp(coin(), { det: 'kuat', ai: 'kuat', d: { reason: 'r' } }, 'https://a'), /beli di web/);
  assert.match(formatLabelDown(coin(), { det: 'sedang', ai: 'lemah', d: {} }, ''), /Haiku: LEMAH/);
});
