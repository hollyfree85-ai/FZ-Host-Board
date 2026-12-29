package com.fz.restaurant.sms;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.widget.*;

public final class MainActivity extends Activity {
    private EditText key;
    private TextView status;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        LinearLayout panel=new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(24*getResources().getDisplayMetrics().density);
        panel.setPadding(pad,pad,pad,pad);
        TextView title=new TextView(this);title.setText("FZ SMS Gateway");title.setTextSize(26);panel.addView(title);
        TextView description=new TextView(this);
        description.setText("Restaurant SMS only. Host taps Send or the bell on FZ Board. This phone sends the text using its default SMS SIM. Keep this phone powered and connected. Only today's reservation replies are shared.");
        panel.addView(description);
        key=new EditText(this);key.setHint("Private restaurant gateway key (once)");key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);key.setSaveEnabled(false);panel.addView(key);
        Button start=new Button(this);start.setText("CONNECT / START");panel.addView(start);
        Button stop=new Button(this);stop.setText("DISCONNECT");panel.addView(stop);
        status=new TextView(this);status.setText(GatewayCredentials.load(this).isEmpty()?"Not connected. Enter the manager's gateway key.":"Connection saved. Check the gateway notification, or tap CONNECT / START.");panel.addView(status);
        scroll.addView(panel);setContentView(scroll);
        start.setOnClickListener(v->connect());
        stop.setOnClickListener(v->{GatewayCredentials.clear(this);stopService(new Intent(this,GatewayService.class));key.setText("");status.setText("Disconnected. No messages will be sent from FZ.");});
    }
    private void connect(){
        String entered=key.getText().toString().trim();
        String supplied=entered.isEmpty()?GatewayCredentials.load(this):entered;
        if(supplied.length()<32){status.setText("Enter the private gateway key.");return;}
        if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.RECEIVE_SMS)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.SEND_SMS,Manifest.permission.RECEIVE_SMS},10);return;
        }
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},11);return;
        }
        if(!GatewayCredentials.save(this,supplied)){status.setText("Could not securely save the connection. Try again.");return;}
        try{
            startForegroundService(new Intent(this,GatewayService.class));
            key.setText("");status.setText("Gateway starting. Check its persistent notification for ONLINE / OFFLINE.");
        }catch(Exception e){status.setText("Could not start gateway. Check Android permissions and try again.");}
    }
    @Override public void onRequestPermissionsResult(int r,String[] p,int[] result){
        super.onRequestPermissionsResult(r,p,result);
        if(result.length==0){status.setText("Permission request cancelled.");return;}
        for(int grant:result)if(grant!=PackageManager.PERMISSION_GRANTED){status.setText("Required permission was not granted. This gateway cannot operate.");return;}
        connect();
    }
}
