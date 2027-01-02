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
        return TransactionSmsRules.looksLikeTransaction(sender, message, AppPrefs.getBankSenders(context));
    }

    public static String normalizeSender(String sender) {
        return TransactionSmsRules.normalizeSender(sender);
    }
}
