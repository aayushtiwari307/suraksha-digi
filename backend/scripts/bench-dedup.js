const mongoose = require('mongoose');
const gemini = require('../src/config/gemini');

let explainCalls = 0;
let safetyCalls = 0;
gemini.generateFraudExplanation = async () => { explainCalls++; return 'mock explanation'; };
gemini.generateSafetyMessage = async () => { safetyCalls++; return 'mock hindi message'; };

const Transaction = require('../src/models/Transaction');
const Elder = require('../src/models/Elder');
const { processTransaction } = require('../src/services/fraudService');

const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const avg = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);

(async () => {
  await mongoose.connect(process.env.BENCH_MONGO);
  await mongoose.connection.dropDatabase();
  await Transaction.init();

  const ins = await Elder.collection.insertOne({ name: 'Bench Elder', isActive: true, createdAt: new Date() });
  const elderId = ins.insertedId.toString();

  const mk = (i) => ({
    elderId,
    rawMessage: `Rs ${100 + (i % 50) * 10} debited to Merchant${i % 30} Ref ${i}`,
    amount: 100 + (i % 50) * 10,
    recipient: `Merchant${i % 30}`,
    transactionType: 'debit',
    transactionTime: new Date(),
    reference: `REF${i}`,
  });

  // Part 1: sequential replay, ~30% retries of earlier events
  const N = 1000;
  const events = [];
  const uniques = [];
  for (let i = 0; i < N; i++) {
    if (uniques.length >= 10 && Math.random() < 0.3) {
      events.push({ ev: uniques[Math.floor(Math.random() * uniques.length)], isRetry: true });
    } else {
      const ev = mk(uniques.length);
      uniques.push(ev);
      events.push({ ev, isRetry: false });
    }
  }

  const tNew = [];
  const tDup = [];
  let dupReported = 0;
  for (const { ev } of events) {
    const t0 = process.hrtime.bigint();
    const r = await processTransaction({ ...ev });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (r.duplicate) { dupReported++; tDup.push(ms); } else { tNew.push(ms); }
  }

  const retries = events.filter((e) => e.isRetry).length;
  const dbCount = await Transaction.countDocuments({ elderId });
  console.log('\n=== PART 1: sequential replay ===');
  console.log({ totalEvents: N, uniqueEvents: uniques.length, retries, duplicatesReturned: dupReported, transactionsInDb: dbCount });
  console.log({ geminiExplainCalls: explainCalls, geminiSafetyCalls: safetyCalls, totalGeminiCalls: explainCalls + safetyCalls });
  console.log({ callsAvoided: retries, savedPctOfEvents: ((retries / N) * 100).toFixed(1) + '%' });
  console.log('latency ms new avg/p95:', avg(tNew).toFixed(1), pct(tNew, 0.95).toFixed(1), '(mock Gemini, DB only)');
  console.log('latency ms dup avg/p95:', avg(tDup).toFixed(1), pct(tDup, 0.95).toFixed(1));

  // Part 2: concurrent identical requests (race window)
  const before = explainCalls;
  const racers = 20;
  const raceEv = mk(999999);
  const results = await Promise.all(
    Array.from({ length: racers }, () => processTransaction({ ...raceEv }).catch((e) => ({ error: e.message })))
  );
  const raceDb = await Transaction.countDocuments({ elderId, rawMessage: raceEv.rawMessage });
  console.log('\n=== PART 2: ' + racers + ' concurrent identical requests ===');
  console.log({
    transactionsCreated: raceDb,
    reportedDuplicate: results.filter((r) => r.duplicate).length,
    errors: results.filter((r) => r.error).length,
    firstError: (results.find((r) => r.error) || {}).error,
    geminiExplainCallsMade: explainCalls - before,
  });

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
