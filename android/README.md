# SurakshaDigi Android Companion

Real-time Android SMS companion for an elder-care fraud detection system. Captures bank transaction SMS, queues events offline, securely syncs them to a Node/Express fraud engine, and surfaces suspicious transactions on a family dashboard — validated end-to-end against **real bank SMS on a real device**, not a simulated form.

```
Real SMS → Android → Secure API → Fraud Engine → Alert → Family Dashboard
```

- **Backend repo:** [suraksha-digi](https://github.com/aayushtiwari307/suraksha-digi)
- **Frontend (family dashboard) repo:** [suraksha-digi-dashboard](https://github.com/aayushtiwari307/suraksha-digi-dashboard)
- **Live dashboard:** https://suraksha-digi-dashboard.vercel.app

## Why this stands out

- **Real Android integration** — intercepts live `SMS_RECEIVED` broadcasts on a physical device, not a simulated SMS input box.
- **Offline-first queue** — SMS events persist in a local SQLite queue and retry via Android `JobScheduler` until the backend confirms upload; nothing is lost on a network drop.
- **Deterministic fraud scoring** — the backend owns the risk decision (recipient novelty, amount deviation, unusual time, velocity, scam keywords); AI is used only to explain the decision, never to make it.
- **Secure device pairing** — one-time pairing codes exchange for a scoped device JWT, encrypted at rest via Android Keystore.
- **Proven on a real device** — two live ₹1 UPI transactions were sent, detected, uploaded, and correctly appeared on the live family dashboard in real time.

## Prefer a quick look without the Android setup?

Building and pairing the Android app takes a few minutes of setup. If you'd rather see the fraud-detection pipeline immediately, the [live dashboard](https://suraksha-digi-dashboard.vercel.app) has a **"Simulate Incoming SMS"** page — paste any bank-style transaction text for a chosen elder and it runs through the exact same real fraud engine (parsing, signal scoring, alert creation) this app feeds into. This repo exists to prove that same pipeline also works from a real phone, with zero manual steps.

## How it works

1. A family member generates a one-time 12-character pairing code for an elder from the SurakshaDigi web dashboard.
2. The Android app is paired using that code + the backend API URL, generating a stable installation ID and a scoped device JWT.
3. Once SMS permission is granted, the app reacts to new `SMS_RECEIVED` broadcasts. It does not query or read the existing SMS inbox/history.
4. Each new message is checked locally by a conservative scam-candidate pre-filter:
   - Ordinary personal messages, routine promotions, and benign OTP deliveries stay on the phone and are not uploaded.
   - Messages matching credential-harvesting, remote-access, suspicious-link, urgent account-action, callback, prize-fee, or identity-document patterns are redacted locally and placed in a separate analysis queue.
   - The automatic queue stores no sender number. Rows older than seven days are purged whenever the queue database is opened.
5. Bank/UPI transaction-like messages continue through the original transaction queue and `POST /api/devices/sms-event` pipeline unchanged. A message that independently matches scam patterns can also enter the separate redacted analysis queue.
6. The automatic analysis job uploads redacted candidates to authenticated `POST /api/devices/auto-message`. The backend applies the full scam classifier, stores the result with source `auto_device`, and retains the redacted analysis for 90 days.
7. `HIGH_RISK` and `SUSPICIOUS` results produce a private phone notification that does not display the original message. Temporary network or rate-limit failures retry through Android `JobScheduler`.
8. The Share → preview → Analyze flow remains available for a user who wants to submit a particular message manually.

## Local screening tests

The on-device candidate filter and redactor are plain Java and have a standalone JDK test harness. From the `android/` directory in PowerShell:

```powershell
$testOut = Join-Path $env:TEMP "surakshadigi-screening-test"
New-Item -ItemType Directory -Force $testOut | Out-Null

javac -d $testOut `
  app/src/main/java/com/surakshadigi/companion/SmsScamFilter.java `
  app/src/main/java/com/surakshadigi/companion/SmsPrivacy.java `
  scripts/SmsLocalScreeningTest.java

if ($LASTEXITCODE -ne 0) { throw "Java screening tests did not compile." }

java -cp $testOut com.surakshadigi.companion.SmsLocalScreeningTest
if ($LASTEXITCODE -ne 0) { throw "Java screening tests failed." }
```

## Tech stack

- **Language:** Java
- **Platform:** Android SDK (native, no framework)
- **Background work:** `BroadcastReceiver` (SMS interception), `JobScheduler` (reliable retry/upload)
- **Local storage:** SQLite (pending-event queue), Android Keystore (encrypted device token)
- **Networking:** HTTPS calls to the SurakshaDigi backend REST API

## Security & privacy

- Does **not** read the phone's SMS inbox/history — only reacts to new incoming SMS broadcasts while paired.
- Every new message is screened locally using conservative patterns. Ordinary messages stay on the phone; only candidate scam messages are sent after OTP/PIN, phone, account, identity, balance, email, UPI-ID and URL redaction.
- Automatic-analysis queue rows store redacted message text only (no sender number). Rows older than seven days are purged whenever the queue database is opened.
- Automatic analysis results are stored as `auto_device` with the existing 90-day server retention. Phone notifications for suspicious/high-risk results do not show original message content.
- Device auth token is encrypted via Android Keystore before storage.
- Pending events remain local until the backend confirms receipt.
- Cleartext traffic is disabled at the manifest level; HTTPS only.

## Setup

**Requirements:** Android Studio (recent stable), a physical Android device (emulators can't receive real SMS).

```
git clone https://github.com/aayushtiwari307/suraksha-digi-android.git
```

1. Open the project root in Android Studio, let Gradle sync.
2. Build → Build Bundle(s) / APK(s) → Build APK(s).
3. Install the generated `app-debug.apk` on an Android phone.
4. Open the app and enter the backend API URL (e.g. `https://suraksha-digi-backend.onrender.com/api`).
5. Generate a pairing code for an elder from the web dashboard (valid 10 minutes) and enter it in the app.
6. Grant SMS permission when prompted.
7. On Xiaomi/MIUI (and some other OEM skins), also allow the app to run in the background and disable battery optimization for it — see Engineering Challenges below.

## Engineering challenges & fixes

Two real bugs were found and fixed while validating this against a live device:

- **Compile-time exception handling:** `SmsReceiver.java`'s SHA-256 event-ID logic could throw a checked `NoSuchAlgorithmException` from inside `onReceive()`, which cannot declare `throws`. Fixed by catching internally and rethrowing as unchecked.
- **Silent broadcast drop (root cause of missed real-world SMS):** `SmsReceiver` was declared `android:exported="false"`. Since `SMS_RECEIVED` is a system broadcast from a different UID (the Telephony framework), Android requires `exported="true"` for the receiver to ever get it — with `false`, the broadcast was silently dropped with zero error or log output. Fixed by setting `exported="true"`, which immediately resolved real-SMS detection in live testing.
- On some OEM Android skins (notably Xiaomi/MIUI), background/battery restrictions independently block SMS delivery even with the manifest fixed — resolved by enabling "No restrictions" battery mode and Autostart for the app.

## Known limitations

- The on-device pre-filter currently relies on English-language patterns. It is a first-pass candidate detector, not a guarantee that every scam (especially regional-language or novel wording) will be detected.


This is a portfolio/demo project, not a published or production app — it hasn't gone through Play Store review, security auditing, or multi-device-manufacturer QA.

- SMS parsing is regex/keyword-based, tuned to common Indian bank SMS formats — won't catch every wording variation.
- No in-app forgot-password recovery for the associated family account yet (handled at the backend/dashboard level).
- Only one Android device can be paired per elder profile at a time.

## License

Personal portfolio project. Not licensed for commercial use.
