try { process.loadEnvFile(); } catch { /* no .env file — Supabase env vars must come from the process environment instead */ }

const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');

const db = require('./src/db');
const ocr = require('./src/ocr');
const parsers = require('./src/parsers');
const llm = require('./src/llm');
const report = require('./src/report');
const storage = require('./src/storage');
const { getRequestContext, setSessionCookies, clearSessionCookies, requireAuth, requireWorker } = require('./src/auth');
const { createSupabaseClient } = require('./src/supabaseClient');

const EXT_BY_MIME = { 'image/png': '.png', 'image/jpeg': '.jpg', 'application/pdf': '.pdf' };
const PLATFORM_KEYS = parsers.PLATFORMS.map((p) => p.key);

const app = express();
// 4 MB, not 10: Vercel serverless functions hard-cap request bodies at 4.5 MB.
// Earnings screenshots/PDF statements are comfortably under this in practice.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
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

// For pages that render the nav bar but aren't behind requireWorker.
async function currentWorkerForNav(req, res) {
  const { supabase, user } = await getRequestContext(req, res);
  if (!user) return null;
  return db.getWorker(supabase, user.id);
}

app.get('/', async (req, res) => {
  const { user } = await getRequestContext(req, res);
  if (user) return res.redirect('/dashboard');
  res.render('home');
});

app.get('/about', async (req, res) => {
  res.render('about', { worker: await currentWorkerForNav(req, res) });
});

app.get('/login', async (req, res) => {
  const { user } = await getRequestContext(req, res);
  if (user) return res.redirect('/dashboard');
  res.render('login', { error: null });
});

const APP_URL = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;

async function landingPageFor(supabase, userId) {
  const worker = await db.getWorker(supabase, userId);
  return worker ? '/dashboard' : '/profile/new';
}

app.post('/login', async (req, res, next) => {
  try {
    const email = (req.body.email || '').trim();
    if (!email) return res.status(400).render('login', { error: 'Email is required.' });

    const supabase = createSupabaseClient();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, emailRedirectTo: `${APP_URL}/auth/callback` },
    });
    if (error) return res.status(400).render('login', { error: error.message });

    res.render('login-verify', { email, error: null });
  } catch (e) {
    next(e);
  }
});

// "Continue with Google" — Supabase's hosted OAuth flow, no email involved.
// Google hands off to Supabase, which redirects back to /auth/callback with
// tokens in the URL fragment — the exact same completion path the emailed
// magic link uses, so no new callback handling is needed. Requires the Google
// provider to be enabled in the Supabase dashboard (see README).
app.get('/login/google', (req, res) => {
  const redirectTo = encodeURIComponent(`${APP_URL}/auth/callback`);
  res.redirect(`${process.env.SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${redirectTo}`);
});

// Two ways to complete sign-in, both from the same signInWithOtp call above:
//  1. Click the emailed link -> Supabase verifies it -> redirects here with
//     tokens in the URL fragment -> views/auth-callback.ejs's inline script
//     posts them to POST /auth/callback below. Works with zero email
//     template configuration (see README).
//  2. Type the 6-digit code from the email into /login/verify -- only shows
//     a real code if the account owner has added {{ .Token }} to their
//     Magic Link template in the Supabase dashboard (optional upgrade).
app.get('/auth/callback', (req, res) => {
  res.render('auth-callback');
});

app.post('/auth/callback', express.json(), async (req, res, next) => {
  try {
    const { access_token, refresh_token } = req.body;
    if (!access_token || !refresh_token) return res.status(400).json({ error: 'Missing session tokens.' });

    const supabase = createSupabaseClient();
    const { data, error } = await supabase.auth.setSession({ access_token, refresh_token });
    if (error || !data.session) return res.status(400).json({ error: error?.message || 'Invalid session.' });

    setSessionCookies(res, data.session);
    res.json({ redirect: await landingPageFor(supabase, data.session.user.id) });
  } catch (e) {
    next(e);
  }
});

app.post('/login/verify', async (req, res, next) => {
  const email = (req.body.email || '').trim();
  try {
    const token = (req.body.token || '').trim();
    const supabase = createSupabaseClient();
    const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
    if (error || !data.session) {
      return res.status(400).render('login-verify', { email, error: error?.message || 'Invalid or expired code.' });
    }

    setSessionCookies(res, data.session);
    res.redirect(await landingPageFor(supabase, data.session.user.id));
  } catch (e) {
    next(e);
  }
});

app.get('/logout', async (req, res, next) => {
  try {
    const { supabase, user } = await getRequestContext(req, res);
    if (user) await supabase.auth.signOut();
    clearSessionCookies(res);
    res.redirect('/login');
  } catch (e) {
    next(e);
  }
});

app.get('/profile/new', requireAuth, async (req, res) => {
  const existing = await db.getWorker(req.supabase, req.user.id);
  if (existing) return res.redirect('/dashboard');
  res.render('profile-new', { error: null });
});

app.post('/profile/new', requireAuth, async (req, res, next) => {
  try {
    const name = (req.body.name || '').trim();
    const phone = (req.body.phone || '').trim();
    if (!name || !phone) {
      return res.status(400).render('profile-new', { error: 'Name and phone are both required.' });
    }
    await db.createWorkerProfile(req.supabase, { id: req.user.id, name, phone });
    res.redirect('/dashboard');
  } catch (e) {
    next(e);
  }
});

app.get('/dashboard', requireWorker, async (req, res, next) => {
  try {
    const earnings = await db.listEarningsForWorker(req.supabase, req.worker.id);
    const aggregateData = report.aggregate(earnings);
    res.render('dashboard', { worker: req.worker, earnings, aggregateData, platformLabel: report.platformLabel });
  } catch (e) {
    next(e);
  }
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

      const earning = await db.createEarning(req.supabase, {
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
      const storedPath = await storage.uploadEarningFile(req.supabase, {
        workerId: req.worker.id,
        earningId: earning.id,
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        ext,
      });
      await db.setEarningStoredPath(req.supabase, earning.id, storedPath);

      const qs = warning ? `?warning=${encodeURIComponent(warning)}` : '';
      res.redirect(`/earnings/${earning.id}/review${qs}`);
    } catch (e) {
      next(e);
    }
  });
});

// RLS already scopes earnings to their owner, so a cross-user id or a
// nonexistent one both just come back null here — both correctly read as 404.
async function loadOwnEarning(req, res) {
  const earning = await db.getEarning(req.supabase, req.params.id);
  if (!earning) {
    res.status(404).render('error', { message: 'Earnings record not found.', worker: req.worker });
    return null;
  }
  return earning;
}

app.get('/earnings/:id/review', requireWorker, async (req, res, next) => {
  try {
    const earning = await loadOwnEarning(req, res);
    if (!earning) return;
    res.render('review', { worker: req.worker, earning, platforms: parsers.PLATFORMS, warning: req.query.warning || null });
  } catch (e) {
    next(e);
  }
});

app.post('/earnings/:id/review', requireWorker, async (req, res, next) => {
  try {
    const earning = await loadOwnEarning(req, res);
    if (!earning) return;
    const amount = req.body.amount === '' ? null : parseFloat(req.body.amount);
    const orders_count = req.body.orders_count === '' ? null : parseInt(req.body.orders_count, 10);
    await db.updateEarning(req.supabase, earning.id, {
      // The DB CHECK constraint rejects unknown platforms with a raw 500;
      // keep the existing value instead when the posted one isn't valid.
      platform: PLATFORM_KEYS.includes(req.body.platform) ? req.body.platform : earning.platform,
      amount: Number.isFinite(amount) ? amount : null,
      period_label: req.body.period_label || null,
      orders_count: Number.isFinite(orders_count) ? orders_count : null,
      payout_date: req.body.payout_date || null,
    });
    res.redirect('/dashboard');
  } catch (e) {
    next(e);
  }
});

app.get('/earnings/:id/file', requireWorker, async (req, res, next) => {
  try {
    const earning = await loadOwnEarning(req, res);
    if (!earning) return;
    if (!earning.stored_path) {
      return res.status(404).render('error', { message: 'Original file not available.', worker: req.worker });
    }
    const buf = await storage.downloadEarningFile(req.supabase, earning.stored_path);
    const ext = path.extname(earning.stored_path).toLowerCase();
    const contentType = Object.entries(EXT_BY_MIME).find(([, e]) => e === ext)?.[0] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.send(buf);
  } catch (e) {
    next(e);
  }
});

app.get('/report/new', requireWorker, (req, res) => {
  res.render('report-new', { worker: req.worker });
});

// reports.period_start/end are Postgres `date` columns and the values also
// feed timestamp range filters — anything but YYYY-MM-DD would throw a raw 500.
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

app.post('/report/new', requireWorker, async (req, res, next) => {
  try {
    const periodStart = ISO_DATE_RE.test(req.body.period_start) ? req.body.period_start : null;
    const periodEnd = ISO_DATE_RE.test(req.body.period_end) ? req.body.period_end : null;
    const earnings = await db.listEarningsForWorker(req.supabase, req.worker.id, { periodStart, periodEnd });
    const rpt = await report.generateReport(req.supabase, { worker: req.worker, earnings, periodStart, periodEnd });
    res.redirect(`/report/${rpt.id}`);
  } catch (e) {
    next(e);
  }
});

// Reports are shareable by link (the id is an unguessable UUID) so a lender
// can open/verify them without the worker's own session — same trust model
// as handing over a PDF. Worker name/phone come from the report's own
// canonical_json snapshot, not a live `workers` lookup: RLS correctly doesn't
// let an anonymous caller read the workers table at all, and the snapshot
// already has everything this page needs.
app.get('/report/:id', async (req, res, next) => {
  try {
    const { supabase, user } = await getRequestContext(req, res);
    const rpt = await db.getReport(supabase, req.params.id);
    if (!rpt) return res.status(404).render('error', { message: 'Report not found.', worker: user && await db.getWorker(supabase, user.id) });
    const canonicalRecord = JSON.parse(rpt.canonical_json);
    const aggregateData = report.aggregate(canonicalRecord.earnings);
    res.render('report', { worker: canonicalRecord.worker, report: rpt, canonicalRecord, aggregateData, platformLabel: report.platformLabel });
  } catch (e) {
    next(e);
  }
});

app.get('/report/:id/pdf', async (req, res, next) => {
  try {
    const { supabase } = await getRequestContext(req, res);
    const rpt = await db.getReport(supabase, req.params.id);
    if (!rpt) return res.status(404).render('error', { message: 'Report not found.', worker: null });
    const canonicalRecord = JSON.parse(rpt.canonical_json);
    const aggregateData = report.aggregate(canonicalRecord.earnings);
    const buf = await report.renderPdf({ worker: canonicalRecord.worker, report: rpt, aggregateData });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="income-proof-${rpt.id.slice(0, 8)}.pdf"`);
    res.send(buf);
  } catch (e) {
    next(e);
  }
});

app.get('/report/:id/verify', async (req, res, next) => {
  try {
    const { supabase, user } = await getRequestContext(req, res);
    const rpt = await db.getReport(supabase, req.params.id);
    if (!rpt) return res.status(404).render('error', { message: 'Report not found.', worker: user && await db.getWorker(supabase, user.id) });
    const checkSourceRecords = Boolean(user && user.id === rpt.worker_id);
    const result = await report.verifyReport(supabase, req.params.id, { checkSourceRecords });
    res.render('verify', { result, worker: user && await db.getWorker(supabase, user.id) });
  } catch (e) {
    next(e);
  }
});

app.use(async (req, res) => {
  res.status(404).render('error', { message: 'Page not found.', worker: await currentWorkerForNav(req, res) });
});

app.use(async (err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { message: 'Unexpected server error. Please try again.', worker: await currentWorkerForNav(req, res).catch(() => null) });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`Gig income proof running at http://localhost:${PORT}`));
}

module.exports = app;
