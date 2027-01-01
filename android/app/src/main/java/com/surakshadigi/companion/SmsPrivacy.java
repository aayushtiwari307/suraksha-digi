package com.surakshadigi.companion;

import java.util.regex.Pattern;

/** Redacts sensitive identifiers on-device before automatic SMS queueing. */
public final class SmsPrivacy {
    private static final Pattern URL = Pattern.compile("(?i)\\b(?:https?://|www\\.)[^\\s]+");
    private static final Pattern DOMAIN = Pattern.compile("(?i)(?<![@\\w])\\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,}\\b(?:[/?#][^\\s]*)?");
    private static final Pattern OTP = Pattern.compile("(?i)\\b((?:otp|one[- ]time password|verification code|security code)\\b[^.!?\\n]{0,70}?)(\\b\\d{4,8}\\b)");
    private static final Pattern OTP_BEFORE_LABEL = Pattern.compile("(?i)\\b\\d{4,8}\\b(?=\\s+(?:is your|is the|is an)\\s+(?:otp|one[- ]time password|verification code)\\b)");
    private static final Pattern PIN_CVV = Pattern.compile("(?i)\\b((?:cvv|cvc|upi\\s+pin|atm\\s+pin|pin)\\b[^.!?\\n]{0,35}?)(\\b\\d{3,6}\\b)");
    private static final Pattern PAN = Pattern.compile("(?i)\\b[A-Z]{5}\\d{4}[A-Z]\\b");
    private static final Pattern PHONE = Pattern.compile("(?<!\\w)(?:\\+?\\d{1,3}[\\s().-]?)?\\d(?:[\\s().-]*\\d){9,14}(?!\\w)");
    private static final Pattern AADHAAR = Pattern.compile("\\b\\d{12}\\b");
    private static final Pattern CARD = Pattern.compile("\\b\\d{13,19}\\b");
    private static final Pattern ACCOUNT = Pattern.compile("(?i)\\b((?:a/c|acct|account|card)\\s*(?:no\\.?|number|#)?\\s*[:#-]?\\s*)(?:x{2,}[\\s-]*\\d{2,}|\\d[\\d -]{5,18}\\d)\\b");
    private static final Pattern BALANCE = Pattern.compile("(?i)\\b((?:available\\s+balance|avl\\.?\\s*bal(?:ance)?|balance)\\b\\s*(?:is|:|=)?\\s*)(?:₹|rs\\.?|inr)?\\s*[\\d,]+(?:\\.\\d{1,2})?");

    private SmsPrivacy() {}

    public static String redact(String input) {
        if (input == null) return "";
        String text = URL.matcher(input).replaceAll("[LINK REDACTED]");
        text = DOMAIN.matcher(text).replaceAll("[LINK REDACTED]");
        text = OTP.matcher(text).replaceAll("$1[CODE REDACTED]");
        text = OTP_BEFORE_LABEL.matcher(text).replaceAll("[CODE REDACTED]");
        text = PIN_CVV.matcher(text).replaceAll("$1[PIN/CVV REDACTED]");
        text = BALANCE.matcher(text).replaceAll("$1[BALANCE REDACTED]");
        text = ACCOUNT.matcher(text).replaceAll("$1[ACCOUNT/CARD REDACTED]");
        text = PAN.matcher(text).replaceAll("[PAN REDACTED]");
        text = PHONE.matcher(text).replaceAll("[PHONE REDACTED]");
        text = AADHAAR.matcher(text).replaceAll("[ID REDACTED]");
        text = CARD.matcher(text).replaceAll("[CARD/ID REDACTED]");
        text = Pattern.compile("(?i)\\b[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}\\b").matcher(text).replaceAll("[EMAIL/UPI REDACTED]");
        text = Pattern.compile("(?i)\\b[a-z0-9][a-z0-9._-]*@[a-z][a-z0-9-]{1,}\\b").matcher(text).replaceAll("[UPI ID REDACTED]");
        return text.length() > 2000 ? text.substring(0, 2000) : text;
    }
}
