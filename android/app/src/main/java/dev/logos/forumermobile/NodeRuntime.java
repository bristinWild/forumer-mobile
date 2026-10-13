package dev.logos.forumermobile;

import java.security.SecureRandom;

public final class NodeRuntime {
    static {
        System.loadLibrary("native-lib");
        System.loadLibrary("node");
    }

    private static boolean started;
    private static String token;

    private NodeRuntime() {}

    public static synchronized String start(String projectDir) {
        if (!started) {
            byte[] bytes = new byte[32];
            new SecureRandom().nextBytes(bytes);
            StringBuilder hex = new StringBuilder(bytes.length * 2);
            for (byte value : bytes) {
                hex.append(String.format("%02x", value & 0xff));
            }
            token = hex.toString();
            String accessToken = token;
            started = true;
            Thread thread = new Thread(() -> startNodeWithArguments(new String[]{
                    "node",
                    projectDir + "/main.js",
                    accessToken
            }), "forumer-node");
            thread.start();
        }
        return token;
    }

    private static native int startNodeWithArguments(String[] arguments);
}
