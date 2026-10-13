package dev.logos.forumermobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

public class NodeService extends Service {
    static final String CHANNEL = "forumer-logos";
    static final int NOTE_ID = 7;

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager manager = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(
                CHANNEL,
                "logos.dev",
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Keeps the phone connected to logos.dev.");
        manager.createNotificationChannel(channel);
        Notification notification = new Notification.Builder(this, CHANNEL)
                .setContentTitle("ForumerMobile")
                .setContentText("Connected to logos.dev from this phone.")
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTE_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTE_ID, notification);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
