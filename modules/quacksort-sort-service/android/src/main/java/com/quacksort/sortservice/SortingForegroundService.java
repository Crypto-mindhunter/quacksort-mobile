package com.quacksort.sortservice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.IBinder;

import androidx.annotation.Nullable;

public class SortingForegroundService extends Service {
    public static final String CHANNEL_ID = "quacksort_sorting";
    public static final String EXTRA_PROGRESS = "progress";
    public static final String EXTRA_MESSAGE = "message";
    private static SortingForegroundService runningInstance;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        runningInstance = this;
        createChannel();
        int progress = intent != null ? intent.getIntExtra(EXTRA_PROGRESS, 0) : 0;
        String message = intent != null ? intent.getStringExtra(EXTRA_MESSAGE) : null;
        startForeground(4701, buildNotification(progress, message));
        return START_NOT_STICKY;
    }

    public static void updateProgress(int progress, String message) {
        if (runningInstance != null) {
            runningInstance.startForeground(
                    4701,
                    runningInstance.buildNotification(progress, message)
            );
        }
    }

    private Notification buildNotification(int progress, String message) {
        Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Notification notification = new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle(progress > 0
                        ? "QuackSort sorting photos · " + progress + "%"
                        : "QuackSort is sorting photos")
                .setContentText(message != null
                        ? message
                        : "Keep this notification until sorting finishes.")
                .setSmallIcon(getApplicationInfo().icon)
                .setContentIntent(pendingIntent)
                .setOngoing(true)
                .setProgress(100, Math.max(0, Math.min(100, progress)), false)
                .setOnlyAlertOnce(true)
                .build();
        return notification;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Photo sorting",
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Shows while QuackSort processes photos on this device.");
        manager.createNotificationChannel(channel);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        if (runningInstance == this) runningInstance = null;
        super.onDestroy();
    }
}
