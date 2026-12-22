import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHaikuStore } from '../src/haiku-store.js';
import { createJudge } from '../src/haiku.js';
import { createTelegram } from '../src/telegram.js';
import { createEvalNotifier } from '../src/eval-notify.js';
import { config } from '../src/config.js';

const cfg = { ...config.haiku, enabled: true };
const at = (hhmm) => Date.parse(`2026-12-23T${hhmm}:00+07:00`);
const good = JSON.stringify({ ringkasan: 'ringkas <b>x</b>', usulan_aturan_detektor: ['volume > 8x'], pelajaran_baru: [{ teks: 'A tolak', sampel: 22, bukti: '17/22' }, { teks: 'B tolak', sampel: 30 }], buang_pelajaran: [] });

function setup({ apiOk = true } = {}) {
  const db = new DatabaseSync(':memory:');
  const haiku = createHaikuStore(db, cfg);
  haiku.record({ mint: 'A', verdict: 'kuat', mcap: 100 }, at('01:00'));
  const s = { api: 0, sent: [], updates: [], tgOk: true };
  const judge = createJudge({ store: haiku, cfg, apiKey: 'x', log: () => {}, fetchImpl: async () => {
    s.api++;
    return apiOk ? { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: good }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 } }) }
      : { ok: false, status: 400, json: async () => ({ error: { message: 'Your credit balance is too low' } }) };
  } });
  const telegram = createTelegram(db, { token: 'T', fetchImpl: async (url, o) => {
    const method = url.split('/').pop();
    const body = JSON.parse(o.body);
    if (method === 'getUpdates') return { json: async () => ({ ok: true, result: s.updates.splice(0) }) };
    if (method === 'sendMessage') { if (!s.tgOk) return { json: async () => ({ ok: false, description: 'x' }) }; s.sent.push(body); }
    return { json: async () => ({ ok: true, result: { message_id: 1 } }) };
  } });
  db.prepare("INSERT INTO tg_chats VALUES ('1', 'pemilik', 1), ('2', 'orang lain', 2)").run();
  const rows = [{ status: 'closed', closed_at: at('03:00'), pnl_usd: 20 }, { status: 'closed', closed_at: at('04:00'), pnl_usd: -5 }, { status: 'open' }, { status: 'closed', closed_at: at('03:00') - 2 * 86400e3, pnl_usd: 999 }];
  const ev = createEvalNotifier({ db, haiku, judge, telegram, cfg, paperRows: () => [], haikuPaperRows: () => rows, siteUrl: 'https://s' });
  telegram.setOwnerHandlers(ev);
  return { s, haiku, telegram, ev, db };
}

test('evaluasi 05.50: jalan sendiri sekali, laporan hanya ke pemilik, angka benar', async () => {
  const { s, ev } = setup();
  await ev.tick(at('05:49'));
  assert.equal(s.api, 0);
  await ev.tick(at('05:50'));
  await ev.tick(at('05:51'));
  assert.equal(s.api, 1);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].chat_id, '1');
  assert.match(s.sent[0].text, /2 trade selesai, 1 untung, 1 rugi, <b>\+\$15\.00<\/b> · 1 masih terbuka/);
  assert.ok(s.sent[0].text.includes('&lt;b&gt;x'));
  assert.equal(s.sent[0].reply_markup.inline_keyboard.length, 2);
});

test('telegram gagal: dikirim ulang tanpa memanggil Haiku lagi', async () => {
  const { s, ev } = setup();
  s.tgOk = false;
  await ev.tick(at('05:50'));
  s.tgOk = true;
  await ev.tick(at('05:51'));
  assert.equal(s.api, 1);
  assert.equal(s.sent.length, 1);
});

test('persetujuan: orang lain diabaikan, pemilik lewat tombol dan teks', async () => {
  const { s, haiku, telegram, ev } = setup();
  await ev.tick(at('05:50'));
  const [a, b] = haiku.lessons().map((l) => l.id).sort();
  const btn = (id, who) => ({ update_id: 1, callback_query: { id: 'c', from: { id: who }, message: { chat: { id: who } }, data: `ls:setujui:${id}` } });
  const msg = (text, who) => ({ update_id: 2, message: { chat: { id: who }, from: { id: who }, text } });
  s.updates = [btn(a, 2), msg('ya lakukan', 2), msg('ya lakukan nanti beli koin', 1)];
  await telegram.pollUpdates();
  assert.equal(haiku.activeLessons().length, 0);
  s.updates = [btn(a, 1)];
  await telegram.pollUpdates();
  assert.deepEqual(haiku.activeLessons().map((l) => l.id), [a]);
  s.updates = [msg('Ya, lakukan!', 1)];
  await telegram.pollUpdates();
  assert.equal(haiku.activeLessons().length, 2);
  s.updates = [msg('tidak', 1)];
  await telegram.pollUpdates();
  assert.equal(haiku.activeLessons().length, 2); // yang sudah dijawab tidak berubah
  assert.ok(b);
});

test('kredit API habis: maksimal 3 percobaan, pemilik diberi tahu sekali', async () => {
  const { s, ev } = setup({ apiOk: false });
  for (let i = 0; i < 90; i++) await ev.tick(at('05:50') + i * 60000);
  assert.equal(s.api, 3);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].text, /credit balance is too low/);
});

test('laporan lama sebelum fitur ini tidak dikirim ulang', async () => {
  const { db, haiku, telegram, s } = setup();
  db.exec('DROP TABLE haiku_eval_sent');
  db.prepare("INSERT INTO haiku_reports VALUES ('2026-12-23', 1, 'lama', '[]')").run();
  const ev = createEvalNotifier({ db, haiku, judge: { enabled: true }, telegram, cfg, paperRows: () => [], haikuPaperRows: () => [] });
  await ev.tick(at('09:00'));
  assert.equal(s.sent.length, 0);
});
