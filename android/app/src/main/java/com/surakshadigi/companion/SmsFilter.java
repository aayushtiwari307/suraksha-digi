package com.surakshadigi.companion;

import android.content.Context;

import java.util.Locale;
import java.util.regex.Pattern;

public final class SmsFilter {
    private static final Pattern OTP_AFTER_CONTEXT = Pattern.compile(
            "(?i)(\\b(?:otp|one[- ]time password|verification code)\\b(?:[^.!?\\n]|\\.\\d){0,100}\\b(?:is|:|=)\\s*)\\d{4,8}\\b");
    private static final Pattern OTP_AFTER_LABEL = Pattern.compile(
            "(?i)(\\b(?:otp|one[- ]time password|verification code)(?:\\s+code)?\\s*(?:is\\s*)?[:=-]?\\s*)\\d{4,8}\\b");
    private static final Pattern OTP_BEFORE_LABEL = Pattern.compile(
            "(?i)\\b\\d{4,8}\\b(?=\\s+(?:is your|is the|is an)\\s+(?:otp|one[- ]time password|verification code)\\b)");

    private SmsFilter() {}

    /** Redacts OTP values before an SMS can be persisted in the offline queue. */
    public static String redactOtpCodes(String message) {
        if (message == null) return "";
        String redacted = OTP_AFTER_CONTEXT.matcher(message).replaceAll("$1[REDACTED]");
        redacted = OTP_AFTER_LABEL.matcher(redacted).replaceAll("$1[REDACTED]");
        return OTP_BEFORE_LABEL.matcher(redacted).replaceAll("[REDACTED]");
    }

    public static boolean looksLikeTransactionSms(Context context, String sender, String message) {
        String normalizedSender = normalizeSender(sender);
        String text = (message == null ? "" : message).toLowerCase(Locale.ROOT);
        boolean hasMoney = text.matches("(?s).*?(₹|rs\\.?\\s*|inr\\s*|\\b\\d[\\d,]*(?:\\.\\d{1,2})?\\s*(?:debited|credited|spent|paid|transferred)).*");
        boolean transactionCue = text.matches("(?s).*\\b(debited|credited|upi|transaction|transferred|spent|paid|payment|withdrawn|a/c|account)\\b.*");
        boolean bankSender = false;
        for (String configured : AppPrefs.getBankSenders(context).split(",")) {
            String candidate = normalizeSender(configured);
            if (!candidate.isEmpty() && normalizedSender.contains(candidate)) {
                bankSender = true;
                break;
            }
        }
        return hasMoney && (bankSender || transactionCue);
    }

    public static String normalizeSender(String sender) {
        if (sender == null) return "";
        return sender.replaceAll("[^A-Za-z0-9]", "").toUpperCase(Locale.ROOT);
    }
}
