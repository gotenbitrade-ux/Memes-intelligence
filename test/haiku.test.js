import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHaikuStore } from '../src/haiku-store.js';
import { learningHtml } from '../src/learning-page.js';
import { config } from '../src/config.js';

const cfg = { ...config.haiku, dailyBudgetUsd: 0.2, maxCallsPerDay: 3 };

test('jurnal: satu koin hanya dinilai sekali, hasil diikuti', () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const now = Date.now();
  assert.equal(h.record({ mint: 'Apump', symbol: 'A', verdict: 'kuat', mcap: 100000, reason: 'ok' }, now), true);
  assert.equal(h.record({ mint: 'Apump', symbol: 'A', verdict: 'tolak', mcap: 1 }, now), false);
  assert.equal(h.hasJudged('Apump'), true);
  h.track('Apump', 150000, now + 1000);
  h.track('Apump', 60000, now + 2000);
  const [j] = h.journal();
  assert.equal(j.verdict, 'kuat');
  assert.equal(j.outcome, 'win');
  assert.equal(j.mult, 1.5);
});

test('rapor: lolos vs ditolak, peluang terlewat, pembanding detektor', () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const now = Date.now();
  h.record({ mint: 'A', verdict: 'kuat', mcap: 100 }, now);
  h.record({ mint: 'B', verdict: 'sedang', mcap: 100 }, now);
  h.record({ mint: 'C', verdict: 'tolak', mcap: 100 }, now);
  h.track('A', 200, now + 1);
  h.track('B', 50, now + 1);
  h.track('C', 700, now + 1);
  const m = h.metrics([{ signal_at: now, best_tier: 'kuat', outcome: 'loss' }], { now: now + 10 });
  assert.equal(m.judged, 3);
  assert.equal(m.passed.rate, 0.5);
  assert.equal(m.kuat.rate, 1);
  assert.equal(m.missed, 1);
  assert.equal(m.detector.rate, 0);
});

test('stop otomatis: batas panggilan & biaya harian', () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  assert.equal(h.overBudget(), false);
  const c = h.logUsage('juri', 3500, 350);
  assert.ok(Math.abs(c - 0.000525) < 1e-9);
  h.logUsage('juri', 10, 10);
  h.logUsage('juri', 10, 10, false, 'timeout');
  assert.equal(h.overBudget(), true);
  assert.equal(h.usage().today.errors, 1);
});

test('halaman /belajar: teks koin di-escape (anti jebakan dari pembuat koin)', () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  h.record({ mint: 'X', symbol: '<script>alert(1)</script>', verdict: 'lemah', mcap: 1, redFlags: ['<b>x</b>'] });
  const html = learningHtml({ cfg, usage: h.usage(), overBudget: false, metrics: h.metrics([]), lessons: h.lessons(), reports: h.reports(), journal: h.journal() });
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('Learning Center'));
});

import { createJudge, parseJson, setLessonStatus } from '../src/haiku.js';

const fakeApi = (reply, usage = { input_tokens: 3500, output_tokens: 350 }) => {
  const calls = [];
  const f = async (url, opt) => {
    calls.push(JSON.parse(opt.body));
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: reply }], usage }) };
  };
  f.calls = calls;
  return f;
};
const coin = { mint: 'Kpump', symbol: 'K', name: 'Koin', tier: 'sedang', marketCapUsd: 90000, holders: { top10Pct: 14 }, flags: [] };

test('juri: menilai sekali, mencatat alasan & biaya, tidak bisa naikkan LEMAH jadi KUAT', async () => {
  const h = createHaikuStore(new DatabaseSync(':memory:'), { ...config.haiku, enabled: true });
  const f = fakeApi('{"label":"kuat","setup":"lulus + smart money","alasan":"holder sehat","tanda_bahaya":[],"salah_kalau":"MC < 70K"}');
  const j = createJudge({ store: h, cfg: { ...config.haiku, enabled: true }, apiKey: 'x', fetchImpl: f, log: () => {} });
  assert.equal(await j.judge(coin), 'kuat');
  assert.equal(await j.judge(coin), null); // anti-duplikat
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].model, 'claude-haiku-5-5');
  assert.equal(await j.judge({ ...coin, mint: 'Lpump', tier: 'lemah' }), 'sedang');
  assert.equal(h.journal().find((r) => r.mint === 'Kpump').reason, 'holder sehat');
  assert.equal(h.usage().today.calls, 2);
});

test('juri: jawaban rusak = tidak dicatat, error tercatat; stop saat lewat batas', async () => {
  const cfg = { ...config.haiku, enabled: true, maxCallsPerDay: 1 };
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const j = createJudge({ store: h, cfg, apiKey: 'x', fetchImpl: fakeApi('maaf'), log: () => {} });
  assert.equal(await j.judge(coin), null);
  assert.equal(h.hasJudged('Kpump'), false);
  assert.equal(await j.judge({ ...coin, mint: 'Zpump' }), null); // batas 1 panggilan tercapai
  assert.equal(h.usage().today.calls, 1);
});

test('evaluasi harian: laporan, usulan pelajaran hanya kalau sampel cukup, setujui/buang', async () => {
  const cfg = { ...config.haiku, enabled: true };
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  h.record({ mint: 'A', verdict: 'kuat', mcap: 100 });
  const reply = JSON.stringify({ ringkasan: 'ok', usulan_aturan_detektor: ['bundle max 2'], pelajaran_baru: [{ teks: 'bundle ≥3 = tolak', sampel: 22, bukti: '17/22 anjlok' }, { teks: 'kebetulan', sampel: 3 }], buang_pelajaran: [] });
  const j = createJudge({ store: h, cfg, apiKey: 'x', fetchImpl: fakeApi(reply), log: () => {} });
  assert.ok(await j.dailyEval());
  assert.equal(await j.dailyEval(), null); // sekali sehari
  const ls = h.lessons();
  assert.equal(ls.length, 1);
  assert.equal(ls[0].status, 'usulan');
  setLessonStatus(h.db, cfg, ls[0].id, 'setujui');
  assert.equal(h.activeLessons().length, 1);
  setLessonStatus(h.db, cfg, ls[0].id, 'buang');
  assert.equal(h.activeLessons().length, 0);
  assert.equal(h.reports()[0].proposals[0], 'bundle max 2');
  assert.deepEqual(parseJson('x {"a":1} y'), { a: 1 });
});

test('juri: panggilan berurutan (tidak serentak), gagal maks 2x per koin, sinyal basi dilewati', async () => {
  const cfg = { ...config.haiku, enabled: true, maxCallsPerDay: 3 };
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const f = fakeApi('rusak');
  const j = createJudge({ store: h, cfg, apiKey: 'x', fetchImpl: f, log: () => {} });
  await Promise.all(['A', 'B', 'C', 'D', 'E'].map((x) => j.judge({ ...coin, mint: x + 'pump' })));
  assert.equal(f.calls.length, 3); // batas 3 tidak terlewati walau 5 koin datang bersamaan
  assert.equal(f.calls[0].thinking.type, 'disabled');
  const g = fakeApi('rusak');
  const h2 = createHaikuStore(new DatabaseSync(':memory:'), { ...cfg, maxCallsPerDay: 99 });
  const j2 = createJudge({ store: h2, cfg: { ...cfg, maxCallsPerDay: 99 }, apiKey: 'x', fetchImpl: g, log: () => {} });
  for (let i = 0; i < 4; i++) await j2.judge(coin);
  assert.equal(g.calls.length, 2);
  assert.equal(await j2.judge({ ...coin, mint: 'Old', signalAt: Date.now() - 3 * 3600e3 }), null);
  assert.equal(g.calls.length, 2);
});

import { createHaikuPaper } from '../src/haiku-paper.js';
import { formatHaiku } from '../src/telegram.js';

test('paper trade Haiku: masuk KUAT/SEDANG, keluar ambil untung / potong rugi / habis waktu', () => {
  const db = new DatabaseSync(':memory:');
  const pc = config.haiku.paper;
  const hp = createHaikuPaper(db, pc, 1.5);
  const now = Date.now();
  const setP = (mint, price) => db.prepare('INSERT OR REPLACE INTO prices (mint, price, mcap, at) VALUES (?, ?, ?, ?)').run(mint, price, price * 1e6, now);
  setP('A', 1); setP('B', 1); setP('C', 1); setP('D', 1);
  assert.equal(hp.open({ mint: 'A', verdict: 'kuat', reason: 'bagus' }, now), 'A');
  assert.equal(hp.open({ mint: 'A', verdict: 'kuat' }, now), null); // sekali per koin
  assert.equal(hp.open({ mint: 'B', verdict: 'sedang' }, now), 'B');
  assert.equal(hp.open({ mint: 'C', verdict: 'lemah' }, now), null);
  hp.open({ mint: 'D', verdict: 'sedang' }, now);
  assert.equal(hp.summary().cashUsd, 1000 - 100 - 50 - 50);
  assert.equal(hp.onPrice('A', 1.2, 0, now), null);
  assert.match(hp.onPrice('A', 1.6, 0, now), /ambil untung/);
  assert.match(hp.onPrice('B', 0.6, 0, now), /potong rugi/);
  assert.match(hp.onPrice('D', 1.0, 0, now + 25 * 3600e3), /habis waktu/);
  const s = hp.summary();
  assert.equal(s.open, 0);
  assert.equal(s.closed, 3);
  assert.equal(s.wins, 1);
  assert.equal(hp.list().find((p) => p.mint === 'A').reason, 'bagus');
});

test('telegram Haiku KUAT: alasan & tanda bahaya tampil, teks koin di-escape', () => {
  const t = formatHaiku({ mint: 'Xpump', symbol: '<b>X</b>', name: 'n', marketCapUsd: 120000, liquidityUsd: 30000, tier: 'kuat' },
    { reason: 'holder sehat', setup: 'lulus + smart', redFlags: ['dev 4%'], invalidation: 'MC < 80K', paper: 100 }, 'https://memesdetection.shop');
  assert.ok(t.includes('HAIKU: KUAT'));
  assert.ok(t.includes('&lt;b&gt;X'));
  assert.ok(t.includes('holder sehat') && t.includes('dev 4%') && t.includes('$100'));
  assert.ok(t.includes('/belajar'));
});

test('juri memanggil onDecision setelah menilai', async () => {
  const cfg = { ...config.haiku, enabled: true };
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const seen = [];
  const j = createJudge({ store: h, cfg, apiKey: 'x', fetchImpl: fakeApi('{"label":"kuat","alasan":"ok"}'), log: () => {}, onDecision: (m, d) => seen.push([m.mint, d.verdict, d.reason]) });
  await j.judge(coin);
  assert.deepEqual(seen, [['Kpump', 'kuat', 'ok']]);
});

test('penilaian ulang: hanya sekali, hanya kalau detektor KUAT dengan keadaan baru, jurnal pertama utuh', async () => {
  const c = { ...config.haiku, enabled: true };
  const h = createHaikuStore(new DatabaseSync(':memory:'), c);
  const t0 = Date.now() - 30 * 60000;
  h.record({ mint: 'Cpump', symbol: 'C', verdict: 'sedang', reason: 'awal', detectorTier: 'kuat', mcap: 80000, fundersKnown: 1 }, t0);
  const kuat = (fundersKnown) => ({ detectorTier: 'kuat', fundersKnown });
  assert.equal(h.canRejudge('Cpump', { detectorTier: 'sedang', fundersKnown: 10 }), false); // detektor belum KUAT
  assert.equal(h.canRejudge('Cpump', kuat(1)), false); // data tidak bertambah
  assert.equal(h.canRejudge('Cpump', kuat(10), t0 + 60000), false); // terlalu cepat
  assert.equal(h.canRejudge('Cpump', kuat(10)), true);
  assert.equal(h.canRejudge('Lain', kuat(10)), false); // belum pernah dinilai

  const api = fakeApi('{"label":"kuat","setup":"s","alasan":"data lengkap"}');
  const seen = [];
  const j = createJudge({ store: h, cfg: c, apiKey: 'x', fetchImpl: api, log: () => {}, onDecision: async (m, d) => seen.push(d.verdict) });
  const m = { ...coin, mint: 'Cpump', tier: 'sedang', detectorTier: 'kuat', marketCapUsd: 200000, signalAt: Date.now() - 3 * 3600e3, holders: { top10Pct: 14, fundersKnown: 10 } };
  assert.equal(await j.judge(m), null); // penilaian biasa tetap sekali
  // Haiku ingin KUAT, tapi penilaian ulang tidak boleh menaikkan label: tetap SEDANG (22 Des, bedah MIRIN & Cheesemas)
  assert.equal(await j.judge(m, [], { again: true }), 'sedang');
  assert.equal(await j.judge(m, [], { again: true }), null);
  assert.equal(api.calls.length, 1);
  assert.ok(api.calls[0].system.includes('PENILAIAN ULANG'));
  assert.ok(api.calls[0].system.includes('tidak boleh naik'));
  assert.ok(api.calls[0].messages[0].content.includes('penilaian_pertamamu'));
  assert.deepEqual(seen, ['sedang']);
  assert.equal(h.verdictOf('Cpump'), 'sedang');
  const rows = h.journal();
  assert.deepEqual(rows.map((r) => [r.again, r.verdict, r.mcap]), [[1, 'sedang', 200000], [0, 'sedang', 80000]]);
  assert.ok(rows[0].reason.includes('ditahan di SEDANG'));
  h.track('Cpump', 100000);
  assert.deepEqual(h.journal().map((r) => r.outcome), ['loss', 'open']); // hasil dihitung dari MC masing-masing
});

test('penilaian ulang ikut batas harian', async () => {
  const c = { ...config.haiku, enabled: true, maxCallsPerDay: 1 };
  const h = createHaikuStore(new DatabaseSync(':memory:'), c);
  h.record({ mint: 'Bpump', verdict: 'lemah', detectorTier: 'lemah', mcap: 1000 }, Date.now() - 3600e3);
  h.logUsage('juri', 1, 1);
  const api = fakeApi('{"label":"kuat"}');
  const j = createJudge({ store: h, cfg: c, apiKey: 'x', fetchImpl: api, log: () => {} });
  assert.equal(await j.judge({ ...coin, mint: 'Bpump', detectorTier: 'kuat', holders: { fundersKnown: 9 } }, [], { again: true }), null);
  assert.equal(api.calls.length, 0);
});

test('juri: jawaban terpotong (max_tokens) = gagal, tidak masuk jurnal, tidak dihitung berhasil', async () => {
  const cfg = { ...config.haiku, enabled: true };
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  const f = async () => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"label":"kuat","alasan":"pot' }], usage: { input_tokens: 900, output_tokens: 800 } }) });
  const j = createJudge({ store: h, cfg, apiKey: 'x', fetchImpl: f, log: () => {}, sleep: async () => {} });
  assert.equal(await j.judge(coin), null);
  assert.equal(h.hasJudged('Kpump'), false);
  assert.equal(h.journal().length, 0);
  const u = h.usage().today;
  assert.equal(u.calls, 1);
  assert.equal(u.errors, 1);
});

test('juri: ditolak batas serentak (429) dicoba lagi dengan jeda, lalu berhasil', async () => {
  const cfg = { ...config.haiku, enabled: true };
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  let n = 0;
  const waits = [];
  const f = async () => {
    n++;
    if (n === 1) return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({ error: { message: 'concurrent limit' } }) };
    return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"label":"sedang","alasan":"ok"}' }], usage: { input_tokens: 900, output_tokens: 100 } }) };
  };
  const j = createJudge({ store: h, cfg, apiKey: 'x', fetchImpl: f, log: () => {}, sleep: async (ms) => waits.push(ms) });
  assert.equal(await j.judge(coin), 'sedang');
  assert.deepEqual(waits, [5000]);
  const u = h.usage().today;
  assert.equal(u.calls, 2); // percobaan yang ditolak tetap dihitung di batas harian
  assert.equal(u.errors, 1);
  assert.equal(h.journal().length, 1); // satu penilaian saja
});

test('antrean: juri dan evaluasi harian tidak pernah memanggil API bersamaan', async () => {
  const cfg = { ...config.haiku, enabled: true };
  const h = createHaikuStore(new DatabaseSync(':memory:'), cfg);
  h.record({ mint: 'A', verdict: 'sedang', mcap: 100 });
  let live = 0, peak = 0;
  const f = async (url, opt) => {
    live++; peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 5));
    live--;
    const isEval = JSON.parse(opt.body).max_tokens === 1500;
    const text = isEval ? '{"ringkasan":"ok","usulan_aturan_detektor":[],"pelajaran_baru":[],"buang_pelajaran":[]}' : '{"label":"tolak","alasan":"x"}';
    return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 10 } }) };
  };
  const j = createJudge({ store: h, cfg, apiKey: 'x', fetchImpl: f, log: () => {}, sleep: async () => {} });
  await Promise.all([...['B', 'C', 'D', 'E'].map((x) => j.judge({ ...coin, mint: x + 'pump' })), j.dailyEval()]);
  assert.equal(peak, 1);
  assert.equal(h.usage().today.calls, 5);
});

test('koreksi data lama: jawaban juri 400 token sebelum 20 Des 22:46 UTC ditandai gagal', () => {
  const db = new DatabaseSync(':memory:');
  const h = createHaikuStore(db, config.haiku);
  const before = Date.UTC(2026, 11, 20, 22, 44);
  h.logUsage('juri', 900, 400, true, '', before);
  h.logUsage('juri', 900, 200, true, '', before);
  h.logUsage('juri', 900, 400, true, '', Date.UTC(2026, 11, 21, 3));
  createHaikuStore(db, config.haiku); // seperti saat web restart
  const rows = db.prepare('SELECT ok FROM haiku_usage ORDER BY id').all().map((r) => r.ok);
  assert.deepEqual(rows, [0, 1, 1]);
});

test('penilaian ulang: boleh menurunkan label, dan onDecision tahu ini penilaian ulang (tidak buka posisi)', async () => {
  const c = { ...config.haiku, enabled: true };
  const h = createHaikuStore(new DatabaseSync(':memory:'), c);
  const t0 = Date.now() - 30 * 60000;
  h.record({ mint: 'Dpump', symbol: 'D', verdict: 'sedang', reason: 'awal', detectorTier: 'sedang', mcap: 100000, fundersKnown: 10 }, t0);
  const seen = [];
  const j = createJudge({ store: h, cfg: c, apiKey: 'x', fetchImpl: fakeApi('{"label":"tolak","alasan":"dev menjual"}'), log: () => {}, onDecision: async (m, d) => seen.push([d.verdict, d.again]) });
  const m = { ...coin, mint: 'Dpump', detectorTier: 'kuat', holders: { top10Pct: 14, fundersKnown: 10 } };
  assert.equal(await j.judge(m, [], { again: true }), 'tolak');
  assert.deepEqual(seen, [['tolak', true]]);
  assert.equal(h.verdictOf('Dpump'), 'tolak');
});

test('penilaian pertama: onDecision menandai bukan penilaian ulang', async () => {
  const c = { ...config.haiku, enabled: true };
  const h = createHaikuStore(new DatabaseSync(':memory:'), c);
  const seen = [];
  const j = createJudge({ store: h, cfg: c, apiKey: 'x', fetchImpl: fakeApi('{"label":"sedang","alasan":"ok"}'), log: () => {}, onDecision: async (m, d) => seen.push(d.again) });
  await j.judge({ ...coin, mint: 'Epump' });
  assert.deepEqual(seen, [false]);
});

test('Haiku menerima peringatan holder rata & dev 0% untuk koin < 1 jam', async () => {
  const { coinPayload } = await import('../src/haiku.js');
  const young = { ...coin, graduatedAt: Date.now() - 21 * 60000, holders: { top10Pct: 7.6, maxHolderPct: 0.8, devPct: 0 } };
  const p = coinPayload(young);
  assert.equal(p.peringatan_holder.length, 2);
  const old = coinPayload({ ...young, graduatedAt: Date.now() - 3 * 3600e3 });
  assert.deepEqual(old.peringatan_holder, []);
});

test('jurnal menyimpan data persis yang dikirim ke Haiku (penilaian pertama & ulang), baris lama tetap aman', async () => {
  const c = { ...config.haiku, enabled: true };
  const db = new DatabaseSync(':memory:');
  createHaikuStore(db, c).record({ mint: 'LAMA', verdict: 'lemah', mcap: 1 });
  db.exec('ALTER TABLE haiku_journal DROP COLUMN input_json; ALTER TABLE haiku_rejudge DROP COLUMN input_json');
  const h = createHaikuStore(db, c); // database lama dimigrasikan
  const sent = [];
  const j = createJudge({ store: h, cfg: c, apiKey: 'x', log: () => {}, fetchImpl: async (_, o) => {
    sent.push(JSON.parse(o.body).messages[0].content.replace('Data koin (JSON):\n', ''));
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: '{"label":"lemah","alasan":"x"}' }], stop_reason: 'end_turn', usage: {} }) };
  } });
  const m = { mint: 'Zpump', symbol: 'Z', marketCapUsd: 50000, detectorTier: 'sedang', holders: { top10Pct: 20, fundersKnown: 1 } };
  await j.judge(m);
  db.exec("UPDATE haiku_journal SET decided_at = decided_at - 600000 WHERE mint = 'Zpump'");
  await j.judge({ ...m, detectorTier: 'kuat' }, [], { again: true });
  const rows = h.journal();
  assert.equal(sent.length, 2);
  assert.equal(rows.find((r) => r.mint === 'Zpump' && !r.again).input_json, sent[0]);
  assert.equal(rows.find((r) => r.mint === 'Zpump' && r.again).input_json, sent[1]);
  assert.equal(rows.find((r) => r.mint === 'LAMA').input_json, null);
});
