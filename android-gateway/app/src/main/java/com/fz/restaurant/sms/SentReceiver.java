package com.fz.restaurant.sms;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import java.util.HashMap;
import java.util.Map;

/** Explicit, app-private sent callback. Android can recreate it after a process restart. */
public final class SentReceiver extends BroadcastReceiver {
    private static final String ACTION = "com.fz.restaurant.sms.SENT";
    static PendingIntent callback(Context context, String id, int part) {
        Intent intent = new Intent(context, SentReceiver.class).setAction(ACTION)
            .setData(Uri.parse("fzsms://callback/" + id + "/" + part))
            .putExtra("job", id).putExtra("part", part);
        return PendingIntent.getBroadcast(context, part, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_ONE_SHOT);
    }
    @Override public void onReceive(Context context, Intent intent) {
        if (!ACTION.equals(intent.getAction())) return;
        String id = intent.getStringExtra("job");
        if (!SmsRules.validId(id)) return;
        record(context, id, intent.getIntExtra("part", -1), getResultCode() == Activity.RESULT_OK);
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("outcome", Context.MODE_PRIVATE);
    }
    // Reserve before touching the modem. A duplicate claim cannot trigger a second send.
    static synchronized boolean reserve(Context c, String id, int count, long now) {
        if (!SmsRules.validId(id)) return false;
        SharedPreferences attempts = c.getSharedPreferences("attempts", Context.MODE_PRIVATE);
        if (attempts.contains(id)) return false;
        String initial = SmsRules.pending(count);
        if (!attempts.edit().putLong(id, now).commit()) return false;
        return prefs(c).edit().putString("p:"+id, initial).putLong("t:"+id, now).commit();
    }
    private static synchronized void record(Context c, String id, int part, boolean ok) {
        SharedPreferences p = prefs(c);
        String previous = p.getString("p:"+id, "");
        String state = SmsRules.part(previous, part, ok);
        if (state.equals(previous)) return;
        SharedPreferences.Editor edit = p.edit().putString("p:"+id, state);
        String status = SmsRules.status(state, 0);
        if (!status.isEmpty()) edit.putString(id, status).remove("p:"+id).remove("t:"+id);
        edit.commit();
    }
    // Report a pre-dispatch failure only if no earlier attempt exists.
    static synchronized void rejected(Context c, String id) {
        if (!SmsRules.validId(id)) return;
        SharedPreferences a = c.getSharedPreferences("attempts", Context.MODE_PRIVATE);
        if (!a.contains(id) && a.edit().putLong(id,System.currentTimeMillis()).commit())
            prefs(c).edit().putString(id,"failed").commit();
    }
    static synchronized void unknown(Context c, String id) {
        SharedPreferences p = prefs(c);
        if (p.contains("p:"+id)) p.edit().putString(id,"uncertain").remove("t:"+id).commit();
    }
    static synchronized Map<String,String> ready(Context c, long now) {
        SharedPreferences p = prefs(c);
        Map<String,String> results = new HashMap<>();
        for (Map.Entry<String,?> row : p.getAll().entrySet()) {
            String k = row.getKey();
            if (k.startsWith("t:") && now - (Long)row.getValue() >= SmsRules.TIMEOUT_MS) {
                String id = k.substring(2);
                unknown(c,id);
                results.put(id,"uncertain");
            } else if (k.length()==64 && SmsRules.validId(k) && row.getValue() instanceof String) {
                results.put(k, (String)row.getValue());
            }
        }
        return results;
    }
    static synchronized void acknowledged(Context c, String id, String reported) {
        SharedPreferences p = prefs(c);
        // A late multipart callback can replace "uncertain" during a network call.
        if (reported.equals(p.getString(id,null))) p.edit().remove(id).commit();
    }
}
