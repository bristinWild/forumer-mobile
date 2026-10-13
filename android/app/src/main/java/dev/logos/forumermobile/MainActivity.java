package dev.logos.forumermobile;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.activity.ComponentActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;

public class MainActivity extends ComponentActivity {
    private static final int PORT = 17331;
    private TextView status;
    private ScrollView statusScroll;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        status = findViewById(R.id.status);
        statusScroll = findViewById(R.id.status_scroll);
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
        new Thread(this::boot, "forumer-boot").start();
    }

    private void boot() {
        File project = new File(getFilesDir(), "nodejs-project");
        File tmp = new File(getCacheDir(), "node-tmp");
        tmp.mkdirs();
        try {
            copyAssetDir("nodejs-project", project);
            if (portOpen()) {
                showPage(readText(new File(project, "token")));
                return;
            }
            String token = newToken();
            writeText(new File(project, "token"), token);
            writeText(new File(project, "boot.log"), "preparing the phone runtime\n");
            try {
                startService(new Intent(this, NodeService.class));
            } catch (Throwable error) {
                showStatus("This phone blocked the logos.dev connection.\n\n" + error);
                return;
            }
            for (int i = 0; i < 80; i++) {
                if (portOpen()) {
                    showPage(token);
                    return;
                }
                if (i == 24) showStatus("Still opening the logos.dev connection on this phone.");
                try {
                    Thread.sleep(250);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return;
                }
            }
            showStatus("This phone could not open the logos.dev connection.\n\n" + readText(new File(project, "boot.log")));
        } catch (Throwable error) {
            showStatus("This phone could not prepare ForumerMobile.\n\n" + error);
        }
    }

    private void showPage(String token) {
        runOnUiThread(() -> {
            if (isFinishing()) return;
            FrameLayout root = findViewById(R.id.root);
            WebView web;
            try {
                web = new WebView(this);
            } catch (Throwable error) {
                showStatus("Enable Android System WebView, then open ForumerMobile again.\n\n" + error);
                return;
            }
            WebSettings settings = web.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setGeolocationEnabled(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            web.setWebViewClient(new WebViewClient() {
                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request.isForMainFrame()) {
                        showStatus("The forum page did not load.\n\n" + error.getDescription());
                    }
                }
            });
            web.setLayoutParams(new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
            ));
            root.addView(web);
            statusScroll.setVisibility(android.view.View.GONE);
            web.loadUrl(
                    "http://127.0.0.1:" + PORT + "/",
                    Collections.singletonMap("X-Forumer-Token", token)
            );
        });
    }

    private void showStatus(String message) {
        runOnUiThread(() -> {
            if (isFinishing() || status == null) return;
            FrameLayout root = findViewById(R.id.root);
            for (int i = 0; i < root.getChildCount(); i++) {
                if (root.getChildAt(i) instanceof WebView) {
                    root.getChildAt(i).setVisibility(android.view.View.GONE);
                }
            }
            status.setText(message);
            if (statusScroll != null) statusScroll.setVisibility(android.view.View.VISIBLE);
            if (statusScroll != null) statusScroll.bringToFront();
        });
    }

    private static boolean portOpen() {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress("127.0.0.1", PORT), 200);
            return true;
        } catch (IOException ignored) {
            return false;
        }
    }

    private static String newToken() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        StringBuilder hex = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) hex.append(String.format("%02x", value & 0xff));
        return hex.toString();
    }

    private static String readText(File file) {
        try {
            return new String(java.nio.file.Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8).trim();
        } catch (Exception error) {
            return "";
        }
    }

    private static void writeText(File file, String value) throws IOException {
        file.getParentFile().mkdirs();
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(value.getBytes(StandardCharsets.UTF_8));
            out.flush();
            out.getFD().sync();
        }
    }

    private void copyAssetDir(String assetPath, File dest) throws IOException {
        String[] children = getAssets().list(assetPath);
        if (children == null || children.length == 0) {
            dest.getParentFile().mkdirs();
            try (InputStream in = getAssets().open(assetPath); FileOutputStream out = new FileOutputStream(dest)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            }
            return;
        }
        dest.mkdirs();
        for (String child : children) {
            copyAssetDir(assetPath + "/" + child, new File(dest, child));
        }
    }
}
