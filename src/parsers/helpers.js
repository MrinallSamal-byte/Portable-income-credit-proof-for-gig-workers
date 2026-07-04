// Heuristic field extraction from OCR'd gig-app earnings screens.
// OCR text is messy and app layouts vary, so these are best-effort finds —
// the review step in the UI lets the worker correct whatever's wrong or missing.

function parseAmount(raw) {
  const cleaned = raw.replace(/[,\s]/g, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

const CURRENCY_NUMBER = /(?:₹|rs\.?|inr)\s*([\d][\d,]*(?:\.\d{1,2})?)/i;
const BARE_NUMBER = /([\d][\d,]*(?:\.\d{1,2})?)/;

// Find a currency amount on a line matching one of `keywords`, checking the
// matched line first then the following line (OCR/layout often splits a
// label from its value across two lines).
function extractAmountNear(text, keywords) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!keywords.some((kw) => line.toLowerCase().includes(kw))) continue;
    const here = line.match(CURRENCY_NUMBER) || line.match(BARE_NUMBER);
    if (here) return parseAmount(here[1]);
    const next = lines[i + 1];
    if (next) {
      const there = next.match(CURRENCY_NUMBER) || next.match(BARE_NUMBER);
      if (there) return parseAmount(there[1]);
    }
  }
  return null;
}

// Fallback: largest currency-marked figure anywhere in the text.
function extractLargestAmount(text) {
  const matches = [...text.matchAll(new RegExp(CURRENCY_NUMBER, 'gi'))];
  const amounts = matches.map((m) => parseAmount(m[1])).filter((n) => n !== null);
  if (amounts.length === 0) return null;
  return Math.max(...amounts);
}

function extractCountNear(text, keywords) {
  const lines = text.split('\n');
  for (const line of lines) {
    const lower = line.toLowerCase();
    if (!keywords.some((kw) => lower.includes(kw))) continue;
    const m = line.match(/(\d+)/);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
const DATE_RANGE_RE = new RegExp(
  `(\\d{1,2}\\s*(?:${MONTHS})[a-z]*\\s*\\d{0,4})\\s*(?:-|to|–)\\s*(\\d{1,2}\\s*(?:${MONTHS})[a-z]*\\s*\\d{0,4})`,
  'i'
);
const SINGLE_DATE_RE = new RegExp(`\\d{1,2}\\s*(?:${MONTHS})[a-z]*\\s*\\d{2,4}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}`, 'i');

function extractPeriodLabel(text) {
  const range = text.match(DATE_RANGE_RE);
  if (range) return `${range[1].trim()} - ${range[2].trim()}`;
  const weekly = text.match(/this week|last week|this month|last month/i);
  if (weekly) return weekly[0];
  return null;
}

function extractDateNear(text, keywords) {
  const lines = text.split('\n');
  for (const line of lines) {
    const lower = line.toLowerCase();
    if (!keywords.some((kw) => lower.includes(kw))) continue;
    const m = line.match(SINGLE_DATE_RE);
    if (m) return m[0];
  }
  return null;
}

module.exports = {
  parseAmount,
  extractAmountNear,
  extractLargestAmount,
  extractCountNear,
  extractPeriodLabel,
  extractDateNear,
};
