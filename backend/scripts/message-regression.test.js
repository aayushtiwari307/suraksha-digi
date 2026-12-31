const assert = require('assert');

let getTransactionStatus;
try {
  ({ getTransactionStatus } = require('../src/utils/messageStatus'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}

const cases = [
  {
    name: 'SBI KYC account-blocking warning',
    text: 'Dear Customer, your SBI YONO account will be blocked today due to incomplete PAN/KYC verification. Update immediately at example.com to avoid suspension',
    expected: 'INFORMATIONAL',
  },
  {
    name: 'BESCOM disconnection warning',
    text: 'BESCOM ALERT: Your electricity power will be disconnected tonight at 9:30 PM because your previous month bill was not updated. Immediately call our officer at 9876500000.',
    expected: 'INFORMATIONAL',
  },
  {
    name: 'India Post address warning',
    text: 'India Post: Your parcel could not be delivered due to an incomplete address. Please confirm your address within 24 hours at example.net or it will be returned',
    expected: 'INFORMATIONAL',
  },
  {
    name: 'SBI UPI debit',
    text: 'Acct XX1234 debited with INR 500.00 on 30-Dec-26 via UPI. Avl Bal: INR 12,450.00. If not done by you, call 1800112211',
    expected: 'COMPLETED',
  },
  {
    name: 'Income Tax refund approved for future credit',
    text: 'Your Income Tax Refund of Rs. 4500 has been approved and will be credited shortly. Verify your bank account now at http://example.com/itr',
    expected: 'PENDING',
  },
  {
    name: 'BESCOM bill payment threat',
    text: 'BESCOM: Your bill of Rs 1,250 is unpaid. Power will be disconnected tonight. Call officer 9876500000 immediately',
    expected: 'INFORMATIONAL',
  },
  {
    name: 'Fake SBI KYC payment request',
    text: 'Your SBI KYC has expired. Pay Rs 10 to reactivate at http://example.com/kyc or account will be frozen',
    expected: 'INFORMATIONAL',
  },
  {
    name: 'SBI ATM cash withdrawal',
    text: 'Rs 2000 withdrawn from A/c XX1234 at SBI ATM on 30/12/26.',
    expected: 'COMPLETED',
  },
  {
    name: 'UPI debit with compact date and recipient',
    text: 'Dear UPI user A/C X1234 debited by 500.0 on date 30Dec26 trf to RAMESH KUMAR Refno 123456789012. If not u? call 1800111109. -SBI',
    expected: 'COMPLETED',
  },
  {
    name: 'Failed UPI transaction',
    text: 'Your UPI transaction of Rs 500 from A/c XX1234 has failed.',
    expected: 'FAILED',
  },
  {
    name: 'Refund initiated',
    text: 'Refund of Rs 999 has been initiated to your account.',
    expected: 'PENDING',
  },
];

const results = cases.map(({ name, text, expected }) => {
  const actual = typeof getTransactionStatus === 'function'
    ? getTransactionStatus(text)
    : 'MISSING_IMPLEMENTATION';
  const passed = actual === expected;
  console.log(`${passed ? 'PASS' : 'FAIL'} | expected=${expected} actual=${actual} | ${name}`);
  return passed;
});

const passed = results.filter(Boolean).length;
console.log(`\n=== MESSAGE STATUS REGRESSION SUMMARY ===`);
console.log(`Cases: ${results.length}`);
console.log(`Passed: ${passed}/${results.length}`);
assert.strictEqual(passed, results.length, 'Message status regression suite has failures.');

const runIngestionChecks = async () => {
  const Module = require('module');
  const originalLoad = Module._load;
  let processTransactionCalls = 0;
  let geminiCalls = 0;
  let lastTransactionInput = null;

  const fakeFraudService = {
    async processTransaction(input) {
      processTransactionCalls += 1;
      lastTransactionInput = input;
      return {
        transaction: {
          _id: 'transaction-test',
          ...input,
          riskLevel: 'low',
          riskScore: 0,
          signals: { confidenceTier: 'low' },
        },
        alert: null,
        duplicate: false,
      };
    },
    async resolveExistingDeviceEvent() { return null; },
  };

  const fakeGemini = {
    async parseTransactionSmsWithGemini() {
      geminiCalls += 1;
      return null;
    },
  };

  Module._load = function (request, parent, isMain) {
    if (request === '../models/Transaction') return {};
    if (request === '../models/Alert') return {};
    if (request === '../services/fraudService') return fakeFraudService;
    if (request === '../config/gemini') return fakeGemini;
    if (request === '../utils/validators') {
      return {
        isValidObjectId: () => true,
        validateSmsIngestion: () => ({ valid: true }),
        validateDeviceSmsEvent: () => ({ valid: true }),
      };
    }
    if (request === '../models/Device') return {};
    if (request === '../models/Elder') return {};
    if (request === 'jsonwebtoken') return { sign: () => 'fake.jwt' };
    return originalLoad.call(this, request, parent, isMain);
  };

  let transactionController;
  let deviceController;
  try {
    transactionController = require('../src/controllers/transactionController');
    deviceController = require('../src/controllers/deviceController');
  } finally {
    Module._load = originalLoad;
  }

  const nonCompleted = [cases[0], cases[1], cases[2], cases[4], cases[5], cases[6]];
  for (const item of nonCompleted) {
    const before = processTransactionCalls;
    const result = await transactionController.processIncomingSms({
      elderId: 'elder-test',
      rawMessage: item.text,
      receivedAt: new Date('2026-12-30T10:12:00+05:30'),
    });
    const pass = result.recorded === false && result.status === item.expected && result.transaction === null && processTransactionCalls === before;
    console.log(`${pass ? 'PASS' : 'FAIL'} | not recorded, status=${result.status}, no Transaction save | ${item.name}`);
    assert.ok(pass, `Non-completed SMS must not be saved: ${item.name}`);
  }

  const message4 = cases[3];
  const beforeGemini = geminiCalls;
  const completed = await transactionController.processIncomingSms({
    elderId: 'elder-test',
    rawMessage: message4.text,
    receivedAt: new Date('2026-12-30T10:12:00+05:30'),
  });
  assert.strictEqual(completed.recorded, true);
  assert.strictEqual(completed.status, 'COMPLETED');
  assert.strictEqual(completed.transaction.recipient, 'Unknown recipient');
  assert.strictEqual(lastTransactionInput.amount, 500);
  assert.strictEqual(geminiCalls, beforeGemini, 'Unknown recipient must not call Gemini');
  console.log('PASS | SBI debit records with Unknown recipient and does not call Gemini');

  const noAmountMessage = 'Your account has been debited. Ref no ABC123.';
  const beforeNoAmountProcess = processTransactionCalls;
  const beforeNoAmountGemini = geminiCalls;
  const noAmountResult = await transactionController.processIncomingSms({
    elderId: 'elder-test',
    rawMessage: noAmountMessage,
    receivedAt: new Date('2026-12-30T10:12:00+05:30'),
  });
  assert.strictEqual(noAmountResult.recorded, false);
  assert.strictEqual(noAmountResult.status, 'UNKNOWN');
  assert.strictEqual(processTransactionCalls, beforeNoAmountProcess);
  assert.strictEqual(geminiCalls, beforeNoAmountGemini + 1);
  console.log('PASS | completed-looking message without an extractable amount gets UNKNOWN, not HTTP 422 or a transaction');

  const makeRes = () => ({
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });

  const simulationRes = makeRes();
  await transactionController.ingestSms({ body: { elderId: 'elder-test', rawMessage: message1SafeText() } }, simulationRes);
  assert.strictEqual(simulationRes.statusCode, 200);
  assert.strictEqual(simulationRes.body.recorded, false);
  console.log('PASS | simulation endpoint returns HTTP 200 for non-transaction message');

  const noAmountRes = makeRes();
  await transactionController.ingestSms({ body: { elderId: 'elder-test', rawMessage: noAmountMessage } }, noAmountRes);
  assert.strictEqual(noAmountRes.statusCode, 200);
  assert.strictEqual(noAmountRes.body.status, 'UNKNOWN');
  console.log('PASS | simulation endpoint returns HTTP 200 when a completed-looking message has no extractable amount');

  const androidRes = makeRes();
  await deviceController.ingestDeviceSms({
    body: { rawMessage: message1SafeText(), eventId: 'event-test', sender: 'VM-SBI', receivedAt: new Date().toISOString() },
    device: { _id: 'device-test' },
    deviceElderId: 'elder-test',
  }, androidRes);
  assert.strictEqual(androidRes.statusCode, 200);
  assert.strictEqual(androidRes.body.recorded, false);
  console.log('PASS | Android device endpoint returns HTTP 200 for non-transaction message');

  // Verify the Gemini adapter accepts a missing recipient and uses the
  // current model, header-based API key, and bounded timeout.
  let geminiRequest;
  delete process.env.GEMINI_MODEL;
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  delete require.cache[require.resolve('../src/config/gemini')];
  Module._load = function (request, parent, isMain) {
    if (request === 'axios') {
      return {
        async post(url, body, config) {
          geminiRequest = { url, body, config };
          return { data: { candidates: [{ content: { parts: [{ text: '{\"amount\":500,\"recipient\":null,\"transactionType\":\"debit\",\"time\":null,\"date\":null}' }] } }] } };
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let gemini;
  try {
    gemini = require('../src/config/gemini');
  } finally {
    Module._load = originalLoad;
  }
  const geminiParsed = await gemini.parseTransactionSmsWithGemini('Acct XX1234 debited INR 500 via UPI');
  assert.strictEqual(geminiParsed.recipient, 'Unknown recipient');
  assert.ok(geminiRequest.url.includes('gemini-3.5-flash-lite'));
  assert.ok(!geminiRequest.url.includes('key='));
  assert.strictEqual(geminiRequest.config.headers['x-goog-api-key'], 'test-gemini-key');
  assert.strictEqual(geminiRequest.config.timeout, 8000);
  console.log('PASS | Gemini null recipient falls back to Unknown recipient; key header, model and timeout are configured');

  const previousGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const callsBeforeMissingKey = geminiRequest;
  const noKeyResult = await gemini.parseTransactionSmsWithGemini('Acct XX1234 debited INR 500 via UPI');
  assert.strictEqual(noKeyResult, null);
  assert.strictEqual(geminiRequest, callsBeforeMissingKey, 'Gemini must not be called without an API key');
  if (previousGeminiKey) process.env.GEMINI_API_KEY = previousGeminiKey;
  console.log('PASS | missing Gemini API key returns null without making a request');

  console.log('\n=== MESSAGE INGESTION REGRESSION SUMMARY ===');
  console.log('Passed: 13/13 ingestion checks');
};

function message1SafeText() {
  return cases[0].text;
}

runIngestionChecks().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
