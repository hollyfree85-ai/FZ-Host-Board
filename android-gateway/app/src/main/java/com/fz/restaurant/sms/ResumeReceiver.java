package com.fz.restaurant.sms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ResumeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        // BOOT_COMPLETED arrives after first unlock, when Keystore is available.
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        if (!context.getSharedPreferences("gateway_settings", Context.MODE_PRIVATE).getBoolean("restart",false)) return;
        if (GatewayCredentials.load(context).isEmpty() || !GatewayService.permissions(context)) return;
        try { context.startForegroundService(new Intent(context, GatewayService.class)); }
        catch (RuntimeException notAllowed) { /* Android can require a manual restart. */ }
    }
}
