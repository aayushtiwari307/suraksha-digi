package com.surakshadigi.companion;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Plain-JDK regression tests for the SMS pipeline. Run from the android/ directory. */
public final class SmsPipelineTest {
    private static int passed;
    private static int failed;

    private static void check(String name, boolean ok) {
        if (ok) passed++; else failed++;
        System.out.println((ok ? "PASS" : "FAIL") + " | " + name);
    }

    private static final String SENDERS = "SBIINB,HDFCBK,ICICIB,ICICBK,AXISBK,KOTAKB,PNBSMS,BOIIND";
    private static final String TOKEN = "secret-token-abc";
    private static final String TEXT = "Share your OTP 654321 now, call 9876543210";

    // ---------- fakes ----------

    static final class Row {
        final String id;
        String status = "pending";
        int attempts;
        Row(String id) { this.id = id; }
    }

    static final class FakeStore implements UploadRunner.Store<Row> {
        final Map<String, Row> rows = new LinkedHashMap<>();
        FakeStore(String... ids) { for (String id : ids) rows.put(id, new Row(id)); }
        @Override public synchronized List<Row> pending(int limit) {
            List<Row> out = new ArrayList<>();
            for (Row r : rows.values()) if (r.status.equals("pending") && out.size() < limit) out.add(r);
            return out;
        }
        @Override public String id(Row r) { return r.id; }
        @Override public synchronized boolean isPending(String id) {
            return rows.containsKey(id) && rows.get(id).status.equals("pending");
        }
        @Override public synchronized void markSent(String id) { rows.remove(id); }
        @Override public synchronized void markRetry(String id, String e) { if (rows.containsKey(id)) rows.get(id).attempts++; }
        @Override public synchronized void markFailed(String id, String e) { if (rows.containsKey(id)) rows.get(id).status = "failed"; }
        @Override public synchronized int pendingCount() { return pending(Integer.MAX_VALUE).size(); }
        synchronized void requeueFailed() {
            for (Row r : rows.values()) if (r.status.equals("failed")) r.status = "pending";
        }
        synchronized String status(String id) { return rows.containsKey(id) ? rows.get(id).status : "gone"; }
    }

    static final class FakeAuth implements UploadRunner.Auth {
        volatile String token = TOKEN;
        @Override public String token() { return token; }
        @Override public void clear() { token = null; }
    }

    private static final List<String> TRACE = new ArrayList<>();

    private static boolean run(Object state, Object upload, FakeStore store, FakeAuth auth,
                               UploadRunner.Sender<Row> sender) {
        return run(state, upload, store, auth, sender, UploadRunner.ANALYSIS_POLICY);
    }

    private static boolean run(Object state, Object upload, FakeStore store, FakeAuth auth,
                               UploadRunner.Sender<Row> sender, UploadRunner.Policy policy) {
        return UploadRunner.run("test", state, upload, store, auth, sender,
                (r, body) -> { if (!body.equals("ok")) throw new IllegalStateException(TEXT); },
                policy, () -> false, line -> { synchronized (TRACE) { TRACE.add(line); } });
    }

    private static boolean run(FakeStore store, FakeAuth auth, UploadRunner.Sender<Row> sender) {
        return run(new Object(), new Object(), store, auth, sender);
    }

    private static UploadRunner.Sender<Row> reply(int code, String body) {
        return (r, t) -> new UploadRunner.Reply(code, body);
    }

    // ---------- tests ----------

    private static boolean transaction(String sender, String message) {
        return TransactionSmsRules.looksLikeTransaction(sender, message, SENDERS);
    }

    private static void transactionRules() {
        String[] personalSenders = {"+919876543210", "98765 43210"};
        // Text alone must be enough too, so these are also tried with non-personal senders.
        String[] anySender = {"+919876543210", "98765 43210", "VM-HDFCBK", "AD-UNKNWN", null};

        String[] personal = {
                "I paid Rs 500 for dinner yesterday.",
                "I spent INR 500 at the restaurant.",
                "I transferred \u20b9100 to my friend.",
                "I paid Rs500 for shopping.",
                "Your account offers are available today.",
                "I spent 3 hours filling the payment form.",
                "see you in 2 hours, I will check your account then",
                "Mrs Sharma paid us a visit",
                "Our offers for account holders end soon",
                "users reported a transaction issue yesterday",
                "Can you send me your account details for the payment?",
                "Paid Rs 500 for the tickets, send your share to my account",
                "I sent Rs 50 by UPI, the transaction was successful",
        };
        for (String message : personal) {
            boolean local = !SmsScamFilter.shouldAnalyze(message);
            for (String sender : anySender) local &= !transaction(sender, message);
            check("personal stays local: " + message, local);
        }

        String[] genuine = {
                "Rs.500 debited from your bank account.",
                "Your account is credited with Rs500.",
                "INR 1200 spent on your card.",
                "UPI transaction of \u20b9250 completed.",
                "Rs 900 withdrawn from account.",
                "Rs.500 debited from A/c XX1234 on 01-01-27",
                "Sent Rs.1.00\nFrom Kotak Bank AC X1234\nTo someone@upi\nUPI Ref 123456789012",
                "Received Rs.1.00 in your Kotak Bank AC X1234 from someone@upi",
                "Sent Rs.500.00 From HDFC Bank A/C *1234 To RAVI Ref 1234567890",
                "Dear UPI user A/C X1234 debited by 500.0 on date 30Dec26 trf to RAMESH KUMAR Refno 123456789012",
                "INR 1,200.00 spent on your ICICI Bank Card XX9999. Check EMI offers, T&C apply",
                "Cashback of Rs 50 credited to your A/c XX1234",
        };
        for (String message : genuine) {
            check("bank alert detected: " + message.replace('\n', ' '),
                    transaction("AX-SOMEBK", message) && transaction("VM-HDFCBK-S", message) && transaction(null, message));
            boolean fromMobile = false;
            for (String sender : personalSenders) fromMobile |= transaction(sender, message);
            check("same text from a mobile number stays local", !fromMobile);
        }

        String[] notTransactions = {
                "Get Rs.500 cashback credited to your account on spending Rs.5000 with your HDFC Bank card. T&C apply",
                "Offer! Rs 1000 cashback will be credited to your account. Use your card today",
                "Pre-approved loan of Rs 5,00,000 can be credited to your account instantly. Apply now",
                "Flat 10% off up to Rs 750 on HDFC Bank cards. Shop now",
                "Your card is eligible for a limit increase to Rs 2,00,000",
                "Earn up to Rs 500 cashback on UPI payments. Transaction must be successful",
                "Rs 500 cashback credited to your wallet! Use code SAVE50 to shop. T&C apply",
                "Get Rs 500 cashback credited on your card ending 1234",
                "Pre-approved offer of Rs 50000 on your card XX1234",
                "Rs 500 will be debited from your A/c XX1234 on 5 Jan",
                "Your UPI transaction of Rs 500 from A/c XX1234 has failed.",
                "Avl balance in A/c XX1234 is Rs 5000",
        };
        for (String message : notTransactions) {
            check("promotion or non-transaction stays local: " + message,
                    !transaction("VM-HDFCBK", message) && !transaction("AD-UNKNWN", message));
        }

        check("configured bank sender is an extra signal for everyday verbs",
                transaction("VM-HDFCBK", "Rs 20 sent from your account")
                        && !transaction("AD-UNKNWN", "Rs 20 sent from your account"));
    }

    private static void uploadOutcomes() {
        for (int code : new int[]{404, 408, 409, 429, 500, 502, 503, 302}) {
            FakeStore store = new FakeStore("a");
            boolean retry = run(store, new FakeAuth(), reply(code, ""));
            check("HTTP " + code + " keeps the event pending and asks for retry",
                    retry && store.status("a").equals("pending") && store.rows.get("a").attempts == 1);
        }
        for (int code : new int[]{400, 413, 422}) {
            FakeStore store = new FakeStore("a");
            boolean retry = run(store, new FakeAuth(), reply(code, ""));
            check("HTTP " + code + " is kept as failed, not deleted", !retry && store.status("a").equals("failed"));
        }

        FakeStore store = new FakeStore("a");
        run(store, new FakeAuth(), reply(503, ""));
        run(store, new FakeAuth(), reply(200, "ok"));
        check("server error then success delivers and removes the event", store.status("a").equals("gone"));

        store = new FakeStore("a");
        boolean retry = run(store, new FakeAuth(), (r, t) -> { throw new IOException(TEXT); });
        check("network exception keeps the event pending", retry && store.status("a").equals("pending"));

        store = new FakeStore("a");
        retry = run(store, new FakeAuth(), reply(200, "<html>captive portal</html>"));
        check("unusable 200 reply does not delete the event", retry && store.status("a").equals("pending"));

        store = new FakeStore("a");
        FakeAuth auth = new FakeAuth();
        run(store, auth, reply(401, ""));
        check("401 clears the token and keeps the event", auth.token == null && store.status("a").equals("pending"));
    }

    private static void transactionRetries() {
        for (int code : new int[]{400, 404, 409, 410, 422}) {
            FakeStore store = new FakeStore("a");
            AtomicInteger sends = new AtomicInteger();
            UploadRunner.Sender<Row> server = (r, t) -> { sends.incrementAndGet(); return new UploadRunner.Reply(code, ""); };
            boolean first = run(new Object(), new Object(), store, new FakeAuth(), server, UploadRunner.TRANSACTION_POLICY);
            run(new Object(), new Object(), store, new FakeAuth(), server, UploadRunner.TRANSACTION_POLICY);
            check("transaction HTTP " + code + ": sent once, parked as failed, no retry loop",
                    !first && sends.get() == 1 && store.status("a").equals("failed"));
        }
        for (int code : new int[]{408, 429, 500, 503}) {
            FakeStore store = new FakeStore("a");
            boolean retry = run(new Object(), new Object(), store, new FakeAuth(), reply(code, ""),
                    UploadRunner.TRANSACTION_POLICY);
            check("transaction HTTP " + code + " is still retried", retry && store.status("a").equals("pending"));
        }
        FakeStore store = new FakeStore("a");
        run(new Object(), new Object(), store, new FakeAuth(), reply(404, ""), UploadRunner.TRANSACTION_POLICY);
        store.requeueFailed();
        run(new Object(), new Object(), store, new FakeAuth(), reply(200, "ok"), UploadRunner.TRANSACTION_POLICY);
        check("a re-queued failed transaction can be delivered", store.status("a").equals("gone"));

        FakeStore analysis = new FakeStore("a");
        check("automatic analysis still retries a missing endpoint (404)",
                run(analysis, new FakeAuth(), reply(404, "")) && analysis.status("a").equals("pending"));
    }

    private static void locking() throws Exception {
        final Object state = new Object();
        final Object upload = new Object();
        FakeStore store = new FakeStore("a");
        boolean[] seen = new boolean[2];
        run(state, upload, store, new FakeAuth(), (r, t) -> {
            seen[0] = Thread.holdsLock(state);
            CountDownLatch taken = new CountDownLatch(1);
            new Thread(() -> { synchronized (state) { taken.countDown(); } }).start();
            seen[1] = taken.await(2, TimeUnit.SECONDS);
            return new UploadRunner.Reply(200, "ok");
        });
        check("state lock is not held during the network call", !seen[0]);
        check("receiver can take the state lock while a request is in flight", seen[1]);

        FakeStore unpaired = new FakeStore("a", "b");
        FakeAuth auth = new FakeAuth();
        AtomicInteger sends = new AtomicInteger();
        run(unpaired, auth, (r, t) -> {
            sends.incrementAndGet();
            auth.clear();
            return new UploadRunner.Reply(200, "ok");
        });
        check("unpair during upload: reply ignored and nothing else is sent",
                sends.get() == 1 && unpaired.status("a").equals("pending"));

        FakeAuth repaired = new FakeAuth();
        run(new FakeStore("a"), repaired, (r, t) -> {
            repaired.token = "new-token";
            return new UploadRunner.Reply(401, "");
        });
        check("stale 401 does not clear the token from a new pairing", "new-token".equals(repaired.token));

        AtomicInteger stoppedSends = new AtomicInteger();
        UploadRunner.run("test", new Object(), new Object(), new FakeStore("a", "b"), new FakeAuth(),
                (r, t) -> { stoppedSends.incrementAndGet(); return new UploadRunner.Reply(200, "ok"); },
                (r, body) -> { }, UploadRunner.ANALYSIS_POLICY, () -> stoppedSends.get() >= 1, line -> { });
        check("a stopped job sends nothing further", stoppedSends.get() == 1);

        final FakeStore shared = new FakeStore("a", "b", "c");
        final FakeAuth sharedAuth = new FakeAuth();
        final AtomicInteger total = new AtomicInteger();
        UploadRunner.Sender<Row> slow = (r, t) -> {
            total.incrementAndGet();
            Thread.sleep(50);
            return new UploadRunner.Reply(200, "ok");
        };
        Thread first = new Thread(() -> run(state, upload, shared, sharedAuth, slow));
        Thread second = new Thread(() -> run(state, upload, shared, sharedAuth, slow));
        first.start(); second.start(); first.join(); second.join();
        check("overlapping jobs send each event once", total.get() == 3 && shared.rows.isEmpty());
    }

    private static void unpairFlow() throws Exception {
        Object state = new Object();
        List<String> order = new ArrayList<>();
        int code = UnpairFlow.run(state, new UnpairFlow.Local() {
            @Override public String token() { return TOKEN; }
            @Override public void wipe() { order.add("wipe locked=" + Thread.holdsLock(state)); }
        }, token -> {
            order.add("revoke locked=" + Thread.holdsLock(state) + " token=" + token.equals(TOKEN));
            return 200;
        });
        check("unpair wipes under the lock, then revokes without it",
                code == 200 && order.toString().equals("[wipe locked=true, revoke locked=false token=true]"));

        boolean[] wiped = {false};
        try {
            UnpairFlow.run(state, new UnpairFlow.Local() {
                @Override public String token() throws Exception { throw new Exception("keystore"); }
                @Override public void wipe() { wiped[0] = true; }
            }, token -> 200);
        } catch (Exception expected) { /* reported to the UI by the caller */ }
        check("unpair still wipes local data when the token is unreadable", wiped[0]);
    }

    private static void eventIds() {
        String a = EventIds.analysis("salt-1", "AD-X", "hello   world", 5L);
        check("analysis ID is stable for the same SMS", a.equals(EventIds.analysis("salt-1", "AD-X", "hello world", 5L)));
        check("analysis ID depends on the on-phone salt", !a.equals(EventIds.analysis("salt-2", "AD-X", "hello world", 5L)));
        check("analysis ID is 64 hex characters (backend format)", a.matches("[a-f0-9]{64}"));
        // sha256("AD-X|5|hello world"), computed independently: the transaction ID formula must not change.
        check("transaction ID formula is unchanged",
                EventIds.transaction(" AD-X ", "hello   world", 5L).equals("0f5b398f617f27b84c17569f69cbb060764d4c1aef232caa7b275bb688cd73c1"));
    }

    private static void logsAndSources() throws IOException {
        String all = String.join("\n", TRACE);
        check("upload logs were produced", !TRACE.isEmpty());
        check("upload logs contain no message text, OTP, phone number or token",
                !all.contains("654321") && !all.contains("9876543210") && !all.contains(TOKEN));

        Path dir = Paths.get("app/src/main/java/com/surakshadigi/companion");
        Pattern call = Pattern.compile("Diag\\.log\\((.*?)\\);", Pattern.DOTALL);
        Pattern sensitive = Pattern.compile(
                "\\b(raw|body|sender|token|redacted|sanitizedMessage|message|messages\\[|getMessage|advice)\\b");
        int calls = 0;
        List<String> leaks = new ArrayList<>();
        try (DirectoryStream<Path> files = Files.newDirectoryStream(dir, "*.java")) {
            for (Path file : files) {
                Matcher m = call.matcher(new String(Files.readAllBytes(file), StandardCharsets.UTF_8));
                while (m.find()) {
                    calls++;
                    String code = m.group(1).replaceAll("\"(\\\\.|[^\"\\\\])*\"", "")
                            .replace("messages.length", "");
                    if (sensitive.matcher(code).find()) leaks.add(file.getFileName() + ": " + m.group(1));
                }
            }
        }
        check("no Diag.log call passes SMS content, sender or token (" + calls + " calls) " + leaks,
                calls > 10 && leaks.isEmpty());

        String manifest = new String(Files.readAllBytes(Paths.get("app/src/main/AndroidManifest.xml")), StandardCharsets.UTF_8);
        check("manifest declares ACCESS_NETWORK_STATE", manifest.contains("android.permission.ACCESS_NETWORK_STATE"));
        check("manifest still declares RECEIVE_SMS", manifest.contains("android.permission.RECEIVE_SMS"));
        check("manifest does not request READ_SMS", !manifest.contains("android.permission.READ_SMS"));
        String notifier = new String(Files.readAllBytes(dir.resolve("MessageAnalysisNotifier.java")), StandardCharsets.UTF_8);
        check("invalid CATEGORY_WARNING is not reintroduced", !notifier.contains("CATEGORY_WARNING"));
    }

    public static void main(String[] args) throws Exception {
        transactionRules();
        uploadOutcomes();
        transactionRetries();
        locking();
        unpairFlow();
        eventIds();
        logsAndSources();
        System.out.println("=== SMS PIPELINE SUMMARY ===\nPassed: " + passed + "/" + (passed + failed)
                + "\nFailed: " + failed);
        if (failed > 0) System.exit(1);
    }
}
