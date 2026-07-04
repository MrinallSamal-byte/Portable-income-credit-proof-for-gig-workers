const h = require('./helpers');

// Fallback for any platform without a tuned parser (Zomato, Uber, Zepto,
// Porter, ...) — broader keyword net, same output shape.
function parse(text) {
  const amount = h.extractAmountNear(text, ['total earning', 'total payout', 'net earning', 'earning', 'income', 'payout']);
  const orders_count = h.extractCountNear(text, ['trip', 'order', 'job', 'deliver', 'ride', 'service', 'booking']);
  const period_label = h.extractPeriodLabel(text);
  const payout_date = h.extractDateNear(text, ['payout', 'paid on', 'credited']);

  return {
    amount: amount ?? h.extractLargestAmount(text),
    orders_count,
    period_label,
    payout_date,
  };
}

module.exports = { parse };
