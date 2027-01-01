'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { classifyMessage, VERDICTS } = require('../src/utils/scamMessageRules');
const { redactSensitiveData } = require('../src/utils/messagePrivacy');

const datasetPath = path.join(__dirname, '../eval/synthetic-dev.jsonl');
const rows = fs.readFileSync(datasetPath, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
let datasetPassed = 0;
for (const row of rows) {
  const result = classifyMessage(row.text);
  const passed = result.verdict === row.expectedVerdict;
  console.log(`${passed ? 'PASS' : 'FAIL'} | ${row.id} expected=${row.expectedVerdict} actual=${result.verdict}`);
  if (passed) datasetPassed += 1;
}
console.log(`\n=== GENERAL MESSAGE RULES SUMMARY ===\nCases: ${rows.length}\nPassed: ${datasetPassed}/${rows.length}`);
assert.strictEqual(datasetPassed, rows.length, 'General-message rules must match the current synthetic dev examples.');

assert.strictEqual(classifyMessage('Do not share your screen or provide remote access to anyone.').verdict, VERDICTS.NO_WARNING_SIGNS);
assert.strictEqual(classifyMessage('We will never ask you to share your OTP, but you must share your OTP now to avoid suspension.').verdict, VERDICTS.HIGH_RISK);
console.log('PASS | remote-access disclaimer is not flagged, but a real demand after a contrastive pivot is flagged');
// URL shorteners and newer generic TLDs must reach the suspicious-link rules.
// Otherwise an OTP message with a short link could be treated as a routine
// OTP delivery and skip Gemini classification.
for (const text of [
  'Your parcel is waiting. Open bit.ly/short and enter delivery information to arrange redelivery.',
  'Your parcel is waiting. Open example.xyz/track and enter delivery information to arrange redelivery.',
  'Your OTP for account login is 123456. Visit bit.ly/verify and enter your code.',
]) {
  assert.strictEqual(
    classifyMessage(text).verdict,
    VERDICTS.SUSPICIOUS,
    'A short/new-TLD link requesting action must not be treated as a routine message.'
  );
}
console.log('PASS | shortened and newer-TLD links are detected by scam rules');

assert.strictEqual(
  classifyMessage('Your parcel is waiting. Open [LINK REDACTED] and enter delivery information to arrange redelivery.').verdict,
  VERDICTS.SUSPICIOUS,
  'A locally redacted URL marker must preserve link evidence for backend classification.'
);
console.log('PASS | backend scam rules recognize locally redacted link evidence');

const sensitive = 'Your OTP for net banking login is 812734. PIN: 4321. Call 9876543210 or +1 415 555 2671. A/c XX1234. Card 4111111111111111. PAN ABCDE1234F. UPI ramesh@okaxis, merchant@axl and store@okicici. Mail aayush@example.com. Avl Bal: INR 12,450.00. Visit https://example.com/verify?token=secret or bit.ly/short?token=short-secret or example.xyz/kyc?ref=private';
const redacted = redactSensitiveData(sensitive);
for (const secret of ['812734', '4321', '9876543210', '+1 415 555 2671', 'XX1234', '4111111111111111', 'ABCDE1234F', 'ramesh@okaxis', 'merchant@axl', 'store@okicici', 'aayush@example.com', '12,450.00', 'https://example.com/verify', 'bit.ly/short', 'short-secret', 'example.xyz/kyc', 'private']) {
  assert.ok(!redacted.includes(secret), `Sensitive value was not redacted: ${secret}`);
}
assert.ok(redacted.includes('[CODE REDACTED]'));
assert.ok(redacted.includes('[PHONE REDACTED]'));
assert.ok(redacted.includes('[LINK REDACTED]'));
assert.ok(redacted.includes('[BALANCE REDACTED]'));
assert.ok(redacted.includes('[PAN REDACTED]'));
assert.ok(redacted.includes('[UPI ID REDACTED]'));
assert.ok(redacted.includes('[PIN/CVV REDACTED]'));
console.log('PASS | OTP, phone, account, card, email and URL data are redacted');

// Test the analysis service with deterministic fakes: never make a network
// request and never require a live MongoDB connection from this test.
const originalLoad = Module._load;
let modelText = null;
let geminiCalls = 0;
let savedDocument = null;
const fakeModel = {
  async create(document) {
    savedDocument = document;
    return { _id: 'analysis-test-id', createdAt: new Date('2026-12-31T12:00:00.000Z'), ...document };
  },
};
const fakeGemini = {
  async callGemini(prompt) {
    geminiCalls += 1;
    assert.ok(!prompt.includes('812734'), 'OTP must be redacted before Gemini');
    assert.ok(!prompt.includes('9876543210'), 'Phone number must be redacted before Gemini');
    assert.ok(!prompt.includes('XX1234'), 'Account identifier must be redacted before Gemini');
    assert.ok(!prompt.includes('12,450.00'), 'Balance must be redacted before Gemini');
    return modelText;
  },
};

Module._load = function (request, parent, isMain) {
  if (parent && parent.filename.endsWith(`${path.sep}messageAnalysisService.js`)) {
    if (request === '../models/MessageAnalysis') return fakeModel;
    if (request === '../config/gemini') return fakeGemini;
  }
  return originalLoad.call(this, request, parent, isMain);
};
let service;
try {
  service = require('../src/services/messageAnalysisService');
} finally {
  Module._load = originalLoad;
}

(async () => {
  const hadGeminiKey = Object.prototype.hasOwnProperty.call(process.env, 'GEMINI_API_KEY');
  const oldGeminiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';

  try {
    modelText = JSON.stringify({ verdict: 'SUSPICIOUS', confidence: 0.78, reasonCodes: ['urgent_callback'] });
    const raisedUnknown = await service.analyzeAndStoreMessage({
      elderId: '507f1f77bcf86cd799439011',
      rawMessage: 'Your account needs attention. Please contact customer support for more information.',
    });
    assert.strictEqual(raisedUnknown.verdict, VERDICTS.SUSPICIOUS, 'Gemini may raise UNKNOWN to SUSPICIOUS');
    assert.strictEqual(raisedUnknown.aiEnhanced, true);
    console.log('PASS | Gemini can raise UNKNOWN to SUSPICIOUS');

    modelText = JSON.stringify({ verdict: 'HIGH_RISK', confidence: 0.91, reasonCodes: ['credential_sharing_request'] });
    const raised = await service.analyzeAndStoreMessage({
      elderId: '507f1f77bcf86cd799439011',
      rawMessage: 'Your parcel is waiting. Open https://example.com/track and enter delivery information to arrange redelivery. Verification code 812734; call 9876543210; A/c XX1234; Avl Bal: INR 12,450.00.',
      sender: '9876543210',
    });
    assert.strictEqual(raised.verdict, VERDICTS.HIGH_RISK, 'Gemini may raise SUSPICIOUS to HIGH_RISK');
    assert.strictEqual(raised.aiEnhanced, true);
    assert.ok(!savedDocument.redactedText.includes('812734'));
    assert.ok(!savedDocument.redactedText.includes('9876543210'));
    assert.ok(!savedDocument.redactedText.includes('XX1234'));
    assert.ok(!savedDocument.redactedText.includes('12,450.00'));
    assert.ok(!Object.prototype.hasOwnProperty.call(savedDocument, 'rawMessage'));
    console.log('PASS | Gemini can raise SUSPICIOUS to HIGH_RISK using redacted text only');

    modelText = JSON.stringify({ verdict: 'UNKNOWN', confidence: 0.1, reasonCodes: [] });
    const suspicious = await service.analyzeAndStoreMessage({
      elderId: '507f1f77bcf86cd799439011',
      rawMessage: 'Your parcel is waiting. Open https://example.com/track and enter your delivery information to arrange redelivery.',
    });
    assert.strictEqual(suspicious.verdict, VERDICTS.SUSPICIOUS, 'Gemini must not lower a rule-based SUSPICIOUS result');
    assert.strictEqual(suspicious.aiEnhanced, false);
    console.log('PASS | Gemini cannot lower a rule-based SUSPICIOUS result');

    const callsBeforeOtp = geminiCalls;
    const otp = await service.analyzeAndStoreMessage({
      elderId: '507f1f77bcf86cd799439011',
      rawMessage: 'Your OTP for net banking login is 654321. Do not share this code with anyone.',
    });
    assert.strictEqual(otp.verdict, VERDICTS.NO_WARNING_SIGNS);
    assert.strictEqual(geminiCalls, callsBeforeOtp, 'OTP delivery must not be sent to Gemini');
    console.log('PASS | benign OTP delivery is handled locally and not sent to Gemini');

    delete process.env.GEMINI_API_KEY;
    const callsBeforeMissingKey = geminiCalls;
    const withoutKey = await service.analyzeAndStoreMessage({
      elderId: '507f1f77bcf86cd799439011',
      rawMessage: 'Your parcel is waiting. Open https://example.com/track and enter delivery information to arrange redelivery.',
    });
    assert.strictEqual(withoutKey.verdict, VERDICTS.SUSPICIOUS);
    assert.strictEqual(geminiCalls, callsBeforeMissingKey, 'No API key must skip Gemini without failing local analysis');
    console.log('PASS | missing Gemini API key does not break deterministic message analysis');

    assert.strictEqual(service.mergeVerdicts(VERDICTS.HIGH_RISK, VERDICTS.SUSPICIOUS), VERDICTS.HIGH_RISK);
    assert.strictEqual(service.mergeVerdicts(VERDICTS.NO_WARNING_SIGNS, VERDICTS.HIGH_RISK), VERDICTS.HIGH_RISK);
    assert.strictEqual(service.mergeVerdicts(VERDICTS.NO_WARNING_SIGNS, VERDICTS.UNKNOWN), VERDICTS.NO_WARNING_SIGNS);
    assert.strictEqual(service.mergeVerdicts(VERDICTS.UNKNOWN, VERDICTS.NO_WARNING_SIGNS), VERDICTS.UNKNOWN);
    console.log('PASS | verdict merge never downgrades the deterministic result');
    // Phase 4: verify the service persists the source and redacts shared messages.
    const sharedAnalysis = await service.analyzeAndStoreMessage({
      elderId: '507f1f77bcf86cd799439011',
      rawMessage: 'Please share your OTP 654321 with support immediately.',
      sender: '9876543210',
      source: 'device_share',
    });

    assert.strictEqual(sharedAnalysis.verdict, VERDICTS.HIGH_RISK);
    assert.strictEqual(savedDocument.source, 'device_share');
    assert.ok(!savedDocument.redactedText.includes('654321'));
    assert.ok(!savedDocument.sender.includes('9876543210'));
    assert.ok(!Object.prototype.hasOwnProperty.call(savedDocument, 'rawMessage'));
    console.log('PASS | device_share source is persisted correctly');
    console.log('PASS | shared-message sensitive data is redacted before persistence');

    // Existing callers that omit source must retain the manual default.
    await service.analyzeAndStoreMessage({
      elderId: '507f1f77bcf86cd799439011',
      rawMessage: 'Your OTP for net banking login is 123456. Do not share this code with anyone.',
    });

    assert.strictEqual(savedDocument.source, 'manual');
    console.log('PASS | existing manual analysis source remains the default');

    await service.analyzeAndStoreMessage({
      elderId: '507f1f77bcf86cd799439011',
      rawMessage: 'Please share your OTP 123456 with support immediately.',
      source: 'auto_device',
    });

    assert.strictEqual(savedDocument.source, 'auto_device');
    console.log('PASS | automatic device analysis source is persisted distinctly');

    assert.ok(savedDocument.expiresAt instanceof Date);
    const retentionMs = savedDocument.expiresAt.getTime() - Date.now();
    assert.ok(
      retentionMs > 89 * 24 * 60 * 60 * 1000 &&
      retentionMs < 91 * 24 * 60 * 60 * 1000,
      'Message analysis retention must remain approximately 90 days'
    );
    console.log('PASS | message analysis retains the 90-day expiry');
  } finally {
    if (hadGeminiKey) process.env.GEMINI_API_KEY = oldGeminiKey;
    else delete process.env.GEMINI_API_KEY;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
