package com.quacksort.filehash;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.URI;
import java.security.MessageDigest;

public class FileHashModule extends ReactContextBaseJavaModule {
    public FileHashModule(ReactApplicationContext context) {
        super(context);
    }

    @NonNull
    @Override
    public String getName() {
        return "QuackSortFileHash";
    }

    @ReactMethod
    public void sha256(String uri, Promise promise) {
        try {
            File file = uri.startsWith("file:")
                    ? new File(new URI(uri))
                    : new File(uri);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[128 * 1024];
            try (InputStream input = new FileInputStream(file)) {
                int count;
                while ((count = input.read(buffer)) != -1) {
                    digest.update(buffer, 0, count);
                }
            }

            StringBuilder hex = new StringBuilder(64);
            for (byte value : digest.digest()) {
                hex.append(String.format("%02x", value & 0xff));
            }
            promise.resolve(hex.toString());
        } catch (Exception error) {
            promise.reject("HASH_FAILED", error.getMessage(), error);
        }
    }
}
