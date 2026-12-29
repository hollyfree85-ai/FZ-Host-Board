package com.fz.restaurant.sms;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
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
    static boolean save(Context context, String value) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            return prefs(context).edit()
                    .putString("iv", Base64.encodeToString(c.getIV(), Base64.NO_WRAP))
                    .putString("ciphertext", Base64.encodeToString(c.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP))
                    .putBoolean("enabled", true).commit();
        } catch(Exception error) { return false; }
    }
    static String load(Context context) {
        try {
            SharedPreferences p = prefs(context);
            if (!p.getBoolean("enabled", false)) return "";
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p.getString("iv", ""), Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(p.getString("ciphertext", ""), Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch(Exception error) { return ""; }
    }
    static void clear(Context context) {
        prefs(context).edit().clear().commit();
    }
}
