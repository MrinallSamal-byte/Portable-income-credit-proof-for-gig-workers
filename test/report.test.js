const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createFakeSupabase } = require('./fakeSupabase');
const db = require('../src/db');
const report = require('../src/report');

test('computeHash is deterministic for identical canonical records', () => {
  const record = { worker: { id: 'w1', name: 'A', phone: '1' }, period: { start: null, end: null }, earnings: [] };
  const a = report.computeHash(record);
  const b = report.computeHash(JSON.parse(JSON.stringify(record)));
  assert.equal(a.hash, b.hash);
});

test('aggregate sums totals by platform and month', () => {
  const earnings = [
    { platform: 'swiggy', amount: 100, created_at: '2026-06-01T00:00:00.000Z' },
    { platform: 'swiggy', amount: 50, created_at: '2026-06-15T00:00:00.000Z' },
    { platform: 'ola', amount: 200, created_at: '2026-07-01T00:00:00.000Z' },
  ];
  const agg = report.aggregate(earnings);
  assert.equal(agg.totalAmount, 350);
  assert.equal(agg.byPlatform.swiggy.amount, 150);
  assert.equal(agg.byPlatform.swiggy.count, 2);
  assert.equal(agg.byPlatform.ola.amount, 200);
  assert.equal(agg.byMonth['2026-06'], 150);
  assert.equal(agg.byMonth['2026-07'], 200);
});

test('generateReport + verifyReport: matches when nothing has changed (checked as owner)', async () => {
  const supabase = createFakeSupabase();
  const worker = await db.createWorkerProfile(supabase, { id: crypto.randomUUID(), name: 'Test Worker', phone: '9999999999' });
  await db.createEarning(supabase, { worker_id: worker.id, platform: 'swiggy', amount: 8540, orders_count: 132 });
  await db.createEarning(supabase, { worker_id: worker.id, platform: 'ola', amount: 15230, orders_count: 47 });

  const earnings = await db.listEarningsForWorker(supabase, worker.id);
  const rpt = await report.generateReport(supabase, { worker, earnings });
  const result = await report.verifyReport(supabase, rpt.id, { checkSourceRecords: true });

  assert.ok(result);
  assert.equal(result.hashMatchesStoredRecord, true);
  assert.equal(result.sourceCheckPerformed, true);
  assert.equal(result.sourceRecordsUnchanged, true);
  assert.equal(result.sourceIssues.length, 0);
  assert.equal(result.canonicalRecord.earnings.length, 2);
});

test('verifyReport without checkSourceRecords only reports the hash check (anonymous-viewer path)', async () => {
  const supabase = createFakeSupabase();
  const worker = await db.createWorkerProfile(supabase, { id: crypto.randomUUID(), name: 'Anon View Test', phone: '7000000000' });
  await db.createEarning(supabase, { worker_id: worker.id, platform: 'swiggy', amount: 100 });
  const earnings = await db.listEarningsForWorker(supabase, worker.id);
  const rpt = await report.generateReport(supabase, { worker, earnings });

  const result = await report.verifyReport(supabase, rpt.id);
  assert.equal(result.hashMatchesStoredRecord, true);
  assert.equal(result.sourceCheckPerformed, false);
  assert.equal(result.sourceRecordsUnchanged, null);
});

test('verifyReport detects a source record edited after report generation', async () => {
  const supabase = createFakeSupabase();
  const worker = await db.createWorkerProfile(supabase, { id: crypto.randomUUID(), name: 'Tamper Test', phone: '8888888888' });
  const e1 = await db.createEarning(supabase, { worker_id: worker.id, platform: 'swiggy', amount: 1000 });

  const earnings = await db.listEarningsForWorker(supabase, worker.id);
  const rpt = await report.generateReport(supabase, { worker, earnings });

  await db.updateEarning(supabase, e1.id, { amount: 999999 });

  const result = await report.verifyReport(supabase, rpt.id, { checkSourceRecords: true });
  assert.equal(result.hashMatchesStoredRecord, true, 'stored report row itself is untouched');
  assert.equal(result.sourceRecordsUnchanged, false, 'underlying earning was edited post-generation');
  assert.equal(result.sourceIssues.length, 1);
  assert.match(result.sourceIssues[0].issue, /amount/);
});

test('renderPdf produces a non-empty PDF buffer', async () => {
  const supabase = createFakeSupabase();
  const worker = await db.createWorkerProfile(supabase, { id: crypto.randomUUID(), name: 'PDF Test', phone: '7777777777' });
  await db.createEarning(supabase, { worker_id: worker.id, platform: 'swiggy', amount: 500 });
  const earnings = await db.listEarningsForWorker(supabase, worker.id);
  const rpt = await report.generateReport(supabase, { worker, earnings });
  const aggregateData = report.aggregate(earnings);

  const buf = await report.renderPdf({ worker, report: rpt, aggregateData });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 100);
  assert.equal(buf.slice(0, 4).toString(), '%PDF');
});
