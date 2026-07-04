const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// Overridable so tests can point at an isolated/in-memory database.
const DB_PATH = process.env.GIG_DB_PATH || path.join(DATA_DIR, 'gig_income.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS workers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS earnings (
    id TEXT PRIMARY KEY,
    worker_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    amount REAL,
    period_label TEXT,
    orders_count INTEGER,
    payout_date TEXT,
    source_filename TEXT,
    source_hash TEXT,
    stored_path TEXT,
    raw_text TEXT,
    verification_method TEXT NOT NULL DEFAULT 'manual_ocr',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    worker_id TEXT NOT NULL,
    period_start TEXT,
    period_end TEXT,
    canonical_json TEXT NOT NULL,
    hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

function newId() {
  return crypto.randomUUID();
}

function createWorker({ name, phone }) {
  const id = newId();
  const created_at = new Date().toISOString();
  db.prepare('INSERT INTO workers (id, name, phone, created_at) VALUES (?, ?, ?, ?)')
    .run(id, name, phone, created_at);
  return { id, name, phone, created_at };
}

function getWorker(id) {
  return db.prepare('SELECT * FROM workers WHERE id = ?').get(id) || null;
}

function createEarning(fields) {
  const id = newId();
  const created_at = new Date().toISOString();
  db.prepare(`
    INSERT INTO earnings (
      id, worker_id, platform, amount, period_label,
      orders_count, payout_date, source_filename, source_hash, stored_path, raw_text,
      verification_method, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, fields.worker_id, fields.platform, fields.amount ?? null,
    fields.period_label ?? null,
    fields.orders_count ?? null, fields.payout_date ?? null,
    fields.source_filename ?? null, fields.source_hash ?? null, fields.stored_path ?? null, fields.raw_text ?? null,
    fields.verification_method || 'manual_ocr', created_at
  );
  return getEarning(id);
}

function getEarning(id) {
  return db.prepare('SELECT * FROM earnings WHERE id = ?').get(id) || null;
}

function setEarningStoredPath(id, storedPath) {
  db.prepare('UPDATE earnings SET stored_path = ? WHERE id = ?').run(storedPath, id);
  return getEarning(id);
}

function updateEarning(id, fields) {
  const allowed = ['platform', 'amount', 'period_label', 'orders_count', 'payout_date'];
  const sets = [];
  const values = [];
  for (const key of allowed) {
    if (key in fields) {
      sets.push(`${key} = ?`);
      values.push(fields[key]);
    }
  }
  if (sets.length === 0) return getEarning(id);
  values.push(id);
  db.prepare(`UPDATE earnings SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return getEarning(id);
}

// periodStart/periodEnd filter by upload date (created_at), not by the
// worker's actual pay period — see README "Known limitations".
function listEarningsForWorker(workerId, { periodStart, periodEnd } = {}) {
  let query = 'SELECT * FROM earnings WHERE worker_id = ?';
  const params = [workerId];
  if (periodStart) {
    query += ' AND created_at >= ?';
    params.push(`${periodStart}T00:00:00.000Z`);
  }
  if (periodEnd) {
    query += ' AND created_at <= ?';
    params.push(`${periodEnd}T23:59:59.999Z`);
  }
  query += ' ORDER BY created_at DESC';
  return db.prepare(query).all(...params);
}

function createReport({ worker_id, period_start, period_end, canonical_json, hash }) {
  const id = newId();
  const created_at = new Date().toISOString();
  db.prepare(`
    INSERT INTO reports (id, worker_id, period_start, period_end, canonical_json, hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, worker_id, period_start ?? null, period_end ?? null, canonical_json, hash, created_at);
  return getReport(id);
}

function getReport(id) {
  return db.prepare('SELECT * FROM reports WHERE id = ?').get(id) || null;
}

module.exports = {
  db,
  createWorker,
  getWorker,
  createEarning,
  getEarning,
  updateEarning,
  setEarningStoredPath,
  listEarningsForWorker,
  createReport,
  getReport,
};
