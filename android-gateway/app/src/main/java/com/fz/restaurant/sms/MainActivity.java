package com.fz.restaurant.sms;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.net.Uri;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.widget.*;
import java.lang.ref.WeakReference;

public final class MainActivity extends Activity {
    private EditText key;
    private TextView status;
    private Button start, stop, battery;
    private TextView batteryStatus;
    private CheckBox restart;
    // Accessed only on the UI thread. Rotation must not start a second pairing.
    private static WeakReference<MainActivity> visible=new WeakReference<>(null);
    private static boolean pairing, startWhenVisible;
    private static String errorWhenVisible;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        LinearLayout panel=new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(24*getResources().getDisplayMetrics().density);
        panel.setPadding(pad,2*pad,pad,2*pad);
        scroll.setOnApplyWindowInsetsListener((view,insets)->{
            panel.setPadding(pad+insets.getSystemWindowInsetLeft(),pad+insets.getSystemWindowInsetTop(),
                    pad+insets.getSystemWindowInsetRight(),pad+insets.getSystemWindowInsetBottom());
            return insets;
        });
        TextView title=new TextView(this);title.setText("FZ SMS Gateway");title.setTextSize(26);panel.addView(title);
        TextView description=new TextView(this);
        description.setText("Enter the 8-digit code from the Host tablet once. Keep this phone powered and online. Test mode uses the test number only. SMS uses the default SIM.");
        description.setTextSize(16);description.setPadding(0,pad/2,0,pad);panel.addView(description);
        key=new EditText(this);key.setHint("8-digit code or private gateway key");key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);key.setSaveEnabled(false);key.setImportantForAutofill(EditText.IMPORTANT_FOR_AUTOFILL_NO);panel.addView(key);
        start=new Button(this);start.setText("CONNECT / START");panel.addView(start);
        stop=new Button(this);stop.setText("DISCONNECT");panel.addView(stop);
        status=new TextView(this);status.setTextSize(17);status.setPadding(0,pad/2,0,0);
        status.setText(GatewayCredentials.load(this).isEmpty()?"Enter the code from the tablet.":"Connection saved. Check the gateway notification or tap CONNECT / START.");panel.addView(status);
        SharedPreferences settings=getSharedPreferences("gateway_settings",MODE_PRIVATE);
        batteryStatus=new TextView(this);
        batteryStatus.setTextSize(15);
        batteryStatus.setPadding(0,pad,0,pad/3);
        panel.addView(batteryStatus);
        battery=new Button(this);
        battery.setOnClickListener(v->openBatterySettings());
        panel.addView(battery);
        restart=new CheckBox(this);
        restart.setText("Restart the gateway after reboot and first unlock");
        restart.setChecked(settings.getBoolean("restart",false));
        restart.setOnCheckedChangeListener((button,enabled)->settings.edit().putBoolean("restart",enabled).apply());
        panel.addView(restart);
        scroll.addView(panel);setContentView(scroll);
        start.setOnClickListener(v->connect());
        stop.setOnClickListener(v->{
            if(pairing)return;
            restart.setChecked(false);
            GatewayCredentials.clear(this);
            stopService(new Intent(this,GatewayService.class));
            key.setText("");status.setText("Disconnected. No messages will be sent from FZ.");
        });
    }
    private boolean unrestricted(){
        return getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName());
    }
    @Override protected void onResume(){
        super.onResume();
        boolean enabled=unrestricted();
        batteryStatus.setText(enabled
            ?"Background battery access allowed. Keep this phone charged during service."
            :"To receive jobs with the screen locked, allow background battery use. This uses more power.");
        battery.setText(enabled?"BATTERY SETTINGS":"ALLOW BACKGROUND BATTERY USE");
    }
    private void openBatterySettings(){
        try{
            if(unrestricted())startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            else startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,Uri.parse("package:"+getPackageName())));
        }catch(RuntimeException unavailable){
            try{startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));}
            catch(RuntimeException ignored){batteryStatus.setText("Open Android Settings → Apps → FZ SMS Gateway → Battery.");}
        }
    }
    @Override protected void onStart(){
        super.onStart();
        visible=new WeakReference<>(this);
        showPairing();
    }
    @Override protected void onStop(){
        if(visible.get()==this)visible.clear();
        super.onStop();
    }
    private void showPairing(){
        start.setEnabled(!pairing);stop.setEnabled(!pairing);key.setEnabled(!pairing);
        if(pairing)status.setText("Connecting to the Host tablet…");
        else if(startWhenVisible){startWhenVisible=false;startGateway();}
        else if(errorWhenVisible!=null){status.setText(errorWhenVisible);errorWhenVisible=null;}
    }
    private void connect(){
        if(pairing)return;
        String entered=key.getText().toString().trim();
        String supplied=entered.isEmpty()?GatewayCredentials.load(this):entered;
        boolean code=entered.matches("[0-9]{8}");
        if(!code&&supplied.length()<32){status.setText("Enter the 8-digit code shown on your tablet.");return;}
        if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.RECEIVE_SMS)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.SEND_SMS,Manifest.permission.RECEIVE_SMS},10);return;
        }
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},11);return;
        }
        if(code){
            pairing=true;showPairing();
            Context app=getApplicationContext();
            new Thread(()->pair(app,entered),"FZ-pair").start();
            return;
        }
        if(!entered.isEmpty()&&!GatewayCredentials.save(this,supplied)){status.setText("Could not securely save the connection. Try again.");return;}
        startGateway();
    }
    private static void pair(Context app,String code){
        String problem=null;
        try{
            String token=GatewayCredentials.candidate(app,code);
            if(token.isEmpty())problem="Could not save a secure key on this phone. Try again.";
            else if(!GatewayService.pair(code,token))problem="Pairing was declined. Check the tablet code and try again.";
            else if(!GatewayCredentials.save(app,token))problem="Could not save pairing. Retry with the same code.";
        }catch(Exception ignored){problem="Could not pair. Check internet and retry the same code. If expired, get a new code on the tablet.";}
        final String error=problem;
        new Handler(Looper.getMainLooper()).post(()->{
            pairing=false;startWhenVisible=error==null;errorWhenVisible=error;
            MainActivity current=visible.get();
            if(current!=null)current.showPairing();
        });
    }
    private void startGateway(){
        try{
            startForegroundService(new Intent(this,GatewayService.class));
            key.setText("");status.setText("Connection saved. Check the FZ SMS Gateway notification for online status.");
        }catch(Exception e){status.setText("Could not start gateway. Check Android permissions and try again.");}
    }
    @Override public void onRequestPermissionsResult(int r,String[] p,int[] result){
        super.onRequestPermissionsResult(r,p,result);
        if(result.length==0){status.setText("Permission request cancelled.");return;}
        for(int grant:result)if(grant!=PackageManager.PERMISSION_GRANTED){status.setText("Required permission was not granted. This gateway cannot operate.");return;}
        connect();
    }
}
