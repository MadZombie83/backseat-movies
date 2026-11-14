package com.backseatmovies.player;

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

final class PlexCredentialStore {
    private static final String ALIAS = "backseat-plex-session";
    private static final String VALUE = "plex-session-v1";
    private final SharedPreferences preferences;
    private String session;

    PlexCredentialStore(SharedPreferences preferences) {
        this.preferences = preferences;
    }

    String read() {
        if (session != null) return session;
        String stored = preferences.getString(VALUE, null);
        if (stored == null) return null;
        try {
            String[] fields = stored.split(":", 2);
            SecretKey key = (SecretKey) keyStore().getKey(ALIAS, null);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, Base64.decode(fields[0], Base64.NO_WRAP)));
            session = new String(cipher.doFinal(Base64.decode(fields[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            // A removed or locked key cannot decrypt a saved session.
        }
        return session;
    }

    boolean save(String token) {
        session = token;
        try {
            SecretKey key = (SecretKey) keyStore().getKey(ALIAS, null);
            if (key == null) {
                KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
                generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
                key = generator.generateKey();
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
            String encrypted = Base64.encodeToString(cipher.doFinal(token.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            preferences.edit().putString(VALUE, iv + ":" + encrypted).apply();
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    void clear() {
        session = null;
        preferences.edit().remove(VALUE).apply();
    }

    private static KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }
}
