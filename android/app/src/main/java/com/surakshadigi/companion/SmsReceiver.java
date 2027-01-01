package com.surakshadigi.companion;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

public class SmsReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;

        synchronized (QueueDb.DEVICE_STATE_LOCK) {
            if (!SecureStore.hasToken(context)) return;

            SmsMessage[] messages = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if (messages == null || messages.length == 0) return;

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
            if (raw.isEmpty()) return;

            long stableReceivedAt = receivedAt > 0 ? receivedAt : System.currentTimeMillis();

            // Preserve the existing bank/transaction pipeline exactly as before.
            if (SmsFilter.looksLikeTransactionSms(context, sender, raw)) {
                String sanitizedMessage = SmsFilter.redactOtpCodes(raw);
                String eventId = deterministicEventId(sender, sanitizedMessage, stableReceivedAt);
                QueueDb db = new QueueDb(context);
                try {
                    db.enqueue(eventId, sender, sanitizedMessage, stableReceivedAt);
                } finally {
                    db.close();
                }
                UploadJobService.schedule(context);
            }

            // Separately screen every newly received SMS locally. Only a
            // locally detected scam candidate enters the redacted analysis queue.
            try {
                if (SmsScamFilter.shouldAnalyze(raw)) {
                    String redacted = SmsPrivacy.redact(raw);
                    String analysisEventId = deterministicAnalysisEventId(sender, redacted, stableReceivedAt);
                    MessageAnalysisQueueDb analysisDb = new MessageAnalysisQueueDb(context);
                    try {
                        analysisDb.enqueue(analysisEventId, redacted, stableReceivedAt);
                    } finally {
                        analysisDb.close();
                    }
                    MessageAnalysisUploadJobService.schedule(context);
                }
            } catch (Exception ignored) {
                // A failure in scam screening must never block transaction ingestion.
            }
        }
    }

    private static String deterministicEventId(String sender, String message, long receivedAt) {
        String normalizedSender = sender == null ? "" : sender.trim();
        String normalizedMessage = message == null ? "" : message.trim().replaceAll("\\s+", " ");
        return sha256(normalizedSender + "|" + receivedAt + "|" + normalizedMessage);
    }

    // The automatic analysis queue does not persist the originating phone number.
    private static String deterministicAnalysisEventId(String sender, String redactedMessage, long receivedAt) {
        String normalizedSender = sender == null ? "" : sender.trim();
        String normalizedMessage = redactedMessage == null ? "" : redactedMessage.trim().replaceAll("\\s+", " ");
        // Sender participates only in the one-way event hash; it is not stored or uploaded.
        return sha256(normalizedSender + "|" + receivedAt + "|" + normalizedMessage);
    }

    private static String sha256(String source) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(source.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) hex.append(String.format("%02x", b & 0xff));
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new RuntimeException("SHA-256 not available", e);
        }
    }
}
