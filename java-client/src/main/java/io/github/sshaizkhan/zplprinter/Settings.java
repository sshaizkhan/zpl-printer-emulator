package io.github.sshaizkhan.zplprinter;

import java.util.LinkedHashMap;
import java.util.Map;

/** Settings of a printer to change. Those that are not named stay as they are. */
public final class Settings {
    /** Unit of the label size. */
    public enum Unit {
        INCHES("1"),
        CENTIMETERS("2"),
        MILLIMETERS("3"),
        /** 96 for each inch. */
        PIXELS("4");

        private final String value;

        Unit(String value) {
            this.value = value;
        }
    }

    final Map<String, Object> values = new LinkedHashMap<>();

    public Settings name(String name) {
        return with("name", name);
    }

    /** Size of the labels. */
    public Settings size(double width, double height, Unit unit) {
        return with("width", width).with("height", height).with("unit", unit.value);
    }

    /** Dots per mm: 6, 8, 12 or 24. */
    public Settings density(int dotsPerMm) {
        return with("density", String.valueOf(dotsPerMm));
    }

    /** Whether {@code ^PW} and {@code ^LL} in the ZPL replace the size. */
    public Settings sizeFromZpl(boolean on) {
        return with("sizeFromZpl", on);
    }

    /** The TCP port. */
    public Settings port(int port) {
        return with("port", port);
    }

    /** Whether a connection stays open after a label. */
    public Settings keepTcpSocket(boolean on) {
        return with("keepTcpSocket", on);
    }

    /**
     * Any other setting, by its name in the
     * <a href="https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#settings">HTTP API</a>.
     */
    public Settings with(String name, Object value) {
        values.put(name, value);
        return this;
    }
}
