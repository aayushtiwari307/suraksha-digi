package com.surakshadigi.companion;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONObject;

public final class MessageAnalysisNotifier {
    private static final String CHANNEL_ID = "scam_message_alerts";

    private MessageAnalysisNotifier() {}

    public static void notifyIfRisk(Context context, JSONObject analysis, String eventId) {
        if (analysis == null) return;
        String verdict = analysis.optString("verdict", "UNKNOWN");
        if (!"HIGH_RISK".equals(verdict) && !"SUSPICIOUS".equals(verdict)) {
            Diag.log("notification: not needed, verdict is not a warning");
            return;
        }
        // One notification per SMS: a repeated upload replaces it instead of adding another.
        int notificationId = eventId.hashCode() & 0x7fffffff;

        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Potential scam messages",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Warnings when a newly received SMS needs careful verification.");
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }

        String title = "Potential scam message detected";
        String advice = analysis.optString(
                "advice",
                "Do not act on unexpected requests. Verify through an official channel."
        );

        Intent openApp = new Intent(context, MainActivity.class);
        openApp.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
                context,
                notificationId,
                openApp,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, CHANNEL_ID)
                : new Notification.Builder(context);

        Notification notification = builder
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle(title)
                .setContentText("Open SurakshaDigi and verify before taking action.")
                .setStyle(new Notification.BigTextStyle().bigText(advice))
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .build();

        try {
            manager.notify(notificationId, notification);
            boolean enabled = Build.VERSION.SDK_INT < Build.VERSION_CODES.N || manager.areNotificationsEnabled();
            Diag.log("notification: posted, app notifications enabled=" + enabled);
        } catch (SecurityException error) {
            // Android 13+ may have notifications disabled by the user.
            Diag.log("notification: blocked by permission");
        }
    }
}
