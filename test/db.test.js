process.env.GIG_DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, createWorker, createEarning, listEarningsForWorker } = require('../src/db');

test('listEarningsForWorker filters by upload date range', () => {
  const worker = createWorker({ name: 'Date Filter Test', phone: '1234500000' });
  const inRange = createEarning({ worker_id: worker.id, platform: 'swiggy', amount: 100 });
  const outOfRange = createEarning({ worker_id: worker.id, platform: 'ola', amount: 200 });

  // Backdate the second record outside the query window (created_at is set
  // internally by createEarning, so rewrite it directly for the test).
  db.prepare('UPDATE earnings SET created_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', outOfRange.id);

  const today = new Date().toISOString().slice(0, 10);
  const results = listEarningsForWorker(worker.id, { periodStart: today, periodEnd: today });

  assert.equal(results.length, 1);
  assert.equal(results[0].id, inRange.id);
});

test('listEarningsForWorker with no date range returns everything', () => {
  const worker = createWorker({ name: 'No Filter Test', phone: '1234500001' });
  createEarning({ worker_id: worker.id, platform: 'swiggy', amount: 100 });
  createEarning({ worker_id: worker.id, platform: 'ola', amount: 200 });

  const results = listEarningsForWorker(worker.id);
  assert.equal(results.length, 2);
});
