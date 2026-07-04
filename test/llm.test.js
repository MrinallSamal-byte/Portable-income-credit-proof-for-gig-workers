const test = require('node:test');
const assert = require('node:assert/strict');
const { coerceFields, extractFieldsViaLLM } = require('../src/llm');

test('coerceFields keeps well-typed values as-is', () => {
  const r = coerceFields({ amount: 8540, period_label: '1 Jun - 7 Jun', orders_count: 132, payout_date: '8 Jun 2026' });
  assert.deepEqual(r, { amount: 8540, period_label: '1 Jun - 7 Jun', orders_count: 132, payout_date: '8 Jun 2026' });
});

test('coerceFields nulls out missing or wrong-typed fields instead of throwing', () => {
  const r = coerceFields({ amount: 'not a number', period_label: '', orders_count: 12.5, payout_date: null });
  assert.deepEqual(r, { amount: null, period_label: null, orders_count: null, payout_date: null });
});

test('coerceFields handles a completely empty object', () => {
  const r = coerceFields({});
  assert.deepEqual(r, { amount: null, period_label: null, orders_count: null, payout_date: null });
});

test('extractFieldsViaLLM returns null without making a network call when GROQ_API_KEY is unset', async () => {
  const original = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    const result = await extractFieldsViaLLM('Total Earnings Rs 8540');
    assert.equal(result, null);
  } finally {
    if (original !== undefined) process.env.GROQ_API_KEY = original;
  }
});

test('extractFieldsViaLLM returns null for empty text', async () => {
  process.env.GROQ_API_KEY = 'test-key-not-real';
  const result = await extractFieldsViaLLM('   ');
  assert.equal(result, null);
});
