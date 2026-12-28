package io.github.sshaizkhan.zplprinter.testcontainers;

import io.github.sshaizkhan.zplprinter.ZplPrinter;
import java.time.Duration;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.containers.wait.strategy.WaitAllStrategy;
import org.testcontainers.utility.DockerImageName;

/**
 * The emulator in a container of its own, on free ports of this machine. Needs Testcontainers, which this library does
 * not bring along.
 *
 * <p>Only the first printer of the container can be reached over TCP. Printers that are added later get a port that is
 * not mapped, so {@link ZplPrinter#create} is not useful here: start another container instead.
 */
public class ZplPrinterContainer extends GenericContainer<ZplPrinterContainer> {
    private static final int API_PORT = 4000;
    private static final int PRINTER_PORT = 9100;

    private String password;

    /** Such as {@code ghcr.io/sshaizkhan/zpl-printer-emulator:6.14.0}, or with a digest. Not a headless image. */
    public ZplPrinterContainer(String image) {
        this(DockerImageName.parse(image));
    }

    /** See {@link #ZplPrinterContainer(String)}. */
    public ZplPrinterContainer(DockerImageName image) {
        super(image);
        withExposedPorts(API_PORT, PRINTER_PORT);
        waitingFor(new WaitAllStrategy()
            .withStrategy(Wait.forHttp("/api/health").forPort(API_PORT))
            .withStrategy(Wait.forListeningPorts(PRINTER_PORT))
            .withStartupTimeout(Duration.ofMinutes(1))); // for both together
    }

    /** Protects the HTTP API. {@link #getPrinter} knows the password. */
    public ZplPrinterContainer withPassword(String password) {
        this.password = password;
        return withEnv("PASSWORD", password);
    }

    /** The address of the HTTP API and the web page, for programs outside of Docker. */
    public String getUrl() {
        return "http://" + getHost() + ":" + getMappedPort(API_PORT);
    }

    /** The TCP port to print to at {@link #getHost}, for programs outside of Docker. */
    public int getPrinterPort() {
        return getMappedPort(PRINTER_PORT);
    }

    /** The first printer of the container. Its {@link ZplPrinter#port} is the one inside of the container. */
    public ZplPrinter getPrinter() {
        return ZplPrinter.attach(getUrl(), password);
    }
}
