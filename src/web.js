// ETALASE: baca database dan menampilkan, plus tombol paper trade manual.
// Jalankan: npm run web
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { config } from './config.js';
import { openDb } from './db.js';
import { createPaper } from './paper.js';
import { fetchSnapshots } from './dexscreener.js';
import { createSmart, resolveWallet } from './smart.js';

const store = openDb(config.dbPath);
const paper = createPaper(store.db, config.paper);
const smart = createSmart(store.db);
const html = readFileSync(new URL('../public/index.html', import.meta.url));
// Versi halaman: berubah tiap deploy, supaya tab lama di HP otomatis muat ulang
const VERSION = String(process.env.RAILWAY_DEPLOYMENT_ID || Date.now());
// Opsional: kalau PAPER_PIN diisi, beli/jual/reset wajib pakai PIN ini
const PIN = process.env.PAPER_PIN || '';

// Ambil harga terbaru langsung saat tombol diklik, supaya tidak pakai harga 1 menit lalu
async function refreshPrice(mint) {
  try {
    const { snapshots } = await fetchSnapshots([mint], { gapMs: 0 });
    const s = snapshots.get(mint);
    if (s) paper.setPrice(mint, s.priceUsd, s.marketCapUsd);
  } catch {}
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET') {
      if (url.pathname === '/api/coins') {
        const view = url.searchParams.get('view') || 'signals';
        const limit = Math.min(Number(url.searchParams.get('limit') || 100), 500);
        return json(res, smart.attach(store.listCoins({ view, limit, maxAgeMs: config.keepWatchingMs })));
      }
      if (url.pathname === '/api/summary') return json(res, { ...store.summary(), version: VERSION });
      if (url.pathname === '/api/smart') return json(res, smart.list());
      if (url.pathname === '/api/paper') return json(res, { summary: paper.summary(), positions: paper.list(), pin: !!PIN });
      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(html);
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/block') {
      const body = await readJson(req);
      if (PIN && body.pin !== PIN) return json(res, { error: 'PIN salah.' }, 403);
      const coin = store.getCoin(String(body.mint || ''));
      if (!coin) return json(res, { error: 'Koin tidak ditemukan.' }, 400);
      store.block(coin.mint, coin.symbol, 'ditandai bot dari web');
      return json(res, { ok: true, symbol: coin.symbol });
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/smart/')) {
      const body = await readJson(req);
      if (PIN && body.pin !== PIN) return json(res, { error: 'PIN salah.' }, 403);
      if (url.pathname === '/api/smart/add') {
        const w = await resolveWallet(body.input);
        smart.add(w.address, body.label || w.username);
        return json(res, { ...w, username: body.label || w.username });
      }
      if (url.pathname === '/api/smart/remove') {
        smart.remove(String(body.address || ''));
        return json(res, { ok: true });
      }
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/paper/')) {
      const body = await readJson(req);
      if (PIN && body.pin !== PIN) return json(res, { error: 'PIN salah.' }, 403);
      if (url.pathname === '/api/paper/buy') {
        const coin = store.getCoin(String(body.mint || ''));
        if (!coin) return json(res, { error: 'Koin tidak ada di daftar pantau.' }, 400);
        await refreshPrice(coin.mint);
        return json(res, paper.buy({ mint: coin.mint, symbol: coin.symbol, name: coin.name, signalLevel: coin.signal_level || coin.status, pairUrl: coin.pair_url }, body.usd));
      }
      if (url.pathname === '/api/paper/sell') {
        const pos = paper.list().find((p) => p.id === Number(body.id));
        if (pos) await refreshPrice(pos.mint);
        return json(res, paper.sell(body.id, body.fraction));
      }
      if (url.pathname === '/api/paper/reset') {
        paper.reset();
        return json(res, { ok: true });
      }
    }
    res.writeHead(404).end('not found');
  } catch (e) {
    json(res, { error: String(e?.message || e) }, 400);
  }
}).listen(config.port, () => console.log(`web on http://localhost:${config.port}`));

function json(res, data, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => {
      d += c;
      if (d.length > 1e4) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(d || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}
