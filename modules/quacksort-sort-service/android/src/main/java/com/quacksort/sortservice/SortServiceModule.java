package com.quacksort.sortservice;

import android.content.Intent;
import android.os.Build;
import android.content.Context;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.Arguments;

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
            getReactApplicationContext()
                    .getSharedPreferences("quacksort_sort_service", Context.MODE_PRIVATE)
                    .edit()
                    .putBoolean("running", true)
                    .putInt("progress", 0)
                    .putString("message", "Preparing local sorting")
                    .putLong("updatedAt", System.currentTimeMillis())
                    .apply();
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
        SortingForegroundService.saveStoppedState(
                getReactApplicationContext(),
                "Sorting stopped"
        );
        promise.resolve(true);
    }

    @ReactMethod
    public void update(int progress, String message) {
        SortingForegroundService.updateProgress(progress, message);
    }

    @ReactMethod
    public void finish(String status, String message) {
        SortingForegroundService.finish(status, message);
    }

    @ReactMethod
    public void getState(Promise promise) {
        android.content.SharedPreferences preferences =
                getReactApplicationContext().getSharedPreferences(
                        "quacksort_sort_service",
                        Context.MODE_PRIVATE
                );
        com.facebook.react.bridge.WritableMap state = Arguments.createMap();
        state.putBoolean("running", preferences.getBoolean("running", false));
        state.putInt("progress", preferences.getInt("progress", 0));
        state.putString(
                "message",
                preferences.getString("message", "Ready when you are")
        );
        state.putDouble("updatedAt", preferences.getLong("updatedAt", 0));
        promise.resolve(state);
    }
}
