const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createFakeSupabase } = require('./fakeSupabase');
const db = require('../src/db');

test('listEarningsForWorker filters by upload date range', async () => {
  const supabase = createFakeSupabase();
  const worker = await db.createWorkerProfile(supabase, { id: crypto.randomUUID(), name: 'Date Filter Test', phone: '1234500000' });
  const inRange = await db.createEarning(supabase, { worker_id: worker.id, platform: 'swiggy', amount: 100 });
  const outOfRange = await db.createEarning(supabase, { worker_id: worker.id, platform: 'ola', amount: 200 });
  outOfRange.created_at = '2020-01-01T00:00:00.000Z';

  const today = new Date().toISOString().slice(0, 10);
  const results = await db.listEarningsForWorker(supabase, worker.id, { periodStart: today, periodEnd: today });

  assert.equal(results.length, 1);
  assert.equal(results[0].id, inRange.id);
});

test('listEarningsForWorker with no date range returns everything', async () => {
  const supabase = createFakeSupabase();
  const worker = await db.createWorkerProfile(supabase, { id: crypto.randomUUID(), name: 'No Filter Test', phone: '1234500001' });
  await db.createEarning(supabase, { worker_id: worker.id, platform: 'swiggy', amount: 100 });
  await db.createEarning(supabase, { worker_id: worker.id, platform: 'ola', amount: 200 });

  const results = await db.listEarningsForWorker(supabase, worker.id);
  assert.equal(results.length, 2);
});

test('updateEarning only patches allowed fields', async () => {
  const supabase = createFakeSupabase();
  const worker = await db.createWorkerProfile(supabase, { id: crypto.randomUUID(), name: 'Update Test', phone: '1234500002' });
  const earning = await db.createEarning(supabase, { worker_id: worker.id, platform: 'swiggy', amount: 100 });

  const updated = await db.updateEarning(supabase, earning.id, { amount: 250, worker_id: 'someone-else', not_a_real_column: 'x' });
  assert.equal(updated.amount, 250);
  assert.equal(updated.worker_id, worker.id, 'worker_id must not be patchable via updateEarning');
  assert.equal(updated.not_a_real_column, undefined);
});

test('getEarning/getReport/getWorker return null (not a DB error) for a malformed id', async () => {
  const supabase = createFakeSupabase();
  assert.equal(await db.getEarning(supabase, 'not-a-uuid'), null);
  assert.equal(await db.getReport(supabase, 'not-a-uuid'), null);
  assert.equal(await db.getWorker(supabase, 'not-a-uuid'), null);
});
