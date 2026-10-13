package dev.logos.forumermobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.system.Os;
import android.util.Base64;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.X509Certificate;

import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

public class NodeService extends Service {
    static final String CHANNEL = "forumer-logos";
    static final int NOTE_ID = 7;

    @Override
    public void onCreate() {
        super.onCreate();
        try {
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
                    .setContentText("Keeping the logos.dev connection open on this phone.")
                    .setSmallIcon(android.R.drawable.stat_notify_sync)
                    .setOngoing(true)
                    .build();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTE_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTE_ID, notification);
            }
        } catch (Throwable error) {
            note(new File(getFilesDir(), "nodejs-project"), error.toString());
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        File project = new File(getFilesDir(), "nodejs-project");
        File tmp = new File(getCacheDir(), "node-tmp");
        tmp.mkdirs();
        new Thread(() -> {
            boolean ran = false;
            try {
                String token = readToken(new File(project, "token"));
                if (token.isEmpty()) {
                    note(project, "The phone did not prepare an access token.");
                    return;
                }
                note(project, "runtime process ready");
                writeCerts(new File(project, "certs.pem"));
                ran = NodeRuntime.start(project.getAbsolutePath(), token, tmp.getAbsolutePath());
                if (ran) note(project, "The runtime stopped.");
            } catch (Throwable error) {
                note(project, error.toString());
            } finally {
                if (ran) stopSelf();
            }
        }, "forumer-node").start();
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private static String readToken(File file) {
        try {
            return new String(java.nio.file.Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8).trim();
        } catch (Exception error) {
            return "";
        }
    }

    private static void writeCerts(File dest) {
        try {
            TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            factory.init((KeyStore) null);
            StringBuilder pem = new StringBuilder();
            for (TrustManager manager : factory.getTrustManagers()) {
                if (!(manager instanceof X509TrustManager)) continue;
                for (X509Certificate cert : ((X509TrustManager) manager).getAcceptedIssuers()) {
                    pem.append("-----BEGIN CERTIFICATE-----\n");
                    pem.append(Base64.encodeToString(cert.getEncoded(), Base64.DEFAULT));
                    pem.append("-----END CERTIFICATE-----\n");
                }
            }
            try (FileOutputStream out = new FileOutputStream(dest)) {
                out.write(pem.toString().getBytes(StandardCharsets.UTF_8));
            }
            Os.setenv("NODE_EXTRA_CA_CERTS", dest.getAbsolutePath(), true);
        } catch (Exception ignored) {
        }
    }

    static void note(File project, String line) {
        File log = new File(project, "boot.log");
        try (FileOutputStream out = new FileOutputStream(log, true)) {
            out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
            out.flush();
        } catch (Exception ignored) {
        }
    }
}
