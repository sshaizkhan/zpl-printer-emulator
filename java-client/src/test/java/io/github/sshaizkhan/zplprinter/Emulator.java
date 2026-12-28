package io.github.sshaizkhan.zplprinter;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.Map;

/** The server of this repository on a free port, with labels rendered offline. */
final class Emulator implements AutoCloseable {
    private final Path folder;
    private final Process server;
    final String url;

    Emulator(String password) throws IOException {
        folder = Files.createTempDirectory("zpl-client-");
        int port = freePort();
        // Java cannot give every character to a process, which depends on the system
        String script = "process.env.PASSWORD = decodeURIComponent(process.env.PASSWORD); require('../web/server')";
        ProcessBuilder builder = new ProcessBuilder("node", "-e", script)
            .redirectOutput(ProcessBuilder.Redirect.DISCARD)
            .redirectError(ProcessBuilder.Redirect.INHERIT);
        builder.environment().putAll(Map.of(
            "PORT", String.valueOf(port), "CONFIG_DIR", folder.toString(), "LABELARY_URL", "",
            "PASSWORD", URLEncoder.encode(password, StandardCharsets.UTF_8).replace("+", "%20")));
        server = builder.start();
        url = "http://127.0.0.1:" + port;
    }

    @Override
    public void close() throws Exception {
        server.destroyForcibly().waitFor();
        try (var files = Files.walk(folder)) {
            for (Path file : files.sorted(Comparator.reverseOrder()).toList()) Files.delete(file);
        }
    }

    static int freePort() throws IOException {
        try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            return server.getLocalPort();
        }
    }

    /** Returns the reply. The printer closes the connection when it has handled the job. */
    static String send(int port, String zpl) throws IOException {
        try (Socket socket = new Socket("127.0.0.1", port)) {
            socket.setSoTimeout(10000);
            socket.getOutputStream().write(zpl.getBytes(StandardCharsets.UTF_8));
            return new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
