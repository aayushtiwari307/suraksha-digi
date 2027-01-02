package com.surakshadigi.companion;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class UploadJobService extends JobService {
    private static final int JOB_ID = 4101;
    private static final SimpleDateFormat ISO_UTC = createIsoFormatter();

    private static SimpleDateFormat createIsoFormatter() {
        SimpleDateFormat formatter = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        formatter.setTimeZone(TimeZone.getTimeZone("UTC"));
        return formatter;
    }
    private static final Object UPLOAD_LOCK = new Object();
    private volatile AtomicBoolean stopped;

    public static boolean schedule(Context context) {
        android.app.job.JobScheduler scheduler = (android.app.job.JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return false;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(context, UploadJobService.class))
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
                Diag.log("transaction job: failed " + error.getClass().getSimpleName());
                retry = true;
            }
            // After onStopJob, Android has already rescheduled this run.
            if (!stop.get()) jobFinished(params, retry);
        });
        worker.shutdown();
        return true;
    }

    private static synchronized String formatReceivedAt(long receivedAt) {
        return ISO_UTC.format(new Date(receivedAt));
    }

    private boolean uploadPending(AtomicBoolean stop) {
        final Context context = getApplicationContext();
        QueueDb db = new QueueDb(context);
        try {
            return UploadRunner.run("transaction", QueueDb.DEVICE_STATE_LOCK, UPLOAD_LOCK, db,
                    SecureStore.uploadAuth(context),
                    (event, token) -> {
                        JSONObject payload = new JSONObject();
                        payload.put("eventId", event.eventId);
                        payload.put("sender", event.sender);
                        payload.put("rawMessage", event.rawMessage);
                        payload.put("receivedAt", formatReceivedAt(event.receivedAt));
                        ApiClient.Response response = ApiClient.postJson(
                                AppPrefs.getServerUrl(context), "/devices/sms-event", payload, token);
                        return new UploadRunner.Reply(response.code, response.body);
                    },
                    (event, body) -> { },
                    UploadRunner.TRANSACTION_POLICY,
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
