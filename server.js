try { process.loadEnvFile(); } catch { /* no .env file — LLM extraction stays disabled, regex parsing still works */ }

const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const multer = require('multer');

const db = require('./src/db');
const ocr = require('./src/ocr');
const parsers = require('./src/parsers');
const llm = require('./src/llm');
const report = require('./src/report');
const { parseCookies, setWorkerCookie, requireWorker } = require('./src/session');

const UPLOADS_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const EXT_BY_MIME = { 'image/png': '.png', 'image/jpeg': '.jpg', 'application/pdf': '.pdf' };
const PLATFORM_KEYS = parsers.PLATFORMS.map((p) => p.key);

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const ok = Object.keys(EXT_BY_MIME).includes(file.mimetype);
    cb(ok ? null : new Error('Only PNG, JPG, or PDF files are supported.'), ok);
  },
});

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => { if (req.body === undefined) req.body = {}; next(); });

function currentWorker(req) {
  const workerId = parseCookies(req).workerId;
  return workerId ? db.getWorker(workerId) : null;
}

app.get('/', (req, res) => {
  res.redirect(currentWorker(req) ? '/dashboard' : '/profile/new');
});

app.get('/about', (req, res) => {
  res.render('about', { worker: currentWorker(req) });
});

app.get('/profile/new', (req, res) => {
  res.render('profile-new', { error: null });
});

app.post('/profile/new', (req, res) => {
  const name = (req.body.name || '').trim();
  const phone = (req.body.phone || '').trim();
  if (!name || !phone) {
    return res.status(400).render('profile-new', { error: 'Name and phone are both required.' });
  }
  const worker = db.createWorker({ name, phone });
  setWorkerCookie(res, worker.id);
  res.redirect('/dashboard');
});

app.get('/dashboard', requireWorker, (req, res) => {
  const earnings = db.listEarningsForWorker(req.worker.id);
  const aggregateData = report.aggregate(earnings);
  res.render('dashboard', { worker: req.worker, earnings, aggregateData, platformLabel: report.platformLabel });
});

app.get('/upload', requireWorker, (req, res) => {
  res.render('upload', { worker: req.worker, platforms: parsers.PLATFORMS, error: null });
});

app.post('/upload', requireWorker, (req, res, next) => {
  upload.single('file')(req, res, async (err) => {
    if (err) {
      return res.status(400).render('upload', { worker: req.worker, platforms: parsers.PLATFORMS, error: err.message });
    }
    if (!req.file) {
      return res.status(400).render('upload', { worker: req.worker, platforms: parsers.PLATFORMS, error: 'Please choose a file to upload.' });
    }
    try {
      const platform = PLATFORM_KEYS.includes(req.body.platform) ? req.body.platform : 'other';
      const { text, warning } = await ocr.extractText(req.file.buffer, req.file.mimetype);
      const parsed = (await llm.extractFieldsViaLLM(text)) || parsers.parse(platform, text);
      const source_hash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');

      const earning = db.createEarning({
        worker_id: req.worker.id,
        platform,
        amount: parsed.amount,
        period_label: parsed.period_label,
        orders_count: parsed.orders_count,
        payout_date: parsed.payout_date,
        source_filename: req.file.originalname,
        source_hash,
        raw_text: text,
      });

      const ext = EXT_BY_MIME[req.file.mimetype];
      const storedName = `${earning.id}${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, storedName), req.file.buffer);
      db.setEarningStoredPath(earning.id, storedName);

      const qs = warning ? `?warning=${encodeURIComponent(warning)}` : '';
      res.redirect(`/earnings/${earning.id}/review${qs}`);
    } catch (e) {
      next(e);
    }
  });
});

function loadOwnEarning(req, res) {
  const earning = db.getEarning(req.params.id);
  if (!earning || earning.worker_id !== req.worker.id) {
    res.status(404).render('error', { message: 'Earnings record not found.', worker: req.worker });
    return null;
  }
  return earning;
}

app.get('/earnings/:id/review', requireWorker, (req, res) => {
  const earning = loadOwnEarning(req, res);
  if (!earning) return;
  res.render('review', { worker: req.worker, earning, platforms: parsers.PLATFORMS, warning: req.query.warning || null });
});

app.post('/earnings/:id/review', requireWorker, (req, res) => {
  const earning = loadOwnEarning(req, res);
  if (!earning) return;
  const amount = req.body.amount === '' ? null : parseFloat(req.body.amount);
  const orders_count = req.body.orders_count === '' ? null : parseInt(req.body.orders_count, 10);
  db.updateEarning(earning.id, {
    platform: req.body.platform,
    amount: Number.isFinite(amount) ? amount : null,
    period_label: req.body.period_label || null,
    orders_count: Number.isFinite(orders_count) ? orders_count : null,
    payout_date: req.body.payout_date || null,
  });
  res.redirect('/dashboard');
});

app.get('/earnings/:id/file', requireWorker, (req, res) => {
  const earning = loadOwnEarning(req, res);
  if (!earning) return;
  if (!earning.stored_path) {
    return res.status(404).render('error', { message: 'Original file not available.', worker: req.worker });
  }
  res.sendFile(path.join(UPLOADS_DIR, earning.stored_path));
});

app.get('/report/new', requireWorker, (req, res) => {
  res.render('report-new', { worker: req.worker });
});

app.post('/report/new', requireWorker, (req, res) => {
  const periodStart = req.body.period_start || null;
  const periodEnd = req.body.period_end || null;
  const earnings = db.listEarningsForWorker(req.worker.id, { periodStart, periodEnd });
  const rpt = report.generateReport({ worker: req.worker, earnings, periodStart, periodEnd });
  res.redirect(`/report/${rpt.id}`);
});

// Reports are shareable by link (the id is an unguessable UUID) so a lender
// can open/verify them without the worker's own session — same trust model
// as handing over a PDF.
app.get('/report/:id', (req, res) => {
  const rpt = db.getReport(req.params.id);
  if (!rpt) return res.status(404).render('error', { message: 'Report not found.', worker: currentWorker(req) });
  const worker = db.getWorker(rpt.worker_id);
  const canonicalRecord = JSON.parse(rpt.canonical_json);
  const aggregateData = report.aggregate(canonicalRecord.earnings);
  res.render('report', { worker, report: rpt, canonicalRecord, aggregateData, platformLabel: report.platformLabel });
});

app.get('/report/:id/pdf', async (req, res, next) => {
  try {
    const rpt = db.getReport(req.params.id);
    if (!rpt) return res.status(404).render('error', { message: 'Report not found.', worker: currentWorker(req) });
    const worker = db.getWorker(rpt.worker_id);
    const canonicalRecord = JSON.parse(rpt.canonical_json);
    const aggregateData = report.aggregate(canonicalRecord.earnings);
    const buf = await report.renderPdf({ worker, report: rpt, aggregateData });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="income-proof-${rpt.id.slice(0, 8)}.pdf"`);
    res.send(buf);
  } catch (e) {
    next(e);
  }
});

app.get('/report/:id/verify', (req, res) => {
  const result = report.verifyReport(req.params.id);
  if (!result) return res.status(404).render('error', { message: 'Report not found.', worker: currentWorker(req) });
  res.render('verify', { result, worker: currentWorker(req) });
});

app.use((req, res) => {
  res.status(404).render('error', { message: 'Page not found.', worker: currentWorker(req) });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { message: 'Unexpected server error. Please try again.', worker: currentWorker(req) });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`Gig income proof running at http://localhost:${PORT}`));
}

module.exports = app;
