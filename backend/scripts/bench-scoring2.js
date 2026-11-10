const { calculateFraudSignals } = require('../src/utils/fraudSignals');

const N = Number(process.env.N ?? 10000);
const now = Date.now();
const history = Array.from({ length: Number(process.env.HIST ?? 100) }, (_, i) => ({
  amount: 200 + (i % 20) * 50,
  recipient: `Merchant${i % 15}`,
  transactionType: 'debit',
  transactionTime: new Date(now - i * 3600 * 1000),
  riskLevel: 'low',
}));

const msgs = [
  'Rs 750.00 debited to Ramesh Kumar Ref TXN000001',
  'Rs 49000 debited to Unknown Person. Urgent: share OTP to verify your account',
  'Rs 300 debited to Merchant3 at 02:15 AM',
];

const times = [];
let high = 0, med = 0, low = 0;
const start = process.hrtime.bigint();
for (let i = 0; i < N; i++) {
  const t0 = process.hrtime.bigint();
  const r = calculateFraudSignals({
    amount: 100 + (i * 37) % 60000,
    recipient: `Person${i % 400}`,
    rawMessage: msgs[i % 3],
    transactionType: 'debit',
    transactionTime: new Date(now - (i % 48) * 3600 * 1000),
    history,
  });
  times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  if (r.riskLevel === 'high') high++; else if (r.riskLevel === 'medium') med++; else low++;
}
const total = Number(process.hrtime.bigint() - start) / 1e6;
times.sort((a, b) => a - b);
console.log({
  transactions: N,
  historyPerCall: history.length,
  totalMs: total.toFixed(0),
  callsPerSec: Math.round(N / (total / 1000)),
  avgMs: (total / N).toFixed(4),
  p95Ms: times[Math.floor(N * 0.95)].toFixed(4),
  riskMix: { high, med, low },
});

