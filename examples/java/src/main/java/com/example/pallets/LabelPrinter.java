package com.example.pallets;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Sends labels to a Zebra printer in the network. */
final class LabelPrinter {
    private static final int TIMEOUT_MS = 5000;

    private final String host;
    private final int port;

    LabelPrinter(String host, int port) {
        this.host = host;
        this.port = port;
    }

    /** Prints all labels, or none if the printer is not ready. */
    void print(List<String> labels) throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), TIMEOUT_MS);
            socket.setSoTimeout(TIMEOUT_MS);
            socket.getOutputStream().write("~HS".getBytes(StandardCharsets.US_ASCII));
            List<String> problems = findProblems(readStatus(socket.getInputStream()));
            if (!problems.isEmpty()) throw new IOException("The printer is not ready: " + String.join(", ", problems));
            socket.getOutputStream().write(String.join("", labels).getBytes(StandardCharsets.UTF_8));
        }
    }

    // The reply to ~HS has three lines, each between STX and ETX
    private static List<String[]> readStatus(InputStream input) throws IOException {
        List<String[]> lines = new ArrayList<>();
        StringBuilder line = new StringBuilder();
        while (lines.size() < 3) {
            int character = input.read();
            if (character < 0) throw new IOException("The printer closed the connection");
            if (character == 2) line.setLength(0);
            else if (character == 3) lines.add(line.toString().split(","));
            else line.append((char) character);
        }
        return lines;
    }

    private static List<String> findProblems(List<String[]> status) {
        List<String> problems = new ArrayList<>();
        if (status.get(0)[1].equals("1")) problems.add("no paper");
        if (status.get(0)[2].equals("1")) problems.add("paused");
        if (status.get(1)[2].equals("1")) problems.add("head open");
        if (status.get(1)[3].equals("1")) problems.add("no ribbon");
        return problems;
    }
}
