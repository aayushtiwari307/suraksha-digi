package com.surakshadigi.companion;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Decides whether an SMS may be uploaded on the bank-transaction path, which sends the
 * sender and text with only OTP codes redacted. When unsure, the answer is "keep it local".
 * Money words alone are never enough: the text must read like a bank's report of money
 * that has already moved. Pure Java, so it is tested on a plain JDK.
 */
final class TransactionSmsRules {
    // Indian bank alerts come from alphanumeric headers or short codes, never a mobile number.
    private static final Pattern PERSONAL_NUMBER = Pattern.compile("\\+?\\d{10,15}");

    private static final Pattern AMOUNT = Pattern.compile(
            "(?:\u20b9|(?<![a-z])(?:rs|inr)(?![a-z]))[\\s:)\\-]*\\d"
                    + "|\\d[\\d,]*\\s*(?:/-\\s*)?(?:(?:rs|inr|rupees)(?![a-z])|(?:debited|credited|withdrawn|spent)\\b)"
                    + "|\\b(?:debited|credited)\\s+(?:by|with|for)\\s+\\d");

    // Not money that has moved. Mirrors PENDING and FAILED in backend/src/utils/messageStatus.js.
    private static final Pattern NOT_YET = Pattern.compile(
            "\\b(?:will|would|shall|can|could) (?:be|get)\\s+(?:\\w+\\s+)?(?:debited|credited|deducted|refunded|deposited)\\b"
                    + "|\\bto be (?:debited|credited|deducted)\\b"
                    + "|\\b(?:get|earn|win|claim)\\b[^.!?]{0,60}\\bcredited\\b"
                    + "|\\b(?:refund|payment|transfer|transaction)\\b[^.]{0,60}\\b(?:initiated|pending|scheduled|approved)\\b"
                    + "|\\brequest(?:ed|ing)? money\\b|\\bhas requested\\b");
    private static final Pattern FAILED = Pattern.compile(
            "\\b(?:transaction|txn|payment|transfer)\\b[^.]{0,60}\\b(?:failed|declined|unsuccessful|not processed)\\b"
                    + "|\\b(?:failed|declined)\\b[^.]{0,30}\\b(?:transaction|txn|payment)\\b");

    private static final Pattern PROMOTION = Pattern.compile(
            "\\b(?:offers?|cashback|rewards?|discount|voucher|coupon|pre-?approved|win|hurry|shop now|apply now"
                    + "|use code|limited period|upto|up to|t&c|tnc)\\b");
    private static final Pattern FIRST_PERSON = Pattern.compile("(?<![\\w\\-])(?:i|my)(?![\\w\\-])");

    // A masked account/card number or a bank reference number.
    private static final Pattern BANK_IDENTIFIER = Pattern.compile(
            "(?<![a-wyz])x+\\s?\\d{3,6}(?!\\d)|\\*+\\s?\\d{3,6}(?!\\d)|\\bending (?:in |with )?\\d{3,6}\\b"
                    + "|\\b(?:ref|refno|rrn|utr|txn id)[\\s.:#\\-]*(?:no[\\s.:]*)?\\d{6,}|\\bupi[:/]\\s*\\d{6,}");

    private static final Pattern BANK_VERB = Pattern.compile(
            "\\b(?:debited|credited|withdrawn|spent|deducted|deposited|refunded|reversed)\\b");
    // Verbs people also use in chat: only count with a bank identifier or a configured bank sender.
    private static final Pattern EVERYDAY_VERB = Pattern.compile(
            "\\b(?:paid|sent|received|transferred|transaction|txn|purchase)\\b");
    private static final Pattern BANK_ANCHOR = Pattern.compile(
            "\\b(?:a/c|acct|account|ac|card|bank|wallet|upi)\\b|[\\w.\\-]+@[a-z]{2,}(?![\\w.])");
    private static final Pattern COMPLETED_TRANSACTION = Pattern.compile(
            "\\b(?:transaction|txn|payment|transfer)\\b[^!?]{0,80}\\b(?:completed|successful|successfully|processed)\\b");
    private static final Pattern PAYMENT_CHANNEL = Pattern.compile(
            "\\b(?:upi|imps|neft|rtgs|card|atm|net ?banking)\\b");

    private TransactionSmsRules() {}

    static boolean looksLikeTransaction(String sender, String message, String bankSenders) {
        if (isPersonalNumber(sender) || message == null) return false;
        // "Rs." and decimal points must not look like sentence ends.
        String text = message.toLowerCase(Locale.ROOT)
                .replaceAll("(?<![a-z])(rs|inr)\\.", "$1 ")
                .replaceAll("(\\d)\\.(\\d)", "$1$2");

        if (!has(AMOUNT, text) || has(NOT_YET, text) || has(FAILED, text)) return false;

        boolean identifier = has(BANK_IDENTIFIER, text);
        boolean bankSender = isBankSender(sender, bankSenders);
        if (has(PROMOTION, text) && !identifier) return false;
        if (has(FIRST_PERSON, text) && !(bankSender && identifier)) return false;

        boolean anchored = has(BANK_ANCHOR, text);
        if (anchored && has(BANK_VERB, text)) return true;
        if (anchored && (identifier || bankSender) && has(EVERYDAY_VERB, text)) return true;
        return has(COMPLETED_TRANSACTION, text) && has(PAYMENT_CHANNEL, text);
    }

    private static boolean has(Pattern pattern, String text) {
        return pattern.matcher(text).find();
    }

    static boolean isPersonalNumber(String sender) {
        return sender != null && PERSONAL_NUMBER.matcher(sender.replaceAll("[\\s\\-()]", "")).matches();
    }

    private static boolean isBankSender(String sender, String bankSenders) {
        String normalizedSender = normalizeSender(sender);
        for (String configured : bankSenders.split(",")) {
            String candidate = normalizeSender(configured);
            if (!candidate.isEmpty() && normalizedSender.contains(candidate)) return true;
        }
        return false;
    }

    static String normalizeSender(String sender) {
        if (sender == null) return "";
        return sender.replaceAll("[^A-Za-z0-9]", "").toUpperCase(Locale.ROOT);
    }
}
