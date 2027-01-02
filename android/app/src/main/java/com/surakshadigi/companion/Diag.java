package com.surakshadigi.companion;

import android.util.Log;

/** Stage-level diagnostics. Never pass message text, sender, token or a server response body. */
final class Diag {
    private static final String TAG = "SurakshaSms";

    private Diag() {}

    static void log(String line) {
        Log.i(TAG, line);
    }
}
