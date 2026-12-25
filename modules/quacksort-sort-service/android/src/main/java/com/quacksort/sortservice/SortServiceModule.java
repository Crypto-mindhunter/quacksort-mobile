package com.quacksort.sortservice;

import android.content.Intent;
import android.os.Build;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

public class SortServiceModule extends ReactContextBaseJavaModule {
    public SortServiceModule(ReactApplicationContext context) {
        super(context);
    }

    @NonNull
    @Override
    public String getName() {
        return "QuackSortService";
    }

    @ReactMethod
    public void start(Promise promise) {
        try {
            Intent intent = new Intent(getReactApplicationContext(), SortingForegroundService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getReactApplicationContext().startForegroundService(intent);
            } else {
                getReactApplicationContext().startService(intent);
            }
            promise.resolve(true);
        } catch (Exception error) {
            promise.reject("SERVICE_START_FAILED", error);
        }
    }

    @ReactMethod
    public void stop(Promise promise) {
        getReactApplicationContext().stopService(
                new Intent(getReactApplicationContext(), SortingForegroundService.class)
        );
        promise.resolve(true);
    }

    @ReactMethod
    public void update(int progress, String message) {
        SortingForegroundService.updateProgress(progress, message);
    }

    @ReactMethod
    public void finish(boolean success, String message) {
        SortingForegroundService.finish(success, message);
    }
}
