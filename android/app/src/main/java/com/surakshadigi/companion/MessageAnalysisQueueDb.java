package com.surakshadigi.companion;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import java.util.ArrayList;
import java.util.List;

/** Separate short-lived queue for redacted, automatically detected scam candidates. */
public final class MessageAnalysisQueueDb extends SQLiteOpenHelper
        implements UploadRunner.Store<MessageAnalysisQueueDb.Event> {
    private static final String DB_NAME = "surakshadigi_analysis_queue.db";
    private static final int VERSION = 1;
    private static final long MAX_LOCAL_AGE_MS = 7L * 24L * 60L * 60L * 1000L;

    public static final class Event {
        public final String eventId;
        public final String redactedMessage;
        public final long receivedAt;

        Event(String eventId, String redactedMessage, long receivedAt) {
            this.eventId = eventId;
            this.redactedMessage = redactedMessage;
            this.receivedAt = receivedAt;
        }
    }

    public MessageAnalysisQueueDb(Context context) {
        super(context, DB_NAME, null, VERSION);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE messages (event_id TEXT PRIMARY KEY, redacted_message TEXT NOT NULL, received_at INTEGER NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX idx_messages_status ON messages(status, created_at)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) { }

    @Override public void onOpen(SQLiteDatabase db) {
        super.onOpen(db);
        long cutoff = System.currentTimeMillis() - MAX_LOCAL_AGE_MS;
        int expired = db.delete("messages", "created_at < ?", new String[]{String.valueOf(cutoff)});
        if (expired > 0) Diag.log("analysis queue: removed " + expired + " item(s) older than 7 days");
    }

    public boolean enqueue(String eventId, String redactedMessage, long receivedAt) {
        ContentValues values = new ContentValues();
        values.put("event_id", eventId);
        values.put("redacted_message", redactedMessage);
        values.put("received_at", receivedAt);
        values.put("status", "pending");
        values.put("created_at", System.currentTimeMillis());
        return getWritableDatabase().insertWithOnConflict("messages", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1;
    }

    public List<Event> pending(int limit) {
        List<Event> events = new ArrayList<>();
        try (Cursor cursor = getReadableDatabase().query(
                "messages",
                new String[]{"event_id", "redacted_message", "received_at"},
                "status=?",
                new String[]{"pending"},
                null,
                null,
                "created_at ASC",
                String.valueOf(limit)
        )) {
            while (cursor.moveToNext()) {
                events.add(new Event(cursor.getString(0), cursor.getString(1), cursor.getLong(2)));
            }
        }
        return events;
    }

    public void markSent(String eventId) {
        getWritableDatabase().delete("messages", "event_id=?", new String[]{eventId});
    }

    public void markRetry(String eventId, String error) {
        String safeError = error == null ? "Upload failed" : error.substring(0, Math.min(error.length(), 300));
        getWritableDatabase().execSQL(
                "UPDATE messages SET attempts = attempts + 1, last_error = ? WHERE event_id = ?",
                new Object[]{safeError, eventId}
        );
    }

    @Override public String id(Event event) { return event.eventId; }

    @Override public boolean isPending(String eventId) {
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT 1 FROM messages WHERE event_id=? AND status='pending'", new String[]{eventId})) {
            return cursor.moveToFirst();
        }
    }

    public int failedCount() {
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT COUNT(*) FROM messages WHERE status='failed'", null)) {
            return cursor.moveToFirst() ? cursor.getInt(0) : 0;
        }
    }

    /** Puts server-rejected messages back in the queue (the Retry button). */
    public int requeueFailed() {
        ContentValues values = new ContentValues();
        values.put("status", "pending");
        return getWritableDatabase().update("messages", values, "status=?", new String[]{"failed"});
    }

    public void markFailed(String eventId, String error) {
        ContentValues values = new ContentValues();
        values.put("status", "failed");
        values.put("attempts", 1);
        values.put("last_error", error);
        getWritableDatabase().update("messages", values, "event_id=?", new String[]{eventId});
    }

    public int pendingCount() {
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT COUNT(*) FROM messages WHERE status='pending'", null
        )) {
            return cursor.moveToFirst() ? cursor.getInt(0) : 0;
        }
    }

    public void clearAll() {
        getWritableDatabase().delete("messages", null, null);
    }
}
