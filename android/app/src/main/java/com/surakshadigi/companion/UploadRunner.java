package com.surakshadigi.companion;

import java.util.List;

/**
 * One upload pass, shared by both job services. No Android imports, so it runs in plain-JDK tests.
 *
 * Two different locks:
 *  - stateLock guards local reads and writes (token, queue). It is never held during a network
 *    call, because SmsReceiver and the UI wait on it on the main thread.
 *  - uploadLock only stops two passes over the same queue overlapping. The main thread never takes it.
 */
final class UploadRunner {
    enum Outcome { SENT, AUTH_REJECTED, REJECTED, RETRY }

    static final class Reply {
        final int code;
        final String body;
        Reply(int code, String body) { this.code = code; this.body = body; }
    }

    interface Store<E> {
        List<E> pending(int limit);
        String id(E event);
        boolean isPending(String id);
        void markSent(String id);
        void markRetry(String id, String error);
        void markFailed(String id, String error);
        int pendingCount();
    }

    interface Auth {
        String token() throws Exception;
        void clear();
    }

    interface Sender<E> { Reply send(E event, String token) throws Exception; }

    /** Runs for a 2xx reply. Throwing keeps the event queued (unreadable or incomplete reply). */
    interface Accepted<E> { void accept(E event, String body) throws Exception; }

    interface Stop { boolean requested(); }

    interface Trace { void line(String text); }

    interface Policy { Outcome classify(int code); }

    /** 404 may be a route that is not deployed yet, so keep trying (the queue expires after 7 days). */
    static final Policy ANALYSIS_POLICY = UploadRunner::classify;

    /**
     * This queue never expires and its endpoint is long deployed, so a 4xx (for example 404,
     * "Linked elder not found") parks the event as failed until the user taps Retry.
     */
    static final Policy TRANSACTION_POLICY = code ->
            code >= 400 && code < 500 && code != 401 && code != 403 && code != 408 && code != 429
                    ? Outcome.REJECTED
                    : classify(code);

    private UploadRunner() {}

    static Outcome classify(int code) {
        if (code >= 200 && code < 300) return Outcome.SENT;
        if (code == 401 || code == 403) return Outcome.AUTH_REJECTED;
        // Only "this payload is bad" is permanent. 404 means a missing route or wrong URL, which can be fixed.
        if (code == 400 || code == 413 || code == 422) return Outcome.REJECTED;
        return Outcome.RETRY;
    }

    /** Returns true when the job should be rescheduled. */
    static <E> boolean run(String name, Object stateLock, Object uploadLock, Store<E> store, Auth auth,
                           Sender<E> sender, Accepted<E> accepted, Policy policy, Stop stop, Trace trace) {
        synchronized (uploadLock) {
            String token;
            List<E> events;
            synchronized (stateLock) {
                token = currentToken(auth);
                if (token == null) {
                    trace.line(name + " job: not paired or token unreadable, nothing sent");
                    return false;
                }
                events = store.pending(20);
            }
            trace.line(name + " job: started, batch=" + events.size());

            boolean retry = false;
            for (E event : events) {
                if (stop.requested()) {
                    trace.line(name + " job: stopped by Android, will resume");
                    return true;
                }
                String id = store.id(event);
                String label = name + " event " + id.substring(0, Math.min(8, id.length()));
                synchronized (stateLock) {
                    if (!token.equals(currentToken(auth))) break;
                    if (!store.isPending(id)) continue;
                }

                trace.line(label + ": uploading");
                Reply reply = null;
                String failure = "no reply";
                try {
                    reply = sender.send(event, token); // deliberately outside stateLock
                } catch (Exception error) {
                    failure = error.getClass().getSimpleName();
                }

                synchronized (stateLock) {
                    // Unpaired or re-paired while the request was in flight: do not touch the new state.
                    if (!token.equals(currentToken(auth))) {
                        trace.line(label + ": reply ignored, pairing changed");
                        break;
                    }
                    Outcome outcome = reply == null ? Outcome.RETRY : policy.classify(reply.code);
                    String detail = reply == null ? failure : "HTTP " + reply.code;
                    if (outcome == Outcome.SENT) {
                        try {
                            accepted.accept(event, reply.body);
                        } catch (Exception error) {
                            outcome = Outcome.RETRY;
                            detail = detail + " " + error.getClass().getSimpleName();
                        }
                    }
                    trace.line(label + ": " + detail + " -> " + outcome);
                    switch (outcome) {
                        case SENT:
                            store.markSent(id);
                            break;
                        case AUTH_REJECTED:
                            auth.clear(); // events stay queued for a later re-pair
                            return true;
                        case REJECTED:
                            store.markFailed(id, detail);
                            break;
                        default:
                            store.markRetry(id, detail);
                            retry = true;
                    }
                }
            }

            synchronized (stateLock) {
                int left = store.pendingCount();
                trace.line(name + " job: finished, still pending=" + left);
                return retry || left > 0;
            }
        }
    }

    private static String currentToken(Auth auth) {
        try {
            String token = auth.token();
            return token == null || token.isEmpty() ? null : token;
        } catch (Exception error) {
            return null;
        }
    }
}
