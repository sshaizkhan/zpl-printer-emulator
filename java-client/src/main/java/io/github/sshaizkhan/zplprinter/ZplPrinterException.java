package io.github.sshaizkhan.zplprinter;

import java.util.Map;

/** The emulator cannot be reached or refused a request, no label arrived, or a label looks different. */
public class ZplPrinterException extends RuntimeException {
    private static final long serialVersionUID = 1;

    private final int status;
    private final transient Map<String, Object> details;

    ZplPrinterException(String message, Throwable cause) {
        super(message, cause);
        status = 0;
        details = Map.of();
    }

    ZplPrinterException(String message, int status, Map<String, Object> details) {
        super(message);
        this.status = status;
        this.details = details;
    }

    /** The HTTP status, or 0 if it was not an answer of the emulator. */
    public int status() {
        return status;
    }

    /** What the emulator answered, or an empty map. */
    public Map<String, Object> details() {
        return details == null ? Map.of() : details;
    }
}
