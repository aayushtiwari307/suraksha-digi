package com.surakshadigi.companion;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Uploads only redacted messages selected by the on-device scam pre-filter. */
public class MessageAnalysisUploadJobService extends JobService {
    private static final int JOB_ID = 4102;
    private static final Object UPLOAD_LOCK = new Object();
    private volatile AtomicBoolean stopped;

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
        final AtomicBoolean stop = new AtomicBoolean();
        stopped = stop;
        ExecutorService worker = Executors.newSingleThreadExecutor();
        worker.execute(() -> {
            boolean retry;
            try {
                retry = uploadPending(stop);
            } catch (Exception error) {
                Diag.log("analysis job: failed " + error.getClass().getSimpleName());
                retry = true;
            }
            // After onStopJob, Android has already rescheduled this run.
            if (!stop.get()) jobFinished(params, retry);
        });
        worker.shutdown();
        return true;
    }

    private boolean uploadPending(AtomicBoolean stop) {
        final Context context = getApplicationContext();
        MessageAnalysisQueueDb db = new MessageAnalysisQueueDb(context);
        try {
            return UploadRunner.run("analysis", QueueDb.DEVICE_STATE_LOCK, UPLOAD_LOCK, db,
                    SecureStore.uploadAuth(context),
                    (event, token) -> {
                        JSONObject payload = new JSONObject();
                        payload.put("eventId", event.eventId);
                        payload.put("rawMessage", event.redactedMessage);
                        payload.put("sender", "");
                        ApiClient.Response response = ApiClient.postJson(
                                AppPrefs.getServerUrl(context), "/devices/auto-message", payload, token);
                        return new UploadRunner.Reply(response.code, response.body);
                    },
                    (event, body) -> {
                        JSONObject analysis = new JSONObject(body).optJSONObject("analysis");
                        if (analysis == null) throw new IllegalStateException("reply has no analysis");
                        MessageAnalysisNotifier.notifyIfRisk(context, analysis, event.eventId);
                    },
                    UploadRunner.ANALYSIS_POLICY,
                    stop::get,
                    Diag::log);
        } finally {
            db.close();
        }
    }

    @Override public boolean onStopJob(JobParameters params) {
        AtomicBoolean stop = stopped;
        if (stop != null) stop.set(true);
        return true;
    }
}
