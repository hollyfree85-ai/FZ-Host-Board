package com.fz.restaurant.sms;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.*;
import android.provider.Telephony;
import android.telephony.*;
import org.json.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

public final class GatewayService extends Service {
    private static final String BASE="https://juicy-huntsville-reservations.hollyfree85.chatgpt.site/api/mode-b/";
    private static final String CHANNEL="fz_sms";
    private final ScheduledExecutorService work=Executors.newSingleThreadScheduledExecutor();
    private final ScheduledExecutorService replies=Executors.newSingleThreadScheduledExecutor();
    private final AtomicBoolean requested=new AtomicBoolean();
    private final AtomicInteger incomingCount=new AtomicInteger();
    private volatile String key="";
    private volatile boolean running;
    private NotificationManager notifications;
    private ConnectivityManager connectivity;
    private PowerManager power;
    private PowerManager.WakeLock cpu;
    private boolean registered, watching;
    private volatile String lastStatus="";
    private long lastSuccess;
    @Override public IBinder onBind(Intent i){return null;}

    static boolean permissions(Context c){
        return c.checkSelfPermission(Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED
            && c.checkSelfPermission(Manifest.permission.RECEIVE_SMS)==PackageManager.PERMISSION_GRANTED
            && (Build.VERSION.SDK_INT<33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED);
    }

    @Override public void onCreate(){
        super.onCreate();
        notifications=getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(CHANNEL,"FZ restaurant SMS",NotificationManager.IMPORTANCE_LOW));
        connectivity=getSystemService(ConnectivityManager.class);
        power=getSystemService(PowerManager.class);
        cpu=power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"FZ:Gateway");
        cpu.setReferenceCounted(false);
    }
    private Notification notification(String text){
        return new Notification.Builder(this,CHANNEL).setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle("FZ SMS Gateway").setContentText(text).setOngoing(true).setOnlyAlertOnce(true)
            .setContentIntent(PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE))
            .build();
    }
    private synchronized void status(String text){
        if(!running || lastStatus.equals(text))return;
        notifications.notify(1,notification(text));
        lastStatus=text;
    }
    @Override public int onStartCommand(Intent i,int flags,int startId){
        String supplied=GatewayCredentials.load(this);
        if(supplied.length()<32||!permissions(this)){
            stopSelf();return START_NOT_STICKY;
        }
        key=supplied;
        lastStatus="Connecting to restaurant…";
        startForeground(1,notification(lastStatus));
        if(!registered){
            IntentFilter received=new IntentFilter(Telephony.Sms.Intents.SMS_RECEIVED_ACTION);
            if(Build.VERSION.SDK_INT>=33)registerReceiver(incoming,received,"android.permission.BROADCAST_SMS",null,Context.RECEIVER_EXPORTED);
            else registerReceiver(incoming,received,"android.permission.BROADCAST_SMS",null);
            registered=true;
        }
        if(!running){
            running=true;
            work.scheduleWithFixedDelay(this::tick,0,5,TimeUnit.SECONDS);
            try{connectivity.registerDefaultNetworkCallback(networkChanged);watching=true;}
            catch(RuntimeException ignored){/* Polling also recovers a changed default network. */}
        }else refresh();
        return START_STICKY;
    }

    // Never bind to Wi-Fi. New requests use Android's current default network.
    private final ConnectivityManager.NetworkCallback networkChanged=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network network){refresh();}
        @Override public void onLost(Network network){refresh();}
    };
    private void refresh(){
        if(!running || !requested.compareAndSet(false,true))return;
        try{work.execute(()->{requested.set(false);tick();});}
        catch(RejectedExecutionException ignored){requested.set(false);}
    }
    private synchronized void hold(){
        if(running)cpu.acquire(45_000L); // Hard timeout if a request stalls or the worker fails.
    }
    private synchronized void release(){
        if(cpu!=null && cpu.isHeld())cpu.release();
    }
    private void tick(){
        if(!running)return;
        String session=key;
        boolean keepAwake=false;
        try{
            if(!permissions(this)){status("SMS or notification permission required");stopSelf();return;}
            if(connectivity.getActiveNetwork()==null){status("Offline · waiting for internet");return;}
            hold();
            flushResults(session);
            if(SubscriptionManager.getDefaultSmsSubscriptionId()<0){status("Choose the default SMS SIM");return;}
            String state=poll(session);
            lastSuccess=SystemClock.elapsedRealtime();
            status(state);
            // Keep short poll intervals through screen lock only after the Android opt-in.
            keepAwake=power.isIgnoringBatteryOptimizations(getPackageName());
        }catch(Exception ignored){
            status("Offline · retrying connection");
            keepAwake=lastSuccess>0 && SystemClock.elapsedRealtime()-lastSuccess<30_000L
                    && power.isIgnoringBatteryOptimizations(getPackageName());
        }finally{
            if(!keepAwake || !running)release();
        }
    }

    static boolean pair(String code,String token)throws Exception{
        if(!code.matches("[0-9]{8}")||!token.matches("[0-9a-f]{64}"))return false;
        JSONObject result=request("gateway/pair",new JSONObject().put("code",code),token);
        return Boolean.TRUE.equals(result.opt("ok"));
    }
    private boolean active(String session){return running&&!session.isEmpty()&&key.equals(session);}
    private JSONObject api(String session,String route,JSONObject body)throws Exception{
        if(!active(session))throw new IOException("Stopped");
        JSONObject result=request(route,body,session);
        if(!active(session))throw new IOException("Stopped");
        return result;
    }
    private static JSONObject request(String route,JSONObject body,String key)throws Exception{
        HttpsURLConnection c=(HttpsURLConnection)new URL(BASE+route).openConnection();
        try{
            c.setRequestMethod("POST");c.setConnectTimeout(8000);c.setReadTimeout(8000);
            c.setDoOutput(true);c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setRequestProperty("X-FZ-Gateway","1.0.3");
            c.setRequestProperty("Authorization","Bearer "+key);
            c.setRequestProperty("Content-Type","application/json");
            byte[] payload=body.toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(payload.length);
            try(OutputStream out=c.getOutputStream()){out.write(payload);}
            if(c.getResponseCode()!=200)throw new IOException("Gateway not available");
            try(InputStream in=c.getInputStream()){
                ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buf=new byte[4096];int n;
                while((n=in.read(buf))!=-1){
                    if(out.size()+n>1000000)throw new IOException("Response too large");
                    out.write(buf,0,n);
                }
                return new JSONObject(out.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
    private static String normalize(String phone){
        String d=phone==null?"":phone.replaceAll("[^0-9]","");
        if(d.length()==11&&d.startsWith("1"))d=d.substring(1);
        return d.matches("[2-9][0-9]{9}")?"+1"+d:"";
    }
    private void flushResults(String session){
        int sent=0;
        for(Map.Entry<String,String> entry:SentReceiver.ready(this,System.currentTimeMillis()).entrySet()){
            if(sent++>=4)break;
            try{
                JSONObject ack=api(session,"gateway/status",new JSONObject().put("id",entry.getKey()).put("status",entry.getValue()));
                if(ack.optBoolean("ok"))SentReceiver.acknowledged(this,entry.getKey(),entry.getValue());
            }catch(Exception ignored){break;} // Only replay the status, never the SMS.
        }
    }
    private String poll(String session)throws Exception{
        JSONObject result=api(session,"gateway/poll",new JSONObject()),job=result.optJSONObject("job");
        if(result.optBoolean("connectionOnly",false))return "Online · connection test only · SMS off";
        if(job!=null)dispatch(session,job);
        return result.optBoolean("trial",false)?"Online · SMS test number only":"Online · waiting for Host";
    }
    private void dispatch(String session,JSONObject job){
        String id=job.optString("id"),phone=normalize(job.optString("phone")),body=job.optString("body");
        long expires=job.optLong("expiresAt");
        if(!SmsRules.validId(id))return;
        if(phone.isEmpty()||body.isEmpty()||System.currentTimeMillis()>=expires){SentReceiver.rejected(this,id);return;}
        boolean reserved=false;
        try{
            int sub=SubscriptionManager.getDefaultSmsSubscriptionId();
            if(sub<0)throw new IllegalStateException("No default SMS SIM");
            SmsManager sms=SmsManager.getSmsManagerForSubscriptionId(sub);
            ArrayList<String> parts=sms.divideMessage(body);
            ArrayList<PendingIntent> callbacks=new ArrayList<>();
            synchronized(GatewayCredentials.class){
                if(!active(session)||!session.equals(GatewayCredentials.load(this))||!permissions(this)||System.currentTimeMillis()>=expires){
                    SentReceiver.rejected(this,id);return;
                }
                reserved=SentReceiver.reserve(this,id,parts.size(),System.currentTimeMillis());
                if(!reserved)return;
                for(int n=0;n<parts.size();n++)callbacks.add(SentReceiver.callback(this,id,n));
                if(parts.size()==1)sms.sendTextMessage(phone,null,parts.get(0),callbacks.get(0),null);
                else sms.sendMultipartTextMessage(phone,null,parts,callbacks,null);
            }
        }catch(Exception ex){
            if(reserved)SentReceiver.unknown(this,id);
            else SentReceiver.rejected(this,id);
        }
    }
    private static boolean contains(JSONArray array,String value){
        if(array==null)return false;
        for(int n=0;n<array.length();n++)if(value.equals(array.optString(n)))return true;
        return false;
    }
    private final BroadcastReceiver incoming=new BroadcastReceiver(){
        @Override public void onReceive(Context c,Intent intent){
            if(!running||!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction()))return;
            int subscription=intent.getIntExtra(SubscriptionManager.EXTRA_SUBSCRIPTION_INDEX,intent.getIntExtra("subscription",-1));
            if(subscription>=0 && subscription!=SubscriptionManager.getDefaultSmsSubscriptionId())return;
            SmsMessage[] parts=Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if(parts==null||parts.length==0||parts[0]==null)return;
            String phone=normalize(parts[0].getOriginatingAddress());
            if(phone.isEmpty()||incomingCount.get()>=12)return;
            StringBuilder text=new StringBuilder();
            for(SmsMessage part:parts){
                if(part==null||!phone.equals(normalize(part.getOriginatingAddress()))||part.getMessageBody()==null)return;
                text.append(part.getMessageBody());
                if(text.length()>3000)return;
            }
            if(text.length()==0)return;
            incomingCount.incrementAndGet();
            // The running foreground service owns this bounded task. Never read the
            // SMS inbox or persist texts; never block a broadcast on network I/O.
            retryReply(key,phone,text.toString(),parts[0].getTimestampMillis(),SystemClock.elapsedRealtime(),0);
        }
    };
    private void retryReply(String session,String phone,String body,long at,long started,int attempt){
        try{
            replies.schedule(()->{
                if(!active(session)||SystemClock.elapsedRealtime()-started>90_000L){incomingCount.decrementAndGet();return;}
                try{
                    JSONObject allowed=api(session,"gateway/allowlist",new JSONObject());
                    String filtered=SmsRules.reply(body,allowed.optBoolean("trial",false),
                        contains(allowed.optJSONArray("phones"),phone),contains(allowed.optJSONArray("stopOnly"),phone));
                    if(filtered!=null)api(session,"gateway/inbound",new JSONObject().put("phone",phone).put("body",filtered).put("receivedAt",at));
                }catch(Exception ignored){
                    // During handover re-check the list for each retry. Duplicate
                    // inbound IDs use the original timestamp, phone and message.
                    if(attempt<4&&active(session)){
                        retryReply(session,phone,body,at,started,attempt+1);
                        return;
                    }
                }
                incomingCount.decrementAndGet();
            },attempt==0?0:2L<<attempt,TimeUnit.SECONDS);
        }catch(RejectedExecutionException ignored){incomingCount.decrementAndGet();}
    }
    @Override public void onDestroy(){
        running=false;key="";
        try{
            if(watching)connectivity.unregisterNetworkCallback(networkChanged);
            if(registered)unregisterReceiver(incoming);
        }finally{
            work.shutdownNow();replies.shutdownNow();release();
            super.onDestroy();
        }
    }
}
