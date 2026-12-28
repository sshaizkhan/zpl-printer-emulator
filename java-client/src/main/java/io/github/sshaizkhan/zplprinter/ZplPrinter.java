package io.github.sshaizkhan.zplprinter;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import com.google.gson.ToNumberPolicy;
import com.google.gson.reflect.TypeToken;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * One printer of a running emulator. {@link #attach} uses a printer that is there already, and {@link #close} leaves
 * it alone. {@link #create} adds a printer, and {@link #close} removes it.
 */
public final class ZplPrinter implements AutoCloseable {
    static final Gson GSON = new GsonBuilder()
        .disableHtmlEscaping()
        .setObjectToNumberStrategy(ToNumberPolicy.LONG_OR_DOUBLE)
        .create();

    private static final Duration TIMEOUT = Duration.ofSeconds(30);
    private static final Duration WAIT = Duration.ofSeconds(10);
    private static final Duration REPLY_MARGIN = Duration.ofSeconds(10); // on top of a requested wait

    // Not the proxy of the system, which would get the requests to the emulator
    private static final HttpClient CLIENT = HttpClient.newBuilder()
        .version(HttpClient.Version.HTTP_1_1)
        .proxy(HttpClient.Builder.NO_PROXY)
        .build();

    private final String url;
    private final String password;
    private final String id;
    private boolean isOwn; // made by create(), and not removed yet

    private ZplPrinter(String url, String password, String id) {
        if (!url.matches("(?i)https?://.+")) {
            throw new IllegalArgumentException("The address must start with http:// or https://, not " + url);
        }
        this.url = url.replaceFirst("/+$", "");
        this.password = password;
        this.id = id;
    }

    /** The first printer of the emulator at this address, such as {@code http://localhost:4000}. */
    public static ZplPrinter attach(String url) {
        return attach(url, null);
    }

    /** The first printer of an emulator that has a password. */
    public static ZplPrinter attach(String url, String password) {
        return new ZplPrinter(url, password, null);
    }

    /** Adds a printer with its own port and labels, and starts it. */
    public static ZplPrinter create(String url, Settings settings) {
        return create(url, settings, null);
    }

    /** Adds a printer to an emulator that has a password, and starts it. */
    public static ZplPrinter create(String url, Settings settings, String password) {
        Object name = settings.values.get("name");
        JsonObject added = attach(url, password)
            .call("POST", "/api/printers", name == null ? Map.of() : Map.of("name", name), TIMEOUT)
            .getAsJsonObject().getAsJsonObject("printer");
        ZplPrinter printer = new ZplPrinter(url, password, added.get("id").getAsString());
        printer.isOwn = true;
        try {
            if (!settings.values.isEmpty()) printer.configure(settings);
            printer.start();
        } catch (RuntimeException | Error error) {
            try {
                printer.close();
            } catch (ZplPrinterException second) {
                error.addSuppressed(second);
            }
            throw error;
        }
        return printer;
    }

    /** Another printer of the same emulator, by its ID. {@link #close} leaves it alone. */
    public ZplPrinter printer(String id) {
        return new ZplPrinter(url, password, id);
    }

    /** The address of the emulator. */
    public String url() {
        return url;
    }

    /** The ID of the printer, or null for the first one. */
    public String id() {
        return id;
    }

    /** The TCP port to print to. It is the port inside of a container, if the emulator runs in one. */
    public int port() {
        return Integer.parseInt(String.valueOf(config().get("port")));
    }

    /** Waits up to 30 seconds until the emulator answers. */
    public ZplPrinter ready() {
        return ready(TIMEOUT);
    }

    /** Waits until the emulator answers, for example while it starts. */
    public ZplPrinter ready(Duration timeout) {
        long end = System.nanoTime() + timeout.toNanos();
        for (;;) {
            long left = Math.max(end - System.nanoTime(), TimeUnit.MILLISECONDS.toNanos(100));
            try {
                request("GET", "/config", null, Duration.ofNanos(left));
                return this;
            } catch (ZplPrinterException error) {
                // It answers, or never will
                if (error.status() != 0 || System.nanoTime() >= end || Thread.currentThread().isInterrupted()) throw error;
            }
            try {
                Thread.sleep(200);
            } catch (InterruptedException error) {
                throw interrupted(error);
            }
        }
    }

    /** Sends ZPL over HTTP. Returns what the printer replied, or an empty text. */
    public String print(String zpl) {
        return request("POST", "/print", zpl).getAsJsonObject().get("response").getAsString();
    }

    /** Finds mistakes in ZPL without printing it, in the order of the ZPL. */
    public List<Problem> check(String zpl) {
        JsonElement problems = request("POST", "/check", zpl).getAsJsonObject().get("problems");
        return List.of(GSON.fromJson(problems, Problem[].class));
    }

    /** Removes the printed labels. Labels held by a fault stay. */
    public void clear() {
        request("DELETE", "/labels", null);
    }

    /** The printed labels, oldest first. */
    public List<Label> labels() {
        return labels(LabelFilter.ANY);
    }

    /** The printed labels that match, oldest first. */
    public List<Label> labels(LabelFilter filter) {
        return read(request("GET", "/labels" + query(filter, Map.of()), null));
    }

    /** Waits up to 10 seconds until a label is printed, and returns the newest. */
    public Label waitForLabel() {
        return waitForLabel(LabelFilter.ANY);
    }

    /** Waits up to 10 seconds until a label matches, and returns the newest that does. */
    public Label waitForLabel(LabelFilter filter) {
        return waitForLabel(filter, WAIT);
    }

    /** Waits until a label matches, and returns the newest that does. timeout is at most 60 seconds. */
    public Label waitForLabel(LabelFilter filter, Duration timeout) {
        List<Label> labels = waitForLabels(1, filter, timeout);
        return labels.get(labels.size() - 1);
    }

    /** Waits up to 10 seconds until there are this many labels, and returns all, oldest first. */
    public List<Label> waitForLabels(int count) {
        return waitForLabels(count, LabelFilter.ANY);
    }

    /** Waits up to 10 seconds until this many labels match, and returns all that do, oldest first. */
    public List<Label> waitForLabels(int count, LabelFilter filter) {
        return waitForLabels(count, filter, WAIT);
    }

    /**
     * Waits until this many labels match, and returns all that do, oldest first. Labels that are already printed
     * count. If they do not come in time, the exception says why: the fault that holds them, what could not be
     * rendered, and what was printed instead.
     *
     * @param timeout at most 60 seconds
     */
    public List<Label> waitForLabels(int count, LabelFilter filter, Duration timeout) {
        String path = "/labels/wait" + query(filter, Map.of("count", count, "timeout", timeout.toMillis()));
        try {
            return read(request("GET", path, null, timeout.plus(REPLY_MARGIN)));
        } catch (ZplPrinterException error) {
            throw error.status() == 408 ? explain(error, filter) : error;
        }
    }

    /** How many labels a fault holds, and which one. */
    public Status status() {
        return GSON.fromJson(request("GET", "/status", null), Status.class);
    }

    /** Sets or clears a fault. Others stay as they are. */
    public void setFault(Fault fault, boolean on) {
        Settings settings = new Settings();
        fault.settings.forEach(name -> settings.with(name, on));
        configure(settings);
    }

    /** Answers and prints this much later what arrives over TCP, at most a minute. Zero is off. */
    public void setDelay(Duration delay) {
        configure(new Settings().with("tcpDelay", delay.toMillis()));
    }

    /** Resets each TCP connection after this many bytes. 0 is off. */
    public void setDropAfter(int bytes) {
        configure(new Settings().with("tcpDropAfter", bytes));
    }

    /** Clears every fault, also the delay and the limit of bytes. Labels that were held are printed. */
    public void clearFaults() {
        Settings settings = new Settings().with("tcpDelay", 0).with("tcpDropAfter", 0);
        for (Fault fault : Fault.values()) fault.settings.forEach(name -> settings.with(name, false));
        configure(settings);
    }

    /** The settings, by their names in the HTTP API. */
    public Map<String, Object> config() {
        return toMap(request("GET", "/config", null));
    }

    /** Changes settings. Returns all of them. */
    public Map<String, Object> configure(Settings settings) {
        return toMap(request("POST", "/config", settings.values).getAsJsonObject().get("configs"));
    }

    /** Accepts connections on the TCP port. */
    public void start() {
        request("POST", "/tcp/start", null);
    }

    /** Refuses connections, as if the printer were switched off. */
    public void stop() {
        request("POST", "/tcp/stop", null);
    }

    /** Removes the printer if it was made with {@link #create}. Does nothing for others, and the second time. */
    @Override
    public synchronized void close() {
        if (!isOwn) return;
        try {
            request("DELETE", "", null);
        } catch (ZplPrinterException error) {
            if (error.status() != 404) throw error; // it is gone already
        }
        isOwn = false;
    }

    @Override
    public String toString() {
        return "ZplPrinter[" + url + (id == null ? "" : ", " + id) + "]";
    }

    static byte[] fromDataUrl(String dataUrl) {
        return Base64.getDecoder().decode(dataUrl.substring(dataUrl.indexOf(',') + 1));
    }

    private static Map<String, Object> toMap(JsonElement object) {
        return GSON.fromJson(object, new TypeToken<Map<String, Object>>() {}.getType());
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static String query(LabelFilter filter, Map<String, Object> others) {
        Map<String, Object> parameters = new LinkedHashMap<>(others);
        if (filter.text() != null) parameters.put("text", filter.text());
        if (filter.barcode() != null) parameters.put("barcode", filter.barcode());
        List<String> parts = new ArrayList<>();
        parameters.forEach((name, value) -> parts.add(name + "=" + encode(value.toString())));
        return parts.isEmpty() ? "" : "?" + String.join("&", parts);
    }

    private List<Label> read(JsonElement answer) {
        List<Label> labels = new ArrayList<>();
        for (Label.Answer label : GSON.fromJson(answer, Label.Answer[].class)) labels.add(new Label(this, label));
        Collections.reverse(labels); // the API lists the newest first
        return List.copyOf(labels);
    }

    // Says why no label came, so that a failing test can be understood from its message
    private ZplPrinterException explain(ZplPrinterException error, LabelFilter filter) {
        Map<String, Object> details = error.details();
        List<String> lines = new ArrayList<>(List.of(error.getMessage()));
        List<String> wanted = new ArrayList<>();
        if (filter.text() != null) wanted.add("text " + GSON.toJson(filter.text()));
        if (filter.barcode() != null) wanted.add("barcode " + GSON.toJson(filter.barcode()));
        if (!wanted.isEmpty()) lines.add("Expected: " + String.join(" and ", wanted));
        if (!"".equals(details.get("reason"))) {
            lines.add("The printer does not print: " + details.get("reason") + ". Labels waiting: " + details.get("waiting"));
        }
        if (details.get("renderErrors") instanceof List<?> problems && !problems.isEmpty()) {
            lines.add("Not rendered: " + String.join("; ", problems.stream().map(String::valueOf).toList()));
        }
        List<Label> printed = List.of();
        try {
            printed = labels();
        } catch (ZplPrinterException second) {
            error.addSuppressed(second);
        }
        lines.add(printed.isEmpty() ? "Nothing was printed" : "Printed:");
        for (Label label : printed) {
            List<String> fields = label.fields().stream().map(field -> field.type() + " " + GSON.toJson(field.data())).toList();
            lines.add("- " + (fields.isEmpty() ? "no text or barcode" : String.join(", ", fields)));
        }
        ZplPrinterException explained = new ZplPrinterException(String.join("\n", lines), error.status(), details);
        for (Throwable second : error.getSuppressed()) explained.addSuppressed(second);
        return explained;
    }

    JsonElement request(String method, String path, Object body) {
        return request(method, path, body, TIMEOUT);
    }

    private JsonElement request(String method, String path, Object body, Duration timeout) {
        return call(method, (id == null ? "/api" : "/api/printers/" + encode(id)) + path, body, timeout);
    }

    // Text is sent as ZPL, bytes as an image, and anything else as JSON
    private JsonElement call(String method, String path, Object body, Duration timeout) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(url + path));
        if (body == null) {
            request.method(method, BodyPublishers.noBody());
        } else if (body instanceof byte[] image) {
            request.header("Content-Type", "image/png").method(method, BodyPublishers.ofByteArray(image));
        } else if (body instanceof String zpl) {
            request.header("Content-Type", "text/plain").method(method, BodyPublishers.ofString(zpl));
        } else {
            request.header("Content-Type", "application/json").method(method, BodyPublishers.ofString(GSON.toJson(body)));
        }
        if (password != null) { // unlike a bearer token, this can hold any character
            byte[] login = (":" + password).getBytes(StandardCharsets.UTF_8);
            request.header("Authorization", "Basic " + Base64.getEncoder().encodeToString(login));
        }

        HttpResponse<String> response = send(request.build(), timeout);
        int status = response.statusCode();
        JsonElement answer = parse(response.body());
        if (answer == null) {
            throw new ZplPrinterException(url + " is not a ZPL printer emulator, or an old version (" + method + " " + path
                + " returned " + status + ")", status, Map.of());
        }
        if (status < 400) return answer;
        Map<String, Object> details = answer.isJsonObject() ? toMap(answer) : Map.of();
        if (status == 401) {
            String problem = password == null ? "needs a password" : "refuses the password";
            throw new ZplPrinterException("The ZPL printer emulator at " + url + " " + problem, status, details);
        }
        Object reason = details.getOrDefault("error", method + " " + path + " returned " + status);
        throw new ZplPrinterException(reason.toString(), status, details);
    }

    // The timeout of HttpRequest does not include the body of the answer
    private HttpResponse<String> send(HttpRequest request, Duration timeout) {
        CompletableFuture<HttpResponse<String>> answer = CLIENT.sendAsync(request, BodyHandlers.ofString());
        try {
            return answer.get(timeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException error) {
            answer.cancel(true);
            throw unreachable("no answer after " + timeout.toMillis() + " ms", error);
        } catch (InterruptedException error) {
            answer.cancel(true);
            throw interrupted(error);
        } catch (ExecutionException error) {
            throw unreachable(error.getCause().toString(), error.getCause());
        }
    }

    private ZplPrinterException unreachable(String reason, Throwable cause) {
        return new ZplPrinterException("Cannot reach the ZPL printer emulator at " + url + ": " + reason, cause);
    }

    private static ZplPrinterException interrupted(InterruptedException error) {
        Thread.currentThread().interrupt();
        return new ZplPrinterException("Interrupted while waiting for the ZPL printer emulator", error);
    }

    // Null if it is not JSON. The parser also takes a single word for a text.
    private static JsonElement parse(String body) {
        try {
            JsonElement answer = JsonParser.parseString(body);
            return answer.isJsonObject() || answer.isJsonArray() ? answer : null;
        } catch (JsonParseException error) {
            return null;
        }
    }
}
