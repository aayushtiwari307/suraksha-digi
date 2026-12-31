const cleanMessage = (message) => String(message || '')
  .replace(/\brs\./gi, 'Rs ')
  .replace(/(\d)\.(\d)/g, '$1$2');

const FAILED = /\b(?:transaction|txn|payment|transfer)\b[^.]{0,60}\b(?:failed|declined|unsuccessful|not processed)\b|\b(?:failed|declined)\b[^.]{0,30}\b(?:transaction|txn|payment)\b/i;
const PENDING = /\b(?:will|would|shall) be\s+(?:\w+\s+)?(?:debited|credited|deducted|refunded)\b|\bto be (?:debited|credited|deducted)\b|\b(?:refund|payment|transfer|transaction)\b[^.]{0,60}\b(?:initiated|pending|scheduled|approved)\b|\brequest(?:ed|ing)? money\b|\bhas requested\b/i;
const DONE = /\b(?:debited|credited|withdrawn|spent|paid|sent|received|transferred|deducted)\b|\bupi debit\b/i;
const ANCHOR = /\b(?:a\/c|acct|account|card|wallet)\b|\bupi\s*(?:ref|:|\/)\b|\b(?:utr|ref\s*no|refno)\b|[\w.-]+@[a-z]{2,}(?![\w.])|\bvia upi\b|\bupi debit\b|^\s*(?:you(?:'ve| have)?\s+)?(?:paid|sent)\s+(?:₹|rs\.?|inr)/i;

const getTransactionStatus = (message) => {
  const text = cleanMessage(message);
  if (FAILED.test(text)) return 'FAILED';
  if (PENDING.test(text)) return 'PENDING';
  if (DONE.test(text)) return ANCHOR.test(text) ? 'COMPLETED' : 'UNKNOWN';
  return 'INFORMATIONAL';
};

module.exports = { getTransactionStatus };
