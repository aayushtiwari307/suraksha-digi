<div align="center">

<img src="assets/logo.svg" alt="SurakshaDigi logo" width="110">

# SurakshaDigi

**An elder-safety platform that catches payment fraud from real bank SMS and watches medication adherence, so families don't have to hover.**

[![Live Dashboard](https://img.shields.io/badge/Live_Dashboard-Vercel-000000)](https://suraksha-digi-dashboard.vercel.app)
[![Live API](https://img.shields.io/badge/Live%20API-Render-46E3B7?logo=render&logoColor=black)](https://suraksha-digi-backend.onrender.com)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)
![Android](https://img.shields.io/badge/Android-Java-3DDC84?logo=android&logoColor=white)

[Try it in 30 seconds](#try-it-in-30-seconds) · [How it works](#how-it-works) · [Fraud engine](#the-fraud-engine) · [Engineering highlights](#engineering-highlights) · [Benchmarks](#performance-and-reliability-benchmarks) · [Run locally](#run-it-locally)

</div>

---

## The problem

Elderly people are the most targeted group for UPI and OTP scams, and the people who care about them cannot watch every text message. Existing options either need the elder to do something technical, or they hand the decision to an AI model that nobody can audit.

## What SurakshaDigi does

A family member signs in to a dashboard, adds an elder, and optionally pairs the elder's Android phone. From then on:

- **Fraud monitoring.** Incoming bank and UPI SMS are detected on the phone, parsed, scored against deterministic fraud signals, and raised as alerts on the family dashboard, with a plain-language explanation in English and Hindi.
- **Automatic scam-message screening.** While a phone is paired and SMS permission is granted, conservative rules screen each newly received SMS locally. Only likely scam candidates are redacted and sent to the separate message-analysis endpoint; ordinary personal messages stay on the phone. The app does not read the existing SMS inbox or history.
- **User-initiated analysis.** A user can also share a specific message from their SMS app, review it, and explicitly tap Analyze.
- **Medication monitoring.** Doses are scheduled per elder, and a server-side job detects missed doses and raises severity-based alerts even when nobody has the dashboard open.
- **One decision-maker.** The risk score is computed by the application. Gemini only explains a decision that has already been made. It never decides, and it is instructed not to invent evidence.

> Validated end-to-end on a real phone: two live ₹1 UPI transactions were sent, detected, uploaded, scored and shown on the live dashboard, with no manual steps.

---

## Try it in 30 seconds

You do not need Android Studio or a phone.

1. Open the **[live dashboard](https://suraksha-digi-dashboard.vercel.app)** and sign in as a Family user (the first request can take about a minute while the free Render instance wakes up).
2. Open **Simulate SMS**, pick an elder, and paste a bank-style message, for example one containing `share OTP` and a new recipient.
3. Watch it run through the **same pipeline the Android app feeds**: parsing, signal scoring, risk level, explanation, alert.

---

## How it works

```mermaid
flowchart LR
    A["Bank SMS on elder's phone"] --> B["Android companion<br/>SMS filter + offline queue"]
    S["Simulate SMS page"] --> E
    B -- "HTTPS + scoped device JWT" --> E["Express API<br/>/api/devices/sms-event"]
    B -- "Locally detected candidate; redacted first" --> M["Message analysis API<br/>/api/devices/auto-message"]
    M --> MA[("MessageAnalysis<br/>auto_device, 90-day TTL")]
    MA --> AN["Private on-device warning"]
    E --> P["SMS parser<br/>regex first, Gemini fallback"]
    P --> F["Deterministic<br/>fraud signals"]
    F --> R["Risk score and level"]
    R --> G["Gemini explanation<br/>EN and HI"]
    G --> L[("MongoDB Atlas<br/>Transaction + Alert")]
    L --> D["Family dashboard<br/>React"]
    C["node-cron, every 5 min<br/>missed-dose check"] --> L
```

The dashboard and the Android app are two front doors into **one** fraud pipeline. There is no separate scoring path to drift out of sync.

---

## The fraud engine

Every transaction is scored from five signals. The weights are fixed and the total is capped at 100.

| Signal | Weight | What it checks |
|---|---:|---|
| New recipient | 25 | Has this elder paid this recipient before? |
| Unusual amount | 25 | Is the amount far from the elder's own history? |
| Unusual time | 15 | Is the transaction at an atypical hour (IST)? |
| High velocity | 20 | Several transactions inside a 10-minute window |
| Scam keyword | 25 | Phrases such as "share OTP", urgency, account-block threats |

```
0 – 29   → LOW
30 – 59  → MEDIUM
60 – 100 → HIGH
```

**Guardrails that keep it honest:**

- Behavioural signals (amount, time, velocity) need history before they can create a HIGH. Scam-keyword content is deliberately exempt, so a clear scam on a brand-new account is not stuck at MEDIUM.
- A HIGH made only of soft, circumstantial signals is capped at MEDIUM.
- Negation is scoped, so "do **not** share your OTP" is not flagged as a request to share it, and pivot words like "but" and "however" reset that scope.
- Gemini receives the finished evidence and writes the explanation. It cannot change the level.

---

## Engineering highlights

These are real bugs found while testing against a physical device and live data, and how they were fixed.

- **A broadcast receiver that silently received nothing.** `SmsReceiver` was declared `android:exported="false"`. `SMS_RECEIVED` comes from the Telephony framework under a different UID, so Android dropped it with no error and no log line. Setting `exported="true"` fixed real-SMS detection immediately.
- **A recovery path that never ran.** The duplicate-event check on the real Android route returned early and skipped missing-alert recovery that the shared pipeline already had. The fix extracted one shared function used by every caller. Deleting the early return outright would have caused a fresh Gemini call on every phone retry of a scam SMS, so it was kept for its real purpose.
- **A fix whose root cause was deeper than the report.** Adding pivot-word handling fixed "but" but not "however". The real cause was elsewhere in the negation scoping, found by reproducing the failing messages first.
- **Offline-first delivery.** SMS events are stored in a local SQLite queue with a SHA-256 event ID and retried through `JobScheduler`, so a network drop loses nothing and a retry never double-counts.
- **Idempotent background job.** Missed-dose detection is IST-aware, writes alerts with source linking, and is backed by a unique log per medication per date.
- **A CPU bottleneck hiding in the scorer.** Throughput flattened at about 96 req/s under load. Isolating the scorer showed it cost 0.11 ms with no history but 8.96 ms with 100 history items, because the IST-hour helper built a new `Intl.DateTimeFormat` for every history item. Replacing it with fixed-offset arithmetic took scoring to 0.06 ms per call and roughly 2.6x the throughput at 20 users. Details in [Benchmarks](#performance-and-reliability-benchmarks).
- **A race that wasted LLM calls.** The duplicate check ran before the Gemini call but the write ran after it, so 20 concurrent identical requests made 18 Gemini calls for one transaction. A single-flight guard keyed on the SHA-256 fingerprint cut that to 1.

---

## Performance and reliability benchmarks

These numbers come from profiling and load-testing the ingestion path (`POST /api/transactions/ingest-sms`), not from guesses. Every figure below was measured by scripts that are in the repo, so you can re-run them.

> **Read this first.** All numbers are **local, single-machine** measurements with **Gemini mocked**. They show how the code behaves relative to itself, before and after a change. They are not production capacity and they say nothing about Render or Vercel.

### Test conditions

| Item | Value |
|---|---|
| Machine | Windows 11 laptop, AMD Ryzen 5 5500U (6 cores / 12 threads), 15.3 GB RAM |
| Runtime | Node 22, single Node process |
| Database | MongoDB 7 in Docker, throwaway `suraksha_load` and `suraksha_bench` databases (not Atlas) |
| Gemini | Mocked, no real API calls, so latencies exclude real Gemini time |
| Load tool | k6 v2.3.0, 30-second runs per load level |
| Auth | Family JWT, one seeded elder and one seeded family |
| Not measured | Render and Vercel. A free-tier instance would distort the results and burn Gemini quota |

The laptop was also running k6, the server and Docker at the same time, so the numbers are conservative.

### Results at a glance

| Change | Before | After |
|---|---|---|
| Fraud scoring cost per call (100 history items) | 8.96 ms | 0.06 ms (p95 0.12 ms), about 150x faster |
| New-transaction throughput, 20 users | 57.9 to 59.7 req/s | 155.4 req/s |
| New-transaction p95 latency, 20 users | 498 to 512 ms | 166 ms |
| Gemini calls for 20 concurrent identical requests | 18 (17 redundant) | 1 |

### 1. A CPU bottleneck in fraud scoring

**How it was found.** Under load, throughput on new transactions flattened at about 96 req/s once concurrency passed roughly 50 users, with 0% errors. A flat ceiling with no errors points at CPU on a single-threaded process. A 10,000-call benchmark of `calculateFraudSignals` measured about 12 ms per call, which matches that ceiling.

**How it was isolated.** `scripts/bench-scoring2.js` runs the scorer with a controlled history size:

| History items | Time per call |
|---:|---:|
| 0 | 0.11 ms |
| 100 | 8.96 ms |

Cost scaled with history, so the problem was inside the per-history-item work.

**Root cause.** `getISTHour` in `src/utils/fraudSignals.js` built a new `Intl.DateTimeFormat` for every history item, which is roughly 100 constructions for every scored transaction. `Intl.DateTimeFormat` is expensive to construct.

**Fix.** IST is a fixed UTC+5:30 with no daylight saving, so no formatter is needed. The helper is now plain arithmetic:

```js
new Date(date.getTime() + IST_OFFSET_MS).getUTCHours()
```

**Result.** New-transaction path, `POST /api/transactions/ingest-sms`, Gemini mocked, 0% errors and 100% of checks passing in every run:

| Virtual users | Before: req/s | Before: p95 | After: req/s | After: p95 |
|---:|---:|---:|---:|---:|
| 20 | 57.9 / 59.7 | 498 / 512 ms | 155.4 | 166 ms |
| 50 | 86.8 / 89.7 | 800 / 747 ms | 181.7 | 327 ms |
| 100 | 96.1 / 98.5 | 1.4 s / 1.32 s | 194.4 | 599 ms |

Before figures are two runs per level (shown as run 1 / run 2). After figures are one run per level. Run-to-run noise was about 3%. That is roughly 2.6x the throughput and 3x lower p95 at 20 users, and about 2x the throughput with p95 falling from 1.4 s to 0.6 s at 100 users.

**What this does and does not prove.** The scorer was shown to be the bottleneck by the 0-versus-100 history isolation test plus the before/after load gain. It was not shown with a profiler flame graph.

### 2. A dedup race on concurrent identical requests

**How it was found.** Reading `processTransaction` in `src/services/fraudService.js`: the duplicate check (`resolveExistingDeviceEvent` and a `Transaction.findOne` on the SHA-256 fingerprint) runs **before** the Gemini call, but `Transaction.create` runs **after** it. Sequential retries were safe. Concurrent identical requests could all pass the check before any of them wrote, and each would call Gemini.

**Reproduced.** `scripts/bench-dedup.js` fires 20 concurrent identical requests with counters on the mocked Gemini:

| | Transactions created | Reported duplicate | Errors | Gemini calls |
|---|---:|---:|---:|---:|
| Before | 1 | 19 | 0 | **18** |
| After (3 runs) | 1 | 19 | 0 | **1** |

The data was never corrupted, since the fingerprint check still caught the duplicates. The bug was 17 wasted LLM calls per burst.

**Fix.** A single-flight `Map` keyed by fingerprint wraps `processTransaction` (the original is now `processTransactionOnce`). Concurrent identical requests share one in-flight promise.

**Known limit.** The map is per process. Running several server instances would need a database or Redis lock to get the same guarantee.

### 3. Retries are cheap by design

A 1,000-event replay (`scripts/bench-dedup.js`, part 1) mixed new events with retries of earlier ones. About 28% of events were retries (270 to 290 per run across runs, random mix).

- Every retry returned `duplicate: true` with **no Gemini call**. Gemini calls equalled the number of unique events (for example 710 before the fix and 719, 730 and 722 across three runs after).
- Latency with Gemini mocked, so database work only: duplicate path p95 about 14 ms, new events about 50 to 58 ms.

The retry share was set by the mix I chose, so read these as raw counts, not as a "percent saved" figure.

Load test on the duplicate-retry path (fingerprint dedup), 0% errors:

| Virtual users | Requests/s | p95 |
|---:|---:|---:|
| 20 | 431 | 56 ms |
| 50 | 479 | 115 ms |
| 100 | 486 | 234 ms |

This path is faster because it skips scoring and Gemini on purpose. It is not an optimisation of the scoring work.

### 4. Other checks

- **Login rate limiter.** 11 rapid attempts to `/api/family/login`: attempts 1 to 10 returned HTTP 400 (wrong credentials) and attempt 11 returned HTTP 429. The limit is 10 per 15 minutes per IP.
- **Existing tests.** All five backend suites (fraud engine, password reset, fraud service, device pairing race, device SMS endpoint) pass unchanged after both code changes.
- **Fraud engine on a labeled set.** 51 hand-built cases (13 fraud, 38 legitimate): precision 100%, recall 100%, 0 false positives. These are my own cases, written against my own engine, so treat this as a regression check and not as an accuracy claim.
- **Indexes.** `transactions` already has `elderId_1_transactionTime_-1` and `fingerprint_1`, so no index change was needed.

### Honest limits

- Local, single-machine numbers. They are conservative and are not production capacity.
- Gemini was mocked, so latencies exclude real Gemini time.
- Single-flight dedup is per process only.
- The scoring bottleneck was found by controlled isolation and before/after load, not by a profiler flame graph.
- Nothing here was measured on the deployed Render or Vercel services.

### Reproduce it

Run from the repo root. On PowerShell, set variables with `$env:NAME="value"` instead of `export`.

**Dedup race and 1,000-event replay**

```bash
export BENCH_MONGO="mongodb://localhost:27017/suraksha_bench"
node backend/scripts/bench-dedup.js
```

**Scoring microbenchmark** (`N` is the call count, `HIST` is the history size)

```bash
N=10000 HIST=0   node backend/scripts/bench-scoring2.js
N=10000 HIST=100 node backend/scripts/bench-scoring2.js
```

**Load test** (needs [k6](https://k6.io) and a local MongoDB, never Atlas)

```bash
cd backend
export MONGO_URI="mongodb://localhost:27017/suraksha_load"
export JWT_SECRET="any-local-secret"
export PORT=5055

node scripts/seed-load.js    # creates one elder and one family, writes scripts/load-seed.json
node -r ./scripts/mock-gemini-preload.js src/index.js    # start the server with Gemini stubbed
```

Then, in a second terminal:

```bash
k6 run -e MODE=new -e VUS=20 scripts/load.js    # new transactions
k6 run -e MODE=dup -e VUS=20 scripts/load.js    # duplicate-retry path
```

`scripts/load-seed.json` contains a test token and is gitignored. Do not commit it.

---

## Security and privacy

- Family and elder accounts use JWT auth with bcrypt-hashed passwords. Android uses a separate, device-scoped JWT.
- Pairing is one-time: a 12-character code, valid for 10 minutes, exchanged for a device token that is encrypted at rest with the Android Keystore.
- The Android app **does not read the SMS inbox or history**. It reacts only to new SMS broadcasts. The transaction path forwards bank-like events; a separate local pre-filter forwards only likely scam candidates after redaction. Ordinary messages are not uploaded.
- Role and ownership checks on protected routes, so a family can only reach its own elders.
- Helmet headers, rate limiting on login, registration, forgot-password and device pairing, input validation, secrets in environment variables, HTTPS-only traffic from the app.
- Forgot-password responses never reveal whether an account exists.

---

## Repository layout

This is a monorepo. Each folder deploys independently.

```
suraksha-digi/
├── backend/     Node.js + Express API, fraud engine, background jobs     → deployed on Render
├── frontend/    React 19 + Vite family dashboard                         → deployed on Vercel
└── android/     Native Java companion app (SMS capture, offline queue)   → built locally as an APK
```

| Folder | Details |
|---|---|
| [`backend/`](./backend) | API routes, models, services, tests, benchmark scripts. See its [README](./backend/README.md). |
| [`frontend/`](./frontend) | Pages, auth context, Axios client. See its [README](./frontend/README.md). |
| [`android/`](./android) | Receiver, queue, upload job, Keystore storage. See its [README](./android/README.md). |

**Deployment mapping:** Render uses `backend` as its Root Directory and Vercel uses `frontend`, so a commit that only touches one folder does not rebuild the other.

---

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Node.js, Express, Mongoose, node-cron, Nodemailer |
| Database | MongoDB Atlas |
| AI | Gemini 2.5 Flash (explanations and parsing fallback only) |
| Frontend | React 19, React Router 7, Vite 8, Axios, Context API |
| Mobile | Native Android (Java), BroadcastReceiver, JobScheduler, SQLite, Android Keystore |
| Security | JWT, bcryptjs, Helmet, express-rate-limit |
| Load testing | k6 (local only) |
| Hosting | Render (API), Vercel (dashboard) |

---

## Run it locally

**Requirements:** Node.js 18+, a MongoDB connection string, a Gemini API key. Android Studio and a physical phone are needed only for the companion app.

```bash
git clone https://github.com/aayushtiwari307/suraksha-digi.git
cd suraksha-digi
```

**Backend**

```bash
cd backend
npm install
# create backend/.env using the table below
npm start          # http://localhost:5000
```

**Frontend**

```bash
cd frontend
npm install
echo "VITE_API_URL=http://localhost:5000/api" > .env
npm run dev        # http://localhost:5173
```

**Android:** open the `android/` folder (not the repo root) in Android Studio, let Gradle sync, build the APK, install it on a real device, enter the API URL, and pair using a code generated from **Manage Elders**. Emulators cannot receive real SMS.

### Environment variables (`backend/.env`)

| Variable | Required | Purpose |
|---|---|---|
| `MONGO_URI` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | Signs family, elder and device tokens |
| `GEMINI_API_KEY` | yes | Explanations and parser fallback |
| `PORT` | no | Defaults to 5000 |
| `FRONTEND_URL` | for password reset | Base URL used in reset links |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | for password reset | Mail delivery for the forgot-password flow |

Never commit `.env` files. `.gitignore` already excludes them.

### Tests

```bash
cd backend
npm test
```

Runs the fraud engine, auth flow, fraud service, device pairing and device SMS endpoint suites. The benchmark and load scripts in `backend/scripts/` are separate from `npm test`. See [Reproduce it](#reproduce-it).

---

## API overview

| Area | Endpoints |
|---|---|
| Accounts | `POST /api/family/register`, `/login` · `POST /api/elders/register`, `/login` |
| Password reset | `POST /api/auth/forgot-password`, `/reset-password` |
| Elders | `GET /api/family/elders` · `PATCH /api/elders/:id` · `POST /api/elders/:id/device-pair` |
| Medication | `POST /api/medications/add` · `GET /api/medications/elder/:id` · `PUT /api/medications/mark-taken/:id` |
| Transactions | `POST /api/transactions/ingest-sms` · `GET /api/transactions/elder/:id` |
| Alerts | `GET /api/alerts/elder/:id` · `PUT /api/alerts/resolve/:id` |
| AI helpers | `POST /api/ai/analyze-transaction`, `/hindi-guidance`, `/safety-message` |
| Android device | `POST /api/devices/pair`, `/sms-event`, `/auto-message`, `/shared-message` · `DELETE /api/devices/me` |

---

## Known limitations

This is a portfolio project and it is built to show engineering judgement, not to claim production readiness.

- SMS parsing is regex-based and tuned to common Indian bank and UPI formats. Gemini is the fallback when the parser cannot extract the key fields, so unusual wordings can still be missed.
- One Android device per elder at a time.
- It has not been through Play Store review, a security audit, or testing across many device manufacturers. On some OEM skins (for example MIUI) battery restrictions must be relaxed manually or SMS delivery is blocked even with a correct manifest.
- The free Render instance sleeps when idle, so the first request after a quiet period can take around a minute.
- Request dedup (single-flight) is per process. Running multiple server instances would need a shared database or Redis lock.
- Performance numbers are local, single-machine and Gemini-mocked. They have not been measured on the deployed services.

---

<div align="center">

Built solo by **[Aayush Tiwari](https://github.com/aayushtiwari307)**

</div>
