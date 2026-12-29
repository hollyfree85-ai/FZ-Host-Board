package com.fz.restaurant.sms;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Store only the dedicated gateway credential, encrypted under Android Keystore. */
final class GatewayCredentials {
    private static final String ALIAS = "fz_sms_gateway_key_v1";
    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("gateway_connection", Context.MODE_PRIVATE);
    }
    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }
    static synchronized boolean save(Context context, String value) {
        return save(context, value, false);
    }
    private static boolean save(Context context, String value, boolean pending) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            String prefix = pending ? "pending_" : "";
            SharedPreferences.Editor edit = prefs(context).edit()
                    .putString(prefix+"iv", Base64.encodeToString(c.getIV(), Base64.NO_WRAP))
                    .putString(prefix+"ciphertext", Base64.encodeToString(c.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP));
            if (!pending) edit.putBoolean("enabled", true).remove("pending_iv").remove("pending_ciphertext");
            return edit.commit();
        } catch(Exception error) { return false; }
    }
    static String load(Context context) {
        return load(context, false);
    }
    private static String load(Context context, boolean pending) {
        try {
            SharedPreferences p = prefs(context);
            String prefix = pending ? "pending_" : "";
            if ((!pending && !p.getBoolean("enabled", false)) || !p.contains(prefix+"iv")) return "";
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p.getString(prefix+"iv", ""), Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(p.getString(prefix+"ciphertext", ""), Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch(Exception error) { return ""; }
    }
    // Retain the same encrypted candidate for a retry if the server accepted
    // pairing but the network dropped its response. Never activate it early.
    static String candidate(Context context, String code) {
        if (!code.matches("[0-9]{8}")) return "";
        String pending = load(context, true);
        if (pending.startsWith(code + ":") && pending.substring(9).matches("[0-9a-f]{64}")) return pending.substring(9);
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        StringBuilder hex = new StringBuilder(64);
        for (byte b : bytes) hex.append(Character.forDigit((b >>> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        String token = hex.toString();
        return save(context, code + ":" + token, true) ? token : "";
    }
    static synchronized void clear(Context context) {
        prefs(context).edit().clear().commit();
    }
}
