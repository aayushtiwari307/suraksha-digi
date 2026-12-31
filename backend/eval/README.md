# SMS evaluation data

This directory contains non-sensitive synthetic development examples for SurakshaDigi.

## Phase 2: transaction-pipeline baseline

From `backend/`:

```powershell
node scripts/evaluate-messages.js --file eval/synthetic-dev.jsonl
```

This preserves the original transaction-focused baseline for comparison. It is expected to return `UNKNOWN` for most non-transaction messages because the transaction pipeline is not the general scam detector.

## Phase 3: deterministic general-message rules

From `backend/`:

```powershell
node scripts/evaluate-general-scam.js --file eval/synthetic-dev.jsonl
```

This evaluates the Phase 3 rule engine only. It does not call Gemini. It accepts synthetic `dev` rows only and prints message IDs rather than message text for misses.

## Gemini development comparison (Phase 2 evaluator only)

Set `GEMINI_API_KEY` in your local backend `.env`, then run:

```powershell
node scripts/evaluate-messages.js --file eval/synthetic-dev.jsonl --gemini
```

The evaluator refuses any dataset containing `split: "test"` or `source: "real"`. OTP-category messages are evaluated locally and are never sent to Gemini. OTP values in other messages are redacted before the request.

## Private real-message dataset

Create `backend/eval/private/` locally. It is excluded by the root `.gitignore`; never force-add files from it. Collect only messages obtained with informed consent. Mask names, phone numbers, bank/account/card identifiers, OTPs, balances and other personal data before labelling them. Never place unredacted messages in a public issue, pull request, chat, or commit.

Use one JSON object per line with these fields:

- `id`: non-identifying case ID
- `text`: redacted message text
- `sender`: masked sender ID or sender category
- `category`: `transaction`, `scam`, `otp`, `promo`, or `notification`
- `status`: `COMPLETED`, `PENDING`, `FAILED`, `INFORMATIONAL`, or `UNKNOWN`
- `expectedVerdict`: `HIGH_RISK`, `SUSPICIOUS`, `NO_WARNING_SIGNS`, or `UNKNOWN`
- `source`: `real` or `synthetic`
- `split`: `dev` or `test`

Keep the held-out `test` split separate. Do not use it for prompt tuning or development comparisons. Evaluators print only IDs for misses from private data.

Synthetic labels are illustrative and should be reviewed before they are used as acceptance criteria. The dataset is a starting benchmark, not evidence of real-world accuracy.
