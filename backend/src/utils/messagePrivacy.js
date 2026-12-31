'use strict';

// General-message privacy helper. Run it before persistence and before any
// external model call. The original SMS is used only in memory for rules.
const redactSensitiveData = (input = '') => {
  let text = String(input);

  // Redact a code near an OTP / verification-code label, including the common
  // "Your OTP for login is 123456" and "OTP: 123456" formats.
  text = text.replace(
    /\b((?:otp|one[- ]time password|verification code|security code)\b[^.!?\n]{0,70}?)(\b\d{4,8}\b)/gi,
    '$1[CODE REDACTED]'
  );
  text = text.replace(
    /\b\d{4,8}\s+is\s+(?:your\s+)?(?:otp|one[- ]time password|verification code)\b/gi,
    '[CODE REDACTED] is your OTP'
  );

  // Mask sensitive balances but preserve ordinary transaction amounts.
  text = text.replace(/\b((?:available\s+balance|avl\.?\s*bal(?:ance)?|balance)\b\s*(?:is|:|=)?\s*)(?:₹|rs\.?|inr)?\s*[\d,]+(?:\.\d{1,2})?/gi, '$1[BALANCE REDACTED]');
  text = text.replace(/\b((?:cvv|cvc|upi\s+pin|atm\s+pin|pin)\b[^.!?\n]{0,35}?)(\b\d{3,6}\b)/gi, '$1[PIN/CVV REDACTED]');

  // Mask common Indian identity and payment identifiers.
  text = text.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[PAN REDACTED]');
  text = text.replace(/\+\d{1,3}(?:[\s().-]*\d){7,14}\b/g, '[PHONE REDACTED]');
  text = text.replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[PHONE REDACTED]');
  text = text.replace(/\b\d{12}\b/g, '[ID REDACTED]');
  text = text.replace(/\b\d{13,19}\b/g, '[CARD/ID REDACTED]');
  text = text.replace(
    /\b((?:a\/c|acct|account|card)\s*(?:no\.?|number|#)?\s*[:#-]?\s*)(?:x{2,}[\s-]*\d{2,}|\d[\d -]{5,18}\d)\b/gi,
    '$1[ACCOUNT/CARD REDACTED]'
  );
  text = text.replace(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, '[EMAIL/UPI REDACTED]');
  // UPI handles vary by bank/provider (for example @axl and @okicici).
  // Email addresses have already been masked above, so a remaining local@handle
  // token without a dotted email domain is treated as a payment ID.
  text = text.replace(/\b[a-z0-9][a-z0-9._-]*@[a-z][a-z0-9-]{1,}\b/gi, '[UPI ID REDACTED]');

  // Keep the fact that a link existed, but not its path, query string, or token.
  text = text.replace(/\bhttps?:\/\/[^\s]+|\bwww\.[^\s]+/gi, '[LINK REDACTED]');
  // Handle bare domains with arbitrary alphabetic TLDs (including shorteners
  // such as bit.ly and newer TLDs such as .xyz), not only a fixed allow-list.
  text = text.replace(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b(?:[/?#][^\s]*)?/gi, '[LINK REDACTED]');

  return text.slice(0, 2000);
};

module.exports = { redactSensitiveData };
