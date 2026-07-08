# Gig Income & Credit Proof

A portable, verifiable income record for gig workers — built for workers who earn across
Swiggy, Ola, Urban Company, and similar platforms but have no single record a lender will trust.

## Why

India's gig workforce grew from ~7.7 million (FY21) to ~12 million (FY25). The Economic
Survey (Jan 2026) flagged thin-file credit access as an unresolved problem for the sector —
close to 40% of workers earn under Rs 15,000/month with no financial cushion. Lenders build
one-off underwriting integrations per platform; workers own nothing portable. See `/about` in
the running app for the fuller pitch.

## What this MVP does

1. Worker uploads a screenshot (PNG/JPG) or PDF of an earnings summary from any platform.
2. The app extracts text automatically — OCR (`tesseract.js`) for images, direct text
   extraction (`pdfjs-dist`) for text-based PDFs — then pulls out amount, period, order/trip
   count, and payout date. If `GROQ_API_KEY` is set (see `.env.example`), an LLM
   (`openai/gpt-oss-120b` via Groq) does this extraction from the OCR'd text; otherwise it
   falls back to platform-tuned regex heuristics (`src/parsers/`). Either way, only text ever
   leaves the server — never the uploaded image itself.
3. The worker reviews and corrects the extracted fields (OCR/LLM extraction is an assist, not
   an oracle).
4. Records accumulate into one dashboard across all platforms, with per-platform and monthly
   totals.
5. The worker generates a report for any date range: a canonical JSON snapshot of the included
   records, SHA-256 hashed, rendered as a downloadable, shareable PDF.
6. Anyone with the report link (a lender) can view it and hit "Verify" to check (a) the report
   record itself hasn't been altered, and (b) — if they're signed in as the report's owner —
   whether the underlying earnings rows it cites have been edited since generation.

## Architecture

```
server.js              Express app, routes, sign-in flow
api/index.js             Vercel serverless entrypoint (re-exports server.js)
src/supabaseClient.js     fresh Supabase JS client per call (never a shared singleton — see below)
src/auth.js               cookie session (access/refresh tokens), requireAuth/requireWorker middleware
src/db.js                 Postgres queries via supabase-js, RLS-scoped to the caller's own session
src/storage.js            Supabase Storage (private bucket, folder-per-worker RLS)
src/ocr.js                tesseract.js (images) / pdfjs-dist (text PDFs)
src/llm.js                optional LLM field extraction (Groq) — falls back to src/parsers/
src/parsers/              per-platform regex extraction (swiggy, ola, urban_company, generic)
src/report.js             canonical JSON, SHA-256 hashing, aggregation, PDF rendering, verification
src/aa/connector.js        Phase 2 stub — Account Aggregator integration roadmap
views/, public/            EJS templates + plain CSS, no frontend build step
```

Data lives entirely in Supabase (Postgres + Storage + Auth) — there's no local disk state, which
is what makes this deployable to a serverless platform like Vercel at all.

## Backend: Supabase

Tables (`workers`, `earnings`, `reports`) live in `public`, RLS enabled on all three, keyed to
`auth.uid()`. `workers.id` references `auth.users(id)` directly (one profile row per signed-in
user). `reports` has a public-read policy (`to authenticated, anon using (true)`) — that's the
"shareable by link" model: the report id is an unguessable UUID, same trust model as handing
someone a PDF. `earnings` has no anon policy, so the deeper "did the source data change"
verification check only runs when the viewer is signed in as that report's owner (see
`src/report.js`'s `checkSourceRecords` option) — otherwise RLS would make every row look
"deleted" to an anonymous viewer, a false tamper signal.

Uploaded screenshots/PDFs go to a private Storage bucket (`earnings-uploads`) at
`<worker_id>/<earning_id>.<ext>`; the RLS policy checks that leading path segment against
`auth.uid()`.

The app never uses a `service_role` key — every query runs as the signed-in user via their own
JWT, so Postgres RLS is the actual enforcement layer, not application code bypassing it.

## Auth

Two passwordless ways in, both via Supabase Auth (same session, same RLS enforcement):

- **Sign in with Google** (`/login/google`) — Supabase's hosted OAuth flow; no email is sent, so
  it works even when SMTP isn't configured. Enable it in the Supabase dashboard: Authentication →
  Sign In / Providers → Google, with an OAuth client ID/secret from any Google Cloud project
  (APIs & Services → Credentials → Create OAuth client ID → Web application, with
  `https://<project-ref>.supabase.co/auth/v1/callback` as the authorized redirect URI).
- **Email OTP** — a one-time code/link by email. Note: if the project has a custom SMTP server
  configured in Supabase with bad credentials, the send fails with SMTP `535` ("Error sending
  magic link email") — fix the credentials or disable custom SMTP to fall back to Supabase's
  built-in (rate-limited, dev-grade) mailer.

Two one-time setup steps in the Supabase dashboard (Authentication) are required for the email
flow to work:

1. **URL Configuration → Redirect URLs**: add `http://localhost:3000/auth/callback` for local
   dev, and your deployed URL's `/auth/callback` once hosted. Supabase only allows redirects to
   URLs on this list.
2. *(Optional)* **Email Templates → Magic Link**: add `{{ .Token }}` to the template if you want
   the "enter a 6-digit code" flow to show a real code. Without this step, sign-in still works
   fully — clicking the emailed link is the default path (see `views/auth-callback.ejs`), and
   needs no template changes.

Set `APP_URL` in `.env` (defaults to `http://localhost:3000`) so the emailed link points back at
your own app.

## Running it

```
npm install
cp .env.example .env   # fill in SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY from your project's API settings
npm start
```

Open http://localhost:3000 — sign in with your email (a one-time code/link is sent), fill in
name + phone once, then upload earnings statements and generate a report.

## Deploying to Vercel

The app has no local-disk dependency (data is in Supabase), so it deploys as-is:

```
vercel
```

`vercel.json` routes all traffic through `api/index.js`, which just re-exports the Express app.
Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `APP_URL` (your Vercel deployment URL), and
optionally `GROQ_API_KEY` as environment variables in the Vercel project settings — `.env` isn't
deployed (it's gitignored). Add `<your-vercel-url>/auth/callback` to the Supabase redirect URL
allow-list (see Auth above) once you know the deployed URL.

Note: Vercel functions cap request bodies at 4.5 MB, so the upload limit here is set to 4 MB
(`server.js`) — comfortably enough for a screenshot or a text-based PDF statement, but if you
ever need to accept larger files, route uploads directly to Supabase Storage from the browser
instead of proxying them through the function.

**Watch out for native npm dependencies here.** The first deploy crashed with
`FUNCTION_INVOCATION_FAILED` because `pdf-parse@2.x` unconditionally `require()`s
`@napi-rs/canvas` — a platform-specific native binary — at module load, purely to expose a
`getText()` method that never touched canvas at all. That native module didn't survive Vercel's
function bundling, so the whole function crashed on cold start before Express even ran. Fixed by
switching to `pdfjs-dist` directly (which degrades gracefully to text-only mode when its own
optional canvas dependency is absent — `.npmrc`'s `omit=optional` makes sure it always is). If
you add a new dependency later and it works locally but the deployed function crashes
immediately, check for exactly this pattern first: `require()`-time native/platform-specific
modules pulled in by something you only use for a small slice of its API.

## LLM-assisted extraction (optional)

Copy `.env.example` to `.env` and set `GROQ_API_KEY` to enable it — get a free key at
[console.groq.com](https://console.groq.com). Without it, the app still works fully, using the
regex parsers instead. `GEMINI_API_KEY` / `OPENROUTER_API_KEY` are accepted in `.env` but not
wired to anything yet (kept for a possible future vision-based extraction path or fallback
chain — see `src/llm.js`).

## Testing

```
npm test
```

Runs on Node's built-in test runner (`node:test`) — no test framework dependency, no network
calls. `src/db.js` and `src/report.js`'s DB-touching functions all take the Supabase client as
their first argument, so tests inject `test/fakeSupabase.js` — a minimal in-memory stand-in
scoped to exactly the query shapes this app uses (select/insert/update + eq/gte/lte/order) — to
test our own query logic (filters, allowed-field patching, malformed-id handling) without a live
connection. Coverage includes parser extraction per platform, OCR/PDF-text wiring (a real OCR
pass against a checked-in fixture image), LLM response validation, hash determinism, aggregation
math, PDF rendering, and — the important one — that editing a source earnings record after a
report is generated is detected by `/report/:id/verify`.

RLS policies themselves are verified separately, live, via SQL role/claim simulation
(`set local role authenticated; set local request.jwt.claims = ...`) during development — not
part of the automated suite, since that needs a live Supabase connection.

## Verification model — what "verified" means today

This is a self-hosted tamper-evidence check, not a third-party cryptographic signature:
verification recomputes the report's hash and re-checks the cited earnings rows against the
app's own database. It proves the record hasn't quietly changed since generation. It does
**not** prove the original numbers were true — that assurance is what bank-attested data (AA)
adds in Phase 2. Reports are labeled "Self-reported, OCR-assisted" so lenders read the trust
level correctly.

## Known limitations (deliberate scope, see `ponytail:` comments in code)

- Scanned/image-only PDFs aren't rasterized and OCR'd — only text-based PDFs and image
  screenshots are supported. A scanned PDF gets a friendly "fill this in manually" prompt.
- Monthly aggregation buckets by upload date, not a normalized pay-period calendar (the OCR'd
  period text is free-form and not reliably parseable to exact dates).
- Field extraction (LLM or regex fallback) is best-effort and platform layouts/phrasing vary —
  hence the mandatory review/correction step before anything is saved.
- No retry/backoff on the Groq call — one timeout or rate-limit and it silently falls back to
  regex for that upload. Fine for now; surfacing that to the worker explicitly (rather than
  silently degrading) would be a reasonable follow-up.
- Session cookies aren't rotated/short-lived beyond what Supabase's access token expiry already
  gives (~1 hour, auto-refreshed via the refresh token). Fine for this app's risk profile; a
  stricter deployment might add shorter-lived cookies or session revocation checks.

## Roadmap: Account Aggregator (Phase 2)

Manual upload is the bootstrap, not the destination. Plan (see `src/aa/connector.js`):

1. Register as an FIU with an Account Aggregator (Setu, Finvu, or OneMoney all have sandboxes
   on the Sahamati network).
2. There's no "gig platform earnings" FI type in the AA spec — the realistic path is
   requesting the worker's bank DEPOSIT/TRANSACTIONS FI type via consent, then matching
   NEFT/UPI/IMPS credit narrations against known platform identifiers (`SWIGGY`, `OLAMONEY`,
   `URBANCLAP`/`URBANCOMPANY`, ...) to recover bank-attested payout amounts and dates.
3. Matched transactions become earnings rows in the exact same shape as manual-upload rows,
   tagged `verification_method: 'account_aggregator'` instead of `'manual_ocr'`. Aggregation,
   hashing, and PDF export in `src/report.js` don't change — they only ever read that common
   shape.
