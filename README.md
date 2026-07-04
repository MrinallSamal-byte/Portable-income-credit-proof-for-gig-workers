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
   extraction (`pdf-parse`) for text-based PDFs — then pulls out amount, period, order/trip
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
   record itself hasn't been altered, and (b) none of the underlying earnings rows it cites have
   been edited since the report was generated.

## Architecture

```
server.js              Express app, routes, session cookie
src/db.js               node:sqlite (stdlib) — workers, earnings, reports
src/ocr.js               tesseract.js (images) / pdf-parse (text PDFs)
src/llm.js               optional LLM field extraction (Groq) — falls back to src/parsers/
src/parsers/             per-platform regex extraction (swiggy, ola, urban_company, generic)
src/report.js            canonical JSON, SHA-256 hashing, aggregation, PDF rendering, verification
src/aa/connector.js       Phase 2 stub — Account Aggregator integration roadmap
src/session.js            cookie-based worker identity (no password — see Limitations)
views/, public/           EJS templates + plain CSS, no frontend build step
```

No native/build-dependent packages: `node:sqlite` is Node's built-in SQLite (Node 22.5+),
`tesseract.js` runs its OCR engine in WASM (no system Tesseract install needed).

## Running it

Requires Node 22.5 or newer (built-in `node:sqlite`).

```
npm install
npm start
```

Open http://localhost:3000 — it'll prompt you to create a worker profile (name + phone, no
password), then you can upload earnings statements and generate a report.

### LLM-assisted extraction (optional)

Copy `.env.example` to `.env` and set `GROQ_API_KEY` to enable it — get a free key at
[console.groq.com](https://console.groq.com). Without it, the app still works fully, using the
regex parsers instead. `GEMINI_API_KEY` / `OPENROUTER_API_KEY` are accepted in `.env` but not
wired to anything yet (kept for a possible future vision-based extraction path or fallback
chain — see `src/llm.js`).

## Testing

```
npm test
```

Runs on Node's built-in test runner (`node:test`) — no test framework dependency. Covers
parser extraction per platform, OCR/PDF-text wiring (including a real OCR pass against a
checked-in fixture image), LLM response validation/coercion (offline — no network calls in the
suite), hash determinism, aggregation math, PDF rendering, and — the important one — that
editing a source earnings record after a report is generated is detected by
`/report/:id/verify`.

## Verification model — what "verified" means today

This is a self-hosted tamper-evidence check, not a third-party cryptographic signature:
verification recomputes the report's hash and re-checks the cited earnings rows against the
app's own database. It proves the record hasn't quietly changed since generation. It does
**not** prove the original numbers were true — that assurance is what bank-attested data (AA)
adds in Phase 2. Reports are labeled "Self-reported, OCR-assisted" so lenders read the trust
level correctly.

## Known limitations (deliberate MVP scope, see `ponytail:` comments in code)

- No password auth — a worker's cookie is their identity. Fine for a single-user demo; a real
  deployment needs real auth (or gets identity assurance for free from AA consent in Phase 2).
- Scanned/image-only PDFs aren't rasterized and OCR'd — only text-based PDFs and image
  screenshots are supported. A scanned PDF gets a friendly "fill this in manually" prompt.
- Monthly aggregation buckets by upload date, not a normalized pay-period calendar (the OCR'd
  period text is free-form and not reliably parseable to exact dates).
- Field extraction (LLM or regex fallback) is best-effort and platform layouts/phrasing vary —
  hence the mandatory review/correction step before anything is saved.
- No retry/backoff on the Groq call — one timeout or rate-limit and it silently falls back to
  regex for that upload. Fine for a demo; a production version would want to surface that to
  the worker rather than silently degrading.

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
