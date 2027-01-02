package com.surakshadigi.companion;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;

public class SmsReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;

        Diag.log("receiver: SMS_RECEIVED");

        synchronized (QueueDb.DEVICE_STATE_LOCK) {
            if (!SecureStore.hasToken(context)) {
                Diag.log("receiver: stopped, phone is not paired");
                return;
            }

            SmsMessage[] messages = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if (messages == null || messages.length == 0) {
                Diag.log("receiver: stopped, no PDUs");
                return;
            }

            StringBuilder body = new StringBuilder();
            String sender = messages[0].getDisplayOriginatingAddress();
            long receivedAt = messages[0].getTimestampMillis();
            for (SmsMessage message : messages) {
                if (message == null) continue;
                if (body.length() > 0) body.append(' ');
                body.append(message.getMessageBody());
                receivedAt = Math.max(receivedAt, message.getTimestampMillis());
            }

            String raw = body.toString().trim();
            if (raw.isEmpty()) {
                Diag.log("receiver: stopped, empty body");
                return;
            }
            Diag.log("receiver: parsed parts=" + messages.length);

            long stableReceivedAt = receivedAt > 0 ? receivedAt : System.currentTimeMillis();

            // Bank/transaction pipeline. A failure here must not stop scam screening.
            try {
                boolean transaction = SmsFilter.looksLikeTransactionSms(context, sender, raw);
                Diag.log("transaction: match=" + transaction);
                if (transaction) {
                    String sanitizedMessage = SmsFilter.redactOtpCodes(raw);
                    String eventId = EventIds.transaction(sender, sanitizedMessage, stableReceivedAt);
                    QueueDb db = new QueueDb(context);
                    try {
                        boolean added = db.enqueue(eventId, sender, sanitizedMessage, stableReceivedAt);
                        Diag.log("transaction: queued new=" + added);
                    } finally {
                        db.close();
                    }
                    Diag.log("transaction: job scheduled=" + UploadJobService.schedule(context));
                }
            } catch (Exception error) {
                Diag.log("transaction: failed " + error.getClass().getSimpleName());
            }

            // Separately screen every newly received SMS locally. Only a
            // locally detected scam candidate enters the redacted analysis queue.
            try {
                boolean candidate = SmsScamFilter.shouldAnalyze(raw, sender);
                Diag.log("screening: candidate=" + candidate);
                if (candidate) {
                    String redacted = SmsPrivacy.redact(raw);
                    String analysisEventId = EventIds.analysis(
                            AppPrefs.getOrCreateEventSalt(context), sender, redacted, stableReceivedAt);
                    MessageAnalysisQueueDb analysisDb = new MessageAnalysisQueueDb(context);
                    try {
                        boolean added = analysisDb.enqueue(analysisEventId, redacted, stableReceivedAt);
                        Diag.log("screening: redacted and queued new=" + added);
                    } finally {
                        analysisDb.close();
                    }
                    Diag.log("screening: job scheduled=" + MessageAnalysisUploadJobService.schedule(context));
                }
            } catch (Exception error) {
                // A failure in scam screening must never block transaction ingestion.
                Diag.log("screening: failed " + error.getClass().getSimpleName());
            }
        }
    }
}
