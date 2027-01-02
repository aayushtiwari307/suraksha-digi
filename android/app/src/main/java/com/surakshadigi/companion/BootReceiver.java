package com.surakshadigi.companion;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        boolean transaction = UploadJobService.schedule(context);
        boolean analysis = MessageAnalysisUploadJobService.schedule(context);
        Diag.log("boot: jobs scheduled transaction=" + transaction + " analysis=" + analysis);
    }
}
