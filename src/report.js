const crypto = require('node:crypto');
const PDFDocument = require('pdfkit');
const db = require('./db');

const PLATFORM_LABELS = {
  swiggy: 'Swiggy',
  ola: 'Ola',
  urban_company: 'Urban Company',
  other: 'Other',
};

function platformLabel(key) {
  return PLATFORM_LABELS[key] || key;
}

// Fixed key order + sorted earnings so the same underlying data always
// produces the same JSON string, and therefore the same hash.
function buildCanonicalRecord({ worker, earnings, periodStart, periodEnd }) {
  const sortedEarnings = [...earnings]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => ({
      id: e.id,
      platform: e.platform,
      amount: e.amount,
      period_label: e.period_label,
      orders_count: e.orders_count,
      payout_date: e.payout_date,
      source_filename: e.source_filename,
      source_hash: e.source_hash,
      verification_method: e.verification_method,
      created_at: e.created_at,
    }));

  return {
    worker: { id: worker.id, name: worker.name, phone: worker.phone },
    period: { start: periodStart || null, end: periodEnd || null },
    earnings: sortedEarnings,
  };
}

function computeHash(canonicalRecord) {
  const json = JSON.stringify(canonicalRecord);
  const hash = crypto.createHash('sha256').update(json).digest('hex');
  return { json, hash };
}

// ponytail: monthly buckets use upload date (created_at), not the harder-to-
// normalize OCR'd pay period text. Good enough for a trend view; a real
// pay-period calendar can replace this once dates are normalized upstream.
function aggregate(earnings) {
  const byPlatform = {};
  const byMonth = {};
  let totalAmount = 0;

  for (const e of earnings) {
    const amount = Number(e.amount) || 0;
    totalAmount += amount;

    if (!byPlatform[e.platform]) byPlatform[e.platform] = { amount: 0, count: 0 };
    byPlatform[e.platform].amount += amount;
    byPlatform[e.platform].count += 1;

    const month = (e.created_at || '').slice(0, 7) || 'unknown';
    byMonth[month] = (byMonth[month] || 0) + amount;
  }

  return { totalAmount, byPlatform, byMonth };
}

async function generateReport(supabase, { worker, earnings, periodStart, periodEnd }) {
  const canonicalRecord = buildCanonicalRecord({ worker, earnings, periodStart, periodEnd });
  const { json, hash } = computeHash(canonicalRecord);
  const report = await db.createReport(supabase, {
    worker_id: worker.id,
    period_start: periodStart || null,
    period_end: periodEnd || null,
    canonical_json: json,
    hash,
  });
  return report;
}

// Two independent checks:
//  1. Has the stored report row itself been altered since it was written?
//  2. Have any of the underlying earnings rows it cites been edited/deleted since?
//
// Check 2 needs read access to `earnings`, which RLS restricts to the owning
// worker -- an anonymous lender's client can't distinguish "row deleted" from
// "row not visible to me" via RLS, so running it for anyone but the owner
// would produce a false "tampered" signal on every single report. Callers
// pass checkSourceRecords: true only when the caller IS the report's owner
// (see server.js) -- anyone else just gets the (still meaningful) hash check.
async function verifyReport(supabase, reportId, { checkSourceRecords = false } = {}) {
  const report = await db.getReport(supabase, reportId);
  if (!report) return null;

  const canonicalRecord = JSON.parse(report.canonical_json);
  const { hash: recomputedHash } = computeHash(canonicalRecord);
  const hashMatchesStoredRecord = recomputedHash === report.hash;

  if (!checkSourceRecords) {
    return { report, canonicalRecord, hashMatchesStoredRecord, sourceCheckPerformed: false, sourceRecordsUnchanged: null, sourceIssues: [] };
  }

  const sourceIssues = [];
  for (const snapshot of canonicalRecord.earnings) {
    const current = await db.getEarning(supabase, snapshot.id);
    if (!current) {
      sourceIssues.push({ id: snapshot.id, issue: 'source record deleted' });
      continue;
    }
    const fieldsToCheck = ['platform', 'amount', 'period_label', 'orders_count', 'payout_date'];
    const changed = fieldsToCheck.filter((f) => current[f] !== snapshot[f]);
    if (changed.length > 0) {
      sourceIssues.push({ id: snapshot.id, issue: `fields changed since report: ${changed.join(', ')}` });
    }
  }

  return {
    report,
    canonicalRecord,
    hashMatchesStoredRecord,
    sourceCheckPerformed: true,
    sourceRecordsUnchanged: sourceIssues.length === 0,
    sourceIssues,
  };
}

function renderPdf({ worker, report, aggregateData }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const canonicalRecord = JSON.parse(report.canonical_json);

    doc.fontSize(20).text('Gig Income & Credit Proof Report', { align: 'center' });
    doc.moveDown();
    doc.fontSize(10).fillColor('#555')
      .text('Verification level: Self-reported, OCR-assisted (Manual Upload MVP)', { align: 'center' });
    doc.fillColor('#000').moveDown(1.5);

    doc.fontSize(12).text(`Worker: ${worker.name}`);
    doc.text(`Phone: ${worker.phone}`);
    doc.text(`Period: ${report.period_start || 'all time'} to ${report.period_end || 'present'}`);
    doc.text(`Report ID: ${report.id}`);
    doc.text(`Generated: ${report.created_at}`);
    doc.moveDown();

    doc.fontSize(14).text('Summary', { underline: true });
    doc.fontSize(12).text(`Total income across platforms: Rs ${aggregateData.totalAmount.toLocaleString('en-IN')}`);
    doc.moveDown(0.5);
    for (const [platform, data] of Object.entries(aggregateData.byPlatform)) {
      doc.text(`  ${platformLabel(platform)}: Rs ${data.amount.toLocaleString('en-IN')} (${data.count} record${data.count === 1 ? '' : 's'})`);
    }
    doc.moveDown();

    doc.fontSize(14).text('Monthly trend', { underline: true });
    doc.fontSize(12);
    for (const [month, amount] of Object.entries(aggregateData.byMonth).sort()) {
      doc.text(`  ${month}: Rs ${amount.toLocaleString('en-IN')}`);
    }
    doc.moveDown();

    doc.fontSize(14).text('Source records', { underline: true });
    doc.fontSize(10);
    for (const e of canonicalRecord.earnings) {
      doc.text(`  [${e.id.slice(0, 8)}] ${platformLabel(e.platform)} - Rs ${e.amount ?? 'n/a'} - ${e.period_label || 'period n/a'} - ${e.verification_method}`);
    }
    doc.moveDown();

    doc.fontSize(14).text('Verification', { underline: true });
    doc.fontSize(10).text(`SHA-256: ${report.hash}`);
    doc.text(`To verify this report has not been altered, visit the verify page on the issuing app with Report ID ${report.id} and compare the hash above.`);

    doc.end();
  });
}

module.exports = {
  buildCanonicalRecord,
  computeHash,
  aggregate,
  generateReport,
  verifyReport,
  renderPdf,
  platformLabel,
  PLATFORM_LABELS,
};
