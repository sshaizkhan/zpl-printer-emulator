package com.example.pallets;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** The parts of the emulator's HTTP API that the tests need. Each has a printer of its own. */
final class Emulator implements AutoCloseable {
    record Field(String type, String data) {}

    record Label(String id, String zpl, String image, List<Field> fields) {
        List<String> texts() {
            return fields.stream().filter(field -> field.type().equals("text")).map(Field::data).toList();
        }

        List<String> barcodes() {
            return fields.stream().filter(field -> !field.type().equals("text")).map(Field::data).toList();
        }
    }

    private static final String API = "http://localhost:4000/api/printers";
    private static final Gson GSON = new Gson();

    private final HttpClient client = HttpClient.newHttpClient();
    private final String url;
    final int port;

    Emulator(String name, Map<String, Object> settings) {
        JsonObject printer = call("POST", API, Map.of("name", name)).getAsJsonObject().getAsJsonObject("printer");
        url = API + "/" + printer.get("id").getAsString();
        port = printer.get("port").getAsInt();
        configure(settings);
        start();
    }

    @Override
    public void close() {
        call("DELETE", url, null);
    }

    void configure(Map<String, Object> settings) {
        call("POST", url + "/config", settings);
    }

    void setPaperOut(boolean paperOut) {
        configure(Map.of("zplPaperOut", paperOut));
    }

    void start() {
        call("POST", url + "/tcp/start", null);
    }

    void stop() {
        call("POST", url + "/tcp/stop", null);
    }

    void clear() {
        call("DELETE", url + "/labels", null);
    }

    /** The printed labels, oldest first. */
    List<Label> labels() {
        return read(call("GET", url + "/labels", null));
    }

    /** Waits up to 10 seconds. */
    List<Label> waitForLabels(int count) {
        return read(call("GET", url + "/labels/wait?count=" + count, null));
    }

    /** What is wrong with the ZPL, such as a text that is cut off. */
    JsonArray check(String zpl) {
        return call("POST", url + "/check", zpl).getAsJsonObject().getAsJsonArray("problems");
    }

    /** Compares with a reference image, or replaces it if UPDATE_LABELS is set. */
    void assertLooksLike(Label label, Path file) throws IOException {
        byte[] image = decode(label.image());
        if (System.getenv("UPDATE_LABELS") != null) {
            Files.write(file, image);
            return;
        }
        JsonObject result = call("POST", url + "/labels/" + label.id() + "/compare", Files.readAllBytes(file))
            .getAsJsonObject();
        if (result.get("match").getAsBoolean()) return;
        Files.write(Path.of(file.toString().replace(".png", ".actual.png")), image);
        if (!result.get("diff").isJsonNull()) {
            Files.write(Path.of(file.toString().replace(".png", ".diff.png")), decode(result.get("diff").getAsString()));
        }
        throw new AssertionError("The label does not look like " + file);
    }

    private static List<Label> read(JsonElement labels) {
        List<Label> list = new ArrayList<>(List.of(GSON.fromJson(labels, Label[].class)));
        Collections.reverse(list);
        return list;
    }

    private static byte[] decode(String dataUrl) {
        return Base64.getDecoder().decode(dataUrl.substring(dataUrl.indexOf(',') + 1));
    }

    // Text is sent as ZPL, bytes as an image, and anything else as JSON
    private JsonElement call(String method, String address, Object body) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(address));
        if (body == null) {
            request.method(method, BodyPublishers.noBody());
        } else if (body instanceof byte[] image) {
            request.header("Content-Type", "image/png").method(method, BodyPublishers.ofByteArray(image));
        } else if (body instanceof String zpl) {
            request.header("Content-Type", "text/plain").method(method, BodyPublishers.ofString(zpl));
        } else {
            request.header("Content-Type", "application/json")
                .method(method, BodyPublishers.ofString(GSON.toJson(body)));
        }
        try {
            var response = client.send(request.build(), BodyHandlers.ofString());
            if (response.statusCode() >= 400) {
                throw new AssertionError(method + " " + address + ": " + response.body());
            }
            return JsonParser.parseString(response.body());
        } catch (IOException error) {
            throw new AssertionError("The emulator does not run at localhost:4000", error);
        } catch (InterruptedException error) {
            throw new AssertionError(error);
        }
    }
}
