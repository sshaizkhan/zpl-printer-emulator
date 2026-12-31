# zpl-printer-client

Test what your application prints on Zebra printers. This is the Java client for [ZPL Printer Emulator](https://github.com/sshaizkhan/zpl-printer-emulator), which has to be running, or is [started in a container](#testcontainers). It needs Java 17 or later and version 6.6 or later of the emulator. Its only dependency is Gson.

It is not on Maven Central yet. Install it from a copy of the emulator's repository:

```bash
mvn install -DskipTests -f java-client
```

```xml
<dependency>
  <groupId>io.github.sshaizkhan</groupId>
  <artifactId>zpl-printer-client</artifactId>
  <version>6.17.3</version>
  <scope>test</scope>
</dependency>
```

## Example

It works with any test framework. This is [JUnit](https://junit.org):

```java
import io.github.sshaizkhan.zplprinter.*;

class OrderLabelTest {
    static final String EMULATOR = "http://localhost:4000";
    static ZplPrinter printer;

    @BeforeAll
    static void start() {
        ZplPrinter.attach(EMULATOR).ready(); // waits until the emulator has started
        printer = ZplPrinter.create(EMULATOR, new Settings().size(4, 6, Settings.Unit.INCHES));
    }

    @AfterAll
    static void remove() {
        if (printer != null) printer.close();
    }

    @BeforeEach
    void reset() {
        printer.clearFaults();
        printer.clear();
    }

    @Test
    void anOrderLabelHasItsNumberAndBarcode() {
        Orders.print(42, "localhost", printer.port());

        Label label = printer.waitForLabel(LabelFilter.barcode("00000042"));
        assertTrue(label.texts().contains("Order 42"));
        label.matchReference(Path.of("src/test/labels/order.png"));
    }

    @Test
    void theLabelIsPrintedAfterPaperIsRefilled() {
        printer.setFault(Fault.PAPER_OUT, true);
        Orders.print(43, "localhost", printer.port());

        printer.setFault(Fault.PAPER_OUT, false);
        printer.waitForLabel(LabelFilter.text("Order 43"));
    }
}
```

If no label arrives, the exception tells why:

```text
0 of 1 matching labels after 10000 ms
Expected: barcode "00000042"
Printed:
- text "Order 42", code128 "42"
```

It also names the fault that holds labels, how many wait, and what could not be rendered.

## Your own printer, or a shared one

- `ZplPrinter.create(url, settings)` adds a printer with its own TCP port and labels, so tests that run in parallel do not see each other's labels. `close()` removes it. If it cannot be set up or started, it is removed at once. If the emulator runs in Docker without host networking, publish the ports of these printers too. They count up from 9100.
- `ZplPrinter.attach(url)` uses the first printer of the emulator, and `attach(url).printer(id)` another one. `close()` leaves both alone.

Both work in a `try` statement:

```java
try (ZplPrinter printer = ZplPrinter.create(url, new Settings().size(50, 30, Settings.Unit.MILLIMETERS).density(12))) {
    printer.print("^XA^FO20,20^A0N,40^FDHello^FS^XZ");
}
```

## Testcontainers

`ZplPrinterContainer` starts an emulator for your tests on free ports, and [Testcontainers](https://java.testcontainers.org) removes it afterwards. Add `org.testcontainers:testcontainers` to your project too, version 2.0.5 or later, because the client does not bring it along.

```java
import io.github.sshaizkhan.zplprinter.testcontainers.ZplPrinterContainer;

try (var container = new ZplPrinterContainer("ghcr.io/sshaizkhan/zpl-printer-emulator:6.14.0").withEnv("WIDTH", "4")) {
    container.start(); // until the API answers and the printer accepts connections
    Orders.print(42, container.getHost(), container.getPrinterPort());

    Label label = container.getPrinter().waitForLabel(LabelFilter.barcode("00000042"));
}
```

- **Image:** use a complete version or a digest if your tests compare images, because an update can change how labels are rendered. The headless images do not work, they have no API.
- **Settings:** set up the printer with the [variables of the image](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/docker.md#environment-variables), or with `getPrinter().configure(...)`. `withPassword(...)` protects the API.
- **Addresses:** `getHost()`, `getPrinterPort()` and `getUrl()` are for programs on your machine. An application in another container of the same Docker network prints to the alias that you set with `withNetworkAliases(...)`, port 9100. The `port()` of the printer is this one too.
- **One printer per container:** only the first printer can be reached over TCP. The ports of printers that are added with `ZplPrinter.create()` are not mapped, so start another container instead.
- **Problems:** a container that is not ready after a minute is removed, and Testcontainers logs its output. Change the time with `withStartupTimeout(...)`.

## Check the ZPL

`check(zpl)` finds mistakes that a printer ignores, such as fields that are cut off or barcodes that a scanner cannot read. This also works without printing:

```java
assertEquals(List.of(), printer.check(Orders.createLabel(42)));
```

The `texts()`, `barcodes()` and `fields()` of a label are what its ZPL contains, not what a scanner reads from the image. A check digit that the printer adds is missing.

## Bad connections

These faults only affect the TCP port, not `print()`. `clearFaults()` clears them too:

- `setDelay(Duration.ofSeconds(2))` answers and prints 2 seconds late.
- `setFault(Fault.NO_REPLY, true)` prints, but never answers.
- `setDropAfter(500)` resets each connection after 500 bytes. Only labels that are complete by then are printed.
- `stop()` refuses connections.

## Reference images

`matchReference(file)` saves the label as `file` the first time, so look at the image before you commit it. Later runs fail if the label looks different, and save `*.actual.png` and `*.diff.png` next to the reference. Add both patterns to `.gitignore`.

- To accept a new look, run the tests with `UPDATE_LABELS=1`.
- To allow small differences, use `matchReference(file, 0.1)`, with a percentage of the pixels.
- When the environment variable `CI` is set, a missing reference is an error.

## Password

If the emulator has a password, pass it along as the last parameter of `ZplPrinter.attach()` or `ZplPrinter.create()`:

```java
ZplPrinter printer = ZplPrinter.attach("http://localhost:4000", System.getenv("PRINTER_PASSWORD"));
```

## Methods

| Method | Description |
|---|---|
| `ready()`, `ready(timeout)` | Wait until the emulator answers, 30 seconds by default |
| `print(zpl)` | Send ZPL over HTTP and return the printer's reply, for example to `~HS` |
| `check(zpl)` | List the [mistakes](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#check-zpl) in ZPL without printing it |
| `clear()` | Remove the printed labels |
| `labels()`, `labels(filter)` | List the printed labels, oldest first |
| `waitForLabel(filter, timeout)` | Wait for a label and return it. Without a timeout, it waits up to 10 seconds, and without a filter for any label |
| `waitForLabels(count, filter, timeout)` | Wait for several labels |
| `setFault(fault, on)`, `clearFaults()` | Simulate a `Fault`, such as `PAUSED`, `PAPER_OUT`, `HEAD_OPEN` or `RIBBON_OUT` |
| `setDelay(delay)`, `setDropAfter(bytes)` | Simulate a [bad connection](#bad-connections) |
| `status()` | See how many labels a fault holds |
| `port()` | The TCP port to print to |
| `config()`, `configure(settings)` | Read or change the [settings](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#settings). `new Settings().with(name, value)` sets those without a method |
| `start()`, `stop()` | Switch the TCP port on or off |
| `close()` | Remove the printer, if it was made with `create()` |

A label has `texts()`, `barcodes()`, `fields()`, `zpl()`, `png()`, `width()`, `height()`, `timestamp()` and `id()`, and the methods `matchReference(file)` and `compare(png)`. Failures are thrown as `ZplPrinterException`. Every request ends after 30 seconds at the latest, and waiting for labels 10 seconds after its timeout.
