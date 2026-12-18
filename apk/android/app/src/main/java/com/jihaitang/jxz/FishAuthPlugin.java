package com.jihaitang.jxz;

import android.content.Intent;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "FishAuth")
public class FishAuthPlugin extends Plugin {
    private static final String ALIAS = "fish.auth.v1";
    private static final String REDIRECT = "com.jihaitang.jxz.fish://oauth/callback";

    private AtomicFile file() {
        return new AtomicFile(new File(getContext().getNoBackupFilesDir(), ALIAS));
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    @PluginMethod
    public synchronized void read(PluginCall call) {
        JSObject result = new JSObject();
        try {
            byte[] encrypted = file().readFully();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, encrypted, 0, 12));
            result.put("value", new String(cipher.doFinal(encrypted, 12, encrypted.length - 12), StandardCharsets.UTF_8));
        } catch (java.io.FileNotFoundException absent) {
            // First use.
        } catch (Exception failure) {
            call.reject("无法读取 Fish 授权，请退出后重新授权");
            return;
        }
        call.resolve(result);
    }

    @PluginMethod
    public synchronized void save(PluginCall call) {
        AtomicFile target = file();
        FileOutputStream output = null;
        try {
            String value = call.getString("value", "");
            if (value.isEmpty()) {
                target.delete();
                if (target.getBaseFile().exists()) throw new java.io.IOException();
            } else {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key());
                output = target.startWrite();
                output.write(cipher.getIV());
                output.write(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)));
                target.finishWrite(output);
            }
            call.resolve();
        } catch (Exception failure) {
            if (output != null) target.failWrite(output);
            call.reject("无法保存 Fish 授权");
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        Uri uri = Uri.parse(call.getString("url", ""));
        if (!"https".equals(uri.getScheme()) || !"fish.audio".equals(uri.getEncodedAuthority()) ||
            !"/oauth/authorize".equals(uri.getEncodedPath()) || !REDIRECT.equals(uri.getQueryParameter("redirect_uri"))) {
            call.reject("Fish 授权网址无效");
            return;
        }
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
            call.resolve();
        } catch (Exception failure) {
            call.reject("无法启动浏览器");
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        String url = intent.getDataString();
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && url != null && url.startsWith(REDIRECT + "?")) {
            JSObject data = new JSObject();
            data.put("url", url);
            notifyListeners("callback", data, true);
        }
    }
}
