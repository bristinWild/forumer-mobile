package dev.logos.forumermobile;

import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public final class LocalApi {
    private final String token;

    LocalApi(String token) {
        this.token = token;
    }

    @JavascriptInterface
    public String request(String method, String path, String body) {
        HttpURLConnection connection = null;
        try {
            String verb = method == null ? "GET" : method.toUpperCase();
            if (!verb.equals("GET") && !verb.equals("POST")) verb = "GET";
            if (path == null || !path.startsWith("/") || path.startsWith("//") || path.contains("..")) {
                return error("That request is not part of the forum.");
            }
            connection = (HttpURLConnection) new URL("http://127.0.0.1:17331" + path).openConnection();
            connection.setConnectTimeout(4_000);
            connection.setReadTimeout(25_000);
            connection.setRequestMethod(verb);
            connection.setRequestProperty("X-Forumer-Token", token);
            connection.setRequestProperty("Accept", "application/json");
            if (verb.equals("POST")) {
                byte[] bytes = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(bytes);
                }
            }
            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            JSONObject result = new JSONObject();
            result.put("status", status);
            result.put("body", read(stream));
            return result.toString();
        } catch (Exception error) {
            return error(error.getMessage() == null ? "This phone could not reach logos.dev." : error.getMessage());
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String error(String message) {
        try {
            JSONObject body = new JSONObject();
            body.put("error", message);
            JSONObject result = new JSONObject();
            result.put("status", 503);
            result.put("body", body.toString());
            return result.toString();
        } catch (Exception ignored) {
            return "{\"status\":503,\"body\":\"{\\\"error\\\":\\\"This phone could not reach logos.dev.\\\"}\"}";
        }
    }

    private static String read(InputStream stream) throws Exception {
        if (stream == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int count;
        while ((count = stream.read(buffer)) > 0) out.write(buffer, 0, count);
        return out.toString(StandardCharsets.UTF_8);
    }
}
