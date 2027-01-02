package com.surakshadigi.companion;

/** Standalone JDK test harness for the pure-Java automatic SMS pre-filter/redactor. */
public final class SmsLocalScreeningTest {
    private static int passed;
    private static int failed;

    private static void check(String name, boolean expected, boolean actual) {
        boolean ok = expected == actual;
        if (ok) passed++; else failed++;
        System.out.println((ok ? "PASS" : "FAIL") + " | " + name
                + " | expected=" + expected + " actual=" + actual);
    }

    private static void checkRedacted(String name, String source, String secret) {
        String redacted = SmsPrivacy.redact(source);
        boolean ok = !redacted.contains(secret);
        if (ok) passed++; else failed++;
        System.out.println((ok ? "PASS" : "FAIL") + " | " + name
                + (ok ? "" : " | secret remained in: " + redacted));
    }

    public static void main(String[] args) {
        check("OTP collection request is screened", true,
                SmsScamFilter.shouldAnalyze(
                        "Your bank account will be blocked today. Share your OTP 654321 immediately."));
        check("Remote access request is screened", true,
                SmsScamFilter.shouldAnalyze(
                        "Install AnyDesk and allow remote access to receive your refund."));
        check("Suspicious delivery link is screened", true,
                SmsScamFilter.shouldAnalyze(
                        "Your parcel is waiting. Open example.xyz/track and enter delivery information."));
        check("UPI PIN collect trick is screened", true,
                SmsScamFilter.shouldAnalyze(
                        "To receive the refund, enter your UPI PIN now."));
        check("Negated OTP reminder stays local", false,
                SmsScamFilter.shouldAnalyze(
                        "Do not share your OTP with anyone. Your bank will never ask for it."));
        check("Bank security disclaimer stays local", false,
                SmsScamFilter.shouldAnalyze(
                        "We will never ask you to share your OTP or PIN."));
        check("Benign OTP delivery stays local", false,
                SmsScamFilter.shouldAnalyze(
                        "Your OTP for net banking is 123456. Do not share it with anyone."));
        check("Routine promotion stays local", false,
                SmsScamFilter.shouldAnalyze(
                        "Enjoy 20% off this weekend. Reply STOP to opt out."));
        check("A real demand after a contrastive pivot is screened", true,
                SmsScamFilter.shouldAnalyze(
                        "We will never ask you to share your OTP, but you must share your OTP now."));
        check("Empty SMS is ignored", false, SmsScamFilter.shouldAnalyze(""));
        check("Oversized SMS is ignored", false,
                SmsScamFilter.shouldAnalyze("A".repeat(2001)));

        String fakeDebitOne = "Rs 9999 debited from your account. Call 9876543210 immediately to reverse this transaction.";
        String fakeDebitTwo = "Rs 50000 deducted. Contact this number immediately to recover your money.";
        String blockedAccount = "Your bank account has been blocked. Call 9876543210 to reactivate it.";
        check("mobile-origin urgent debit reversal is screened", true,
                SmsScamFilter.shouldAnalyze(fakeDebitOne, "9876543210"));
        check("mobile-origin urgent deduction recovery is screened", true,
                SmsScamFilter.shouldAnalyze(fakeDebitTwo, "+91 98765 43210"));
        check("mobile-origin urgent debit reversal accepts local leading zero format", true,
                SmsScamFilter.shouldAnalyze(fakeDebitOne, "09876543210"));
        check("mobile-origin blocked-account callback is screened", true,
                SmsScamFilter.shouldAnalyze(blockedAccount, "9876543210"));
        check("same debit-reversal wording from a bank header does not use mobile-only rule", false,
                SmsScamFilter.shouldAnalyze(fakeDebitTwo, "VM-SBIINB"));
        check("official bank transaction disclaimer stays local", false,
                SmsScamFilter.shouldAnalyze(
                        "Rs 500 debited from A/c XX1234. If this was not you, contact official customer care through your bank's official app. Never share your OTP or PIN.",
                        "VM-SBIINB"));
        check("fake debit alert stays out of transaction upload path", false,
                TransactionSmsRules.looksLikeTransaction("9876543210", fakeDebitOne,
                        "SBIINB,HDFCBK,ICICIB,ICICBK,AXISBK,KOTAKB,PNBSMS,BOIIND"));
        String redactedDebit = SmsPrivacy.redact(fakeDebitOne);
        check("debit callback phone number is redacted before upload", true,
                redactedDebit.contains("[PHONE REDACTED]") && !redactedDebit.contains("9876543210"));

        String secrets = "OTP 654321; 123456 is your OTP; PIN: 4321; phone 9876543210; +91 98765 43210; +1 415 555 2671; "
                + "PAN ABCDE1234F; Aadhaar 123456789012; card 4111111111111111; "
                + "A/c XX1234; balance INR 12,450.00; email aayush@example.com; "
                + "UPI ramesh@okaxis; https://example.com/verify?secret=abc";
        checkRedacted("OTP after label is redacted", secrets, "654321");
        checkRedacted("OTP before label is redacted", secrets, "123456");
        checkRedacted("PIN is redacted", secrets, "4321");
        checkRedacted("Phone is redacted", secrets, "9876543210");
        checkRedacted("Spaced Indian phone is redacted", secrets, "+91 98765 43210");
        checkRedacted("Spaced international phone is redacted", secrets, "+1 415 555 2671");
        checkRedacted("PAN is redacted", secrets, "ABCDE1234F");
        checkRedacted("Aadhaar is redacted", secrets, "123456789012");
        checkRedacted("Card number is redacted", secrets, "4111111111111111");
        checkRedacted("Account number is redacted", secrets, "XX1234");
        checkRedacted("Balance is redacted", secrets, "12,450.00");
        checkRedacted("Email is redacted", secrets, "aayush@example.com");
        checkRedacted("UPI handle is redacted", secrets, "ramesh@okaxis");
        checkRedacted("URL is redacted", secrets, "example.com/verify");

        System.out.println("\n=== AUTOMATIC SMS LOCAL SCREENING SUMMARY ===");
        System.out.println("Passed: " + passed + "/" + (passed + failed));
        System.out.println("Failed: " + failed);
        if (failed > 0) throw new AssertionError("Local screening tests failed.");
    }
}
