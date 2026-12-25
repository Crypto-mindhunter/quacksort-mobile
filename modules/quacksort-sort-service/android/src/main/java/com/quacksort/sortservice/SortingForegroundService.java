package com.quacksort.sortservice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

import androidx.annotation.Nullable;

public class SortingForegroundService extends Service {
    public static final String CHANNEL_ID = "quacksort_sorting";
    public static final int SORT_NOTIFICATION_ID = 4701;
    public static final int RESULT_NOTIFICATION_ID = 4702;
    public static final String EXTRA_PROGRESS = "progress";
    public static final String EXTRA_MESSAGE = "message";
    private static SortingForegroundService runningInstance;
    private static int pendingProgress;
    private static String pendingMessage;
    private long startedAt;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        runningInstance = this;
        startedAt = System.currentTimeMillis();
        createChannel();
        int progress = intent != null
                ? intent.getIntExtra(EXTRA_PROGRESS, pendingProgress)
                : pendingProgress;
        String message = intent != null && intent.getStringExtra(EXTRA_MESSAGE) != null
                ? intent.getStringExtra(EXTRA_MESSAGE)
                : pendingMessage;
        startForeground(SORT_NOTIFICATION_ID, buildNotification(progress, message));
        return START_NOT_STICKY;
    }

    public static void updateProgress(int progress, String message) {
        pendingProgress = Math.max(0, Math.min(100, progress));
        pendingMessage = message;
        if (runningInstance != null) {
            runningInstance.saveState(true, progress, message);
        }
        if (runningInstance != null) {
            runningInstance.startForeground(
                    SORT_NOTIFICATION_ID,
                    runningInstance.buildNotification(progress, message)
            );
        }
    }

    public static void finish(String status, String message) {
        SortingForegroundService instance = runningInstance;
        if (instance != null) {
            instance.showResult(status, message);
        }
        pendingProgress = 0;
        pendingMessage = null;
    }

    private void showResult(String status, String message) {
        NotificationManager manager =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        stopForeground(true);
        manager.notify(
                RESULT_NOTIFICATION_ID,
                buildResultNotification(status, message)
        );
        saveState(false, pendingProgress, message);
        stopSelf();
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
                .setWhen(startedAt)
                .setUsesChronometer(true)
                .setShowWhen(true)
                .setProgress(100, Math.max(0, Math.min(100, progress)), false)
                .setOnlyAlertOnce(true)
                .build();
        return notification;
    }

    private Notification buildResultNotification(String status, String message) {
        Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                1,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        String title = "Sorting needs attention";
        if ("completed".equals(status)) {
            title = "QuackSort finished sorting";
        } else if ("cancelled".equals(status)) {
            title = "QuackSort sorting stopped";
        }
        return new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(message)
                .setSmallIcon(getApplicationInfo().icon)
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .setOnlyAlertOnce(false)
                .build();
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

    public static void saveStoppedState(Context context, String message) {
        context.getSharedPreferences("quacksort_sort_service", Context.MODE_PRIVATE)
                .edit()
                .putBoolean("running", false)
                .putInt("progress", pendingProgress)
                .putString("message", message)
                .putLong("updatedAt", System.currentTimeMillis())
                .apply();
    }

    private void saveState(boolean running, int progress, String message) {
        getSharedPreferences("quacksort_sort_service", Context.MODE_PRIVATE)
                .edit()
                .putBoolean("running", running)
                .putInt("progress", progress)
                .putString("message", message)
                .putLong("updatedAt", System.currentTimeMillis())
                .apply();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        if (runningInstance == this) {
            runningInstance = null;
            pendingProgress = 0;
            pendingMessage = null;
        }
        super.onDestroy();
    }
}
