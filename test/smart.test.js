import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createSmart, resolveWallet, holdings } from '../src/smart.js';

const W = 'GooabfPAN3qF6RTiz72xfCxDLJ3xPfcu1MwTzg4gViC4';
const UID = '6ef1c53e-9f49-44dd-ae06-5c59523aa19d';
const res = (status, body, headers = {}) => ({ status, ok: status < 400, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body });

const fakeFetch = async (url) => {
  if (url.startsWith('https://join.pump.fun/')) return res(302, null, { location: `https://pump.fun/profile/${UID}` });
  if (url === `https://frontend-api-v3.pump.fun/users/${UID}`) return res(200, { address: W, username: 'rodotfun' });
  if (url === `https://frontend-api-v3.pump.fun/users/${W}`) return res(200, { address: W, username: 'rodotfun' });
  return res(404, {});
};

test('link bagikan pump.fun -> alamat wallet + username', async () => {
  assert.deepEqual(await resolveWallet('https://join.pump.fun/HSag/09hf5jab', fakeFetch), { address: W, username: 'rodotfun' });
});

test('alamat wallet langsung & link profil berisi alamat', async () => {
  assert.equal((await resolveWallet(W, fakeFetch)).address, W);
  assert.equal((await resolveWallet(`https://pump.fun/profile/${W}`, fakeFetch)).address, W);
});

test('input ngawur ditolak', async () => {
  await assert.rejects(resolveWallet('', fakeFetch));
  await assert.rejects(resolveWallet('https://example.com/abc', async () => res(200, {})));
});

const rpc = (byProgram) => async (_url, opts) => {
  const { params } = JSON.parse(opts.body);
  const list = byProgram[params[1].programId] || [];
  return res(200, { result: { value: list.map(([mint, amt]) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmount: amt } } } } } })) } });
};

test('holdings menggabungkan SPL Token dan Token-2022', async () => {
  const h = await holdings(W, rpc({
    TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: [['A', 5]],
    TokenzQdBNbLqP7VEhdkAS6EPFLC1PE2JsP4Jz4dRwQ: [['Bpump', 100], ['A', 1]],
  }));
  assert.equal(h.get('A'), 6);
  assert.equal(h.get('Bpump'), 100);
});

test('scan: masuk terdeteksi, lalu keluar tercatat', async () => {
  const db = new DatabaseSync(':memory:');
  const s = createSmart(db);
  s.add(W, 'rodotfun');
  let held = [['COIN1', 1000], ['OTHER', 5]];
  globalThis.fetch = async (url, opts) => rpc({ TokenzQdBNbLqP7VEhdkAS6EPFLC1PE2JsP4Jz4dRwQ: held })(url, opts);
  const r = await s.scan(['COIN1', 'COIN2'], { gapMs: 0 });
  assert.equal(r.hits, 1);
  let [c1, c2] = s.attach([{ mint: 'COIN1' }, { mint: 'COIN2' }]);
  assert.equal(c1.smart[0].username, 'rodotfun');
  assert.equal(c1.smart[0].holding, true);
  assert.equal(c2.smart.length, 0);
  held = [['OTHER', 5]];
  await s.scan(['COIN1', 'COIN2'], { gapMs: 0 });
  [c1] = s.attach([{ mint: 'COIN1' }]);
  assert.equal(c1.smart[0].holding, false);
  assert.equal(s.list()[0].holding_count, 0);
  s.remove(W);
  assert.equal(s.list().length, 0);
});
