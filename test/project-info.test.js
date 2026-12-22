import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { attachInfo, createProjectInfo, gather, htmlText, publicIp, safeGet, xLink } from '../src/project-info.js';
import { createHaikuStore } from '../src/haiku-store.js';
import { createJudge } from '../src/haiku.js';
import { config } from '../src/config.js';

test('alamat jaringan dalam ditolak', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.0.1', '172.20.0.1', '100.64.0.1', '::1', 'fd12::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::', '2001:0:1::', '0.0.0.0']) assert.equal(publicIp(ip), false, ip);
  for (const ip of ['1.1.1.1', '2606:4700::1111', '2001:4860:4860::8888']) assert.equal(publicIp(ip), true, ip);
  for (const u of ['http://example.com', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://a:b@example.com', 'https://example.com:8080', 'file:///etc/passwd', 'x']) await assert.rejects(safeGet(u), undefined, u);
});

test('tautan X & teks halaman', () => {
  assert.equal(xLink('https://x.com/EdKrassen/status/2135159066590617730?s=20').type, 'post');
  assert.equal(xLink('https://x.com/SantaPilly').user, 'SantaPilly');
  assert.equal(xLink('https://x.com/i/communities/123').type, 'komunitas');
  assert.equal(xLink('https://x.com.jahat.io/a/status/1'), null);
  assert.equal(htmlText('<meta name="description" content="Hai &amp; halo"><script>x()</script><p>A&#39;b</p>'), "Hai & halo A'b");
});

const coin = { mint: 'P', name: 'Pilly', symbol: 'Pilly', twitter: 'https://x.com/EdKrassen/status/1', website: 'https://pilly.site' };
const rpc = async (m, p) => { assert.equal(p.id, 'P'); return { content: { metadata: { description: 'maskot' } } }; };
const get = async (u) => (u.startsWith('https://publish.twitter.com/oembed') ? JSON.stringify({ author_name: 'Ed', html: '<blockquote>hai</blockquote>' }) : '<p>situs</p>');

function setup(reply, cfgX = {}) {
  const cfg = { ...config.haiku, enabled: true, ...cfgX };
  const db = new DatabaseSync(':memory:');
  const haiku = createHaikuStore(db, cfg);
  const s = { calls: [] };
  const judge = createJudge({ store: haiku, cfg, apiKey: 'x', log: () => {}, sleep: async () => {}, fetchImpl: async (_, o) => {
    s.calls.push(JSON.parse(o.body));
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 200 } }) };
  } });
  return { db, haiku, s, p: createProjectInfo({ db, judge, haiku, cfg, rpc, get }) };
}
const good = '{"penjelasan":"Koin maskot","tesis":"rumor","rumor":"sedang","waspada":"klaim"}';

test('sumber dikumpulkan; satu gagal tidak menggagalkan yang lain', async () => {
  const g = await gather(coin, { rpc, get });
  assert.equal(g.description, 'maskot');
  assert.equal(g.posts[0].isi, 'hai');
  assert.equal(g.site.teks, 'situs');
  const g2 = await gather(coin, { rpc: async () => { throw new Error('x'); }, get });
  assert.equal(g2.posts.length, 1);
  assert.equal(g2.errors.length, 1);
});

test('penjelasan dibuat sekali per koin, biayanya tercatat, tidak masuk jurnal juri', async () => {
  const { db, haiku, s, p } = setup(good);
  assert.equal(await p.tick([coin]), 'P');
  assert.equal(await p.tick([coin]), null);
  assert.equal(s.calls.length, 1);
  assert.equal(haiku.usage().today.calls, 1);
  assert.equal(haiku.journal().length, 0);
  const [c] = attachInfo(db, [coin]);
  assert.equal(c.info.explain, 'Koin maskot');
  assert.equal(c.info.rumor, 'sedang');
  assert.equal(c.info.sources, 'deskripsi koin, postingan X, situs');
  assert.equal(c.info.raw, undefined);
});

test('gagal dicoba maksimal 3x berjeda; jatah juri disisakan', async () => {
  const { s, p } = setup('bukan json');
  for (let i = 0; i < 100; i++) await p.tick([coin], Date.now() + i * 60000);
  assert.equal(s.calls.length, 3);
  const b = setup(good, { maxCallsPerDay: 4 });
  for (let i = 0; i < 3; i++) b.haiku.logUsage('juri', 1, 1);
  assert.equal(await b.p.tick([coin]), null);
  assert.equal(b.s.calls.length, 0);
});
