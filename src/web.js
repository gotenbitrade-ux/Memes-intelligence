// ETALASE: cuma baca database dan menampilkan. Tidak menghitung apa-apa.
// Jalankan: npm run web
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { config } from './config.js';
import { openDb } from './db.js';

const store = openDb(config.dbPath);
const html = readFileSync(new URL('../public/index.html', import.meta.url));
// Versi halaman: berubah tiap deploy, supaya tab lama di HP otomatis muat ulang
const VERSION = String(process.env.RAILWAY_DEPLOYMENT_ID || Date.now());

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/coins') {
      const status = url.searchParams.get('status') || undefined;
      const limit = Math.min(Number(url.searchParams.get('limit') || 100), 500);
      return json(res, store.listCoins({ status, limit }));
    }
    if (url.pathname === '/api/summary') return json(res, { ...store.summary(), version: VERSION });
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(html);
    }
    res.writeHead(404).end('not found');
  } catch (e) {
    res.writeHead(500).end(String(e?.message || e));
  }
}).listen(config.port, () => console.log(`web on http://localhost:${config.port}`));

function json(res, data) {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}
