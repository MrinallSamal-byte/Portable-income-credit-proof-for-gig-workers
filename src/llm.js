// Optional smarter replacement for the regex parsers: sends OCR'd text (never
// the image itself) to Groq for structured field extraction. Falls back to
// regex parsing (src/parsers) automatically if no key is set, or the call
// fails/times out — this is an enhancement, not a dependency.
const MODEL = 'openai/gpt-oss-120b';
const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const TIMEOUT_MS = 10_000;

const SYSTEM_PROMPT = `You extract earnings fields from OCR'd text off a gig-economy platform's earnings screen (Swiggy/Ola/Urban Company/other). Respond with strict JSON only, matching exactly this shape, using null for anything not present in the text:
{"amount": number|null, "period_label": string|null, "orders_count": integer|null, "payout_date": string|null}
"amount" is the total earnings figure (no currency symbol/commas). "orders_count" is trips/orders/jobs/deliveries completed. "period_label" is the pay period as written (e.g. "1 Jun - 7 Jun", "this week"). "payout_date" is when the payout was/will be credited, as written in the text.`;

function coerceFields(raw) {
  const amount = typeof raw.amount === 'number' && Number.isFinite(raw.amount) ? raw.amount : null;
  const orders_count = Number.isInteger(raw.orders_count) ? raw.orders_count : null;
  const period_label = typeof raw.period_label === 'string' && raw.period_label.trim() ? raw.period_label.trim() : null;
  const payout_date = typeof raw.payout_date === 'string' && raw.payout_date.trim() ? raw.payout_date.trim() : null;
  return { amount, period_label, orders_count, payout_date };
}

// Returns the extracted fields, or null if unavailable/unusable (caller
// should fall back to regex parsing in that case).
async function extractFieldsViaLLM(text) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || !text || !text.trim()) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: text },
        ],
        response_format: { type: 'json_object' },
        temperature: 0,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    const fields = coerceFields(JSON.parse(content));
    // All-null means the LLM found nothing — let the regex parsers have a go
    // instead of treating an empty result as the answer.
    return Object.values(fields).every((v) => v === null) ? null : fields;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { extractFieldsViaLLM, coerceFields, MODEL };
