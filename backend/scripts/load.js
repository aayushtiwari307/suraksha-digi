import http from 'k6/http';
import { check } from 'k6';

const seed = JSON.parse(open('./load-seed.json'));
const MODE = __ENV.MODE || 'new';
const VUS = Number(__ENV.VUS || 20);
const URL = 'http://localhost:5055/api/transactions/ingest-sms';
const params = { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seed.token}` } };

export const options = {
  vus: VUS,
  duration: '30s',
  thresholds: { http_req_failed: ['rate<0.01'] },
};

const dupSms = 'Rs 750.00 debited to Ramesh Kumar at 10:30 AM Ref TXN000001';

export function setup() {
  http.post(URL, JSON.stringify({ elderId: seed.elderId, rawMessage: dupSms }), params);
}

export default function () {
  const n = String(__VU * 1000000 + __ITER).padStart(8, '0');
  const sms = MODE === 'dup' ? dupSms
    : `Rs ${100 + (__ITER % 400)}.00 debited to Ramesh Kumar at 10:30 AM Ref TXN${n}`;
  const res = http.post(URL, JSON.stringify({ elderId: seed.elderId, rawMessage: sms }), params);
  check(res, {
    'status ok': (r) => r.status === 200 || r.status === 201,
    'regex parser (no Gemini)': (r) => { try { return r.json('parser') !== 'gemini-fallback'; } catch (e) { return false; } },
  });
}
