package com.fz.restaurant.sms;

import java.util.Objects;

/** Standalone JVM tests. No modem, network, permissions or production data. */
public final class GatewayRulesTest {
    private static int checks;
    private static void eq(Object actual,Object expected){
        if(!Objects.equals(actual,expected))throw new AssertionError("Expected "+expected+", got "+actual);
        checks++;
    }
    public static void main(String[] args){
        eq(SmsRules.validId(null),false);
        eq(SmsRules.validId("not-an-id"),false);
        eq(SmsRules.validId(new String(new char[64]).replace((char)0,'f')),true);
        eq(SmsRules.status(SmsRules.part(SmsRules.pending(1),0,true),1),"sent");
        eq(SmsRules.status(SmsRules.part(SmsRules.pending(1),0,false),1),"failed");
        String state=SmsRules.pending(3);
        state=SmsRules.part(state,2,true);
        state=SmsRules.part(state,2,false);
        state=SmsRules.part(state,-1,true);
        state=SmsRules.part(state,3,true);
        eq(state,"..S");
        state=SmsRules.part(state,0,true);
        eq(SmsRules.status(state,179999),"");
        eq(SmsRules.status(state,180000),"uncertain");
        eq(SmsRules.status(SmsRules.part(state,1,true),190000),"sent");
        eq(SmsRules.status(SmsRules.part(state,1,false),190000),"uncertain");
        eq(SmsRules.status("FFF",190000),"failed");
        eq(SmsRules.status("",0),"uncertain");
        eq(SmsRules.status("S?",0),"uncertain");
        for(String text:new String[]{"confirm"," NEARBY.","Stop!","STOPALL", "CANCEL SMS", " END", "Quit", "unsubscribe"}){
            String expected=text.trim().toUpperCase(java.util.Locale.US).replaceAll("[.!]$","");
            eq(SmsRules.reply(text,true,true,false),expected);
            eq(SmsRules.reply(text,true,false,false),null);
            eq(SmsRules.reply(text,true,false,true),expected.matches("CONFIRM|NEARBY")?null:expected);
        }
        for(String text:new String[]{"Confirm 1234","no","NOT CONFIRM","my code is 9090","STOP now","NEARBY!!","NEARBY\n123","1",""})
            eq(SmsRules.reply(text,true,true,true),null);
        eq(SmsRules.reply("Running 10 minutes late",false,true,false),"Running 10 minutes late");
        eq(SmsRules.reply("Running 10 minutes late",false,false,true),null);
        eq(SmsRules.reply("Stop!",false,false,true),"Stop!");
        eq(SmsRules.reply("Stop!",false,false,false),null);
        System.out.println(checks+" gateway checks passed.");
    }
}
