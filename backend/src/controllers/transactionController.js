const Transaction = require('../models/Transaction');
const Alert = require('../models/Alert');
const { parseBankSms, redactOtpCodes } = require('../utils/smsParser');
const { getTransactionStatus } = require('../utils/messageStatus');
const { getISTDateString } = require('../utils/istTime');
const { parseTransactionSmsWithGemini } = require('../config/gemini');
const { processTransaction, resolveExistingDeviceEvent } = require('../services/fraudService');
const { isValidObjectId, validateSmsIngestion } = require('../utils/validators');

const parseFallbackDateTime = (dateString, timeString, fallbackDate = new Date()) => {
  if (!timeString && !dateString) return null;
  const receipt = fallbackDate instanceof Date && !Number.isNaN(fallbackDate.getTime()) ? fallbackDate : new Date();
  const effectiveTime = timeString || receipt.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
  const timeMatch = effectiveTime.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!timeMatch) return null;

  let hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const period = timeMatch[3]?.toUpperCase();
  if (minute > 59) return null;

  if (period) {
    if (hour < 1 || hour > 12) return null;
    hour %= 12;
    if (period === 'PM') hour += 12;
  } else if (hour > 23) {
    return null;
  }

  let datePart = dateString;
  if (datePart) {
    const dateMatch = datePart.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!dateMatch) return null;
    const day = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const year = Number(dateMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const check = new Date(`${candidate}T00:00:00Z`);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) return null;
    datePart = candidate;
  }

  const date = datePart || getISTDateString(new Date(receipt.getTime() + (5 * 60 + 30) * 60 * 1000));
  const result = new Date(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:30`);
  return Number.isNaN(result.getTime()) ? null : result;
};

const notRecordedResult = (status, message) => ({
  recorded: false,
  status,
  verdict: 'UNKNOWN',
  message,
  duplicate: false,
  parser: 'status-check',
  transaction: null,
  alert: null,
});

const getTransactionVerdict = (transaction) => {
  if (transaction?.riskLevel === 'high') return 'HIGH_RISK';
  if (transaction?.riskLevel === 'medium') return 'SUSPICIOUS';
  if (transaction?.riskLevel === 'low') return 'NO_WARNING_SIGNS';
  return 'UNKNOWN';
};

const processIncomingSms = async ({ elderId, rawMessage, source = 'simulation', deviceId = null, eventId = null, receivedAt = new Date(), sender = '' }) => {
  // Fast path for an exact Android event retry: skip re-parsing the SMS.
  // This matters more than it looks — the Gemini fallback below fires
  // whenever the regex parser yields an unknown recipient or unknown
  // transaction type, which is exactly the profile of a scam SMS. Without
  // this early return, every retry of a scam SMS would trigger a fresh
  // Gemini call, and a Gemini outage would turn a harmless duplicate into
  // a 422 error that the phone would then retry again.
  //
  // Crucially, this does NOT re-implement duplicate detection or alert
  // recovery. It delegates to the single shared implementation in
  // fraudService, which also repairs a missing HIGH-risk alert. A previous
  // version of this function had its own parallel copy of that check with
  // a raw `Alert.findOne` and no recovery step, which meant the real
  // Android retry path silently never got the recovery it most needed.
  // Keep exactly one implementation — do not re-inline this logic here.
  if (deviceId && eventId) {
    const existingEvent = await resolveExistingDeviceEvent({ deviceId, eventId });
    if (existingEvent) return { ...existingEvent, parser: 'dedup-event', recorded: true, status: 'COMPLETED', verdict: getTransactionVerdict(existingEvent.transaction), message: 'This transaction was already processed.' };
  }

  const status = getTransactionStatus(rawMessage);
  if (status !== 'COMPLETED') {
    return notRecordedResult(
      status,
      status === 'UNKNOWN'
        ? 'A transaction-like action was mentioned, but there is not enough evidence to confirm that money moved. Nothing was recorded.'
        : 'Not recorded as a completed transaction. This message has not been checked for scams yet.'
    );
  }

  let parsed = parseBankSms(rawMessage, receivedAt);
  let parser = 'regex';

  // Recipient extraction is optional. A missing recipient must not trigger
  // Gemini or prevent an otherwise well-formed debit/credit from recording.
  const regexNeedsFallback = !parsed.success || parsed.data.transactionType === 'unknown';

  if (regexNeedsFallback) {
    const fallback = await parseTransactionSmsWithGemini(redactOtpCodes(rawMessage));
    if (fallback) {
      const fallbackDateTime = parseFallbackDateTime(fallback.date, fallback.time, receivedAt);
      const regexData = parsed.success ? parsed.data : {};
      parsed = {
        success: true,
        data: {
          ...regexData,
          rawMessage: redactOtpCodes(rawMessage.trim()),
          amount: fallback.amount || regexData.amount,
          recipient: fallback.recipient || regexData.recipient || 'Unknown recipient',
          transactionType: fallback.transactionType || regexData.transactionType || 'unknown',
          transactionTime: fallbackDateTime || regexData.transactionTime || new Date(receivedAt),
          transactionTimeSource: fallbackDateTime ? 'gemini' : (regexData.transactionTimeSource || 'receivedAt'),
          reference: fallback.reference || regexData.reference || null,
        },
      };
      parser = 'gemini-fallback';
    }
  }

  if (!parsed.success || !parsed.data.amount) {
    return notRecordedResult(
      'UNKNOWN',
      'The message looks like a completed transaction, but its amount could not be extracted. Nothing was recorded.'
    );
  }

  return processTransaction({
    elderId,
    ...parsed.data,
    source,
    deviceId,
    eventId,
    sender,
  }).then((result) => ({
    ...result,
    parser,
    recorded: true,
    status: 'COMPLETED',
    verdict: getTransactionVerdict(result.transaction),
    message: result.duplicate ? 'This transaction was already processed.' : 'SMS processed successfully.',
  }));
};

const ingestSms = async (req, res) => {
  try {
    const validation = validateSmsIngestion(req.body);
    if (!validation.valid) {
      return res.status(400).json({ success: false, message: validation.message });
    }

    const result = await processIncomingSms({
      elderId: req.body.elderId,
      rawMessage: req.body.rawMessage,
      source: 'simulation',
      receivedAt: new Date(),
    });

    const statusCode = result.recorded === false || result.duplicate ? 200 : 201;
    return res.status(statusCode).json({
      success: true,
      recorded: result.recorded,
      status: result.status,
      verdict: result.verdict,
      message: result.message,
      duplicate: result.duplicate,
      parser: result.parser,
      transaction: result.transaction,
      alert: result.alert,
    });
  } catch (error) {
    console.error(error);
    const status = error.statusCode || 500;
    return res.status(status).json({ success: false, message: status === 500 ? 'Server error' : error.message, ...(error.code ? { code: error.code } : {}) });
  }
};

const getElderTransactions = async (req, res) => {
  try {
    const { elderId } = req.params;
    if (!isValidObjectId(elderId)) {
      return res.status(400).json({ success: false, message: 'Invalid elder ID' });
    }

    const requestedLimit = Number(req.query.limit || 20);
    const limit = Number.isFinite(requestedLimit) ? Math.min(50, Math.max(1, Math.floor(requestedLimit))) : 20;

    const transactions = await Transaction.find({ elderId })
      .sort({ transactionTime: -1 })
      .limit(limit);

    return res.status(200).json({ success: true, count: transactions.length, transactions });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

module.exports = { ingestSms, getElderTransactions, processIncomingSms };
