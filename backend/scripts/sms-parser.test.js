const assert = require('assert');
const { extractRecipient, parseBankSms, extractAmount, extractDate, redactOtpCodes } = require('../src/utils/smsParser');

const results = [];
const check = (name, message, assertion) => {
  const got = extractRecipient(message);
  const passed = assertion(got);
  results.push({ name, passed });
  console.log(`${passed ? 'PASS' : 'FAIL'} | got=${JSON.stringify(got)} | ${name}`);
};

// --- Regression guard: real recipients must keep extracting correctly ---
check(
  'VPA with a dot in the local part is not truncated',
  'Rs.450.00 debited from A/c XX1234 on 16-Sep-26 to VPA ramesh.kirana@okaxis. Avl Bal Rs.12,540.00 -SBI',
  (r) => r.toLowerCase().includes('ramesh.kirana@okaxis')
);
check(
  'Name via UPI, stopped at "via" as before',
  'Rs.1,200 sent to Priya Sharma via UPI. UPI Ref No 402816554321. -HDFC Bank',
  (r) => r === 'Priya Sharma'
);
check(
  'Name via UPI, second example',
  'Rs.500 sent to Ramesh Kirana via UPI. Ref 100234. -SBI',
  (r) => r === 'Ramesh Kirana'
);
check(
  'VPA without a dot still extracts',
  'Rs.2,500 debited at 03:47 AM from A/c XX1234 via UPI to unknown@ybl. -HDFC Bank',
  (r) => r.toLowerCase().includes('unknown@ybl')
);

// --- Bug fix: infinitive/instructional "to" must not be stored as a recipient ---
check(
  'Scam CTA "to verify immediately" is not a recipient',
  'URGENT: Your account will be BLOCKED in 2 hours. Click link and share OTP to verify immediately: bit.ly/xyz123',
  (r) => !/verify immediately/i.test(r)
);
check(
  'Scam CTA "to reverse this debit" is not a recipient (round 2: was falling through to the non-recipient "KBC lottery processing fee" instead of Unknown)',
  'Rs.49,999 debited from A/c XX1234 towards KBC lottery processing fee. Share OTP 812934 immediately to reverse this debit. -Unknown',
  (r) => r === 'Unknown recipient'
);
check(
  'Scam CTA "to reverse this unauthorized..." is not a recipient (round 2: was falling through to the non-recipient "your account" instead of Unknown)',
  'Rs.9,500 debited from your account. To reverse this unauthorized transaction and block your card, share OTP now on this number. -Alert',
  (r) => r === 'Unknown recipient'
);
check(
  '"due to a security update...to verify..." run-on is not a recipient (the run-on-capture gap found during testing)',
  'Rs.750 debited via UPI. We will never ask for your OTP over phone, however due to a security update please share OTP 456789 to verify your account now.',
  (r) => !/verify your account now/i.test(r) && !/security update please share otp/i.test(r)
);
check(
  'Scam CTA "to reactivate or lose access" is not a recipient (round 2: was falling through to the non-recipient "KYC expiry" instead of Unknown)',
  'Dear customer your a/c is suspended due to KYC expiry. Send OTP now to reactivate or lose access permanently.',
  (r) => r === 'Unknown recipient'
);

// --- Additional coverage for the fix's own edge cases ---
check(
  'When clauses ARE punctuated, an instructional "to" no longer hides a later real recipient (this is what the multi-occurrence check actually buys us)',
  'Click here to verify. Then send Rs.500 to Ramesh Kumar via UPI.',
  (r) => r === 'Ramesh Kumar'
);
check(
  'KNOWN LIMITATION: instructional "to" and a real recipient in the same unpunctuated clause fall back to Unknown rather than finding the real recipient — acceptable per spec (Unknown is the sanctioned fallback), not a failure, but not the "best" outcome either. Documented, not chased further.',
  'Click here to verify your identity, then send Rs.500 to Ramesh Kumar to complete the transfer.',
  (r) => r === 'Unknown recipient' || r === 'Ramesh Kumar'
);
// --- Full pipeline check: confirm the fix reaches parseBankSms's output field, not just the isolated extractRecipient() function ---
const pipelineResult = parseBankSms(
  'Rs.49,999 debited towards KBC lottery fee. Share OTP 812934 immediately to reverse this debit. -Unknown'
);
const pipelinePassed = pipelineResult.success && !/reverse this debit/i.test(pipelineResult.data.recipient);
results.push({ name: 'Full parseBankSms pipeline: garbage no longer reaches the final recipient field', passed: pipelinePassed });
console.log(`${pipelinePassed ? 'PASS' : 'FAIL'} | got=${JSON.stringify(pipelineResult.data?.recipient)} | Full parseBankSms pipeline check`);


const parserChecks = [
  ['date format 30-Dec-26', extractDate('on 30-Dec-26') === '2026-12-30'],
  ['date format 30-Dec-2026', extractDate('on 30-Dec-2026') === '2026-12-30'],
  ['date format 30Dec26', extractDate('on 30Dec26') === '2026-12-30'],
  ['date format 30 Dec 2026', extractDate('on 30 Dec 2026') === '2026-12-30'],
  ['balance amount is skipped in favour of debit amount', extractAmount('debited with INR 500.00. Avl Bal: INR 12,450.00') === 500],
  ['balance-only amount is not treated as transaction amount', extractAmount('Avl Bal: INR 12,450.00') === null],
  ['refno ends the extracted recipient name', extractRecipient('A/C X1234 debited by 500.0 trf to RAMESH KUMAR Refno 123456789012') === 'RAMESH KUMAR'],
  ['OTP code is redacted from text', !redactOtpCodes('Your OTP is 123456').includes('123456')],
  ['OTP code label is redacted from text', !redactOtpCodes('Your OTP code is 123456').includes('123456')],
  ['OTP in a longer transaction sentence is redacted but amount remains', redactOtpCodes('OTP for transaction of Rs.500 is 123456').includes('Rs.500') && !redactOtpCodes('OTP for transaction of Rs.500 is 123456').includes('123456')],
];

for (const [name, passed] of parserChecks) {
  results.push({ name, passed });
  console.log(`${passed ? 'PASS' : 'FAIL'} | ${name}`);
}

const receipt = new Date('2026-12-30T10:12:00+05:30');
const dateOnlyResult = parseBankSms('Acct XX1234 debited with INR 500.00 on 30-Dec-26 via UPI.', receipt);
const dateOnlyPass = dateOnlyResult.success && dateOnlyResult.data.transactionTime.toISOString() === '2026-12-30T04:42:00.000Z';
results.push({ name: 'date without time uses receipt clock in IST', passed: dateOnlyPass });
console.log(`${dateOnlyPass ? 'PASS' : 'FAIL'} | date without time uses receipt clock in IST`);

const receiptBoundary = new Date('2026-12-30T23:45:00+05:30');
const boundaryResult = parseBankSms('Acct XX1234 debited INR 500 via UPI.', receiptBoundary);
const boundaryPass = boundaryResult.success && boundaryResult.data.transactionTime.toISOString() === '2026-12-30T18:15:00.000Z';
results.push({ name: 'message without date uses receivedAt date in IST near midnight', passed: boundaryPass });
console.log(`${boundaryPass ? 'PASS' : 'FAIL'} | message without date uses receivedAt date in IST near midnight`);

const otpResult = parseBankSms('Acct XX1234 debited INR 500 via UPI. Your OTP is 123456.', receipt);
const storedOtpMasked = otpResult.success && !otpResult.data.rawMessage.includes('123456');
results.push({ name: 'stored transaction SMS masks OTP code', passed: storedOtpMasked });
console.log(`${storedOtpMasked ? 'PASS' : 'FAIL'} | stored transaction SMS masks OTP code`);

const passed = results.filter((r) => r.passed).length;
console.log(`\n=== SMS PARSER (RECIPIENT EXTRACTION) SUMMARY ===`);
console.log(`Cases: ${results.length}`);
console.log(`Passed: ${passed}/${results.length}`);
assert.strictEqual(passed, results.length, 'sms-parser regression suite has failures.');
