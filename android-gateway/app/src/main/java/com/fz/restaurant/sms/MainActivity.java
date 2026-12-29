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
        LinearLayout panel=new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(24*getResources().getDisplayMetrics().density);
        panel.setPadding(pad,pad,pad,pad);
        TextView title=new TextView(this);title.setText("FZ SMS Gateway");title.setTextSize(26);panel.addView(title);
        TextView description=new TextView(this);
        description.setText("Dedicated restaurant phone. Host-triggered messages only. Incoming texts are filtered to today's reservations. Google Messages remains available. Keep this phone powered and connected.");
        panel.addView(description);
        key=new EditText(this);key.setHint("Restaurant gateway key");key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);panel.addView(key);
        Button start=new Button(this);start.setText("Start gateway");panel.addView(start);
        Button stop=new Button(this);stop.setText("Stop gateway");panel.addView(stop);
        status=new TextView(this);status.setText("Gateway requires explicit SMS permissions and owner activation.");panel.addView(status);
        setContentView(panel);
        start.setOnClickListener(v->{
            if(key.getText().toString().trim().length()<32){status.setText("Enter the private gateway key.");return;}
            if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.RECEIVE_SMS)!=PackageManager.PERMISSION_GRANTED){
                requestPermissions(new String[]{Manifest.permission.SEND_SMS,Manifest.permission.RECEIVE_SMS},10);return;}
            if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},11);return;}
            Intent intent=new Intent(this,GatewayService.class).putExtra("key",key.getText().toString().trim());
            startForegroundService(intent);key.setText("");status.setText("Gateway starting. Check the persistent notification.");
        });
        stop.setOnClickListener(v->{stopService(new Intent(this,GatewayService.class));status.setText("Gateway stopped.");});
    }
    @Override public void onRequestPermissionsResult(int r,String[] p,int[] result){super.onRequestPermissionsResult(r,p,result);status.setText("Review permissions, then tap Start gateway. SMS permissions may be restricted on this device.");}
}
