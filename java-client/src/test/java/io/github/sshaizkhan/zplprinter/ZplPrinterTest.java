package io.github.sshaizkhan.zplprinter;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import io.github.sshaizkhan.zplprinter.Settings.Unit;
import java.io.IOException;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.SocketException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

/** Runs the client against the real server. */
class ZplPrinterTest {
    private static final String PASSWORD = "pässword: 1 €";
    private static final Duration SHORT = Duration.ofMillis(50);

    private static Emulator emulator;
    private static ZplPrinter printer;

    @BeforeAll
    static void start() throws IOException {
        emulator = new Emulator("");
        printer = ZplPrinter.attach(emulator.url + "/").ready();
        printer.configure(small());
        printer.start();
    }

    @AfterAll
    static void stop() throws Exception {
        if (emulator != null) emulator.close();
    }

    @BeforeEach
    void reset() {
        printer.clearFaults();
        printer.clear();
    }

    private static Settings small() throws IOException {
        return new Settings().size(2, 1, Unit.INCHES).port(Emulator.freePort()).keepTcpSocket(false).with("host", "127.0.0.1");
    }

    private static String order(int number) {
        return "^XA^FO20,20^A0N,40,40^FDOrder %d^FS^FO20,80^BCN,60,N^FD%d^FS^XZ".formatted(number, number);
    }

    private static ZplPrinterException fails(Runnable action) {
        return assertThrows(ZplPrinterException.class, action::run);
    }

    private static void assertContains(String part, String text) {
        assertTrue(text.contains(part), text);
    }

    @Test
    void labelsSentOverTcpCanBeAwaitedAndRead() throws IOException {
        Emulator.send(printer.port(), order(1) + order(2));
        List<Label> labels = printer.waitForLabels(2, LabelFilter.text("Order"));
        assertEquals(List.of(List.of("Order 1"), List.of("Order 2")), labels.stream().map(Label::texts).toList());

        Label label = printer.waitForLabel(LabelFilter.text("Order"));
        assertEquals(List.of("2"), label.barcodes());
        assertEquals(List.of(new Field("text", "Order 2", 20, 20), new Field("code128", "2", 20, 80)), label.fields());
        assertEquals(order(2), label.zpl());
        assertEquals(List.of(2.0, 1.0), List.of(label.width(), label.height()));
        assertEquals(406, ByteBuffer.wrap(label.png()).getInt(16));
        assertFalse(label.timestamp().isBefore(labels.get(0).timestamp()));
        assertEquals(List.of(labels.get(0).id()),
            printer.labels(LabelFilter.text("Order").andBarcode("1")).stream().map(Label::id).toList());
    }

    @Test
    void aTimeoutSaysWhatWasExpectedAndWhatWasPrinted() {
        printer.print(order(7) + "^XA^FO1,1^FDx^FS");
        ZplPrinterException error =
            fails(() -> printer.waitForLabel(LabelFilter.text("Order").andBarcode("8"), SHORT));
        assertEquals(408, error.status());
        assertEquals(1L, error.details().get("printed"));
        assertEquals("""
            0 of 1 matching labels after 50 ms
            Expected: text "Order" and barcode "8"
            Not rendered: A label without ^XZ at its end is not printed
            Printed:
            - text "Order 7", code128 "7\"""", error.getMessage());
    }

    @Test
    void aTimeoutSaysWhichFaultHoldsTheCopies() {
        printer.setFault(Fault.PAPER_OUT, true);
        printer.print(order(1).replace("^XZ", "^PQ3^XZ"));
        assertEquals(new Status(3, List.of("zplPaperOut", "hqesMediaOut"), "paper out"), printer.status());
        assertContains("The printer does not print: paper out. Labels waiting: 3\nNothing was printed",
            fails(() -> printer.waitForLabel(LabelFilter.ANY, SHORT)).getMessage());
        printer.setFault(Fault.PAPER_OUT, false);
        assertEquals(3, printer.waitForLabels(3).size());
    }

    @ParameterizedTest
    @EnumSource(mode = EnumSource.Mode.EXCLUDE, names = "NO_REPLY")
    void everyFaultHoldsLabels(Fault fault) {
        printer.setFault(fault, true);
        assertFalse(printer.status().reason().isEmpty());
        printer.setFault(fault, false);
        assertEquals("", printer.status().reason());
    }

    @Test
    void aBadConnectionOnlyAffectsTcp() throws IOException {
        printer.setFault(Fault.NO_REPLY, true);
        printer.setDelay(Duration.ofMillis(1));
        printer.setDropAfter(10);
        Map<String, Object> config = printer.config();
        assertEquals(List.of(true, 1L, 10L),
            List.of(config.get("tcpNoReply"), config.get("tcpDelay"), config.get("tcpDropAfter")));
        assertTrue(printer.print("~HS").startsWith("\u0002030,"));
        assertThrows(SocketException.class, () -> Emulator.send(printer.port(), order(1)));
        assertContains("tcpDelay must be a whole number", fails(() -> printer.setDelay(Duration.ofMillis(-1))).getMessage());

        printer.clearFaults();
        assertTrue(Emulator.send(printer.port(), "~HS").startsWith("\u0002030,"));
    }

    @Test
    void aLabelIsCheckedAgainstAReferenceImage(@TempDir Path folder) throws IOException {
        Path file = folder.resolve("references").resolve("order.png");
        Path actual = file.resolveSibling("order.actual.png");
        Path diff = file.resolveSibling("order.diff.png");
        printer.print(order(1) + order(2));
        Label one = printer.labels().get(0);
        Label two = printer.labels().get(1);

        assertContains("There is no reference image", fails(() -> one.matchReference(file, 0, false, true)).getMessage());
        one.matchReference(file, 0, false, false);
        assertArrayEquals(one.png(), Files.readAllBytes(file));
        one.matchReference(file, 0, false, true);

        String message = fails(() -> two.matchReference(file, 0, false, true)).getMessage();
        assertTrue(message.matches(".* \\d+ pixels \\(\\d+\\.\\d{3}%\\) differ, see .*order\\.diff\\.png"), message);
        assertArrayEquals(two.png(), Files.readAllBytes(actual));
        assertTrue(Files.exists(diff));
        two.matchReference(file, 50, false, true);
        assertFalse(Files.exists(actual) || Files.exists(diff));

        two.matchReference(file, 0, true, true);
        assertTrue(two.compare(Files.readAllBytes(file)).match());

        printer.configure(new Settings().size(3, 1, Unit.INCHES));
        try {
            printer.print(order(2));
            Label wide = printer.waitForLabel();
            assertEquals(new Comparison(false, "609x203", "406x203", null, null, null), wide.compare(two.png()));
            assertContains("it is 609x203 pixels instead of 406x203",
                fails(() -> wide.matchReference(file, 0, false, true)).getMessage());
        } finally {
            printer.configure(new Settings().size(2, 1, Unit.INCHES));
        }
    }

    @Test
    void aPrinterOfItsOwnIsRemovedAndASharedOneIsNot() throws IOException {
        ZplPrinter own = ZplPrinter.create(emulator.url, small().name("Own").density(12));
        try (own) {
            own.setFault(Fault.PAUSED, true);
            printer.print(order(1));
            assertEquals(List.of(), own.labels());
            assertEquals(1, printer.labels().size());
            assertEquals("Own", own.config().get("name"));
            own.clearFaults();
            own.print(order(2));
            assertEquals(600, ByteBuffer.wrap(own.waitForLabel().png()).getInt(16));

            try (ZplPrinter same = printer.printer(own.id()); ZplPrinter first = ZplPrinter.attach(emulator.url)) {
                assertEquals(1, same.labels().size());
                assertEquals(1, first.labels().size());
            }
            assertEquals(1, own.labels().size());

            int port = own.port();
            own.stop();
            assertThrows(ConnectException.class, () -> Emulator.send(port, "~HS"));
        }
        ZplPrinterException error = fails(own::labels);
        assertEquals(404, error.status());
        assertEquals("Printer not found", error.getMessage());
        own.close();
        assertEquals(1, printer.labels().size());
    }

    @Test
    void aPrinterThatCannotStartIsNotLeftBehind() throws IOException {
        Settings taken = small().name("Left behind").port(printer.port());
        assertContains("EADDRINUSE", fails(() -> ZplPrinter.create(emulator.url, taken)).getMessage());

        Settings wrong = small().name("Left behind").port(-1);
        assertEquals(400, fails(() -> ZplPrinter.create(emulator.url, wrong)).status());

        try (var printers = URI.create(emulator.url + "/api/printers").toURL().openStream()) {
            assertFalse(new String(printers.readAllBytes(), StandardCharsets.UTF_8).contains("Left behind"));
        }
    }

    @Test
    void anEmulatorThatIsNotThereIsReportedByItsAddress() throws IOException {
        String nowhere = "http://127.0.0.1:" + Emulator.freePort();
        assertContains("Cannot reach the ZPL printer emulator at " + nowhere,
            fails(() -> ZplPrinter.attach(nowhere).ready(Duration.ZERO)).getMessage());
        assertThrows(IllegalArgumentException.class, () -> ZplPrinter.attach("localhost:4000"));
    }

    @Test
    void anEmulatorThatDoesNotAnswerIsReported() throws IOException {
        try (ServerSocket silent = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))) {
            ZplPrinter other = ZplPrinter.attach("http://127.0.0.1:" + silent.getLocalPort());
            long start = System.nanoTime();
            assertContains("no answer after", fails(() -> other.ready(SHORT)).getMessage());
            assertTrue(System.nanoTime() - start < 3_000_000_000L); // not the usual limit of a request
        }
    }

    @Test
    void waitingCanBeInterrupted() {
        Thread.currentThread().interrupt();
        assertContains("Interrupted", fails(() -> printer.waitForLabel()).getMessage());
        assertTrue(Thread.interrupted());
    }

    @Test
    void anotherServerThanTheEmulatorIsReported() throws IOException {
        for (String page : List.of("<h1>Bad gateway</h1>", "Gateway", "")) {
            HttpServer other = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            other.createContext("/", exchange -> {
                exchange.sendResponseHeaders(502, page.isEmpty() ? -1 : page.length());
                exchange.getResponseBody().write(page.getBytes());
                exchange.close();
            });
            other.start();
            try {
                ZplPrinterException error =
                    fails(() -> ZplPrinter.attach("http://127.0.0.1:" + other.getAddress().getPort()).labels());
                assertContains("is not a ZPL printer emulator", error.getMessage());
                assertEquals(502, error.status());
            } finally {
                other.stop(0);
            }
        }
    }

    @Test
    void waitingOnlyExplainsATimeout() {
        ZplPrinterException error = fails(() -> printer.waitForLabels(0));
        assertEquals(400, error.status());
        assertContains("count must be a whole number", error.getMessage());
    }

    @Test
    void zplCanBeCheckedWithoutPrintingIt() {
        assertEquals(List.of(), printer.check(order(1)));
        Problem problem = printer.check("^XA^FO900,20^FDx^FS^XZ").get(0);
        assertEquals(List.of("warning", "^FD", 1), List.of(problem.severity(), problem.command(), problem.line()));
        assertEquals(List.of(), printer.labels());
    }

    @Test
    void textWithAccentsAndSpacesIsFound() {
        printer.print("^XA^CI28^FO9,9^FDCrème + 5 €^FS^XZ");
        assertEquals(List.of("Crème + 5 €"), printer.waitForLabel(LabelFilter.text("Crème + 5 €")).texts());
    }

    @Test
    void anEmulatorWithAPasswordOnlyAnswersAClientThatHasIt() throws Exception {
        try (Emulator locked = new Emulator(PASSWORD)) {
            ZplPrinter.attach(locked.url, PASSWORD).ready();
            try (ZplPrinter own = ZplPrinter.create(locked.url, small(), PASSWORD)) {
                assertTrue(own.print("~HS").startsWith("\u0002030,"));
                assertFalse(own.toString().contains(PASSWORD));
            }
            ZplPrinterException error = fails(() -> ZplPrinter.attach(locked.url, "wrong").ready());
            assertEquals(401, error.status());
            assertContains("refuses the password", error.getMessage());
            assertContains("needs a password", fails(() -> ZplPrinter.attach(locked.url).ready()).getMessage());
        }
    }
}
