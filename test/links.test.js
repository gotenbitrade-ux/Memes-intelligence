import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createLinkCheck, projectLinks } from '../src/links.js';
import { createHaikuStore } from '../src/haiku-store.js';
import { createJudge } from '../src/haiku.js';
import { config } from '../src/config.js';

const asset = (description, extra = {}) => async () => ({ content: { json_uri: 'https://ipfs.io/ipfs/x', metadata: { description }, ...extra } });
const meta = (o) => async () => JSON.stringify(o);

test('tautan project dikenali, alat peluncur tidak dihitung', () => {
  assert.equal(projectLinks('Deployed using https://j7tracker.io').length, 0);
  assert.equal(projectLinks('Call me jaredfromsubway.eth. Halo.').length, 0);
  assert.equal(projectLinks('gabung t.me/abc dan https://koin.site').length, 2);
  assert.equal(projectLinks('https://pump.fun/coin/x').length, 0);
});

test('ada / tidak ada / belum terbaca', async () => {
  const none = { name: 'A', description: 'Deployed using https://j7tracker.io', twitter: '', image: 'https://ipfs.io/ipfs/y', createdOn: 'https://pump.fun' };
  assert.equal(await createLinkCheck({ rpc: () => assert.fail('tidak perlu RPC') })({ mint: 'M', twitter: 'https://x.com/a' }), true);
  assert.equal(await createLinkCheck({ rpc: asset(''), get: meta(none) })({ mint: 'M' }), false);
  assert.equal(await createLinkCheck({ rpc: asset(''), get: meta({ ...none, twitter: 'https://x.com/a/status/1' }) })({ mint: 'M' }), true);
  assert.equal(await createLinkCheck({ rpc: asset('info di t.me/abc'), get: () => assert.fail() })({ mint: 'M' }), true);
  assert.equal(await createLinkCheck({ rpc: async () => { throw new Error('429'); } })({ mint: 'M' }), null);
  assert.equal(await createLinkCheck({ rpc: asset(''), get: async () => { throw new Error('waktu habis'); } })({ mint: 'M' }), null);
});

async function verdictFor(links, label = 'sedang') {
  const cfg = { ...config.haiku, enabled: true };
  const store = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const j = createJudge({ store, cfg, apiKey: 'x', log: () => {}, hasLinks: async () => links, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: JSON.stringify({ label, alasan: 'ok' }) }], stop_reason: 'end_turn', usage: {} }) }) });
  await j.judge({ mint: 'M', symbol: 'M', marketCapUsd: 1e5, detectorTier: 'kuat', holders: {} });
  return store.journal()[0];
}

test('tanpa tautan maksimal LEMAH; punya tautan atau belum terbaca tidak dihukum; tolak tetap tolak', async () => {
  const r = await verdictFor(false, 'kuat');
  assert.equal(r.verdict, 'lemah');
  assert.match(r.reason, /tanpa situs/);
  assert.equal(JSON.parse(r.input_json).punya_tautan, false);
  assert.equal((await verdictFor(true)).verdict, 'sedang');
  const n = await verdictFor(null);
  assert.equal(n.verdict, 'sedang');
  assert.equal(JSON.parse(n.input_json).punya_tautan, 'belum terbaca');
  assert.equal((await verdictFor(false, 'tolak')).verdict, 'tolak');
});
