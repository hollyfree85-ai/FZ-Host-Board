package com.fz.restaurant.sms;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.Manifest;
import android.os.*;
import android.provider.Telephony;
import android.telephony.*;
import org.json.*;
import java.net.*;
import javax.net.ssl.HttpsURLConnection;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

public final class GatewayService extends Service {
    private static final String BASE="https://juicy-huntsville-reservations.hollyfree85.chatgpt.site/api/mode-b/";
    private static final String SENT="com.fz.restaurant.sms.SENT";
    private ScheduledExecutorService work;
    private volatile String key="";
    private NotificationManager notifications;
    private final Map<String,Integer> left=new HashMap<>();
    private final Set<String> failed=new HashSet<>();
    private boolean registered=false;
    private volatile boolean running=false;
    @Override public IBinder onBind(Intent i){return null;}
    @Override public void onCreate(){
        super.onCreate();
        notifications=getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel("fz_sms","FZ restaurant SMS",NotificationManager.IMPORTANCE_LOW));
        work=Executors.newSingleThreadScheduledExecutor();
    }
    private Notification notification(String text){return new Notification.Builder(this,"fz_sms").setSmallIcon(android.R.drawable.stat_notify_chat).setContentTitle("FZ SMS Gateway").setContentText(text).setOngoing(true).setContentIntent(PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE)).build();}
    @Override public int onStartCommand(Intent i,int flags,int startId){
        String supplied=GatewayCredentials.load(this);
        if(supplied==null||supplied.length()<32||checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.RECEIVE_SMS)!=PackageManager.PERMISSION_GRANTED){stopSelf();return START_NOT_STICKY;}
        key=supplied;startForeground(1,notification("Connecting to restaurant…"));
        if(!registered){
            IntentFilter received=new IntentFilter(Telephony.Sms.Intents.SMS_RECEIVED_ACTION);
            // Each part has a distinct fzsms://callback/<id>/<part> PendingIntent.
            IntentFilter resultFilter=new IntentFilter(SENT);
            resultFilter.addDataScheme("fzsms");
            resultFilter.addDataAuthority("callback",null);
            if(Build.VERSION.SDK_INT>=33){registerReceiver(incoming,received,"android.permission.BROADCAST_SMS",null,Context.RECEIVER_EXPORTED);registerReceiver(sent,resultFilter,Context.RECEIVER_NOT_EXPORTED);}
            else{registerReceiver(incoming,received,"android.permission.BROADCAST_SMS",null);registerReceiver(sent,resultFilter);}
            registered=true;
        }
        if(!running){running=true;work.scheduleWithFixedDelay(()->{try{if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.RECEIVE_SMS)!=PackageManager.PERMISSION_GRANTED||SubscriptionManager.getDefaultSmsSubscriptionId()<0)throw new IOException("SMS SIM or permissions unavailable");String state=poll();notifications.notify(1,notification(state));}catch(Exception e){notifications.notify(1,notification("Offline / not enabled · check connection"));}},0,5,TimeUnit.SECONDS);}
        return START_STICKY;
    }
    static boolean pair(String code,String token)throws Exception{
        if(!code.matches("[0-9]{8}")||!token.matches("[0-9a-f]{64}"))return false;
        JSONObject result=request("gateway/pair",new JSONObject().put("code",code),token);
        return Boolean.TRUE.equals(result.opt("ok"));
    }
    private JSONObject api(String route,JSONObject body)throws Exception{
        if(!running||key.isEmpty())throw new IOException("Stopped");
        return request(route,body,key);
    }
    private static JSONObject request(String route,JSONObject body,String key)throws Exception{
        HttpsURLConnection c=(HttpsURLConnection)new URL(BASE+route).openConnection();
        try{
            c.setRequestMethod("POST");c.setConnectTimeout(8000);c.setReadTimeout(8000);c.setDoOutput(true);c.setInstanceFollowRedirects(false);c.setRequestProperty("Authorization","Bearer "+key);c.setRequestProperty("Content-Type","application/json");
            try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}
            if(c.getResponseCode()!=200)throw new IOException("Gateway not available");
            try(InputStream in=c.getInputStream()){ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buf=new byte[4096];int n;while((n=in.read(buf))!=-1){if(out.size()+n>1000000)throw new IOException("Response too large");out.write(buf,0,n);}return new JSONObject(out.toString("UTF-8"));}
        }finally{c.disconnect();}
    }
    private static String normalize(String phone){String d=phone==null?"":phone.replaceAll("[^0-9]","");if(d.length()==11&&d.startsWith("1"))d=d.substring(1);return d.matches("[2-9][0-9]{9}")?"+1"+d:"";}
    private String poll()throws Exception{
        // Report an SMS dispatch result that could not reach the server. Never resend SMS.
        android.content.SharedPreferences outcomes=getSharedPreferences("outcome",MODE_PRIVATE);
        for(Map.Entry<String,?> entry:outcomes.getAll().entrySet()){try{api("gateway/status",new JSONObject().put("id",entry.getKey()).put("status",entry.getValue()));outcomes.edit().remove(entry.getKey()).apply();}catch(Exception e){break;}}
        JSONObject result=api("gateway/poll",new JSONObject()),job=result.optJSONObject("job");
        if(result.optBoolean("connectionOnly",false))return "Online · connection test only · SMS off";
        if(job!=null)dispatch(job);
        return result.optBoolean("trial",false)?"Online · SMS test number only":"Online · waiting for Host";
    }
    private void outcome(String id,String status){
        getSharedPreferences("outcome",MODE_PRIVATE).edit().putString(id,status).commit();
        try{work.execute(()->{try{api("gateway/status",new JSONObject().put("id",id).put("status",status));getSharedPreferences("outcome",MODE_PRIVATE).edit().remove(id).apply();}catch(Exception ignored){}});}catch(RejectedExecutionException ignored){}
    }
    private void dispatch(JSONObject job){
        String id=job.optString("id"),phone=normalize(job.optString("phone")),body=job.optString("body");
        if(!id.matches("[a-f0-9]{64}")||phone.isEmpty()||body.isEmpty()||System.currentTimeMillis()>=job.optLong("expiresAt")){if(id.matches("[a-f0-9]{64}"))outcome(id,"failed");return;}
        android.content.SharedPreferences attempts=getSharedPreferences("attempts",MODE_PRIVATE);
        if(attempts.contains(id)){outcome(id,"uncertain");return;}
        // Persist attempt before invoking the modem to avoid re-sending after crash.
        if(!attempts.edit().putLong(id,System.currentTimeMillis()).commit()){outcome(id,"failed");return;}
        try{
            int sub=SubscriptionManager.getDefaultSmsSubscriptionId();
            if(sub<0)throw new IllegalStateException("No default SMS SIM");
            SmsManager sms=SmsManager.getSmsManagerForSubscriptionId(sub);
            ArrayList<String> parts=sms.divideMessage(body);ArrayList<PendingIntent> callbacks=new ArrayList<>();
            synchronized(left){left.put(id,parts.size());}
            for(int n=0;n<parts.size();n++){Intent result=new Intent(SENT).setPackage(getPackageName()).setData(android.net.Uri.parse("fzsms://callback/"+id+"/"+n)).putExtra("id",id);
                callbacks.add(PendingIntent.getBroadcast(this,n,result,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_ONE_SHOT));}
            if(parts.size()==1)sms.sendTextMessage(phone,null,parts.get(0),callbacks.get(0),null);else sms.sendMultipartTextMessage(phone,null,parts,callbacks,null);
        }catch(Exception ex){synchronized(left){left.remove(id);failed.remove(id);}outcome(id,"failed");}
    }
    private final BroadcastReceiver sent=new BroadcastReceiver(){@Override public void onReceive(Context c,Intent intent){
        String id=intent.getStringExtra("id");String status=null;
        synchronized(left){Integer remaining=left.get(id);if(remaining==null)return;if(getResultCode()!=Activity.RESULT_OK)failed.add(id);
            if(remaining>1)left.put(id,remaining-1);else{left.remove(id);status=failed.remove(id)?"uncertain":"sent";}}
        if(status!=null)outcome(id,status);
    }};
    private static boolean contains(JSONArray array,String value){if(array==null)return false;for(int n=0;n<array.length();n++)if(value.equals(array.optString(n)))return true;return false;}
    private final BroadcastReceiver incoming=new BroadcastReceiver(){@Override public void onReceive(Context c,Intent intent){
        final SmsMessage[] parts=Telephony.Sms.Intents.getMessagesFromIntent(intent);if(parts==null||parts.length==0)return;
        final String phone=normalize(parts[0].getOriginatingAddress());if(phone.isEmpty())return;
        final long at=parts[0].getTimestampMillis();StringBuilder text=new StringBuilder();for(SmsMessage part:parts)text.append(part.getMessageBody());
        final String body=text.toString();if(body.length()>3000||body.isEmpty())return;
        // The SMS stays on the phone until a fresh allowlist matches. No inbox
        // permission, no OTP/spam collection, and no uploading unmatched texts.
        PendingResult pending=goAsync();
        try{work.execute(()->{try{
            JSONObject allowed=api("gateway/allowlist",new JSONObject());
            boolean trial=allowed.optBoolean("trial",false);
            if(trial&&!body.trim().matches("(?i)(CONFIRM|NEARBY|STOP|STOPALL|UNSUBSCRIBE|END|QUIT|CANCEL SMS)[.!]?"))return;
            String normalized=body.trim().toUpperCase(Locale.US).replaceAll("[.!]+$","");
            boolean stop=normalized.matches("STOP|STOPALL|UNSUBSCRIBE|END|QUIT|CANCEL SMS");
            if(contains(allowed.optJSONArray("phones"),phone)||(stop&&contains(allowed.optJSONArray("stopOnly"),phone)))
                api("gateway/inbound",new JSONObject().put("phone",phone).put("body",trial?normalized:body).put("receivedAt",at));
        }catch(Exception ignored){}finally{pending.finish();}});}catch(RejectedExecutionException e){pending.finish();}
    }};
    @Override public void onDestroy(){running=false;key="";if(registered){unregisterReceiver(incoming);unregisterReceiver(sent);}if(work!=null)work.shutdownNow();super.onDestroy();}
}
