// ponytail: Phase 2 stub. Not implemented — no AA sandbox account exists yet,
// and building against a guessed API would be worse than an honest gap.
//
// Roadmap for real integration:
//   1. Register as an FIU (Financial Information User) with an Account
//      Aggregator (Sahamati network member — Setu, Finvu, or OneMoney all
//      have sandbox environments).
//   2. There is no "gig platform earnings" FI type in the AA spec today.
//      The realistic path is: request the DEPOSIT / TRANSACTIONS FI type for
//      the worker's bank account(s), pull the consented statement, and match
//      NEFT/UPI/IMPS credit narrations against known platform identifiers
//      (e.g. "SWIGGY", "OLAMONEY", "URBANCLAP"/"URBANCOMPANY") to recover
//      per-platform payout amounts and dates — bank-attested, not OCR'd.
//   3. Each matched transaction becomes an earnings row identical in shape to
//      a manual-upload row (see src/db.js createEarning), but with
//      verification_method: 'account_aggregator' instead of 'manual_ocr'.
//      Because src/report.js only reads that common shape, aggregation,
//      hashing, and PDF export need zero changes when this lands.
//
// Until then, every earnings row in this app comes from manual upload + OCR.

class NotImplementedError extends Error {}

async function requestConsent({ workerId, fiTypes, purpose }) {
  throw new NotImplementedError(
    'Account Aggregator consent flow is not implemented yet. See src/aa/connector.js for the integration roadmap.'
  );
}

async function fetchFIData({ consentHandle, workerId }) {
  throw new NotImplementedError(
    'Account Aggregator data fetch is not implemented yet. See src/aa/connector.js for the integration roadmap.'
  );
}

module.exports = { requestConsent, fetchFIData, NotImplementedError };
