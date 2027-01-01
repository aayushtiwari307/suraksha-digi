package com.surakshadigi.companion;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Uploads only redacted messages selected by the on-device scam pre-filter. */
public class MessageAnalysisUploadJobService extends JobService {
    private static final int JOB_ID = 4102;
    private ExecutorService executor;

    public static boolean schedule(Context context) {
        android.app.job.JobScheduler scheduler =
                (android.app.job.JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return false;

        JobInfo job = new JobInfo.Builder(
                JOB_ID,
                new ComponentName(context, MessageAnalysisUploadJobService.class)
        )
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setBackoffCriteria(15 * 60 * 1000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setOverrideDeadline(30 * 1000L)
                .build();

        return scheduler.schedule(job) == android.app.job.JobScheduler.RESULT_SUCCESS;
    }

    public static boolean cancel(Context context) {
        android.app.job.JobScheduler scheduler =
                (android.app.job.JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return false;
        scheduler.cancel(JOB_ID);
        return true;
    }

    @Override public boolean onStartJob(JobParameters params) {
        executor = Executors.newSingleThreadExecutor();
        executor.execute(() -> {
            boolean retry;
            try {
                retry = uploadPending();
            } catch (Exception ignored) {
                retry = true;
            }
            jobFinished(params, retry);
            ExecutorService current = executor;
            executor = null;
            if (current != null) current.shutdown();
        });
        return true;
    }

    private boolean uploadPending() {
        synchronized (QueueDb.DEVICE_STATE_LOCK) {
            Context context = getApplicationContext();
            String token;
            try {
                token = SecureStore.getToken(context);
            } catch (Exception error) {
                return false;
            }
            if (token == null || token.isEmpty()) return false;

            MessageAnalysisQueueDb db = new MessageAnalysisQueueDb(context);
            boolean retry = false;
            try {
                List<MessageAnalysisQueueDb.Event> events = db.pending(20);
                for (MessageAnalysisQueueDb.Event event : events) {
                    try {
                        JSONObject payload = new JSONObject();
                        payload.put("rawMessage", event.redactedMessage);
                        payload.put("sender", "");

                        ApiClient.Response response = ApiClient.postJson(
                                AppPrefs.getServerUrl(context),
                                "/devices/auto-message",
                                payload,
                                token
                        );

                        if (response.isSuccess()) {
                            JSONObject responseBody = new JSONObject(response.body);
                            JSONObject analysis = responseBody.optJSONObject("analysis");
                            MessageAnalysisNotifier.notifyIfRisk(context, analysis);
                            db.markSent(event.eventId);
                        } else if (response.code == 401 || response.code == 403) {
                            // Keep redacted messages queued for a later successful re-pair.
                            SecureStore.clearToken(context);
                            return true;
                        } else if (response.code == 429 || response.code >= 500) {
                            db.markRetry(event.eventId, "Temporary server response: HTTP " + response.code);
                            retry = true;
                        } else {
                            db.markFailed(event.eventId);
                        }
                    } catch (Exception error) {
                        db.markRetry(event.eventId, error.getClass().getSimpleName());
                        retry = true;
                    }
                }
                return retry || db.pendingCount() > 0;
            } finally {
                db.close();
            }
        }
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (executor != null) executor.shutdownNow();
        return true;
    }
}
