const h = require('./helpers');

function parse(text) {
  const amount = h.extractAmountNear(text, ['total earning', 'total payout', 'net earning', 'earnings']);
  const orders_count = h.extractCountNear(text, ['job', 'service', 'booking']);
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
