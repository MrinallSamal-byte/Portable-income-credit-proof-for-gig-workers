const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../src/parsers');

test('swiggy: extracts amount, orders, period from a typical earnings screen', () => {
  const text = [
    'Swiggy Delivery Partner',
    '1 Jun - 7 Jun',
    'Total Earnings',
    '₹8,540',
    '132 orders completed',
    'Payout date: 8 Jun 2026',
  ].join('\n');
  const r = parse('swiggy', text);
  assert.equal(r.amount, 8540);
  assert.equal(r.orders_count, 132);
  assert.equal(r.period_label, '1 Jun - 7 Jun');
  assert.equal(r.payout_date, '8 Jun 2026');
});

test('ola: extracts amount and trips when label and value are on the same line', () => {
  const text = 'Total earnings Rs. 15230\n47 trips completed this week';
  const r = parse('ola', text);
  assert.equal(r.amount, 15230);
  assert.equal(r.orders_count, 47);
  assert.equal(r.period_label, 'this week');
});

test('urban_company: extracts amount and jobs count', () => {
  const text = 'Total earning\nINR 22,100\nJobs completed: 19';
  const r = parse('urban_company', text);
  assert.equal(r.amount, 22100);
  assert.equal(r.orders_count, 19);
});

test('generic fallback: handles an unknown platform with broad keywords', () => {
  const text = 'Weekly income summary\nPayout: Rs 4,000\n12 deliveries';
  const r = parse('other', text);
  assert.equal(r.amount, 4000);
  assert.equal(r.orders_count, 12);
});

test('falls back to largest currency figure when no keyword line matches', () => {
  const text = 'Some header\n₹120 tip\n₹9,999 shown elsewhere\nfooter text';
  const r = parse('swiggy', text);
  assert.equal(r.amount, 9999);
});

test('returns nulls (not throws) when text has no recognizable fields', () => {
  const r = parse('swiggy', 'garbled unrelated ocr noise');
  assert.equal(r.amount, null);
  assert.equal(r.orders_count, null);
  assert.equal(r.period_label, null);
  assert.equal(r.payout_date, null);
});
