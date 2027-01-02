package com.surakshadigi.companion;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Conservative on-device pre-filter. It screens only newly received SMS text
 * and decides whether a redacted copy should be sent for server-side analysis.
 * It is not the final scam verdict engine.
 */
public final class SmsScamFilter {
    private static final Pattern NEGATION = Pattern.compile(
            "(?i)\\b(?:not|never|don't|dont|won't|wont|avoid|must not|should not|shouldn't)\\b"
    );
    private static final Pattern PIVOT = Pattern.compile(
            "(?i)\\b(?:but|however|although|though|except|yet|instead)\\b"
    );
    private static final Pattern CREDENTIAL_REQUEST = Pattern.compile(
            "(?is)\\b(?:share|send|forward|tell|provide|reveal|read\\s+out|give|submit)\\b.{0,70}?\\b(?:otp|one[- ]time password|verification code|upi\\s+pin|pin|password|cvv|card details)\\b"
    );
    private static final Pattern REMOTE_ACCESS_REQUEST = Pattern.compile(
            "(?is)\\b(?:install|download|grant|enable|allow|give|provide|share)\\b.{0,65}?\\b(?:remote access|screen\\s*share|screen sharing|anydesk|teamviewer|quicksupport)\\b|\\bshare\\s+(?:your\\s+)?screen\\b"
    );
    private static final Pattern UPI_COLLECT_PIN_TRICK = Pattern.compile(
            "(?is)\\b(?:receive|collect|refund|reverse|credit)\\b.{0,100}?\\b(?:enter|type|input|approve)\\b.{0,45}?\\b(?:upi\\s+)?pin\\b|\\b(?:enter|type|input)\\b.{0,45}?\\bupi\\s+pin\\b.{0,100}?\\b(?:receive|refund|reverse|credit)\\b"
    );
    private static final Pattern URGENT_ACCOUNT_ACTION = Pattern.compile(
            "(?is)\\b(?:account|banking|sbi|yono|kyc|sim|fastag|electricity|power)\\b.{0,120}?\\b(?:blocked|block|frozen|suspended|disconnect|disconnected|expire|expired|urgent|immediately)\\b.{0,140}?\\b(?:click|open|update|verify|pay|submit|send|call|contact|link)\\b"
    );
    private static final Pattern SUSPICIOUS_LINK_ACTION = Pattern.compile(
            "(?is)(?:https?://|www\\.|(?<![@\\w])\\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,}\\b).{0,150}?\\b(?:verify|update|submit|confirm|pay|claim|enter|login|kyc|reactivate|delivery information|personal details)\\b|\\b(?:verify|update|submit|confirm|pay|claim|enter|login|kyc|reactivate)\\b.{0,100}?(?:https?://|www\\.|(?<![@\\w])\\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,}\\b)"
    );
    private static final Pattern URGENT_CALLBACK = Pattern.compile(
            "(?is)\\b(?:police|court|legal action|arrest|customer care|support|officer|agent|bank)\\b.{0,110}?\\b(?:call|contact|callback)\\b.{0,100}?\\b(?:immediately|urgent|now|avoid|blocked|suspended|account details|verification)\\b"
    );
    private static final Pattern PRIZE_FEE = Pattern.compile(
            "(?is)\\b(?:prize|lottery|winnings?|won)\\b.{0,110}?\\b(?:processing fee|registration fee|claim fee|pay|payment)\\b"
    );
    private static final Pattern IDENTITY_DOCUMENT_REQUEST = Pattern.compile(
            "(?is)\\b(?:send|share|upload|whatsapp)\\b.{0,100}?\\b(?:photo|copy|image|aadhaar|pan|passport|identity document)\\b.{0,100}?\\b(?:whatsapp|account|suspension|blocked|verification)\\b"
    );
    // A debit/deduction claim followed by an urgent request to contact a supplied
    // party to reverse or recover the money is suspicious when it arrives from a
    // personal Indian mobile sender. The sender itself is never uploaded.
    private static final Pattern DEBIT_RECOVERY_CALLBACK = Pattern.compile(
            "(?is)\\b(?:debited|deducted|withdrawn)\\b.{0,140}?\\b(?:call|contact|message|whatsapp)\\b"
                    + ".{0,110}?\\b(?:immediately|urgent(?:ly)?|right\\s+now|now|today)\\b"
                    + ".{0,70}?\\b(?:reverse|recover|refund|undo|cancel|restore)\\b"
    );

    private SmsScamFilter() {}

    private static boolean hasUnnegatedMatch(String text, Pattern expression) {
        Matcher matcher = expression.matcher(text);
        while (matcher.find()) {
            int sentenceStart = 0;
            for (int index = matcher.start() - 1; index >= 0; index--) {
                if (text.charAt(index) == '.' || text.charAt(index) == '!'
                        || text.charAt(index) == '?' || text.charAt(index) == '\n') {
                    sentenceStart = index + 1;
                    break;
                }
            }

            String preceding = text.substring(sentenceStart, matcher.start());
            Matcher pivots = PIVOT.matcher(preceding);
            int lastPivotEnd = -1;
            while (pivots.find()) lastPivotEnd = pivots.end();
            if (lastPivotEnd >= 0) preceding = preceding.substring(lastPivotEnd);

            if (!NEGATION.matcher(preceding).find()) return true;
        }
        return false;
    }

    public static boolean shouldAnalyze(String message) {
        return shouldAnalyze(message, null);
    }

    /**
     * Sender-aware entry point. Only the high-signal debit-recovery callback
     * rule depends on a personal mobile sender; all other scam rules remain
     * independent of sender identity.
     */
    public static boolean shouldAnalyze(String message, String sender) {
        if (message == null) return false;
        String text = message.trim();
        if (text.length() < 8 || text.length() > 2000) return false;

        return hasUnnegatedMatch(text, CREDENTIAL_REQUEST)
                || hasUnnegatedMatch(text, REMOTE_ACCESS_REQUEST)
                || hasUnnegatedMatch(text, UPI_COLLECT_PIN_TRICK)
                || hasUnnegatedMatch(text, URGENT_ACCOUNT_ACTION)
                || hasUnnegatedMatch(text, SUSPICIOUS_LINK_ACTION)
                || hasUnnegatedMatch(text, URGENT_CALLBACK)
                || hasUnnegatedMatch(text, PRIZE_FEE)
                || hasUnnegatedMatch(text, IDENTITY_DOCUMENT_REQUEST)
                || (isIndianMobileSender(sender)
                    && hasUnnegatedMatch(text, DEBIT_RECOVERY_CALLBACK));
    }

    private static boolean isIndianMobileSender(String sender) {
        if (sender == null || sender.isEmpty()) return false;
        String digits = sender.replaceAll("[^0-9]", "");
        if (digits.length() == 12 && digits.startsWith("91")) digits = digits.substring(2);
        if (digits.length() == 11 && digits.startsWith("0")) digits = digits.substring(1);
        return digits.matches("[6-9]\\d{9}");
    }
}
