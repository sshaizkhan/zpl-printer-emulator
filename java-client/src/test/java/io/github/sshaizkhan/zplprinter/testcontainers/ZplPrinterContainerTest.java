package io.github.sshaizkhan.zplprinter.testcontainers;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.github.sshaizkhan.zplprinter.Fault;
import io.github.sshaizkhan.zplprinter.Label;
import io.github.sshaizkhan.zplprinter.LabelFilter;
import io.github.sshaizkhan.zplprinter.Status;
import io.github.sshaizkhan.zplprinter.ZplPrinter;
import java.io.IOException;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.ContainerLaunchException;
import org.testcontainers.lifecycle.Startables;

/** Needs Docker, and the web image to test. */
@EnabledIfEnvironmentVariable(named = "ZPL_PRINTER_IMAGE", matches = ".+")
class ZplPrinterContainerTest {
    private static final String IMAGE = System.getenv("ZPL_PRINTER_IMAGE");

    private static void print(ZplPrinterContainer container, String order) throws IOException {
        try (Socket socket = new Socket(container.getHost(), container.getPrinterPort())) {
            String zpl = "^XA^FO50,50^A0N,60,60^FDShip to: Alex^FS^FO50,150^BCN,100^FD" + order + "^FS^XZ";
            socket.getOutputStream().write(zpl.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static List<String> barcodes(ZplPrinter printer) {
        return printer.labels().stream().map(Label::barcodes).flatMap(List::stream).toList();
    }

    @Test
    void twoContainersDoNotShareLabelsOrFaults() throws IOException {
        try (ZplPrinterContainer one = new ZplPrinterContainer(IMAGE);
            ZplPrinterContainer two = new ZplPrinterContainer(IMAGE).withPassword("secret")) {
            Startables.deepStart(Stream.of(one, two)).join();
            ZplPrinter first = one.getPrinter();
            ZplPrinter second = two.getPrinter();

            print(one, "1001");
            print(two, "2002");
            first.waitForLabel(LabelFilter.barcode("1001"));
            second.waitForLabel(LabelFilter.barcode("2002"));
            assertEquals(List.of("1001"), barcodes(first));
            assertEquals(List.of("2002"), barcodes(second));

            first.setFault(Fault.PAPER_OUT, true);
            print(two, "2003");
            second.waitForLabel(LabelFilter.barcode("2003"));
            first.print("^XA^FO50,50^BCN,100^FD1002^FS^XZ");
            assertEquals(new Status(1, List.of("zplPaperOut", "hqesMediaOut"), "paper out"), first.status());
            assertEquals(List.of("1001"), barcodes(first));
        }
    }

    @Test
    void aContainerThatDoesNotGetReadyIsRemoved() {
        ZplPrinterContainer container = new ZplPrinterContainer(IMAGE)
            .withLabel("zpl-printer-test", "unready")
            .withEnv("IS_ON", "false") // the API answers, but nothing listens on the TCP port
            .withStartupTimeout(Duration.ofSeconds(5));
        assertThrows(ContainerLaunchException.class, container::start);
        assertEquals(List.of(), DockerClientFactory.lazyClient().listContainersCmd()
            .withShowAll(true)
            .withLabelFilter(List.of("zpl-printer-test=unready"))
            .exec());
    }
}
