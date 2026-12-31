# SMS evaluation data

This directory contains non-sensitive synthetic development examples for the SurakshaDigi message evaluator.

## Run the offline baseline

From `backend/`:

```powershell
node scripts/evaluate-messages.js --file eval/synthetic-dev.jsonl
```

The offline baseline uses the current deterministic transaction pipeline. It intentionally returns `UNKNOWN` for non-transaction messages because the separate scam classifier has not been implemented yet.

## Optional Gemini development comparison

Set `GEMINI_API_KEY` in your local backend `.env`, then run:

```powershell
node scripts/evaluate-messages.js --file eval/synthetic-dev.jsonl --gemini
```

The evaluator refuses any dataset containing `split: "test"` or `source: "real"`. OTP-category messages are evaluated locally and are never sent to Gemini. Any OTP values in other messages are redacted before the request.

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

Keep the held-out `test` split separate. Do not use it for prompt tuning or development comparisons. The evaluator prints only IDs for missed examples from private data.

Synthetic labels are illustrative and should be reviewed before they are used as acceptance criteria. This dataset is a starting benchmark, not evidence of real-world accuracy.
