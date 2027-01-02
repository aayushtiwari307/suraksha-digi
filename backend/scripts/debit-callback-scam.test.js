'use strict';

const assert = require('assert');
const { classifyMessage, VERDICTS } = require('../src/utils/scamMessageRules');
const { redactSensitiveData } = require('../src/utils/messagePrivacy');

const suspiciousMessages = [
  {
    message: 'Rs 9999 debited from your account. Call 9876543210 immediately to reverse this transaction.',
    reasonCode: 'suspicious_debit_callback',
  },
  {
    message: 'Rs 50000 deducted. Contact this number immediately to recover your money.',
    reasonCode: 'suspicious_debit_callback',
  },
  {
    message: 'Your bank account has been blocked. Call 9876543210 to reactivate it.',
    reasonCode: 'kyc_action_link',
  },
];

for (const item of suspiciousMessages) {
  const redacted = redactSensitiveData(item.message);
  assert.ok(!/9876543210/.test(redacted), 'Phone numbers must be redacted before analysis');
  const result = classifyMessage(redacted);
  assert.strictEqual(result.verdict, VERDICTS.SUSPICIOUS);
  assert.ok(result.reasonCodes.includes(item.reasonCode));
}

const safeBankNotice = redactSensitiveData(
  "Rs 500 debited from A/c XX1234. If this was not you, contact official customer care through your bank's official app. Never share your OTP or PIN."
);
const safeResult = classifyMessage(safeBankNotice);
assert.strictEqual(safeResult.verdict, VERDICTS.NO_WARNING_SIGNS);

const personalConversation = redactSensitiveData('I paid Rs 500 for dinner yesterday.');
assert.strictEqual(classifyMessage(personalConversation).verdict, VERDICTS.NO_WARNING_SIGNS);

console.log('PASS | redacted fake debit callback and account-reactivation messages are suspicious');
console.log('PASS | official bank security disclaimer remains informational');
console.log('PASS | ordinary personal money conversation is not promoted to a scam verdict');
